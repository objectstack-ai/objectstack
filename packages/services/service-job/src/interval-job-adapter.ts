// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IJobService, JobSchedule, JobHandler, JobExecution, JobScheduleOptions, JobRunTrigger } from '@objectstack/spec/contracts';
import { runWithPolicy, JobTimeoutError } from './run-with-policy.js';
import {
  armInterval,
  DEFAULT_SHUTDOWN_DRAIN_MS,
  drainExpiredMessage,
  drainScheduledFires,
  openScheduledFire,
  skippedTickMessage,
  type RunHoldAnswer,
  type ScheduledFire,
  type TimerOptions,
} from './scheduled-fire.js';

/**
 * Internal record for a scheduled job.
 */
interface JobRecord {
  name: string;
  schedule: JobSchedule;
  handler: JobHandler;
  options?: JobScheduleOptions;
  timerId?: ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>;
  /** Stops an interval whose due times count from an earlier start ({@link armInterval}). */
  stopInterval?: () => void;
  executions: JobExecution[];
}

/**
 * Configuration options for IntervalJobAdapter.
 */
export interface IntervalJobAdapterOptions {
  /** Maximum number of execution records to retain per job (default: 100) */
  maxExecutions?: number;
  /**
   * Logger used to surface schedules this adapter cannot execute. A `cron`
   * registration is stored but never fired here, and staying silent about it
   * meant "background automation off" with zero diagnostics: every
   * plugin that registered its jobs before the DbJobAdapter upgrade saw
   * interval jobs run and cron jobs do nothing.
   */
  logger?: { warn(message: string, ...args: unknown[]): void };
  /**
   * How long `destroy()` waits for a scheduled run already in flight before it
   * returns without it, in milliseconds (default 10000). Keep it inside the
   * kernel's `shutdownTimeout`, which every plugin's teardown shares.
   */
  shutdownDrainMs?: number;
}

/**
 * A job registration as originally supplied to {@link IntervalJobAdapter.schedule},
 * exposed so an upgraded adapter can re-schedule it (see JobServicePlugin).
 */
export interface JobRegistration {
  name: string;
  schedule: JobSchedule;
  handler: JobHandler;
  options?: JobScheduleOptions;
}

/**
 * setInterval-based job adapter implementing IJobService.
 *
 * Supports `interval` and `once` schedule types using Node.js timers.
 * `cron` schedules are stored but not actively executed (requires a cron
 * library — see CronJobAdapter skeleton).
 *
 * It keeps nothing past its process, so an interval counts from its own start:
 * restarted more often than the interval, it never ticks. `DbJobAdapter` keeps
 * the first start on the job's row and hands it down (#47454).
 *
 * Suitable for single-process environments, development, and testing.
 */
export class IntervalJobAdapter implements IJobService {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly maxExecutions: number;
  private readonly logger?: IntervalJobAdapterOptions['logger'];
  /** job name → its timer-fired run still in flight, if any (#31811). See {@link IntervalJobAdapter.runScheduled}. */
  private readonly scheduledInFlight = new Map<string, ScheduledFire>();
  private readonly shutdownDrainMs: number;

  constructor(options: IntervalJobAdapterOptions = {}) {
    this.maxExecutions = options.maxExecutions ?? 100;
    this.logger = options.logger;
    this.shutdownDrainMs = options.shutdownDrainMs ?? DEFAULT_SHUTDOWN_DRAIN_MS;
  }

  async schedule(name: string, schedule: JobSchedule, handler: JobHandler, options?: TimerOptions): Promise<void> {
    const record = await this.store(name, schedule, handler, options);

    if (schedule.type === 'interval' && schedule.intervalMs) {
      if (options?.countsFrom !== undefined) {
        record.stopInterval = armInterval(schedule.intervalMs, options.countsFrom, () => { void this.runScheduled(record); });
      } else {
        record.timerId = setInterval(async () => {
          await this.runScheduled(record);
        }, schedule.intervalMs);
      }
    } else if (schedule.type === 'once' && schedule.at) {
      const delay = new Date(schedule.at).getTime() - Date.now();
      if (delay > 0) {
        record.timerId = setTimeout(async () => {
          await this.runScheduled(record);
        }, delay);
      }
    } else if (schedule.type === 'cron') {
      // Stored but NOT executed — this adapter has no cron engine. Loud on
      // purpose: registrations that land here before the DbJobAdapter upgrade
      // are re-delivered by JobServicePlugin, but an adapter that KEEPS them
      // (explicit `adapter: 'interval'`, or no ObjectQL engine) silently ran
      // zero cron jobs.
      this.logger?.warn(
        `IntervalJobAdapter: cron schedule "${name}" registered but will not run — ` +
        'this adapter has no cron engine. Use the db/cron adapter, or an interval schedule.',
      );
    }
  }

