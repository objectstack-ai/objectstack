// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D7, P2] Moving a deployment to grants that name a business unit, and
 * keeping it there while servers of an earlier release still write.
 *
 * ## The move
 *
 * It is the pass each rule is run by anyway (`unit-rule-pass.ts`): it stores the
 * rule's unit rows and, once every record is settled, removes the rows that name
 * people. The start runs it for every stored rule, and for each declared rule whose
 * recorded version is not the one computed here (`declared-rule-backfill.ts`), or
 * that {@link UnitRowUpkeep.beforeBootPasses} found with rows of people.
 *
 * ## What an earlier release does beside it
 *
 * It knows rows of people only. A record saved there, and its own start, put such
 * rows back and remove the unit's. No signal says when the last of those servers is
 * gone, so the move is never declared over: {@link UnitRowUpkeep.run} looks every
 * {@link UNIT_ROW_UPKEEP_INTERVAL_MS}, on one server, for as long as the deployment
 * runs, and runs the whole pass of a rule that
 *
 *  - has a row that names a person;
 *  - is declared, and whose recorded version is the earlier release's;
 *  - takes its unit from the record, and whose row of its pass does not carry the
 *    version the rule has now (below); or
 *  - is owed a pass nobody runs: the write of a record that could not settle its
 *    rows says so (`unit-rule-record-write.ts`), and so does a pass that failed.
 *
 * It also removes rows that name a unit and whose `source_id` is no rule for a unit
 * that is served. A look that finds nothing makes three or four short reads of an index
 * for each rule that has rows, whatever their number, and none of the records.
 *
 * ## A rule that takes its unit from the record (ADR-0172 D7)
 *
 * A server of the release before it sees a plain `field` rule. It settles the records it
 * saves as one, and removes rows of units; neither leaves a trace, so a start owes every
 * served rule of this kind a whole pass, a declared one included, whatever is recorded
 * ({@link UnitRowUpkeep.beforeBootPasses}; a stored rule has one at every start).
 *
 * It also changes such a rule without the lock of the object. A save open on a server of
 * this release, which read the rule as it was, can then commit a row the rule no longer
 * gives. That server clears the version in the rule's row, or writes one computed without
 * the width, so a look finds it, and its pass asks for that lock when it begins
 * (`UnitRuleRows.orderPass`), for a short time: whoever saves a record waits behind it.
 * Without the lock the pass runs all the same, and the next look runs the rule again. What remains is one interval after the later of the two
 * commits, or two, plus the pass; longer while a transaction that wrote a record of the
 * object stays open.
 *
 * ## The five lines of ADR-0169 D4 for a change of definition
 *
 *  1. It converges both ways: a pass adds the rows that are owed and removes the
 *     others, and a return to rows of people is a pass of the rule too.
 *  2. No write is needed: the start and the interval find the work.
 *  3. It holds on every server, also one that stops before it takes the change in:
 *     what is owed is stored with the grants, and any server's run finds it.
 *  4. The bound is one interval after the write, plus the pass. For a pass a server
 *     stopped inside it is two, because one that still runs looks the same at first.
 *     A pass that removes rows for longer than that looks stopped too, and is run a
 *     second time beside itself, which its lock keeps correct.
 *     Without a job service it is the next start, which the log says.
 *  5. A unit row that was removed fails closed: it admits nobody until it is back. A
 *     leftover row of a person can admit somebody who has since left the unit, for as
 *     long as this bound. That is the window ADR-0170 D7 names and accepts.
 *
 * ⛔ One case has no trace: a save on an earlier release removes the row of a unit
 * that has no member and puts nothing back. People who join that unit later do not
 * see the record until its next save or the next start.
 */

import type { IDataDriver, IDataEngine, IJobService, JobRunOutcome, SharingRuleRow } from '@objectstack/spec/contracts';
import {
  declaredRuleVersion, personRowVersions, recordDeclaredRuleVersion, recordedDeclaredRuleVersions, versionToRecord,
} from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import type { RulePassProgress, StandingRulePass } from './rule-pass-progress.js';
import { isDeclaredSharingRule, type SharingRuleService } from './sharing-rule-service.js';
import { namesUnitOnRecord } from './record-unit-rule.js';
import { SHARE_TABLE, SYSTEM_CTX, UNIT_WORDS, inTransaction } from './unit-rule-pass.js';

