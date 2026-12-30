// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D4, D5] What the sharing rules do differently where a grant to a
 * business unit is one row that names the unit (`unit-row-storage.ts`): how a
 * whole pass of such a rule is run (`unit-rule-pass.ts` is the pass itself), and
 * what a write of the rule removes at once.
 *
 * ## A rule write against a pass (ADR-0170 D5, pair 2)
 *
 * A rule that is deleted, switched off or changed takes its rows away with ONE
 * statement keyed by the rule, and a lowered level is one update, both in the
 * transaction of the rule write ({@link UnitRuleRows.followRuleWrite}). Every page
 * of a pass locks the row that write changes, so a page in flight has committed
 * before the statement runs, and one that begins later reads the changed rule and
 * writes nothing. What the changed rule gives is written by a pass after the commit.
 *
 * The row that orders a rule ({@link UnitRuleRows.orderingRow}):
 *
 *  - a stored rule's own row in `sys_sharing_rule`;
 *  - a declared rule's row in `sys_sharing_rule_pass`. Its switch is a row of the
 *    activation ledger, which a rule never switched does not have, so the switch
 *    writes the row of `sys_sharing_rule_pass` too, before it removes anything
 *    ({@link UnitRuleRows.followSwitch}).
 *
 * ## Why the statement goes to the driver
 *
 * `engine.delete` with a condition reads every row it is about to remove when an
 * `afterDelete` hook wants them, which the audit trail's does, and refuses more
 * than 10,000. A rule may have a row for each of a million records, and a rule
 * that cannot be deleted for that would keep sharing. So the statement is the
 * driver's own, in the write's transaction, and ONE audit entry names the rule and
 * how many rows went. ⛔ Only for rows of one rule: anything else keeps the engine.
 *
 * ## Every pass is outside the caller's transaction
 *
 * A pass asked for inside a transaction runs after its commit and answers zeros:
 * its pages lock rows, and are transactions of their own.
 */

import { METADATA_ACTIVATION_TABLE, storedHookRow } from '@objectstack/core';
import { resolveTenantFieldName, runInSavepoint } from '@objectstack/objectql';
import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { accessLevelRank } from './share-grant-row.js';
import { awaitsCommit, reportError } from './after-commit-repeat.js';
import { DeclaredRuleReconcileStopped, type DeclaredRuleReconcileHalf, type KeysetReadPort } from './declared-rule-reconcile.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { criteriaReadsADay, SharingRuleObjectNotEnforcedError } from './rule-criteria.js';
import { recordUnitRefusal } from './record-unit-object.js';
import { FOLLOW_WAIT_MS, ruleWriteWaitMs, takeObjectLock } from './record-unit-lock.js';
import { RecordUnitOwing } from './record-unit-owing.js';
import { expandAsOf, namesUnitOnRecord, unitWordOf, type RuleRecipient } from './record-unit-rule.js';
import { RecordUnitWrite } from './record-unit-write.js';
import { awaitedVersion, SHARING_RULE_PASS_OBJECT, type RulePass, type RulePassProgress } from './rule-pass-progress.js';
import type { DeclaredRulePassResult, SharingRuleReconcilePassResult } from './sharing-rule-service.js';
import {
  idOf, inTransaction, SHARE_TABLE, SYSTEM_CTX, UNIT_WORDS, UnitRulePass, unitRuleDriver,
  type OwedRow, type UnitRuleEngine, type UnitRulePassAnswer, type UnitRulePassPort, type UnitRuleRead,
} from './unit-rule-pass.js';
import { UnitRuleRecordWrite, type RulesByKind } from './unit-rule-record-write.js';
import { unitGrantsCount } from './unit-share-arms.js';

const RULE_TABLE = 'sys_sharing_rule';
const AUDIT_TABLE = 'sys_audit_log';

/** Organizations named in one condition; past it the records are told apart after the read. */
const ORGANIZATIONS_IN_FILTER = 200;
/** Units asked about in one read. */
const UNITS_IN_FILTER = 200;
const UNIT_TABLE = 'sys_business_unit';

