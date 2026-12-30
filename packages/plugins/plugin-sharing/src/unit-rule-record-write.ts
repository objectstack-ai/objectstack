// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4, D5] What the write of ONE record does to the rows that share it
 * with a business unit: for each rule on a unit, at most one row removed and one
 * added. The row names the unit, so nobody's membership is read here.
 *
 * ## The order it keeps (D5, pair 3)
 *
 * The rules are read after the record's row is held, with a read that sees what
 * was committed by then. Who holds the row depends on the write:
 *
 *  - **Inside a transaction** the write itself does, so the record is judged there
 *    and its rows commit, or roll back, with it.
 *  - **Outside one** the write has committed. The record's row is locked in a short
 *    transaction of its own, and the rules are read under that lock.
 *
 * ⛔ The lock is asked for without waiting and asked for again, never waited for:
 * a transaction that holds a record may be waiting for something this caller holds.
 * No other lock is held meanwhile, and each record has a transaction of its own.
 *
 * ## The rules are read once more after the commit
 *
 * A rule written while the record write was open could not see it, and the pass
 * of that rule finds records by their committed values. So the write is what
 * settles its own records: when the rules are no longer the ones it judged by,
 * the records are judged again. One read answers that for the whole write, and for
 * the object's rules for people too: they are judged by their own passes, in the write
 * and here ({@link UnitRecordWriteHost.settleForPeople}).
 *
 * ## What it leaves to others
 *
 * The rows an earlier version stored for the people of a unit go with the record's
 * last claim to them, when it stops matching. While it matches they stand until the
 * rule's whole pass is complete (P2). A write whose rows could not be settled is
 * reported, and the rule is owed a whole pass.
 */

import type { DriverQuery, SharingRuleRow } from '@objectstack/spec/contracts';
import { openTransactionKind } from '@objectstack/objectql';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import { canonicalHash } from './declared-rule-backfill.js';
import { RULE_PASSES_REMEDY } from './rule-pass-second-reading.js';
import type { SharingRuleReconcilePassResult } from './sharing-rule-service.js';
import {
  addRows, idOf, inTransaction, isLockConflict, PATIENCE_MS, ROW_FIELDS, SHARE_TABLE, SYSTEM_CTX, UNIT_WORDS,
  unitRow, unitRowChange, unitRowVerdict, unitRuleDriver, type OwedRow, type Row, type UnitRuleEngine, type UnitRuleRead,
} from './unit-rule-pass.js';
import type { UnitRuleHost } from './unit-rule-rows.js';

const FIRST_PAUSE_MS = 10;
const LONGEST_PAUSE_MS = 500;

/** The rules a record could not be judged by, so whatever is served now differs from it. */
const UNJUDGED = '-';

export interface UnitRecordWriteHost extends Pick<
  UnitRuleHost, 'engine' | 'logger' | 'patienceMs' | 'passes' | 'versionOf' | 'criteriaRefused'
> {
  /** The rules on `object` that name a unit, off ones included, as they are now. Rejects when they cannot be read. */
  rulesOn(object: string): Promise<readonly SharingRuleRow[]>;
  /** The same with those for people beside them, in as many reads. */
  rulesByKindOn(object: string): Promise<RulesByKind>;
  /** Run the pass of each of `rules`, the object's rules for people, over one committed record. Reports what fails. */
  settleForPeople(object: string, recordId: string, rules: readonly SharingRuleRow[]): Promise<void>;
  /** How the rows of one rule read its object ({@link UnitRuleRead}). */
  readsFor(rules: readonly SharingRuleRow[]): Promise<readonly UnitRuleRead[]>;
  /** Can a row that names a unit serve anybody on `object`? */
  serves(object: string): boolean;
}

/** The rules of one object: those that name a unit themselves, and those whose grants name people. */
export interface RulesByKind {
  readonly units: readonly SharingRuleRow[];
  readonly people: readonly SharingRuleRow[];
}

/** What judging one record came to. */
interface Judged {
  readonly results: SharingRuleReconcilePassResult[];
  /** {@link UnitRuleRecordWrite.signatureOf} the rules it was judged by. */
  readonly by: string;
  /** A row was added or changed, so the rules have to be read once more after the commit. */
  readonly wrote: boolean;
  /** The first rule that could not be judged; its rows stand as they were. */
  readonly failed?: unknown;
}

