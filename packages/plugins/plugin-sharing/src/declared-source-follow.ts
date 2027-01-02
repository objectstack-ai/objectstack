// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What declared sharing rules and queues give follows what is declared, while
 * the server runs.
 *
 * ## When it runs
 *
 * On `metadata:reloaded`, which the doors of a package, a publish and a reload announce,
 * and wait for, after their change and before their answer. And after one item was saved,
 * reverted or deleted on its own, here or on another server, which waits for nobody
 * (`protocol.onMetadataMutation`): a saved object decides whether a field may stand alone
 * in a rule's condition. What was declared at the
 * last look is compared with what is declared now, so it does not matter which
 * door it was. The first look is taken before the start's own passes, and nothing
 * is compared before those have ended: until then packages may still be loading,
 * and the start judges every rule itself.
 *
 * ## What a difference does
 *
 * Before the answer, where the door waits for one, for each rule:
 *
 * - **No longer declared**, or by two packages at once and so served to nobody:
 *   its recorded version goes (`declared-rule-backfill.ts`), and every grant made
 *   in its name, a set at a time.
 * - **New, or another version**: its recorded version goes, and the grants it does
 *   not give now. One that names another object or other recipients gives none of
 *   them: they all go, a set at a time. What it gives beyond them follows in the background, and its
 *   version is recorded when that pass is complete, so a process that stops before
 *   leaves the next start the work.
 *
 * Then, for each queue whose declaration came, went or changed, the rules that
 * share with it, stored ones included, are judged again as after a write of the
 * queue's members (`queue-hooks.ts`): withdrawn now, granted in the background. A
 * declared one loses its recorded version and gets none back in this process: the
 * queued grant half records none, so the next start runs the rule's pass.
 *
 * A pass that began before the difference writes no grant after it
 * (`declared-rule-gate.ts`), so what the answer withdrew stays withdrawn. In the
 * background each rule is judged by what is declared at that moment, so such a pass
 * has the last word on nothing.
 *
 * ## What it does not touch
 *
 * A stored rule's grants carry the id of its row, never a name, and a name that is
 * still served as it was is no difference.
 *
 * ## A failure
 *
 * A withdrawal that the database refuses because of another transaction is sent again, three
 * times in all, before the answer (`lock-conflict-retry.ts`). What follows is for one that still fails.
 *
 * The change of what is declared stands, so a failure here never fails it. It is
 * reported at `error`, naming the rule or the queues, and the difference stays one
 * until a withdrawal succeeds, also when what is declared is by then as it was
 * before: the next look tries again, and so does the next start.
 */

import { reportError } from './after-commit-repeat.js';
import {
  canonicalHash,
  recordDeclaredRuleVersion,
  versionButForMembers,
  versionToRecord,
  withdrawDeclaredRuleVersions,
  type DeclaredRuleBackfillEngine,
} from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import { againOnLockConflict } from './lock-conflict-retry.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { declaredPackageIdOf } from './package-scoped-declarations.js';
import { recomputeQueueRecipientRules } from './queue-hooks.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { RULE_PASS_REMEDY, RULE_PASSES_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import type { SharingRuleService } from './sharing-rule-service.js';

export interface DeclaredSourceFollowDeps {
  engine: DeclaredRuleBackfillEngine & { registry?: { listItems?(type: string): readonly unknown[] | undefined } };
  rules: SharingRuleService;
  /** Settles when the declared-rule backfill of this start has ended; never rejects. */
  backfillEnded: () => Promise<unknown>;
  logger?: OptionalSharingLogger;
  /** Asked between rules and pages: a stopped pass leaves its versions unrecorded. */
  shouldStop?: () => boolean;
}

interface Declared {
  readonly rule: DeclaredSharingRule;
  readonly version: string;
}

interface Look {
  readonly rules: Map<string, Declared>;
  /** Each declared queue's name, with a hash of who declares it and its members. */
  readonly queues: Map<string, string>;
}

