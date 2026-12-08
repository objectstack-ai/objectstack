// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Reading a run's step log: the run statuses the door tells apart, where a
// terminal run stopped ({@link stopOf}) and which steps it logged after its end
// ({@link loggedAfterEnd}), the bounds on what one judgement of an approval
// reads and on the history the engine keeps, whether a log was cut
// ({@link stepLogCut}), and the child runs a log or a parked run's correlation
// names. A leaf module: it imports nothing from `../approval-service.ts`, which
// re-exports every name here it exported before.

import type { RunsRead, stoodState } from './runs-read.js';

/** The run statuses a run reports while it is being advanced, or is about to be. */
export const ADVANCING_RUN_STATUSES: ReadonlySet<string> = new Set(['pending', 'running', 'retrying']);

/**
 * [ADR-0162 Execution item 8] The terminal statuses of a run that reached an
 * `end` the flow declares: `completed`, and `refused` (an `end` with
 * `outcome: 'refused'`, a successful evaluation that said no). Such a run
 * stopped nowhere between two steps, so the door reads it as finished, a
 * failure it routed on the way apart. An `end` logs no step of its own, so
 * the last step of a refused run is the node before it, often the approval
 * that was just decided, and must not be read as where the run stopped.
 */
export const REACHED_AN_END: ReadonlySet<string> = new Set(['completed', 'refused']);

/**
 * [ADR-0162 Execution item 8] Where a terminal run stopped, read off its step
 * log: the last step at the top level of the run (one that ran in no
 * `loop`, `parallel` or `try_catch` region), else the last step. An
 * unrouted failure is the last step a run logs, and a run that was cancelled,
 * failed by a child's failure or settled as unresumable logs nothing after
 * the node it stood on, so the last step names that node; an earlier failure
 * that the flow routed on is not where the run stopped. That sentence rests
 * on the engine writing such a run from its suspension as it was at the
 * pause: a durable store copies the run as it saves it, and a suspension held
 * in memory is copied at the pause too (#38988). Steps another branch of a
 * fan-out logged during the pause are in the run's live log, never in the one
 * it ends with. Two failures log no step for the node the run died on: the
 * engine's re-entry guard, and a suspension refused inside a region. There
 * the last step logged is the node before it, and the run is placed by that
 * node. `undefined` for a run that reached an `end` ({@link REACHED_AN_END}).
 *
 * [#38691] "The last step" is a convention of log order, and a top-level
 * fan-out breaks it: the engine runs a node's unconditional out-edges
 * together, and when one branch fails, the others are not stopped and go on
 * appending their steps to the run's log after the run has ended. So the
 * steps read here are those the run logged by its end, `endedAt` (its
 * `completedAt`; {@link loggedAfterEnd}); a step completed after it is
 * another branch's, and never where the run stood. A late step is left out
 * wherever it sits in the log, and where every step is late (which one clock
 * does not produce: see {@link loggedAfterEnd}) the whole log is read, so the
 * run is still placed. {@link childRunsOf} leaves late steps out the same way
 * and has no such fallback: there a log of late steps only passes no step,
 * which errs toward undetermined.
 */
export function stopOf(
  log: ReadonlyArray<{ nodeId?: unknown; parentNodeId?: unknown; completedAt?: unknown }>,
  status: string,
  endedAt?: unknown,
): string | undefined {
  if (REACHED_AN_END.has(status)) return undefined;
  const ended = instantOf(endedAt);
  const inRun = log.filter((s) => !loggedAfterEnd(s, ended));
  const read = inRun.length > 0 ? inRun : log;
  const last = [...read].reverse().find((s) => !s?.parentNodeId) ?? read[read.length - 1];
  return last && typeof last.nodeId === 'string' ? last.nodeId : undefined;
}

