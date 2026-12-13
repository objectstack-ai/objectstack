// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Inbound rate limiting — the seam between the authored
 * `server.security.rateLimit` budget and a request that actually gets a 429.
 *
 * ## Why this file exists (#4910, #4937, #4686)
 *
 * `packages/spec` declared three `RateLimitConfig` embeddings and the repo had
 * ZERO readers for any of them: an author wrote a budget, it parsed, and nothing
 * happened (#4686). `runtime/security/rate-limit.ts` held a token bucket whose
 * comments claimed, in the present tense, to be wired into the dispatcher — it
 * had no call sites at all (#4937). Two halves of one mechanism, neither
 * touching the other, each documented as if it did.
 *
 * This module is the connective tissue the maintainer adjudicated on
 * 2026-08-03: a NARROW authorable `server:` key (Q1=B), server-level only
 * (Q2=B — endpoint-level `rateLimit` stays knowingly unwired, now tracked by
 * #5040, the endpoint-executor build that #4936 chartered), keyed
 * principal-first with IP fallback and forwarded headers believed
 * only under an explicit `trustProxy` (Q3=C), counting in the kernel cache with
 * an announced per-process fallback (Q4=B / ADR-0069 D2).
 *
 * ## Shape of the thing
 *
 * ```
 *  authored budget            derived bucket             per-request
 *  ────────────────           ──────────────             ───────────
 *  { enabled, windowMs,  →   { capacity,          →     resolveRateLimitKey()
 *    maxRequests }             refillPerSec }            → consume() → 429?
 * ```
 *
 * Every key the authoring surface exposes is consumed here — `enabled` arms it,
 * `windowMs` + `maxRequests` size it, `trustProxy` decides whose address counts.
 * That is the per-key liveness bar #4910 set: no key arrives without its reader.
 */

import type { Middleware, IHttpRequest, IHttpResponse, PluginContext } from '@objectstack/core';
import type { IAuthService } from '@objectstack/spec/contracts';
import { createLazyCounterStore, type CounterStore } from '@objectstack/plugin-auth/rate-limit-storage';
import { readTrustProxy, resolveClientAddress, type ClientAddressTrust } from '@objectstack/plugin-auth/client-address';

import { buildApiError } from '../error-envelope.js';
import { resolveKernelCache } from './kernel-cache.js';
import { resolveSessionPrincipalId } from './resolve-session-principal.js';
import { serializePerKey } from './per-key-serial.js';
import {
    applyTokenBucket,
    bucketIdleTtlSeconds,
    type BucketState,
    type RateLimitBucketConfig,
    type RateLimitDecision,
} from './rate-limit.js';

/**
 * The authored budget, as it arrives from `server.security.rateLimit`
 * (`@objectstack/spec` `ServerRateLimitConfigSchema`). Restated structurally
 * rather than imported as a type so `packages/runtime` keeps depending on the
 * spec's SHAPE, not on a Zod inference chain.
 */
export interface InboundRateLimitBudget {
    /** Arm the limiter. `false` (the default) leaves every request unmetered. */
    enabled?: boolean;
    /** Budget window in milliseconds. */
    windowMs?: number;
    /** Requests permitted per window. */
    maxRequests?: number;
}

/**
 * Derive the token bucket from an authored budget.
 *
 * The mapping (#4686's, confirmed against `RateLimitConfigSchema` on
 * `origin/main`):
 *
 *   capacity     = maxRequests                        — a full bucket absorbs
 *                                                       one whole window's worth
 *                                                       of traffic as a burst
 *   refillPerSec = maxRequests / (windowMs / 1000)    — and sustains exactly the
 *                                                       declared long-run rate
 *
 * Returns `null` when the budget is absent or `enabled` is not set — "not
 * armed" is a normal state, not an error.
 *
 * Throws when the budget is armed but unusable. `maxRequests: 0` or
 * `windowMs: 0` would produce a bucket that can never admit anything or a
 * division by zero, and the schema's `.int()` alone does not exclude them. The
 * error is prescriptive because it surfaces at boot, where the author can still
 * act on it — silently clamping to a default would be the "parses, then does
 * something other than what you wrote" failure this whole issue exists to end.
 */
export function deriveBucketConfig(budget: InboundRateLimitBudget | undefined): RateLimitBucketConfig | null {
    if (!budget?.enabled) return null;

    const maxRequests = budget.maxRequests ?? 100;
    const windowMs = budget.windowMs ?? 60_000;

    if (!Number.isFinite(maxRequests) || maxRequests <= 0) {
        throw new Error(
            `server.security.rateLimit.maxRequests must be greater than 0 (got ${String(budget.maxRequests)}). `
            + 'A zero budget rejects every request including your own health checks; to turn rate limiting off, '
            + 'set `enabled: false` instead.',
        );
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
        throw new Error(
            `server.security.rateLimit.windowMs must be greater than 0 (got ${String(budget.windowMs)}). `
            + 'It is the budget window in MILLISECONDS — 60000 is one minute.',
        );
    }

    return {
        capacity: maxRequests,
        refillPerSec: maxRequests / (windowMs / 1000),
    };
}

/** How a rate-limit key was determined — reported once at boot, and in tests. */
export type RateLimitKeyKind = 'principal' | 'ip' | 'unknown';

export interface RateLimitKeyInput {
    /** Resolved principal id, when the request carried a valid session. */
    principalId?: string;
    /** Request headers, lower-cased as every adapter delivers them. */
    headers?: Record<string, string | string[] | undefined>;
    /** The transport's peer address (`IHttpRequest.remoteAddress`). */
    remoteAddress?: string;
    /** `server.trustProxy`, as `readTrustProxy` reads it — whose forwarded headers to believe. */
    trustProxy: ClientAddressTrust;
    /** Where the client-address rule's one operator warning goes (`resolveClientAddress`). */
    warn?: (message: string) => void;
}

/**
 * Q3=C, in code: the bucket is keyed by **who**, and only falls back to
 * **where** when there is no who.
 *
 *  - a resolved principal keys its own bucket, so one abusive session cannot
 *    spend another user's budget, and a user behind a shared NAT is not
 *    throttled by their neighbours;
 *  - anonymous traffic — credential stuffing, scraping, the traffic that most
 *    needs a limit and has no identity yet — keys off the caller address;
 *  - that address comes from `X-Forwarded-For` / `X-Real-IP` **only** when
 *    `server.trustProxy` was declared. Untrusted, those headers are attacker
 *    input: honouring them by default would let anyone mint unlimited buckets
 *    (bypass) or drain a chosen victim's (weaponise). Undeclared, the address is
 *    the transport peer, which a client cannot influence.
 *
 * When neither is available (a runtime that exposes no peer address, no trusted
 * header) the key is a single shared `ip:unknown` bucket. That deliberately
 * over-throttles rather than failing open: an unlimited unknown is the one
 * outcome a rate limiter must never produce, and the caller announces the
 * condition once — see {@link createInboundRateLimitMiddleware}.
 */
export function resolveRateLimitKey(input: RateLimitKeyInput): { key: string; kind: RateLimitKeyKind } {
    if (input.principalId) return { key: `principal:${input.principalId}`, kind: 'principal' };

    // The address half is the platform's ONE client-address trust rule, shared
    // with plugin-auth's ADR-0069 D5 allow-list and D7 login audit. It lives in
    // `@objectstack/plugin-auth/client-address` because this package depends on
    // plugin-auth, never the other way round.
    const address = resolveClientAddress({
        ...(input.headers ? { headers: input.headers } : {}),
        ...(input.remoteAddress ? { remoteAddress: input.remoteAddress } : {}),
        trustProxy: input.trustProxy,
        ...(input.warn ? { warn: input.warn } : {}),
    });

    if (address) return { key: `ip:${address}`, kind: 'ip' };
    return { key: 'ip:unknown', kind: 'unknown' };
}

/** The stored bucket envelope. Private to this module — every read goes through {@link parseBucket}. */
interface StoredBucket {
    /** tokens */
    t: number;
    /** lastRefill (epoch ms) */
    r: number;
}

/**
 * Read back a bucket envelope. Cache adapters differ on whether a value comes
 * back as the stored string (Redis) or the original object (memory), so both
 * are accepted; anything else is treated as absent, which restarts the bucket
 * full rather than throwing on a live request. Same tolerance, and the same
 * reason, as `plugin-auth`'s `parseCounter`.
 */
function parseBucket(raw: unknown): BucketState | undefined {
    if (raw === undefined || raw === null) return undefined;
    let value: unknown = raw;
    if (typeof raw === 'string') {
        try { value = JSON.parse(raw); } catch { return undefined; }
    }
    if (typeof value !== 'object' || value === null) return undefined;
    const { t, r } = value as Partial<StoredBucket>;
    if (typeof t !== 'number' || !Number.isFinite(t)) return undefined;
    if (typeof r !== 'number' || !Number.isFinite(r)) return undefined;
    return { tokens: t, lastRefill: r };
}

/**
 * A token bucket whose state lives in a {@link CounterStore} — the kernel
 * `cache` service when one is registered, a bounded per-process map otherwise.
 *
 * ADR-0069 D2, and the #4772 lesson it was written from: per-instance counters
 * mean the effective limit is `declared × instances`, which is a SILENT
 * under-enforcement — nothing looks wrong, the limit simply is not the limit.
 * The store is resolved at CONSUME time, never at plugin init, because a cache
 * plugin can register after this one (that exact ordering bug is #4772).
 *
 * Inside one process a bucket admits no more than its budget however many
 * requests for one key arrive at once: the read → refill → spend → write of one
 * key runs through `serializePerKey` (`./per-key-serial.ts`), the same per-key
 * ordering plugin-auth's fixed-window counter uses, so each update reads the
 * state the previous one wrote. Different keys run concurrently.
 *
 * Across nodes it stays read-modify-write in the absence of an atomic
 * primitive, so two nodes sharing one cache can both admit a request at the
 * boundary. That is strictly better than counting per node, and the day
 * `ICacheService` grows an atomic increment this is where it plugs in.
 */
export class SharedTokenBucketLimiter {
    constructor(
        private readonly config: RateLimitBucketConfig,
        private readonly resolveStore: () => Promise<CounterStore>,
        private readonly now: () => number = Date.now,
    ) {}

    consume(key: string, cost = this.config.defaultCost ?? 1): Promise<RateLimitDecision> {
        return serializePerKey(key, () => this.consumeOnce(key, cost));
    }

    /** One read → decide → write of `key`. Only ever run through {@link consume}'s per-key order. */
    private async consumeOnce(key: string, cost: number): Promise<RateLimitDecision> {
        const store = await this.resolveStore();
        const now = this.now();
        const current = parseBucket(await store.get<unknown>(key));
        const { state, decision } = applyTokenBucket(current, this.config, now, cost);
        const envelope: StoredBucket = { t: state.tokens, r: state.lastRefill };
        await store.set(key, JSON.stringify(envelope), bucketIdleTtlSeconds(this.config));
        return decision;
    }
}

/** Minimal logger surface — matches the kernel logger without importing it. */
export interface RateLimitLogger {
    info?(message: string, meta?: unknown): void;
    warn?(message: string, meta?: unknown): void;
}

export interface InboundRateLimitOptions {
    /** The authored `server.security.rateLimit` budget. */
    budget?: InboundRateLimitBudget;
    /**
     * The authored `server.trustProxy`, either form. Read by `readTrustProxy`
     * when the middleware is built, so a malformed trusted-network form fails
     * the boot instead of trusting nobody.
     */
    trustProxy?: unknown;
    /**
     * Resolve the caller's principal id from request headers. Returning
     * `undefined` means anonymous, which is a normal outcome and keys by IP.
     */
    resolvePrincipalId?: (headers: Record<string, string | string[] | undefined>) => Promise<string | undefined>;
    /** Resolve the kernel `cache` service. Called per consume — see ADR-0069 D2. */
    resolveCache: () => Promise<CounterStore | undefined>;
    logger?: RateLimitLogger;
    /**
     * The prefix every line this limiter logs starts with, naming the door it
     * meters. Default `[dispatcher]`.
     */
    logPrefix?: string;
    /**
     * The door's own remedy for a request with no peer address and no trusted
     * forwarded header, said once in the warning that all such callers share
     * one bucket. The string completes that warning's last sentence,
     * "…, or REMEDY.", so it starts lower-case with a preposition and carries
     * no closing period. Default: `by serving through an adapter that reports
     * the socket address`.
     */
    unidentifiedCallerRemedy?: string;
    /** Injectable clock — tests only. */
    now?: () => number;
}

/**
 * HTTP methods that are never metered.
 *
 * A CORS preflight carries no credentials and performs no work; throttling it
 * does not slow an attacker down (they can skip it) but does break every
 * cross-origin caller of a legitimately busy app, in a way that surfaces in the
 * browser as an opaque CORS failure rather than a 429.
 */
const UNMETERED_METHODS = new Set(['OPTIONS']);

/**
 * Build the inbound rate-limit middleware, or `null` when the budget is not
 * armed (so a caller can skip registering anything at all).
 *
 * The 429 body goes through {@link buildApiError} like every other error on
 * this wire surface (#3842), and carries `Retry-After` in seconds — computed
 * from the bucket's own `retryAfterMs`, so the number a client is told to wait
 * is the number the bucket will actually take to refill.
 */
export function createInboundRateLimitMiddleware(opts: InboundRateLimitOptions): Middleware | null {
    const config = deriveBucketConfig(opts.budget);
    if (!config) return null;

    const trustProxy = readTrustProxy(opts.trustProxy);
    const logPrefix = opts.logPrefix ?? '[dispatcher]';
    const unidentifiedCallerRemedy =
        opts.unidentifiedCallerRemedy ?? 'by serving through an adapter that reports the socket address';
    const warn = opts.logger?.warn ? (message: string) => opts.logger?.warn?.(message) : undefined;
    const resolveStore = createLazyCounterStore({
        resolveCache: opts.resolveCache,
        ...(opts.logger ? { logger: opts.logger as { info?(m: string): void; warn?(m: string): void } } : {}),
        subject: 'inbound rate-limit buckets',
        degradedImpact:
            'Until a shared cache is registered the effective limit is the declared budget MULTIPLIED BY the number '
            + 'of nodes, and nothing about the deployment will look wrong.',
        logPrefix,
    });
    const limiter = new SharedTokenBucketLimiter(config, resolveStore, opts.now ?? Date.now);

    let unknownKeyWarned = false;

    return async (req: IHttpRequest, res: IHttpResponse, next: () => void | Promise<void>) => {
        if (UNMETERED_METHODS.has(String(req.method ?? '').toUpperCase())) {
            await next();
            return;
        }

        let principalId: string | undefined;
        if (opts.resolvePrincipalId) {
            try {
                principalId = await opts.resolvePrincipalId(req.headers ?? {});
            } catch {
                // Unresolvable identity is anonymous, not an error — the route's
                // own auth gate still runs. Failing the request here would turn
                // an auth hiccup into an outage.
                principalId = undefined;
            }
        }

        const { key, kind } = resolveRateLimitKey({
            ...(principalId ? { principalId } : {}),
            headers: req.headers ?? {},
            ...(req.remoteAddress ? { remoteAddress: req.remoteAddress } : {}),
            trustProxy,
            ...(warn ? { warn } : {}),
        });

        if (kind === 'unknown' && !unknownKeyWarned) {
            unknownKeyWarned = true;
            // Functional degradation, not durability — the limit is still
            // enforced, just coarsely — so `warn` per the repo's log-level rule.
            opts.logger?.warn?.(
                `${logPrefix} inbound rate limit cannot identify anonymous callers: this transport exposes no peer `
                + 'address and no trusted forwarded header, so ALL anonymous traffic shares ONE bucket and will '
                + 'throttle each other. Fix by terminating on a proxy you control and declaring it in '
                + '`server.trustProxy` (`{ networks: [...] }` naming the proxy, or `true` only when it OVERWRITES '
                + `X-Forwarded-For on every request, never appends to it), or ${unidentifiedCallerRemedy}.`,
            );
        }

        let decision: RateLimitDecision;
        try {
            decision = await limiter.consume(key);
        } catch {
            // A store that throws must not take the API down with it. This is
            // the one fail-open in the file, and it is bounded: it can only
            // happen when the cache backend itself is erroring, at which point
            // the deployment has a louder problem than an unmetered request.
            await next();
            return;
        }

        if (decision.allowed) {
            await next();
            return;
        }

        const retryAfterSec = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
        res.status(429);
        res.header('Retry-After', String(retryAfterSec));
        res.json({
            success: false,
            error: buildApiError({
                message: 'Rate limit exceeded. Retry after the interval in the Retry-After header.',
                httpStatus: 429,
                details: { retryAfterSeconds: retryAfterSec, resetAt: new Date(decision.resetAt).toISOString() },
            }),
        });
    };
}

/**
 * The kernel services the inbound limiter reads: the same two accessors a
 * `PluginContext` carries, so the dispatcher plugin hands its context and a
 * host that holds only the kernel hands `{ getKernel: () => kernel,
 * getService: (name) => kernel.getService(name) }`.
 */
export type InboundRateLimitHost = Pick<PluginContext, 'getKernel' | 'getService'>;

export interface KernelInboundRateLimitOptions {
    /** The authored `server.security.rateLimit` budget. */
    budget?: InboundRateLimitBudget;
    /** The authored `server.trustProxy`, either form — as {@link InboundRateLimitOptions.trustProxy}. */
    trustProxy?: unknown;
    logger?: RateLimitLogger;
    /** As {@link InboundRateLimitOptions.logPrefix}. */
    logPrefix?: string;
    /** As {@link InboundRateLimitOptions.unidentifiedCallerRemedy}. */
    unidentifiedCallerRemedy?: string;
}

/** `host.getService(name)` without the throw: an unregistered service is absent, never a boot failure. */
function optionalService<T>(host: InboundRateLimitHost, name: string): T | undefined {
    try {
        return (host.getService<T>(name) ?? undefined) as T | undefined;
    } catch {
        return undefined;
    }
}

/**
 * The inbound limiter over a kernel's own services, or `null` when the budget
 * is not armed — the one composition every door that meters a kernel's
 * requests installs, so the doors agree on who a caller is and where the
 * count lives.
 *
 *  - **Who:** the principal through the request's session-read carrier
 *    (`resolveSessionPrincipalId`), with the kernel's `auth` and the engine it
 *    reads through (`objectql`). These are the HOST's services on purpose: the
 *    limiter runs before any environment is resolved, and the principal only
 *    keys a bucket. It admits nobody and authorizes nothing.
 *  - **Where the count lives:** the kernel `cache` (ADR-0069 D2,
 *    `resolveKernelCache`), resolved per count, with the announced per-process
 *    fallback while none is registered.
 *
 * Throws, when it is built, for an armed budget it cannot honour and for a
 * malformed `trustProxy`, exactly as {@link createInboundRateLimitMiddleware}.
 */
export function createKernelInboundRateLimitMiddleware(
    host: InboundRateLimitHost,
    opts: KernelInboundRateLimitOptions,
): Middleware | null {
    return createInboundRateLimitMiddleware({
        ...(opts.budget ? { budget: opts.budget } : {}),
        trustProxy: opts.trustProxy,
        resolvePrincipalId: (headers) =>
            resolveSessionPrincipalId(
                optionalService<IAuthService>(host, 'auth'),
                headers as Record<string, unknown>,
                optionalService<unknown>(host, 'objectql'),
            ),
        resolveCache: () => resolveKernelCache(host),
        ...(opts.logger ? { logger: opts.logger } : {}),
        ...(opts.logPrefix ? { logPrefix: opts.logPrefix } : {}),
        ...(opts.unidentifiedCallerRemedy ? { unidentifiedCallerRemedy: opts.unidentifiedCallerRemedy } : {}),
    });
}
