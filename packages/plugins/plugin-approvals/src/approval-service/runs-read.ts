// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// What the plugin keeps of an approval's runs and what one reading of them
// found: the snapshot key and the kept reading ({@link RunsRead}), the states
// that say a run has stopped only once they stand ({@link stoodState}), how a
// kept reading is merged and grown ({@link runsReadOf}, {@link runsReadAfter}),
// and what one run and one approval answered at the door. A leaf module: it
// imports nothing from `../approval-service.ts`, which imports what it reads
// from here.

import { parseJson } from './parse-json.js';
import {
  type ChildRunRef,
  type childRunsOf,
  instantOf,
  MAX_RUNS_READ_PER_APPROVAL,
  type stepLogCut,
} from './run-step-log.js';

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] The key of a request's
 * config snapshot that keeps what the plugin read of its approval's runs, at
 * each door and as each request opens, so that a later judgement does not
 * depend on run histories the automation engine is free to trim.
 */
export const RUNS_READ_KEY = '__runsRead';

/** How many times {@link ApprovalService.keepRunsRead} tries its conditional write. */
export const KEEP_RUNS_READ_ATTEMPTS = 3;

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] What the plugin kept of
 * an approval's runs, in the thin form:
 *
 *  - `ended`: the runs a later judgement does not read again. A run enters
 *    it only once it was read to an end and every child run its steps name
 *    is in it too ({@link keptAsEnded}), so a run kept here never hides a
 *    run that was not read. An end is a terminal status, also for an item
 *    run of a `map` that carries another record, whose steps are not read;
 *    and a run with no row that a run the plugin read went on past
 *    ({@link childRunsOf});
 *  - `open`: the runs read in a terminal status that are not in `ended`
 *    yet, because a child they name was not read to such an end. The next
 *    judgement starts from them as well, so they are read again while their
 *    row lasts; and one whose row is gone by then is not taken as passed,
 *    since nothing can name its children any more;
 *  - `between`: a failure between two steps found in a run that ended, with
 *    its instant, which counts while no later request of the approval
 *    opened after it (an instant it could not read always counts);
 *  - `stood`: the states the last judgement read that say a run has stopped
 *    only once they stand ({@link stoodState}), each with its run. It is
 *    what that one judgement read and no more: the next judgement places a
 *    run only where its state is in this list, and writes its own list in
 *    its place (S14 of delta review 7269135624). It holds at most two
 *    states for each run one judgement reads, and one for the tree.
 *
 * A run that has not ended is not kept: the engine does not trim it, and
 * the walk reaches it again from the runs above it.
 */
export interface RunsRead {
  readonly ended: readonly string[];
  readonly open: readonly string[];
  readonly between?: { readonly why: string; readonly at: string | null };
  readonly stood?: readonly string[];
}

/**
 * [ADR-0162 Execution item 8, S14 of delta review 7269135624] A state of a
 * run that says the run has stopped only once it stands: a judgement past
 * the age bound places it only where the judgement before read the same
 * state for the same run ({@link RunsRead}, `stood`). While the engine
 * advances a run, the run has no pause and has not parked again or ended,
 * so every reader sees it as paused with its pause gone, or as a run with
 * no row; and between a child's end and the resume of the run parked on it,
 * that run is parked on a child that has ended. Each of these is also what
 * a dead process leaves. The first clears within the passage that causes
 * it, and the second stands.
 *
 *  - `pause_gone`: the run reports paused, and no pause of it can be found;
 *  - `on_ended`: the run is parked at a `subflow` or a `map` on the child
 *    `on`, which has ended or has no row;
 *  - `own_node`: the latest request's own run is still parked at the step
 *    its decision was recorded on;
 *  - `cut`: the run's step log does not name every child run it started;
 *  - `no_row`: the run has no row, and no run that was read speaks for it;
 *  - `tree`: the approval's runs number more than one judgement reads (on
 *    the run that carries the record);
 *  - `body`: the run ended without completing, and the flow body it ran
 *    cannot be read, so whether a branch of it was open cannot be told.
 *
 * Spelled with spaces, kind first: it is compared as a whole and never
 * parsed, and it is not of the `<type>:<value>` shape this package keeps for
 * approver addresses.
 */
export function stoodState(kind: 'pause_gone' | 'on_ended' | 'own_node' | 'cut' | 'no_row' | 'tree' | 'body', runId: string, on?: string): string {
  return on === undefined ? `${kind} ${runId}` : `${kind} ${runId} ${on}`;
}

/** What the fan-out judge answers where the run's flow body cannot be read ({@link ApprovalService} `placeApprovalRun`). */
export const BLIND: unique symbol = Symbol('flow body cannot be read');

