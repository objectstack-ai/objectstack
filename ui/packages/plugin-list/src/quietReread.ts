// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44385 — what a list does with rows it read again on its own,
 * because the assistant beside it may have written. Most turns write nothing,
 * so the answer moves only what differs from the rows on screen.
 */

import { sameRows } from './heldListRows';

type Row = Record<string, unknown>;

const idOf = (row: unknown): string | undefined => {
  const id = (row as Row | null | undefined)?.id;
  return id === undefined || id === null ? undefined : String(id);
};

export interface QuietRead {
  /** The rows to draw: `held` itself when nothing differs, and every equal row as the object it was. */
  rows: readonly unknown[];
  /** The records that came, went or changed. */
  changed: string[];
  /** The records that changed or left, kept as they were because a cell of theirs is being edited. */
  kept: string[];
}

/**
 * Settle `answer` over the `held` rows. A row with an open cell editor
 * (`isEdited`) stays the row the edit was started on, at its place even when the
 * answer no longer has it, so what is being typed is never taken away.
 */
export function settleQuietRead(
  held: readonly unknown[],
  answer: readonly unknown[],
  isEdited: (recordId: string) => boolean,
): QuietRead {
  const heldById = new Map<string, unknown>();
  for (const row of held) {
    const id = idOf(row);
    if (id !== undefined) heldById.set(id, row);
  }
  const changed: string[] = [];
  const kept: string[] = [];
  const rows = answer.map((row) => {
    const id = idOf(row);
    if (id === undefined) return row;
    const before = heldById.get(id);
    heldById.delete(id);
    if (before !== undefined && sameRows([before], [row])) return before;
    if (before !== undefined && isEdited(id)) {
      kept.push(id);
      return before;
    }
    changed.push(id);
    return row;
  });
  held.forEach((row, at) => {
    const id = idOf(row);
    if (id === undefined || heldById.get(id) !== row) return;
    if (isEdited(id)) {
      kept.push(id);
      rows.splice(at, 0, row);
    } else changed.push(id);
  });
  return { rows: sameRows(held, rows) ? held : rows, changed, kept };
}
