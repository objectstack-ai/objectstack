/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list's one read of the names of the records its rows refer to by a
 * bare id, and what its cells may take from the answer (objectstack#46374).
 *
 * The server leaves a bare id where the reader may not open the record, so on
 * such a list every row holds one. The read asks for all of them; an id that
 * an answered and complete read did not name is one the reader's own read would
 * not name either. So is every id of a read the server refused because this
 * reader may not read the object: the same permission decides the read of one
 * record. Any other outcome (the read failed, was refused for another reason,
 * was cut short, or does not say that it is complete) settles nothing, and the
 * cell reads for itself.
 */

import { rememberReadRecords, type ReferenceReadStateOf } from '@object-ui/fields';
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
      const v = row?.[fieldName];
      if ((typeof v === 'string' && v) || typeof v === 'number') ids.add(v);
    }
    if (ids.size > 0) found.push({ fieldName, target, person: def.type === 'user', ids: [...ids] });
  }
  return found;
}

/** What one read settled about each id. `absent`: the reader may not open it, or it is gone. `open`: the cell reads as it does alone. */
export type ReferenceSettlement = Record<string, 'absent' | 'open'>;

/** Whether a result says of itself that it holds every record that matched, each under its id. */
function isComplete(result: any, records: readonly any[]): boolean {
  if (!result || typeof result !== 'object' || result.hasMore === true) return false;
  if (!records.every((record) => record?.id || record?._id)) return false;
  if (typeof result.total === 'number') return result.total <= records.length;
  return result.hasMore === false;
}

/**
 * The server's own word that this reader may not read the object. ⛔ Never the
 * bare status 403, which a proxy, an ended session or another gate answers too.
 */
function refusesTheObject(err: unknown): boolean {
  return (err as { code?: unknown } | null | undefined)?.code === 'PERMISSION_DENIED';
}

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
  let records: any[];
  try {
    const result: any = await dataSource.find(target, { $filter: { id: { $in: ids } }, $top: ids.length });
    records = Array.isArray(result) ? result : result?.data || [];
    const named = new Set(records.map((record) => String(record?.id || record?._id)));
    const complete = isComplete(result, records);
    for (const id of ids) answers[String(id)] = complete && !named.has(String(id)) ? 'absent' : 'open';
  } catch (err: unknown) {
    const refused = refusesTheObject(err);
    if (!refused) console.warn(`[RelatedList] Failed to resolve lookups for ${fieldName}:`, err);
    for (const id of ids) answers[String(id)] = refused ? 'absent' : 'open';
    onSettled(answers);
    return {};
  }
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
