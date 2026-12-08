// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-4a] The status-mirror vocabulary and the run step-log
 * readers moved out of `approval-service.ts` into
 * `approval-service/status-mirror.ts` and `approval-service/run-step-log.ts`.
 * These pins drive each moved helper through its own module, and pin that the
 * service file still exports the bounds it exported before, as the same
 * values.
 */

import { describe, expect, it } from 'vitest';
import * as service from './approval-service.js';
import { ABANDONED_SNAPSHOT_KEY } from './lifecycle-hooks.js';
import {
  ABANDONED_APPROVAL_TOPIC,
  ABANDONED_KEY,
  FLOW_NOT_CONTINUED_TOPIC,
  LATER_STEP_NOT_OPENED_KEY,
  MIRRORED_REQUEST_STATUSES,
  REFUSED_MIRROR_TOPIC,
  STATUS_NOT_MIRRORED,
} from './approval-service/status-mirror.js';
import {
  ADVANCING_RUN_STATUSES,
  childOfCorrelation,
  childRunsOf,
  HISTORY_STEPS_KEPT,
  instantOf,
  loggedAfterEnd,
  MAX_RUNS_READ_PER_APPROVAL,
  REACHED_AN_END,
  RECONCILER_AGE_BOUND_MS,
  type RunStepRead,
  stepLogCut,
  stopOf,
} from './approval-service/run-step-log.js';

const END = '2026-01-01T00:00:10.000Z';
const BEFORE = '2026-01-01T00:00:05.000Z';
const AFTER = '2026-01-01T00:00:20.000Z';

describe('approval-service.ts keeps its exports after the move', () => {
  it('re-exports the three bounds with the values they had', () => {
    expect(service.MAX_RUNS_READ_PER_APPROVAL).toBe(MAX_RUNS_READ_PER_APPROVAL);
    expect(service.RECONCILER_AGE_BOUND_MS).toBe(RECONCILER_AGE_BOUND_MS);
    expect(service.HISTORY_STEPS_KEPT).toBe(HISTORY_STEPS_KEPT);
    expect(service.MAX_RUNS_READ_PER_APPROVAL).toBe(200);
    expect(service.RECONCILER_AGE_BOUND_MS).toBe(60 * 60 * 1000);
    expect(service.HISTORY_STEPS_KEPT).toBe(200);
  });
});

describe('status-mirror.ts', () => {
  it('the not-mirrored answer is a symbol no status value can equal', () => {
    expect(typeof STATUS_NOT_MIRRORED).toBe('symbol');
    expect(STATUS_NOT_MIRRORED.description).toBe('status-not-mirrored');
  });

  it('the mirror writes exactly the four approval statuses', () => {
    expect([...MIRRORED_REQUEST_STATUSES].sort()).toEqual(['approved', 'pending', 'rejected', 'returned']);
    expect(MIRRORED_REQUEST_STATUSES.has('cancelled')).toBe(false);
  });

  it('keeps the notice topics and the judgement snapshot keys', () => {
    expect(REFUSED_MIRROR_TOPIC).toBe('approval.status_mirror_refused');
    expect(ABANDONED_APPROVAL_TOPIC).toBe('approval.abandoned');
    expect(FLOW_NOT_CONTINUED_TOPIC).toBe('approval.flow_not_continued');
    expect(ABANDONED_KEY).toBe(ABANDONED_SNAPSHOT_KEY);
    expect(LATER_STEP_NOT_OPENED_KEY).toBe('__laterStepNotOpened');
  });
});

describe('run-step-log.ts: run statuses', () => {
  it('tells the advancing statuses and the statuses that reached an end', () => {
    expect([...ADVANCING_RUN_STATUSES].sort()).toEqual(['pending', 'retrying', 'running']);
    expect([...REACHED_AN_END].sort()).toEqual(['completed', 'refused']);
  });
});

