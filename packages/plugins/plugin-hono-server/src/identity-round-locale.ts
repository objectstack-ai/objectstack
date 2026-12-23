// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42403] The caller's own `sys_user.locale`, as read while THIS request's
 * identity round ran — so `GET /auth/me/localization` does not ask the store
 * for a row the same request has just loaded.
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
 * {@link withIdentityRoundLocale} opens a round for the length of the identity
 * resolution. An engine middleware, registered once per engine, notes the
 * `locale` of each `sys_user` row a system-context read answered into every
 * round of that engine that was open when the read STARTED. Only that column is
 * kept, only for the round, and only the call that opened the round can ask
 * for it: the `ExecutionContext` gains no member, and no hook or app code sees
 * more than before.
 *
 * ## It is bounded by the request — ⛔ not a cache (ADR-0127 D7)
 *
 * Nothing survives the call that opened the round, and nothing read before the
 * round opened enters it. So the value is always at least as fresh as the
 * request's own identity read: a write that landed before the request started
 * is in it. That bound is what makes a value good, not whose read it was: a
 * read of the same user's row that a concurrent request started meanwhile
 * serves as well, since it was issued inside this request too. A read made
 * inside an open transaction is left out, because it can see a value that is
 * then rolled back.
 *
 * ⛔ Do not tie the reads to their request with another `AsyncLocalStorage`.
 * On Node 22 every storage that has ever been entered is copied for every
 * promise the process creates: measured on the CRM example, one more made the
 * twelve boot reads about 10 % slower as a whole, on every request after the
 * first, which cost more than the read it saved.
 *
 * ## When it holds nothing
 *
 * The identity round reads no `sys_user` row when the grants cache
 * (`OS_AUTHZ_GRANTS_CACHE_TTL_MS`) and the session read cache
 * (`OS_AUTH_SESSION_READ_CACHE_TTL_MS`) both answer it. Then the answer is
 * `undefined` and the route's own read is the FIRST one of the request, not a
 * second. The same holds for an engine that cannot be observed and for a read
 * that did not carry the column. ⛔ Do not answer it from either cache instead:
 * their entries may be as old as their TTL for a write made by another
 * instance, and a user who has just changed their language must be answered in
 * it.
 */

const USER_OBJECT = 'sys_user';
const LOCALE_FIELD = 'locale';

/** The stored value of the caller's `sys_user.locale`, unjudged: any shape the row carried. */
export interface HeldUserLocale {
    readonly value: unknown;
}

/** One open identity round: user id → the last `locale` read for it. */
type Round = Map<string, HeldUserLocale>;

/** The open rounds of each observed engine; `null` for an engine that cannot be observed. */
const roundsByEngine = new WeakMap<object, Set<Round> | null>();

interface ReadOperation {
    operation?: unknown;
    object?: unknown;
    context?: { isSystem?: unknown; transaction?: unknown } | null;
    result?: unknown;
}

/** The two engine seams this module needs (`ObjectQL#registerMiddleware`, `ObjectQL#runWhenOpenUnitSettles`). */
interface ObservableEngine {
    registerMiddleware(fn: (op: ReadOperation, next: () => Promise<void>) => Promise<void>): void;
    runWhenOpenUnitSettles(settled: (outcome: string) => void, transaction?: unknown): void;
}

/** Is no unit of work open where this runs? The engine reports `committed` at once then, and only then. */
function outsideEveryUnit(engine: ObservableEngine, op: ReadOperation): boolean {
    let asking = true;
    let outside = false;
    engine.runWhenOpenUnitSettles((outcome) => {
        if (asking) outside = outcome === 'committed';
    }, op.context?.transaction);
    asking = false;
    return outside;
}

function noteUserRows(rounds: readonly Round[], result: unknown): void {
    for (const row of Array.isArray(result) ? result : [result]) {
        if (!row || typeof row !== 'object' || !(LOCALE_FIELD in row)) continue;
        const { id, locale } = row as { id?: unknown; locale?: unknown };
        if (typeof id !== 'string' || !id) continue;
        for (const round of rounds) round.set(id, { value: locale });
    }
}

/**
 * The open rounds of `engine`, registering the observer on first sight of it.
 * Registered for every object, not `{ object: 'sys_user' }`: an object-scoped
 * middleware is what `ObjectQL#hasObjectMiddleware` reports as object-level
 * read enforcement, and this one enforces nothing.
 */
function roundsOf(engine: unknown): Set<Round> | null {
    if (!engine || typeof engine !== 'object') return null;
    const known = roundsByEngine.get(engine);
    if (known !== undefined) return known;
    const seams = engine as Partial<ObservableEngine>;
    let rounds: Set<Round> | null = null;
    if (typeof seams.registerMiddleware === 'function' && typeof seams.runWhenOpenUnitSettles === 'function') {
        const open = new Set<Round>();
        try {
            seams.registerMiddleware(async (op, next) => {
                if (
                    open.size === 0
                    || op?.object !== USER_OBJECT
                    || (op.operation !== 'find' && op.operation !== 'findOne')
                    // A caller-context read may answer a masked row; only the row as stored counts.
                    || op.context?.isSystem !== true
                    || !outsideEveryUnit(engine as ObservableEngine, op)
                ) {
                    return next();
                }
                // Snapshot before the read: a round that opens while it is in
                // flight could be handed a value older than itself.
                const openAtStart = [...open];
                await next();
                noteUserRows(openAtStart, op.result);
            });
            rounds = open;
        } catch {
            // Not observable: the route reads for itself, as it always could.
        }
    }
    roundsByEngine.set(engine, rounds);
    return rounds;
}

/**
 * Run `identityRound` and answer its result with the lookup of the `locale`
 * read for a user on `engine` meanwhile: `undefined` when none was (see the
 * module docblock), and the caller then reads the row itself.
 */
export async function withIdentityRoundLocale<T>(
    engine: unknown,
    identityRound: () => Promise<T>,
): Promise<{ result: T; localeOf: (userId: string) => HeldUserLocale | undefined }> {
    const rounds = roundsOf(engine);
    if (!rounds) return { result: await identityRound(), localeOf: () => undefined };
    const round: Round = new Map();
    rounds.add(round);
    try {
        const result = await identityRound();
        return { result, localeOf: (userId) => round.get(userId) };
    } finally {
        rounds.delete(round);
    }
}
