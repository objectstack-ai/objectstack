// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38665 step 0a-4b] The kept-runs reading, the between-steps stamp and mark,
 * the status field's declared values and the lenient JSON reading moved out of
 * `approval-service.ts` into `approval-service/runs-read.ts`,
 * `approval-service/between-steps.ts` and `approval-service/parse-json.ts`.
 * These pins drive each moved helper through its own module.
 */

import { describe, expect, it } from 'vitest';
import { parseJson } from './approval-service/parse-json.js';
import {
  type ApprovalJudgement,
  type ApprovalRunRead,
  BLIND,
  KEEP_RUNS_READ_ATTEMPTS,
  keptAsEnded,
  noRunsFound,
  passedWithNoRow,
  RUNS_READ_KEY,
  type RunsFound,
  type RunsRead,
  runsReadAfter,
  runsReadOf,
  sameRunsRead,
  stoodState,
} from './approval-service/runs-read.js';
import {
  abandonedNoteText,
  bodyHoldsNode,
  declaredOptionValues,
  holdsDeclaredValues,
  isMarked,
  refusedMirrorNoteText,
  stampOf,
  standsBetweenSteps,
} from './approval-service/between-steps.js';
import { MAX_RUNS_READ_PER_APPROVAL } from './approval-service/run-step-log.js';

/** A request row whose config snapshot keeps `kept` under the runs-read key. */
const keeping = (kept: unknown, extra: Record<string, unknown> = {}) =>
  ({ node_config_json: JSON.stringify({ ...extra, [RUNS_READ_KEY]: kept }) });

const found = (over: Partial<RunsFound> = {}): RunsFound => ({ ...noRunsFound(), ...over });

describe('parse-json.ts: parseJson', () => {
  it('answers the fallback for nothing, an empty text, and text that does not parse', () => {
    expect(parseJson(null, 'f')).toBe('f');
    expect(parseJson(undefined, 'f')).toBe('f');
    expect(parseJson('', 'f')).toBe('f');
    expect(parseJson('{not json', { a: 1 })).toEqual({ a: 1 });
  });

  it('parses a JSON text and hands a value that is not text back as it is', () => {
    expect(parseJson('{"a":[1,2]}', {})).toEqual({ a: [1, 2] });
    const obj = { a: 1 };
    expect(parseJson(obj, {})).toBe(obj);
    expect(parseJson(0, 5)).toBe(0);
  });
});

describe('runs-read.ts: vocabulary', () => {
  it('keeps the snapshot key and the attempt count', () => {
    expect(RUNS_READ_KEY).toBe('__runsRead');
    expect(KEEP_RUNS_READ_ATTEMPTS).toBe(3);
  });

  it('spells a stood state kind first, with its child when it names one', () => {
    expect(stoodState('pause_gone', 'r1')).toBe('pause_gone r1');
    expect(stoodState('on_ended', 'r1', 'c1')).toBe('on_ended r1 c1');
    expect(stoodState('tree', 'r1')).not.toBe(stoodState('cut', 'r1'));
  });

  it('the blind answer is a symbol no reading can equal', () => {
    expect(typeof BLIND).toBe('symbol');
    expect(BLIND.description).toBe('flow body cannot be read');
  });

  it('the run and judgement answers keep their shapes', () => {
    const reads: ApprovalRunRead[] = [
      { answer: 'undetermined', why: 'x' },
      { answer: 'no_row' },
      { answer: 'foreign', over: true },
      { answer: 'read', over: false, children: [] },
    ];
    const judged: ApprovalJudgement[] = ['unstamped', 'judged', 'ended'];
    expect(reads.map((r) => r.answer)).toEqual(['undetermined', 'no_row', 'foreign', 'read']);
    expect(judged).toHaveLength(3);
  });
});

describe('runs-read.ts: runsReadOf', () => {
  it('reads nothing kept as two empty lists', () => {
    expect(runsReadOf([])).toEqual({ ended: [], open: [] });
    expect(runsReadOf([{ node_config_json: '{}' }, {}, null])).toEqual({ ended: [], open: [] });
  });

  it('merges every request, and a run one kept as open and another as ended has ended', () => {
    const read = runsReadOf([
      keeping({ ended: ['a'], open: ['b', 'c'] }),
      keeping({ ended: ['b', '', 7], open: ['d', null] }),
    ]);
    expect([...read.ended].sort()).toEqual(['a', 'b']);
    expect([...read.open].sort()).toEqual(['c', 'd']);
  });

  it('takes stood from the latest request only', () => {
    expect(runsReadOf([keeping({ ended: [], open: [], stood: ['x r1'] }), keeping({ ended: [], open: [] })]).stood)
      .toBeUndefined();
    expect(runsReadOf([keeping({ stood: ['x r1'] }), keeping({ stood: ['y r2', '', 3] })]).stood).toEqual(['y r2']);
  });

  it('keeps the latest failure between two steps, and one whose instant cannot be read always', () => {
    const early = { why: 'early', at: '2026-01-01T00:00:00.000Z' };
    const late = { why: 'late', at: '2026-01-02T00:00:00.000Z' };
    expect(runsReadOf([keeping({ between: late }), keeping({ between: early })]).between).toEqual(late);
    expect(runsReadOf([keeping({ between: early }), keeping({ between: late })]).between).toEqual(late);
    expect(runsReadOf([keeping({ between: late }), keeping({ between: { why: 'unread' } })]).between)
      .toEqual({ why: 'unread', at: null });
    expect(runsReadOf([keeping({ between: { at: late.at } })]).between).toBeUndefined();
  });
});

