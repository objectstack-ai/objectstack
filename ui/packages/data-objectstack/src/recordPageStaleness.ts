/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Which writes stale a record page payload the adapter holds
 * (objectstack#41789).
 *
 * A record page payload (`POST /data/{object}/{id}/page`, objectstack#27627)
 * carries the record and, beside it, the counts and first rows of other
 * objects' records: its related lists, its streams (comments, activity,
 * attachments, the audit trail), its approvals and the records its lookups
 * name. So a write to almost any resource can leave a held payload behind the
 * server, and the adapter drops the payloads it holds (on the wire, or
 * prefetched for a stepper) when one lands.
 *
 * The per-user UI state store (`sys_user_preference`, where
 * `createObjectStackUserStateAdapter` keeps favourites, recent items and the
 * like) is the exception: no payload part reads it, so a write to it changes
 * no record page but one whose request names it — the page of that object,
 * or a page that lists it as a related list. Every other payload stays.
 */
import type { RecordPageRequest } from '@object-ui/types';

/**
 * The resources whose writes leave a record page payload current unless the
 * payload's request names them: the per-user UI state store only. A record's
 * own data, its children, its streams and the records its lookups name are
 * each read by some part of the payload.
 */
export const RECORD_PAGE_INDEPENDENT_RESOURCES: ReadonlySet<string> = new Set(['sys_user_preference']);

/** The objects a record page request names: its own and its related lists'. */
export function recordPageNamedObjects(resource: string, request: RecordPageRequest): readonly string[] {
  const related = Array.isArray(request?.related) ? request.related : [];
  const named = new Set<string>([resource]);
  for (const list of related) {
    if (list && typeof list.object === 'string') named.add(list.object);
  }
  return Array.from(named);
}

/**
 * Whether a write to `written` stales a payload whose request names `named`
 * ({@link recordPageNamedObjects}). Names unknown (`undefined`) stale.
 */
export function writeStalesRecordPage(written: string, named: readonly string[] | undefined): boolean {
  if (!RECORD_PAGE_INDEPENDENT_RESOURCES.has(written)) return true;
  return named === undefined || named.includes(written);
}
