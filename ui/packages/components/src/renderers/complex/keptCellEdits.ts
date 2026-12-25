/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
    if (asked.current.rows !== rows) asked.current = { rows, keys: new Set() };
    if (kept.size === 0 || !isRecordGone) return;
    const shown = new Set(rows.map(keyOf));
    const { keys } = asked.current;
    for (const [rowKey, { row }] of kept) {
      if (shown.has(rowKey) || keys.has(rowKey)) continue;
      keys.add(rowKey);
      isRecordGone(row).then(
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

/** `map` without these keys; `map` itself when it holds none of them. */
export function withoutKeys<V>(map: Map<unknown, V>, keys: readonly unknown[]): Map<unknown, V> {
  if (!keys.some((key) => map.has(key))) return map;
  const next = new Map(map);
  for (const key of keys) next.delete(key);
  return next;
}
