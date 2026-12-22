// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42403] The caller's own `sys_user.locale`, as the identity round of THIS
 * request read it — so `GET /auth/me/localization` does not ask the store for
 * a row the same request has just loaded.
 *
 * ## Why the row was read twice
 *
 * Resolving who the caller is reads their whole `sys_user` row under a system
 * context: `resolveUserAuthzGrants` does when it resolves the grants, and
 * better-auth's session read does when it resolves the session. Neither hands
 * the row on, and the route then read it again by id for one column: one more
 * store round, after the identity round, on every signed-in console boot.
 *
 * ## How it is handed on
 *
 * {@link withIdentityRoundLocale} runs the identity round inside an
 * `AsyncLocalStorage` scope, and an engine middleware registered once per
 * engine notes, for the scope it runs in, the `locale` of every `sys_user` row
 * a system-context read returned. Only that one column is kept, only for the
 * round, and only the function that opened the scope can read it: the
 * `ExecutionContext` gains no member, and no hook or app code sees more than
 * before.
 *
 * ## It is request-scoped — ⛔ not a cache (ADR-0127 D7)
 *
 * Nothing survives the call that opened the scope. The value is as old as the
 * request's own identity round, so a write that landed before the request
 * started is always in it, and a write that lands during the request is seen or
 * not seen exactly as it was when the read came one round later.
 *
 * ## When it holds nothing
 *
 * The identity round reads no `sys_user` row when the grants cache
 * (`OS_AUTHZ_GRANTS_CACHE_TTL_MS`) and the session read cache
 * (`OS_AUTH_SESSION_READ_CACHE_TTL_MS`) both answer it. Then the answer is
 * `undefined` and the route's own read is the FIRST one of the request, not a
 * second. The same holds for an engine without `registerMiddleware`, a host
 * whose async context does not propagate, and a read that did not carry the
 * column. ⛔ Do not answer it from either cache instead: their entries may be
 * as old as their TTL for a write made by another instance, and a user who has
 * just changed their language must be answered in it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

const USER_OBJECT = 'sys_user';
const LOCALE_FIELD = 'locale';

/** The stored value of the caller's `sys_user.locale`, unjudged: any shape the row carried. */
export interface HeldUserLocale {
    readonly value: unknown;
}

interface IdentityRoundScope {
    /** The engine this round resolves against; another engine's rows are not its rows. */
    readonly engine: object;
    /** False once the round has settled: a read that outlives it notes nothing. */
    open: boolean;
    /** User id → the last `locale` read for it. */
    readonly locales: Map<string, HeldUserLocale>;
}

const scopeStorage = new AsyncLocalStorage<IdentityRoundScope>();

/** Engines whose reads are observed; `false` for one that cannot be. */
const observedEngines = new WeakMap<object, boolean>();

interface ReadOperation {
    operation?: unknown;
    object?: unknown;
    context?: { isSystem?: unknown } | null;
    result?: unknown;
}

function noteUserRows(engine: object, op: ReadOperation): void {
    const scope = scopeStorage.getStore();
    if (!scope?.open || scope.engine !== engine) return;
    // A caller-context read may answer a masked row; only the row as stored counts.
    if (op.context?.isSystem !== true) return;
    for (const row of Array.isArray(op.result) ? op.result : [op.result]) {
        if (!row || typeof row !== 'object' || !(LOCALE_FIELD in row)) continue;
        const { id, locale } = row as { id?: unknown; locale?: unknown };
        if (typeof id === 'string' && id) scope.locales.set(id, { value: locale });
    }
}

/**
 * Register the observer on first sight of an engine. Registered for every
 * object, not `{ object: 'sys_user' }`: an object-scoped middleware is what
 * `ObjectQL#hasObjectMiddleware` reports as object-level read enforcement,
 * and this one enforces nothing.
 */
function observeUserReads(engine: object): boolean {
    const known = observedEngines.get(engine);
    if (known !== undefined) return known;
    const register = (engine as { registerMiddleware?: unknown }).registerMiddleware;
    let observed = false;
    if (typeof register === 'function') {
        try {
            register.call(engine, async (op: ReadOperation, next: () => Promise<void>) => {
                await next();
                if (op?.object === USER_OBJECT && (op.operation === 'find' || op.operation === 'findOne')) {
                    noteUserRows(engine, op);
                }
            });
            observed = true;
        } catch {
            // Not observable: the route reads for itself, as it always could.
        }
    }
    observedEngines.set(engine, observed);
    return observed;
}

/**
 * Run `identityRound` and answer its result with the lookup of the `locale`
 * it read for a user on `engine`: `undefined` when it read none (see the
 * module docblock), and the caller then reads the row itself.
 */
export async function withIdentityRoundLocale<T>(
    engine: unknown,
    identityRound: () => Promise<T>,
): Promise<{ result: T; localeOf: (userId: string) => HeldUserLocale | undefined }> {
    if (!engine || typeof engine !== 'object' || !observeUserReads(engine)) {
        return { result: await identityRound(), localeOf: () => undefined };
    }
    const scope: IdentityRoundScope = { engine, open: true, locales: new Map() };
    try {
        const result = await scopeStorage.run(scope, identityRound);
        return { result, localeOf: (userId) => scope.locales.get(userId) };
    } finally {
        scope.open = false;
    }
}