/** Does `after` share the records of the same object with the same recipients? Only what it matches or allows then differs. */
const sharesWithTheSame = (before: DeclaredSharingRule, after: DeclaredSharingRule): boolean =>
  before.object === after.object && before.recipientType === after.recipientType
  && before.recipientId === after.recipientId && before.expandAs === after.expandAs;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class DeclaredSourceFollow {
  private seen: Look | null = null;
  private started = false;
  private running: Promise<void> = Promise.resolve();
  /** The rules, and the queues, whose withdrawal failed: a difference whatever is declared since. */
  private readonly failedRules = new Set<string>();
  private readonly failedQueues = new Set<string>();
  /** The declared rules a moved queue touched: no version is recorded for them before the next start. */
  private readonly unrecorded = new Set<string>();
  private readonly due = new Map<string, Declared>();
  private queued = false;
  private settling: Promise<void> = Promise.resolve();

  constructor(private readonly deps: DeclaredSourceFollowDeps) {}

  /** The first look, before the start judges the rules. */
  async begin(): Promise<void> {
    this.seen = await this.look();
  }

  /** The start's own passes have ended: from here on a difference is this module's. */
  async start(): Promise<void> {
    this.started = true;
    await this.follow();
  }

  /** Wait for what is running. */
  async stop(): Promise<void> {
    await this.running;
    await this.settling;
  }

  /** Compare, and withdraw what is no longer given. One at a time. Never rejects. */
  follow(): Promise<void> {
    if (!this.started) return Promise.resolve();
    this.running = this.running.then(() => this.compare()).catch((err: unknown) => {
      reportError(
        this.deps.logger,
        '[sharing-rule] what is declared changed, and the declared sharing rules could not be read, so grants of a rule that is ' +
          `no longer declared may stand until the next change or the next start. Remedy: ${RULE_PASSES_REMEDY}.`,
        { error: messageOf(err) },
      );
    });
    return this.running;
  }

  /** `null`: nothing here reads declarations, which is no answer about any of them. */
  private async look(): Promise<Look | null> {
    const { rules, engine } = this.deps;
    const declared = await rules.listDeclaredRules();
    if (declared === null) return null;
    const holders = new Map<string, unknown[]>();
    for (const item of engine.registry?.listItems?.('queue') ?? []) {
      const { name, members } = item as { name?: unknown; members?: unknown };
      if (typeof name !== 'string' || !name) continue;
      holders.set(name, [...(holders.get(name) ?? []), { package: declaredPackageIdOf(item), members }]);
    }
    return {
      rules: new Map(declared.map((rule) => [rule.name, { rule, version: versionButForMembers(rules, rule) }])),
      queues: new Map([...holders].map(([name, held]) => [name, canonicalHash(held)])),
    };
  }

  private async compare(): Promise<void> {
    const now = await this.look();
    if (!now || this.deps.shouldStop?.()) return;
    const seen = this.seen ??= { rules: new Map(), queues: new Map() };
    const known: Map<string, Declared> = seen.rules;

    for (const name of new Set([...known.keys(), ...now.rules.keys()])) {
      const before = known.get(name);
      const after = now.rules.get(name);
      if (before?.version === after?.version && !this.failedRules.has(name)) continue;
      try {
        await this.withdraw(before, after);
        if (after) known.set(name, after);
        else known.delete(name);
        this.failedRules.delete(name);
      } catch (err) {
        this.failedRules.add(name);
        this.reportFailure(name, after !== undefined, err);
      }
      this.due.set(name, (after ?? before)!);
    }
    const moved = new Set([...seen.queues.keys(), ...now.queues.keys(), ...this.failedQueues]
      .filter((name) => seen.queues.get(name) !== now.queues.get(name) || this.failedQueues.has(name)));
    for (const [name, { rule }] of now.rules) {
      if (rule.recipientType === 'queue' && moved.has(rule.recipientId)) this.unrecorded.add(name);
    }
    if (this.due.size > 0 || (moved.size > 0 && this.unrecorded.size > 0)) this.settleLater();
    if (moved.size === 0) return;
    for (const name of moved) this.failedQueues.add(name);
    try {
      // ⛔ A version that could not be removed does not keep the grants: they go, and then the failure is told.
      const failure = await withdrawDeclaredRuleVersions(this.deps.engine, this.unrecorded).then(() => null, (error: unknown) => ({ error }));
      await recomputeQueueRecipientRules(
        this.deps.rules, moved, this.deps.logger, { object: 'queue', event: 'metadata:reloaded' }, { committed: true },
      );
      if (failure) throw failure.error;
      this.failedQueues.clear();
      seen.queues.clear();
      for (const [name, hash] of now.queues) seen.queues.set(name, hash);
    } catch (err) {
      reportError(
        this.deps.logger,
        '[sharing-rule] a declared queue came, went or changed, and the sharing rules naming it could not be recomputed, so their ' +
          `grants may not match them until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
        { queues: [...moved], error: messageOf(err) },
      );
    }
  }

  /** The recorded version of a rule, and the grants made for `before` that `after` does not give. */
  private async withdraw(before: Declared | undefined, after: Declared | undefined): Promise<void> {
    const { engine, rules, shouldStop } = this.deps;
    const { name } = (after ?? before)!.rule;
    // ⛔ What fails here does not keep the grants: they go, and then the failure is told.
    const failures: unknown[] = [];
    const tried = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => { failures.push(error); });
    await tried(withdrawDeclaredRuleVersions(engine, new Set([name])));
    // A pass that began before the change may still be writing: it ends first, so nothing follows the withdrawal.
    await tried(rules.turnDeclaredRule(name, after?.rule));
    if (before && !(after && sharesWithTheSame(before.rule, after.rule))) {
      await againOnLockConflict(engine, () => rules.withdrawDeclaredRule(before.rule, (now) => versionButForMembers(rules, now) === before.version));
    } else if ((await rules.declaredRulesHoldingGrants([name]))?.has(name) !== false) {
      // Without a grant there is nothing to withdraw, and the half that withdraws may be the whole pass (`declared-rule-backfill.ts`).
      await againOnLockConflict(engine, () => rules.reconcileDeclaredRule(name, { half: 'revoke', shouldStop }));
    }
    if (failures.length > 0) throw failures[0];
  }

  private settleLater(): void {
    if (this.queued) return;
    this.queued = true;
    const start = () => ruleRegrantQueue.enqueue(() => {
      this.queued = false;
      const due = [...this.due.values()];
      this.due.clear();
      this.settling = this.settle(due);
      return this.settling;
    });
    void this.deps.backfillEnded().then(start, start);
  }

  /** The whole pass of each rule of `due`, by what is declared now. Never rejects. */
  private async settle(due: readonly Declared[]): Promise<void> {
    const { engine, rules, logger, shouldStop } = this.deps;
    // What the backfill recorded since; a failure leaves what the look has already reported or removed.
    if (this.unrecorded.size > 0) await withdrawDeclaredRuleVersions(engine, this.unrecorded).catch(() => undefined);
    for (const was of due) {
      if (shouldStop?.()) return;
      const { name } = was.rule;
      let declared = true;
      try {
        const rule = (await rules.listDeclaredRules())?.find((each) => each.name === name);
        declared = rule !== undefined;
        if (!rule) {
          // What a pass that was running recorded or wrote after the withdrawal.
          await this.withdraw(was, undefined);
          continue;
        }
        // Read before the pass: a queue given other members under it leaves a version the next start does not take.
        const version = versionToRecord(rules, rule);
        const pass = await rules.reconcileDeclaredRule(name, { half: 'both', shouldStop });
        // Served nowhere, or records changed under the pass: no version, so the next start looks again.
        if (pass && pass.changedDuringPass === 0 && !this.unrecorded.has(name)) await recordDeclaredRuleVersion(engine, name, version);
      } catch (err) {
        if (shouldStop?.()) return;
        if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
        this.reportFailure(name, declared, err);
      }
    }
    if (due.length > 0) logger?.info?.('[sharing-rule] what is declared changed — judged its sharing rules again', { rules: due.map(({ rule }) => rule.name) });
  }

  private reportFailure(rule: string, declared: boolean, err: unknown): void {
    reportError(
      this.deps.logger,
      declared
        ? `[sharing-rule] declared sharing rule '${rule}' came or changed, and its grants could not all be recomputed, so they may ` +
          `not match it until the next start. Remedy: ${RULE_PASS_REMEDY}.`
        : `[sharing-rule] sharing rule '${rule}' is no longer declared, and withdrawing its grants failed, so they may still give ` +
          'access. Remedy: restart the server, which withdraws them.',
      { rule, error: messageOf(err) },
    );
  }
}
