// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] What the save of a record does to the rows of the rules that take their
 * unit from it (`record-unit-rule.ts`). There are two ways, and the save decides which:
 *
 *  - **It carries a field that counts** ({@link RecordUnitWrite.settleUpdate}): the unit or
 *    the organization the record names may have moved. The rows follow in the save's own
 *    transaction, and what cannot be done fails the save. So a record that has moved is
 *    never left shared with the unit it has left.
 *  - **Every other save** ({@link RecordUnitWrite.follow}): an insert, a restore, an update
 *    that leaves those fields alone. The rows follow before it returns, in its transaction or
 *    after its commit, and no failure to settle them is thrown. What could not be settled is
 *    reported and the rules are owed a whole pass. The statements on the rows run in a savepoint.
 *    The read of the rules and the request for the lock do not: where the database itself
 *    refuses one of those, an open transaction ends with it, as on any refused statement.
 *
 * ## The order against a write of a rule
 *
 * Both take the object's lock, shared, before the rules are read (`record-unit-lock.ts`).
 * The first waits for it. The second asks without waiting and asks again, so that no
 * statement of its fails in a caller's transaction, for as long as one call or one batch
 * may together ({@link FOLLOW_WAIT_MS}). Without the lock it writes no row. It removes the
 * rows that the rules, as read without it, no longer give: the record is held, so a page of
 * a pass writes only afterwards, and a rule write in flight owes the pass that puts back
 * what the changed rule gives.
 *
 * ## No rule, no lock
 *
 * The second way reads the rules first and is done where there is none. Outside a
 * transaction that is after the commit: a rule stored later starts its pass after this
 * commit and finds the record. Inside one they are read once more after the commit, once
 * for all the records written in it. So where the first save in it found none, the others
 * leave the question to that one read.
 */

import { currentBatch } from '@objectstack/core';
import { inSeparateTransaction, openCommitGroup, openTransactionKind, runInSavepoint } from '@objectstack/objectql';
import type { DriverQuery, SharingRuleRow } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { repeatAfterCommit, reportError } from './after-commit-repeat.js';
import { FOLLOW_WAIT_MS, takeObjectLock, UPDATE_WAIT_MS } from './record-unit-lock.js';
import type { RecordUnitOwing, OwingHost } from './record-unit-owing.js';
import { RECORDS_AT_ONCE, settleRecordUnitRows, type RecordUnitHost } from './record-unit-rows.js';
import { RULE_PASSES_REMEDY } from './rule-pass-second-reading.js';
import { idOf, inTransaction, isLockConflict, SYSTEM_CTX, unitRuleDriver, type Row } from './unit-rule-pass.js';
import type { RecordUnitWaits } from './unit-rule-rows.js';

const FIRST_PAUSE_MS = 10;
const LONGEST_PAUSE_MS = 200;

export interface RecordUnitWriteHost extends RecordUnitHost, OwingHost {
  readonly recordUnits?: RecordUnitWaits;
  /**
   * The rules on `object` that take their unit from the record, off ones included, as they are
   * now. Rejects when they cannot be read. `all`: also a declared one that no organization is
   * known for, as one that is off, so that what it gave on a record that moves goes.
   */
  recordRulesOn(object: string, all?: boolean): Promise<readonly SharingRuleRow[]>;
  /** Remove every row `rules` have on `object`. */
  withdrawFrom(object: string, rules: readonly SharingRuleRow[]): Promise<void>;
  /** Run the whole pass of each of `rules` in the background. */
  queuePasses(object: string, rules: readonly SharingRuleRow[]): void;
}

/** What a write is told apart by: the hook context's own scratch object. */
interface HookContextShape {
  readonly dispatch?: { readonly scope?: unknown };
  readonly transaction?: unknown;
}

/** What the records of one write share. */
interface OneWrite {
  /** The rules were read and there were none. */
  none?: boolean;
  /** The rules already owed a pass for this write, `null` for all of them. */
  owed?: Set<string | null>;
  reported?: boolean;
}