/** What the rule service answers for these passes: its own rules, unchanged. */
export interface UnitRuleHost {
  readonly engine: UnitRuleEngine;
  readonly logger?: OptionalSharingLogger;
  readonly pageSize?: number;
  readonly patienceMs?: number;
  /**
   * [ADR-0172] Are rules that take their unit from the record served? The start of a server says
   * yes. The waits are the shipped ones, unless a test shortens them.
   */
  readonly recordUnits?: RecordUnitWaits;
  passes(): RulePassProgress;
  shouldStop(): boolean;
  /** The rule read afresh: its rows in the scopes of `rules`, one switched off or gone left out or inactive. */
  now(rules: readonly SharingRuleRow[]): Promise<readonly SharingRuleRow[]>;
  /** The rules on `object` that name a unit themselves, off ones included, as they are now. Rejects when they cannot be read. */
  rulesOn(object: string): Promise<readonly SharingRuleRow[]>;
  /** {@link rulesOn}, and what the record write asks beside it (`UnitRecordWriteHost`). */
  rulesByKindOn(object: string): Promise<RulesByKind>;
  settleForPeople(object: string, recordId: string, rules: readonly SharingRuleRow[]): Promise<void>;
  /** The same for those that take it from the record; `all` as in `RecordUnitWriteHost`. */
  recordRulesOn(object: string, all?: boolean): Promise<readonly SharingRuleRow[]>;
  /** Run the whole pass of each of `rules` in the background. */
  queuePasses(object: string, rules: readonly SharingRuleRow[]): void;
  isDeclared(rule: SharingRuleRow): boolean;
  isDeploymentWide(rule: SharingRuleRow): boolean;
  /** The version of the rule a place is kept for, told apart from one kept for person rows. */
  versionOf(rule: SharingRuleRow): string;
  fromStored(row: Record<string, unknown>): SharingRuleRow;
  isInert(rule: SharingRuleRow): boolean;
  /** The context the rule's criteria is read in; `null` when it may read nowhere. */
  criteriaContext(rule: SharingRuleRow): UnitRuleRead['context'] | null;
  criteriaRefused(rule: SharingRuleRow, error: unknown, fields: string[]): boolean;
  /** Why no rule on `object` shares anything, or `null`. */
  objectRefusal(object: string): string | null;
  countIn(context: UnitRuleRead['context']): KeysetReadPort['count'];
  releaseSwitchedOff(rule: SharingRuleRow): Promise<void>;
  /** The people the rule's unit reaches now. It decides no row: it is counted, and warns when there are none. */
  expand(rule: SharingRuleRow): Promise<string[]>;
}

/** How long each write of a rule or a record waits for the lock of the object, where not as long as in `record-unit-lock.ts`. */
export interface RecordUnitWaits {
  readonly ruleWriteMs?: number;
  readonly updateMs?: number;
  readonly followMs?: number;
}

/** Who made the write a removal belongs to, as far as its hook can say. */
interface Actor { readonly userId?: string }

export class UnitRuleRows {
  /** What the write of one record does to these rows. */
  readonly records: UnitRuleRecordWrite;
  /** The same for the rules that take their unit from the record; absent where none is served. */
  readonly recordUnits?: RecordUnitWrite;
  /** The rules a save of a record could not settle. */
  readonly owing: RecordUnitOwing;
  private readonly unservedReported = new Set<string>();

  constructor(private readonly host: UnitRuleHost) {
    this.records = new UnitRuleRecordWrite({
      ...host,
      readsFor: (rules) => this.readsFor(rules),
      serves: (object) => host.objectRefusal(object) === null && unitGrantsCount(host.engine, object),
    });
    this.owing = new RecordUnitOwing(host);
    if (host.recordUnits) {
      this.recordUnits = new RecordUnitWrite({
        ...host, readsFor: (rules) => this.readsFor(rules), withdrawFrom: (object, rules) => this.withdrawFrom(object, rules),
      }, this.owing);
    }
  }

  /**
   * Is what `rule` gives stored as rows that name its unit? Also where its object
   * cannot serve such a row: it is refused there ({@link refusalOf}), and never served
   * by rows that name people.
   */
  covers(rule: RuleRecipient | null | undefined): boolean {
    return rule != null && unitWordOf(rule) !== null && (expandAsOf(rule) === null || this.host.recordUnits !== undefined);
  }

  /** [ADR-0172] Is `rule` one of {@link covers} that takes its unit from the record? Its rows follow a save under the object's lock (`record-unit-write.ts`). */
  takesUnitFromRecord(rule: RuleRecipient | null | undefined): boolean {
    return rule != null && this.host.recordUnits !== undefined && namesUnitOnRecord(rule);
  }

  /** Why `rule`, one of {@link covers}, gives nothing on its object, or `null` (ADR-0170 D3, "Where it cannot run"; ADR-0172 D4, D5). */
  refusalOf(rule: RuleRecipient & Pick<SharingRuleRow, 'object_name'> & { readonly recipient_id?: string }): string | null {
    const object = rule.object_name;
    if (unitGrantsCount(this.host.engine, object)) return recordUnitRefusal(this.host.engine, { ...rule, recipient_id: rule.recipient_id ?? '' });
    return `A sharing rule for a business unit on '${object}' would never share anything: the storage of '${object}' cannot `
      + 'match a person to a business unit. Share with a position, a team or users instead, or switch the rule off.';
  }

  /** The row whose lock orders the writes of `rule` and the pages of its passes. */
  private orderingRow(rule: SharingRuleRow): UnitRulePassPort['ordering'] {
    return this.host.isDeclared(rule)
      // The start of a server that does not declare the rule removes this row (`declared-rule-backfill.ts`).
      ? { object: SHARING_RULE_PASS_OBJECT, where: { rule: rule.id }, restore: () => this.host.passes().require(rule.id, true) }
      : { object: RULE_TABLE, where: { id: rule.id } };
  }

  /**
   * One pass of `rules`: a stored rule, or a declared rule's projections. `within`
   * limits it to the organizations of `rules`, and then it keeps no place.
   */
  async evaluate(
    rules: readonly SharingRuleRow[],
    options: { onResumed?: () => void; within?: boolean } = {},
  ): Promise<SharingRuleReconcilePassResult> {
    const { changedDuringPass: _none, ...result } = await this.afterOpenUnits(rules[0]!, async () => {
      if (!rules[0]!.active) {
        await this.host.releaseSwitchedOff(rules[0]!);
        return this.run(rules, 'both', { off: true, within: options.within });
      }
      const place = options.within ? undefined : await this.begin(rules[0]!, options.onResumed);
      return this.run(rules, 'both', { place, within: options.within });
    });
    return result;
  }

