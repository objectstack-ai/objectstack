// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Many like runs, one of them working at a time: while it waits for something
 * outside this server, the next one goes on.
 *
 * A bulk write starts one flow run a row, and the write waits for all of them.
 * One after another, 55 rows and a call of one second took a minute. All at
 * once is no answer: a flow that reads a number, adds to it and writes it back
 * loses what the others added in between. So the runs share one turn. A run
 * holds it while it works, gives it up for the time it waits for an outside
 * answer ({@link waitOutside}), and takes it back before it goes on. Runs that
 * wait for nothing outside run in the order and in the time they always did.
 *
 * What the turn does not give: a value read before an outside call may have been
 * changed by another run when the answer arrives.
 *
 * Who does what:
 *
 *  - whoever has the runs hands them to {@link runInTurns};
 *  - whoever makes an outside call wraps it in {@link waitOutside};
 *  - whoever holds a transaction around such a call keeps the turn ({@link keepTurn});
 *  - whoever starts several parts of one run at once, or stops waiting for a
 *    part, starts them through {@link forkTurn}: the run gives its turn up only
 *    while every part of it waits outside;
 *  - whoever limits the time of a part starts it through {@link withTimeLimit}: the
 *    time it stands in line for the turn is not its own, and does not count.
 *
 * Outside {@link runInTurns} the others do nothing but call what they are given.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/** The turn of one group: who has it, and who is next. */
class Turn {
  private taken = false;
  private readonly line: Array<() => void> = [];

  async take(): Promise<void> {
    if (!this.taken) {
      this.taken = true;
      return;
    }
    await new Promise<void>((next) => this.line.push(next));
  }

  pass(): void {
    const next = this.line.shift();
    if (next) next();
    else this.taken = false;
  }
}

/** One lane's claim on the turn, shared by the parts of the run it is at. It has the turn while a part of it works. */
class Claim {
  private working = 0;
  private granted: Promise<void> = Promise.resolve();
  private has = false;
  private over = false;
  /** The time limits that run on parts of this run. */
  readonly clocks = new Set<Clock>();

  constructor(private readonly turn: Turn) {}

  /** One more part works. Resolves once the claim has the turn. */
  async start(): Promise<void> {
    if (this.over) return;
    if (this.working++ === 0) {
      this.granted = this.turn.take().then(() => {
        this.has = true;
        // A part nobody waits for any more asked for the turn of a run that is over.
        if (this.over) this.giveUp();
      });
    }
    await this.granted;
  }

  /** `count` parts more work, beside one that does. */
  add(count: number): void {
    this.working += count;
  }

  /** One part less works. */
  stop(): void {
    if (this.over || --this.working > 0) return;
    this.giveUp();
  }

  end(): void {
    this.over = true;
    this.giveUp();
  }

  private giveUp(): void {
    if (!this.has) return;
    this.has = false;
    this.turn.pass();
  }
}

/** A part of a run: `works` while it is counted in its claim, `over` once nobody waits for it. */
interface Part {
  readonly claim: Claim;
  works: boolean;
  over: boolean;
  /** It is ready to go on and waits for the turn. */
  inLine?: boolean;
  /** What it was split into, while it waits for that. */
  forked?: readonly Part[];
}

/** What a part, with all it was split into, is at: `line` when it could go on and only lacks the turn. */
function standing(part: Part): 'busy' | 'line' | 'over' {
  if (part.over) return 'over';
  if (part.inLine) return 'line';
  if (part.works || !part.forked) return 'busy';
  const of = part.forked.map(standing);
  return of.includes('busy') || !of.includes('line') ? 'busy' : 'line';
}

/** A time limit on one part. It stands still while the part stands in line. */
class Clock {
  private left: number;
  private since = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly part: Part, ms: number, private readonly late: () => void) {
    this.left = ms;
    part.claim.clocks.add(this);
    this.look();
  }

  /** Something in the run has changed: go on or stand still. */
  look(): void {
    const inLine = standing(this.part) === 'line';
    if (inLine === (this.timer === undefined)) return;
    if (inLine) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.left -= performance.now() - this.since;
    } else {
      this.since = performance.now();
      this.timer = setTimeout(this.late, Math.max(0, this.left));
    }
  }

  end(): void {
    this.part.claim.clocks.delete(this);
    clearTimeout(this.timer);
  }
}

/** One store per process, on `globalThis`, so an ESM and a CJS copy of this package read the same scope. */
const STORE_KEY = Symbol.for('objectstack.core.runTurns');
const parts = ((globalThis as Record<symbol, unknown>)[STORE_KEY] ??=
  new AsyncLocalStorage<Part>()) as AsyncLocalStorage<Part>;

/** The part the current code is, while it has the turn. */
function workingPart(): Part | undefined {
  const part = parts.getStore();
  return part?.works && !part.over ? part : undefined;
}

/** Nobody waits for `part` any more: it no longer counts, nor does anything it was split into. Called with the turn, so none of them stands in line. */
function leaveBehind(part: Part): void {
  if (part.over) return;
  part.over = true;
  if (part.works) part.claim.stop();
  part.forked?.forEach(leaveBehind);
}

