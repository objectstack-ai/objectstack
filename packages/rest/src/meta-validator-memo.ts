// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42127, ADR-0156 D3 as amended] A `/meta` door's validator memo: per
 * caller, in process, the validator the door last issued, the readings of
 * every source that answer was built under, and when. ⛔ No body and no part
 * of one is held.
 *
 * ## What it answers
 *
 * A request whose `If-None-Match` names the remembered validator, while every
 * reading is what it was when that answer was built and the entry is inside
 * its time bound, is answered `304` by the door without building, masking or
 * hashing the answer. Every other request builds exactly as before, and the
 * door remembers what it issued.
 *
 * The published validator does not move: it stays the hash of the body
 * served to this caller (`representationEtag`, `@objectstack/types`). The
 * memo remembers a validator a build produced; ⛔ it never derives one, and
 * no reading goes on the wire (ADR-0156 D2).
 *
 * ## The key, the readings, the bound
 *
 * - **Key**: the whole resolved caller ({@link callerMemoKey}: the user, the
 *   active organization, the credential and every authorization fact the
 *   resolution produced, always beside the user) with the door's own request
 *   facts (environment, route, query, locale header). ⛔ Never a value two
 *   users can share without the user.
 * - **Readings**: the change counters (and identities) of every source the
 *   build read, read BEFORE the build; a build a reading moved under leaves
 *   no entry. A source with no counter makes the door decline: it does not
 *   remember. Compared with `Object.is`, member by member, never interpreted.
 * - **Witnesses**: a source with no counter whose answer is cheap to read
 *   again (a service probe) is recorded as the build read it, and read again
 *   on a hit; any difference is a build.
 * - **Bound**: the compiled-answer cache's (`OS_METADATA_COMPILE_CACHE_TTL_MS`,
 *   ADR-0156 D6), handed over by the protocol with its readings
 *   (`readServedAnswerStamp`, `@objectstack/metadata-protocol`): an entry
 *   stands one bound from when its build began. [ADR-0156 D5] It outlives
 *   that bound only through the cache's own confirmation: while the readings
 *   are the ones a confirmation kept (a confirmation that finds the store
 *   moved, or cannot read it, moves them) and that confirmation still stands
 *   (`confirmedUntil`), and never past the cache's age cap (`maxAgeMs`,
 *   `META_COMPILE_CACHE_MAX_AGE_BOUNDS` bounds from the build). A lookup
 *   alone never renews an entry. At `0` the protocol hands no
 *   readings and nothing is remembered.
 *
 * The memo is this process's own: after a restart, on another replica, or
 * once an entry is evicted, the door builds once and answers as it always has.
 */

/** One remembered answer. */
export interface MetaValidatorMemoEntry {
    /** The validator a build issued to this key. */
    readonly etag: string;
    /** The source readings that build started under. */
    readonly readings: readonly unknown[];
    /** Source answers read during the build, read again on a hit (name → answer). */
    readonly witnesses: ReadonlyMap<string, unknown>;
    /** When the build that issued it began. */
    readonly builtAt: number;
}

/**
 * How many entries one memo keeps. A bound on memory, not on correctness: an
 * evicted entry costs one build. One entry is one validator, a few counters
 * and a key of some hundred bytes.
 */
export const META_VALIDATOR_MEMO_MAX_ENTRIES = 10_000;

