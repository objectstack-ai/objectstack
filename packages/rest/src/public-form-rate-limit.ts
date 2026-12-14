// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-form, per-client-address limit of the two anonymous form doors
 * (`GET {basePath}/forms/:slug` and `POST {basePath}/forms/:slug/submit`,
 * `form-routes.ts`).
 *
 * ## The rule
 *
 * A door that admits an anonymous caller carries a per-address limit
 * (ADR-0121 D6; ADR-0138 D7). The form doors carry it BUILT IN and ALWAYS ON,
 * with the fixed platform numbers below: no authorable key and no
 * configuration switch turns it off or moves it. Over the limit a door answers
 * `429` with `Retry-After` (whole seconds), in the platform's one error
 * envelope, as every other `429` does: `{ success: false, error: { code:
 * 'RATE_LIMIT_EXCEEDED', message, httpStatus: 429, details: { retryAfterSeconds } } }`
 * (`publicFormRateLimitRefusal`).
 *
 * - **One budget per form and address, per door, per server.** The server
 *   owns ONE {@link PublicFormBudget}, shared by every base it mounts the
 *   doors on. A request is counted under the kernel that answers its form —
 *   the environment id the server RESOLVED for it (`resolveRequestEnvironmentId`,
 *   the id the kernel manager is asked for), or {@link PUBLIC_FORM_SERVER_SCOPE}
 *   wherever the server's own kernel answers. So every mount, and every
 *   spelling of the environment, that reaches the same form reaches the same
 *   budget.
 * - **Counted only for an open form, before what was sent is read.** A door
 *   spends the budget once the slug has resolved to an open form, and before
 *   it reads, validates or writes anything the caller sent, so a refused
 *   submission costs the same as an accepted one. A slug that names no open
 *   form spends nothing: counting before the form resolves would key the
 *   store on whatever slug a caller sends, so callers, not the forms an author
 *   opened, would decide how many counters the store holds. A not-found answer
 *   costs the caller the inbound limit (`server.security.rateLimit`) where one
 *   is armed.
 * - **The address is the platform's one client-address trust rule**
 *   (`IAuthService.resolveClientAddress`, reached through
 *   `credentialUseClientFor` in `@objectstack/core`): forwarded headers count
 *   only where the deployment declared a trusted proxy. A request whose
 *   address the server cannot establish counts under ONE shared
 *   `unestablished` key per form and door — it over-throttles rather than
 *   fail open, the choice the inbound limiter makes — and the server says so
 *   once, at the first such request. A lookup of the auth service that fails
 *   (rather than finding none registered) is logged once and counts the same
 *   way. A request counted under its transport peer's address while it
 *   carries a forwarded-address header the rule did not believe is said once
 *   too: that peer is likely a proxy the deployment has not declared, and the
 *   notice names `server.trustProxy`, the declaration that makes each visitor
 *   count under its own address.
 *
 * ## The numbers
 *
 * {@link PUBLIC_FORM_RATE_LIMIT}: 20 requests per door, per form, per address,
 * per 60-second fixed window. The precedent for an anonymous door is 10 per
 * 60 s (the invitation preview, `INVITATION_PREVIEW_RATE_LIMIT` in
 * `@objectstack/plugin-auth`). A public form is filled by many people, and an
 * office behind one shared address is an ordinary reader of one, so the form
 * doors take twice the precedent. Each door counts on its own, so loading a
 * form does not spend its submit budget.
 *
 * ## Where it counts
 *
 * ADR-0069 D2: counters live in a SHARED store — the kernel `cache` service —
 * so that a deployment of several server processes enforces one limit, with a
 * per-process store as the announced fallback. The budget asks for the `cache`
 * service of the kernel that answers the form at every count (never at boot: a
 * cache can register after this package), and counts there when one is
 * registered. Without one, or while it fails, it counts in this process and
 * says so once; several processes then each count on their own, so a caller's
 * effective limit is the per-process number times the processes its requests
 * reach. The per-process store is bounded ({@link PUBLIC_FORM_RATE_LIMIT_MAX_KEYS}):
 * expired windows are pruned before a new key is admitted, and past the bound
 * the oldest windows are dropped, never the whole map.
 *
 * Inside one process one key's read, count and write run one at a time, so
 * requests arriving together never both read the same count. Across processes
 * sharing one cache the count is read-modify-write, as the inbound limiter's
 * is: `ICacheService` has no atomic increment.
 */

import { credentialUseClientFor, isServiceNotRegisteredError } from '@objectstack/core';