/**
 * [ruling A3] What the requests of one approval kept of its runs, merged
 * ({@link RUNS_READ_KEY}); `approval` is read oldest first. `stood` is not
 * merged: it is the list on the approval's latest request, where every
 * judgement keeps its reading, and no other. A request that opened since
 * the last judgement carries none, so the states are read anew after it.
 */
export function runsReadOf(approval: readonly any[]): RunsRead {
  const ended = new Set<string>();
  const open = new Set<string>();
  let between: RunsRead['between'];
  let stood: string[] = [];
  const latest = approval[approval.length - 1];
  for (const r of approval) {
    const kept = parseJson<Record<string, unknown>>(r?.node_config_json, {})[RUNS_READ_KEY] as Partial<RunsRead> | undefined;
    if (!kept || typeof kept !== 'object') continue;
    if (r === latest && Array.isArray(kept.stood)) stood = kept.stood.filter((v): v is string => typeof v === 'string' && v !== '');
    for (const id of Array.isArray(kept.ended) ? kept.ended : []) if (typeof id === 'string' && id) ended.add(id);
    for (const id of Array.isArray(kept.open) ? kept.open : []) if (typeof id === 'string' && id) open.add(id);
    const b = kept.between;
    if (b && typeof b === 'object' && typeof b.why === 'string') {
      const at = typeof b.at === 'string' ? b.at : null;
      // The latest kept failure: the one a later opening is least likely to have answered.
      if (!between || !(instantOf(at) <= instantOf(between.at))) between = { why: b.why, at };
    }
  }
  // A run one request kept as open and a later one as ended has ended.
  return {
    ended: [...ended], open: [...open].filter((id) => !ended.has(id)), ...(between ? { between } : {}),
    ...(stood.length > 0 ? { stood } : {}),
  };
}

/** Whether two kept readings say the same, whatever the order of their lists. */
export function sameRunsRead(a: RunsRead, b: RunsRead): boolean {
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && [...x].sort().join('\n') === [...y].sort().join('\n');
  return same(a.ended, b.ended) && same(a.open, b.open) && same(a.stood ?? [], b.stood ?? [])
    && JSON.stringify(a.between ?? null) === JSON.stringify(b.between ?? null);
}

/**
 * [ADR-0162 Execution item 8, M4 of contract review 7257527251] Of the runs
 * one reading found at an end (`over`), those it may keep as ended. A run
 * kept as ended is not read again, and so the child runs its steps name are
 * never reached through it again: it is kept only where every child it
 * names is kept as ended too, in this reading or an earlier one
 * (`settled`). A child whose read threw, a child the reading did not get to
 * (the cap), a child that has not ended and a child with no row that no run
 * went on past each leave the runs above them to be read again.
 */
export function keptAsEnded(
  over: ReadonlySet<string>,
  childrenOf: ReadonlyMap<string, readonly string[]>,
  settled: ReadonlySet<string>,
): Set<string> {
  const keep = new Set(over);
  for (let changed = true; changed;) {
    changed = false;
    for (const id of keep) {
      const children = childrenOf.get(id);
      if (!children || children.some((c) => !keep.has(c) && !settled.has(c))) {
        keep.delete(id);
        changed = true;
      }
    }
  }
  return keep;
}

/**
 * [ADR-0162 Execution item 8] What one reading of an approval's runs found,
 * for {@link runsReadAfter}: the runs read in a terminal status
 * (`terminal`), the item runs of another record that are in a terminal
 * status (`foreign`), the runs with no row (`noRow`), the runs a run that
 * was read went on past (`passed`), the child runs each run that was read
 * names (`childrenOf`), and the states it read that say a run has stopped
 * only once they stand (`stood`, {@link stoodState}).
 */
export interface RunsFound {
  readonly terminal: Set<string>;
  readonly foreign: Set<string>;
  readonly noRow: Set<string>;
  readonly passed: Set<string>;
  readonly childrenOf: Map<string, string[]>;
  readonly stood: Set<string>;
}

export const noRunsFound = (): RunsFound => ({
  terminal: new Set(), foreign: new Set(), noRow: new Set(), passed: new Set(), childrenOf: new Map(), stood: new Set(),
});

/**
 * [the seat's reading 7257555103 of ruling A3] The runs with no row that a
 * run the plugin read speaks for: it went on past the step that names them,
 * so they count as passed at that step. Not one the plugin kept as `open`:
 * it read that run to its end over a child it could not read, and a row
 * that is gone no longer names that child.
 */
export function passedWithNoRow(prior: RunsRead, found: RunsFound): Set<string> {
  const open = new Set(prior.open);
  return new Set([...found.noRow].filter((id) => found.passed.has(id) && !open.has(id)));
}

