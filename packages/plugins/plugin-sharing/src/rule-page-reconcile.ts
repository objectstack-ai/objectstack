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
 *    seen on the record side. The people are read before the first page, so a
 *    page that would withdraw a grant on a record that still matches, from
 *    someone they do not name, reads them again first and is judged by that
 *    answer. So a grant is withdrawn only on reads made after it was there.
 * 2. WRITE. The records the rule matches, one keyset page at a time, cut into
 *    groups of at most {@link RECONCILE_GROUP_PAIRS} (record, recipient) pairs
 *    ({@link pairGroups}). A group reads its own grants and writes what is
 *    missing, at another level, or stored as more than one row.
 *
 * Withdrawals come first, so a grant that cannot be written never keeps a
 * stale one standing.
 *
 * With a place (`rule-pass-progress.ts`) the WRITE walk starts after the last
 * record a stopped pass settled, and says after each group how far it is. The
 * WITHDRAW walk always reads every grant. The runs that confirm a pass have no
 * place: they read every record.
 *
 * A withdraw-only pass, the last one that confirms a rule's grants
 * (`rule-pass-second-reading.ts`), makes the first walk alone. That walk then
 * also lowers a level that stands above the rule's, by a write that creates no
 * row, so nothing it does needs confirming.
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
  DeclaredRuleReconcileStopped,
  keysetPages,
  pairGroups,
  readGroupGrants,
  type DeclaredRuleGrantOutcome,
  type KeysetReadPort,
} from './declared-rule-reconcile.js';
import type { RulePassPlace } from './rule-pass-progress.js';
import { accessLevelRank, isOneRowAt, rowsByGrant } from './share-grant-row.js';

const GRANT_OBJECT = 'sys_record_share';

/** Whom a rule shares the records it matches with. */
export interface DesiredRecipients {
  /** Everyone a rule-wide kind reaches, on every record alike; `null` for a `field` rule, whose rows name their own. */
  everyone: ReadonlySet<string> | null;
  /** The recipients of one matched row. */
  ofRow(row: Record<string, unknown>): ReadonlySet<string>;
  /**
   * [ADR-0117 D6] The columns of a matched row that {@link ofRow} reads, for a
   * rule whose people were read and differ from record to record. Absent: a
   * rule-wide kind reads no column, a `field` rule reads its own.
   */
  rowFields?: readonly string[];
}

/** The service seams the pass runs through. */
export interface RulePageReconcilePort {
  /** Elevated reads of `sys_record_share`, with no tenant. */
  grants: KeysetReadPort;
  /** Reads of the rule's object in the context the rule may sweep; `null` when it may sweep nowhere, so it matches nothing. */
  records: KeysetReadPort | null;
  /** The `sys_record_share` predicate of the rule's own grants. */
  grantScope: Record<string, unknown>;
  /**
   * The people, read afresh. Asked before either walk, and once more by a page
   * of grants that would withdraw one from someone the last answer did not
   * name. An expansion that fails ends the pass and withdraws nothing on its
   * strength.
   */
  desiredGrants(): Promise<DesiredRecipients>;
  /** Create or update one grant (an upsert on record, recipient and rule). */
  grant(recordId: string, recipientId: string): Promise<DeclaredRuleGrantOutcome>;
  /** Write the rule's level onto the rows `grantIds` names that still stand; creates none. */
  lower(grantIds: readonly string[]): Promise<void>;
  revoke(grantId: string): Promise<void>;
  /**
   * A read of the rule's object failed: is that a confirmed verdict that the
   * criteria can never be read? Reports either answer; `false` ends the pass.
   */
  criteriaRefused(err: unknown, fields: string[]): boolean;
  /** Where the write walk starts, and where it says how far it came. Absent: from the first record, and nowhere. */
  place?: RulePassPlace;
}

