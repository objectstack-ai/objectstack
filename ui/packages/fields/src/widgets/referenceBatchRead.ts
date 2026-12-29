/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One read of many referenced records by id, and what its answer says of each
 * id (objectstack#46374, objectstack#46431). For a list, whose cells would
 * otherwise read one record each.
 *
 * An id that an answered and complete read did not name is one the reader's own
 * read would not name either. So is every id of a read the server refused
 * because this reader may not read the object: the same permission decides the
 * read of one record. Any other outcome (the read failed, was refused for
 * another reason, was cut short, or does not say that it is complete) settles
 * nothing.
 */

import { extractRecords } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';

/** What one read of several ids answered. */
export type ReferenceBatchAnswer =
  /** Every record this reader may open among the ids; an id without one is absent. */
  | { state: 'complete'; records: Record<string, unknown>[] }
  /** This reader may not read the object: every id is absent. */
  | { state: 'refused'; records: [] }
  /** Settles nothing but the records it holds. `error` when the read failed. */
  | { state: 'open'; records: Record<string, unknown>[]; error?: unknown };

function idOf(record: any): string | undefined {
  const id = record?.id || record?._id;
  return id ? String(id) : undefined;
}

/**
 * Whether a result says of itself that it holds every record that matched. A
 * record without an id, or one nobody asked for, is no answer to this question.
 */
function isComplete(result: any, records: readonly any[], ids: readonly (string | number)[]): boolean {
  if (!result || typeof result !== 'object' || result.hasMore === true) return false;
  const asked = new Set(ids.map(String));
  if (!records.every((record) => asked.has(idOf(record) ?? ''))) return false;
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
 * Read the records `ids` name in `objectName`, in one request. Never rejects.
 * Give each id as the row holds it: a source over inline rows tells the number
 * 1 from the text "1".
 */
export async function readReferencedRecords(
  dataSource: Pick<DataSource, 'find'>,
  objectName: string,
  ids: readonly (string | number)[],
): Promise<ReferenceBatchAnswer> {
  try {
    const result: any = await dataSource.find(objectName, { $filter: { id: { $in: [...ids] } }, $top: ids.length });
    const records: any[] = extractRecords(result);
    return { state: isComplete(result, records, ids) ? 'complete' : 'open', records };
  } catch (error: unknown) {
    return refusesTheObject(error) ? { state: 'refused', records: [] } : { state: 'open', records: [], error };
  }
}