/**
 * [#38691] Whether `step` of a terminal run was completed after the run had
 * ended at `ended` (its `completedAt`, as an instant): a branch of a
 * top-level fan-out that the engine did not stop when another branch failed
 * (see {@link stopOf}). Strictly after: a step completed within the same
 * millisecond as the run is read as the run's, as every step was before, and
 * a run or step with no readable instant has nothing logged after its end.
 *
 * [#38988] It assumes both instants come from one clock that does not step
 * back: each is the `new Date()` of the process that wrote it. A step the run
 * really logged reads as late only when the wall clock steps back between the
 * step and the run's end, or when another process writes the end (a cancel, a
 * child's failure or an unresumable settle of a run another instance parked)
 * with a clock behind by more than the run was parked. Then the readers
 * place the run at an earlier node and pass fewer steps, toward undetermined.
 * The plugin relies on the same clock where it compares a run's end with when
 * a request opened.
 */
export function loggedAfterEnd(step: { completedAt?: unknown } | null | undefined, ended: number): boolean {
  const at = instantOf(step?.completedAt);
  return Number.isFinite(ended) && Number.isFinite(at) && at > ended;
}

/** [ADR-0162 Execution item 8] One step of a run's log, as the door reads it. */
export type RunStepRead = {
  nodeId?: unknown; nodeType?: unknown; status?: unknown; parentNodeId?: unknown; startedAt?: unknown; completedAt?: unknown;
  childRunIds?: unknown; childRunIdsTruncated?: unknown;
};

/**
 * [ADR-0162 Execution item 8] How many runs one judgement of an approval
 * reads, at most, beside those it kept as ended and does not read again. It
 * is also how many runs each list of the kept reading holds
 * ({@link RunsRead}).
 *
 * A tree of more runs is read over several judgements, each reading on from
 * what the approval kept. Within the age bound such a judgement answers that
 * it cannot tell, and the approval keeps its mark. Past the bound it answers
 * so only while it keeps a run the approval had not kept; the judgement that
 * keeps none cannot finish the tree, and the approval is placed by the step
 * last decided, as a tree the judgement before it met too
 * ({@link RECONCILER_AGE_BOUND_MS}; S11 of contract review 7266979193). The
 * kept list only grows and holds this many runs, so the judgements that
 * read on are numbered: at most this many passes of the reconciler.
 *
 * The tree it does not finish is placed without being finished, which is
 * the cost the seat accepted with that rule (L1 7269166540). It is not only
 * a tree of more runs than the two kept lists hold: the walk reads the runs
 * it starts from before the runs below them, so a `map` of 199 items that
 * each call a `subflow`, about 399 runs, is already one no reading finishes
 * (N26 of delta review 7269135624). And the placement follows from the
 * flow's shape, so an approval submitted again on the same flow meets the
 * same end (N27 of that review).
 *
 * It is also how many child runs the engine names on one step before it
 * marks the step (`childRunIdsTruncated`); the suite ties the two on a real
 * run (N21 of that review), for which it is exported from this module.
 */
export const MAX_RUNS_READ_PER_APPROVAL = 200;