/** How much of the time one call, or one batch, may ask for a lock is left. */
interface Patience { left: number }

/** An attempt on committed records: which of them others held, and whether the object's lock was had. */
interface Attempt {
  readonly held: readonly string[];
  readonly lock: boolean;
  readonly unsettled: ReadonlySet<string>;
}

export class RecordUnitWrite {
  private readonly writes = new WeakMap<object, OneWrite>();
  /** By transaction, as what is left for its commit is kept by: the objects that a save in it found no rule on. */
  private readonly ruleless = new WeakMap<object, Set<string>>();
  private readonly patience = new WeakMap<object, Patience>();

  constructor(private readonly host: RecordUnitWriteHost, private readonly owing: RecordUnitOwing) {}

  /**
   * An update that may have moved `records` to another unit or organization, in its own
   * transaction or savepoint: make their rows what they are owed now. `matched`: they are
   * what the update found, and it may have written fewer.
   * ⛔ Every failure is thrown, and fails the update.
   */
  async settleUpdate(object: string, records: readonly string[], matched = false): Promise<void> {
    const { engine, recordUnits } = this.host;
    await engine.transaction(async (context) => {
      await takeObjectLock(engine, object, context, {
        mode: 'shared', waitMs: recordUnits?.updateMs ?? UPDATE_WAIT_MS, write: `The update of '${object}'`,
      });
      const rules = await this.host.recordRulesOn(object, true);
      if (rules.length === 0) return;
      // One it did not write may be another update's by now, which settles it.
      const mine = matched ? await this.holdFree(context, object, records) : records;
      await settleRecordUnitRows(this.host, context, object, mine, rules);
    }, SYSTEM_CTX, { require: true });
  }

  /**
   * Settle `records` after a write that asks for no transaction. `write` is its hook
   * context, or anything that stands for one call. `added`: they are new, so no rule has a
   * row on them yet. Never throws; what a refused statement does to an open transaction is
   * said at the head of this file.
   */
  async follow(object: string, records: readonly string[], write: unknown, added = false): Promise<void> {
    if (records.length === 0) return;
    const { engine } = this.host;
    const one = this.oneWrite(write);
    const patience = this.patienceOf(write);
    const kind = openTransactionKind(engine, (write as HookContextShape | undefined)?.transaction);
    if (kind === 'none') {
      await this.followCommitted(object, records, one, patience, added);
      return;
    }
    if (kind === 'separate') {
      await this.leaveToAPass(object, records, write, one);
      return;
    }
    // ⛔ Not the handle: in a server every hook body has a savepoint, and so a handle, of its own.
    const together = openCommitGroup(engine) ?? {};
    try {
      const none = stateOf(this.ruleless, together, () => new Set<string>());
      if (!none.has(object)) {
        const rules = await this.host.recordRulesOn(object);
        if (rules.length > 0) {
          await this.followInside(object, records, rules, write, one, patience, added);
          return;
        }
        none.add(object);
      }
    } catch (error) {
      await this.notSettled(object, records, null, write, one, error);
      return;
    }
    await repeatAfterCommit(engine, { dispatch: { scope: together } }, `record-unit-write:${object}:${added ? 'added' : 'updated'}`, records, (ids) => (
      this.followCommitted(object, [...ids], {}, patience, added)
    ));
  }