describe('run-step-log.ts: instantOf and loggedAfterEnd', () => {
  it('reads an ISO date as its instant, and nothing as NaN', () => {
    expect(instantOf(END)).toBe(Date.parse(END));
    expect(instantOf(null)).toBeNaN();
    expect(instantOf(undefined)).toBeNaN();
    expect(instantOf('')).toBeNaN();
  });

  it('a step is late only when completed strictly after a readable end', () => {
    const ended = instantOf(END);
    expect(loggedAfterEnd({ completedAt: AFTER }, ended)).toBe(true);
    expect(loggedAfterEnd({ completedAt: END }, ended)).toBe(false);
    expect(loggedAfterEnd({ completedAt: BEFORE }, ended)).toBe(false);
    expect(loggedAfterEnd({}, ended)).toBe(false);
    expect(loggedAfterEnd(null, ended)).toBe(false);
    expect(loggedAfterEnd({ completedAt: AFTER }, NaN)).toBe(false);
  });
});

describe('run-step-log.ts: stopOf', () => {
  it('a run that reached an end stopped nowhere', () => {
    expect(stopOf([{ nodeId: 'a' }], 'completed')).toBeUndefined();
    expect(stopOf([{ nodeId: 'a' }], 'refused')).toBeUndefined();
  });

  it('places a terminal run at its last top-level step, past steps inside a region', () => {
    const log = [{ nodeId: 'a' }, { nodeId: 'loop' }, { nodeId: 'inner', parentNodeId: 'loop' }];
    expect(stopOf(log, 'failed')).toBe('loop');
  });

  it('falls back to the last step when every step sits in a region', () => {
    expect(stopOf([{ nodeId: 'x', parentNodeId: 'p' }, { nodeId: 'y', parentNodeId: 'p' }], 'cancelled')).toBe('y');
  });

  it('leaves out a step another branch logged after the run ended', () => {
    const log = [{ nodeId: 'a', completedAt: BEFORE }, { nodeId: 'late', completedAt: AFTER }];
    expect(stopOf(log, 'failed', END)).toBe('a');
    expect(stopOf(log, 'failed')).toBe('late');
  });

  it('reads the whole log when every step is late', () => {
    expect(stopOf([{ nodeId: 'only', completedAt: AFTER }], 'failed', END)).toBe('only');
  });

  it('answers nothing for an empty log or a step with no node id', () => {
    expect(stopOf([], 'failed')).toBeUndefined();
    expect(stopOf([{ nodeId: 7 }], 'failed')).toBeUndefined();
  });
});

describe('run-step-log.ts: stepLogCut', () => {
  const summary = (runs: number) => ({ nodes: [{ runs, skipped: 0 }] });

  it('a step marked truncated cuts the log, terminal or not', () => {
    const steps: RunStepRead[] = [{ nodeId: 'fan', childRunIdsTruncated: true }];
    expect(stepLogCut({}, steps, false)).toBe("its step 'fan' started more child runs than it names");
    expect(stepLogCut({ summary: summary(1) }, steps, true)).toBe("its step 'fan' started more child runs than it names");
  });

  it('a run that has not ended is cut only by the mark', () => {
    expect(stepLogCut({}, [{ nodeId: 'a' }], false)).toBeUndefined();
  });

  it('a terminal run with no per-node summary reads as cut', () => {
    expect(stepLogCut({}, [{ nodeId: 'a' }], true)).toBe('its summary does not say how many steps it logged');
    expect(stepLogCut({ summary: { nodes: [{ runs: 1 }], detailOmitted: true } }, [{ nodeId: 'a' }], true))
      .toBe('its summary does not say how many steps it logged');
  });

  it('compares the kept steps with the executions and skips the summary counts', () => {
    const steps: RunStepRead[] = [{ nodeId: 'a' }, { nodeId: 'b' }];
    expect(stepLogCut({ summary: { nodes: [{ runs: 1, skipped: 1 }] } }, steps, true)).toBeUndefined();
    expect(stepLogCut({ summary: summary(3) }, steps, true)).toBe('its history keeps 2 of the 3 steps it logged');
  });

  it('counts a skipped step as a logged step, on every node of the summary', () => {
    const steps: RunStepRead[] = [{ nodeId: 'a' }, { nodeId: 'b' }];
    expect(stepLogCut({ summary: { nodes: [{ runs: 1, skipped: 0 }, { runs: 0, skipped: 2 }] } }, steps, true))
      .toBe('its history keeps 2 of the 3 steps it logged');
    expect(stepLogCut({ summary: { nodes: [{ runs: 0, skipped: 2 }] } }, steps, true)).toBeUndefined();
  });

  it("the engine's own compaction past HISTORY_STEPS_KEPT is not a cut", () => {
    const kept: RunStepRead[] = Array.from({ length: HISTORY_STEPS_KEPT }, (_, i) => ({ nodeId: `n${i}` }));
    expect(stepLogCut({ summary: summary(HISTORY_STEPS_KEPT + 50) }, kept, true)).toBeUndefined();
    expect(stepLogCut({ summary: summary(HISTORY_STEPS_KEPT + 50) }, kept.slice(1), true))
      .toBe(`its history keeps ${HISTORY_STEPS_KEPT - 1} of the ${HISTORY_STEPS_KEPT + 50} steps it logged`);
  });
});

