// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/share-links` domain — extracted dispatcher body (ADR-0076 D11 step ③,
 * PR-4). Share-link capability tokens — "anyone with the link" publication
 * of a single record (ADR-0047). The `shareLinks` service is resolved from
 * the request's environment kernel, so links live in (and resolve against)
 * the same per-environment database that owns the record. This domain owns
 * URL parsing and the auth/public split.
 *
 * NOTE (cross-repo, see #2462 step-① re-scope): for cloud's per-env kernels
 * this is the DESIGNED PRIMARY surface (`registerShareLinkRoutes: false`;
 * the host dispatcher serves it after kernel swap) — the handler must keep
 * working from the registry exactly as it did from the if-chain.
 *
 *   POST   /share-links                   → create a link (authenticated)
 *   GET    /share-links?object&recordId    → list the caller's links (authenticated)
 *   DELETE /share-links/:idOrToken         → revoke (authenticated)
 *   GET    /share-links/:token/resolve     → resolve token → record (PUBLIC)
 *   GET    /share-links/:token/messages    → ai_conversations messages (PUBLIC)
 *
 * The resolve / messages routes are intentionally public — the token IS
 * the authorisation of the ROW. The underlying record is fetched with a SYSTEM
 * context (per-env RLS is bypassed because the token gates access to the row),
 * then served in the link's field shape — no field the link's owner may not
 * read, and shaped for a reader who holds nothing (`readShareLinkFieldShape`)
 * — and `redactFields` are stripped before the record leaves the server. The answer
 * also describes the fields the stripped record still carries (`fields`, the
 * display projection, #26991) and nothing else of the object.
 *
 * Those two faces are ADR-0138 D2's class 2 (share links), on this, the
 * dispatcher twin of the plugin-sharing mount. Every OTHER face is behind the
 * domain's anonymous decision, taken once as the domain's first statement
 * (`handleShareLinksRequest`): the one exception it makes is named by the same
 * predicate that marks the two public faces (`isPublicShareLinkRoute`), so a
 * face added here later is refused to an anonymous caller from the day it
 * lands, and a new public face is an amendment of that record, never an edit
 * here alone.
 *
 * Every route answers the declared `{ success: true, data }` envelope with `data`
 * carrying the payload directly. Create and list used to emit a duplicate
 * top-level `link` / `links` beside `data` — a producer-side shim for readers
 * predating the envelope, kept alive because the sharing plugin's routes (the
 * OTHER surface for these same paths) still answered bare. #3983 moved that
 * surface onto this shape, which left the duplicate with no reader in any repo —
 * framework, objectui, or cloud — so #4038 removed it. Both surfaces now emit one
 * shape, which is what lets `ObjectStackClient.unwrapResponse` return the same
 * value whichever one served the request.
 */

import {
    shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
    resolveFoundUserSecurityContext, admittingSessionAsk, keepWhileSessionHolds,
} from '@objectstack/core';
import { SHARE_LINK_SERVICE } from '@objectstack/spec/contracts';
import { sessionHeadersOf } from '../security/session-headers.js';
// [#14637 -> #14935] The standing `publicSharing.enabled` switch, read through
// the ONE predicate the package that DECLARES the key exports. This file used
// to carry a documented MIRROR of `isPublicSharingEnabled` from
// `plugin-sharing/src/share-link-service.ts`, copied rather than imported
// because `@objectstack/plugin-sharing` is a **dev** dependency here and
// importing it would invert the dependency direction. That reasoning held only
// for that home: `@objectstack/spec` is a runtime dependency of this package
// AND of the plugin, so moving the predicate beside the schema removes the copy
// without adding an edge. Behaviour is unchanged, fail-closed included — an
// absent block, an absent schema, and an engine that cannot answer `getSchema`
// remain one answer, `false` — and the pins that held the two spellings equal
// (`share-links-enforcement-context.test.ts` here,
// `share-link-eligibility.test.ts` on the other side) are unchanged too: they
// assert the same observable answer on both surfaces, which is what proves the
// de-duplication did not move the behaviour.
import { isPublicSharingEnabled } from '@objectstack/spec/data';
// [#21197] The one dereference of an `internal` column — see the probe below.
import { readInternalColumn } from '@objectstack/objectql/core';
// [#22049] The one reading of the password header pair (`X-Share-Password` and
// the `X-Share-Password-Encoding` that declares it), shared with the
// plugin-sharing mount's `presentedPassword`. It lives in `@objectstack/types`
// because `@objectstack/plugin-sharing` is a DEV dependency here — the same
// reason `isPublicSharingEnabled` above is imported from the spec — and both
// packages already depend on `@objectstack/types`, so the import adds no edge.
import { readSharePasswordHeader, SHARE_LINK_PUBLIC_VARY, type SharePasswordHeaderReading } from '@objectstack/types';
// [#26991] The resolve answer — redaction and the field display projection
// included — from the ONE builder the plugin-sharing mount serves it with; it
// lives in `@objectstack/types` for the same dependency reason.
import { buildShareLinkResolveAnswer, readSharedRecordUnitLabels, type ShareLinkLabelI18n, type ShareLinkLabelProtocol } from '@objectstack/types';
// The public answers' field shape — capped to what the link's owner may read,
// shaped for a reader who holds nothing — from the ONE helper the
// plugin-sharing mount reads and applies it with.
import {
    readShareLinkFieldShape, shapeSharedRecord, shareLinkNoFieldShape, shareLinkOwnerOf,
    type ShareLinkFieldShape, type ShareLinkShapeSecurity,
} from '@objectstack/types';

import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { catalogNotImplemented } from './own-door-bridge.js';
import { decodePathSegment } from '../path-segment.js';

export function createShareLinksDomain(deps: DomainHandlerDeps): DomainRoute {
    return {
        prefix: '/share-links',
        match: 'segment',
        handler: (req, context) =>
            handleShareLinksRequest(deps, req.path.substring('/share-links'.length), req.method, req.body, req.query, context),
    };
}

/**
 * [#21839] Response headers the two public routes (`/:token/resolve` and
 * `/:token/messages`) answer with, on every outcome — success, refusal, or a
 * thrown error. `Cache-Control: no-store` keeps the token-released record (and
 * any refusal) out of every browser and shared cache; `Vary: X-Share-Password,
 * X-Share-Password-Encoding, Accept-Language` marks the answer as depending on
 * that request header, on the one declaring its encoding (#22049), and on the
 * request's language, which the resolve answer's object label is read in
 * (#33552), for any cache that does not honour `no-store`. The plugin-sharing
 * mount (`plugin-sharing/src/share-link-routes.ts`) sends the same value, from
 * the same `SHARE_LINK_PUBLIC_VARY` constant.
 */
const PUBLIC_RESPONSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
    'Cache-Control': 'no-store',
    Vary: SHARE_LINK_PUBLIC_VARY,
});