  /**
   * Register a job WITHOUT arming a timer — the registry half of
   * {@link IntervalJobAdapter.schedule}, for an owner that runs the SCHEDULED
   * fire somewhere else.
   *
   * `DbJobAdapter` keeps every registration here so `trigger()`, `replay()`,
   * `getExecutions()` and `listJobs()` have one place to look, while the
   * scheduled fire is owned by whichever adapter can leader-elect it. Calling
   * `schedule()` for that would arm a SECOND, unelected timer beside the
   * elected one and run the job twice per tick inside ONE process — strictly
   * worse than the across-replicas duplication the delegation exists to fix
   * (#13686).
   *
   * So the "store it, do not run it" half says so out loud, instead of being
   * inferred from a schedule shape this adapter happens not to arm: that
   * inference is what made `cron` safe to hand down here, and it silently
   * stops holding the moment the delegated type is one this adapter CAN run.
   */
  async register(
    name: string,
    schedule: JobSchedule,
    handler: JobHandler,
    options?: JobScheduleOptions,
  ): Promise<void> {
    await this.store(name, schedule, handler, options);
  }

  /**
   * Replace any registration under `name` and return the fresh record — with
   * no timer on it. Arming, when it happens at all, is `schedule()`'s half.
   */
  private async store(
    name: string,
    schedule: JobSchedule,
    handler: JobHandler,
    options?: JobScheduleOptions,
  ): Promise<JobRecord> {
    // Cancel any existing job with the same name
    await this.cancel(name);
    const record: JobRecord = { name, schedule, handler, options, executions: [] };
    this.jobs.set(name, record);
    return record;
  }

  /**
   * Snapshot of every registration as originally supplied, for handing over to
   * a replacement adapter. Does not mutate this adapter's state — callers
   * migrate with `getRegistrations()` then `destroy()`.
   */
  getRegistrations(): JobRegistration[] {
    return [...this.jobs.values()].map(({ name, schedule, handler, options }) => ({
      name, schedule, handler, options,
    }));
  }

  async cancel(name: string): Promise<void> {
    const record = this.jobs.get(name);
    record?.stopInterval?.();
    if (record?.timerId) {
      clearInterval(record.timerId as ReturnType<typeof setInterval>);
      clearTimeout(record.timerId as ReturnType<typeof setTimeout>);
    }
    this.jobs.delete(name);
  }

  async trigger(name: string, data?: unknown): Promise<void> {
    const record = this.jobs.get(name);
    if (!record) {
      throw new Error(`Job "${name}" not found`);
    }
    await this.executeJob(record, 'manual', data);
  }

  async getExecutions(name: string, limit?: number): Promise<JobExecution[]> {
    const record = this.jobs.get(name);
    if (!record) return [];
    const execs = record.executions;
    return limit ? execs.slice(-limit) : execs;
  }

  async listJobs(): Promise<string[]> {
    return [...this.jobs.keys()];
  }