/** The name the run is scheduled under on the `job` service. */
export const UNIT_ROW_UPKEEP_JOB_NAME = 'sharing_unit_row_upkeep';

/** How often it runs: the stated bound of ADR-0169 D4, line 4. */
export const UNIT_ROW_UPKEEP_INTERVAL_MS = 5 * 60_000;

/** What the upkeep asks of the rule service. */
export type UnitRowUpkeepRules = Pick<
  SharingRuleService,
  | 'declaredRuleScopesKnown' | 'evaluateRule' | 'listDeclaredRules' | 'listEveryRule'
  | 'reconcileDeclaredRule' | 'storesUnitRows' | 'unitPassVersion' | 'unitRuleRefusal' | 'withdrawUnservedUnitRows'
>;

export interface UnitRowUpkeepDeps {
  readonly engine: Pick<IDataEngine, 'find' | 'insert' | 'update' | 'delete'> & {
    getDriverForObject?(object: string): Pick<IDataDriver, 'aggregate'> | undefined;
  };
  readonly rules: UnitRowUpkeepRules;
  readonly passes: RulePassProgress;
  readonly logger?: OptionalSharingLogger;
  readonly shouldStop?: () => boolean;
  /** Has the start run its own passes, the declared rules' in the background included? */
  readonly bootPassesDone?: () => boolean;
}

export interface UnitRowUpkeepReport {
  /** Rules whose whole pass ran, and completed. */
  readonly passed: string[];
  /** Rules whose pass failed: the next run takes them again. */
  readonly failed: string[];
  /** Rows that named a unit under no served rule for one, removed. */
  readonly withdrawn: number;
  /** The run ended early, because the server stops or its start is not done. */
  readonly stopped: boolean;
}

/** One rule: its projections share an id and all that is read here. */
type Rules = ReadonlyMap<string, SharingRuleRow>;

/** Which rows a rule has: some that name a unit, some that name a person. */
interface Holding {
  readonly units: boolean;
  readonly people: boolean;
}

/** What a run judges a rule by, read once. */
interface Standing {
  readonly rules: Rules;
  readonly declared: ReadonlyMap<string, DeclaredSharingRule>;
  readonly versions: ReadonlyMap<string, string>;
  readonly passes: ReadonlyMap<string, StandingRulePass>;
  /** By `source_id`, a rule's or not; one that is not here has no row. */
  readonly held: ReadonlyMap<string, Holding>;
}

const messageOf = (error: unknown): string => String((error as { message?: unknown } | null)?.message ?? error);

export class UnitRowUpkeep {
  private running: Promise<UnitRowUpkeepReport> | undefined;
  /** Where each owed pass stood at the last run: one that has not moved since is run by nobody. */
  private seen: ReadonlyMap<string, string> = new Map();
  /** The rules whose pass failed in the last run: nobody runs those either. */
  private failedBefore: ReadonlySet<string> = new Set();
  /** The start could not owe what it owes: the first run does. */
  private startOwes = false;

  constructor(private readonly deps: UnitRowUpkeepDeps) {}

  /**
   * Before the passes of a start: remove the rows that name a unit under no served
   * rule for one, and owe each declared rule that still has rows of people its pass,
   * which a recorded version would otherwise spare it, and each that takes its unit
   * from the record as well (module doc). Never throws.
   */
  async beforeBootPasses(): Promise<void> {
    const { logger } = this.deps;
    try {
      const standing = await this.standing();
      await this.withdrawUnserved(standing, { atStart: true });
      await this.oweAtStart(standing);
    } catch (error) {
      this.startOwes = true;
      logger?.warn?.(
        'SharingServicePlugin: could not read which sharing rules for a business unit still hold grants stored for each person; '
          + 'the run a few minutes from now looks again',
        { error: messageOf(error) },
      );
    }
  }

