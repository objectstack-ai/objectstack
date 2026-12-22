// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] The stored body of a pair adjustment row that cannot be
 * read (it does not parse, it is not an object, or it names no target), as
 * the doors below the item modules hold it: the repository's item
 * (`SysMetadataRepository#rowToItem`) and its no-op check, the `_lock` gate
 * (`item-lock.ts`), the generic doors' Setup-only judges and the Setup object
 * default-visibility write. It depends on nothing, so each of them can import
 * it. Which bodies cannot be read is the item modules' own rule
 * (`unreadableStoredObjectExtensionReason` and its two twins); the two are
 * held equal by `protocol-unreadable-pair-row.test.ts`.
 *
 * Such a row is the pair's unreadable difference: the boot serves it closed
 * and names it, and the administrator repairs or deletes it. Its body is
 * served as {@link unreadableStoredBody}, a frozen object asked by identity
 * ({@link unreadableStoredBodyReason}), never a parse error thrown out of a
 * read, a delete or a Setup write. It declares no content: no `sharingModel`,
 * no set, no field, so no door compares a write against a value the pair is
 * not served. The one thing it keeps is an item lock (`_lock` and its
 * siblings) a body that parses still declares: the `_lock` gate reads it, as
 * for any row. A body of any other type that does not parse still throws
 * where it threw.
 */

/** The three stored adjustment shapes of ADR-0168 D3. */
const PAIR_ADJUSTMENT_TYPES: ReadonlySet<string> = new Set(['object_extension', 'position_extension', 'permission_extension']);

/** Whether `type` is one of the three stored adjustment shapes whose unreadable row D4.7 rules on. */
export function isPairAdjustmentType(type: unknown): boolean {
    return typeof type === 'string' && PAIR_ADJUSTMENT_TYPES.has(type);
}

/** The bodies {@link unreadableStoredBody} made, each with why it cannot be read. */
const UNREADABLE_BODIES = new WeakMap<object, string>();

/**
 * The body a pair row whose stored body cannot be read is held as: frozen,
 * known by identity, and empty but for the item lock `stored` declares.
 */
export function unreadableStoredBody(reason: string, stored?: Record<string, unknown>): Record<string, unknown> {
    const lock = Object.entries(stored ?? {}).filter(([key]) => key.startsWith('_lock'));
    const body = Object.freeze(Object.fromEntries(lock)) as Record<string, unknown>;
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
 * pair adjustment row (`type`) whose body cannot be read, the
 * {@link unreadableStoredBody}; for a row of any other type, the body as it
 * parses, or the parse error, thrown.
 */
export function storedPairRowDocument(type: string, row: { metadata?: unknown }): unknown {
    if (!isPairAdjustmentType(type)) return typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    let body: unknown;
    try {
        body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch (err) {
        return unreadableStoredBody(bodyDoesNotParseReason(err));
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return unreadableStoredBody('its body is not an object');
    const { extend } = body as { extend?: unknown };
    if (typeof extend !== 'string' || extend === '') {
        return unreadableStoredBody('its body names no target (no `extend`)', body as Record<string, unknown>);
    }
    return body;
}