/** One record of a write: what it was judged by, the record, the ids of those rules, and the rules for people of the write. */
type Subject = readonly [by: string, recordId: string, rules: readonly string[], people: string];

const idsOf = (rules: readonly SharingRuleRow[]): string[] => [...new Set(rules.map((rule) => rule.id))];
const namesAUnit = (row: Row): boolean => UNIT_WORDS.includes(String(row.recipient_type));

/** Another transaction holds the record. */
const HELD = Symbol('held');

/** The engine refused a rule's criteria in a transaction of this file's own, where PostgreSQL then answers nothing more. */
class CriteriaRefused extends Error {}

export class UnitRuleRecordWrite {
  constructor(private readonly host: UnitRecordWriteHost) {}

  /**
   * Settle what the rules on units share of one record, after a write of it.
   * `rules` are those rules as the caller read them after the write, one row per
   * organization for a declared one; none, too, has to be read for once more inside
   * a transaction. `people` are the object's other rules in the same read, which the
   * caller runs in the write itself. `write` is the write's hook context, when
   * there is one: the records of one write are read for once more together.
   * Never throws: what it could not settle it reports.
   */
  async follow(object: string, recordId: string, { units: rules, people }: RulesByKind, write?: unknown): Promise<SharingRuleReconcilePassResult[]> {
    if (!this.host.serves(object)) return [];
    const kind = openTransactionKind(this.host.engine, (write as { transaction?: unknown } | undefined)?.transaction);
    if (kind === 'separate') {
      // A transaction the engine never opened: it holds the record, and nothing here is told when it ends.
      if (rules.length > 0) await this.giveUp(object, [recordId], rules, new Error('the write ran in a transaction this engine did not open'));
      return [];
    }
    if (kind === 'none') return rules.length === 0 ? [] : this.settle(object, recordId, rules, []);

    let judged: Judged | undefined;
    try {
      judged = await this.judge(object, recordId, rules);
    } catch {
      // Judged again after the commit, which reports what fails there too.
    }
    const subject: Subject = [judged && judged.failed === undefined ? judged.by : UNJUDGED, recordId, idsOf(rules), this.signatureOf(people)];
    await repeatAfterCommit(
      this.host.engine, write, `unit-rule-record-write:${object}`, [JSON.stringify(subject)],
      (subjects) => this.confirm(object, subjects, rules),
    );
    return judged?.results ?? [];
  }

  /** Does a write of `object` running now have its records judged again after its commit, where the rules have changed? */
  repeats(object: string): boolean {
    return this.host.serves(object) && awaitsCommit(this.host.engine) && openTransactionKind(this.host.engine) !== 'separate';
  }

  /** After the commit: judge again the records that were judged by other rules than the ones there are now. */
  private async confirm(object: string, subjects: ReadonlySet<string>, judgedBy: readonly SharingRuleRow[]): Promise<void> {
    const written = [...subjects].map((subject) => JSON.parse(subject) as Subject);
    let rules: readonly SharingRuleRow[];
    let people: readonly SharingRuleRow[];
    try {
      ({ units: rules, people } = await this.host.rulesByKindOn(object));
    } catch (error) {
      await this.giveUp(object, [...new Set(written.map(([, recordId]) => recordId))], judgedBy, error, 'the sharing rules');
      return;
    }
    const now = this.signatureOf(rules);
    // A record written twice is judged once.
    const again = new Map<string, string[]>();
    for (const [by, recordId, judged] of written) if (by !== now) again.set(recordId, [...(again.get(recordId) ?? []), ...judged]);
    for (const [recordId, judged] of again) await this.settle(object, recordId, rules, judged);

    const peopleNow = this.signatureOf(people);
    const records = new Set(written.filter(([, , , by]) => by !== peopleNow).map(([, recordId]) => recordId));
    for (const recordId of records) await this.host.settleForPeople(object, recordId, people);
  }

