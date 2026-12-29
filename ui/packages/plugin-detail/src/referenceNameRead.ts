/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list's one read of the names of the records its rows refer to by a
 * bare id, and what its cells may take from the answer (objectstack#46374).
 *
 * The server leaves a bare id where the reader may not open the record, so on
 * such a list every row holds one. The read asks for all of them, and
 * `readReferencedRecords` says which ids its answer settles; for any other the
 * cell reads for itself.
 */

import { readReferencedRecords, rememberReadRecords, type ReferenceReadStateOf } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';
import { isExpandableFieldType } from '@object-ui/core';
import { resolveRelatedLookupLabel } from './relatedRowLink';

/** The bare ids one column's rows hold, and the object they name. */
export interface BareReferences {
  fieldName: string;
  target: string;
  /** A `user` field: its cell reads nothing itself and draws the name the list hands it. */
  person: boolean;
  /** As the rows hold them: a source may tell the number 1 from the text "1". */
  ids: (string | number)[];
}

/** The bare ids in `rows`, for each reference-bearing field that is `drawn`. */
export function bareReferences({ fields, rows, drawn }: {
  fields: Record<string, any> | null | undefined;
  rows: readonly any[];
  drawn: (field: string) => boolean;
}): BareReferences[] {
  const found: BareReferences[] = [];
  for (const [fieldName, def] of Object.entries(fields ?? {})) {
    if (!isExpandableFieldType(def) || !drawn(fieldName)) continue;
    // objectui#6837 half 2 — maintainer 2026-08-31: protocol normalization
    // belongs on the SERVER, the front end just executes the protocol.
    // `reference` is the only target spelling `@objectstack/spec`'s
    // `FieldSchema` declares; it refuses `reference_to` by name with its own
    // "did you mean -> `reference`?" rename. objectstack#13847 rewrites
    // stored `reference_to` on the serve path and in `os migrate meta`. A
    // legacy-only def is canonicalised ONCE at the ingestion choke point
    // (`normalizeSchemaReferenceKeys`, which warns in dev) — never here.
    const target = def.reference;
    if (!target) continue;
    const ids = new Set<string | number>();
    for (const row of rows) {
      // A field that holds several gives every bare id it holds (objectstack#46434),
      // but for persons: their cells draw what the row carries.
      const held = row?.[fieldName];
      for (const v of Array.isArray(held) && def.type !== 'user' ? held : [held]) {
        if ((typeof v === 'string' && v) || typeof v === 'number') ids.add(v);
      }
    }
    if (ids.size > 0) found.push({ fieldName, target, person: def.type === 'user', ids: [...ids] });
  }
  return found;
}

/**
 * What one read settled about each id. `absent`: the reader may not open it, or
 * it is gone. `named`: the read brought the record. `open`: it settled nothing,
 * so the cell reads as it does alone.
 */
export type ReferenceSettlement = Record<string, 'absent' | 'named' | 'open'>;

/**
 * Read the names of `ids`, in one request. Never rejects.
 *
 * `onSettled` is told what the answer settles as soon as it is there. The names
 * come after it, with the target's definition: one that is slow, or never
 * comes, holds no cell back.
 */
export async function readReferenceNames(
  dataSource: DataSource,
  { fieldName, target, person, ids }: BareReferences,
  onSettled: (answers: ReferenceSettlement) => void,
): Promise<Record<string, string>> {
  const answers: ReferenceSettlement = {};
  // Target object's schema (nameField / titleFormat) so the batch map
  // resolves display names through the same ADR-0079 resolver as the
  // cell's own fetch — see resolveRelatedLookupLabel (objectui#3330).
  const definition: Promise<any> = typeof dataSource.getObjectSchema === 'function'
    ? dataSource.getObjectSchema(target).catch(() => undefined)
    : Promise.resolve(undefined);
  const answer = await readReferencedRecords(dataSource, target, ids);
  if (answer.state === 'open' && answer.error) console.warn(`[RelatedList] Failed to resolve lookups for ${fieldName}:`, answer.error);
  const records: any[] = answer.records;
  const named = new Set(records.map((record) => String(record?.id || record?._id)));
  for (const id of ids) answers[String(id)] = named.has(String(id)) ? 'named' : answer.state === 'open' ? 'open' : 'absent';
  // The records are kept as the cells' own reads would keep them, so a cell
  // draws from one, or is copied, without a read of its own. Until the
  // definition is there they are named by the one the page already holds.
  if (!person) rememberReadRecords(target, records, dataSource.peekObjectSchema?.(target));
  onSettled(answers);
  const refSchema = await definition;
  if (!person) rememberReadRecords(target, records, refSchema);
  const names: Record<string, string> = {};
  for (const record of records) {
    const id = record?.id || record?._id;
    if (id) names[String(id)] = resolveRelatedLookupLabel(record, refSchema) ?? String(id);
  }
  return names;
}

/** What the list has learned so far: object -> id -> answer. */
export type ReferenceAnswers = Record<string, ReferenceSettlement>;

/**
 * The answers of one more read of `target`, added to the others. Two columns may
 * name the same record, each with a read of its own: one that settled nothing
 * takes away nothing another has settled (objectstack#46434).
 */
export function withSettlement(known: ReferenceAnswers, target: string, answers: ReferenceSettlement): ReferenceAnswers {
  const settled = { ...known[target] };
  for (const [id, answer] of Object.entries(answers)) if (answer !== 'open' || !settled[id]) settled[id] = answer;
  return { ...known, [target]: settled };
}

/** What a cell under the list is told about one record; see `ReferenceReadsContext`. */
export function referenceReadsOf(asked: readonly BareReferences[], answers: ReferenceAnswers): ReferenceReadStateOf {
  const asking = new Map<string, Set<string>>();
  for (const { target, ids } of asked) asking.set(target, new Set([...(asking.get(target) ?? []), ...ids.map(String)]));
  return (objectName, id) => {
    const answer = answers[objectName]?.[String(id)];
    if (answer) return answer === 'absent' ? 'absent' : undefined;
    return asking.get(objectName)?.has(String(id)) ? 'pending' : undefined;
  };
}