/**
 * [ADR-0162 Execution item 8] How long an approval's marks stand before the
 * reconciler reads a run in one of six states as stopped. It is measured
 * from the marks: every mark of the approval has stood this long. Within it
 * nothing is written for any of the six states it governs, at the
 * approval's last step as at any other (ruling 3 on #37767).
 *
 * Past it, a state says the run has stopped only where two judgements in a
 * row read it, for the same run (S14 of delta review 7269135624;
 * {@link stoodState}). The hour is counted from the marks and not from the
 * run's last movement, so an approval that waits longer than the hour
 * between two steps by design (a `wait` node, a batch over records whose
 * items are approved one by one, a child parked outside the set) is past
 * the bound from the first instant of every later resume; and a run the
 * engine is resuming reads as paused with its pause gone, or as a run with
 * no row. Only an approval that holds nothing back can wait so: the check
 * at its opening refuses each of the three between two steps of an approval
 * whose object closes on the step's field (ADR-0162 D5, condition 5), so a
 * placement inside such a passage ends a hold early and writes nothing
 * (N31 of delta review 7270552441). That state clears within the passage,
 * and the one a dead process left is read again by the next judgement. The
 * judgement that reads a state for the first time answers that it cannot
 * tell, and keeps what it read; a judgement within the bound keeps it too,
 * so an approval that was read within the hour is placed by the first
 * judgement past it. The six:
 *
 *  - a run that reports paused while its pause is gone has stopped at the
 *    last step it logged;
 *  - a run parked at a `subflow` or a `map` whose child run has ended, has
 *    no row, or will not go on itself, has stopped at that node. An item
 *    run of a `map` that carries another record is such a child once it is
 *    in a terminal status (S12 of contract review 7266979193);
 *  - a run with no row that no run the plugin read speaks for,
 *  - a run whose step log does not name every child run it started
 *    ({@link stepLogCut}; seat ruling 7258590209),
 *  - a tree of more runs than one judgement reads, once a judgement keeps
 *    no run the approval had not kept ({@link MAX_RUNS_READ_PER_APPROVAL};
 *    S11 of that review: the runs it does not get to are runs the plugin
 *    never read, and the cost is the one ruling 7258590209 accepted for a
 *    truncated step), and
 *  - the latest request's own run still parked at the step its decision was
 *    recorded on, have each stopped at the step last decided (rulings A3 and
 *    B2 on #37767, one rule).
 *
 * One hour: far past any passage a live process completes (a passage is the
 * work between a decision and the next step, run in the same call), and
 * short enough that a record a dead process left held is released the same
 * working session. A passage that begins after the hour is what the second
 * reading is for. Two judgements in a row that each fall inside a passage
 * of the same run, one passage or two, still read it as stopped: the sweep
 * clock sets how far apart two passes of one process are, and nothing sets
 * it for two processes or for a pass at boot.
 */
export const RECONCILER_AGE_BOUND_MS = 60 * 60 * 1000;

/**
 * How many steps the engine keeps of a terminal run's log before the history
 * row bounds it by bytes (its `MAX_PERSISTED_HISTORY_STEPS`). Only read by
 * {@link stepLogCut}: were the engine to keep fewer, more logs would read as
 * cut, which is the safe side. Were it to keep more, a row cut to a length
 * between the two numbers would compare as whole, so the suite pins this
 * number to the engine's (N21 of contract review 7266979193), for which it
 * is exported from this module.
 */
export const HISTORY_STEPS_KEPT = 200;

/**
 * [ADR-0162 Execution item 8; seat ruling 7258590209 on M5 of review record
 * 7258563513] Why a run's step log does not name every child run its steps
 * started, or `undefined` where it does. Such a log cannot be judged from:
 * the runs it leaves out are not read, and it does not speak for the runs
 * it does name.
 *
 *  - A step carries `childRunIdsTruncated`: its links to child runs were
 *    shed. Its execution started more child runs than the 200 the engine
 *    names on a step, or the history row shed the step's list to fit its
 *    size.
 *  - The history row of a run in a terminal status keeps fewer steps than
 *    the run logged. The row bounds the log by bytes: over the bound it
 *    keeps a tail of it, or stores none. The run's summary is folded before
 *    that, and counts one execution or one skip for every step logged, so
 *    the two are compared. A log of more steps than the engine keeps
 *    ({@link HISTORY_STEPS_KEPT}) is compared with that number: the engine's
 *    own compaction of a long log is not a cut of the row. A summary that
 *    is absent, or that dropped its per-node detail, gives nothing to
 *    compare, and the log is read as cut.
 *
 * [Ruling 7268216330 on #37767, its question q1: as built] The mark is the
 * only one the engine leaves. A log that loses whole steps carries none:
 * the engine's compaction of a log of more than {@link HISTORY_STEPS_KEPT}
 * steps, the row's halving over its size cap, a row stored as null. The
 * plugin reads what the log kept. The second case above tells a halved row
 * and a null row from the summary; a compacted log gives nothing to tell it
 * by, and a child run named only by a step the compaction dropped reads as
 * one the run went past. That is a stated limit of this release.
 *
 * A run that has not ended is read from its pause, whose step log is not
 * bounded, so only the mark applies to it.
 */
