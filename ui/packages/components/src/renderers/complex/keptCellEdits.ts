/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The cell edits a refusal kept, once their record is gone (objectstack#45197).
 *
 * A kept edit holds a record page's actions and its leave question, and Esc or
 * a later save on its cell is what ends it. A deleted record has no cell left
 * for either, so the edit is dropped with it. The rows alone cannot say that a
 * record was deleted: a page, a filter or a search leaves a row out in the same
 * way, and there the edit goes on counting. So the host is asked, by record.
 */

import { useEffect, useRef } from 'react';

export interface KeptEditsOfGoneRecords {
  /** The rows whose edits a refusal kept, by row key, each with the row edited. */
  kept: ReadonlyMap<unknown, { row: unknown }>;
  /** The rows of the last finished read. */
  rows: readonly unknown[];
  keyOf: (row: unknown) => unknown;
  /** `GridCellSelection.isRecordGone`; absent, nothing is ever dropped here. */
  isRecordGone: ((row: any) => Promise<boolean>) | undefined;
  /** Drop the kept edits of these rows. */
  drop: (rowKeys: readonly unknown[]) => void;
}

/**
 * The same rows: a grouped grid hands over a new array on every render. Two
 * empty arrays cannot tell, so a new one counts as a new read.
 */
const sameRows = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a === b || (a.length > 0 && a.length === b.length && a.every((row, i) => row === b[i]));

/**
 * Asks once per read about each kept row the read left out, and drops the edits
 * of a record that no longer exists. An answer that comes after the row is back
 * or its edits are no longer kept drops nothing.
 */
export function useKeptEditsOfGoneRecords(args: KeptEditsOfGoneRecords): void {
  const latest = useRef(args);
  const asked = useRef<{ rows: readonly unknown[]; keys: Set<unknown> }>({ rows: args.rows, keys: new Set() });
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // No dependency list: a refusal that lands after the read asks too. With no
  // kept row left out this is one comparison per render.
  useEffect(() => {
    latest.current = args;
    const { kept, rows, keyOf, isRecordGone } = args;
    if (!sameRows(asked.current.rows, rows)) asked.current = { rows, keys: new Set() };
    if (kept.size === 0 || !isRecordGone) return;
    const shown = new Set(rows.map(keyOf));
    const { keys } = asked.current;
    for (const [rowKey, { row }] of kept) {
      if (shown.has(rowKey) || keys.has(rowKey)) continue;
      keys.add(rowKey);
      // Asked inside the promise, so that a host that throws counts as unanswered.
      Promise.resolve().then(() => isRecordGone(row)).then(
        (gone) => {
          const now = latest.current;
          if (!gone || !mounted.current || !now.kept.has(rowKey)) return;
          if (now.rows.some((r) => now.keyOf(r) === rowKey)) return;
          now.drop([rowKey]);
        },
        () => { /* unanswered: the edit goes on counting */ },
      );
    }
  });
}

type Edits = Record<string, unknown>;
type EditsByRow = ReadonlyMap<unknown, Edits>;

/** Both together, cell by cell; for a cell in both, what `later` holds. */
export function underWayEdits(earlier: EditsByRow, later: EditsByRow): EditsByRow {
  if (later.size === 0) return earlier;
  const all = new Map(earlier);
  for (const [rowKey, edits] of later) all.set(rowKey, { ...all.get(rowKey), ...edits });
  return all;
}

/** `edits` without this cell; `edits` itself when it does not hold it. */
export function withoutEdit(edits: EditsByRow, rowKey: unknown, columnKey: string): EditsByRow {
  const row = edits.get(rowKey);
  if (!row || !(columnKey in row)) return edits;
  const next = new Map(edits);
  const { [columnKey]: _ended, ...rest } = row;
  if (Object.keys(rest).length > 0) next.set(rowKey, rest);
  else next.delete(rowKey);
  return next;
}

/** Whether any pending edit is not the value under way for its cell. */
export function editsAtRest(pending: ReadonlyMap<unknown, { changes: Edits }>, underWay: EditsByRow): boolean {
  return Array.from(pending).some(([rowKey, { changes }]) => {
    const moving = underWay.get(rowKey);
    return !moving || Object.keys(changes).some((key) => !(key in moving) || !Object.is(changes[key], moving[key]));
  });
}

/**
 * The pending edits without those at rest: a cell under way goes back to the
 * value that is, which its save still needs when it settles.
 */
export function keepUnderWay<E extends { changes: Edits }>(pending: Map<unknown, E>, underWay: EditsByRow): Map<unknown, E> {
  if (!editsAtRest(pending, underWay)) return pending;
  const next = new Map<unknown, E>();
  for (const [rowKey, row] of pending) {
    const moving = underWay.get(rowKey) ?? {};
    const keys = Object.keys(row.changes).filter((key) => key in moving);
    if (keys.length > 0) next.set(rowKey, { ...row, changes: Object.fromEntries(keys.map((key) => [key, moving[key]])) });
  }
  return next;
}

/** `map` without these keys; `map` itself when it holds none of them. */
export function withoutKeys<M extends ReadonlyMap<unknown, unknown>>(map: M, keys: readonly unknown[]): M {
  if (!keys.some((key) => map.has(key))) return map;
  const next = new Map(map);
  for (const key of keys) next.delete(key);
  return next as ReadonlyMap<unknown, unknown> as M;
}