/** At most `max` requests per door, per form, per client address, per `window` seconds. */
export const PUBLIC_FORM_RATE_LIMIT = { window: 60, max: 20 } as const;

/** The most live windows the per-process store keeps (see the module header). */
export const PUBLIC_FORM_RATE_LIMIT_MAX_KEYS = 10_000;

/** The key a request whose client address the server cannot establish counts under. */
export const PUBLIC_FORM_UNESTABLISHED_ADDRESS = 'unestablished';

/** The scope a request counts under wherever the server's own kernel answers the form. */
export const PUBLIC_FORM_SERVER_SCOPE = 'server';

/** The prefix of every counter key the budget writes into the kernel `cache` service. */
export const PUBLIC_FORM_CACHE_KEY_PREFIX = 'os:rest:public-form-limit:';

/** The door a request arrived at: each counts on its own. */
export type PublicFormDoor = 'resolve' | 'submit';

/** What one request is counted against. */
export interface PublicFormRateLimitSubject {
    door: PublicFormDoor;
    /**
     * The kernel that answers the form: `environment:` and the resolved
     * environment id, or {@link PUBLIC_FORM_SERVER_SCOPE}.
     */
    scope: string;
    /** The form's slug, as the door resolved it. */
    slug: string;
    /** The address the server established for the caller; `undefined` when it could not. */
    clientAddress: string | undefined;
}

/** The limiter's answer for one request. */
export type PublicFormRateLimitVerdict =
    | { admitted: true }
    | { admitted: false; retryAfterSeconds: number };

/**
 * The `429` a door answers when the verdict is not admitted: the members of
 * the platform's error envelope (`{ success: false, error: { code, message,
 * httpStatus, details } }`) that the door hands its one envelope writer.
 */
export interface PublicFormRateLimitRefusal {
    status: 429;
    headers: { 'Retry-After': string };
    code: 'RATE_LIMIT_EXCEEDED';
    message: string;
    details: { retryAfterSeconds: number };
}

/** The two members of the kernel `cache` service (`ICacheService`) the budget counts with. */
export interface PublicFormCounterStore {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set<T = unknown>(key: string, value: T, ttl?: number): Promise<void>;
}

/** Where the budget's one-time operator notices go. */
export type PublicFormRateLimitWarn = (message: string, meta?: Record<string, unknown>) => void;

export interface PublicFormRateLimiterOptions {
    /** The clock, in epoch milliseconds. */
    now?: () => number;
    /** The per-process store bound; defaults to {@link PUBLIC_FORM_RATE_LIMIT_MAX_KEYS}. */
    maxKeys?: number;
    /** Where each operator notice is said, once. */
    warn?: PublicFormRateLimitWarn;
}

interface Window {
    count: number;
    /** Epoch ms at which this window ends. */
    resetAt: number;
}

/**
 * Say each notice once per instance. The meta carries the notice's id under
 * `notice` (`unestablished`, `per-process`, `store-failed`, `lookup:auth`,
 * `lookup:cache`, `forwarded-unbelieved`), so a reader tells the notices apart
 * without parsing prose.
 */
class Notices {
    private readonly said = new Set<string>();
    constructor(private readonly warn: PublicFormRateLimitWarn | undefined) {}
    once(id: string, message: string, meta?: Record<string, unknown>): void {
        if (this.said.has(id)) return;
        this.said.add(id);
        this.warn?.(message, { notice: id, ...meta });
    }
}

/** A thrown value as something a structured log keeps (an `Error`'s fields are not enumerable). */
function errorMeta(err: unknown): Record<string, unknown> {
    return { error: err instanceof Error ? err : new Error(String(err)) };
}

const UNESTABLISHED_NOTICE =
    '[REST] anonymous form doors: a request arrived whose client address the server cannot establish, so the '
    + 'per-form, per-address limit counts every such request under ONE shared key per form and door, and those '
    + 'callers throttle each other. Fix by registering the auth service, serving through an adapter that reports '
    + 'the socket address, or terminating on a proxy you control and declaring it in `server.trustProxy`.';

const PER_PROCESS_NOTICE =
    '[REST] anonymous form doors: no `cache` service is registered, so the per-form, per-address limit counts in '
    + 'this process. Behind several server processes each counts on its own, and a caller\'s effective limit is '
    + 'the limit times the processes its requests reach; nothing else about the deployment looks wrong. Register '
    + 'a `cache` service every process reaches to count in one store (ADR-0069 D2).';

