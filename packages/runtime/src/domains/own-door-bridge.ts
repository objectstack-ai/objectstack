// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shared body of a dispatcher bridge to a plugin's own-row door (#36506):
 * one exact claim of a door's method and path shapes, forwarded to one
 * transport-neutral member on the REQUEST kernel's service slot. Not a domain
 * itself; `personal-views.ts`, `attachments.ts` and `print.ts` are its callers.
 *
 * ## Why a bridge, and for which kernel
 *
 * A plugin that mounts a door on the kernel's `http.server` serves it only
 * where there is one. A hosted tenant kernel owns no socket and so registers no
 * `http.server`: its host mounts `createHonoApp`'s `/api/v1/*` catch-all,
 * which hands every request no other route claims to `dispatch()`, and with no
 * domain for the door's path the answer was the dispatcher's
 * `404 ROUTE_NOT_FOUND`. The bridge is ruling A on #22438, applied to each
 * member of the class: the dispatcher owns the registration (ADR-0076 D11),
 * the plugin serves the request through one member that runs the very
 * registration its self-hosted mount runs, and the self-hosted mount is
 * untouched. `comments.ts` is the same bridge, written out for its three
 * doors.
 *
 * ## The claim is exact
 *
 * The registry claims the prefix for the doors' methods only; the handler then
 * claims only the doors' method and path shapes and answers every other one
 * with the dispatcher's ordinary miss, exactly what it answered before the
 * domain existed. The member never runs for one.
 *
 * ## The request is forwarded, never read
 *
 * Neither the body nor the parsed `body` handed to `dispatch()` is read here:
 * the member owns the read, and what it receives is the transport's own
 * request (`context.request`), at the door's wire path. A request that arrived
 * under the environment-scoped spelling is handed on with its URL rewritten to
 * the wire path and its body still unread. A body the transport already
 * consumed would reach the member empty, so that is answered loudly as a
 * server fault instead.
 *
 * ## The member is the only judge of the caller
 *
 * No anonymous-deny, no session read, no `ExecutionContext` handed on: the
 * member resolves the caller from the request's own credentials, the rule the
 * self-hosted mount applies. ⛔ These paths have NO entry on either
 * dispatcher preamble gate (the ADR-0069 auth-gate allow-list, and
 * `HttpDispatcher.enforceProjectMembership`), so a session that still owes an
 * authentication step, or a signed-in caller who is not a member of the
 * request's environment, is stopped before the member runs: stricter than the
 * self-hosted mount, never looser. One exception, outside this bridge's
 * judgement: the calendar link read (`calendar-feeds.ts`) is skipped by the
 * membership gate, as the public share-link resolve is, because its token is
 * its only credential.
 *
 * ## The slot is the REQUEST kernel's, read per request
 *
 * The member is looked up with {@link readDoorSlot}, the reader every
 * dispatcher door bridge reads its member through: the request's own
 * resolved kernel, never the host kernel's scoped fallback. Each of these
 * doors writes a row through the engine of the kernel whose member serves it,
 * so a tenant kernel that lacks the member must answer `501`, ⛔ never be
 * served by the host's member over the host's data. Read on every request,
 * never recorded (AGENTS.md, "Startup registry reads"). An empty slot or a
 * service without the member answers `501 NOT_IMPLEMENTED`, ⛔ never the
 * dispatcher's `404 ROUTE_NOT_FOUND`: the route IS mounted, and what is
 * missing is the implementation behind it.
 *
 * ## The `501` is in the request's language
 *
 * [#37273] The two `501` sentences are the operation-message catalog's
 * (`own_door_service_unregistered`, `own_door_member_missing`), rendered in
 * the request's top `Accept-Language` tag (`preferredLocaleFromHeader`, no
 * q-value negotiation: the platform's existing reading, and the print door's
 * own for its 5xx). The bridge holds no `ExecutionContext` and no `i18n`
 * service, so the header is the only source and no `errors.own_door_*`
 * override is consulted. The door's noun is a catalog key too
 * ({@link OwnDoorBridge.nounKey}), required so no bridge ships an English-only
 * `501`; a plural noun ({@link OwnDoorBridge.nounPlural}) reads the `_plural`
 * pair of sentences, so the English verb agrees. Only the language moves: the
 * code and the status are unchanged, and no `userMessage` is added. The slot, member and
 * package names are identifiers and stay as written.
 */

