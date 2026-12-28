// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] A save is stored and what the rules give on its records could not be
 * settled, so those rules are owed a whole pass. This is how a save says so without
 * waiting: the row that says it (`sys_sharing_rule_pass`) can be held by a write of the
 * rule to that write's end.
 *
 * It is asked for without waiting, once, before the save returns. Where the row is held,
 * is not there yet, or the rules cannot be read, the process goes on asking after the
 * save has returned, until it has marked them. The pass is then taken by the upkeep's
 * next look (`unit-row-upgrade.ts`), or by the next start. ⛔ A process that stops before
 * it has marked them leaves it to that start, which owes every served rule of this kind
 * a pass.
 *
 * In a transaction nothing is marked before the commit: the pass finds a record by its
 * committed values, and the caller's transaction must not hold the row.
 */

import type { DriverQuery, SharingRuleRow } from '@objectstack/spec/contracts';
import { ruleWriteWaitMs } from './record-unit-lock.js';
import { SHARING_RULE_PASS_OBJECT } from './rule-pass-progress.js';
import { inTransaction, SYSTEM_CTX, unitRuleDriver } from './unit-rule-pass.js';
import type { UnitRuleHost } from './unit-rule-rows.js';

const FIRST_PAUSE_MS = 250;
const LONGEST_PAUSE_MS = 30_000;

export interface OwingHost extends Pick<UnitRuleHost, 'engine' | 'logger' | 'passes' | 'shouldStop'> {
  /** The rules on `object` that take their unit from the record, as they are now. Rejects when they cannot be read. */
  recordRulesOn(object: string): Promise<readonly SharingRuleRow[]>;
}

/** `null`: the rules could not be read, so every one on the object. */
type Wanted = ReadonlySet<string> | null;

interface DetachingEngine { runOutsideOpenUnits?<T>(body: () => T): T }

export class RecordUnitOwing {
  /** By object: the rules this process is still asking for. */
  private readonly open = new Map<string, { wanted: Wanted; done: Promise<void> }>();

  constructor(private readonly host: OwingHost) {}

  /** Everything asked for so far is marked. For tests. */
  async whenMarked(): Promise<void> {
    while (this.open.size > 0) await Promise.all([...this.open.values()].map(({ done }) => done));
  }

  /**
   * The rules `wanted` on `object` are owed a whole pass. With no transaction open: a caller
   * inside one asks after its commit. Never throws, and waits for no other transaction.
   */
  async owe(object: string, wanted: Wanted): Promise<void> {
    if (wanted?.size === 0) return;
    let left = wanted;
    try {
      left = await this.mark(object, wanted, false);
    } catch { /* Asked again below. */ }
    if (left?.size !== 0) this.goOn(object, left);
  }

  /** {@link owe} once more, when a transaction whose end nobody reports has most likely ended. */
  oweAgainLater(object: string, wanted: Wanted): void {
    this.outside(() => {
      const timer = setTimeout(() => { if (!this.host.shouldStop()) void this.owe(object, wanted); }, ruleWriteWaitMs());
      timer.unref?.();
    });
  }

  /** Ask until every rule still served is marked. */
  private goOn(object: string, wanted: Wanted): void {
    const waiting = this.open.get(object);
    if (waiting) {
      waiting.wanted = wanted === null || waiting.wanted === null ? null : new Set([...waiting.wanted, ...wanted]);
      return;
    }
    const entry: { wanted: Wanted; done: Promise<void> } = { wanted, done: Promise.resolve() };
    this.open.set(object, entry);
    entry.done = this.outside(() => this.untilMarked(object, entry)).finally(() => { this.open.delete(object); });
  }

  private async untilMarked(object: string, entry: { wanted: Wanted }): Promise<void> {
    let said = false;
    for (let pause = FIRST_PAUSE_MS; !this.host.shouldStop(); pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
      await new Promise<void>((resolve) => { setTimeout(resolve, pause).unref?.(); });
      const { wanted } = entry;
      try {
        const left = await this.mark(object, wanted, true);
        // Asked for meanwhile by another save, and not in this answer.
        if (entry.wanted !== wanted) continue;
        if (left?.size === 0) return;
        entry.wanted = left;
      } catch (error) {
        if (!said) {
          this.host.logger?.warn?.(
            '[sharing-rule] could not record that sharing rules are owed a recompute after a save whose rows were not settled; asked again '
              + 'until it is, and the next start recomputes them in any case',
            { object, error: (error as Error)?.message },
          );
        }
        said = true;
      }
    }
  }

  /** Mark those of `wanted` whose row is free, and answer the rest; with `add`, a rule that has no row gets one. */
  private async mark(object: string, wanted: Wanted, add: boolean): Promise<Wanted> {
    const { engine } = this.host;
    let ids = wanted && [...wanted];
    if (add || ids === null) {
      const served = new Set((await this.host.recordRulesOn(object)).filter((rule) => rule.active).map((rule) => rule.id));
      ids = ids === null ? [...served] : ids.filter((id) => served.has(id));
    }
    if (ids.length === 0) return new Set();
    const query = (where: Record<string, unknown>) => ({ object: SHARING_RULE_PASS_OBJECT, where, fields: ['id', 'rule'] }) as DriverQuery;
    const free = await engine.transaction(async (context) => {
      const rows = await unitRuleDriver(engine, SHARING_RULE_PASS_OBJECT).find(
        SHARING_RULE_PASS_OBJECT, query({ rule: { $in: ids } }), { ...inTransaction(context), lockRows: true, skipLockedRows: true },
      ) as Array<Record<string, unknown>>;
      const had = rows.map((row) => String(row.rule));
      if (had.length > 0) await this.host.passes().mark(had);
      return new Set(had);
    }, SYSTEM_CTX, { require: true });
    const left = new Set(ids.filter((id) => !free.has(id)));
    if (!add || left.size === 0) return left;
    const there = new Set((await engine.find(SHARING_RULE_PASS_OBJECT, {
      where: { rule: { $in: [...left] } }, fields: ['rule'], context: SYSTEM_CTX,
    }) as Array<Record<string, unknown>>).map((row) => String(row.rule)));
    for (const id of [...left]) {
      if (there.has(id)) continue;
      await this.host.passes().require(id, true);
      left.delete(id);
    }
    return left;
  }

  private outside<T>(body: () => T): T {
    const engine = this.host.engine as DetachingEngine;
    return typeof engine.runOutsideOpenUnits === 'function' ? engine.runOutsideOpenUnits(body) : body();
  }
}