const STORE_FAILED_NOTICE =
    '[REST] anonymous form doors: the `cache` service failed while counting the per-form, per-address limit; '
    + 'each request it fails counts in this process instead (ADR-0069 D2).';

const AUTH_LOOKUP_FAILED_NOTICE =
    '[REST] anonymous form doors: the auth service could not be reached to establish a caller\'s address; such '
    + 'requests count under the one shared key for an unestablished address.';

const FORWARDED_UNBELIEVED_NOTICE =
    '[REST] anonymous form doors: a request carried a forwarded-address header (`X-Forwarded-For`, `X-Real-IP` or '
    + '`Forwarded`) that the client-address trust rule did not believe, so the per-form, per-address limit counted '
    + 'it under the address of the peer that sent it. Behind a reverse proxy that peer is the proxy, not the '
    + 'visitor. If this server sits behind one, declare it in `server.trustProxy` (and have it set '
    + '`X-Forwarded-For` or `X-Real-IP`) so each visitor counts under its own address.';

/** The forwarded-address headers whose presence the notice above reads, lower-cased. */
const FORWARDED_ADDRESS_HEADERS: readonly string[] = ['x-forwarded-for', 'x-real-ip', 'forwarded'];

/** Whether a header value carries anything. */
function hasValue(value: unknown): boolean {
    if (typeof value === 'string') return value.trim() !== '';
    return Array.isArray(value) && value.some((v) => String(v).trim() !== '');
}

/**
 * Whether a request's headers carry a forwarded-address header, read as a
 * `Headers` object or as a plain record. Presence only: the value is never
 * read as an address here.
 */
function carriesForwardedAddress(headers: unknown): boolean {
    if (!headers || typeof headers !== 'object') return false;
    try {
        const h = headers as { get?: (name: string) => unknown } & Record<string, unknown>;
        if (typeof h.get === 'function' && !Array.isArray(headers)) {
            return FORWARDED_ADDRESS_HEADERS.some((name) => hasValue(h.get!(name)));
        }
        return Object.entries(h).some(([name, value]) => FORWARDED_ADDRESS_HEADERS.includes(name.toLowerCase()) && hasValue(value));
    } catch {
        return false;
    }
}

const CACHE_LOOKUP_FAILED_NOTICE =
    '[REST] anonymous form doors: the `cache` service could not be reached; the per-form, per-address limit '
    + 'counts in this process for such requests (ADR-0069 D2).';

/** Read back a stored window. Cache adapters hand back the stored string or the original value. */
function parseStoredWindow(raw: unknown): Window | undefined {
    let value: unknown = raw;
    if (typeof raw === 'string') {
        try { value = JSON.parse(raw); } catch { return undefined; }
    }
    if (typeof value !== 'object' || value === null) return undefined;
    const { n, exp } = value as { n?: unknown; exp?: unknown };
    if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return undefined;
    return { count: n, resetAt: exp };
}

function verdictOf(window: Window, nowMs: number): PublicFormRateLimitVerdict {
    if (window.count <= PUBLIC_FORM_RATE_LIMIT.max) return { admitted: true };
    return { admitted: false, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - nowMs) / 1000)) };
}

/**
 * The fixed-window counter behind the form doors: in the store it is handed
 * (the kernel `cache` service) when there is one, in a bounded per-process map
 * otherwise.
 */
export class PublicFormRateLimiter {
    private readonly windows = new Map<string, Window>();
    private readonly tails = new Map<string, Promise<void>>();
    private readonly now: () => number;
    private readonly maxKeys: number;
    private readonly notices: Notices;

    constructor(options: PublicFormRateLimiterOptions = {}) {
        this.now = options.now ?? Date.now;
        this.maxKeys = Math.max(1, Math.floor(options.maxKeys ?? PUBLIC_FORM_RATE_LIMIT_MAX_KEYS));
        this.notices = new Notices(options.warn);
    }

    /** Count one request against its subject's window, and say whether it is admitted. */
    async take(subject: PublicFormRateLimitSubject, store?: PublicFormCounterStore): Promise<PublicFormRateLimitVerdict> {
        if (!subject.clientAddress) this.notices.once('unestablished', UNESTABLISHED_NOTICE);
        const key = publicFormRateLimitKey(subject);
        if (!store) {
            this.notices.once('per-process', PER_PROCESS_NOTICE);
            return this.takeInProcess(key);
        }
        try {
            return await this.oneAtATime(key, () => this.takeInStore(store, key));
        } catch (err) {
            this.notices.once('store-failed', STORE_FAILED_NOTICE, errorMeta(err));
            return this.takeInProcess(key);
        }
    }