  /**
   * Settle a committed record, under its lock, until the rules it was judged by are the
   * ones there are. `judged`: the rules this write has stored a row for already.
   */
  private async settle(
    object: string, recordId: string, rules: readonly SharingRuleRow[], judged: readonly string[],
  ): Promise<SharingRuleReconcilePassResult[]> {
    const deadline = Date.now() + (this.host.patienceMs ?? PATIENCE_MS);
    let known = rules;
    const before = new Set(judged);
    try {
      for (let pause = FIRST_PAUSE_MS; ; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
        const answer = await this.underRecordLock(object, recordId, before);
        if (answer !== HELD) {
          if (answer.failed !== undefined) throw answer.failed;
          if (!answer.wrote) return answer.results;
          known = await this.host.rulesOn(object);
          if (this.signatureOf(known) === answer.by) return answer.results;
          for (const { ruleId } of answer.results) before.add(ruleId);
        }
        if (Date.now() >= deadline) {
          throw new Error(answer === HELD ? 'another transaction held the record the whole time' : 'the rules kept changing');
        }
        await new Promise((resolve) => { setTimeout(resolve, pause); });
      }
    } catch (error) {
      await this.giveUp(object, [recordId], known, error);
      return [];
    }
  }

  /** Judge one record in a transaction of its own that holds it, by the rules read there. */
  private async underRecordLock(
    object: string, recordId: string, before: ReadonlySet<string>, refused = new Set<string>(),
  ): Promise<Judged | typeof HELD> {
    const { engine } = this.host;
    try {
      return await engine.transaction(async (context) => {
        const driver = unitRuleDriver(engine, object);
        const query = { object, where: { id: recordId }, fields: ['id'] } as DriverQuery;
        const options = inTransaction(context);
        const locked = await driver.find(object, query, { ...options, lockRows: true, skipLockedRows: true });
        // Left out but there: held. Not there: it is gone, and so is what shares it.
        if (locked.length === 0 && (await driver.find(object, query, options)).length > 0) return HELD;
        return this.judge(object, recordId, await this.host.rulesOn(object), before, refused);
      }, SYSTEM_CTX, { require: true });
    } catch (error) {
      if (isLockConflict(error)) return HELD;
      // Once for each such rule, which matches nothing from then on.
      if (error instanceof CriteriaRefused) return this.underRecordLock(object, recordId, before, refused);
      throw error;
    }
  }

  /**
   * Make the record's rows what `rules` owe it now, in the open transaction, which holds
   * the record. A rule in `before` that is none of `rules` any more owes it nothing.
   * `refused`, in a transaction of this file's own: the rules whose criteria the engine refused in one before it.
   */
  private async judge(
    object: string, recordId: string, rules: readonly SharingRuleRow[], before: ReadonlySet<string> = new Set(), refused?: Set<string>,
  ): Promise<Judged> {
    const engine: UnitRuleEngine = this.host.engine;
    const byRule = new Map<string, SharingRuleRow[]>();
    for (const rule of rules) byRule.set(rule.id, [...(byRule.get(rule.id) ?? []), rule]);
    const by = this.signatureOf(rules);
    const gone = [...before].filter((id) => !byRule.has(id));
    if (byRule.size + gone.length === 0) return { results: [], by, wrote: false };

    const stored = new Map<string, Row[]>();
    for (const row of await engine.find(SHARE_TABLE, {
      where: { object_name: object, record_id: recordId, source: 'rule', source_id: { $in: [...byRule.keys(), ...gone] } },
      fields: [...ROW_FIELDS, 'source_id'],
      context: SYSTEM_CTX,
    })) {
      const rule = String(row.source_id);
      stored.set(rule, [...(stored.get(rule) ?? []), row]);
    }

    const results: SharingRuleReconcilePassResult[] = [];
    // Its rows that name people, if it has any, are no longer those of a rule for a unit.
    const remove = gone.flatMap((id) => stored.get(id) ?? []).filter(namesAUnit).map(idOf);
    const fix: Array<{ id: string; change: Record<string, unknown> }> = [];
    const add = new Map<string | null, Array<{ row: Row; result: SharingRuleReconcilePassResult }>>();
    let failed: unknown;
    for (const [id, served] of byRule) {
      const active = served.filter((row) => row.active);
      const rule = active[0] ?? served[0]!;
      let owed: OwedRow | undefined;
      try {
        owed = await this.owedTo(recordId, object, active, refused);
      } catch (error) {
        if (isLockConflict(error) || error instanceof CriteriaRefused) throw error;
        // This rule's rows stand as they are; the record's other rules are still settled.
        failed ??= error;
        continue;
      }
      const all = stored.get(id) ?? [];
      const verdict = unitRowVerdict(rule, owed, owed === undefined ? all : all.filter(namesAUnit));
      const adds = owed !== undefined && !verdict.keep;
      const result: SharingRuleReconcilePassResult = {
        ruleId: id, matchedRecords: owed === undefined ? 0 : 1, expandedUsers: 0,
        grantsCreated: 0, grantsUpdated: verdict.fix ? 1 : 0, grantsRevoked: verdict.remove.length, grantsRefused: 0,
      };
      results.push(result);
      remove.push(...verdict.remove.map(idOf));
      if (verdict.fix) fix.push({ id: idOf(verdict.keep!), change: unitRowChange(rule, owed!.organization) });
      if (adds) {
        const { organization } = owed!;
        add.set(organization, [...(add.get(organization) ?? []), { row: unitRow(rule, recordId, owed!), result }]);
      }
    }

    if (remove.length > 0) await engine.delete(SHARE_TABLE, { where: { id: { $in: remove } }, multi: true, context: SYSTEM_CTX });
    for (const { id, change } of fix) await engine.update(SHARE_TABLE, change, { where: { id }, context: SYSTEM_CTX });
    let added = 0;
    for (const [organization, rows] of add) {
      // ⛔ In no savepoint: a row without an organization is refused before its insert is sent, so the transaction goes on.
      const kept = await addRows(engine, organization, rows.map(({ row }) => row));
      for (const { result } of rows) result[kept ? 'grantsCreated' : 'grantsRefused'] += 1;
      if (kept) added += rows.length;
      else this.organizationRefused(object, recordId, rows.map(({ row }) => String(row.source_id)));
    }
    return { results, by, wrote: added > 0 || fix.length > 0, ...(failed === undefined ? {} : { failed }) };
  }

