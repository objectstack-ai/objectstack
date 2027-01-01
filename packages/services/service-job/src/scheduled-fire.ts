// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { JobScheduleOptions } from '@objectstack/spec/contracts';

/**
 * What {@link DbJobAdapter} hands the timer adapters beside a job's own
 * options. `countsFrom` (epoch ms) is the start an interval's due times count
 * from. Absent, the timer adapter knows no earlier start than its own.
 */
export interface TimerOptions extends JobScheduleOptions {
  readonly countsFrom?: number;
}

/** The longest delay a Node.js timer holds; a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * [#47531] Call `fire` once, at `due` (epoch ms); answers the function that
 * stops it. A wait longer than one timer can hold is taken in parts.
 *
 * It is never early. A timer can wake a moment before the clock reads the due
 * time, and a scheduled flow's dispatch key, taken from the clock, would then
 * name the window before. It waits out the rest instead.
 *
 * The timer does not keep the process running, unless `keepsProcess` is set.
 */
export function armAt(due: number, fire: () => void, keepsProcess = false): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (): void => {
    timer = setTimeout(() => {
      if (Date.now() < due) wait();
      else fire();
    }, Math.min(Math.max(0, due - Date.now()), MAX_TIMER_MS));
    if (!keepsProcess) (timer as { unref?: () => void }).unref?.();
  };
  wait();
  return () => clearTimeout(timer);
}

/**
 * [#47454] Tick at `countsFrom` plus one interval, plus two, and so on; answers
 * the function that stops it. The due times are fixed, so a restart, a run
 * started by hand and a second server move none of them. One that passed before
 * this call is not ticked: a start runs nothing by itself.
 * Each wait is {@link armAt}'s.
 */
export function armInterval(
  intervalMs: number,
  countsFrom: number,
  tick: () => void,
  keepsProcess = false,
): () => void {
  let stop: () => void;
  const dueAfter = (ms: number) =>
    countsFrom + Math.max(1, Math.floor((ms - countsFrom) / intervalMs) + 1) * intervalMs;
  const arm = (due: number): void => {
    stop = armAt(due, () => {
      // The next one is armed first, so a tick that cancels the job stops it.
      arm(dueAfter(Math.max(Date.now(), due)));
      tick();
    }, keepsProcess);
  };
  arm(dueAfter(Date.now()));
  return () => stop();
}

/**
 * A scheduled fire still running: when it started, for the skipped-tick
 * warning, and the promise that settles when it ends, for the shutdown drain.
 */
export interface ScheduledFire {
  readonly startedAt: string;
  /** Resolves once the fire has settled, however it ended. Never rejects. */
  readonly settled: Promise<void>;
  /** Set for a {@link RunHoldAnswer | hold}: the job is kept for a run that is not a timer's. */
  readonly held?: true;
}

/**
 * What a timer adapter's `holdRun()` answers: the hold, or why there is none.
 * While it is held the job starts no scheduled run and no second hold. The
 * holder releases it when its run has ended; `release()` never rejects.
 */
export type RunHoldAnswer = { release(): Promise<void> } | 'running' | 'unavailable';

/**
 * How long a timer adapter's `destroy()` waits, by default, for the scheduled
 * fires it holds in flight before it returns without them.
 *
 * It has to sit well inside the kernel's whole shutdown budget
 * (`ObjectKernelConfig.shutdownTimeout`, 60 s by default in
 * `@objectstack/core`), which every plugin's `destroy()` shares — the job
 * plugin's wait must leave the rest of the teardown room to run.
 */
export const DEFAULT_SHUTDOWN_DRAIN_MS = 10_000;

/**
 * Open a scheduled fire: the record the in-flight latch holds, and the
 * function that marks it settled. The caller sets the record before its first
 * `await` and calls `finish()` in a `finally`.
 */
export function openScheduledFire(held?: true): { fire: ScheduledFire; finish: () => void } {
  let finish!: () => void;
  const settled = new Promise<void>((resolve) => { finish = resolve; });
  return { fire: { startedAt: new Date().toISOString(), settled, ...(held ? { held } : {}) }, finish };
}

/**
 * Wait for every fire in `inFlight` to settle, for at most `boundMs`. Answers
 * the names of the jobs whose fire was still running when the bound passed —
 * empty when everything settled in time.
 *
 * The bound's timer is cleared the moment the wait is decided and is not
 * `unref`'d while it runs, so it neither outlives the drain nor lets the
 * process exit in the middle of one.
 */
export async function drainScheduledFires(
  inFlight: ReadonlyMap<string, ScheduledFire>,
  boundMs: number,
): Promise<string[]> {
  const pending = [...inFlight.entries()];
  if (pending.length === 0) return [];
  const done = new Set<string>();
  const all = Promise.all(pending.map(([name, fire]) => fire.settled.then(() => { done.add(name); })));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, boundMs)); });
  try {
    await Promise.race([all, bound]);
  } finally {
    clearTimeout(timer);
  }
  return pending.map(([name]) => name).filter((name) => !done.has(name));
}

/**
 * The one line a drain that ran out of time leaves: which jobs it returned
 * without, and what that means for them.
 */
export function drainExpiredMessage(adapter: string, names: readonly string[], boundMs: number): string {
  const jobs = names.map((n) => `"${n}"`).join(', ');
  return (
    `${adapter}: shutdown stopped waiting for the run of ${jobs} after ${boundMs} ms; ` +
    'it is still executing and will run on without its kernel, so whatever it writes after this may fail.'
  );
}

/**
 * The one line a skipped tick leaves (#31811): which job, and which run of it
 * is still in flight, or since when the job is held (#45722). Shared by both
 * timer adapters so the two spell it alike.
 */
export function skippedTickMessage(adapter: string, name: string, running: ScheduledFire): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(running.startedAt).getTime()) / 1000));
  if (running.held) {
    return (
      `${adapter}: scheduled fire of "${name}" skipped — since ${running.startedAt} (${seconds} s ago) this node ` +
      'keeps the job for a request to run it again. The next tick tries again.'
    );
  }
  return (
    `${adapter}: scheduled fire of "${name}" skipped — its run started at ${running.startedAt} ` +
    `(${seconds} s ago) is still in flight on this node. The next tick tries again.`
  );
}
