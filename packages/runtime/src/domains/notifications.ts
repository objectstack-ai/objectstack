// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/notifications` domain — extracted dispatcher body (ADR-0076 D11 step ③,
 * PR-2). In-app notifications (ADR-0030): the inbox surface backed by the
 * messaging service registered under the `notification` slot. Reads the L5
 * `sys_inbox_message` + `sys_notification_receipt` join; mark-read upserts
 * the receipt keyed `(notification_id, user_id, channel:'inbox')`. The
 * routes are `auth: true`, so an authenticated user is required.
 *
 * ADR-0138 D2: the anonymous decision is this domain's FIRST statement
 * (`shouldDenyAnonymous`), taken once for every face — ahead of the inbox
 * capability probe, so a route added here later is behind it from the day it
 * lands, and an anonymous caller is answered 401 whether or not the deployment
 * carries an inbox.
 *
 * NOTE (cross-repo, see #2462 step-① re-scope): this domain has NO other
 * HTTP owner anywhere — cloud hosts reach it through the `dispatch()`
 * delegation, so this handler must keep working from the registry exactly
 * as it did from the if-chain.
 *
 * Routes (path is the sub-path after `/notifications`):
 *   GET    ''                  → listInbox         (query: read, type, limit — validated, #6928)
 *   POST   /read               → markRead          (body: { ids: string[] })
 *   POST   /read/all           → markAllRead
 *   POST   /devices            → registerDevice    (body: RegisterDeviceRequestSchema, ADR-0012 §6)
 *   DELETE /devices/:deviceId  → unregisterDevice  (the caller's own device; another's is 404)
 */

import {
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
    memberOrganizationsOf,
} from '@objectstack/core';
import { CoreServiceName } from '@objectstack/spec/system';
import { MarkNotificationsReadRequestSchema, RegisterDeviceRequestSchema } from '@objectstack/spec/api';
import type { INotificationService } from '@objectstack/spec/contracts';
import { isServiceServeable } from '../service-serveable.js';
import { validationFailure, fieldsFromZodIssues } from '../validation-failure.js';
import { parseBooleanParam, parseIntegerParam, parseStringParam } from '../query-param.js';
import { capabilityUnavailable } from './unavailable.js';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { readDispatchedBody } from '../deferred-request-body.js';

// ---------------------------------------------------------------------------
// [#6928] GET /notifications — the query parse point, with the coercions checked
// ---------------------------------------------------------------------------
//
// All three filters on this route arrive as raw strings (the typed SDK cannot
// produce anything else, and neither can a browser), and all three used to be
// coerced with a bare `Number(...)` / `String(...)` / `=== 'true'`. A coercion
// with no check does not fail — it INVENTS a value and serves it, which is why
// every one of these was a 200 with the wrong answer rather than a 400:
//
//   ?limit=abc  →  NaN         →  data.find({ limit: NaN })   (the filed defect)
//   ?read=1     →  false       →  the UNREAD half, silently
//   ?type=a&type=b → 'a,b'     →  a topic nothing matches, silently
//
// [#7300] The parsers that refuse those used to live right here, module-local,
// because one consumer did not justify a shared module. `GET /automation/:name
// /runs` turned out to carry character-for-character the same `Number(...)`
// coercion, so they moved to `../query-param.ts` — unchanged in behaviour, and
// consumed from both routes rather than copied into the second one. Each
// parser's docblock over there says what it refuses and, the half that matters
// more, what it deliberately still accepts unchanged; the route-specific
// mechanism stays below, at the call site.

/**
 * `read` — a TRI-state filter: absent means both halves of the inbox, so
 * `undefined` has to stay reachable and must never collapse into `false`.
 * `String(query.read) === 'true'` answered `false` for every spelling that was
 * not exactly `true`, so `?read=1` served the UNREAD half to a caller who had
 * asked for the read half.
 */
const parseReadFilter = (raw: unknown): boolean | undefined => parseBooleanParam('read', raw);

/**
 * `limit` — the window size, and the defect #6928 was filed for. `NaN` survived
 * `MessagingService.listInbox`'s clamp (`Math.min(Math.max(NaN ?? 50, 1), 200)`
 * — `??` does not catch NaN and neither bound rejects it) and reached the driver
 * as `data.find({ limit: NaN })`.
 *
 * The out-of-RANGE number stays accepted on purpose: the clamp is the DECLARED
 * contract (`ListNotificationsRequestSchema.limit` — the platform inbox "clamps
 * any requested value into 1..200 rather than refusing it"), so `?limit=1000`
 * still answers 200 rows and `?limit=-5` still answers 1.
 */
const parseLimitWindow = (raw: unknown): number | undefined => parseIntegerParam('limit', raw);

/**
 * `type` — the topic filter, declared `z.string()`. A repeated `?type=a&type=b`
 * arrives as an ARRAY and `String(...)` made it the single topic `'a,b'` — an
 * empty inbox, served as a 200.
 *
 * The falsy gate is this route's own, preserved verbatim from
 * `query?.type ? String(query.type) : undefined`: an empty `?type=` has always
 * meant "no topic filter" here and must not become a new 400.
 */
function parseTypeFilter(raw: unknown): string | undefined {
    if (!raw) return undefined;
    return parseStringParam('type', raw);
}

/**
 * The `:deviceId` path segment, decoded as the self-hosted router decodes a
 * parameter. An escape that does not decode is kept raw rather than thrown on
 * (the `meta` / `automation-hooks` precedent): a malformed id names no device
 * this caller holds, so it gets the ordinary 404, never a 500.
 */
function decodeDeviceSegment(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

export function createNotificationsDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/notifications',
        handler: (req, context) =>
            handleNotificationRequest(deps, req.path.substring(14), req.method, req.body, req.query, context),
    };
}

/** Body kept signature-compatible with the legacy `HttpDispatcher.handleNotification`. */
export async function handleNotificationRequest(
    deps: DomainHandlerDeps,
    path: string,
    method: string,
    body: any,
    query: any,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    // ANONYMOUS BASELINE — the domain's FIRST statement (ADR-0138 D2: the
    // decision is taken once per domain, never face by face). It used to sit
    // below the inbox capability probe as this domain's own `!userId` check,
    // so a deployment without an inbox answered an anonymous caller the 501
    // capability disclosure instead of the 401 every domain off the closed
    // list of doors answers. Decided here, before the slot is even resolved,
    // an anonymous caller learns nothing about the deployment, and a face added
    // below inherits the refusal instead of having to remember its own.
    //
    // The inbox is per user, so the decision is asked about the user id alone:
    // this domain has no system-context arm (an internal system context carries
    // no inbox to read, and was refused here before as it is now), and the
    // `!userId` arm only narrows the type for the compiler.
    const userId: string | undefined = context.executionContext?.userId;
    if (shouldDenyAnonymous({ userId }) || !userId) {
        return {
            handled: true,
            response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
        };
    }
    // [#24151] The body is read once the baseline above has admitted the
    // caller, never ahead of it (`../deferred-request-body.ts`).
    body = readDispatchedBody(body);

    // [#4127] Typed against the contract instead of `as any`, so a call this
    // file makes that `INotificationService` does not declare is a compile
    // error rather than a runtime discovery. That is the check missing when
    // #4087 shipped a `/storage` handler calling `upload(key, data)` with two
    // wrong arguments for months.
    const service = await deps.resolveService(context, 
        CoreServiceName.enum.notification,
        context.environmentId,
    ) as INotificationService | undefined;
    // [#4058] Three ways to have no inbox capability, one answer. The
    // `listInbox` probe was already here and, by accident, kept the known
    // fabricating stub off this surface (the dev one implements `send` /
    // `sendBatch` only). `isServiceServeable` makes that explicit rather than
    // incidental: a self-declared non-handler (`handlerReady: false`, ADR-0076
    // D12) is an empty slot even if it grows a `listInbox` later. A `degraded`
    // inbox that really serves keeps serving.
    //
    // [#4127] The probe STAYS, and it is not a duck-type any more: `listInbox`
    // is now a declared OPTIONAL method. Optional because an inbox needs a
    // durable store, and a send-only provider (SMTP, Twilio, a Slack webhook)
    // fills this slot legitimately without one — a fact `handlerReady` cannot
    // express, since the slot is serveable and only this capability is absent.
    // The dev stub implementing exactly `send`/`sendBatch` was never a bug on
    // its part: it followed the contract, and the contract was the incomplete
    // thing.
    //
    // 501 rather than the `handled: false` this used to return — `/notifications`
    // is mounted, so that produced a ROUTE_NOT_FOUND whose hint ("check the API
    // discovery endpoint") pointed at a page that correctly does not list the
    // route. See ./unavailable.ts. The slot key is `notification`, singular.
    if (!service || !isServiceServeable(service)) {
        return capabilityUnavailable(deps, context, 'notification');
    }

    const m = method.toUpperCase();
    // split+filter drops leading/trailing/duplicate slashes without a regex
    // over request-controlled input (CodeQL js/polynomial-redos) — same
    // treatment the security domain got for the identical latent pattern.
    // Surfaced when the extraction (#3507) made this line "changed code":
    // the legacy `.replace(/\/+$/, '')` had carried the trap since ADR-0030.
    const segments = path.split('/').filter(Boolean);
    const subPath = segments.join('/');

    // ── Push devices (ADR-0012 §6) ─────────────────────────────────────────
    // The device registry is a capability of its own, separately optional on
    // the contract from the inbox, so these faces probe THEIR member and sit
    // ahead of the inbox probe below: a provider with a device registry and no
    // inbox still serves them, and one with an inbox and no registry answers
    // the 501 capability disclosure, never a 404. The owner is the session's
    // user (bound above, after the anonymous floor); no body member names one.
    if (segments[0] === 'devices') {
        // POST /notifications/devices — register or refresh this user's device.
        if (segments.length === 1 && m === 'POST') {
            if (typeof service.registerDevice !== 'function') return capabilityUnavailable(deps, context, 'notification');
            // Validated against the declared contract (`RegisterDeviceRequestSchema`,
            // the catalog row's `requestSchema`), as mark-read is (#3899).
            const parsed = RegisterDeviceRequestSchema.safeParse(body ?? {});
            if (!parsed.success) {
                const fields = fieldsFromZodIssues(parsed.error.issues);
                throw validationFailure(
                    `Invalid device registration body: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`,
                    fields,
                );
            }
            const result = await service.registerDevice(userId, parsed.data);
            return { handled: true, response: deps.success(result) };
        }
        // DELETE /notifications/devices/:deviceId — the caller's own device only.
        // A device id the caller does not hold (unknown, or another user's) is
        // the service's `NOT_FOUND` throw, which the dispatcher answers 404:
        // never a distinct "forbidden", so the id's existence is not disclosed.
        if (segments.length === 2 && m === 'DELETE') {
            if (typeof service.unregisterDevice !== 'function') return capabilityUnavailable(deps, context, 'notification');
            const result = await service.unregisterDevice(userId, decodeDeviceSegment(segments[1]));
            return { handled: true, response: deps.success(result) };
        }
        return { handled: false };
    }

    if (typeof service.listInbox !== 'function') {
        return capabilityUnavailable(deps, context, 'notification');
    }
    // Narrowed for the routes below: the entry probe established `listInbox`.
    const inbox = service as INotificationService & Required<Pick<INotificationService, 'listInbox'>>;

    // Each write route probes its OWN method rather than riding the entry
    // `listInbox` probe (#4127). The three are separately optional on the
    // contract, so "has an inbox to read" does not imply "has read-state to
    // write" — and the same-shaped `handled: false` is what an absent
    // capability already answers everywhere else in this file. Before the
    // methods were declared, the entry probe was the only thing standing
    // between a list-only provider and a `TypeError` on `markRead`.

    // [ADR-0093 D8.1] Whose notices of an organization are listed, counted or
    // marked read is a member of it: the caller's current memberships, as the
    // request resolved them. Absent for a caller the rule does not bound
    // (platform standing).
    const memberOf = memberOrganizationsOf(context.executionContext);
    const bounds = memberOf !== undefined ? { organizations: memberOf } : {};

    // GET /notifications — list the user's inbox joined with read-state.
    if (subPath === '' && m === 'GET') {
        // [#6928] Each coerced parameter is CHECKED at the point it is coerced,
        // and a value the contract does not admit is refused (400) instead of
        // being guessed at. Each parser's own docblock (top of this file) says
        // what it refuses and — the half that matters more — what it
        // deliberately still accepts unchanged.
        const read = parseReadFilter(query?.read);
        const limit = parseLimitWindow(query?.limit);
        const type = parseTypeFilter(query?.type);
        const result = await inbox.listInbox(userId, { read, type, limit, ...bounds });
        return { handled: true, response: deps.success(result) };
    }

    // POST /notifications/read — mark specific notifications read.
    if (subPath === 'read' && m === 'POST') {
        if (typeof inbox.markRead !== 'function') return capabilityUnavailable(deps, context, 'notification');
        // [#3899] Validate against the declared contract
        // (`MarkNotificationsReadRequestSchema`, catalog `requestSchema`).
        // The old read was `Array.isArray(body?.ids) ? … : []`, so
        // `{"notificationIds": [...]}` or `{"ids": "n1"}` silently became
        // `markRead(userId, [])` — a success envelope, `readCount: 0`, and an
        // unread badge that never cleared. The wrong key is now a 400 naming
        // the field, thrown in the shape both dispatcher error exits map
        // (#3918); the analytics entry gate is the precedent (#3878).
        const parsed = MarkNotificationsReadRequestSchema.safeParse(body ?? {});
        if (!parsed.success) {
            const fields = fieldsFromZodIssues(parsed.error.issues);
            throw validationFailure(
                `Invalid mark-read body — expected { ids: string[] }: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`,
                fields,
            );
        }
        const result = await inbox.markRead(userId, parsed.data.ids, bounds);
        return { handled: true, response: deps.success(result) };
    }

    // POST /notifications/read/all — mark all of the user's inbox read.
    if (subPath === 'read/all' && m === 'POST') {
        if (typeof inbox.markAllRead !== 'function') return capabilityUnavailable(deps, context, 'notification');
        const result = await inbox.markAllRead(userId, bounds);
        return { handled: true, response: deps.success(result) };
    }

    return { handled: false };
}