import { INTERNAL_ERROR_MESSAGE } from '@objectstack/types';
import { operationUserMessage } from '@objectstack/core';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import type { ServiceSlotContract, ServiceSlotContracts } from '@objectstack/spec/contracts';
import type { HttpProtocolContext, HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps, DomainRequest, DomainRoute } from '../domain-handler-registry.js';

/** One door's method and route pattern, as a dispatcher path (API prefix stripped). */
export interface OwnDoorShape {
    readonly method: 'DELETE' | 'PATCH' | 'PUT' | 'POST' | 'GET';
    readonly pattern: string;
}

/** What one bridge forwards, and to whom. */
export interface OwnDoorBridge {
    /** The prefix the registry claims (a segment claim, narrowed by the handler). */
    readonly prefix: string;
    /** The doors, in the self-hosted mount's order. */
    readonly doors: readonly OwnDoorShape[];
    /** The service slot the member lives on. */
    readonly slot: string;
    /** The member's name on that slot's service. */
    readonly member: string;
    /** The package that registers the slot, named in the `501` for an empty slot. */
    readonly producer: string;
    /**
     * The doors' noun for answers and log lines, e.g. `the personal view door`.
     * It ends in `door` or `doors`, which is what says it is plural
     * (`nounPlural`), pinned by `own-door-bridge.test.ts`.
     */
    readonly noun: string;
    /**
     * [#37273] The operation-message catalog key of {@link noun} (its English
     * text is `noun`'s, byte for byte), which puts the bridge's `501` in the
     * request's language. Required (#37610): a bridge cannot ship English-only.
     */
    readonly nounKey: string;
    /**
     * [#37610] {@link noun} is plural (`the … doors`): the `501` reads the
     * catalog's `_plural` sentences, so the English says "are".
     */
    readonly nounPlural?: true;
    /** The log tag, e.g. `personal-views`. */
    readonly tag: string;
}

/** The wire prefix the doors are mounted under by their plugins (their routes are fixed at `/api/v1`). */
const DOOR_WIRE_PREFIX = '/api/v1';

/**
 * Is `method path` one of `doors`? `path` is the dispatcher's clean path; each
 * `:id` matches one non-empty segment.
 */
export function matchOwnDoorPath(doors: readonly OwnDoorShape[], method: string, path: string): boolean {
    const verb = method.toUpperCase();
    const got = path.split('/');
    return doors.some((door) => {
        if (door.method !== verb) return false;
        const want = door.pattern.split('/');
        return want.length === got.length
            && want.every((segment, i) => (segment.startsWith(':') ? got[i].length > 0 : segment === got[i]));
    });
}

/** The registry entry for `bridge`. */
export function createOwnDoorBridgeDomain(deps: DomainHandlerDeps, bridge: OwnDoorBridge): DomainRoute {
    return {
        prefix: bridge.prefix,
        match: 'segment',
        methods: [...new Set(bridge.doors.map((door) => door.method))],
        handler: (req, context) => handleOwnDoorBridgeRequest(deps, bridge, req, context),
    };
}

/**
 * The transport's request, addressed at the door's wire path. Handed on as it
 * is when it already is; otherwise a copy at the wire path whose body is the
 * original's unread stream.
 */
function atWirePath(request: Request, cleanPath: string): Request {
    const url = new URL(request.url);
    const wirePath = DOOR_WIRE_PREFIX + cleanPath;
    if (url.pathname === wirePath) return request;
    url.pathname = wirePath;
    const init: RequestInit & { duplex?: 'half' } = {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
    };
    if (request.body) {
        init.body = request.body;
        init.duplex = 'half';
    }
    return new Request(url, init);
}

