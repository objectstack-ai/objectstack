// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 N45, ruling 7253749311 option D]
 * `validateApprovalClosedStates` over stacks: what it refuses, through the one
 * judge (`judgeApprovalOpeningSync`), and what an authoring door does not have
 * in view and so does not refuse: a flow the stack does not hold, a node type
 * the spec does not ship, the host's job service, an object that declares no
 * `closedStates`. The door half is pinned in `runtime-gate.approval-closed-states.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { findingUserMessage } from './finding-user-text.js';
import { APPROVAL_CLOSED_STATE_GAP, approvalRootObjectsOf, validateApprovalClosedStates } from './validate-approval-closed-states.js';

const STATUSES = ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'];
const statusField = (values: string[] = STATUSES) => ({ type: 'select', options: values.map((value) => ({ value, label: value })) });

/** Closes on its approval's outcome, and meets every condition of D5. */
const deal = (over: Record<string, unknown> = {}) =>
  ({ name: 'deal', closedStates: { status: ['approved', 'rejected'] }, fields: { status: statusField(), stage: statusField(['open', 'won']) }, ...over });

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, config });
const step = (id: string) => node(id, 'approval', { approvalStatusField: 'status' });

/** A flow whose nodes run one after another, starting on `object`'s records. */
function flow(name: string, object: string | null, ...nodes: ReturnType<typeof node>[]) {
  const all = [node('start', 'start', object ? { objectName: object } : {}), ...nodes, node('end', 'end')];
  return { name, nodes: all, edges: all.slice(1).map((b, i) => ({ id: `e${i}`, source: all[i]!.id, target: b.id })) };
}

const kinds = (stack: Record<string, unknown>) => validateApprovalClosedStates(stack).map((f) => f.userTextParams.kind);

describe('validateApprovalClosedStates: what it refuses', () => {
  it('refuses a pause between two approval steps on a closing field, at error, located on the flow', () => {
    const findings = validateApprovalClosedStates({
      objects: [deal()],
      flows: [flow('ok', 'deal', step('a1'), step('a2')), flow('held', 'deal', step('a1'), node('w', 'wait'), step('a2'))],
    });
    expect(findings).toEqual([expect.objectContaining({
      severity: 'error', rule: APPROVAL_CLOSED_STATE_GAP, where: 'flow "held"', path: 'flows[1]',
      message: 'Node w (wait) of flow held can pause the run between two approval steps of deal; move it before the first step or after the last.',
      userTextParams: { kind: 'pause_between_steps', flow: 'held', node: 'w', type: 'wait', object: 'deal' },
    })]);
  });

  it('refuses each field condition of D5', () => {
    const noPending = deal({ fields: { status: statusField(['draft', 'approved', 'rejected']) } });
    expect(kinds({ objects: [noPending], flows: [flow('f', 'deal', step('a1'))] })).toEqual(['no_pending_option']);
    const inFlight = deal({ closedStates: { status: ['pending', 'approved'] } });
    expect(kinds({ objects: [inFlight], flows: [flow('f', 'deal', step('a1'))] })).toContain('closes_in_flight');
    const readonlyWhen = deal({ fields: { status: { ...statusField(), readonlyWhen: 'true' } } });
    expect(kinds({ objects: [readonlyWhen], flows: [flow('f', 'deal', step('a1'))] })).toEqual(['readonly_when']);
  });

  it('refuses a step that mirrors onto another field than the one the object closes on', () => {
    const other = flow('f', 'deal', step('a1'), node('a2', 'approval', { approvalStatusField: 'stage' }));
    expect(kinds({ objects: [deal()], flows: [other] })).toContain('other_field');
  });

  it('judges a subflow in the stack through its caller, on the caller\'s record', () => {
    const child = { name: 'child', nodes: [node('s', 'start'), step('c1'), node('w', 'wait'), step('c2'), node('e', 'end')], edges: [
      { id: 'x1', source: 's', target: 'c1' }, { id: 'x2', source: 'c1', target: 'w' }, { id: 'x3', source: 'w', target: 'c2' }, { id: 'x4', source: 'c2', target: 'e' },
    ] };
    const parent = flow('parent', 'deal', node('call', 'subflow', { flowName: 'child' }));
    const findings = validateApprovalClosedStates({ objects: [deal()], flows: [parent, child] });
    expect(findings.map((f) => [f.where, f.path, f.userTextParams.kind])).toEqual([['flow "child"', 'flows[1]', 'pause_between_steps']]);
  });

  it('judges a flow whose start input is a record of a closing object (#29425)', () => {
    const f = { ...flow('f', null, step('a1'), node('w', 'wait'), step('a2')), variables: [{ name: 'rec', isInput: true, objectName: 'deal' }] };
    expect(kinds({ objects: [deal()], flows: [f] })).toEqual(['pause_between_steps']);
  });

  it('reads a record input as a root only where the flow declares no start object', () => {
    // A run's object is a fact of how it was started; the first request judges on it alone.
    const beside = { ...flow('f', 'invoice', step('a1'), node('w', 'wait'), step('a2')), variables: [{ name: 'po', isInput: true, objectName: 'deal' }] };
    expect(validateApprovalClosedStates({ objects: [deal(), { name: 'invoice', fields: {} }], flows: [beside] })).toEqual([]);
    expect(approvalRootObjectsOf(beside)).toEqual(['invoice']);
  });

  it('judges a flow that declares no object on no object, leaving it to the first request', () => {
    const bare = flow('f', null, step('a1'), node('w', 'wait'), step('a2'));
    expect(approvalRootObjectsOf(bare)).toEqual([]);
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [bare] })).toEqual([]);
  });

  it('reports a gap once, however many roots reach it', () => {
    const child = flow('child', null, step('c1'), node('w', 'wait'), step('c2'));
    const p1 = flow('p1', 'deal', node('call', 'subflow', { flowName: 'child' }));
    const p2 = flow('p2', 'deal', node('call', 'subflow', { flowName: 'child' }));
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [p1, p2, child] })).toHaveLength(1);
  });

  it('lets through an approval that meets every condition', () => {
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [flow('ok', 'deal', step('a1'), node('d', 'decision'), step('a2'))] })).toEqual([]);
  });
});

describe('validateApprovalClosedStates: what an authoring door does not refuse', () => {
  it('does not refuse a call to a flow the stack does not hold, and judges the rest', () => {
    const f = flow('f', 'deal', node('call', 'subflow', { flowName: 'elsewhere' }), step('a1'), node('w', 'wait'), step('a2'));
    expect(kinds({ objects: [deal()], flows: [f] })).toEqual(['pause_between_steps']);
    const clean = flow('g', 'deal', node('call', 'subflow', { flowName: 'elsewhere' }), step('a1'));
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [clean] })).toEqual([]);
  });

  it('does not refuse a node type the spec does not ship, between two steps; the spec\'s pausing types are refused', () => {
    const plugin = flow('f', 'deal', step('a1'), node('p', 'acme_pausing_step'), step('a2'));
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [plugin] })).toEqual([]);
    const screen = flow('g', 'deal', step('a1'), node('s', 'screen'), step('a2'));
    expect(kinds({ objects: [deal()], flows: [screen] })).toEqual(['pause_between_steps']);
  });

  it('does not judge the host: no job service is not refused', () => {
    // The judge reports `no_job_service` only where the host runs none; the rule always reads the host as running one.
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [flow('ok', 'deal', step('a1'))] })).toEqual([]);
  });

  it('reads nothing in a stack where no object declares closedStates', () => {
    const open = { name: 'deal', fields: { status: statusField(['draft', 'approved']) } };
    expect(validateApprovalClosedStates({ objects: [open], flows: [flow('f', 'deal', step('a1'), node('w', 'wait'), step('a2'))] })).toEqual([]);
  });

  it('does not refuse a flow on an object the stack does not hold', () => {
    expect(validateApprovalClosedStates({ objects: [deal()], flows: [flow('f', 'invoice', step('a1'), node('w', 'wait'), step('a2'))] })).toEqual([]);
  });

  it('does not refuse an object that closes on another field than the approval\'s', () => {
    const stageCloser = deal({ closedStates: { stage: ['won'] } });
    expect(validateApprovalClosedStates({ objects: [stageCloser], flows: [flow('f', 'deal', step('a1'), node('w', 'wait'), step('a2'))] })).toEqual([]);
  });
});

describe('validateApprovalClosedStates: the user sentence', () => {
  it('is the first request\'s sentence for the gap, in the author\'s locale', () => {
    const [finding] = validateApprovalClosedStates({ objects: [deal()], flows: [flow('held', 'deal', step('a1'), node('w', 'wait'), step('a2'))] });
    expect(findingUserMessage(finding!, ['en'])).toBe(finding!.message);
    expect(findingUserMessage(finding!, ['zh-Hans'])).toContain('held');
    expect(findingUserMessage(finding!, ['zh-Hans'])).not.toBe(finding!.message);
  });
});