  private async oweAtStart(standing: Standing): Promise<void> {
    const { passes } = this.deps;
    const owed: string[] = [];
    for (const rule of standing.rules.values()) {
      if (!isDeclaredSharingRule(rule) || !this.isServedUnitRule(rule)) continue;
      if (namesUnitOnRecord(rule) || standing.held.get(rule.id)?.people) owed.push(rule.id);
    }
    if (owed.length === 0) return;
    await passes.ensure(owed, standing.passes);
    if (await passes.mark(owed) < owed.length) throw new Error('no row could be written for some of the rules');
  }

  /** One look, and the passes it finds owed. A call during a run answers that run's report. */
  async run(): Promise<UnitRowUpkeepReport> {
    this.running ??= this.look().finally(() => { this.running = undefined; });
    return this.running;
  }

  /** {@link run} for a caller that has just owed a pass, which a run that is on may have gone past: one that begins now. */
  async runAnew(): Promise<UnitRowUpkeepReport> {
    await this.idle();
    return this.run();
  }

  /** The run that is on, if any, has ended. */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  private get stopping(): boolean {
    return this.deps.shouldStop?.() === true;
  }

  private async look(): Promise<UnitRowUpkeepReport> {
    const report = { passed: [] as string[], failed: [] as string[], withdrawn: 0, stopped: false };
    if (this.stopping || this.deps.bootPassesDone?.() === false) return { ...report, stopped: true };
    let standing = await this.standing();
    if (this.startOwes) {
      await this.oweAtStart(standing);
      this.startOwes = false;
      standing = await this.standing();
    }
    report.withdrawn = await this.withdrawUnserved(standing);
    const waiting = this.waiting(standing.passes);
    const failed = new Set<string>();
    this.failedBefore = failed;
    for (const rule of standing.rules.values()) {
      if (this.stopping) return { ...report, stopped: true };
      if (!this.deps.rules.storesUnitRows(rule)) continue;
      try {
        if (!this.owesAPass(rule, standing, waiting)) continue;
        if (await this.pass(rule, standing)) report.passed.push(rule.id);
      } catch (error) {
        if (this.stopping) return { ...report, stopped: true };
        report.failed.push(rule.id);
        failed.add(rule.id);
        this.deps.logger?.warn?.(
          '[sharing-rule] the recompute of a sharing rule for a business unit failed; the next run takes the rule again',
          { rule: rule.name ?? rule.id, error: messageOf(error) },
        );
      }
    }
    return report;
  }

  private async standing(): Promise<Standing> {
    const { engine, rules, passes } = this.deps;
    const [every, declared, standingPasses, versions] = await Promise.all([
      rules.listEveryRule({}, SYSTEM_CTX), rules.listDeclaredRules(), passes.rows(), recordedDeclaredRuleVersions(engine),
    ]);
    return {
      rules: new Map(every.map((rule) => [rule.id, rule])),
      declared: new Map((declared ?? []).map((rule) => [rule.name, rule])),
      passes: standingPasses,
      versions,
      // After the rules: what is held is judged against them.
      held: await this.holdings(),
    };
  }

  private isServedUnitRule(rule: SharingRuleRow): boolean {
    return rule.active && this.deps.rules.storesUnitRows(rule);
  }

  private owesAPass(rule: SharingRuleRow, standing: Standing, waiting: ReadonlySet<string>): boolean {
    // A declared rule that another release of the app changed is that release's to run.
    if (this.isAnotherReleases(rule.id, standing)) return false;
    // Off: whatever it still holds goes, by the same pass.
    if (!rule.active) return standing.held.has(rule.id);
    // Its object cannot serve a unit row: the pass removes the rows of people and refuses, so it is never done.
    // Of one that reads its unit off the record every row goes: a save there no longer judges it.
    if (this.deps.rules.unitRuleRefusal(rule) !== null) {
      return namesUnitOnRecord(rule) ? standing.held.has(rule.id) : standing.held.get(rule.id)?.people === true;
    }
    if (waiting.has(rule.id)) return true;
    // Begun and not known to have stopped: another server runs it, and would hold the rule against this one.
    const pass = standing.passes.get(rule.id);
    if (pass?.owed && pass.begun) return false;
    if (namesUnitOnRecord(rule) && pass?.version !== this.deps.rules.unitPassVersion(rule)) return true;
    const declared = standing.declared.get(rule.id);
    const version = standing.versions.get(rule.id);
    if (declared && version !== undefined && isDeclaredSharingRule(rule) && personRowVersions(declared).has(version)) return true;
    return standing.held.get(rule.id)?.people === true;
  }

