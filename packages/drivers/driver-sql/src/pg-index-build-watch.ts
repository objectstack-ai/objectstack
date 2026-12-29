// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46946: what a concurrent index build is doing, asked of PostgreSQL while it
 * runs, and how much of the start's time it may keep for itself.
 *
 * The boot builds its missing indexes inside a plugin's `start()`, which the
 * kernel ends after one fixed time. On a large table the build alone takes
 * longer than that, and nothing was wrong. So the time a build is under way is
 * held out of that limit, and only while PostgreSQL shows that it IS under way:
 *
 *   - Once a second a second pooled connection reads the build's own session in
 *     `pg_stat_activity` and `pg_stat_progress_create_index`
 *     ({@link readBuildSample}). An ordinary role may read both for sessions of
 *     its own role, on managed servers too.
 *   - A build moves when it is on a processor, or when what those views say of
 *     it has changed since the last reading: its phase, its counters, what it
 *     waits for. While it moves, its time is held out.
 *   - A build that does not move for {@link STILL_LIMIT_MS} is not held out any
 *     longer, so the start's limit runs again and ends it. The same holds at
 *     once for a session that is idle or gone while this process still waits for
 *     its answer, and for a build that cannot be read (no connection to spare, a
 *     server without the view): then the limit is what it was before.
 *
 * A wait for an older transaction needs no rule of its own here. It has its own
 * bound, the `lock_timeout` the build's session carries, which is far below
 * {@link STILL_LIMIT_MS}.
 *
 * The total is `heldOutMs` on the driver's `concurrentIndexState`, where
 * `ObjectQLPlugin` reads it by that name (`start-limit.ts` in
 * `@objectstack/objectql`).
 */

import type { Knex } from 'knex';

/** How often a running build is read. */
export const SAMPLE_EVERY_MS = 1_000;

/** How long a build may show no movement at all and still count as under way. */
export const STILL_LIMIT_MS = 120_000;

/** How often a long build is reported again. */
const REPORT_EVERY_MS = 30_000;

/** One reading of the session that builds. */
export interface BuildSample {
  /** Everything read that changes when the build moves. */
  signature: string;
  /** The session, or a worker of it, was on a processor when it was read. */
  onCpu: boolean;
  /** Where the build is, in PostgreSQL's words; empty when it reports none. */
  phase: string;
  /** The session the build waits for, in words an operator can act on; `null` when it waits for none. */
  waitsFor: string | null;
  /** That session's process id, so one wait is reported once; `null` with `waitsFor`, or when it has none. */
  blocker: number | null;
}

/**
 * How much time the builds of one driver were under way. Plain arithmetic over
 * the times it is handed; it reads no clock of its own but in `heldOutMs()`.
 * The builds of a sync run one after another, so there is one run at a time.
 */
export class IndexBuildClock {
  private total = 0;
  /** When the running build was last read, or began; `null` when none runs. */
  private readAt: number | null = null;
  private movedAt = 0;
  private signature = '';
  private underWay = false;

  constructor(private readonly stillLimitMs = STILL_LIMIT_MS) {}

  begin(now: number): void {
    this.readAt = now;
    this.movedAt = now;
    this.signature = '';
    this.underWay = true;
  }

  /** What was read at `now`; `null` when the session is idle, gone or could not be read. */
  sample(now: number, read: Pick<BuildSample, 'signature' | 'onCpu'> | null): void {
    if (this.readAt === null) return;
    if (read && (read.onCpu || read.signature !== this.signature)) {
      this.movedAt = now;
      this.signature = read.signature;
    }
    this.underWay = read !== null && now - this.movedAt < this.stillLimitMs;
    if (this.underWay) this.total += Math.max(0, now - this.readAt);
    this.readAt = now;
  }

  end(now: number): void {
    this.total += this.sinceLastReading(now);
    this.readAt = null;
  }

  /** The time held out so far, the piece since the last reading included. */
  heldOutMs = (now: number = Date.now()): number => this.total + this.sinceLastReading(now);

  /** Not read yet, so taken on trust, and for no more than two readings' time. */
  private sinceLastReading(now: number): number {
    if (this.readAt === null || !this.underWay) return 0;
    return Math.min(Math.max(0, now - this.readAt), 2 * SAMPLE_EVERY_MS);
  }
}

type Run = (sql: string, bindings?: readonly unknown[]) => Promise<unknown>;