async function goOn(part: Part): Promise<void> {
  if (part.over) return;
  const { claim } = part;
  part.inLine = true;
  for (const clock of claim.clocks) clock.look();
  await claim.start();
  part.inLine = false;
  part.works = true;
  for (const clock of claim.clocks) clock.look();
}

/**
 * Wait for `work`, something outside this server, and let the next run of the
 * group go on until it has answered. What `work` does itself is not kept apart
 * from the other runs, so it is the call and nothing more.
 */
export async function waitOutside<T>(work: () => Promise<T>): Promise<T> {
  const part = workingPart();
  if (!part) return work();
  part.works = false;
  let answer: Promise<T>;
  try {
    answer = work();
  } catch (err) {
    part.works = true;
    throw err;
  }
  part.claim.stop();
  try {
    return await answer;
  } finally {
    await goOn(part);
  }
}

/** Do `body` with no way to give up the turn of the run it is part of: for work that holds what the next run may need, such as a transaction. */
export function keepTurn<T>(body: () => T): T {
  return parts.exit(body);
}

/**
 * Start `tasks`, parts of the current run that go on side by side, and answer
 * what `join` makes of them. `join` may answer before all of them have ended (a
 * time limit, a first failure): the run then goes on with its turn, and a part
 * that is still going no longer counts.
 */
export async function forkTurn<T, R>(
  tasks: ReadonlyArray<() => Promise<T>>,
  join: (going: Array<Promise<T>>) => Promise<R>,
): Promise<R> {
  const part = workingPart();
  if (!part || tasks.length === 0) return join(tasks.map((task) => task()));
  const { claim } = part;
  const forked = tasks.map((): Part => ({ claim, works: true, over: false }));
  let left = forked.length;
  part.works = false;
  part.forked = forked;
  claim.add(forked.length - 1);
  const run = async (task: () => Promise<T>, own: Part): Promise<T> => {
    try {
      return await parts.run(own, task);
    } finally {
      left--;
      if (!own.over) {
        own.over = true;
        // The last one leaves its place to the run, which goes on with it.
        if (left === 0) part.works = true;
        else claim.stop();
        for (const clock of claim.clocks) clock.look();
      }
    }
  };
  try {
    return await join(tasks.map((task, i) => run(task, forked[i])));
  } finally {
    if (!part.works) await goOn(part);
    forked.forEach(leaveBehind);
    part.forked = undefined;
  }
}

/**
 * Do `work`, a part of the current run, and fail with `late()` when it takes
 * longer than `ms`. The time it stands in line does not count: it was ready to go
 * on, and another run had the turn. The time it waits outside does, and so does
 * all the work inside it, the runs of a bulk write of its own included.
 */
export async function withTimeLimit<T>(ms: number, work: () => Promise<T>, late: () => Error): Promise<T> {
  let fail!: () => void;
  const limit = new Promise<never>((_, reject) => { fail = () => reject(late()); });
  if (!workingPart()) {
    const going = work();
    const timer = setTimeout(fail, ms);
    try { return await Promise.race([going, limit]); } finally { clearTimeout(timer); }
  }
  let clock: Clock | undefined;
  const timed = (): Promise<T> => {
    clock = new Clock(parts.getStore()!, ms, fail);
    return work();
  };
  return forkTurn([timed], async (going) => {
    try { return await Promise.race([...going, limit]); } finally { clock?.end(); }
  });
}

/** One run handed to {@link runInTurns}. */
export interface TurnRun {
  /** The runs that take turns: neighbours in the list with the same group. A run without one runs alone. */
  readonly group?: string;
  /** Runs of one group with the same lane (the record they are about) never overlap: the next begins when the one before it has ended. */
  readonly lane?: unknown;
  /** Do the work, as `inTurn(body)`: the body then counts as this run, in whatever async context it is called. */
  run(inTurn: <T>(body: () => T) => T): Promise<void>;
}

const alone = <T>(body: () => T): T => body();

/** Run `runs` and wait for all of them, with at most `limit` lanes of a group begun and not ended. A run handles its own failure: one that throws costs the others nothing. */
export async function runInTurns(runs: readonly TurnRun[], limit: number): Promise<void> {
  for (let from = 0, to = 0; from < runs.length; from = to) {
    const { group } = runs[from];
    const lanes = new Map<unknown, TurnRun[]>();
    do {
      const run = runs[to++];
      const lane = lanes.get(run.lane);
      if (lane) lane.push(run);
      else lanes.set(run.lane, [run]);
    } while (group !== undefined && to < runs.length && runs[to].group === group);
    if (lanes.size > 1) {
      await runLanes([...lanes.values()], limit);
      continue;
    }
    // Nobody to take turns with. An outside call in here still gives up the turn of a run around it.
    for (const run of runs.slice(from, to)) {
      try { await run.run(alone); } catch { /* the run's own outcome */ }
    }
  }
}

async function runLanes(lanes: ReadonlyArray<readonly TurnRun[]>, limit: number): Promise<void> {
  const turn = new Turn();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < lanes.length) {
      const lane = lanes[next++];
      const claim = new Claim(turn);
      let works = false;
      for (const run of lane) {
        const part: Part = { claim, works, over: false };
        if (!works) await goOn(part);
        try { await run.run((body) => parts.run(part, body)); } catch { /* the run's own outcome */ }
        part.over = true;
        works = part.works;
      }
      claim.end();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, lanes.length) }, worker));
}