function isPublicShareLinkRoute(subPath: string, method: string): boolean {
    const parts = subPath.replace(/^\/+/, '').split('/').filter(Boolean);
    return (
        method.toUpperCase() === 'GET' &&
        parts.length === 2 &&
        (parts[1] === 'resolve' || parts[1] === 'messages')
    );
}

/** Body kept signature-compatible with the legacy `HttpDispatcher.handleShareLinks`. */
export async function handleShareLinksRequest(
    deps: DomainHandlerDeps,
    subPath: string,
    method: string,
    body: any,
    query: any,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const isPublic = isPublicShareLinkRoute(subPath, method);
    // ANONYMOUS BASELINE — the domain's first decision (ADR-0138 D2: taken once
    // per domain, never face by face), with the one exception the record names
    // for this domain: the two token faces of class 2, which the capability
    // token admits. It used to sit inside the body, below the service probe, as
    // the management faces' own `!userId` check, so a deployment without the
    // share-link service answered an anonymous caller the 501 capability
    // disclosure instead of the 401. A link is managed BY a user, so the
    // decision is asked about the user id alone: these faces have no
    // system-context arm (an internal system context was refused here before
    // as it is now).
    if (!isPublic) {
        if (shouldDenyAnonymous({ userId: context.executionContext?.userId })) {
            return {
                handled: true,
                response: deps.error(ANONYMOUS_DENY_MESSAGE, ANONYMOUS_DENY_STATUS, { code: ANONYMOUS_DENY_CODE }),
            };
        }
    }
    let result: HttpDispatcherResult;
    try {
        result = await handleShareLinksRequestBody(deps, subPath, method, body, query, context);
    } catch (err: unknown) {
        // A throw from OUTSIDE the body's own try (service resolution, engine
        // lookup) would otherwise leave a public route without the headers
        // above. Authenticated routes keep their existing propagation.
        if (!isPublic) throw err;
        result = { handled: true, response: deps.errorFromThrown(err, 500) };
    }
    if (!result.response || !isPublic) return result;
    return {
        ...result,
        response: { ...result.response, headers: { ...result.response.headers, ...PUBLIC_RESPONSE_HEADERS } },
    };
}