describe('runs-read.ts: sameRunsRead', () => {
  const base: RunsRead = { ended: ['a', 'b'], open: ['c'], stood: ['s r1'], between: { why: 'w', at: null } };

  it('reads two lists in another order as the same', () => {
    expect(sameRunsRead(base, { ended: ['b', 'a'], open: ['c'], stood: ['s r1'], between: { why: 'w', at: null } }))
      .toBe(true);
    expect(sameRunsRead({ ended: [], open: [] }, { ended: [], open: [], stood: [] })).toBe(true);
  });

  it('tells a different list, stood or failure apart', () => {
    expect(sameRunsRead(base, { ...base, ended: ['a'] })).toBe(false);
    expect(sameRunsRead(base, { ...base, open: ['c', 'd'] })).toBe(false);
    expect(sameRunsRead(base, { ...base, stood: [] })).toBe(false);
    expect(sameRunsRead(base, { ...base, between: { why: 'w', at: '2026-01-01T00:00:00.000Z' } })).toBe(false);
    expect(sameRunsRead(base, { ended: base.ended, open: base.open, stood: base.stood })).toBe(false);
  });
});

describe('runs-read.ts: keptAsEnded', () => {
  it('keeps a run whose children are all kept as ended, now or before', () => {
    const childrenOf = new Map([['p', ['c1', 'c2']], ['c1', []]]);
    expect([...keptAsEnded(new Set(['p', 'c1']), childrenOf, new Set(['c2']))].sort()).toEqual(['c1', 'p']);
  });

  it('drops a run over a child not kept, and the runs above it in turn', () => {
    const childrenOf = new Map([['top', ['mid']], ['mid', ['leaf']], ['leaf', ['gone']]]);
    expect([...keptAsEnded(new Set(['top', 'mid', 'leaf']), childrenOf, new Set())]).toEqual([]);
  });

  it('drops a run whose children the reading does not know', () => {
    expect([...keptAsEnded(new Set(['x']), new Map(), new Set())]).toEqual([]);
  });
});

describe('runs-read.ts: passedWithNoRow', () => {
  it('answers the runs with no row a read run went past, not those kept as open', () => {
    const prior: RunsRead = { ended: [], open: ['o'] };
    const f = found({ noRow: new Set(['a', 'b', 'o']), passed: new Set(['a', 'o']) });
    expect([...passedWithNoRow(prior, f)]).toEqual(['a']);
  });
});

describe('runs-read.ts: runsReadAfter', () => {
  it('grows ended by the runs it may keep, and keeps the rest as open', () => {
    const prior: RunsRead = { ended: ['old'], open: ['p'] };
    const f = found({
      terminal: new Set(['t1', 't2']),
      childrenOf: new Map([['t1', []], ['t2', ['unread']], ['p', ['t1']]]),
    });
    const after = runsReadAfter(prior, f, undefined);
    expect([...after.ended].sort()).toEqual(['old', 't1']);
    expect([...after.open].sort()).toEqual(['p', 't2']);
    expect(after.between).toBeUndefined();
    expect(after.stood).toBeUndefined();
  });

  it('keeps a foreign item run and a passed run with no row as ended with no children', () => {
    const f = found({ foreign: new Set(['item']), noRow: new Set(['gone']), passed: new Set(['gone']) });
    expect([...runsReadAfter({ ended: [], open: [] }, f, undefined).ended].sort()).toEqual(['gone', 'item']);
  });

  it('carries the failure and the stood states of this reading', () => {
    const between = { why: 'w', at: null };
    const after = runsReadAfter({ ended: [], open: [], stood: ['old r0'] }, found({ stood: new Set(['s r1']) }), between);
    expect(after.between).toEqual(between);
    expect(after.stood).toEqual(['s r1']);
  });

  it('keeps both lists as they were when open would not fit', () => {
    const many = Array.from({ length: MAX_RUNS_READ_PER_APPROVAL + 1 }, (_, i) => `r${i}`);
    const prior: RunsRead = { ended: ['e'], open: ['o'] };
    const after = runsReadAfter(prior, found({ terminal: new Set(many) }), undefined);
    expect(after.ended).toBe(prior.ended);
    expect(after.open).toBe(prior.open);
  });

  it('caps ended at the runs one judgement reads', () => {
    const many = Array.from({ length: MAX_RUNS_READ_PER_APPROVAL + 5 }, (_, i) => `f${i}`);
    const after = runsReadAfter({ ended: [], open: [] }, found({ foreign: new Set(many) }), undefined);
    expect(after.ended).toHaveLength(MAX_RUNS_READ_PER_APPROVAL);
    expect(after.open).toEqual([]);
  });
});

