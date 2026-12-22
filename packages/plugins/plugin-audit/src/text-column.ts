// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The most bytes one text column holds, by the driver's own `dialectName`.
 * MySQL's `TEXT` ends at 65,535 bytes; PostgreSQL's and SQLite's hold more than
 * one write can carry, so they are not named: a store with no such end answers
 * `undefined`, and nothing is cut or split for it.
 */
const TEXT_COLUMN_BYTES: ReadonlyMap<unknown, number> = new Map([['mysql', 65_535]]);

/** The most bytes a text column of the store `driver` drives holds, or `undefined` when it has no such end. */
export function textColumnBytes(driver: unknown): number | undefined {
  return TEXT_COLUMN_BYTES.get((driver as { dialectName?: unknown } | null | undefined)?.dialectName);
}