/** Forward one door request to the request kernel's member and return its `Response` untouched. */
export async function handleOwnDoorBridgeRequest(
    deps: DomainHandlerDeps,
    bridge: OwnDoorBridge,
    req: DomainRequest,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    // Not one of the doors: the dispatcher's ordinary miss, the answer the
    // path got before this domain existed.
    if (!matchOwnDoorPath(bridge.doors, req.method, req.path)) {
        return { handled: true, response: deps.routeNotFound(req.path) };
    }

    const service = await readDoorSlot(deps, context, bridge.slot) as Record<string, unknown> | undefined;
    if (!service) {
        return bridgeNotImplemented(deps, bridge, context, 'own_door_service_unregistered', { producer: bridge.producer });
    }
    const member = service[bridge.member];
    if (typeof member !== 'function') {
        return bridgeNotImplemented(deps, bridge, context, 'own_door_member_missing', { member: bridge.member });
    }

    const request = context.request as Request;
    const logger = deps.logger ?? console;

    if (request?.bodyUsed === true) {
        logger?.error?.(
            `[${bridge.tag}] the request body was consumed before the ${bridge.prefix} domain could forward it: `
            + 'the HTTP transport must hand the dispatcher the request with its body unread; the client was '
            + 'answered 500 rather than the answer the door would have given',
        );
        return { handled: true, response: deps.error(INTERNAL_ERROR_MESSAGE, 500) };
    }

    try {
        const result = await (member as (request: Request) => Promise<Response>).call(service, atWirePath(request, req.path));
        return { handled: true, result };
    } catch (err) {
        // As `/comments`: the member owns every answer it means to give, so a
        // throw out of it is unattributable here and its message never reaches
        // the client. The original error goes to the server log.
        logger?.error?.(
            `[${bridge.tag}] the ${bridge.slot} service threw while serving ${bridge.noun}; the client was answered `
            + 'with a sanitised 500: the message is withheld unconditionally, and this line is where the '
            + 'original error is read',
            err instanceof Error ? err : new Error(String(err)),
        );
        return { handled: true, response: deps.error(INTERNAL_ERROR_MESSAGE, 500) };
    }
}

/**
 * The service on a door's slot, read off the REQUEST's own kernel and nowhere
 * else: a door is served only by the request's own kernel.
 *
 * A door member is closed over the kernel that registered it, so a request
 * kernel without the slot is the door's typed not-available answer (`501`),
 * ⛔ never a member found on another kernel. On a host with one kernel the
 * request's kernel IS that kernel, so the answer there is the one it always was.
 *
 * Typed as `getRequestKernelService` is: a slot in `ServiceSlotContracts` reads
 * as its contract, any other name as an untyped value the caller casts.
 *
 * What `own-door-bridge.test.ts` holds, exactly: every non-test module under
 * `src/domains/` that takes the transport's request whole
 * (`context.request as Request`) or is built on this file's shared bridge body
 * reads no service through `deps.resolveService`, `deps.resolveServiceOrLoud`,
 * `deps.getService` or a `deps.getObjectQL` given an environment id, and each such
 * module that reads a slot reads it through this. A module that hands the
 * request on some other way is outside that net.
 *
 * A kernel that throws for an unregistered name reads as an empty slot. Read
 * on every request, never recorded (AGENTS.md, "Startup registry reads").
 */
export function readDoorSlot<K extends keyof ServiceSlotContracts>(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    slot: K,
): Promise<ServiceSlotContract<K> | undefined>;
export function readDoorSlot(deps: DomainHandlerDeps, context: HttpProtocolContext, slot: string): Promise<any>;
export async function readDoorSlot(deps: DomainHandlerDeps, context: HttpProtocolContext, slot: string): Promise<unknown> {
    try {
        return (await deps.getRequestKernelService(context, slot)) ?? undefined;
    } catch {
        return undefined;
    }
}

