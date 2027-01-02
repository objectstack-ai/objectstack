// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47716, ADR-0148 D2] What a restore does with a reference the delete cleared
 * when the row that held it is in the recycle bin by now: the restored record is
 * written back into that row AS THE OTHER ENTRY HOLDS IT.
 *
 * A record is deleted, which clears the reference of a live row to it, and then
 * that row is deleted, so its snapshot holds the field empty. When the record
 * comes back first there is no live row to re-link, and the note of what the
 * delete cleared goes with its entry. So the field is filled in the snapshot, by
 * the rule of a re-link (`relinkedValue`): only while it still holds no value, or,
 * multi-valued, not that member. Restored later, the row comes back with the link.
 *
 * The value is written into the row, not added to that entry's
 * `clearedReferences`: the row is then judged as every row that names a record.
 * Should the record be gone again by the time the row is restored, the field is
 * emptied and named in the answer (`restore-gone-references.ts`); as a reference
 * to re-link it would refuse that restore.
 *
 * It is the mirror of `restore-gone-references.ts`, where the row comes back
 * first. The holder is looked for as that file's records are: among the entries
 * the restorer can see, and no further than that look goes.
 */

import type { RecycleBinClearedReference, RecycleBinSnapshotRow } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { liveTargets } from './restore-gone-references.js';

/** The other entries that hold the given records, keyed `object\u0000id`. */
export type HoldersOf = (records: Array<{ object: string; id: string }>) => Promise<ReadonlyMap<string, string>>;

type ReferenceHost = Parameters<typeof liveTargets>[0];

const keyOf = (object: string, id: string) => `${object}\u0000${id}`;

/**
 * The cleared references whose row another entry holds, by that entry's id. A
 * row of `rows`, the entry's own, is back when the references are re-linked. Reads only.
 */
export async function referencesHeldInBin(
  host: ReferenceHost,
  rows: readonly RecycleBinSnapshotRow[],
  clearedReferences: readonly RecycleBinClearedReference[],
  entriesHolding: HoldersOf,
  context: ExecutionContext | undefined,
): Promise<ReadonlyMap<string, readonly RecycleBinClearedReference[]>> {
  const inEntry = new Set(rows.map((r) => keyOf(r.object, r.id)));
  const asked = new Map<string, Set<string>>();
  for (const ref of clearedReferences) {
    if (inEntry.has(keyOf(ref.object, ref.id)) || !host._registry.getObject(ref.object)) continue;
    const ids = asked.get(ref.object) ?? new Set<string>();
    ids.add(ref.id);
    asked.set(ref.object, ids);
  }
  const held = new Map<string, RecycleBinClearedReference[]>();
  if (asked.size === 0) return held;
  const live = await liveTargets(host, asked, context, () => false);
  const away = new Map<string, { object: string; id: string }>();
  for (const [object, ids] of asked) {
    for (const id of ids) if (live.get(object)?.has(id) === false) away.set(keyOf(object, id), { object, id });
  }
  if (away.size === 0) return held;
  const holders = await entriesHolding([...away.values()]);
  for (const ref of clearedReferences) {
    const entry = holders.get(keyOf(ref.object, ref.id));
    if (entry !== undefined) held.set(entry, [...(held.get(entry) ?? []), ref]);
  }
  return held;
}

/** `rows` with each of `references` filled where `relinked` gives a value; `undefined` when none is. */
export function rowsWithReferences(
  rows: readonly RecycleBinSnapshotRow[],
  references: readonly RecycleBinClearedReference[],
  /** The value the field gets, or `undefined` when it stays as it is. */
  relinked: (ref: RecycleBinClearedReference, current: unknown) => unknown,
): RecycleBinSnapshotRow[] | undefined {
  let changed = false;
  const filled = rows.map((row) => {
    let values = row.values;
    for (const ref of references) {
      if (ref.object !== row.object || ref.id !== row.id) continue;
      const next = relinked(ref, values[ref.field]);
      if (next === undefined) continue;
      values = { ...values, [ref.field]: next };
      changed = true;
    }
    return values === row.values ? row : { ...row, values };
  });
  return changed ? filled : undefined;
}