  /** Run the whole pass; `false` when the rule is served nowhere, or cannot be served. */
  private async pass(rule: SharingRuleRow, { declared }: Standing): Promise<boolean> {
    const { engine, rules, shouldStop } = this.deps;
    const refused = rule.active && rules.unitRuleRefusal(rule) !== null;
    try {
      if (!isDeclaredSharingRule(rule)) {
        await rules.evaluateRule(rule.id, SYSTEM_CTX);
        return true;
      }
      const result = await rules.reconcileDeclaredRule(rule.id, { half: 'both', shouldStop });
      if (!result) return false;
      const declaration = declared.get(rule.id);
      if (declaration && result.changedDuringPass === 0) {
        await recordDeclaredRuleVersion(engine, rule.id, versionToRecord(rules, declaration));
      }
      return true;
    } catch (error) {
      // The start has named the rule and the reason; its rows of people are gone now.
      if (refused) return false;
      throw error;
    }
  }

  /**
   * The rules owed a pass that nobody runs: a pass was called for and none has begun,
   * the one the last run began failed, or the one that began has come no further since.
   */
  private waiting(rows: ReadonlyMap<string, StandingRulePass>): ReadonlySet<string> {
    const now = new Map<string, string>();
    const waiting = new Set<string>();
    for (const [rule, { owed, begun, place }] of rows) {
      if (!owed) continue;
      now.set(rule, place);
      if (!begun || this.failedBefore.has(rule) || this.seen.get(rule) === place) waiting.add(rule);
    }
    this.seen = now;
    return waiting;
  }

  /** Is the declared rule `name` recorded as something neither this release nor one before unit rows would record? */
  private isAnotherReleases(name: string, { declared, versions }: Standing): boolean {
    const version = versions.get(name);
    if (version === undefined) return false;
    const rule = declared.get(name);
    return !rule || (!personRowVersions(rule).has(version) && version !== declaredRuleVersion(rule, true));
  }

  /**
   * Remove the rows that name a unit and whose `source_id` is no served rule for one.
   *
   * While servers of two releases of an app run, a rule only the other one declares
   * is no rule here. So between starts a rule that has a recorded version, or a pass
   * that has just ended or is owed and has moved since the last run, is left to the
   * server that declares it. One that is owed and has not moved is run by nobody: a
   * rule deleted through an earlier release leaves such a pass behind. So may one that runs:
   * a rule that reads a day keeps no place. Whoever ends it must not take the rule for done,
   * so what is removed is owed again. At a start
   * nothing is spared, as the sweep of grants without a rule spares nothing.
   */
  private async withdrawUnserved(standing: Standing, { atStart = false } = {}): Promise<number> {
    const { rules } = this.deps;
    // Where a declared rule is served is not known, so none of its rows can be judged.
    if (!rules.declaredRuleScopesKnown) return 0;
    let withdrawn = 0;
    for (const [source, { units }] of standing.held) {
      if (this.stopping) return withdrawn;
      if (!units) continue;
      const rule = standing.rules.get(source);
      if (rule && rules.storesUnitRows(rule)) continue;
      // A stored rule is the same rule on every server; a declared one, or none, may not be.
      const stored = rule !== undefined && !isDeclaredSharingRule(rule);
      if (!atStart && !stored && this.mayBeServedElsewhere(source, standing)) continue;
      withdrawn += await rules.withdrawUnservedUnitRows(source);
    }
    return withdrawn;
  }

  private mayBeServedElsewhere(source: string, standing: Standing): boolean {
    if (this.isAnotherReleases(source, standing)) return true;
    const pass = standing.passes.get(source);
    return pass !== undefined
      && ((pass.owed && this.seen.get(source) !== pass.place) || (pass.finishedAt !== null && Date.now() - pass.finishedAt < UNIT_ROW_UPKEEP_INTERVAL_MS));
  }

