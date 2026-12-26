// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Run a job once more because its last run failed (#45722): what
 * `DbJobAdapter.runAgain` does. The contract is `IJobService.runAgain`.
 *
 * ## Nothing twice
 *
 * The job is held first ({@link RunAgainParts.hold}): the same latch and the
 * same cluster lock as its timer takes, kept until the run ends. "Did the last
 * run fail?" is read while it is held, so the second of two presses, or a press
 * beside the timer, finds the job held, or finds the first press's result.
 * That is what protects a job that has no dispatch claims of its own. A
 * scheduled flow's claims are asked as well, last, because asking arms the
 * flow's trigger for the run that follows.
 *
 * ## The hold always ends
 *
 * Whoever leaves this function without a run going has released it. Once a run
 * goes, the run's end releases it.
 */

import type { JobRunAgainRefusal, JobRunAgainResult, JobRunAgainTarget } from '@objectstack/spec/contracts';
import type { JobEngineLike, JobLoggerLike } from './db-job-adapter.js';
import type { RunHoldAnswer } from './scheduled-fire.js';

const JOB_TABLE = 'sys_job';
const RUN_TABLE = 'sys_job_run';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The last statuses that leave something to repair. `degraded`: a sweep that left failed records behind ends so. */
const TO_REPAIR: ReadonlySet<unknown> = new Set(['failed', 'timeout', 'degraded']);

/** How many of a job's newest runs are read to find the newest finished one. */
const NEWEST_RUNS = 20;

/** A run that was started and that nobody waits for. */
export interface StartedRun {
  /** The run's `sys_job_run` id, once written; rejects when the run could not start. */
  readonly onRecord: Promise<string | undefined>;
  /** Resolves when the run has ended, however it ended. */
  readonly ended: Promise<void>;
}

/** What `DbJobAdapter` lends to {@link runJobAgain}. */
export interface RunAgainParts {
  readonly engine: JobEngineLike;
  readonly logger?: JobLoggerLike;
  /** Whether this server has the job loaded. */
  isLoaded(name: string): boolean;
  /** Keep the job to one run; `undefined` when the timer adapter cannot. */
  hold(name: string): Promise<RunHoldAnswer | undefined>;
  /** Whether the job's own dispatch claims say that its current window was delivered. */
  isDelivered(name: string): Promise<boolean>;
  /** Start the replay; `undefined` when the job is no longer loaded. */
  start(name: string): StartedRun | undefined;
}

type Row = Record<string, any>;

const refused = (
  reason: JobRunAgainRefusal,
  more: Omit<Extract<JobRunAgainResult, { started: false }>, 'started' | 'reason'> = {},
): JobRunAgainResult => ({ started: false, reason, ...more });

const isActive = (job: Row): boolean => job.active === true || job.active === 1;

export async function runJobAgain(parts: RunAgainParts, target: JobRunAgainTarget): Promise<JobRunAgainResult> {
  const { engine } = parts;
  const first = async (object: string, where: Row): Promise<Row | undefined> =>
    (await engine.find(object, { where, limit: 1, context: SYSTEM_CTX }))?.[0];
  let job = 'job' in target ? target.job : undefined;
  const unavailable = (err: unknown): JobRunAgainResult => {
    parts.logger?.warn(`DbJobAdapter: job ${job ? `"${job}"` : 'of a run'} was not run again, nothing was started`, err);
    return refused('unavailable', job ? { job } : {});
  };

  const runId = 'runId' in target ? target.runId : undefined;
  try {
    if (runId !== undefined) {
      const run = await first(RUN_TABLE, { id: runId });
      if (!run) return refused('not_found');
      job = String(run.job_name);
    }
    const row = await first(JOB_TABLE, { name: job });
    if (!row) return refused('not_found', { job });
    if (!isActive(row)) return refused('inactive', { job });
  } catch (err) {
    return unavailable(err);
  }
  const name = job as string;
  if (!parts.isLoaded(name)) return refused('not_loaded', { job });

  const hold = await parts.hold(name);
  if (hold === undefined) return refused('unsupported', { job });
  if (typeof hold === 'string') return refused(hold, { job });

  let run: StartedRun | undefined;
  try {
    const refusal = await whyNotNow(parts, name, runId, first);
    if (refusal) {
      await hold.release();
      return refusal;
    }
    run = parts.start(name);
    if (!run) {
      await hold.release();
      return refused('not_loaded', { job });
    }
    const id = await run.onRecord;
    void run.ended.then(() => hold.release());
    return { started: true, job: name, ...(id ? { runId: id } : {}) };
  } catch (err) {
    await run?.ended;
    await hold.release();
    return unavailable(err);
  }
}

/** Read while the job is held: why there is nothing to run now, or `undefined`. */
async function whyNotNow(
  parts: RunAgainParts,
  job: string,
  runId: string | undefined,
  first: (object: string, where: Row) => Promise<Row | undefined>,
): Promise<JobRunAgainResult | undefined> {
  if (runId !== undefined) {
    const runs: Row[] = await parts.engine.find(RUN_TABLE, {
      where: { job_name: job },
      orderBy: [{ field: 'started_at', order: 'desc' }, { field: 'attempt', order: 'desc' }],
      limit: NEWEST_RUNS,
      context: SYSTEM_CTX,
    });
    // A run cut off by a crash stays `running` for good and says nothing.
    const newest = (runs ?? []).find((run) => run.status !== 'running');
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
  if (await parts.isDelivered(job)) return refused('already_delivered', { job });
  return undefined;
}