    /** @internal test seam: the live windows the per-process store holds. */
    get size(): number {
        return this.windows.size;
    }

    private async takeInStore(store: PublicFormCounterStore, key: string): Promise<PublicFormRateLimitVerdict> {
        const nowMs = this.now();
        const storeKey = PUBLIC_FORM_CACHE_KEY_PREFIX + key;
        let window = parseStoredWindow(await store.get<unknown>(storeKey));
        if (!window || window.resetAt <= nowMs) {
            window = { count: 0, resetAt: nowMs + PUBLIC_FORM_RATE_LIMIT.window * 1000 };
        }
        window.count += 1;
        const ttlSeconds = Math.max(1, Math.ceil((window.resetAt - nowMs) / 1000));
        await store.set(storeKey, JSON.stringify({ n: window.count, exp: window.resetAt }), ttlSeconds);
        return verdictOf(window, nowMs);
    }

    private takeInProcess(key: string): PublicFormRateLimitVerdict {
        const nowMs = this.now();
        let window = this.windows.get(key);
        if (!window || window.resetAt <= nowMs) {
            this.windows.delete(key);
            this.makeRoom(nowMs);
            window = { count: 0, resetAt: nowMs + PUBLIC_FORM_RATE_LIMIT.window * 1000 };
            this.windows.set(key, window);
        }
        window.count += 1;
        return verdictOf(window, nowMs);
    }

    /** Run one key's tasks one at a time, in arrival order; other keys run alongside. */
    private oneAtATime<T>(key: string, task: () => Promise<T>): Promise<T> {
        const previous = this.tails.get(key) ?? Promise.resolve();
        const run = previous.then(task);
        const tail = run.then(() => undefined, () => undefined);
        this.tails.set(key, tail);
        void tail.then(() => {
            if (this.tails.get(key) === tail) this.tails.delete(key);
        });
        return run;
    }

    /** Prune expired windows; past the bound, drop the oldest until one more fits. */
    private makeRoom(nowMs: number): void {
        if (this.windows.size < this.maxKeys) return;
        for (const [k, w] of this.windows) if (w.resetAt <= nowMs) this.windows.delete(k);
        // A Map iterates in insertion order, and a window is re-inserted when
        // it restarts, so the first keys are the oldest windows.
        for (const k of this.windows.keys()) {
            if (this.windows.size < this.maxKeys) break;
            this.windows.delete(k);
        }
    }
}

/** The counter key of one subject. The parts are joined unambiguously. */
export function publicFormRateLimitKey(subject: PublicFormRateLimitSubject): string {
    return JSON.stringify([
        subject.door,
        subject.scope,
        subject.slug,
        subject.clientAddress || PUBLIC_FORM_UNESTABLISHED_ADDRESS,
    ]);
}

/**
 * The `429` answer for a refused verdict, in the platform's error envelope:
 * the code, status and `details.retryAfterSeconds` every other platform `429`
 * answers, with `Retry-After` carrying the same whole seconds.
 */
export function publicFormRateLimitRefusal(retryAfterSeconds: number): PublicFormRateLimitRefusal {
    const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
    return {
        status: 429,
        headers: { 'Retry-After': String(seconds) },
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests for this form from this address. Try again after the interval in the Retry-After header.',
        details: { retryAfterSeconds: seconds },
    };
}

/** A kernel, as far as the budget reads one. */
interface PublicFormBudgetKernel {
    getServiceAsync<T = unknown>(name: string): Promise<T>;
}

/**
 * What the budget reads of the server that owns it. Each member is read at
 * count time, so a provider wired, or a service registered, after the server
 * was built is the one a request reaches.
 */
export interface PublicFormBudgetHost {
    /** The server's one environment resolution (`RestServer#resolveRequestEnvironmentId`). */
    resolveRequestEnvironmentId(environmentId: string | undefined, req: unknown): Promise<string | undefined>;
    /** The server's kernel manager, when one is wired. */
    kernelManager(): { getOrCreate(environmentId: string): Promise<PublicFormBudgetKernel> } | undefined;
    /** The single-kernel auth service provider, when one is wired. */
    authService(environmentId: string | undefined): Promise<unknown>;
    /** The single-kernel by-name service lookup, when one is wired. */
    kernelService(name: string, environmentId: string | undefined): Promise<unknown>;
}