export function stepLogCut(
  run: { summary?: { nodes?: ReadonlyArray<{ runs?: unknown; skipped?: unknown }>; detailOmitted?: unknown } | null },
  steps: readonly RunStepRead[],
  terminal: boolean,
): string | undefined {
  const marked = steps.find((s) => s?.childRunIdsTruncated === true);
  if (marked) return `its step '${String(marked.nodeId)}' started more child runs than it names`;
  if (!terminal) return undefined;
  const nodes = run.summary?.detailOmitted ? undefined : run.summary?.nodes;
  if (!Array.isArray(nodes)) return 'its summary does not say how many steps it logged';
  let logged = 0;
  for (const n of nodes) logged += (Number(n?.runs) || 0) + (Number(n?.skipped) || 0);
  return steps.length < Math.min(logged, HISTORY_STEPS_KEPT)
    ? `its history keeps ${steps.length} of the ${logged} steps it logged`
    : undefined;
}

/**
 * [ADR-0162 Execution item 8] A child run a step names, whether a `map` step
 * started it, and whether the run that names it went on past that step
 * (`passed`, {@link childRunsOf}).
 */
export interface ChildRunRef {
  readonly id: string;
  readonly item: boolean;
  readonly passed: boolean;
}

/**
 * [ADR-0162 Execution item 8] The child runs a run's steps name
 * (`childRunIds`), to read next: every child of a `subflow` step, and every
 * item run of a `map` step, which the walk reads to tell whether it carries
 * another record (an item that is a record carries an approval of its own).
 *
 * `passed` (the seat's reading 7257555103 of ruling A3): the run went on
 * past the step that names the child. The step succeeded, and the run
 * reached an end of its flow (`reachedAnEnd`) or logged a later step by the
 * time it ended. The engine logs one step for each visit of a node, a visit
 * that paused and was resumed included, and by convention a run stands at
 * the last step it logged (as {@link stopOf} reads it), so a later step says
 * the visit is over and every child of it has ended. The convention is one of
 * log order: in a top-level fan-out a later step can be another branch's, so
 * a step a terminal run completed after its end, `endedAt`, is no later step
 * ({@link loggedAfterEnd}, #38691). Nor is such a step passed itself, on a
 * run that reached an end included (#38988): an `end` that refuses unwinds
 * the fan-out as a failure does, and the other branches go on, so the end the
 * run reached says nothing of a step completed after it. Two things are never
 * passed:
 *
 *  - the latest visit of the node a paused run is parked at (`parkedAt`),
 *    whatever was logged after it: a step on another branch of the flow can
 *    be logged after the visit that parked the run;
 *  - a step that failed, also where the flow routed its failure and went on
 *    (the maintainer's pin on that reading): what such a run did after the
 *    step says nothing of the child.
 *
 * And a log that is cut ({@link stepLogCut}, `speaks` false) passes none:
 * it does not speak for the runs it names.
 */
export function childRunsOf(
  steps: readonly RunStepRead[], reachedAnEnd: boolean, parkedAt?: string, speaks = true, endedAt?: unknown,
): ChildRunRef[] {
  const out: ChildRunRef[] = [];
  const parkedVisit = parkedAt === undefined ? -1 : steps.map((s) => s?.nodeId).lastIndexOf(parkedAt);
  const ended = instantOf(endedAt);
  let lastInRun = steps.length - 1;
  while (lastInRun >= 0 && loggedAfterEnd(steps[lastInRun], ended)) lastInRun -= 1;
  steps.forEach((s, i) => {
    if (!Array.isArray(s?.childRunIds)) return;
    const passed = speaks && s.status === 'success' && i !== parkedVisit && !loggedAfterEnd(s, ended)
      && (reachedAnEnd || i < lastInRun);
    for (const id of s.childRunIds) {
      if (typeof id !== 'string' || !id) continue;
      out.push({ id, item: s.nodeType === 'map', passed });
    }
  });
  return out;
}

/** [ADR-0162 Execution item 8] The child run a parked `subflow` or `map` waits on, from its correlation. */
export function childOfCorrelation(correlation: string): string | undefined {
  for (const prefix of ['subflow:', 'map:']) {
    if (correlation.startsWith(prefix)) return correlation.slice(prefix.length) || undefined;
  }
  return undefined;
}

/** The instant of an ISO date, or `NaN`. */
export function instantOf(v: unknown): number {
  return v == null || v === '' ? NaN : new Date(v as string).getTime();
}