async function handleShareLinksRequestBody(
    deps: DomainHandlerDeps,
    subPath: string,
    method: string,
    body: any,
    query: any,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    // [#4127 batch 3] `plugin-sharing` registers `ShareLinkService`, which
    // declares `implements IShareLinkService`; the four methods called below
    // were all already on that contract. Only the ledger entry was missing.
    // The registry key comes from the contract that DEFINES it (#3786). This was
    // a second hand-written `'shareLinks'`, copied from a constant whose own
    // doc-comment says "keep in sync with the SharingPlugin registration" — and a
    // drifted copy here resolves nothing, so every share link 501s with "Sharing
    // is not configured" on an environment where it is.
    const svc = await deps.resolveService(context, SHARE_LINK_SERVICE, context.environmentId);
    if (!svc) {
        return catalogNotImplemented(deps, context, 'share_links_unconfigured');
    }

    const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
    const m = method.toUpperCase();
    const parts = subPath.replace(/^\/+/, '').split('/').filter(Boolean);
    // [#6551 / commit 8e13ca876 / #6430] The dispatcher's ALREADY-COMPLETE envelope,
    // passed through WHOLE to every adjudicating service call below.
    //
    // `createLink` / `listLinks` / `revokeLink` are ENFORCEMENT paths — the
    // `IShareLinkService` contract types their context parameter as the full
    // `ExecutionContext` and says callers MUST NOT rebuild a subset of it:
    // `accessible_org_ids` (the `group`-posture Layer 0 wall, ADR-0105 D2 —
    // absent set DENIES), `positions` / `permissions` / `org_user_ids`
    // (Layer 1 business RLS + the CRUD gate), `posture` (ADR-0095 D2:
    // resolved once, carried, never re-derived) and `tabPermissions` are all
    // read downstream, and this call site cannot know which of them the
    // deployment's posture makes load-bearing. This used to rebuild a
    // two-field `{ userId, tenantId }` — structural subtyping keeps that
    // compiling, so the narrowing was invisible to tsc and every
    // `group`-posture caller was refused links on records they read fine
    // elsewhere (the defect commit 8e13ca876 fixed, on the dispatcher face). The routes' own
    // 401 gate below reads only `ec?.userId` — an authentication decision
    // needs no authorization envelope.
    const ec = context.executionContext;

    const headerOf = (name: string): string | undefined => {
        const h = context.request?.headers;
        if (!h) return undefined;
        const v = typeof h.get === 'function' ? h.get(name) : (h[name] ?? h[name.toLowerCase()]);
        return Array.isArray(v) ? v[0] : (v ?? undefined);
    };
    // [#21839 → #22049] The password a holder presented, read the ONE way both
    // public routes read it: the `?password=` query parameter first (a URL needs
    // no declared encoding, and when it wins the header pair is not read), then
    // the `X-Share-Password` header as `X-Share-Password-Encoding` declares it —
    // raw when that is absent, exactly as before; percent-encoded UTF-8 under
    // `utf-8`. A declared encoding that does not hold is a refusal the caller
    // answers `400 VALIDATION_FAILED` before the token is looked up, ⛔ never a
    // raw compare. The plugin-sharing twin (`presentedPassword`) reads the same
    // pair through the same `readSharePasswordHeader`.
    const presentedPassword = (): SharePasswordHeaderReading =>
        typeof query?.password === 'string'
            ? { ok: true, password: query.password as string }
            : readSharePasswordHeader(headerOf('x-share-password'), headerOf('x-share-password-encoding'));
    const sendErr = (status: number, code: string, msg: string): HttpDispatcherResult => ({
        handled: true,
        response: deps.error(msg, status, { code }),
    });
    // The ONE generic refusal the resolve route answers with. Written once so
    // the arms that fall through to it are byte-identical to it by
    // construction rather than by copies staying in step (#14637).
    const invalidOrExpired = (): HttpDispatcherResult =>
        sendErr(404, 'INVALID_OR_EXPIRED', 'Share link is invalid, expired, or revoked');
    // Engine for fetching the shared record + token probes — the same
    // per-env ObjectQL the shareLinks service is bound to. Read from the
    // request's RESOLVED (per-env) kernel first: `resolveService('objectql',
    // env)` can hand back a different (host/scoped) engine that lacks the
    // per-env rows.
    // [#4127 batch 4] The `Promise<any>` return annotation was a THIRD way the
    // slot type got erased, after `const x: any =` and `as any` in batches 2-3.
    // Both arms resolve the same `objectql` slot and both are typed now; the
    // wrapper's own annotation flattened them back to `any` on the way out.
    // Inferred instead, so `engine.find` below is checked against IDataEngine.
    const getEngine = async () => {
        try {
            const e = await deps.getRequestKernelService(context, 'objectql');
            if (e) return e;
        } catch { /* fall through to scoped resolution */ }
        return deps.resolveService(context, 'objectql', context.environmentId);
    };
    const asArray = (rows: any): any[] => (Array.isArray(rows) ? rows : Array.isArray(rows?.value) ? rows.value : []);
    // The request's security service, from the same per-env kernel first. Only
    // a name nothing registered (or no instance in this scope) is absent, a
    // defined state in which the declarations' shape applies; that is told
    // apart from a lookup that failed by the classified lookup, asked only on
    // a miss. A failed lookup rejects, and the answer then serves no field.
    const getSecurity = async (): Promise<ShareLinkShapeSecurity | undefined> => {
        try {
            const s = await deps.getRequestKernelService(context, 'security');
            if (s) return s as ShareLinkShapeSecurity;
        } catch { /* a miss on the request kernel; classified below */ }
        const served = await deps.resolveService(context, 'security', context.environmentId);
        if (served != null) return served as ShareLinkShapeSecurity;
        return ((await deps.resolveServiceOrLoud(context, 'security', context.environmentId)) ?? undefined) as ShareLinkShapeSecurity | undefined;
    };
    // The link owner's context, resolved when asked; `null` only for an owner
    // who cannot be found.
    const ownerContextOf = async (engine: any, link: unknown) => {
        const owner = shareLinkOwnerOf(link);
        if (!owner || !engine) return null;
        // A found owner caps the answer whatever they hold, read on the object
        // included. The owner is resolved in the link's organization only while
        // a current membership backs it (`vetMembership`), as a session's
        // organization is.
        return resolveFoundUserSecurityContext(
            engine, owner.userId, owner.tenantId ? { tenantId: owner.tenantId, vetMembership: true } : {},
        );
    };

    /**
     * The field shape a public answer on `object` is served in, for the link
     * `link`: capped to what the link's owner may read, resolved now, and
     * shaped for a reader who holds nothing. The token admits the row; it
     * confers no field access of its own. The plugin-sharing twin reads it
     * through the same helper.
     */
    const fieldShapeOf = async (engine: any, object: string, link: unknown): Promise<ShareLinkFieldShape> => {
        let security: ShareLinkShapeSecurity | undefined;
        try {
            security = await getSecurity();
        } catch {
            // The verdicts the answer is shaped by could not be read: it serves
            // no field rather than the declarations' shape alone.
            return shareLinkNoFieldShape();
        }
        return readShareLinkFieldShape({
            object,
            schema: engine?.getSchema?.(object),
            security,
            // The organization the owner is judged in: an owner the membership
            // rule no longer places there is served no field.
            organization: shareLinkOwnerOf(link)?.tenantId,
            owner: () => ownerContextOf(engine, link),
        });
    };

    try {
        // ── PUBLIC: resolve a token → record ──────────────────────────
        if (parts.length === 2 && parts[1] === 'resolve' && m === 'GET') {
            const token = decodePathSegment(parts[0], 'share link token');
            const signedInUserId = ec?.userId;
            const recipientEmail = typeof query?.email === 'string' ? query.email : undefined;
            const presented = presentedPassword();
            if (!presented.ok) return sendErr(400, 'VALIDATION_FAILED', presented.message);
            const providedPassword = presented.password;

            const resolved = await svc.resolveToken(token, { signedInUserId, recipientEmail, providedPassword });
            if (!resolved) {
                // Probe the row to return a more useful status (401 vs 410 vs 404).
                const engine = await getEngine();
                const probe = engine
                    ? asArray(await engine.find('sys_share_link', { where: { token }, limit: 1, context: SYSTEM_CTX } as any))
                    : [];
                const row = probe[0] ?? null;
                // [#14637 — maintainer ruling 2026-09-03, decision batch #17
                // item 1, verbatim 「同意」 — option A] The standing policy is
                // read BEFORE this probe answers from the row.
                //
                // This is the dispatcher twin of the same probe in
                // `plugin-sharing/src/share-link-routes.ts`, and for cloud's
                // per-environment kernels it is the DESIGNED PRIMARY surface
                // (`registerShareLinkRoutes: false`) — so fixing only the other
                // site would not close the oracle, it would move it to
                // whichever embedding uses this one.
                //
                // `resolveToken` refuses a link whose object has
                // `publicSharing.enabled` off with the undifferentiated `null`
                // revoked / expired / unknown / ineligible tokens get, because
                // a distinguishable "sharing is off for this object" is an
                // existence oracle for a caller who may hold nothing but a
                // token. Answering from the ROW re-opened it: a `password_hash`
                // row still drew `401 NEEDS_PASSWORD` / `WRONG_PASSWORD`, an
                // `audience: 'signed_in'` row still drew `401
                // SIGN_IN_REQUIRED`. EVERY arm falls through here, the 410
                // included — gating only the two 401s was option C and was
                // rejected as proliferation.
                //
                // Fail-closed on an unreadable policy is deliberate: an object
                // whose schema the engine cannot return is `enabled: false` by
                // the canonical definition, which is the same answer the
                // service's own gate reaches.
                if (row) {
                    const schema = engine?.getSchema(row.object_name);
                    if (!isPublicSharingEnabled(schema)) return invalidOrExpired();
                }
                const live = row && !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > Date.now());
                // [#23328] The audience is judged BEFORE the password. Before
                // sign-in this probe asks the audience and never the password:
                // `resolveToken` refuses an anonymous caller of a `signed_in`
                // link on the audience before it verifies any password, so the
                // password arm below knows only whether a password was SENT —
                // answered first, it told the holder of the CORRECT password
                // `WRONG_PASSWORD`, and the console never offered sign-in.
                // Asked first, an anonymous caller reads one answer whatever it
                // sent, so nothing here can tell it whether a guessed password
                // is right. A signed-in caller keeps the password arms. The
                // plugin-sharing twin carries the same order; this copy cannot
                // import it (`@objectstack/plugin-sharing` is a DEV dependency
                // here), so one table holds both mounts to it:
                // `share-links-refusal-order.test.ts` beside this file.
                if (live && row.audience === 'signed_in' && !signedInUserId) {
                    return sendErr(401, 'SIGN_IN_REQUIRED', 'Please sign in to view this link');
                }
                // [#23372] An `email` audience is judged before the password
                // too, and its refusal is the generic one, for every caller the
                // link did not resolve for. Its satisfaction is the caller's
                // own `?email=` claim, not a verified identity, and this probe
                // deliberately never reads it: an answer that differed for an
                // allowlisted email would let anyone holding the token test
                // addresses against the allowlist. Nor may the password arm
                // below answer: `resolveToken` refuses the audience before it
                // verifies any password, so that arm knows only whether one was
                // SENT, and told the holder of the CORRECT password
                // `WRONG_PASSWORD`. So the caller reads what a password-less
                // `email` link and an unknown token answer, whatever email and
                // password it sent, signed in or not. Same arm in the
                // plugin-sharing twin, held to this order by the same table.
                if (live && row.audience === 'email') return invalidOrExpired();
                // [#21197] `sys_share_link.password_hash` is `internal: true`, so the
                // probe row above comes back WITHOUT it; read off the row, every
                // protected link would answer the unknown-token shape and the
                // password prompt would never appear. Recovered through objectql's
                // one dereference (the same rule plugin-sharing's route twin uses):
                // stripped-versus-unset by the registered declaration, and
                // FAIL-CLOSED — a strip it cannot undo throws into the catch below,
                // never reads as "no password".
                const [passwordHash] = live && engine
                    ? await readInternalColumn(engine, 'sys_share_link', [row], 'password_hash')
                    : [null];
                if (live && passwordHash) {
                    return sendErr(401, providedPassword ? 'WRONG_PASSWORD' : 'NEEDS_PASSWORD',
                        providedPassword ? 'Incorrect password' : 'This link requires a password');
                }
                if (row && (row.revoked_at || (row.expires_at && Date.parse(row.expires_at) <= Date.now()))) {
                    return sendErr(410, 'EXPIRED_OR_REVOKED', 'Share link has expired or been revoked');
                }
                return invalidOrExpired();
            }

            const engine = await getEngine();
            const rows = engine
                ? asArray(await engine.find(resolved.link.object_name, { where: { id: resolved.link.record_id }, limit: 1, context: SYSTEM_CTX } as any))
                : [];
            const record = rows[0] ?? null;
            if (!record) return sendErr(410, 'RECORD_GONE', 'The shared record no longer exists');

            // [#26991] The redacted record, the link, and the display projection
            // of exactly the fields that record carries (`fields`): the one
            // place an anonymous holder can read authored labels from, since
            // the meta door refuses that caller. The object's label is read in
            // the request's locale (`Accept-Language`), through the request's
            // i18n service, as the plugin-sharing twin reads it.
            let i18n: unknown;
            try {
                i18n = await deps.resolveService(context, 'i18n');
            } catch {
                i18n = undefined;
            }
            // The request's metadata protocol, for the object's packaged base
            // (a renamed object keeps its rename, as on the meta door).
            let protocol: unknown;
            try {
                protocol = await deps.resolveService(context, 'protocol');
            } catch {
                protocol = undefined;
            }
            const shape = await fieldShapeOf(engine, resolved.link.object_name, resolved.link);
            const schema = engine?.getSchema(resolved.link.object_name);
            // The names of the organization's own units the record shows, read
            // as the link's owner.
            const unitLabels = await readSharedRecordUnitLabels({
                record, resolved, schema, shape, engine, owner: () => ownerContextOf(engine, resolved.link),
            });
            return {
                handled: true,
                response: deps.success(
                    buildShareLinkResolveAnswer(record, resolved, schema, {
                        acceptLanguage: headerOf('accept-language'),
                        i18n: (i18n ?? undefined) as ShareLinkLabelI18n | undefined,
                        protocol: (protocol ?? undefined) as ShareLinkLabelProtocol | undefined,
                    }, shape, unitLabels),
                ),
            };
        }

        // ── PUBLIC: ai_conversations messages for a resolved token ────
        if (parts.length === 2 && parts[1] === 'messages' && m === 'GET') {
            const token = decodePathSegment(parts[0], 'share link token');
            // [#23371] Every audience input the resolve arm above passes, from
            // the same sources: the signed-in user off the envelope the
            // dispatcher already resolved, the recipient email off `?email=`.
            // So this route opens for a caller exactly when resolve opens the
            // same link for that caller. It passed no recipient email, and so
            // refused an allowlisted recipient of an `email` link that resolve
            // serves. The plugin-sharing twin forwards the same three, and
            // `share-links-messages-audience.test.ts` beside this file holds
            // both mounts, and both routes, to one answer per audience.
            const signedInUserId = ec?.userId;
            const recipientEmail = typeof query?.email === 'string' ? query.email : undefined;
            const presented = presentedPassword();
            if (!presented.ok) return sendErr(400, 'VALIDATION_FAILED', presented.message);
            const resolved = await svc.resolveToken(token, { signedInUserId, recipientEmail, providedPassword: presented.password });
            if (!resolved) return sendErr(404, 'NOT_FOUND', 'Share link not found');
            if (resolved.link.object_name !== 'ai_conversations') {
                return sendErr(400, 'UNSUPPORTED', 'This share link does not expose messages');
            }
            const engine = await getEngine();
            const rows = engine
                ? asArray(await engine.find('ai_messages', {
                    where: { conversation_id: resolved.link.record_id },
                    orderBy: [{ field: 'created_at', order: 'asc' }],
                    limit: 500,
                    context: SYSTEM_CTX,
                } as any))
                : [];
            // The messages are served in the link's field shape on their own
            // object, as the shared record is on its.
            const shape = await fieldShapeOf(engine, 'ai_messages', resolved.link);
            return { handled: true, response: deps.success(shapeSharedRecord(rows, shape)) };
        }

        // ── AUTHENTICATED: create / list / revoke ─────────────────────
        // Not a decision: the domain's anonymous baseline in
        // `handleShareLinksRequest` refused every caller without a user id
        // before this body ran. This narrows `ec` for the compiler, and answers
        // exactly what that baseline answers if it is ever reached.
        if (!ec?.userId) return sendErr(ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);

        // POST /share-links → create
        if (parts.length === 0 && m === 'POST') {
            const b: any = body ?? {};
            if (!b.object || !b.recordId) return sendErr(400, 'VALIDATION_FAILED', 'object and recordId are required');
            // The link outlives the request: it is answered only while the
            // session that admitted the caller holds in the store, and revoked
            // otherwise. An API key has no session to ask about. The auth
            // service is resolved first, so a fault there leaves no link.
            const sessionHolds = context.admission?.credential === 'session'
                ? admittingSessionAsk({
                    authService: await deps.resolveIdentityAuth?.(context, { faultIsOutage: true }),
                    headers: sessionHeadersOf(context.request?.headers),
                    userId: ec.userId,
                })
                : undefined;
            const link = await svc.createLink(
                {
                    object: b.object,
                    recordId: b.recordId,
                    permission: b.permission,
                    audience: b.audience,
                    expiresAt: b.expiresAt ?? null,
                    emailAllowlist: b.emailAllowlist,
                    password: b.password,
                    redactFields: b.redactFields,
                    label: b.label,
                },
                ec,
            );
            await keepWhileSessionHolds(sessionHolds, () => svc.revokeLink(link.id, { isSystem: true }));
            // Hand-built rather than `deps.success(...)` for the 201 alone — that
            // helper hardcodes 200. Same shape the `/keys` domain builds for its
            // own 201, and nothing more: the duplicate top-level `link` this used
            // to carry beside `data` is gone (#4038).
            return { handled: true, response: { status: 201, body: { success: true, data: link } } };
        }

        // GET /share-links?object&recordId → list the caller's own links
        if (parts.length === 0 && m === 'GET') {
            const links = await svc.listLinks(
                {
                    object: typeof query?.object === 'string' ? query.object : undefined,
                    recordId: typeof query?.recordId === 'string' ? query.recordId : undefined,
                    // Constrain to links the caller created so a guessed
                    // recordId can never enumerate another user's tokens.
                    createdBy: ec.userId,
                    includeRevoked: query?.includeRevoked === 'true' || query?.includeRevoked === '1',
                },
                ec,
            );
            return { handled: true, response: deps.success(links) };
        }

        // DELETE /share-links/:idOrToken → revoke
        if (parts.length === 1 && m === 'DELETE') {
            await svc.revokeLink(decodePathSegment(parts[0], 'share link id or token'), ec);
            return { handled: true, response: deps.success({ ok: true }) };
        }

        return { handled: true, response: deps.routeNotFound(`/share-links${subPath}`) };
    } catch (err: any) {
        // [#6649] The dispatcher's SHARED thrown-error mapper, not a hand-written
        // status read. This catch used to be
        // `sendErr(err?.status ?? 500, err?.code ?? 'INTERNAL', …)`, and the two
        // channels it collapsed are the whole defect:
        //
        //  1. **Status.** The refusals that actually fly out of the enforcement
        //     paths below carry `statusCode`, not `status`:
        //     `PermissionDeniedError { code = 'PERMISSION_DENIED'; statusCode = 403 }`
        //     (`plugin-security/src/errors.ts`, mirrored by runtime's own
        //     `security/resolve-execution-context.ts`) is thrown by the security
        //     middleware's CRUD gate when the caller's permission sets grant no
        //     `allowRead` on the object — so `svc.createLink`'s visibility read
        //     `engine.find(object, { context })` throws it, `ShareLinkService`
        //     does not catch it, and it lands here. `err?.status` was `undefined`
        //     on it, so a 403-class refusal left as a **500** while `code` read
        //     `PERMISSION_DENIED` — an envelope that contradicts itself, and a
        //     status many SDK/browser clients treat as retryable when the answer
        //     is permanent. `errorFromThrown` reads `status` OR `statusCode`.
        //  2. **Code.** The `'INTERNAL'` fallback is not registered for
        //     `@objectstack/runtime` in `ERROR_CODE_LEDGER` — only
        //     `service-storage` / `service-i18n` / `rest` / `plugin-sharing`
        //     register it, and the ledger's per-package rows are provenance, so
        //     the global union kept `ApiErrorSchema` green while this domain
        //     emitted a code it never registered. The shared mapper leaves the
        //     required field to `standardErrorCodeForHttpStatus` instead, which
        //     spells the catalogued `INTERNAL_ERROR` (ADR-0112) — the same
        //     derived code every other dispatcher exit already answers with.
        //
        // `ShareLinkService`'s own refusals are unaffected: its `makeError` sets
        // `err.status` + `err.code`, which the mapper reads on the same first
        // branch the old chain did (403 `FORBIDDEN`, 422 `SHARING_NOT_ENABLED`,
        // …). What it adds on top is the structured `issues` / `fields` detail
        // the `/meta` and `/actions` domains already carry through this exit —
        // which is the point: a hand-written catch is exactly how this domain
        // diverged from the shared mapper in the first place.
        return { handled: true, response: deps.errorFromThrown(err, 500) };
    }
}