describe('run-step-log.ts: childRunsOf', () => {
  it('a successful step the run went past passes its children; a map step marks them as items', () => {
    const steps: RunStepRead[] = [
      { nodeId: 'sub', nodeType: 'subflow', status: 'success', childRunIds: ['c1'] },
      { nodeId: 'fan', nodeType: 'map', status: 'success', childRunIds: ['i1', 'i2'] },
      { nodeId: 'after', status: 'success' },
    ];
    expect(childRunsOf(steps, false)).toEqual([
      { id: 'c1', item: false, passed: true },
      { id: 'i1', item: true, passed: true },
      { id: 'i2', item: true, passed: true },
    ]);
  });

  it('the last step is passed only when the run reached an end', () => {
    const steps: RunStepRead[] = [{ nodeId: 'sub', nodeType: 'subflow', status: 'success', childRunIds: ['c1'] }];
    expect(childRunsOf(steps, false)[0].passed).toBe(false);
    expect(childRunsOf(steps, true)[0].passed).toBe(true);
  });

  it('never passes the visit the run is parked at, a failed step, or a log that does not speak', () => {
    const steps: RunStepRead[] = [
      { nodeId: 'sub', nodeType: 'subflow', status: 'success', childRunIds: ['c1'] },
      { nodeId: 'bad', nodeType: 'subflow', status: 'failed', childRunIds: ['c2'] },
      { nodeId: 'later', status: 'success' },
    ];
    const parked = childRunsOf(steps, false, 'sub');
    expect(parked.find((c) => c.id === 'c1')?.passed).toBe(false);
    expect(parked.find((c) => c.id === 'c2')?.passed).toBe(false);
    expect(childRunsOf(steps, true, undefined, false).every((c) => !c.passed)).toBe(true);
  });

  it('a step completed after the run ended is neither passed nor a later step', () => {
    const steps: RunStepRead[] = [
      { nodeId: 'sub', nodeType: 'subflow', status: 'success', completedAt: BEFORE, childRunIds: ['c1'] },
      { nodeId: 'late', nodeType: 'subflow', status: 'success', completedAt: AFTER, childRunIds: ['c2'] },
    ];
    const read = childRunsOf(steps, false, undefined, true, END);
    expect(read.find((c) => c.id === 'c1')?.passed).toBe(false);
    expect(read.find((c) => c.id === 'c2')?.passed).toBe(false);
    expect(childRunsOf(steps, true, undefined, true, END).find((c) => c.id === 'c2')?.passed).toBe(false);
  });

  it('skips ids that are not non-empty strings and steps that name no children', () => {
    const steps: RunStepRead[] = [
      { nodeId: 'a', status: 'success', childRunIds: ['', 3, 'ok'] },
      { nodeId: 'b', status: 'success', childRunIds: 'nope' },
    ];
    expect(childRunsOf(steps, true).map((c) => c.id)).toEqual(['ok']);
  });
});

describe('run-step-log.ts: childOfCorrelation', () => {
  it('reads the child run a parked subflow or map waits on', () => {
    expect(childOfCorrelation('subflow:run_1')).toBe('run_1');
    expect(childOfCorrelation('map:run_2')).toBe('run_2');
  });

  it('answers nothing for an empty child or another correlation', () => {
    expect(childOfCorrelation('subflow:')).toBeUndefined();
    expect(childOfCorrelation('approval:req_1')).toBeUndefined();
    expect(childOfCorrelation('')).toBeUndefined();
  });
});