  /**
   * An update touched more records of `object` than are judged one by one, or nobody knows
   * which: every row of its rules goes, and their whole passes put back what they still give.
   * Never throws.
   */
  async withdraw(object: string, write: unknown): Promise<void> {
    const one = this.oneWrite(write);
    let rules: readonly SharingRuleRow[] | null = null;
    try {
      rules = await this.host.recordRulesOn(object);
      if (rules.length > 0) {
        await this.host.withdrawFrom(object, rules);
        await this.afterCommit(write, `record-unit-withdraw:${object}`, [], async () => {
          await this.oweOnce(object, rules!, one);
          this.host.queuePasses(object, rules!);
        });
        return;
      }
      // Inside a transaction, a rule stored meanwhile may have had its first pass before the commit.
      await repeatAfterCommit(this.host.engine, write, `record-unit-withdraw:${object}`, [], async () => {
        const now = await this.host.recordRulesOn(object).catch(() => null);
        if (now?.length === 0) return;
        await this.oweOnce(object, now, one);
        if (now) this.host.queuePasses(object, now);
      });
    } catch (error) {
      await this.notSettled(object, [], rules, write, one, error);
    }
  }

  /** In the engine's own transaction, which holds the records. */
  private async followInside(
    object: string, records: readonly string[], read: readonly SharingRuleRow[], write: unknown, one: OneWrite, patience: Patience, added: boolean,
  ): Promise<void> {
    const { engine } = this.host;
    let rules = read;
    try {
      const had = await this.askInside(object, patience);
      if (had) rules = await this.host.recordRulesOn(object);
      if (!had && added) {
        await this.notSettled(object, records, rules, write, one, NOT_HAD);
        return;
      }
      // A statement the database refuses must not end the caller's transaction.
      const unsettled = await runInSavepoint(engine, () => engine.transaction(
        (context) => settleRecordUnitRows(this.host, context, object, records, rules, { withdraw: !had, skipHeld: true }),
        SYSTEM_CTX, { require: true },
      ));
      if (!had) await this.notSettled(object, records, rules, write, one, NOT_HAD);
      else if (unsettled.size > 0) await this.notSettled(object, records, rules.filter(({ id }) => unsettled.has(id)), write, one, ROWS_HELD);
    } catch (error) {
      await this.notSettled(object, records, rules, write, one, error);
    }
  }

  /** Ask for the object's lock in the open transaction, again and again, while there is patience. */
  private async askInside(object: string, patience: Patience): Promise<boolean> {
    const { engine } = this.host;
    for (let pause = FIRST_PAUSE_MS; patience.left > 0; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
      const began = Date.now();
      const had = await engine.transaction((context) => takeObjectLock(engine, object, context, {
        mode: 'shared', waitMs: 0, write: `A save of '${object}'`,
      }), SYSTEM_CTX, { require: true });
      if (had) return true;
      await waited(patience, began, pause);
    }
    return false;
  }

  /** The records are committed: settle them in short transactions that hold them, a group at a time. */
  private async followCommitted(object: string, records: readonly string[], one: OneWrite, patience: Patience, added: boolean): Promise<void> {
    if (one.none) return;
    let rules: readonly SharingRuleRow[] | null = null;
    try {
      rules = await this.host.recordRulesOn(object);
      if (rules.length === 0) {
        // One statement stored every record of the write before its first hook ran.
        one.none = true;
        return;
      }
      const unsettled = new Set<string>();
      let cause: unknown = ROWS_HELD;
      for (let i = 0; i < records.length; i += RECORDS_AT_ONCE) {
        let left = records.slice(i, i + RECORDS_AT_ONCE);
        for (let pause = FIRST_PAUSE_MS; left.length > 0 && patience.left > 0; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
          const began = Date.now();
          const answer = await this.attempt(object, left);
          for (const rule of answer.unsettled) unsettled.add(rule);
          if (answer.lock) left = [...answer.held];
          if (left.length > 0) await waited(patience, began, pause);
        }
        if (left.length === 0) continue;
        cause = NOT_HAD;
        for (const { id, active } of rules) if (active) unsettled.add(id);
        if (!added) await this.attempt(object, left, true);
      }
      if (unsettled.size > 0) await this.notSettled(object, records, rules.filter(({ id }) => unsettled.has(id)), undefined, one, cause);
    } catch (error) {
      await this.notSettled(object, records, rules, undefined, one, error);
    }
  }