  /** {@link SharingRuleService.reconcileDeclaredRule} for a rule whose rows name a unit. */
  async reconcileDeclared(
    projections: readonly SharingRuleRow[],
    options: { half: DeclaredRuleReconcileHalf; within: boolean; resume?: boolean; shouldStop?: () => boolean },
  ): Promise<DeclaredRulePassResult> {
    return this.afterOpenUnits(projections[0]!, async () => {
      const { half, within, shouldStop } = options;
      // The half that revokes writes no row, so it says nothing of where the whole pass stands.
      const place = within || half === 'revoke' || !projections[0]!.active
        ? undefined
        : await this.begin(projections[0]!, options.resume ? () => {} : undefined);
      return this.run(projections, half, { place, within, shouldStop, off: !projections[0]!.active });
    });
  }

  /**
   * The declared rule `name` was switched. Off: its rows go, with the lock on its
   * ordering row, in the transaction of the switch when there is one. On: it is
   * owed a pass, which the caller asks for outside that transaction. `repeated`: after
   * the commit of the switch, which had the object's lock.
   */
  async followSwitch(rule: SharingRuleRow, served: () => Promise<boolean>, repeated = false): Promise<'on' | 'off'> {
    const { engine } = this.host;
    const on = await engine.transaction(async (context) => {
      const holder = await this.host.passes().hold(rule.id, this.orderedVersion({ ...rule, active: true }));
      // Also for a switch to on: a record saved meanwhile would be without its row. The repeat after the commit is no switch.
      if (!repeated) await this.lockForRuleWrite([rule]);
      // Read under the lock: a switch the other way has committed, or waits for this one.
      if (await served()) return true;
      await this.host.passes().release(rule.id, holder);
      const removed = await unitRuleDriver(engine, SHARE_TABLE)
        .deleteMany(SHARE_TABLE, { object: SHARE_TABLE, where: rowsOf(rule.id) } as never, inTransaction(context));
      await this.audit(rule, { removed }, 'switched off');
      return false;
    }, SYSTEM_CTX, { require: true });
    return on ? 'on' : 'off';
  }

  /**
   * The rule stored under `id`, or `null`, with its row held until the open transaction
   * ends. ⛔ A failure is thrown: a write of the rule is judged by this row or not made.
   */
  async holdRule(id: string): Promise<Record<string, unknown> | null> {
    const { engine } = this.host;
    return engine.transaction(async (context) => {
      const query = { object: RULE_TABLE, where: { id } } as never;
      const [row] = await unitRuleDriver(engine, RULE_TABLE).find(RULE_TABLE, query, { ...inTransaction(context), lockRows: true });
      return row ?? null;
    }, SYSTEM_CTX, { require: true });
  }

  /**
   * A stored rule's row was updated or deleted, in this transaction, which holds
   * it. `previous` and `current` are what {@link holdRule} read before and after.
   * Rows that no longer say what the rule gives go, or are lowered, now.
   * ⛔ A failure is thrown: the rule write and this are stored together or not at all.
   *
   * Rows that name people are left to the pass after the commit, as without unit
   * rows, and the rule is owed that pass from here on.
   */
  async followRuleWrite(
    previous: Record<string, unknown> | null,
    current: Record<string, unknown> | null,
    id: string,
    actor: Actor = {},
  ): Promise<void> {
    const { host } = this;
    const before = previous && host.fromStored({ ...previous, id });
    const after = current && host.fromStored({ ...current, id });
    const same = (a: SharingRuleRow, b: SharingRuleRow) => host.versionOf(a) === host.versionOf(b);
    if (before && after && same(before, after)) return;
    // ⛔ Before the row that says where its pass stands is written: whoever saves a record may want that one.
    await this.lockForRuleWrite([before, after]);
    const ordered = after?.active ? this.orderedVersion(after) : undefined;
    if (ordered !== undefined) await host.passes().hold(id, ordered);
    else if (after) await host.passes().owe([id]);
    // Without the row as it was, nothing says that the rule had no rows that name a unit.
    if (before && !this.covers(before) && !this.covers(after)) return;

    const { engine } = host;
    await engine.transaction(async (context) => {
      const driver = unitRuleDriver(engine, SHARE_TABLE);
      const query = (where: Record<string, unknown>) => ({ object: SHARE_TABLE, where }) as never;
      if (before && after && same({ ...before, access_level: after.access_level }, after)) {
        // A raised level gives more, which is the pass's to write.
        if (accessLevelRank(after.access_level) >= accessLevelRank(before.access_level)) return;
        const lowered = await driver.updateMany(
          SHARE_TABLE, query({ ...rowsOf(id), access_level: { $ne: after.access_level } }), { access_level: after.access_level }, inTransaction(context),
        );
        await this.audit(after, { lowered }, `lowered to ${after.access_level}`, actor);
        return;
      }
      const removed = await driver.deleteMany(SHARE_TABLE, query(rowsOf(id)), inTransaction(context));
      const why = !after ? 'deleted' : after.active ? 'changed' : 'switched off';
      await this.audit(after ?? before ?? { id, name: id }, { removed }, why, actor);
    }, SYSTEM_CTX, { require: true });
  }

