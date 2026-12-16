// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The master-detail header an UPDATE's repoint LEAVES, as a `parent`-scoped
 * `readonlyWhen` lock judges it (ADR-0058, #4889 addendum, as amended
 * 2026-12-16).
 *
 * A lock such as `parent.status == 'paid'` on a detail field is judged under
 * the header the row leaves AND the header it lands on, and holds when it is
 * TRUE under either. The landing header is the `parent` binding the update
 * already resolves; this module answers the other one, by id and by row, for
 * the by-id and bulk strips ({@link stripReadonlyWhenFields},
 * {@link stripReadonlyWhenFieldsMulti}, option `leftParent` /
 * `leftParentForRow`).
 *
 * Three answers, the same on both paths:
 *
 *  - `undefined` — the write leaves no header: the row lands where it already
 *    hangs, or it hung off none (its FK stored `null`, or its FK key absent,
 *    which is read as `null`: {@link storedFkSpelledOut}). The landing header
 *    alone is judged.
 *  - `null` — the header the row leaves is unknown to this caller: its read
 *    door did not serve the stored FK as stored
 *    ({@link priorMasterIdsCallerReads}), or the header it names is one the
 *    caller cannot read. The lock binds no header there and holds, as an
 *    unbound `parent` holds it, so the verdict never depends on what an
 *    unreadable column or header holds.
 *  - the header row — read by the update's own header resolver, under the
 *    caller's access, as the landing header is.
 *
 * `requiredWhen` binds nothing from here: its pre-check keeps its own
 * `previousParent` binding, unchanged.
 */

import type { ParentBinding } from './validation/rule-validator.js';

/**
 * The stored rows with an ABSENT FK key spelled out as `null`, or `null` when
 * every row carries the key. A row whose stored FK key is absent hangs off no
 * header, exactly as a row storing `null` does, so the left header is read
 * for it as for that row: as the caller's read door serves a `null` FK. The
 * `requiredWhen` pre-check keeps its own reading of the rows as stored.
 */
export function storedFkSpelledOut(
  fk: string,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
): Array<Record<string, unknown>> | null {
  let spelled = false;
  const out = rows.map((row) => {
    const own = row && typeof row === 'object' ? row : {};
    if (Object.prototype.hasOwnProperty.call(own, fk) && own[fk] !== undefined) return own;
    spelled = true;
    return { ...own, [fk]: null };
  });
  return spelled ? out : null;
}

/** The stored master one row hangs off, as the caller's read door serves it ({@link priorMasterIdsCallerReads}). */
export type StoredMaster = { readonly id: string | number | undefined } | null;

/**
 * The header a by-id write leaves: `landingId` is the master the write names,
 * `stored` the master the stored row hangs off, `readHeader` the update's own
 * header read for one master id.
 */
export async function leftHeaderOf(
  landingId: string | number | undefined,
  stored: StoredMaster,
  readHeader: (id: string | number) => Promise<ParentBinding>,
): Promise<ParentBinding> {
  if (stored === null) return null;
  if (stored.id == null || stored.id === landingId) return undefined;
  return (await readHeader(stored.id)) ?? null;
}

/**
 * The bulk twin of {@link leftHeaderOf}: one answer per matched row, the
 * headers read in one batch. `stored[i]` belongs to `rows[i]`; `landingIdOf`
 * names the master each row lands on; `readHeaders` is the update's own
 * batched header read, answering a lookup by a `{ [fk]: id }` row.
 */
export async function leftHeadersOfRows(
  fk: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  stored: ReadonlyArray<StoredMaster>,
  landingIdOf: (row: Record<string, unknown>) => string | number | undefined,
  readHeaders: (keys: ReadonlyArray<Record<string, unknown>>) => Promise<(key: Record<string, unknown> | undefined) => ParentBinding>,
): Promise<(row: Record<string, unknown> | undefined) => ParentBinding> {
  const answers = new Map<Record<string, unknown>, ParentBinding>();
  const leaving: Array<{ row: Record<string, unknown>; key: Record<string, unknown> }> = [];
  rows.forEach((row, i) => {
    const master = stored[i] ?? null;
    if (master === null) answers.set(row, null);
    else if (master.id != null && master.id !== landingIdOf(row)) leaving.push({ row, key: { [fk]: master.id } });
  });
  if (leaving.length > 0) {
    const headerOf = await readHeaders(leaving.map((l) => l.key));
    for (const { row, key } of leaving) answers.set(row, headerOf(key) ?? null);
  }
  return (row) => (row !== undefined && answers.has(row) ? answers.get(row) : undefined);
}