  /** One short transaction: those of `records` that nobody holds, by the rules there are. `withdraw`: without the object's lock. */
  private async attempt(object: string, records: readonly string[], withdraw = false): Promise<Attempt> {
    const { engine } = this.host;
    try {
      return await engine.transaction(async (context): Promise<Attempt> => {
        const mine = await this.holdFree(context, object, records);
        const held = mine.length === records.length ? [] : await this.stillThere(context, object, records.filter((id) => !mine.includes(id)));
        if (mine.length === 0) return { held, lock: true, unsettled: new Set() };
        const had = !withdraw && await takeObjectLock(engine, object, context, { mode: 'shared', waitMs: 0, write: `A save of '${object}'` });
        if (!had && !withdraw) return { held: records, lock: false, unsettled: new Set() };
        const rules = await this.host.recordRulesOn(object);
        return { held, lock: true, unsettled: await settleRecordUnitRows(this.host, context, object, mine, rules, { withdraw, skipHeld: true }) };
      }, SYSTEM_CTX, { require: true });
    } catch (error) {
      if (!isLockConflict(error)) throw error;
      return { held: records, lock: false, unsettled: new Set() };
    }
  }

  /** Lock those of `records` that no other transaction holds. */
  private async holdFree(context: ExecutionContext, object: string, records: readonly string[]): Promise<string[]> {
    return this.readIds(context, object, records, { lockRows: true, skipLockedRows: true });
  }

  /** Those of `records` that exist: one left out by {@link holdFree} is held, or it is gone, and so is what shares it. */
  private async stillThere(context: ExecutionContext, object: string, records: readonly string[]): Promise<string[]> {
    return this.readIds(context, object, records, {});
  }

  private async readIds(context: ExecutionContext, object: string, records: readonly string[], locks: Record<string, true>): Promise<string[]> {
    const driver = unitRuleDriver(this.host.engine, object);
    const ids: string[] = [];
    for (let i = 0; i < records.length; i += RECORDS_AT_ONCE) {
      const query = { object, where: { id: { $in: records.slice(i, i + RECORDS_AT_ONCE) } }, fields: ['id'] } as DriverQuery;
      ids.push(...(await driver.find(object, query, { ...inTransaction(context), ...locks }) as Row[]).map(idOf));
    }
    return ids;
  }

  /** The write ran in a transaction the engine is not told the end of: nothing is written there, and the rules are owed a pass. */
  private async leaveToAPass(object: string, records: readonly string[], write: unknown, one: OneWrite): Promise<void> {
    const { engine } = this.host;
    let rules: readonly SharingRuleRow[] | null = null;
    try {
      rules = await this.host.recordRulesOn(object);
    } catch { /* Then every rule on the object. */ }
    if (rules?.length === 0) return;
    this.report(object, records, rules, one, new Error('the write ran in a transaction beside the one that is open here'));
    const wanted = rules && activeIds(rules);
    const settles = engine as { runWhenOpenUnitSettles?(settled: (outcome: string) => void, transaction?: unknown): void };
    if (typeof settles.runWhenOpenUnitSettles !== 'function') { await this.owing.owe(object, wanted); return; }
    settles.runWhenOpenUnitSettles((outcome) => {
      if (outcome === 'rolled-back') return;
      void this.owing.owe(object, wanted);
      // A pass that ends before that transaction would clear the mark.
      if (outcome === 'unknown') this.owing.oweAgainLater(object, wanted);
    }, (write as HookContextShape | undefined)?.transaction);
  }