/** Where a request counts: the scope, the store, and the caller's address. */
interface PublicFormCountingPlace {
    scope: string;
    store: PublicFormCounterStore | undefined;
    clientAddress: string | undefined;
}

function isCounterStore(value: unknown): value is PublicFormCounterStore {
    return typeof (value as PublicFormCounterStore | undefined)?.get === 'function'
        && typeof (value as PublicFormCounterStore | undefined)?.set === 'function';
}

/**
 * The form doors' budget: ONE per server, whatever bases it mounts the doors
 * on (see the module header for the rule it holds).
 */
export class PublicFormBudget {
    private readonly limiter: PublicFormRateLimiter;
    private readonly notices: Notices;

    constructor(private readonly host: PublicFormBudgetHost, options: PublicFormRateLimiterOptions = {}) {
        this.limiter = new PublicFormRateLimiter(options);
        this.notices = new Notices(options.warn);
    }

    /**
     * Count one request at `door` for the form `slug` resolved, and say whether
     * it is admitted. `environmentId` is the mount's URL segment, or
     * `undefined` on the unscoped base. A failure to resolve the environment or
     * its kernel is thrown: the door answers it as it answers any failure, and
     * admits nothing.
     */
    async take(
        door: PublicFormDoor,
        environmentId: string | undefined,
        slug: string,
        req: any,
    ): Promise<PublicFormRateLimitVerdict> {
        const place = await this.placeOf(environmentId, req);
        return this.limiter.take({ door, scope: place.scope, slug, clientAddress: place.clientAddress }, place.store);
    }

    /** @internal test seam: the counter underneath. */
    get counter(): PublicFormRateLimiter {
        return this.limiter;
    }

    /**
     * Which kernel answers the form, read the way `RestServer#resolveProtocol`
     * reads it: the reserved `platform` id and an unresolved environment are
     * the server's own kernel, and so is every environment where no kernel
     * manager is wired.
     */
    private async placeOf(environmentId: string | undefined, req: any): Promise<PublicFormCountingPlace> {
        const resolved = environmentId === 'platform'
            ? undefined
            : await this.host.resolveRequestEnvironmentId(environmentId, req);
        const envId = resolved === 'platform' ? undefined : resolved;
        const kernelManager = this.host.kernelManager();
        const kernel = envId && kernelManager ? await kernelManager.getOrCreate(envId) : undefined;
        const scope = kernel && envId ? `environment:${envId}` : PUBLIC_FORM_SERVER_SCOPE;

        const authService = await this.lookUp('auth', AUTH_LOOKUP_FAILED_NOTICE, async () => {
            const own = kernel ? await this.kernelServiceOrUndefined(kernel, 'auth') : undefined;
            return own ?? await this.host.authService(envId);
        });
        const peer = typeof req?.remoteAddress === 'string' && req.remoteAddress ? req.remoteAddress : undefined;
        const client = credentialUseClientFor(authService as any, { headers: req?.headers, remoteAddress: peer });
        const clientAddress = client.transport === 'http' ? client.address : undefined;
        // Counted under the transport peer while a forwarded-address header
        // rode along: the rule did not believe it, so the peer is likely a
        // proxy the deployment has not declared. Said once.
        if (clientAddress && clientAddress === peer && carriesForwardedAddress(req?.headers)) {
            this.notices.once('forwarded-unbelieved', FORWARDED_UNBELIEVED_NOTICE);
        }

        const cache = await this.lookUp('cache', CACHE_LOOKUP_FAILED_NOTICE, () => (kernel
            ? this.kernelServiceOrUndefined(kernel, 'cache')
            : this.host.kernelService('cache', envId)));
        return { scope, store: isCounterStore(cache) ? cache : undefined, clientAddress };
    }

    /** A service a kernel serves, `undefined` when the kernel registers none. */
    private async kernelServiceOrUndefined(kernel: PublicFormBudgetKernel, name: string): Promise<unknown> {
        try {
            return await kernel.getServiceAsync(name);
        } catch (err) {
            if (isServiceNotRegisteredError(err)) return undefined;
            throw err;
        }
    }

    /** A lookup whose failure is said once and read as "none". */
    private async lookUp(id: string, notice: string, read: () => Promise<unknown>): Promise<unknown> {
        try {
            return await read();
        } catch (err) {
            this.notices.once(`lookup:${id}`, notice, errorMeta(err));
            return undefined;
        }
    }
}