/** Two reading lists are the same when every member is `Object.is` the other's. */
export function sameReadings(a: readonly unknown[], b: readonly unknown[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
}

/** How long an entry stands at one lookup: the bound, the confirmation and the age cap. */
export interface MetaValidatorMemoBounds {
    /** One bound from the build (`readServedAnswerStamp().boundMs`). */
    readonly boundMs: number;
    /** Until when the cache's last confirmation stands at the current readings, if one does. */
    readonly confirmedUntil?: number;
    /** No entry is answered from past this age, confirmed or not. */
    readonly maxAgeMs?: number;
}

/**
 * A door's memo: a bounded map, oldest entry evicted first. Lookups never
 * extend an entry's life: its bound runs from its build, and only a
 * confirmation the caller hands in ({@link MetaValidatorMemoBounds}) carries
 * it past that bound.
 */
export class MetaValidatorMemo {
    private readonly entries = new Map<string, MetaValidatorMemoEntry>();

    constructor(private readonly maxEntries: number = META_VALIDATOR_MEMO_MAX_ENTRIES) {}

    /**
     * The entry for `key` while it stands at `now`: inside one bound of its
     * build, or past it inside a confirmation that still stands, and inside
     * the age cap either way. An entry that no longer stands is dropped.
     */
    get(key: string, bounds: number | MetaValidatorMemoBounds, now: number): MetaValidatorMemoEntry | undefined {
        const entry = this.entries.get(key);
        if (entry === undefined) return undefined;
        const { boundMs, confirmedUntil, maxAgeMs } = typeof bounds === 'number' ? { boundMs: bounds } as MetaValidatorMemoBounds : bounds;
        const age = now - entry.builtAt;
        const inBound = age < boundMs;
        const confirmed = confirmedUntil !== undefined && now < confirmedUntil;
        const inCap = maxAgeMs === undefined || age < maxAgeMs;
        if (boundMs <= 0 || !inCap || !(inBound || confirmed)) {
            this.entries.delete(key);
            return undefined;
        }
        return entry;
    }

    /** Remember `entry` under `key`, replacing what was there. */
    set(key: string, entry: MetaValidatorMemoEntry): void {
        this.entries.delete(key);
        this.entries.set(key, entry);
        while (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.entries.delete(oldest);
        }
    }

    /** Forget `key` (a build that could not be remembered). */
    delete(key: string): void {
        this.entries.delete(key);
    }

    /** How many entries are held (tests and diagnostics). */
    get size(): number {
        return this.entries.size;
    }
}

/** Identity tokens for the non-plain objects a resolved caller carries (a kernel). */
const identities = new WeakMap<object, number>();
let nextIdentity = 0;
function identityOf(value: object): string {
    let id = identities.get(value);
    if (id === undefined) {
        id = ++nextIdentity;
        identities.set(value, id);
    }
    return `#${id}`;
}

/**
 * The members of a resolved caller the key leaves out: the bearer secret
 * itself. The caller is keyed by WHO they resolved to, never by the token
 * that proved it, and a secret is never held as a key.
 */
const CALLER_KEY_OMITTED: ReadonlySet<string> = new Set(['accessToken']);

/** A deterministic rendering of `value`: plain objects by sorted keys, arrays in order, other objects by identity. */
function stableRendering(value: unknown, seen: Set<object>): unknown {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'function' || typeof value === 'symbol') return undefined;
        if (typeof value === 'bigint') return `${value}n`;
        return value;
    }
    if (value instanceof Date) return { $date: value.toISOString() };
    if (seen.has(value)) return '#cycle';
    seen.add(value);
    try {
        if (Array.isArray(value)) return value.map((v) => stableRendering(v, seen) ?? null);
        if (value instanceof Set) return { $set: [...value].map((v) => JSON.stringify(stableRendering(v, seen))).sort() };
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) return { $ref: identityOf(value) };
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value).sort()) {
            if (CALLER_KEY_OMITTED.has(key)) continue;
            const rendered = stableRendering((value as Record<string, unknown>)[key], seen);
            if (rendered !== undefined) out[key] = rendered;
        }
        return out;
    } finally {
        seen.delete(value);
    }
}

/**
 * The memo key of a resolved caller: every member the resolution produced
 * (the user, the active organization, the credential's kind and admission,
 * positions, permission sets, system and tab permissions, the posture),
 * rendered deterministically, the bearer secret left out; a member that is
 * not plain data (the request's kernel) by its identity. `undefined` for an
 * anonymous or user-less caller: such a request is never remembered.
 *
 * The whole resolution is keyed, not a chosen subset, so a member a later
 * change adds is in the key without anyone remembering to add it: a value
 * that differs per request costs hits, never staleness. ⛔ The key always
 * carries the user (ADR-0156 D3): it is never a permission fingerprint two
 * users share.
 */
export function callerMemoKey(caller: unknown): string | undefined {
    if (!caller || typeof caller !== 'object') return undefined;
    const userId = (caller as { userId?: unknown }).userId;
    if (typeof userId !== 'string' || userId === '') return undefined;
    return JSON.stringify(stableRendering(caller, new Set()));
}
