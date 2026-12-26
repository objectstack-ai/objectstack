// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Run a job once more because its last run failed (#45722): what
 * `DbJobAdapter.runAgain` does. The contract is `IJobService.runAgain`.
 *
 * ## Nothing twice
 *
 * The run goes under a hold on the job ({@link RunAgainParts.hold}): the same
 * latch and the same cluster lock as its timer takes, kept until the run ends.
 * "Did the last run fail?" is read while it is held, so the second of two
 * presses, or a press beside the timer, finds the job held, or finds the first
 * press's result. That is what protects a job that has no dispatch claims of
 * its own. A run that code starts with `trigger()` or `replay()` takes no hold,
 * so nothing keeps it apart from this one.
 *
 * The same question is read once before the hold too. A tick that finds the job
 * held is skipped, so a press that is going to be refused should not hold it.
 * Three still do, for as long as they take to be answered: the job's state
 * changed between the two readings, the flow's window is on record as delivered
 * (its guard is asked last, below), or the database fails under the hold.
 *
 * ## A press that starts nothing leaves nothing behind
 *
 * Whoever leaves this function without a run going has released the hold and
 * taken back what the job's replay guard prepared: a guard that says yes arms
 * the flow's trigger for the run that follows, and is asked last for that
 * reason. Once a run goes, its end releases the hold.
 */

import type { JobRunAgainRefusal, JobRunAgainResult, JobRunAgainTarget } from '@objectstack/spec/contracts';
import type { JobEngineLike, JobLoggerLike, ReplayGuardDecision } from './db-job-adapter.js';
import type { RunHoldAnswer } from './scheduled-fire.js';

const JOB_TABLE = 'sys_job';
const RUN_TABLE = 'sys_job_run';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The last statuses that leave something to repair. `degraded`: a sweep that left failed records behind ends so. */
const TO_REPAIR: ReadonlySet<unknown> = new Set(['failed', 'timeout', 'degraded']);

/** A run that was started and that nobody waits for. */
export interface StartedRun {
  /** The run's `sys_job_run` id, once written; rejects when the run could not start. */
  readonly onRecord: Promise<string | undefined>;
  /** Resolves when the run has ended, however it ended. */
  readonly ended: Promise<void>;
}

/** Take back what a job's replay guard prepared for a run that did not start. A throw is logged: the caller has more to undo. */
export function abandonReplay(name: string, prepared: ReplayGuardDecision | undefined, logger?: JobLoggerLike): void {
  if (prepared?.allow !== true) return;
  try {
    prepared.abandon?.();
  } catch (err) {
    logger?.warn(`DbJobAdapter: the replay guard of job "${name}" failed to take back a run that did not start`, err);
  }
}

/** What `DbJobAdapter` lends to {@link runJobAgain}. */
export interface RunAgainParts {
  readonly engine: JobEngineLike;
  readonly logger?: JobLoggerLike;
  /** Whether this server has the job loaded. */
  isLoaded(name: string): boolean;
  /** Keep the job to one run; `undefined` when the timer adapter cannot. */
  hold(name: string): Promise<RunHoldAnswer | undefined>;
  /** Ask the job's replay guard, which prepares for the run when it allows it; `undefined` with none. */
  askGuard(name: string): Promise<ReplayGuardDecision | undefined>;
  /** Start the replay; `undefined` when the job is no longer loaded. */
  start(name: string): StartedRun | undefined;
}

type Row = Record<string, any>;
type FindFirst = (
  object: string,
  where: Row,
  orderBy?: Array<{ field: string; order: 'asc' | 'desc' }>,
) => Promise<Row | undefined>;

const refused = (
  reason: JobRunAgainRefusal,
  more: Omit<Extract<JobRunAgainResult, { started: false }>, 'started' | 'reason'> = {},
): JobRunAgainResult => ({ started: false, reason, ...more });

const isActive = (job: Row): boolean => job.active === true || job.active === 1;

export async function runJobAgain(parts: RunAgainParts, target: JobRunAgainTarget): Promise<JobRunAgainResult> {
  const first: FindFirst = async (object, where, orderBy) =>
    (await parts.engine.find(object, { where, limit: 1, ...(orderBy ? { orderBy } : {}), context: SYSTEM_CTX }))?.[0];
  /** The job's name, once a row vouches for it: the caller's own text is never answered as a job. */
  let job: string | undefined;
  const unavailable = (err: unknown): JobRunAgainResult => {
    parts.logger?.warn(`DbJobAdapter: job ${job ? `"${job}"` : 'or run'} was not run again, nothing was started`, err);
    return refused('unavailable', job ? { job } : {});
  };

  const runId = 'runId' in target ? target.runId : undefined;
  try {
    if (runId !== undefined) {
      const run = await first(RUN_TABLE, { id: runId });
      if (!run) return refused('not_found');
      job = String(run.job_name);
    }
    const row = await first(JOB_TABLE, { name: 'job' in target ? target.job : job });
    if (!row) return refused('not_found', job ? { job } : {});
    job = String(row.name);
    if (!isActive(row)) return refused('inactive', { job });
    if (!parts.isLoaded(job)) return refused('not_loaded', { job });
    const refusal = await nothingToRepair(first, job, runId);
    if (refusal) return refusal;
  } catch (err) {
    return unavailable(err);
  }
  const name = job;

  const hold = await parts.hold(name);
  if (hold === undefined) return refused('unsupported', { job });
  if (typeof hold === 'string') return refused(hold, { job });

  let run: StartedRun | undefined;
  let prepared: ReplayGuardDecision | undefined;
  const nothingStarted = async (answer: JobRunAgainResult): Promise<JobRunAgainResult> => {
    abandonReplay(name, prepared, parts.logger);
    await hold.release();
    return answer;
  };
  try {
    const refusal = await nothingToRepair(first, name, runId);
    if (refusal) return await nothingStarted(refusal);
    prepared = await parts.askGuard(name);
    if (prepared?.allow === false) return await nothingStarted(refused('already_delivered', { job }));
    run = parts.start(name);
    if (!run) return await nothingStarted(refused('not_loaded', { job }));
    const id = await run.onRecord;
    void run.ended.then(() => hold.release());
    return { started: true, job: name, ...(id ? { runId: id } : {}) };
  } catch (err) {
    await run?.ended;
    return nothingStarted(unavailable(err));
  }
}

/** Why the job's last finished run leaves nothing to run again, or `undefined`. */
async function nothingToRepair(
  first: FindFirst,
  job: string,
  runId: string | undefined,
): Promise<JobRunAgainResult | undefined> {
  if (runId !== undefined) {
    // A run cut off by a crash stays `running` for good and says nothing.
    const newest = await first(
      RUN_TABLE,
      { job_name: job, status: { $ne: 'running' } },
      [{ field: 'started_at', order: 'desc' }, { field: 'attempt', order: 'desc' }],
    );
    if (newest && String(newest.id) !== runId) {
      return refused('newer_run', {
        job, newestRun: { id: String(newest.id), startedAt: new Date(newest.started_at).toISOString() },
      });
    }
  }
  const row = await first(JOB_TABLE, { name: job });
  if (!row || !isActive(row)) return refused('inactive', { job });
  if (row.last_status === 'success') return refused('last_run_succeeded', { job });
  if (!TO_REPAIR.has(row.last_status)) return refused('never_run', { job });
  return undefined;
}