  /**
   * [ADR-0172 D2] A stored rule was added, in this transaction. One that takes its unit from the
   * record waits for the saves in flight, which did not see it, and is owed the pass that finds
   * what they stored. ⛔ A failure is thrown, as in {@link followRuleWrite}.
   */
  async followRuleCreation(current: Record<string, unknown>, id: string): Promise<void> {
    const rule = this.host.fromStored({ ...current, id });
    if (await this.lockForRuleWrite([rule])) await this.host.passes().hold(id, this.orderedVersion(rule));
  }

  /**
   * [ADR-0172 D2] Take the lock of each object of `rules`, a rule before and after its write,
   * when one of them takes its unit from the record: alone, in the order of their names, in the
   * open transaction, which holds the row that orders the rule. Answers whether one does.
   */
  private async lockForRuleWrite(
    rules: ReadonlyArray<SharingRuleRow | null>, waitMs = this.host.recordUnits?.ruleWriteMs ?? ruleWriteWaitMs(), what = 'The change',
  ): Promise<boolean> {
    const named = rules.flatMap((rule) => rule ?? []);
    if (!named.some((rule) => this.takesUnitFromRecord(rule))) return false;
    const { engine } = this.host;
    const [rule] = named;
    await engine.transaction(async (context) => {
      for (const object of [...new Set(named.map(({ object_name }) => object_name))].sort()) {
        await takeObjectLock(engine, object, context, {
          mode: 'exclusive', waitMs, write: `${what} of the sharing rule '${rule!.name ?? rule!.id}'`,
        });
      }
    }, SYSTEM_CTX, { require: true });
    return true;
  }

  /**
   * An update touched more records of `object` than are judged one by one: every row
   * `rules` have on it goes, and each rule's whole pass puts back what it still gives.
   * By one statement for each rule, for the reason a rule write has one.
   */
  async withdrawFrom(object: string, rules: readonly SharingRuleRow[]): Promise<void> {
    const { engine } = this.host;
    await engine.transaction(async (context) => {
      const driver = unitRuleDriver(engine, SHARE_TABLE);
      for (const [id, rule] of new Map(rules.map((row) => [row.id, row]))) {
        const query = { object: SHARE_TABLE, where: { ...rowsOf(id), object_name: object } } as never;
        const removed = await driver.deleteMany(SHARE_TABLE, query, inTransaction(context));
        await this.audit(rule, { removed }, 'withdrawn for a recompute');
      }
    }, SYSTEM_CTX, { require: true });
  }

  /**
   * Remove the rows under `source` that name a unit, when it is no rule for a unit that is on.
   * A stored rule is read again under the lock on its row, so one that has just become
   * such a rule keeps the rows its pass wrote; one that is held is left as it is.
   * No stored rule: another server may declare it and run its pass now. That pass is owed
   * again first, by the row its pages lock, so that its end does not say the rule is done.
   */
  async withdrawUnserved(source: string): Promise<number> {
    const { host } = this;
    const { engine } = host;
    return engine.transaction(async (context) => {
      const options = inTransaction(context);
      const stored = { object: RULE_TABLE, where: { id: source } } as never;
      const [locked] = await unitRuleDriver(engine, RULE_TABLE).find(RULE_TABLE, stored, { ...options, lockRows: true, skipLockedRows: true });
      const [there] = locked ? [locked] : await unitRuleDriver(engine, RULE_TABLE).find(RULE_TABLE, stored, options);
      const rule = there ? host.fromStored(there) : null;
      if (rule && (!locked || (rule.active && this.covers(rule)))) return 0;
      if (!rule) await host.passes().mark([source]);
      const removed = await unitRuleDriver(engine, SHARE_TABLE).deleteMany(
        SHARE_TABLE, { object: SHARE_TABLE, where: { ...rowsOf(source), recipient_type: { $in: [...UNIT_WORDS] } } } as never, options,
      );
      await this.audit(rule ?? { id: source, name: source }, { removed }, 'no served rule for a business unit');
      return removed;
    }, SYSTEM_CTX, { require: true });
  }

  /** The version of `rule` for a row written under the lock of its object, where the rule has a use for it. */
  private orderedVersion(rule: SharingRuleRow): string | undefined {
    return this.takesUnitFromRecord(rule) ? this.host.versionOf(rule) : undefined;
  }

  /**
   * [ADR-0172 D7] Put the pass that `rule` is owed after every save that read the rule as it
   * was. A write of the rule does so itself, by the lock of the object. One made through a
   * server of the earlier release takes no lock and clears the version in the rule's row, and
   * a save still open then can commit a row the rule no longer gives, which a pass that has
   * gone before it does not find. So where the row does not carry the version the rule has
   * now, the lock is taken here, alone, with the row that orders the rule, in the transaction
   * that records the pass as owed.
   *
   * It waits a short time alone, since the updates of the object that carry the field queue
   * behind it and give up themselves. ⛔ Throws where it cannot have them: a pass that runs all the same is {@link begin}'s to
   * mark, and is not the last one.
   */
  private async orderPass(rule: SharingRuleRow): Promise<void> {
    const { host } = this;
    const version = this.orderedVersion(rule);
    if (version === undefined) return;
    const carried = await host.passes().versionIn(rule.id);
    if (carried === version || carried === awaitedVersion(version)) return;
    await host.engine.transaction(async () => {
      // The order of a write of the rule: the row that orders it, then the lock.
      if (host.isDeclared(rule)) await host.passes().hold(rule.id, version);
      else {
        const stored = await this.holdRule(rule.id);
        if (!stored || host.versionOf(host.fromStored(stored)) !== version) {
          throw new Error(`[sharing-rule] the sharing rule '${rule.name ?? rule.id}' changed before its recompute began`);
        }
      }
      await this.lockForRuleWrite([rule], this.host.recordUnits?.followMs ?? FOLLOW_WAIT_MS, 'The recompute');
      if (!host.isDeclared(rule)) await host.passes().hold(rule.id, version);
    }, SYSTEM_CTX, { require: true });
  }

