// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Bring stored access in step when a membership or assignment DATE passes.
 *
 * ## The invariant this module holds
 *
 * A business unit membership counts within `effective_from` / `effective_to`,
 * and a position assignment within `valid_from` / `valid_until`. Everything
 * that reads those rows when it decides (record depth, an approver list, a
 * queue's members, the delegated-administration gate) follows a date the moment
 * it passes. Two things are STORED per person and do not:
 *
 *  - the grants a sharing rule materialised (`sys_record_share`), for a rule
 *    whose recipient is a business unit, a unit and its subordinates, a
 *    position, or a queue holding one of them;
 *  - `sys_user.primary_business_unit_id` (`primary-bu-projection.ts`).
 *
 * A write to the row moves both in the write (`bu-tree-recompute.ts`,
 * `recipient-membership-recompute.ts`, the projection's hooks). When a date
 * passes there is no write, so this pass finds the rows whose date passed since
 * the last one and recomputes the people they name: a beginning gives, an end
 * takes away.
 *
 * ## Who is recomputed, and what one person costs
 *
 * Only the people named by a row with a date in the window, page by page, and
 * for each only the rules that can read that row: the rules naming its unit, a
 * unit above it, its position, or a queue, and for a unit membership the rules
 * that share only within the record's company, which count a post without a unit
 * by the person's units. One (rule, person) pair is
 * `SharingRuleService.reconcileRuleForUser`: a holder check read from the
 * person's own rows, that person's grants of the rule, and — only when the rule
 * reaches the person — the rule's matching records. ⛔ Never a whole-rule pass:
 * its cost grows with every recipient and every record of the rule.
 *
 * ## The window, and why nothing is lost
 *
 * The stored watermark (`sys_lifecycle_state`, row
 * {@link PASSED_DATES_CLOCK_ID}) is the instant up to which every passed date
 * has been applied. A run takes the dates after it, up to the instant the run
 * started, and then moves it:
 *
 *  - everything done → to the instant the run started;
 *  - some people failed → to just before the earliest date of theirs in the
 *    window, so the next run takes them again;
 *  - a read of the rows or rules failed, some rules could not be listed, the
 *    first run failed, or the process is stopping → not moved.
 *
 * So a missed run is caught up by the next one, however long the gap. A run
 * also reaches {@link PASSED_DATES_OVERLAP_MS} behind the watermark, for a row
 * committed late or stamped by a clock slightly off. Taking a date twice is
 * harmless: the recompute reads the live rows and converges.
 *
 * With no watermark (the first run on a datastore) there is no window. The run
 * takes every row that is OUTSIDE its dates, which withdraws what such rows
 * still give; it does not re-derive what current rows give, because that is
 * every dated membership there is.
 *
 * ## What an administrator sees while dates wait
 *
 * A scheduled run that left people behind, or could not finish, is a FAILED run
 * of the job ({@link passedDatesJobOutcome}), so the platform shows it as it
 * shows any failing job: in Setup under Job Runs, with since when and for how
 * many people, and in one notice to the administrators once it keeps failing.
 * The next complete run is a `success`, and nothing waits any more.
 *
 * The catch-up run at boot is not a run of the job, so it has no row there. It
 * needs none: the first scheduled run comes one interval later, takes the same
 * dates again, and says what still waits.
 *
 * ## One node of a cluster
 *
 * The job service leader-elects each scheduled fire, so one node runs it. The
 * catch-up run at boot runs on the booting node, as the approvals sweep's does.
 * Two runs side by side are safe: each writes idempotent grants, and moves the
 * watermark only over work it did itself.
 */

import { isGrantActive, isUnitMembershipActive } from '@objectstack/core';
import type { JobRunOutcome, SharingRuleRow } from '@objectstack/spec/contracts';
import { isObjectAbsentError, keysetWalk } from '@objectstack/types';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { sharesWithinRecordCompany } from './position-company-holders.js';
import { reprojectPrimaryBu } from './primary-bu-projection.js';
import {
  ruleReadsRowsOf,
  type QueueLookThrough,
  type RecipientMembershipRuleService,
} from './recipient-membership-recompute.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The name the pass is scheduled under on the `job` service. */
export const PASSED_DATES_JOB_NAME = 'sharing_passed_dates_recompute';

/**
 * How often the pass runs: the delay between a date passing and the stored
 * access following it. The approvals sweep's interval.
 */
export const PASSED_DATES_INTERVAL_MS = 5 * 60_000;

/** The object holding the platform's pass clocks, and this pass's row in it. */
export const PASSED_DATES_CLOCK_OBJECT = 'sys_lifecycle_state';
export const PASSED_DATES_CLOCK_ID = 'sharing_passed_dates';

/** How far behind the watermark a run looks again. */
export const PASSED_DATES_OVERLAP_MS = 2 * 60_000;

/** Membership or assignment rows read at once. */
const ROW_PAGE = 500;

/** Ids in one `$in` list. */
const ID_CHUNK = 200;

/** One table whose rows hold for a period. */
interface DatedSource {
  readonly object: 'sys_business_unit_member' | 'sys_user_position';
  readonly from: string;
  readonly until: string;
  readonly fields: readonly string[];
  /** The platform's rule for the pair: does the row count at `nowMs`? */
  readonly active: (row: Record<string, unknown>, nowMs: number) => boolean;
}

const SOURCES: readonly DatedSource[] = [
  {
    object: 'sys_business_unit_member',
    from: 'effective_from',
    until: 'effective_to',
    fields: ['id', 'user_id', 'business_unit_id', 'organization_id', 'effective_from', 'effective_to'],
    active: isUnitMembershipActive,
  },
  {
    object: 'sys_user_position',
    from: 'valid_from',
    until: 'valid_until',
    fields: ['id', 'user_id', 'position', 'organization_id', 'valid_from', 'valid_until'],
    active: isGrantActive,
  },
];

/** Both tables' rows count for a rule of their own organization, or a rule of none. */
const ORGANIZATION_SCOPED = { organizationScoped: true } as const;

export interface PassedDateEngine {
  find(object: string, query?: any, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, data: any, options?: any): Promise<any>;
  registry?: { getObject?(name: string): unknown };
}

export interface PassedDateRecomputeDeps {
  engine: PassedDateEngine;
  /** `storesUnitRows`: does the rule store rows that name its unit? Absent, none does. */
  rules: RecipientMembershipRuleService & { storesUnitRows?(rule: SharingRuleRow): boolean };
  queues?: QueueLookThrough;
  logger?: OptionalSharingLogger;
  /**
   * Can the rules be listed whole? While `false`, a run applies the dates to
   * the rules it can list and leaves the watermark, so the rest follow later.
   */
  everyRuleListed?: () => boolean;
  /** The clock; `Date.now` unless a test drives it. */
  now?: () => number;
  /** Asked before each person; `true` ends the run with the watermark unmoved. */
  shouldStop?: () => boolean;
}

/** What one run did. */
export interface PassedDateRecomputeReport {
  /** `false` when the run could not be completed (stopped, a read failed, rules not all listed): the watermark did not move. */
  readonly completed: boolean;
  /** `true` when the run ended because the process is stopping. */
  readonly stopped: boolean;
  readonly rows: number;
  readonly people: number;
  readonly grantsCreated: number;
  readonly grantsUpdated: number;
  readonly grantsRevoked: number;
  readonly primaryUnitsChanged: number;
  /** People whose recompute failed; the next run takes them again. */
  readonly failed: number;
  /**
   * Since when dates wait, ISO-8601. After a completed run, the earliest date
   * that passed for a person who failed; after one that was not completed, the
   * instant up to which every date is applied. `null` when nothing waits, or
   * when no such instant is known (a first run).
   */
  readonly waitingSince: string | null;
}

/**
 * What the job's run history records for a run. Nothing waits: `success`. A run
 * that left people behind or could not finish THROWS, which is how a job says
 * `failed`: a date that keeps waiting is then counted as a job that keeps
 * failing, and the administrators are told. The schedule carries no retry
 * policy, so the throw repeats nothing before the next interval. A run that the
 * stopping process ended is `degraded`: it says nothing about the dates.
 *
 * The text is read by whoever may read the run history: it says since when and
 * for how many people, and ⛔ names no person and no rule. The log line of the
 * failure names them.
 */
export function passedDatesJobOutcome(report: PassedDateRecomputeReport): JobRunOutcome | undefined {
  if (report.completed && report.failed === 0) return undefined;
  const people = report.failed === 0 ? '' : ` for ${report.completed ? '' : 'at least '}${report.failed} ${report.failed === 1 ? 'person' : 'people'}`;
  const since = report.waitingSince ? ` since ${report.waitingSince.slice(0, 16).replace('T', ' ')} (UTC)` : '';
  const waiting = `Waiting${people}${since}`;
  if (report.completed) {
    throw new Error(
      `${waiting}: the records shared with them and their primary unit do not follow the dates of a unit membership or `
        + 'position assignment yet. The next run tries again. The server log says why it failed.',
    );
  }
  const reason = `${waiting}: ${report.stopped ? 'the server stopped during the run' : 'the run could not finish'}. The records `
    + 'shared with a person and their primary unit may not follow a unit membership or position assignment date that '
    + `passed${since ? ' after that' : ''}. The next run starts from the same point.`;
  if (report.stopped) return { outcome: 'degraded', reason };
  throw new Error(`${reason} The server log says why it failed.`);
}

interface DatedRow {
  readonly userId: string;
  /** The unit, or the position's name. */
  readonly recipient: string;
  readonly organizationId: string | null;
  /** The earliest of its dates in the window, epoch ms; on a first run infinite for a row none of whose dates passed. */
  readonly passedAt: number;
}

const text = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === '' ? null : s;
};

/** An instant as ISO-8601; `null` for none. */
const isoOf = (at: number | null): string | null => (at !== null && Number.isFinite(at) ? new Date(at).toISOString() : null);

const epochOf = (value: unknown): number => (
  value === null || value === undefined || value === '' ? Number.NaN : new Date(value as string | number | Date).getTime()
);

/** Raised to leave a run that the shutting-down process ended. */
class PassStopped extends Error {}

/**
 * The pass. One instance per plugin: it holds the run in flight, so a
 * scheduled tick that meets the boot's run joins it, and the watermark where
 * the datastore has no {@link PASSED_DATES_CLOCK_OBJECT}.
 */
export class PassedDateRecompute {
  private readonly deps: PassedDateRecomputeDeps;
  private readonly now: () => number;
  private running: Promise<PassedDateRecomputeReport> | null = null;
  private keptWatermark: number | null = null;

  constructor(deps: PassedDateRecomputeDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  /** Run once, or join the run in flight. Never rejects: a failure is logged and the next run repeats the work. */
  run(): Promise<PassedDateRecomputeReport> {
    this.running ??= this.runOnce().finally(() => { this.running = null; });
    return this.running;
  }

  /** Settles when no run is in flight. */
  async idle(): Promise<void> {
    await this.running;
  }

  private async runOnce(): Promise<PassedDateRecomputeReport> {
    const { logger } = this.deps;
    const report = {
      completed: false, stopped: false, rows: 0, people: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, primaryUnitsChanged: 0,
      failed: 0, waitingSince: null as string | null,
    };
    const cutoff = this.now();
    let failedAt = Number.POSITIVE_INFINITY;
    let watermark: number | null = null;
    try {
      watermark = await this.readWatermark();
      // A watermark ahead of the clock (the clock was set back) starts from the
      // clock, so the dates between them are taken when they pass again.
      const after = watermark === null ? null : Math.min(watermark, cutoff) - PASSED_DATES_OVERLAP_MS;
      const people = new Set<string>();
      const failedPeople = new Set<string>();
      for (const source of SOURCES) {
        const unitsAbove = new UnitsAbove(this.deps.engine);
        for await (const rows of this.datedRows(source, after, cutoff)) {
          report.rows += rows.length;
          const failures = await this.recomputePage(source, rows, unitsAbove, report);
          for (const row of rows) {
            people.add(row.userId);
            if (failures.has(row.userId)) failedAt = Math.min(failedAt, row.passedAt);
          }
          for (const userId of failures) failedPeople.add(userId);
          report.failed = failedPeople.size;
        }
      }
      report.people = people.size;
      report.completed = true;
    } catch (err: any) {
      report.waitingSince = isoOf(watermark);
      if (err instanceof PassStopped) return { ...report, stopped: true };
      logger?.warn?.(
        '[sharing-rule] the pass over the unit memberships and position assignments whose dates passed could not be '
          + 'completed — until it is, a person whose membership or assignment ended may keep the sharing-rule access '
          + 'it gave, and one whose began may lack it; the next run starts from the same point',
        { error: err?.message ?? String(err) },
      );
      return report;
    }

    // Judged after the work: rules listed short at any moment of it are owed.
    if (this.deps.everyRuleListed?.() === false) return { ...report, completed: false, waitingSince: isoOf(watermark) };
    report.waitingSince = isoOf(failedAt);
    if (report.failed === 0) await this.writeWatermark(cutoff);
    // Nothing before the earliest date that failed is owed again. A first run
    // has no window to fall back to, so it is repeated whole.
    else if (watermark !== null) await this.writeWatermark(Math.min(cutoff, failedAt - 1));
    if (report.failed > 0 || report.grantsCreated + report.grantsUpdated + report.grantsRevoked + report.primaryUnitsChanged > 0) {
      logger?.info?.('[sharing-rule] applied the unit membership and position assignment dates that passed', { ...report });
    }
    return report;
  }

  /**
   * Pages of `source`'s rows with a date in `(after, cutoff]`; with no
   * watermark, its rows outside their dates at `cutoff`. An object this stack
   * never materialised has none.
   */
  private async *datedRows(source: DatedSource, after: number | null, cutoff: number): AsyncGenerator<DatedRow[]> {
    const until = new Date(cutoff).toISOString();
    const passed = (field: string): Record<string, unknown> => (
      { [field]: { $gt: new Date(after ?? 0).toISOString(), $lte: until } }
    );
    const where = after === null
      ? { $or: [{ [source.until]: { $lte: until } }, { [source.from]: { $gt: until } }] }
      : { $or: [passed(source.from), passed(source.until)] };
    const walk = keysetWalk<Record<string, unknown>>(
      (page) => this.deps.engine.find(source.object, { ...page, fields: [...source.fields], context: SYSTEM_CTX }),
      { where, pageSize: ROW_PAGE },
    );
    try {
      for await (const page of walk.pages()) {
        const rows: DatedRow[] = [];
        for (const row of page) {
          const userId = text(row.user_id);
          const recipient = text(source.object === 'sys_user_position' ? row.position : row.business_unit_id);
          if (!userId || !recipient) continue;
          // The store compared the dates; a first run asks the platform's own
          // rule again, so a cleared date a store reads as past stays open.
          if (after === null && source.active(row, cutoff)) continue;
          const dates = [epochOf(row[source.from]), epochOf(row[source.until])].filter((at) => at <= cutoff && at > (after ?? 0));
          rows.push({
            userId,
            recipient,
            organizationId: text(row.organization_id),
            passedAt: dates.length > 0 ? Math.min(...dates) : (after ?? Number.POSITIVE_INFINITY),
          });
        }
        if (rows.length > 0) yield rows;
      }
    } catch (err) {
      if (isObjectAbsentError(err, source.object)) return;
      throw err;
    }
    if (walk.truncated) throw new Error(`${source.object} could not be read to the end (a row without an id, or a page that repeated the cursor)`);
  }

  /** Recompute the people of one page. Answers those who failed. */
  private async recomputePage(
    source: DatedSource,
    rows: readonly DatedRow[],
    unitsAbove: UnitsAbove,
    report: { grantsCreated: number; grantsUpdated: number; grantsRevoked: number; primaryUnitsChanged: number },
  ): Promise<Set<string>> {
    const { engine, rules, logger, shouldStop } = this.deps;
    const failures = new Set<string>();
    const pairs = source.object === 'sys_user_position'
      ? await this.positionPairs(rows)
      : await this.unitPairs(rows, unitsAbove);

    const attempt = async (userId: string, what: Record<string, unknown>, work: () => Promise<void>): Promise<void> => {
      if (shouldStop?.()) throw new PassStopped();
      try {
        await work();
      } catch (err: any) {
        failures.add(userId);
        logger?.warn?.(
          '[sharing-rule] a membership or assignment date passed and the person\'s access could not be recomputed — it '
            + 'may not match that date until the next run of the pass, which takes the person again',
          { user: userId, object: source.object, ...what, error: err?.message ?? String(err) },
        );
      }
    };

    if (source.object === 'sys_business_unit_member') {
      for (const userId of new Set(rows.map((row) => row.userId))) {
        await attempt(userId, { projection: 'primary_business_unit_id' }, async () => {
          if (await reprojectPrimaryBu(engine, userId)) report.primaryUnitsChanged += 1;
        });
      }
    }
    for (const { rule, users } of pairs) {
      for (const userId of users) {
        await attempt(userId, { rule: rule.name ?? rule.id }, async () => {
          const pass = await rules.reconcileRuleForUser(rule, userId);
          report.grantsCreated += pass.grantsCreated;
          report.grantsUpdated += pass.grantsUpdated;
          report.grantsRevoked += pass.grantsRevoked;
        });
      }
    }
    return failures;
  }

  /** The rules a page of unit memberships can move, each with the people of the rows it can read. */
  private async unitPairs(rows: readonly DatedRow[], unitsAbove: UnitsAbove): Promise<RulePeople[]> {
    const { rules, queues } = this.deps;
    const units = new Set(rows.map((row) => row.recipient));
    const chains = await unitsAbove.of(units);
    const chainOf = (unit: string): ReadonlySet<string> => chains.get(unit) ?? new Set([unit]);
    const every = new Set([...units].flatMap((unit) => [...chainOf(unit)]));
    // [ADR-0170 D5] Left out where their rows name the unit: the date is asked for when a record is read.
    const namingPeople = async (recipientType: 'business_unit' | 'unit_and_subordinates', recipientIds: ReadonlySet<string>) =>
      (await rules.listEveryRule({ recipientType, recipientIds }, SYSTEM_CTX)).filter((rule) => !rules.storesUnitRows?.(rule));
    return [
      ...peopleOf(
        await namingPeople('business_unit', units),
        rows,
        (rule, row) => rule.recipient_id === row.recipient,
      ),
      ...peopleOf(
        await namingPeople('unit_and_subordinates', every),
        rows,
        (rule, row) => chainOf(row.recipient).has(rule.recipient_id),
      ),
      ...peopleOf(
        (await rules.listEveryRule({ recipientType: 'position' }, SYSTEM_CTX)).filter(sharesWithinRecordCompany),
        rows,
        () => true,
      ),
      ...await this.queuePairs(rows, async (look) => [
        ...await look.queuesNaming('business_unit', units, null, { onFailedRead: 'refuse' }),
        ...await look.queuesNaming('unit_and_subordinates', every, null, { onFailedRead: 'refuse' }),
      ], queues),
    ];
  }

  /** The rules a page of position assignments can move, each with the people of the rows it can read. */
  private async positionPairs(rows: readonly DatedRow[]): Promise<RulePeople[]> {
    const { rules, queues } = this.deps;
    const positions = new Set(rows.map((row) => row.recipient));
    return [
      ...peopleOf(
        await rules.listEveryRule({ recipientType: 'position', recipientIds: positions }, SYSTEM_CTX),
        rows,
        (rule, row) => rule.recipient_id === row.recipient,
      ),
      ...await this.queuePairs(rows, (look) => look.queuesNaming('position', positions, null, { onFailedRead: 'refuse' }), queues),
    ];
  }

  /**
   * The rules sharing to a queue among those `naming` answers. The answer is
   * by queue, not by row, so each such rule is checked for every person of the
   * page its organization can read; a check that finds nothing changes nothing.
   */
  private async queuePairs(
    rows: readonly DatedRow[],
    naming: (look: QueueLookThrough) => Promise<string[]>,
    queues: QueueLookThrough | undefined,
  ): Promise<RulePeople[]> {
    if (!queues) return [];
    const queueRules = await this.deps.rules.listEveryRule({ recipientType: 'queue' }, SYSTEM_CTX);
    if (queueRules.length === 0) return [];
    const names = new Set(await naming(queues));
    return peopleOf(queueRules.filter((rule) => names.has(String(rule.recipient_id))), rows, () => true);
  }

  // ── The watermark ─────────────────────────────────────────────────

  private clockRegistered(): boolean {
    try {
      return Boolean(this.deps.engine.registry?.getObject?.(PASSED_DATES_CLOCK_OBJECT));
    } catch {
      return false;
    }
  }

  /** The stored instant, or `null` when none is. A failed read throws: it is not "none". */
  private async readWatermark(): Promise<number | null> {
    if (!this.clockRegistered()) return this.keptWatermark;
    const rows = await this.deps.engine.find(PASSED_DATES_CLOCK_OBJECT, {
      where: { id: PASSED_DATES_CLOCK_ID }, fields: ['id', 'last_swept_at'], limit: 1, context: SYSTEM_CTX,
    });
    const at = epochOf(rows?.[0]?.last_swept_at);
    return Number.isNaN(at) ? null : at;
  }

  /** Store `at`. A failure costs only repeated work: the next run starts from the older instant. */
  private async writeWatermark(at: number): Promise<void> {
    this.keptWatermark = at;
    if (!this.clockRegistered()) return;
    const { engine, logger } = this.deps;
    const row = { id: PASSED_DATES_CLOCK_ID, last_swept_at: new Date(at).toISOString() };
    try {
      const stored = await engine.find(PASSED_DATES_CLOCK_OBJECT, {
        where: { id: PASSED_DATES_CLOCK_ID }, fields: ['id'], limit: 1, context: SYSTEM_CTX,
      });
      if (stored?.[0]) {
        await engine.update(PASSED_DATES_CLOCK_OBJECT, row, { context: SYSTEM_CTX });
        return;
      }
      await engine.insert(PASSED_DATES_CLOCK_OBJECT, row, { context: SYSTEM_CTX });
    } catch (err: any) {
      logger?.warn?.(
        '[sharing-rule] the pass over passed membership and assignment dates did its work but could not record how far '
          + 'it got — nothing is lost, the next run takes the same dates again',
        { error: err?.message ?? String(err) },
      );
    }
  }
}

interface RulePeople {
  readonly rule: SharingRuleRow;
  readonly users: ReadonlySet<string>;
}

/** Each rule with the people of the rows it `names` and its organization can read; rules with nobody are dropped. */
function peopleOf(
  rules: readonly SharingRuleRow[],
  rows: readonly DatedRow[],
  names: (rule: SharingRuleRow, row: DatedRow) => boolean,
): RulePeople[] {
  const out: RulePeople[] = [];
  for (const rule of rules) {
    const users = new Set<string>();
    for (const row of rows) {
      if (names(rule, row) && ruleReadsRowsOf(ORGANIZATION_SCOPED, rule, new Set([row.organizationId]))) users.add(row.userId);
    }
    if (users.size > 0) out.push({ rule, users });
  }
  return out;
}

/** Each unit with every unit above it. One read per level for the units not met before in the run. */
class UnitsAbove {
  private readonly parent = new Map<string, string | null>();

  constructor(private readonly engine: PassedDateEngine) {}

  async of(units: ReadonlySet<string>): Promise<Map<string, ReadonlySet<string>>> {
    let level = [...units].filter((id) => !this.parent.has(id));
    while (level.length > 0) {
      for (const id of level) this.parent.set(id, null);
      for (let i = 0; i < level.length; i += ID_CHUNK) {
        for (const row of await this.readUnits(level.slice(i, i + ID_CHUNK))) {
          const id = text(row.id);
          if (id) this.parent.set(id, text(row.parent_business_unit_id));
        }
      }
      level = [...new Set(level.map((id) => this.parent.get(id)).filter((id): id is string => !!id && !this.parent.has(id)))];
    }
    const chains = new Map<string, ReadonlySet<string>>();
    for (const unit of units) {
      const chain = new Set<string>();
      for (let id: string | null | undefined = unit; id && !chain.has(id); id = this.parent.get(id)) chain.add(id);
      chains.set(unit, chain);
    }
    return chains;
  }

  private async readUnits(ids: string[]): Promise<Record<string, unknown>[]> {
    try {
      return (await this.engine.find('sys_business_unit', {
        where: { id: { $in: ids } }, fields: ['id', 'parent_business_unit_id'], limit: ids.length, context: SYSTEM_CTX,
      })) ?? [];
    } catch (err) {
      if (isObjectAbsentError(err, 'sys_business_unit')) return [];
      throw err;
    }
  }
}
