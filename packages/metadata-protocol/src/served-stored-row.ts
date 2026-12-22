// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # Which stored row a by-name read serves (#42323)
 *
 * The delete door has to remove the row the read at the same address serves.
 * The read's answer does not name that row: a package-less row served at the
 * address of the package that ships the item goes out under that package's
 * envelope (`_packageId`), exactly as the package's own row does. So the read
 * ({@link readMetaItem}) records the row whose content it adopted on the
 * envelope it returns, and the delete asks {@link servedStoredRowOf}: one
 * judgment, the read's, never a second one kept beside it.
 *
 * A non-enumerable registered symbol, as `served-row-changed-at.ts` keeps the
 * row's change time and for the same reasons: `JSON.stringify` drops it, so
 * no answer that leaves the process carries it, and an envelope rebuilt
 * elsewhere (the disabled-package withholding) answers `undefined`, "no
 * stored row served", which is what such an envelope says.
 */

/** The part of a `sys_metadata` row the record is read for. */
export interface ServedStoredRow {
    readonly package_id?: unknown;
}

const SERVED_STORED_ROW: unique symbol = Symbol.for('objectstack.metadata-protocol.servedStoredRow') as never;

/**
 * Record on `envelope` the stored row whose content it serves. Mutates and
 * returns `envelope`; with no row (`undefined`) nothing is recorded.
 *
 * Only {@link readMetaItem} calls this, on its active and strict draft answers.
 */
export function withServedStoredRow<T extends object>(envelope: T, row: ServedStoredRow | undefined): T {
    if (row === undefined) return envelope;
    Object.defineProperty(envelope, SERVED_STORED_ROW, {
        value: row,
        enumerable: false,
        writable: false,
        configurable: true,
    });
    return envelope;
}

/** The stored row {@link withServedStoredRow} recorded, or `undefined` when no stored row is served. */
export function servedStoredRowOf(envelope: unknown): ServedStoredRow | undefined {
    if (envelope === null || typeof envelope !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(envelope, SERVED_STORED_ROW)) return undefined;
    return (envelope as { [SERVED_STORED_ROW]?: ServedStoredRow })[SERVED_STORED_ROW];
}
