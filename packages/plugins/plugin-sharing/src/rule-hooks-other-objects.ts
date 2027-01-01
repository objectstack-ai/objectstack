// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule takes effect for record writes on every server.
 *
 * The hooks of `rule-hooks.ts` are bound by name on the objects this process knows a rule
 * for. The ones here are bound once, on every other object, and ask the database whether the
 * object has a rule now. Where it has one, the write is settled as on an object bound by
 * name, and the hooks are bound by name for the writes that follow.
 *
 * ## When the question is asked
 *
 *  - No transaction: after the write, once for one caller's write.
 *  - The writes of roll-up totals that such a write causes: together, in one read after the
 *    last of them is stored. ⛔ Not by the answer to the write itself, nor to a total before:
 *    a rule stored between that answer and the next total is seen by neither side.
 *  - In a transaction: after its commit, once for each object written in it. The answer
 *    before the commit would not count: a rule stored between the two is seen by neither
 *    side, because its own first pass does not see the uncommitted record.
 *  - In a transaction whose commit nobody tells the engine of (a handle opened on the driver,
 *    or passed on from another async context): where the write is, before that commit. An
 *    update with a savepoint of its own there is settled in it. Any other write is reported
 *    and settled without being waited for, because the passes read on a connection of their
 *    own and that transaction may hold the only one: at once, which on SQLite is after its
 *    commit, and again when it has most likely ended. What stays open: a rule stored between
 *    the question and that commit, and a process that stops in that time. The next write of
 *    the record or the next start settles it.
 *
 * "No rule" is kept for as long as that, one write or one transaction, and never longer. A
 * question that fails is no answer: it is reported, and the next write asks again.
 *
 * ## What is left to others
 *
 * A delete: `record-share-cascade.ts` takes the rows before the write and removes every
 * grant on them, whether the object has a rule or not. Where its own rule leaves an object
 * out (`objectCanCarryRecordShares`), a grant on a record that is gone opens nothing and
 * goes with the next start's sweep.
 *
 * An object no rule may name ({@link SharingService.sharingRuleObjectRefusal}), the tables
 * of the rules, the grants and the passes among them: no question is asked. The platform's
 * own objects of that kind are left out of the binding too, so an update of many of their
 * rows stays one statement. That list follows the registry: {@link RuleHooksOnOtherObjects.bind}
 * is called again when it may have changed, on the signals `record-unit-binding.ts` names.
 */

import { storedHookRow } from '@objectstack/core';
import { inSeparateTransaction, openCommitGroup, openRollUps, openTransactionKind, type OpenRollUps } from '@objectstack/objectql';
import { isPlatformObjectSchema } from '@objectstack/spec/data';
import { repeatAfterCommit, reportError } from './after-commit-repeat.js';
import {
  readAffectedRows, RULE_RECOMPUTE_ROW_CAP, stashAffectedRows, type RecomputeEngine, type UnboundedReason,
} from './bulk-recompute.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { ruleWriteWaitMs } from './record-unit-lock.js';
import { RULE_PASSES_REMEDY } from './rule-pass-second-reading.js';
import type { SharingRuleService } from './sharing-rule-service.js';
import type { SharingService } from './sharing-service.js';

/** Package id of the hooks on the objects that `bindRuleHooks` has not bound by name. */
export const OTHER_OBJECTS_RULE_HOOK_PACKAGE = 'plugin-sharing:rules-other-objects';

/** After the hooks bound by name (180), which mark what they have taken; before the share cascade (190). */
const PRIORITY = 185;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The writes whose rule grants a hook has already taken charge of, by the context of the dispatch. */
const taken = new WeakSet<object>();

/** The hooks bound by name say so of each write they settle, so that none is settled twice when the binding changes under it. */
export function takeRuleWrite(ctx: unknown): void {
  if (ctx !== null && typeof ctx === 'object') taken.add(ctx);
}