  /** The write is stored and its rows may not be what the rules give: say so, and owe `rules` a pass, or every rule on the object. */
  private async notSettled(
    object: string, records: readonly string[], rules: readonly SharingRuleRow[] | null, write: unknown, one: OneWrite, cause: unknown,
  ): Promise<void> {
    this.report(object, records, rules, one, cause);
    // Nobody tells when that transaction ends, and a pass that ends before it would clear the mark.
    if (inSeparateTransaction(this.host.engine)) this.owing.oweAgainLater(object, rules && activeIds(rules));
    await this.afterCommit(write, `record-unit-owe:${object}`, rules ? activeIds(rules) : [EVERY], (ids) => (
      this.oweOnce(object, ids.has(EVERY) ? null : [...ids].map((id) => ({ id, active: true })), one)
    ));
  }

  private report(object: string, records: readonly string[], rules: readonly SharingRuleRow[] | null, one: OneWrite, cause: unknown): void {
    // Once for the write: each of its records would say the same.
    if (one.reported) return;
    one.reported = true;
    reportError(
      this.host.logger,
      `[sharing-rule] a save of '${object}' is stored, and what the sharing rules that take the business unit from the record give on it could not `
        + `be settled, so it may not match the rules until a pass confirms it. Remedy: ${RULE_PASSES_REMEDY}.`,
      {
        object, records: records.slice(0, 20), rules: rules && [...new Set(rules.map((rule) => String(rule.name ?? rule.id)))],
        error: (cause as Error)?.message ?? String(cause),
      },
    );
  }

  /** Every record of the write is stored by now, so its rules are marked once. */
  private async oweOnce(object: string, rules: ReadonlyArray<Pick<SharingRuleRow, 'id' | 'active'>> | null, one: OneWrite): Promise<void> {
    const owed = one.owed ??= new Set();
    if (owed.has(null)) return;
    const wanted = rules && new Set([...activeIds(rules)].filter((id) => !owed.has(id)));
    for (const id of wanted ?? [null]) owed.add(id);
    await this.owing.owe(object, wanted);
  }

  /** `body` once the open transaction has committed, or now where none is open. */
  private async afterCommit(write: unknown, key: string, subjects: Iterable<string>, body: (subjects: ReadonlySet<string>) => Promise<void>): Promise<void> {
    const { engine } = this.host;
    if (openTransactionKind(engine) === 'none') await body(new Set(subjects));
    else await repeatAfterCommit(engine, write, key, subjects, body);
  }

  private oneWrite(write: unknown): OneWrite {
    return stateOf(this.writes, scopeOf(write), () => ({}));
  }

  /** ⛔ One for the whole batch: a batch of 501 would otherwise ask 501 times as long. */
  private patienceOf(write: unknown): Patience {
    return stateOf(this.patience, currentBatch() ?? scopeOf(write), () => ({ left: this.host.recordUnits?.followMs ?? FOLLOW_WAIT_MS }));
  }
}

/** Stands for every rule on the object, where they could not be read. */
const EVERY = '';
const NOT_HAD = new Error('a change of a sharing rule on the object, or another save of the record, was open the whole time');
const ROWS_HELD = new Error('another transaction held the rows');

const activeIds = (rules: ReadonlyArray<Pick<SharingRuleRow, 'id' | 'active'>>): Set<string> =>
  new Set(rules.filter((rule) => rule.active).map((rule) => rule.id));

/** The object one caller's write is known by. Without one the write is known by nothing, and shares nothing. */
function scopeOf(write: unknown): object {
  const scope = (write as HookContextShape | undefined)?.dispatch?.scope;
  return scope !== null && typeof scope === 'object' ? scope : {};
}

function stateOf<T>(states: WeakMap<object, T>, key: object, first: () => T): T {
  const known = states.get(key);
  if (known) return known;
  const state = first();
  states.set(key, state);
  return state;
}

/** Pause before asking again, and take what the attempt and the pause cost off `patience`. */
async function waited(patience: Patience, began: number, pause: number): Promise<void> {
  const rest = patience.left - (Date.now() - began);
  if (rest > 0) await new Promise((resolve) => { setTimeout(resolve, Math.min(pause, rest)); });
  patience.left -= Date.now() - began;
}