describe('between-steps.ts: stampOf and standsBetweenSteps', () => {
  it('answers no stamp where the row carries none that reads as a list', () => {
    expect(stampOf(undefined)).toBeUndefined();
    expect(stampOf({})).toBeUndefined();
    expect(stampOf({ between_steps_json: '' })).toBeUndefined();
    expect(stampOf({ between_steps_json: '{"flow":"f"}' })).toBeUndefined();
    expect(stampOf({ between_steps_json: 'not json' })).toBeUndefined();
    expect(stampOf({ between_steps_json: ['x'] })).toBeUndefined();
  });

  it('an empty list is a stamp; entries with no node are dropped', () => {
    expect(stampOf({ between_steps_json: '[]' })).toEqual([]);
    expect(stampOf({ between_steps_json: JSON.stringify([{ flow: 'f', node: 'n' }, { node: 'm' }, { flow: 'f' }, 3, null]) }))
      .toEqual([{ flow: 'f', node: 'n' }, { flow: '', node: 'm' }]);
  });

  it('matches by flow and node where the flow is in the set, else by node alone', () => {
    const stamp = [{ flow: 'f', node: 'a' }, { flow: 'g', node: 'b' }];
    expect(standsBetweenSteps(stamp, 'f', 'a')).toBe(true);
    expect(standsBetweenSteps(stamp, 'f', 'b')).toBe(false);
    expect(standsBetweenSteps(stamp, 'other', 'b')).toBe(true);
    expect(standsBetweenSteps(stamp, undefined, 'a')).toBe(true);
    expect(standsBetweenSteps(stamp, undefined, 'z')).toBe(false);
  });
});

describe('between-steps.ts: isMarked and the timeline lines', () => {
  it('a row is marked only while unjudged_since holds a value', () => {
    expect(isMarked({ unjudged_since: '2026-01-01T00:00:00.000Z' })).toBe(true);
    expect(isMarked({ unjudged_since: '' })).toBe(false);
    expect(isMarked({ unjudged_since: null })).toBe(false);
    expect(isMarked(undefined)).toBe(false);
  });

  it('each line carries what it was built from', () => {
    const abandoned = abandonedNoteText('WHY', 'LEFT');
    expect(abandoned).toContain('WHY');
    expect(abandoned.indexOf('WHY')).toBeLessThan(abandoned.indexOf('LEFT'));
    const refused = refusedMirrorNoteText('approved', 'REASON');
    expect(refused).toContain("'approved'");
    expect(refused).toContain('REASON');
  });
});

describe('between-steps.ts: declaredOptionValues and holdsDeclaredValues', () => {
  it('reads the option codes of a single or multi option field', () => {
    expect(declaredOptionValues({ type: 'select', options: [{ value: 'a' }, { value: 'b' }] })).toEqual(['a', 'b']);
    expect(declaredOptionValues({ type: 'multiselect', options: ['x', 'y'] })).toEqual(['x', 'y']);
  });

  it('answers no value set for text, an untyped def, or an option field with no options', () => {
    expect(declaredOptionValues({ type: 'text', options: [{ value: 'a' }] })).toBeUndefined();
    expect(declaredOptionValues({ type: 'tags' })).toBeUndefined();
    expect(declaredOptionValues({ type: 'select', options: [] })).toBeUndefined();
    expect(declaredOptionValues(undefined)).toBeUndefined();
    expect(declaredOptionValues('select')).toBeUndefined();
  });

  it('a held value is declared only when every part of it is', () => {
    expect(holdsDeclaredValues('a', ['a', 'b'])).toBe(true);
    expect(holdsDeclaredValues(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(holdsDeclaredValues(['a', 'c'], ['a', 'b'])).toBe(false);
    expect(holdsDeclaredValues([], ['a'])).toBe(false);
    expect(holdsDeclaredValues(null, ['null'])).toBe(false);
    expect(holdsDeclaredValues(1, ['1'])).toBe(true);
  });
});

describe('between-steps.ts: bodyHoldsNode', () => {
  it('finds the node itself at any depth, never an equal copy', () => {
    const node = { id: 'n', type: 'approval' };
    const body = { nodes: [{ id: 'r', type: 'parallel', branches: [{ nodes: [node] }] }] };
    expect(bodyHoldsNode(body, node)).toBe(true);
    expect(bodyHoldsNode(body, { id: 'n', type: 'approval' })).toBe(false);
    expect(bodyHoldsNode(node, node)).toBe(true);
    expect(bodyHoldsNode(null, node)).toBe(false);
  });

  it('ends on a body that holds itself', () => {
    const body: Record<string, unknown> = { nodes: [] };
    body.self = body;
    expect(bodyHoldsNode(body, { id: 'x' })).toBe(false);
  });
});