  /** The row `rules`, one rule where it is on, owe the record; `undefined` when they owe it none. */
  private async owedTo(
    recordId: string, object: string, rules: readonly SharingRuleRow[], refused?: Set<string>,
  ): Promise<OwedRow | undefined> {
    const by = this.signatureOf(rules);
    if (refused?.has(by)) return undefined;
    for (const read of await this.host.readsFor(rules)) {
      let record: Row | undefined;
      try {
        [record] = await this.host.engine.find(object, {
          filter: { $and: [read.filter, { id: recordId }] }, fields: read.fields, limit: 1, context: read.context,
        });
      } catch (error) {
        if (isLockConflict(error) || !this.host.criteriaRefused(rules[0]!, error, read.fields)) throw error;
        if (!refused) return undefined; // The rule matches nothing.
        refused.add(by);
        throw new CriteriaRefused();
      }
      const owed = record && (await read.owed([record])).get(recordId);
      if (owed !== undefined) return owed;
    }
    return undefined;
  }

  private organizationRefused(object: string, record: string, rules: readonly string[]): void {
    this.host.logger?.warn?.(
      '[sharing-rule] rows refused by the engine organization rule: no organization is known for this record, so its rules do not share it',
      { object, record, rules },
    );
  }

  /** One text for the rules a record is judged by: any rule added, gone or changed gives another. */
  private signatureOf(rules: readonly SharingRuleRow[]): string {
    return canonicalHash(rules.map((rule) => [rule.id, rule.organization_id ?? null, this.host.versionOf(rule)].join(' ')).sort());
  }

  /** The records could not be settled: say so, and leave the rules owed a whole pass. */
  private async giveUp(object: string, records: readonly string[], rules: readonly SharingRuleRow[], cause: unknown, whose = 'the sharing rules for a business unit'): Promise<void> {
    const names = [...new Set(rules.map((rule) => String(rule.name ?? rule.id)))];
    reportError(
      this.host.logger,
      `[sharing-rule] a write of ${records.length} record(s) of '${object}' is stored, and what ${whose} give `
        + `on them could not be settled, so it may not match the rules until a pass confirms it. Remedy: ${RULE_PASSES_REMEDY}.`,
      { object, records: records.slice(0, 20), rules: names, error: (cause as Error)?.message ?? String(cause) },
    );
    const owed = idsOf(rules.filter((rule) => rule.active));
    if (owed.length > 0) await this.host.passes().owe(owed);
  }
}
