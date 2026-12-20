// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] The stored body of a pair adjustment row that does not
 * parse, as the doors below the item modules hold it: the repository's item
 * (`SysMetadataRepository#rowToItem`), the `_lock` gate (`item-lock.ts`) and
 * the generic doors' Setup-only judges. It depends on nothing, so each of them
 * can import it.
 *
 * Such a row is the pair's unreadable difference: the boot serves it closed
 * and names it, and the administrator repairs or deletes it. Its body is
 * served as {@link unreadableStoredBody}, an empty frozen object asked by
 * identity ({@link unreadableStoredBodyReason}), never a parse error thrown
 * out of a read, a delete or a Setup write. It declares no key: no lock, no
 * `sharingModel`, no set. A body of any other type that does not parse still
 * throws where it threw.
 */

/** The three stored adjustment shapes of ADR-0168 D3. */
const PAIR_ADJUSTMENT_TYPES: ReadonlySet<string> = new Set(['object_extension', 'position_extension', 'permission_extension']);

/** Whether `type` is one of the three stored adjustment shapes whose unreadable row D4.7 rules on. */
export function isPairAdjustmentType(type: unknown): boolean {
    return typeof type === 'string' && PAIR_ADJUSTMENT_TYPES.has(type);
}

/** The bodies {@link unreadableStoredBody} made, each with why it cannot be read. */
const UNREADABLE_BODIES = new WeakMap<object, string>();

/** The body a pair row whose stored bytes do not parse is held as: empty, frozen, and known by identity. */
export function unreadableStoredBody(reason: string): Record<string, unknown> {
    const body = Object.freeze({}) as Record<string, unknown>;
    UNREADABLE_BODIES.set(body, reason);
    return body;
}

/** Why `body` cannot be read when it is an {@link unreadableStoredBody}, `undefined` for any other value. */
export function unreadableStoredBodyReason(body: unknown): string | undefined {
    return typeof body === 'object' && body !== null ? UNREADABLE_BODIES.get(body) : undefined;
}

/** The reason a parse failure is named by, as the boot names it. */
export function bodyDoesNotParseReason(err: unknown): string {
    return `its body does not parse (${err instanceof Error ? err.message : String(err)})`;
}

/**
 * A stored row's body (`metadata`, a string or an object), parsed: for a
 * pair adjustment row (`type`) whose bytes do not parse, the
 * {@link unreadableStoredBody}; for any other row, the parse error, thrown.
 */
export function storedPairRowDocument(type: string, row: { metadata?: unknown }): unknown {
    if (typeof row.metadata !== 'string') return row.metadata;
    if (!isPairAdjustmentType(type)) return JSON.parse(row.metadata);
    try {
        return JSON.parse(row.metadata);
    } catch (err) {
        return unreadableStoredBody(bodyDoesNotParseReason(err));
    }
}