export interface RulePageReconcileResult {
  /** The matching records this pass read; one that went on from a place read those after it. */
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

/** The record and person of a stored grant. */
const grantOf = (row: Record<string, unknown>): string => `${String(row.record_id)}::${String(row.recipient_id)}`;

/** Thrown between the walks and their caller below: the rule matches nothing from here on. */
class CriteriaRefused extends Error {}

/**
 * Run both walks for `rule`, which is active; `withdrawOnly` runs the first
 * alone. The write walk counts the records and the people, so a withdraw-only
 * pass answers 0 for both.
 */
export async function reconcileRuleInPages(
  port: RulePageReconcilePort,
  rule: SharingRuleRow,
  { withdrawOnly = false }: { withdrawOnly?: boolean } = {},
): Promise<RulePageReconcileResult> {
  const result: RulePageReconcileResult = {
    matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, skipped: 0,
  };
  const criteria = (rule.criteria ?? {}) as Record<string, unknown>;
  let desired = await port.desiredGrants();
  const recordFields = ['id', ...(desired.rowFields ?? (desired.everyone ? [] : [rule.recipient_id]))];
  let records = port.records;

  /** The rows of the rule's object `filter` matches, page by page. */
  async function* matching(filter: Record<string, unknown>, atMost?: number): AsyncGenerator<Record<string, unknown>[]> {
    if (!records) return;
    try {
      yield* keysetPages(records, rule.object_name, filter, recordFields, atMost);
    } catch (err) {
      // Asked to stop, not refused: no read failed.
      if (err instanceof DeclaredRuleReconcileStopped) throw err;
      if (port.criteriaRefused(err, recordFields)) throw new CriteriaRefused();
      throw err;
    }
  }

  async function withdraw(): Promise<void> {
    for await (const page of keysetPages(port.grants, GRANT_OBJECT, port.grantScope, ['id', 'record_id', 'recipient_id', 'access_level'])) {
      const ids = [...new Set(page.filter((row) => row.record_id != null).map((row) => String(row.record_id)))];
      const matched = new Map<string, Record<string, unknown>>();
      if (ids.length > 0) {
        for await (const rows of matching({ $and: [criteria, { id: { $in: ids } }] }, ids.length)) {
          for (const row of rows) matched.set(String(row.id), row);
        }
      }
      // A `field` rule's people are on the row, which was just read.
      if (desired.everyone || desired.rowFields) {
        const { ofRow } = desired;
        const unnamed = page.some((row) => {
          const record = matched.get(String(row.record_id));
          return record !== undefined && !ofRow(record).has(String(row.recipient_id));
        });
        if (unnamed) desired = await port.desiredGrants();
      }
      const reached = new Map([...matched].map(([id, row]) => [id, desired.ofRow(row)]));
      const withdrawn = new Set<string>();
      const above: Record<string, unknown>[] = [];
      for (const row of page) {
        if (reached.get(String(row.record_id))?.has(String(row.recipient_id))) {
          if (withdrawOnly && accessLevelRank(row.access_level) > accessLevelRank(rule.access_level)) above.push(row);
          continue;
        }
        await port.revoke(String(row.id));
        withdrawn.add(grantOf(row));
      }
      result.grantsRevoked += withdrawn.size;
      if (above.length > 0) {
        await port.lower(above.map((row) => String(row.id)));
        result.grantsUpdated += new Set(above.map(grantOf)).size;
      }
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
      grantOf,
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
    const { everyone, ofRow } = desired;
    const named = new Set<string>();
    const after = port.place?.after;
    for await (const page of matching(after === undefined ? criteria : { $and: [criteria, { id: { $gt: after } }] })) {
      const wanted = page
        .filter((row) => row.id != null && String(row.id) !== '')
        .map((row) => ({ recordId: String(row.id), recipients: ofRow(row) }));
      result.matchedRecords += wanted.length;
      if (!everyone) for (const { recipients } of wanted) for (const user of recipients) named.add(user);
      for (const group of pairGroups(wanted.filter((w) => w.recipients.size > 0), (w) => w.recipients.size)) {
        await writeGroup(group);
        await port.place?.settled(group[group.length - 1]!.recordId);
      }
      // The records after the last group are shared with nobody.
      const last = wanted[wanted.length - 1];
      if (last?.recipients.size === 0) await port.place?.settled(last.recordId);
    }
    result.expandedUsers = everyone?.size ?? named.size;
  }

  try {
    await withdraw();
    if (!withdrawOnly) await write();
  } catch (err) {
    if (!(err instanceof CriteriaRefused)) throw err;
    records = null;
    result.matchedRecords = 0;
    await withdraw();
    result.expandedUsers = desired.everyone?.size ?? 0;
  }
  return result;
}