  /**
   * Begin a whole pass of `rule`; with `onResumed`, from the place a stopped one reached.
   * [ADR-0172 D7] One that is not known to come after the saves of an earlier rule asks for that
   * order for a short time ({@link orderPass}). Without it the pass runs, for what it gives
   * now, and leaves no version, so that the upkeep's next look runs the rule again.
   */
  private async begin(rule: SharingRuleRow, onResumed?: () => void): Promise<RulePass | undefined> {
    let late = false;
    if (this.takesUnitFromRecord(rule)) {
      late = this.refusalOf(rule) !== null
        || await this.orderPass(rule).then(() => false, () => true);
    }
    const pass = await this.host.passes().begin(rule.id, this.host.versionOf(rule), { resume: onResumed !== undefined, late });
    if (pass?.after !== undefined) onResumed?.();
    return pass;
  }

  private async run(
    rules: readonly SharingRuleRow[],
    half: DeclaredRuleReconcileHalf,
    options: { place?: RulePass; within?: boolean; shouldStop?: () => boolean; off?: boolean },
  ): Promise<DeclaredRulePassResult> {
    const { host } = this;
    const rule = rules[0]!;
    if (host.isDeclared(rule)) await host.passes().require(rule.id);
    if (!options.off && half !== 'revoke') {
      const refusal = host.objectRefusal(rule.object_name);
      if (refusal) throw new SharingRuleObjectNotEnforcedError(rule.object_name, refusal);
    }
    const pass = new UnitRulePass(this.portFor(rules, options));
    const unserved = options.off || half === 'revoke' ? null : this.refusalOf(rule);
    if (unserved) {
      // A unit read off the record is no longer judged at a save, so its rows go with the others.
      const removed = namesUnitOnRecord(rule) ? pass.removeUnserved() : pass.removePeople();
      await removed.finally(() => this.audit(rule, { removed: pass.removedInBulk }, 'not served'));
      this.reportUnserved(rule, unserved);
      throw new SharingRuleObjectNotEnforcedError(rule.object_name, unserved);
    }
    // A rule that names a day has no place: its answer for a record moves with the day.
    const place = criteriaReadsADay(rule.criteria) ? undefined : options.place;
    let answer: UnitRulePassAnswer;
    try {
      answer = options.off ? await pass.removeAll() : await pass.run(half, place);
    } catch (error) {
      // A pass with a place has said so when it began.
      if (!options.place) await host.passes().owe([rule.id]);
      throw error;
    } finally {
      // Also for a pass that failed: it removes person rows a group at a time, and those are gone.
      await this.audit(rule, { removed: pass.removedInBulk }, options.off ? 'switched off' : 'recomputed');
    }
    // Of a rule that reads its unit off the record the units are asked about, never the people (ADR-0172 D1, row D8).
    const expandedUsers = options.off || half === 'revoke' || namesUnitOnRecord(rule) ? 0 : await this.peopleReached(rules);
    if (!answer.overtaken) await options.place?.finish();
    return resultOf(rule, answer, expandedUsers);
  }

  private portFor(
    rules: readonly SharingRuleRow[],
    { within, shouldStop }: { within?: boolean; shouldStop?: () => boolean },
  ): UnitRulePassPort {
    const { host } = this;
    const rule = rules[0]!;
    return {
      engine: host.engine,
      rules,
      ordering: this.orderingRow(rule),
      now: async () => (await host.now(rules)).filter((row) => row.active),
      versionOf: (row) => host.versionOf(row),
      readsFor: (current) => this.readsFor(current),
      criteriaRefused: (error, fields) => host.criteriaRefused(rule, error, fields),
      organizationRefused: (records) => host.logger?.warn?.(
        '[sharing-rule] rows refused by the engine organization rule: no organization is known for these records, so '
          + 'the rule does not share them; counted, pass continues',
        { rule: rule.name ?? rule.id, object: rule.object_name, records: records.slice(0, 20), count: records.length },
      ),
      ...(namesUnitOnRecord(rule) ? { unitsMet: (matched, met) => this.warnWhenNobody(rule, matched, met) } : {}),
      within: within ? new Set(rules.map((row) => String(row.organization_id))) : null,
      keyset: { count: (context) => host.countIn(context), pageSize: host.pageSize },
      shouldStop: () => shouldStop?.() === true || host.shouldStop(),
      patienceMs: host.patienceMs,
    };
  }

