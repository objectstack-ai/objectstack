// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44337] Which rows of a refused insert are stored all the same.
 *
 * An insert can fail after the driver has written its rows: an `afterInsert`
 * hook throws, a formula of the answer does, the event is not published. Where
 * the insert has no transaction of its own to roll back, the rows stay. A
 * caller that inserts again what was refused (the seed loader, the import)
 * would store them twice, and the error cannot tell it: its text is the hook's,
 * and it may be a frozen error, a string or `null`.
 *
 * So the engine tells the caller of this one insert, through its options, at
 * the only moment that decides it: the driver has answered with a row for each
 * row, and the insert did not open the unit an app's hook gets (#22782), which
 * takes them back. Nothing is told when the driver answers with another number
 * of rows, or not at all: that leaves the outcome unknown.
 *
 * Inside a transaction the CALLER holds the rows are told as stored, because a
 * failing hook does not end that transaction. Everything the caller does next
 * in it finds them. If it commits, a second insert would have doubled them; if
 * it rolls back, a second insert would be gone as well.
 *
 * It is an option and not a mark on the error, so it needs no error to sit on,
 * survives every copy of one, and is about this insert alone: a write a hook
 * makes does not get these options, and its error passing through here says
 * nothing about these rows. The key is a SYMBOL, the shape `SEED_OWNER_FILL`
 * has: no request, stored row or sandboxed hook body can spell it. It changes
 * nothing about the insert.
 *
 * `Symbol.for`, so `stored-rows.ts` in `@objectstack/metadata-protocol` names
 * the same one without importing this package, which depends on it.
 */
export const STORED_ROWS: unique symbol = Symbol.for('objectstack.objectql.storedRows') as never;

/** What a caller puts under {@link STORED_ROWS}. One entry for each row: why it was refused before the write, or `undefined` for a stored one. */
export type StoredRowsListener = (refusals: readonly unknown[]) => void;

/** The driver has written the rows `refusals` leaves `undefined`: tell the caller, if it asked. */
export function tellStoredRows(options: unknown, refusals: readonly unknown[]): void {
  const listener = (options as Record<symbol, unknown> | null | undefined)?.[STORED_ROWS];
  if (typeof listener === 'function') (listener as StoredRowsListener)([...refusals]);
}