/**
 * [#37737] The answer for a `501` whose sentence is in the request's language
 * (read by {@link requestLocaleOf}), with the `Vary: Accept-Language` such a
 * body owes. A `501` is cacheable by default (RFC 9111 §4.2.2: a shared cache
 * may store it with no explicit freshness), so without the header a cache in
 * front of the API could hand one reader's language to the next. Every door
 * that answers a localized `501` answers through this.
 *
 * [#38139] `faultLogMessage` is the same sentence in English. A `501` is a
 * declared capability absence, logged once per route per process
 * (`logServerFault`, `@objectstack/types`), so the operator's line prints the
 * English (the answer's `faultLogMessage`, never written to the wire) rather
 * than the language of whichever request reached the route first.
 */
export function localizedNotImplemented(deps: DomainHandlerDeps, message: string, faultLogMessage: string): HttpDispatcherResult {
    const response = deps.error(message, 501) as NonNullable<HttpDispatcherResult['response']>;
    return {
        handled: true,
        response: { ...response, headers: { ...(response.headers ?? {}), Vary: 'Accept-Language' }, faultLogMessage },
    };
}

/**
 * [#37737] {@link localizedNotImplemented} for one sentence of the operation
 * message catalog, in the request's top `Accept-Language` tag.
 */
export function catalogNotImplemented(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    key: string,
    params?: Record<string, unknown>,
): HttpDispatcherResult {
    return localizedNotImplemented(
        deps,
        operationUserMessage(key, { locale: requestLocaleOf(context) }, params),
        operationUserMessage(key, { locale: FAULT_LOG_LOCALE }, params),
    );
}

/** The language of the operator's fault log line: the catalog's source language. */
const FAULT_LOG_LOCALE = 'en';

/** A bridge's `501`: its sentence in the request's language, and in English for the fault log. */
function bridgeNotImplemented(
    deps: DomainHandlerDeps,
    bridge: OwnDoorBridge,
    context: HttpProtocolContext,
    messageKey: 'own_door_service_unregistered' | 'own_door_member_missing',
    params: Record<string, string>,
): HttpDispatcherResult {
    return localizedNotImplemented(
        deps,
        notImplementedSentence(bridge, requestLocaleOf(context), messageKey, params),
        notImplementedSentence(bridge, FAULT_LOG_LOCALE, messageKey, params),
    );
}

/** A `501` sentence of the catalog, in `locale`. */
function notImplementedSentence(
    bridge: OwnDoorBridge,
    locale: string | undefined,
    messageKey: 'own_door_service_unregistered' | 'own_door_member_missing',
    params: Record<string, string>,
): string {
    const caller = { locale };
    const noun = operationUserMessage(bridge.nounKey, caller);
    const key = bridge.nounPlural ? `${messageKey}_plural` : messageKey;
    return operationUserMessage(key, caller, { door: capitalize(noun), slot: bridge.slot, ...params });
}

/**
 * The request's top `Accept-Language` tag, from a fetch `Request` or a plain
 * header record: the language of an own door's `501`. The doors that are not
 * bridges reach it through {@link catalogNotImplemented} for their own `501`s:
 * the comment doors (`comments.ts`) and the webhook redelivery door
 * (`webhooks.ts`, both #37610), the approval action-page door (`approvals.ts`)
 * and the inbound automation hooks (`automation-hooks.ts`, both #37662), and
 * the other domain modules' `501`s (#37811), `capabilityUnavailable`
 * (`unavailable.ts`, #37864) among them. Two callers read it directly: the
 * activation door (`catalog-activation.ts`), for the noun its `501` names in
 * the same language, and `capabilityUnavailableMessageFor`
 * (`unavailable.ts`), for the custom-endpoint flow target's `501`, which
 * builds its own envelope.
 */
export function requestLocaleOf(context: HttpProtocolContext): string | undefined {
    const headers = (context.request as { headers?: unknown } | undefined)?.headers as
        | { get?: (name: string) => string | null }
        | Record<string, unknown>
        | undefined;
    if (!headers) return undefined;
    const value = typeof headers.get === 'function'
        ? headers.get('accept-language')
        : (headers as Record<string, unknown>)['accept-language'] ?? (headers as Record<string, unknown>)['Accept-Language'];
    const header = Array.isArray(value) ? value[0] : value;
    return preferredLocaleFromHeader(typeof header === 'string' ? header : undefined);
}

function capitalize(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}