  /**
   * How `rules` read the records of their object, and the row each record is owed.
   *
   * Its unit is the rule's, or what the rule's field holds on the record; an empty field
   * is owed none. Its organization is a stored rule's own, and for a declared rule the
   * record's. On an object with no organization column a declared rule's row carries the
   * unit's: it is matched to people in that organization alone (ADR-0170 P1).
   */
  private async readsFor(rules: readonly SharingRuleRow[]): Promise<UnitRuleRead[]> {
    const { host } = this;
    const [rule] = rules;
    if (!rule || host.isInert(rule)) return [];
    const onRecord = namesUnitOnRecord(rule);
    if (onRecord && this.refusalOf(rule) !== null) return [];
    const schema = host.engine.getSchema?.(rule.object_name);
    const column = (schema ? resolveTenantFieldName(schema) : null) || null;
    const fields = [...new Set(['id', ...(column ? [column] : []), ...(onRecord ? [rule.recipient_id] : [])])];
    const criteria = (rule.criteria ?? {}) as Record<string, unknown>;
    const recordOrganization = (record: Record<string, unknown>): string | null => {
      const value = column ? record[column] : null;
      return typeof value === 'string' && value !== '' ? value : null;
    };
    const unitOn = (record: Record<string, unknown>): string | null => {
      if (!onRecord) return rule.recipient_id;
      const value = record[rule.recipient_id];
      return (typeof value === 'string' && value !== '') || typeof value === 'number' ? String(value) : null;
    };
    /** `undefined`: the rule is not served in the organization the record is in. */
    const owedIn = (organizationOf: (record: Record<string, unknown>) => string | null | undefined): UnitRuleRead['owed'] => async (records) => {
      const owed = new Map<string, OwedRow>();
      for (const record of records) {
        const organization = organizationOf(record);
        const unit = unitOn(record);
        if (organization !== undefined && unit !== null) owed.set(idOf(record), { organization, unit });
      }
      return owed;
    };

    if (!host.isDeclared(rule) || host.isDeploymentWide(rule)) {
      const context = host.criteriaContext(rule);
      const own = rule.organization_id || null;
      return context ? [{ context, filter: criteria, fields, owed: owedIn(own ? () => own : recordOrganization) }] : [];
    }
    const byOrganization = new Map(rules.map((row) => [String(row.organization_id), row]));
    if (!column && onRecord) {
      const inUnits = (served: ReadonlySet<string>): UnitRuleRead['owed'] => async (records) => {
        const organizations = await this.unitOrganizations(records.flatMap((record) => unitOn(record) ?? []));
        return owedIn((record) => {
          const organization = organizations.get(unitOn(record) ?? '');
          return organization !== undefined && served.has(organization) ? organization : undefined;
        })(records);
      };
      if (!criteriaReadsADay(rule.criteria)) return [{ context: SYSTEM_CTX, filter: criteria, fields, owed: inUnits(new Set(byOrganization.keys())) }];
      // A day is the day of the unit's organization, and one read has one zone.
      return [...byOrganization].map(([organization, row]) => ({
        context: host.criteriaContext(row) ?? SYSTEM_CTX, filter: criteria, fields, owed: inUnits(new Set([organization])),
      }));
    }
    if (!column) {
      const own = await this.unitOrganization(rule);
      const context = own !== null && byOrganization.has(own) ? host.criteriaContext(byOrganization.get(own)!) : null;
      return context ? [{ context, filter: criteria, fields, owed: owedIn(() => own) }] : [];
    }
    const served = owedIn((record) => {
      const organization = recordOrganization(record);
      return organization !== null && byOrganization.has(organization) ? organization : undefined;
    });
    const inside = (organizations: string[]) => ({ $and: [criteria, { [column]: { $in: organizations } }] });
    if (criteriaReadsADay(rule.criteria)) {
      // A day is the day of the record's own organization, and one read has one zone.
      return [...byOrganization].map(([organization, row]) => ({
        context: host.criteriaContext(row) ?? SYSTEM_CTX, filter: inside([organization]), fields, owed: served,
      }));
    }
    const organizations = [...byOrganization.keys()];
    const filter = organizations.length <= ORGANIZATIONS_IN_FILTER ? inside(organizations) : criteria;
    return [{ context: SYSTEM_CTX, filter, fields, owed: served }];
  }

  private async unitOrganization(rule: SharingRuleRow): Promise<string | null> {
    return (await this.unitOrganizations([rule.recipient_id])).get(rule.recipient_id) ?? null;
  }

  /** The organization of each of `units`; one that does not exist, or names none, is left out. */
  private async unitOrganizations(units: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const organizations = new Map<string, string>();
    const ids = [...new Set(units)];
    for (let i = 0; i < ids.length; i += UNITS_IN_FILTER) {
      const chunk = ids.slice(i, i + UNITS_IN_FILTER);
      for (const unit of await this.host.engine.find(UNIT_TABLE, {
        where: { id: { $in: chunk } }, fields: ['id', 'organization_id'], context: SYSTEM_CTX,
      })) {
        if (typeof unit.organization_id === 'string' && unit.organization_id !== '') organizations.set(idOf(unit), unit.organization_id);
      }
    }
    return organizations;
  }