  /**
   * Stop all active timers, then wait for the scheduled runs still in flight.
   * Call during plugin destroy phase.
   *
   * The kernel destroys plugins in reverse order, so the plugins this one
   * depends on — the driver among them — are destroyed AFTER this returns. A
   * scheduled run handed back still executing therefore meets a released
   * driver: its body fails and its run record cannot be settled. So the
   * timers stop and the registrations go first (a tick racing this finds no
   * job and does not fire), and then this waits for every scheduled fire the
   * in-flight latch holds — for at most `shutdownDrainMs`, so one slow run
   * cannot spend the kernel's whole shutdown budget. A run still going when
   * the bound passes is named in one `warn` and left to finish on its own;
   * `DbJobAdapter` settles its run row before the driver goes.
   *
   * Manual `trigger()` runs are not waited for: their caller awaits them.
   */
  async destroy(): Promise<void> {
    for (const record of this.jobs.values()) {
      record.stopInterval?.();
      if (record.timerId) {
        clearInterval(record.timerId as ReturnType<typeof setInterval>);
        clearTimeout(record.timerId as ReturnType<typeof setTimeout>);
      }
    }
    this.jobs.clear();
    const leftRunning = await drainScheduledFires(this.scheduledInFlight, this.shutdownDrainMs);
    if (leftRunning.length > 0) {
      this.logger?.warn(drainExpiredMessage('IntervalJobAdapter', leftRunning, this.shutdownDrainMs));
    }
  }

  /**
   * A timer-fired run of `record`, skipped while the job's previous timer-fired
   * run is still in flight (#31811) — the same in-process latch, and the same
   * one-line `warn`, as `CronJobAdapter.runScheduled()`. Manual `trigger()`
   * goes straight to `executeJob` and neither checks nor sets it.
   */
  private async runScheduled(record: JobRecord): Promise<void> {
    // A tick of a registration that is gone — cancelled, replaced, or cleared
    // by `destroy()` — starts nothing.
    if (this.jobs.get(record.name) !== record) return;
    const running = this.scheduledInFlight.get(record.name);
    if (running) {
      this.logger?.warn(skippedTickMessage('IntervalJobAdapter', record.name, running));
      return;
    }
    const { fire, finish } = openScheduledFire();
    this.scheduledInFlight.set(record.name, fire);
    try {
      await this.executeJob(record, 'schedule');
    } finally {
      if (this.scheduledInFlight.get(record.name) === fire) this.scheduledInFlight.delete(record.name);
      finish();
    }
  }

  /**
   * Keep `name` to one run that is not a timer's (#45722): the same latch, held
   * until `release()`. This adapter has no cluster lock, so it covers this
   * process, as it does for the timer. See `CronJobAdapter.holdRun`.
   */
  async holdRun(name: string): Promise<RunHoldAnswer> {
    if (this.scheduledInFlight.has(name)) return 'running';
    const { fire, finish } = openScheduledFire(true);
    this.scheduledInFlight.set(name, fire);
    return {
      release: async () => {
        if (this.scheduledInFlight.get(name) === fire) this.scheduledInFlight.delete(name);
        finish();
      },
    };
  }

  private async executeJob(record: JobRecord, trigger: JobRunTrigger, data?: unknown): Promise<void> {
    const execution: JobExecution = {
      jobId: record.name,
      status: 'running',
      startedAt: new Date().toISOString(),
    };

    const startMs = Date.now();
    try {
      // [ADR-0153 D7] The handler is told why this run started.
      const outcome = await runWithPolicy(record.name, () => record.handler({ jobId: record.name, data, trigger }), record.options);
      // #5548 — a handler that resolves `{ outcome: 'degraded' }` ran to
      // completion without doing its work. Recording that as `success` here
      // would put the in-memory execution history (what `getExecutions()`
      // returns, including `DbJobAdapter`'s, which delegates to this adapter)
      // at odds with the `sys_job_run` row the DB adapter writes for the very
      // same run. Not a failure: `status` moves, nothing else does.
      if (outcome && outcome.outcome === 'degraded') {
        execution.status = 'degraded';
        execution.error = outcome.reason;
      } else {
        execution.status = 'success';
      }
    } catch (err) {
      execution.status = err instanceof JobTimeoutError ? 'timeout' : 'failed';
      execution.error = err instanceof Error ? err.message : String(err);
    } finally {
      execution.completedAt = new Date().toISOString();
      execution.durationMs = Date.now() - startMs;

      record.executions.push(execution);
      // Trim old executions
      if (record.executions.length > this.maxExecutions) {
        record.executions.splice(0, record.executions.length - this.maxExecutions);
      }
    }
  }
}