interface OtherObjectsEngine {
  getConfigs?(): Record<string, unknown> | undefined;
  find?(object: string, options?: any): Promise<any[]>;
  registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
  unregisterHooksByPackage(packageId: string): number;
  runOutsideOpenUnits?<T>(body: () => T): T;
}

export interface OtherObjectsDeps {
  readonly engine: OtherObjectsEngine;
  readonly rules: Pick<SharingRuleService, 'hasStoredRuleOn' | 'storedRuleObjectsAmong' | 'evaluateAllForRecord'>;
  readonly sharing: Pick<SharingService, 'sharingRuleObjectRefusal'>;
  /** Withdraw the rule grants on `object` and queue the pass that puts back what its rules give (`rule-hooks.ts`). */
  readonly withdraw: (object: string, write: unknown, reason: UnboundedReason) => Promise<void>;
  /** Bind the hooks by name again, in turn with every other rebind. Handles its own failure. */
  readonly rebind: () => Promise<void>;
  readonly logger?: OptionalSharingLogger;
}

/** The hook context fields read here. */
interface WriteContext {
  readonly dispatch?: { readonly mode?: string; readonly index?: number; readonly scope?: unknown };
  readonly transaction?: unknown;
}

/** The records written: which ones, or why they are not listed. */
type Written = readonly string[] | UnboundedReason;

/** What fails when it cannot be asked for the rules. */
const THE_QUESTION = 'the question whether the object has a sharing rule';

/** What one transaction, or the totals of one caller's write, wrote on one object. */
interface Gathered { readonly ids: Set<string>; many?: UnboundedReason }

/** Add `written` to what was written on `object`. */
function gather(objects: Map<string, Gathered>, object: string, written: Written): Gathered {
  let all = objects.get(object);
  if (!all) objects.set(object, all = { ids: new Set() });
  if (typeof written === 'string') all.many = written;
  if (!all.many && typeof written !== 'string') for (const id of written) all.ids.add(id);
  if (all.ids.size > RULE_RECOMPUTE_ROW_CAP) all.many = 'over-cap';
  // No longer needed, and one transaction may write a million.
  if (all.many) all.ids.clear();
  return all;
}

/** The value of `key` in `map`, made when it is not there. */
function valueOf<K extends object, V>(map: WeakMap<K, V>, key: K, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, value = make());
  return value;
}

const bound = new WeakMap<object, RuleHooksOnOtherObjects>();

/** What {@link RuleHooksOnOtherObjects.bind} has bound on `engine`. A restore, which runs no hook, asks it. */
export function ruleHooksOnOtherObjects(engine: object): RuleHooksOnOtherObjects | undefined {
  return bound.get(engine);
}

export class RuleHooksOnOtherObjects {
  /** The names left out of the binding, joined; `undefined` before the first. */
  private leftOut?: string;
  /** By write: the objects it was answered "no rule" for. */
  private readonly ruleless = new WeakMap<object, Set<string>>();
  /** By transaction, as what is left for its commit is kept by; by caller's write for the totals it moves. */
  private readonly gathered = new WeakMap<object, Map<string, Gathered>>();
  private rebinding = false;
  /** What is asked again once a transaction the engine did not open has most likely ended. */
  private readonly later = new Set<ReturnType<typeof setTimeout>>();

  constructor(private readonly deps: OtherObjectsDeps) {}

