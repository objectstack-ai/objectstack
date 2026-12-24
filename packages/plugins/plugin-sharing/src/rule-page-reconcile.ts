// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One whole-rule pass of a sharing rule served as ONE rule row (a stored rule,
 * or a declared rule's single projection), in pages of a bounded size.
 *
 * The outcome is a diff: the rule's grants become exactly one row per matched
 * record and recipient at the rule's level. The two sides of that diff are
 * (records x recipients) wide, so neither is ever held whole. Two walks make it:
 *
 * 1. WITHDRAW. The rule's grants, one keyset page of rows at a time. The
 *    records the page names are read again against the rule's criteria, and a
 *    row whose record no longer matches, or whose recipient the rule no longer
 *    reaches, is revoked. Only rows on the page are judged. The grants are read
 *    before the records, so a write the hooks make between the two reads is
 *    seen on the record side.
 * 2. WRITE. The records the rule matches, one keyset page at a time, cut into
 *    groups of at most {@link RECONCILE_GROUP_PAIRS} (record, recipient) pairs
 *    ({@link pairGroups}). A group reads its own grants and writes what is
 *    missing, at another level, or stored as more than one row.
 *
 * Withdrawals come first, so a grant that cannot be written never keeps a
 * stale one standing.
 *
 * ## Failures
 *
 * A read that fails ends the pass with its error and nothing is revoked on the
 * strength of it. The pages before it are settled and stay so: each was decided
 * from its own complete reads. A criteria the service confirms can never be read
 * matches nothing, so every grant the rule holds is withdrawn, the ones an
 * earlier page kept included.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';
import {
  keysetPages,
  pairGroups,
  readGroupGrants,
  type DeclaredRuleGrantOutcome,
  type KeysetReadPort,
} from './declared-rule-reconcile.js';
import { isOneRowAt, rowsByGrant } from './share-grant-row.js';

const GRANT_OBJECT = 'sys_record_share';

/** The service seams the pass runs through. */
export interface RulePageReconcilePort {
  /** Elevated reads of `sys_record_share`, with no tenant. */
  grants: KeysetReadPort;
  /** Reads of the rule's object in the context the rule may sweep; `null` when it may sweep nowhere, so it matches nothing. */
  records: KeysetReadPort | null;
  /** The `sys_record_share` predicate of the rule's own grants. */
  grantScope: Record<string, unknown>;
  /** The recipients of a rule-wide kind. Never asked for a `field` rule. */
  expandRecipient(): Promise<string[]>;
  /** A `field` rule's recipients, read off one matched row. */
  recipientsOnRow(row: Record<string, unknown>): string[];
  /** Create or update one grant (an upsert on record, recipient and rule). */
  grant(recordId: string, recipientId: string): Promise<DeclaredRuleGrantOutcome>;
  revoke(grantId: string): Promise<void>;
  /**
   * A read of the rule's object failed: is that a confirmed verdict that the
   * criteria can never be read? Reports either answer; `false` ends the pass.
   */
  criteriaRefused(err: unknown, fields: string[]): boolean;
}

export interface RulePageReconcileResult {
  matchedRecords: number;
  /** Distinct recipients: the rule-wide expansion, or for a `field` rule the users its matched records name. */
  expandedUsers: number;
  grantsCreated: number;
  grantsUpdated: number;
  /** Grants withdrawn. One stored as rows on two pages counts once for each. */
  grantsRevoked: number;
  grantsRefused: number;
  /** Recipients skipped as internal on a public object (the service's note). */
  skipped: number;
}

/** Thrown between the walks and their caller below: the rule matches nothing from here on. */
class CriteriaRefused extends Error {}