  /**
   * What each rule has rows of: every recipient word under every `source_id`, each the
   * first after the one before it, taken from an index, so the time does not grow with
   * the grants. A rule can have rows under any word, whatever it names now.
   *
   * ⛔ Not as a read of one row for each word: where there is none, PostgreSQL walks the
   * whole table for it. ⛔ And on the driver, as the pass removes rows: the engine takes no
   * `min` of a text.
   */
  private async holdings(): Promise<ReadonlyMap<string, Holding>> {
    const share = this.deps.engine.getDriverForObject?.(SHARE_TABLE);
    if (typeof share?.aggregate !== 'function') throw new Error(`[sharing-rule] the driver of '${SHARE_TABLE}' answers no first value`);
    const each = async function* (field: string, where: Record<string, unknown>): AsyncGenerator<string> {
      for (let after: Record<string, unknown> = {}; ;) {
        const [first] = await share.aggregate!(
          SHARE_TABLE, { where: { source: 'rule', ...where, ...after }, aggregations: [{ function: 'min', field, alias: 'first' }] }, inTransaction({}),
        );
        if (typeof first?.first !== 'string') return;
        yield first.first;
        after = { [field]: { $gt: first.first } };
      }
    };
    const held = new Map<string, Holding>();
    for await (const source of each('source_id', {})) {
      const words = new Set<string>();
      for await (const word of each('recipient_type', { source_id: source })) words.add(word);
      held.set(source, { units: UNIT_WORDS.some((word) => words.has(word)), people: words.has('user') });
    }
    return held;
  }
}

/** What a scheduled run says to the job history: a rule left behind is a failed run, a run that could not start is not. */
export function unitRowUpkeepOutcome(report: UnitRowUpkeepReport): JobRunOutcome | undefined {
  if (report.failed.length > 0) {
    throw new Error(
      `The recompute of ${report.failed.length} sharing rule(s) for a business unit failed: ${report.failed.join(', ')}. `
        + 'What they share may not match the rule yet. The next run tries again. The server log says why it failed.',
    );
  }
  if (!report.stopped) return undefined;
  return { outcome: 'degraded', reason: 'The server is starting or stopping. The next run looks at the sharing rules for a business unit again.' };
}

/** Schedule {@link UnitRowUpkeep.run}; answers the service it is scheduled on, for the cancel. Never throws. */
export async function scheduleUnitRowUpkeep(
  upkeep: UnitRowUpkeep, jobs: IJobService | undefined, logger?: OptionalSharingLogger,
): Promise<IJobService | undefined> {
  let cause = 'no job service';
  try {
    if (typeof jobs?.schedule === 'function') {
      await jobs.schedule(
        UNIT_ROW_UPKEEP_JOB_NAME, { type: 'interval', intervalMs: UNIT_ROW_UPKEEP_INTERVAL_MS },
        async () => unitRowUpkeepOutcome(await upkeep.run()),
      );
      return jobs;
    }
  } catch (error) {
    cause = messageOf(error);
  }
  logger?.warn?.(
    'SharingServicePlugin: nothing checks the sharing rules for a business unit between starts. What a server of an earlier '
      + 'release changes, and a recompute that failed, are put right at the next start only. Compose the job service '
      + '(JobServicePlugin) to check every few minutes.',
    { cause },
  );
  return undefined;
}

/**
 * [ADR-0170 D3, "Where it cannot run"] Name each active rule for a business unit on an
 * object whose storage cannot match a person to a unit. It shares nothing, and the
 * start goes on. One that takes its unit from the record says so itself, at `error`, in
 * the pass every start runs of it (`UnitRuleRows`).
 */
export function reportUnservedUnitRules(
  rules: readonly SharingRuleRow[], refusalOf: (rule: SharingRuleRow) => string | null, logger?: OptionalSharingLogger,
): string[] {
  const named = new Map<string, string>();
  for (const rule of rules) {
    const reason = rule.active && !namesUnitOnRecord(rule) && !named.has(rule.id) ? refusalOf(rule) : null;
    if (reason !== null) named.set(rule.id, reason);
  }
  for (const [rule, reason] of named) {
    logger?.warn?.(`SharingServicePlugin: the sharing rule '${rules.find(({ id }) => id === rule)!.name}' shares nothing. ${reason}`, { rule });
  }
  return [...named.keys()];
}
