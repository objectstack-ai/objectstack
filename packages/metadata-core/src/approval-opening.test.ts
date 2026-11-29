// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5; #37766] The one judge's two drivers agree: the first
 * request's (`judgeApprovalOpening`, awaiting each read) and the authoring
 * rule's (`judgeApprovalOpeningSync`, over a stack in hand). The conditions
 * themselves are pinned arm by arm through the approvals plugin
 * (`approval-opening-check.test.ts`) and the lint rule
 * (`validate-approval-closed-states.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import {
  approvalFlowWalk,
  judgeApprovalOpening,
  judgeApprovalOpeningSync,
  type OpeningCheckSource,
  type OpeningFlow,
  type OpeningFlowBody,
} from './approval-opening.js';

const STATUSES = ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'];
const deal = { name: 'deal', closedStates: { status: ['approved', 'rejected'] }, fields: { status: { type: 'select', options: STATUSES.map((value) => ({ value })) } } };

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, config });
function chain(...nodes: ReturnType<typeof node>[]): OpeningFlowBody {
  const all = [node('start', 'start'), ...nodes, node('end', 'end')];
  return { nodes: all, edges: all.slice(1).map((b, i) => ({ source: all[i]!.id, target: b.id })) };
}
const step = (id: string) => node(id, 'approval', { approvalStatusField: 'status' });

const flows: Record<string, OpeningFlowBody> = {
  root: chain(step('a1'), node('call', 'subflow', { flowName: 'child' }), step('a2')),
  child: chain(node('w', 'wait')),
};
const read = (name: string): OpeningFlow | null => (flows[name] ? { key: name, body: flows[name]! } : null);
const base = {
  objectSchema: (name: string) => (name === 'deal' ? deal : undefined),
  nodeDescriptor: (type: string) => ({ supportsPause: type === 'wait' }),
  hostRunsReconciler: true,
};
const input = { rootFlow: read('root'), rootFlowName: 'root', rootObject: 'deal' };

describe('the opening judge: one walk, two drivers', () => {
  it('answers the same judgement over a reader that awaits and one that does not', async () => {
    const sync: OpeningCheckSource = { ...base, calleeFlow: (name) => read(name) };
    const awaited: OpeningCheckSource = { ...base, calleeFlow: async (name) => read(name) };
    const a = judgeApprovalOpeningSync(input, sync);
    const b = await judgeApprovalOpening(input, awaited);
    expect(a).toEqual(b);
    expect(a.gaps.map((g) => g.kind)).toEqual(['pause_between_steps']);
  });

  it('reads a promise handed to the synchronous driver as a flow it cannot read', () => {
    const out = judgeApprovalOpeningSync(input, { ...base, calleeFlow: async (name) => read(name) });
    expect(out.gaps).toContainEqual({ kind: 'unreadable_flow', flow: 'child' });
  });

  it('walks each callee once, and asks for each read with its caller', () => {
    const asked: string[] = [];
    const walk = approvalFlowWalk(read('root')!);
    let step = walk.next();
    while (!step.done) { asked.push(`${step.value.callerKey}>${step.value.name}`); step = walk.next(read(step.value.name)); }
    expect(asked).toEqual(['root>child']);
    expect([...step.value.flows.keys()]).toEqual(['root', 'child']);
  });
});