// `pg_blocking_pids` stops the server's lock manager for a moment. Inside `array(select …)` it is an InitPlan,
// asked once a reading and only for a build that waits; written plainly it is asked once per session.
const SAMPLE_SQL = `
  select a.wait_event_type, a.wait_event, p.phase, p.blocks_done, p.tuples_done, p.lockers_done,
         (select count(*) from pg_stat_activity w
           where (w.pid = a.pid or w.leader_pid = a.pid) and w.state = 'active' and w.wait_event is null) as on_cpu,
         b.pid as blocker, b.application_name, floor(extract(epoch from now() - b.xact_start)) as open_s
    from pg_stat_activity a
    left join pg_stat_progress_create_index p on p.pid = a.pid
    left join lateral (
      select s.pid, s.application_name, s.xact_start from pg_stat_activity s
       where a.wait_event_type = 'Lock' and s.pid = any (array(select unnest(pg_blocking_pids(a.pid))))
       order by s.xact_start nulls last limit 1) b on true
   where a.pid = ? and a.state = 'active'`;

/**
 * Read the session `pid` once. `null` when it runs no statement. No statement
 * text is read: a session's `query` can hold the values of a caller.
 */
export async function readBuildSample(run: Run, pid: number): Promise<BuildSample | null> {
  const row = ((await run(SAMPLE_SQL, [pid])) as { rows?: Array<Record<string, unknown>> })?.rows?.[0];
  if (!row) return null;
  const phase = String(row.phase ?? '');
  let waitsFor: string | null = null;
  if (row.wait_event_type === 'Lock') {
    waitsFor = 'a transaction that pg_stat_activity does not show (see pg_prepared_xacts)';
    if (row.blocker != null) {
      // Another role's session shows its name, and its transaction's age only
      // to a role that may read it.
      const known = [
        row.application_name ? `application ${JSON.stringify(row.application_name)}` : '',
        row.open_s != null ? `transaction open for ${row.open_s}s` : '',
      ].filter(Boolean);
      waitsFor = `session ${row.blocker}${known.length > 0 ? ` (${known.join(', ')})` : ''}`;
    }
  }
  return {
    signature: JSON.stringify([
      phase, row.blocks_done, row.tuples_done, row.lockers_done, row.wait_event_type, row.wait_event, row.blocker,
    ]),
    onCpu: Number(row.on_cpu) > 0,
    phase,
    waitsFor,
    blocker: row.blocker == null ? null : Number(row.blocker),
  };
}

export interface BuildWatch {
  /** What the build waited for when it was last read; `null` when it did not wait. */
  waitsFor(): string | null;
  /** The build is over: `built` says whether it left an index. */
  stop(built: boolean): void;
}

/**
 * Follow the build of `what` on the session `pid` until `stop`. A build that
 * lasts a second is named in the log, again every {@link REPORT_EVERY_MS}, and
 * each session it waits for is named once.
 *
 * Never fails and never holds the build up: a reading that fails is one the
 * clock does not count, and `stop` does not wait for one still on its way.
 */
export function watchIndexBuild(
  knex: Knex,
  pid: number,
  what: string,
  clock: IndexBuildClock,
  logger: { warn: (msg: string) => void; info?: (msg: string) => void },
): BuildWatch {
  const say = (line: string) => (logger.info ? logger.info(line) : logger.warn(line));
  const startedAt = Date.now();
  const seconds = () => Math.round((Date.now() - startedAt) / 1000);
  let stopped = false;
  let reportedAt: number | null = null;
  let waitsFor: string | null = null;
  let named: number | null | undefined;
  let timer: ReturnType<typeof setTimeout>;
  // Unref'd: following a build is no reason to keep a process alive.
  const readLater = () => {
    timer = setTimeout(read, SAMPLE_EVERY_MS);
    timer.unref?.();
  };

  const read = async (): Promise<void> => {
    if (reportedAt === null) {
      reportedAt = Date.now();
      say(`[sql-driver] building ${what} (CREATE INDEX CONCURRENTLY). The table stays open for writes meanwhile.`);
    }
    let sample: BuildSample | null = null;
    try {
      sample = await readBuildSample((sql, bindings) => knex.raw(sql, bindings as any) as unknown as Promise<unknown>, pid);
    } catch {
      // Not readable here: the time is not held out, and the build goes on.
    }
    if (stopped) return;
    const now = Date.now();
    clock.sample(now, sample);
    waitsFor = sample?.waitsFor ?? null;
    if (sample && waitsFor && sample.blocker !== named) {
      named = sample.blocker;
      logger.warn(
        `[sql-driver] building ${what}: it waits for ${waitsFor}. A concurrent build waits for every transaction ` +
          `older than it, on any table of the database.`,
      );
    } else if (now - reportedAt >= REPORT_EVERY_MS) {
      reportedAt = now;
      say(`[sql-driver] still building ${what} after ${seconds()}s${sample?.phase ? ` (${sample.phase})` : ''}.`);
    }
    readLater();
  };

  clock.begin(startedAt);
  readLater();
  return {
    waitsFor: () => waitsFor,
    stop: (built) => {
      stopped = true;
      clearTimeout(timer);
      clock.end(Date.now());
      if (built && reportedAt !== null) say(`[sql-driver] built ${what} in ${seconds()}s.`);
    },
  };
}
