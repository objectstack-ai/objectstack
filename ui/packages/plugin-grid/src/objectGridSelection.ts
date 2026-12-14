/**
 * ObjectStack
 * Copyright (c) 2025-present ObjectStack Inc.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { rowRecordId } from './objectGridLinkCell';

/**
 * objectstack#40303 — the selection holds only rows the grid holds now.
 *
 * A selected row can leave the grid without passing through any of the
 * selection's own exits (the single-record face's Delete is the host's row
 * callback; a record deleted elsewhere is simply gone on the next read), and
 * the selection bar must not go on counting it.
 *
 * Returns `selected` itself when every selected row is still held (so a caller
 * can skip a state write), otherwise the selected rows still held, each as the
 * grid's current row object for that record. A selected row with no record id
 * cannot be matched and is kept as it is.
 */
export function pruneSelectionToRows<T>(selected: readonly T[], rows: readonly T[]): readonly T[] {
  if (selected.length === 0) return selected;
  const current = new Map<string, T>();
  for (const row of rows) {
    const id = rowRecordId(row);
    if (id !== undefined) current.set(String(id), row);
  }
  let changed = false;
  const next: T[] = [];
  for (const row of selected) {
    const id = rowRecordId(row);
    if (id === undefined) {
      next.push(row);
      continue;
    }
    const held = current.get(String(id));
    if (held === undefined) {
      changed = true;
      continue;
    }
    if (held !== row) changed = true;
    next.push(held);
  }
  return changed ? next : selected;
}