/**
 * [ADR-0162 Execution item 8, ruling A3 on #37767] The kept reading after
 * one more reading: what was kept before (`prior`) with what this one found.
 * `ended` only grows, by the runs {@link keptAsEnded} allows; `open` is the
 * runs read in a terminal status, now or before, that are not ended.
 *
 * Each of the two lists holds at most {@link MAX_RUNS_READ_PER_APPROVAL}
 * runs. A run left out of `ended` is read again, which costs a read and
 * changes no answer.
 *
 * A reading whose `open` would not fit keeps both lists as they were (N25
 * of delta review 7269135624: this is what the rule does). The runs it read
 * in a terminal status beyond them are then in neither list: they are not
 * kept as open, so one of them whose row is gone by a later reading can be
 * taken as passed where a run that was read went on past it
 * ({@link passedWithNoRow}). The rule does not prevent that. It does not
 * change the answer either, by two facts nothing pins: a list holds as many
 * runs as one judgement reads, and the walk reads the runs it starts from,
 * the `open` runs among them, before the runs below them (the child a
 * parked run waits on excepted). So `open` passes the bound only where the
 * approval already holds nearly that many open runs, and from then on every
 * reading spends its reads on them and cannot finish the tree: the approval
 * is cannot tell and, past the age bound, placed.
 *
 * `stood` is not merged: it is what this reading read ({@link RunsRead}).
 */
export function runsReadAfter(prior: RunsRead, found: RunsFound, between: RunsRead['between']): RunsRead {
  const settled = new Set(prior.ended);
  const gone = passedWithNoRow(prior, found);
  const childrenOf = new Map(found.childrenOf);
  for (const id of [...found.foreign, ...gone]) childrenOf.set(id, []);
  const now = keptAsEnded(new Set([...found.terminal, ...found.foreign, ...gone]), childrenOf, settled);
  const open = [...new Set([...prior.open, ...found.terminal])].filter((id) => !settled.has(id) && !now.has(id));
  const rest = { ...(between ? { between } : {}), ...(found.stood.size > 0 ? { stood: [...found.stood] } : {}) };
  if (open.length > MAX_RUNS_READ_PER_APPROVAL) return { ended: prior.ended, open: prior.open, ...rest };
  const ended = [...prior.ended, ...[...now].filter((id) => !settled.has(id))].slice(0, MAX_RUNS_READ_PER_APPROVAL);
  return { ended, open, ...rest };
}

/**
 * [ADR-0162 Execution item 8] What one run of an approval's tree answered
 * when the door read it (`ApprovalService.readApprovalRun`):
 *
 *  - `undetermined`: it cannot be read or placed now;
 *  - `no_row`: the engine holds no row for it;
 *  - `foreign`: an item run of a `map` that carries another record. Its
 *    steps are an approval of that record and are not read; `over`: it is
 *    in a terminal status, so the batch parked on it has nothing left to
 *    wait for;
 *  - `in_progress`: parked at a node of the set, on nothing the walk reads;
 *  - `waits`: parked at a node of the set (`node`) on a child run (`on`),
 *    which says what this run says (`ApprovalService.waitingRun`);
 *  - `own_node`: the latest request's own run, parked at that request's node;
 *  - `read`: everything else. `over`: it is in a terminal status. `stopped`:
 *    it reports paused at a pause that is gone, past the age bound and as
 *    the judgement before read it ({@link stoodState}), so it will not go
 *    on. `endedWhy`: it ended, or stopped, between two steps.
 *
 * `cut`, on any of the last four: why its step log does not name every
 * child run it started ({@link stepLogCut}).
 */
export type ApprovalRunRead =
  | { answer: 'undetermined'; why: string }
  | { answer: 'no_row' }
  | { answer: 'foreign'; over: boolean }
  | { answer: 'in_progress'; children: ChildRunRef[]; cut?: string }
  | { answer: 'waits'; on: string; item: boolean; node: string; children: ChildRunRef[]; cut?: string }
  | { answer: 'own_node'; flow?: string; children: ChildRunRef[]; cut?: string }
  | { answer: 'read'; over: boolean; stopped?: boolean; endedWhy?: string; endedAt?: string; children: ChildRunRef[]; cut?: string };

/**
 * [ADR-0162 Execution item 8] What the door answered for an approval after it
 * resumed or cancelled one of its runs (`ApprovalService.judgeApprovalAfterDoor`).
 * `unstamped`: the approval was not stamped, and nothing is judged. `judged`:
 * no request of it carries the mark, or a writer that recalled its latest
 * request already wrote what it leaves. `ended`: it ended between two steps
 * and held nothing back, so only the mark was cleared.
 */
export type ApprovalJudgement = 'unstamped' | 'judged' | 'in_progress' | 'undetermined' | 'finished' | 'abandoned' | 'ended';