  /**
   * [ADR-0172 D1, row D8] Once for a whole pass, say so when `rule` reaches nobody: every
   * record it matched has an empty field, or no unit named there is active in the
   * organization of its row. A unit with no member today admits whoever joins tomorrow,
   * and is not told.
   */
  private async warnWhenNobody(rule: SharingRuleRow, matched: number, met: ReadonlyMap<string, OwedRow>): Promise<void> {
    if (matched === 0) return;
    const meta = { rule: rule.name ?? rule.id, object: rule.object_name, field: rule.recipient_id, records: matched };
    if (met.size === 0) {
      this.host.logger?.warn?.(
        '[sharing-rule] the rule matched records and shares none of them: the field it takes the business unit from is empty on '
          + 'every one, or names a unit of an organization the rule is not served in. Fill the field on the records to share them.', meta,
      );
      return;
    }
    const rows = [...met.values()];
    try {
      for (let i = 0; i < rows.length; i += UNITS_IN_FILTER) {
        const chunk = rows.slice(i, i + UNITS_IN_FILTER);
        const units = new Map((await this.host.engine.find(UNIT_TABLE, {
          where: { id: { $in: [...new Set(chunk.map(({ unit }) => unit))] }, active: { $ne: false } }, fields: ['id', 'organization_id'], context: SYSTEM_CTX,
        })).map((unit) => [idOf(unit), unit.organization_id]));
        // A row without an organization of its own took the record's, which the engine decided.
        if (chunk.some(({ unit, organization }) => units.has(unit) && (organization === null || units.get(unit) === organization))) return;
      }
    } catch (error) {
      this.host.logger?.warn?.(
        '[sharing-rule] could not read which business units a rule reaches; its rows are stored and name the units',
        { ...meta, error: (error as Error)?.message },
      );
      return;
    }
    this.host.logger?.warn?.(
      '[sharing-rule] the rule reaches nobody: none of the business units its records name is active in their organization. '
        + 'Switch the unit on, or name another one on the records.', { ...meta, units: rows.slice(0, 20).map(({ unit }) => unit) },
    );
  }

  /** [ADR-0172 D5] A rule that reads its unit off the record and cannot be served says so once, at `error`. */
  private reportUnserved(rule: SharingRuleRow, reason: string): void {
    const key = `${rule.id} ${reason}`;
    if (!namesUnitOnRecord(rule) || this.unservedReported.has(key)) return;
    this.unservedReported.add(key);
    reportError(
      this.host.logger, `[sharing-rule] the sharing rule '${rule.name ?? rule.id}' shares nothing (logged once per rule per process). ${reason}`,
      { rule: rule.name ?? rule.id, object: rule.object_name, field: rule.recipient_id },
    );
  }

  /** How many people the unit reaches, for the answer and the warning about an empty unit; it decides no row. */
  private async peopleReached(rules: readonly SharingRuleRow[]): Promise<number> {
    const [rule] = rules;
    try {
      const own = this.host.isDeclared(rule!) && !this.host.isDeploymentWide(rule!) ? await this.unitOrganization(rule!) : null;
      return (await this.host.expand(own === null ? rule! : { ...rule!, organization_id: own })).length;
    } catch (error) {
      this.host.logger?.warn?.(
        '[sharing-rule] could not count the people a business unit reaches; the rows of the rule are stored and name the unit',
        { rule: rule!.name ?? rule!.id, error: (error as Error)?.message },
      );
      return 0;
    }
  }

  /** `pass` outside every transaction: now, or, with one open, after its commit, answering zeros meanwhile. */
  private async afterOpenUnits(rule: SharingRuleRow, pass: () => Promise<DeclaredRulePassResult>): Promise<DeclaredRulePassResult> {
    if (!awaitsCommit(this.host.engine)) return pass();
    let result: DeclaredRulePassResult | undefined;
    await this.host.engine.runAwaitedAfterOpenUnitsCommit!(async () => {
      try {
        result = await pass();
      } catch (error) {
        if (error instanceof DeclaredRuleReconcileStopped) return;
        reportError(
          this.host.logger,
          `[sharing-rule] the recompute of sharing rule '${rule.name ?? rule.id}' after a commit failed, so its rows may not match `
            + `the rule until it is evaluated again. Cause: ${(error as Error)?.message ?? String(error)}`,
          { rule: rule.name ?? rule.id },
        );
      }
    });
    return result ?? resultOf(rule, NOTHING, 0);
  }

  /**
   * One entry for the rows a statement removed or lowered: the rule, why, and how
   * many. Inside a rule write it is stored with that statement, in a savepoint, so
   * that an entry the database refuses is logged and does not fail the write.
   */
  private async audit(
    rule: Pick<SharingRuleRow, 'id' | 'name' | 'organization_id'>,
    count: { readonly removed: number } | { readonly lowered: number },
    why: string,
    actor: Actor = {},
  ): Promise<void> {
    const { engine, logger } = this.host;
    const gone = 'removed' in count;
    const rows = gone ? count.removed : count.lowered;
    // The audit trail is a package a deployment may leave out; then there is nothing to write to.
    if (rows === 0 || !engine.getSchema?.(AUDIT_TABLE)) return;
    try {
      await runInSavepoint(engine, () => engine.insert(AUDIT_TABLE, {
        action: gone ? 'delete' : 'update',
        object_name: SHARE_TABLE,
        ...(actor.userId ? { user_id: actor.userId, actor: actor.userId } : {}),
        ...(rule.organization_id ? { tenant_id: rule.organization_id } : {}),
        metadata: JSON.stringify({
          event: gone ? 'sharing_rule.rows_removed' : 'sharing_rule.rows_lowered', rule: rule.id, name: rule.name, reason: why, ...count,
        }),
      }, { context: SYSTEM_CTX }));
    } catch (error) {
      logger?.warn?.(
        `[sharing-rule] the audit entry for ${rows} row(s) of sharing rule '${rule.name ?? rule.id}' was not written; the rows were `
          + `${gone ? 'removed' : 'lowered'}. Remedy: restore write access to sys_audit_log, and keep this line as the record.`,
        { rule: rule.id, ...count, reason: why, error: (error as Error)?.message },
      );
    }
  }
}