  /** Bind on every object but the platform's own that no rule may name. Called again, it binds anew only where that list has changed. */
  bind(): void {
    const { engine, sharing, logger } = this.deps;
    const excludeObjects = Object.entries(engine.getConfigs?.() ?? {})
      .filter(([name, schema]) => isPlatformObjectSchema(schema) && sharing.sharingRuleObjectRefusal(name) !== null)
      .map(([name]) => name).sort();
    if (this.leftOut === excludeObjects.join()) return;
    this.leftOut = excludeObjects.join();
    bound.set(engine, this);
    engine.unregisterHooksByPackage(OTHER_OBJECTS_RULE_HOOK_PACKAGE);
    const options = { packageId: OTHER_OBJECTS_RULE_HOOK_PACKAGE, priority: PRIORITY, excludeObjects };
    // [#46908] What a rule gives is asked of the record as it stands when the write or its
    // transaction ends, so one run on the last total does what one for each line of a loop did.
    const onUpdate = { ...options, settledRollUps: true };

    engine.registerHook('afterInsert', async (ctx: any) => {
      if (!this.takes(ctx)) return;
      const row = (storedHookRow(ctx).result ?? ctx?.input?.data ?? {}) as { id?: unknown };
      const id = String(row.id ?? ctx?.input?.id ?? '');
      if (id) await this.follow(ctx.object, [id], ctx);
    }, options);

    // The write itself can make its rows unfindable by its own condition, so they are taken before it.
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (this.mayHaveRule(ctx?.object)) await stashAffectedRows(engine as RecomputeEngine, ctx.object, ctx, logger as never);
    }, onUpdate);

    engine.registerHook('afterUpdate', async (ctx: any) => {
      // The first record of an update by condition stands for all of them.
      if ((ctx?.dispatch?.mode === 'per-row' && ctx.dispatch.index !== 0) || !this.takes(ctx)) return;
      const affected = readAffectedRows(ctx);
      await this.follow(ctx.object, affected.kind === 'rows' ? affected.ids : affected.reason, ctx);
    }, onUpdate);
  }

  private mayHaveRule(object: unknown): object is string {
    return typeof object === 'string' && object !== '' && this.deps.sharing.sharingRuleObjectRefusal(object) === null;
  }

  /** Is this dispatch still nobody's, on an object that may have a rule? Then it is taken here. */
  private takes(ctx: any): boolean {
    if (taken.has(ctx) || !this.mayHaveRule(ctx?.object)) return false;
    taken.add(ctx);
    return true;
  }

  /** Settle what the rules of `object` give on the records just written, when the head of this file says. Never throws. */
  async follow(object: string, written: Written, write: WriteContext | undefined): Promise<void> {
    if (written.length === 0 || !this.mayHaveRule(object)) return;
    const { engine } = this.deps;
    const kind = openTransactionKind(engine, write?.transaction);
    // The savepoint of an update in a transaction of the driver's is the engine's own, but
    // its end is not that commit: the question goes on it, as on the handle itself.
    const together = kind === 'joined' && !inSeparateTransaction(engine) ? openCommitGroup(engine) : undefined;
    if (!together) {
      // Inside no transaction: what the totals of one caller's write need is left for the last of them.
      const rollUps = kind === 'none' ? openRollUps(engine) : undefined;
      if (rollUps) { this.followRollUps(object, written, rollUps); return; }
      const scope = write?.dispatch?.scope;
      const none = scope !== null && typeof scope === 'object' ? valueOf(this.ruleless, scope, () => new Set<string>()) : undefined;
      // One statement stored every record of the write before its first hook ran.
      if (none?.has(object)) return;
      if (kind === 'separate') await this.settleBeside(object, written, write?.transaction, none);
      else if (await this.settle(object, written, write) === 'no rule') none?.add(object);
      return;
    }
    const objects: Map<string, Gathered> = valueOf(this.gathered, together, () => new Map());
    const all = gather(objects, object, written);
    await repeatAfterCommit(engine, { dispatch: { scope: together } }, `rules-other-objects:${object}`, [], async () => {
      // A write that comes from here on is not among them, and asks for itself.
      objects.delete(object);
      await this.settle(object, all.many ?? [...all.ids], undefined);
    });
  }

  /** Take `written` among the records the totals of one caller's write moved, and settle them all at its end. */
  private followRollUps(object: string, written: Written, rollUps: OpenRollUps): void {
    const objects: Map<string, Gathered> = valueOf(this.gathered, rollUps.key, () => new Map());
    if (objects.size === 0) rollUps.afterwards(() => this.outside(() => this.settleAll(objects)));
    gather(objects, object, written);
  }

  /** Ask for the rules of `objects` in one read, and settle what was written on those that have one. */
  private async settleAll(objects: ReadonlyMap<string, Gathered>): Promise<void> {
    let ruled: ReadonlySet<string> = new Set();
    try {
      ruled = await this.deps.rules.storedRuleObjectsAmong([...objects.keys()]);
    } catch (error) {
      for (const object of objects.keys()) this.report(object, THE_QUESTION, error);
    }
    for (const [object, all] of objects) if (ruled.has(object)) await this.settleRuled(object, all.many ?? [...all.ids], undefined);
  }

  /** Has `object` a stored rule? Asked on `transaction`, where there is one. `undefined`: it could not be asked, which is reported. */
  private async asked(object: string, transaction?: unknown): Promise<boolean | undefined> {
    try {
      return await this.deps.rules.hasStoredRuleOn(object, transaction);
    } catch (error) {
      this.report(object, THE_QUESTION, error);
      return undefined;
    }
  }

  /**
   * The write is in `transaction`, which the engine did not open. The question goes to its
   * connection, which on SQLite is the only one there is. ⛔ Nothing else is waited for.
   */
  private async settleBeside(object: string, written: Written, transaction: unknown, none: Set<string> | undefined): Promise<void> {
    const answer = await this.asked(object, transaction);
    if (answer === false) none?.add(object);
    if (!answer) return;
    this.report(object, 'settling the rule grants on its records in the write', new Error('the write ran in a transaction this engine did not open'));
    this.outside(() => {
      void this.settle(object, written, undefined);
      const timer = setTimeout(() => {
        this.later.delete(timer);
        void this.settle(object, written, undefined);
      }, ruleWriteWaitMs());
      timer.unref?.();
      this.later.add(timer);
    });
  }

  /** The server stops: what was left for later is left to the next start. */
  stop(): void {
    for (const timer of this.later) clearTimeout(timer);
    this.later.clear();
  }

  /** Ask for the object's rules, and settle `written` where there is one. */
  private async settle(object: string, written: Written, write: WriteContext | undefined): Promise<'no rule' | 'settled' | 'unknown'> {
    const answer = await this.asked(object);
    if (!answer) return answer === false ? 'no rule' : 'unknown';
    await this.settleRuled(object, written, write);
    return 'settled';
  }

  /** Settle `written` on an object that has a rule. What fails is reported. */
  private async settleRuled(object: string, written: Written, write: WriteContext | undefined): Promise<void> {
    const { rules, withdraw } = this.deps;
    let failed: { readonly error: unknown } | undefined;
    if (typeof written === 'string') {
      await withdraw(object, write, written).catch((error: unknown) => { failed = { error }; });
    } else {
      for (const id of written) {
        await rules.evaluateAllForRecord(object, id, SYSTEM_CTX as any, write ? { write } : {})
          .catch((error: unknown) => { failed ??= { error }; });
      }
    }
    if (failed) this.report(object, 'settling the rule grants on its records', failed.error);
    this.bindByName();
  }

  /** ⛔ Not waited for: a pass of a rule may be in turn before it. Until it has run, the writes come here. */
  private bindByName(): void {
    if (this.rebinding) return;
    this.rebinding = true;
    void this.outside(() => this.deps.rebind().finally(() => { this.rebinding = false; }));
  }

  /** Run `body` in none of the units of work open now. */
  private outside<T>(body: () => T): T {
    const { engine } = this.deps;
    return typeof engine.runOutsideOpenUnits === 'function' ? engine.runOutsideOpenUnits(body) : body();
  }

  private report(object: string, what: string, error: unknown): void {
    reportError(
      this.deps.logger,
      `[sharing-rule] '${object}' was written, and ${what} failed, so rule grants on its records may not match the `
        + `rules until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
      { object, error: (error as Error)?.message },
    );
  }
}