/** Run both walks for `rule`, which is active. */
export async function reconcileRuleInPages(
  port: RulePageReconcilePort,
  rule: SharingRuleRow,
): Promise<RulePageReconcileResult> {
  const result: RulePageReconcileResult = {
    matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, skipped: 0,
  };
  const criteria = (rule.criteria ?? {}) as Record<string, unknown>;
  const fieldRule = rule.recipient_type === 'field';
  const recordFields = fieldRule ? ['id', rule.recipient_id] : ['id'];
  let records = port.records;

  // Before either walk: an expansion that fails must leave every grant as it is.
  const everyone = fieldRule ? null : new Set(await port.expandRecipient());
  const recipientsOf = (row: Record<string, unknown>): ReadonlySet<string> =>
    everyone ?? new Set(port.recipientsOnRow(row));

  /** The rows of the rule's object `filter` matches, page by page. */
  async function* matching(filter: Record<string, unknown>, atMost?: number): AsyncGenerator<Record<string, unknown>[]> {
    if (!records) return;
    try {
      yield* keysetPages(records, rule.object_name, filter, recordFields, atMost);
    } catch (err) {
      if (port.criteriaRefused(err, recordFields)) throw new CriteriaRefused();
      throw err;
    }
  }

  async function withdraw(): Promise<void> {
    for await (const page of keysetPages(port.grants, GRANT_OBJECT, port.grantScope, ['id', 'record_id', 'recipient_id'])) {
      const ids = [...new Set(page.filter((row) => row.record_id != null).map((row) => String(row.record_id)))];
      const reached = new Map<string, ReadonlySet<string>>();
      if (ids.length > 0) {
        for await (const rows of matching({ $and: [criteria, { id: { $in: ids } }] }, ids.length)) {
          for (const row of rows) reached.set(String(row.id), recipientsOf(row));
        }
      }
      const withdrawn = new Set<string>();
      for (const row of page) {
        const recordId = String(row.record_id);
        const recipientId = String(row.recipient_id);
        if (reached.get(recordId)?.has(recipientId)) continue;
        await port.revoke(String(row.id));
        withdrawn.add(`${recordId}::${recipientId}`);
      }
      result.grantsRevoked += withdrawn.size;
    }
  }

  async function writeGroup(group: ReadonlyArray<{ recordId: string; recipients: ReadonlySet<string> }>): Promise<void> {
    const held = rowsByGrant(
      await readGroupGrants(
        port.grants,
        port.grantScope,
        rule.object_name,
        group.map((g) => g.recordId),
        group.reduce((sum, g) => sum + g.recipients.size, 0),
        ['id', 'record_id', 'recipient_id', 'access_level'],
      ),
      (row) => `${String(row.record_id)}::${String(row.recipient_id)}`,
    );
    for (const { recordId, recipients } of group) {
      for (const recipientId of recipients) {
        const rows = held.get(`${recordId}::${recipientId}`);
        if (rows && isOneRowAt(rows, rule.access_level)) continue;
        // [#14754] Per grant, not per pass: a refusal is counted and the pass
        // goes on. A refused level update leaves the row, which is desired.
        const outcome = await port.grant(recordId, recipientId);
        if (outcome === 'refused') result.grantsRefused += 1;
        else if (outcome === 'internal') result.skipped += 1;
        else if (rows) result.grantsUpdated += 1;
        else result.grantsCreated += 1;
      }
    }
  }

  async function write(): Promise<void> {
    const named = new Set<string>();
    for await (const page of matching(criteria)) {
      const wanted = page
        .filter((row) => row.id != null && String(row.id) !== '')
        .map((row) => ({ recordId: String(row.id), recipients: recipientsOf(row) }));
      result.matchedRecords += wanted.length;
      if (fieldRule) for (const { recipients } of wanted) for (const user of recipients) named.add(user);
      for (const group of pairGroups(wanted.filter((w) => w.recipients.size > 0), (w) => w.recipients.size)) {
        await writeGroup(group);
      }
    }
    result.expandedUsers = everyone?.size ?? named.size;
  }

  try {
    await withdraw();
    await write();
  } catch (err) {
    if (!(err instanceof CriteriaRefused)) throw err;
    records = null;
    result.matchedRecords = 0;
    await withdraw();
    result.expandedUsers = everyone?.size ?? 0;
  }
  return result;
}
