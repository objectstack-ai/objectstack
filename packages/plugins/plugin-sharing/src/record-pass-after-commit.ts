// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an update made inside a transaction checks once it has committed: that
 * the rule grants standing on the records it wrote are ones their rules owe
 * them.
 *
 * The record's own rule pass runs in the write, inside its transaction, and
 * decides what each rule owes the record as the update leaves it. After the
 * commit one read lists the rule grants standing on those records, and a
 * record holding a grant that pass did not decide on has its pass run again
 * on the committed state (`after-commit-repeat.ts`). Every update of a shared
 * object comes this way, so the usual one, whose standing grants are the owed
 * ones, costs that one read and nothing more.
 *
 * A record whose pass failed in the write has none of its grants accounted for,
 * so any grant standing on it brings the pass back.
 */

import type { SharingRuleService } from './sharing-rule-service.js';
import { accessLevelRank } from './share-grant-row.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** One rule's grant of one level to one user on one record, as a rule owes it and as a stored row carries it. */
export function recordGrantKey(ruleId: unknown, recordId: unknown, userId: unknown, accessLevel: unknown): string {
  return JSON.stringify([String(ruleId), String(recordId), String(userId), accessLevelRank(accessLevel)]);
}

/** Run the rule pass again on every record of `recordIds` that holds a rule grant `owed` does not name. */
export async function checkRecordGrantsAfterCommit(
  service: Pick<SharingRuleService, 'readRuleGrantsOnRecords' | 'evaluateAllForRecord'>,
  object: string,
  recordIds: Iterable<string>,
  owed: ReadonlySet<string>,
): Promise<void> {
  const unaccounted = new Set<string>();
  for (const row of await service.readRuleGrantsOnRecords(object, [...recordIds])) {
    if (!owed.has(recordGrantKey(row.source_id, row.record_id, row.recipient_id, row.access_level))) {
      unaccounted.add(String(row.record_id));
    }
  }
  for (const recordId of unaccounted) {
    await service.evaluateAllForRecord(object, recordId, SYSTEM_CTX as any);
  }
}