const NOTHING: UnitRulePassAnswer = {
  matchedRecords: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, removedInBulk: 0, overtaken: false,
};

const rowsOf = (rule: string): Record<string, unknown> => ({ source: 'rule', source_id: rule });

function resultOf(rule: SharingRuleRow, answer: UnitRulePassAnswer, expandedUsers: number): DeclaredRulePassResult {
  const { removedInBulk: _removed, overtaken, ...counts } = answer;
  // A rule that changed under its pass is not done by this pass, so the start that ran it records nothing.
  return { ruleId: rule.id, ...counts, expandedUsers, changedDuringPass: overtaken ? 1 : 0 };
}

/** Package id of {@link bindUnitRuleWriteOrder}'s hooks. */
export const UNIT_RULE_ORDER_PACKAGE = 'plugin-sharing:unit-rule-order';

/** The objects a write of which changes a rule, and on which alone a hook asks for a transaction. */
export const RULE_WRITE_OBJECTS: readonly string[] = [RULE_TABLE, METADATA_ACTIVATION_TABLE];

/**
 * Bind {@link UnitRuleRows.followRuleWrite} to the writes of `sys_sharing_rule`,
 * each in a transaction the engine opens when the caller has none.
 *
 * What a write changes is told from the stored rule, read under the lock on its row just
 * before the write and again after it. ⛔ Not from `ctx.previous`: the engine reads that
 * without a lock, and another write of the rule may be stored between that read and this write.
 *
 * [ADR-0172 D2] Where rules that take their unit from the record are served
 * (`recordUnits`), the creation of a rule is followed as well, and inside a caller's
 * transaction each write has a savepoint of its own: one that fails there leaves the rule
 * and its rows as they were, also when the caller commits.
 */
export function bindUnitRuleWriteOrder(
  engine: {
    registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
    unregisterHooksByPackage?(packageId: string): number;
  },
  rows: Pick<UnitRuleRows, 'holdRule' | 'followRuleWrite' | 'followRuleCreation'>,
  { recordUnits = false }: { recordUnits?: boolean } = {},
): void {
  engine.unregisterHooksByPackage?.(UNIT_RULE_ORDER_PACKAGE);
  /** The rules each write found stored, by the `scope` its `before*` and `after*` contexts share. */
  const found = new WeakMap<object, Map<string, Record<string, unknown> | null>>();
  const hold = async (ctx: any) => {
    const id = String(ctx?.input?.id ?? '');
    const write = ctx?.dispatch?.scope;
    if (!id || !write) throw new Error('[sharing-rule] a write of a sharing rule names no rule, so the rows it shares cannot follow it');
    const rules = found.get(write) ?? new Map<string, Record<string, unknown> | null>();
    found.set(write, rules.set(id, await rows.holdRule(id)));
  };
  const follow = (wrote: 'added' | 'updated' | 'deleted') => async (ctx: any) => {
    // The rule as stored; the payload speaks only where no row was read back.
    const stored = storedHookRow(ctx) as { previous: any; result: any };
    const written = stored.result && typeof stored.result === 'object' ? stored.result : ctx?.input?.data ?? {};
    const id = String(stored.previous?.id ?? written.id ?? ctx?.input?.id ?? '');
    if (!id) throw new Error('[sharing-rule] a write of a sharing rule names no rule, so the rows it shares cannot follow it');
    if (wrote === 'added') {
      await rows.followRuleCreation(written, id);
      return;
    }
    const previous = found.get(ctx?.dispatch?.scope ?? found)?.get(id);
    if (previous === undefined) {
      throw new Error(`[sharing-rule] the sharing rule '${id}' was not read before it was written, so the rows it shares cannot follow it`);
    }
    await rows.followRuleWrite(previous, wrote === 'deleted' ? null : await rows.holdRule(id), id, { userId: ctx?.session?.userId });
  };
  for (const [event, handler, priority] of [
    // After the hooks that may refuse the write, so that a refused one waits for nobody.
    ['beforeUpdate', hold, 900], ['beforeDelete', hold, 900],
    // Before the hook that recomputes the rule (200), which must find the rows gone.
    ...(recordUnits ? [['afterInsert', follow('added'), 150] as const] : []),
    ['afterUpdate', follow('updated'), 150], ['afterDelete', follow('deleted'), 150],
  ] as const) {
    engine.registerHook(event, handler, {
      object: RULE_TABLE,
      packageId: UNIT_RULE_ORDER_PACKAGE,
      priority,
      requireTransaction: recordUnits ? 'savepoint' : true,
    });
  }
}
