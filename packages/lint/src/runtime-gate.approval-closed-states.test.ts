// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 N45, ruling 7253749311 option D]
 * `validateApprovalClosedStates` at the runtime publish door (Studio, REST
 * `/meta`, MCP), through the real gate: a `flow` write judges the written
 * flow against the live objects, its callees not in the snapshot are not
 * refused; an `object` write that starts to close on an approval's field
 * judges the written package's live flows (the subject pass), and a gap the
 * stored universe already holds is not charged to it. The rule over whole
 * stacks (the three CLI commands) is pinned in
 * `validate-approval-closed-states.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;

const STATUSES = ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'];
const statusField = { type: 'select', label: 'Status', options: STATUSES.map((value) => ({ value, label: value })) };

/** As stored: no closed state. */
const deal = (over: AnyRec = {}): AnyRec => ({ name: 'crm_deal', label: 'Deal', fields: { name: { type: 'text', label: 'Name' }, status: statusField }, ...over });
const closingDeal = () => deal({ closedStates: { status: ['approved', 'rejected'] } });

const node = (id: string, type: string, config: AnyRec = {}): AnyRec => ({ id, type, label: id, config });
const step = (id: string) => node(id, 'approval', { approvers: [{ type: 'user', value: 'u1' }], approvalStatusField: 'status' });

/** Two steps on the deal's approval field, with a timer between them where `hold`. */
function approvalFlow(name: string, hold: boolean, extra: AnyRec[] = []): AnyRec {
  const nodes = [
    node('start', 'start', { objectName: 'crm_deal', triggerType: 'record-after-update' }),
    ...extra,
    step('first'),
    ...(hold ? [{ id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } }] : []),
    step('second'),
    node('end', 'end'),
  ];
  const ids = nodes.map((n) => n.id as string);
  return {
    name, label: name, type: 'autolaunched', nodes,
    edges: ids.slice(1).map((target, i) => ({ id: `e${i}`, source: ids[i], target, ...(ids[i] === 'first' || ids[i] === 'second' ? { label: 'approve' } : {}) })),
  };
}

const gaps = <F extends { rule: string }>(fs: readonly F[]): F[] => fs.filter((f) => f.rule === 'approval-closed-state-gap');

describe('[#37766 N45] the opening conditions at the runtime publish door', () => {
  it('refuses a flow write whose approval holds a pause between two steps on a closing field', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_wait', true), context: { objects: [closingDeal()] } });
    expect(result.rulesRun).toContain('validateReferenceIntegrity');
    expect(gaps(result.errors)).toEqual([expect.objectContaining({
      severity: 'error',
      // The written flow is the snapshot's only flow; a carried subject is keyed by its name (below).
      path: 'flows[0]',
      message: 'Node hold (wait) of flow deal_wait can pause the run between two approval steps of crm_deal; move it before the first step or after the last.',
    })]);
  });

  it('lets a flow write through that meets every condition', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_ok', false), context: { objects: [closingDeal()] } });
    expect(gaps([...result.errors, ...result.advisories])).toEqual([]);
  });

  it('does not refuse a flow write on an object that declares no closed state', () => {
    const result = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_wait', true), context: { objects: [deal()] } });
    expect(gaps([...result.errors, ...result.advisories])).toEqual([]);
  });

  it('does not refuse a flow write for a callee the snapshot does not hold, and judges the rest', () => {
    const call = node('call', 'subflow', { flowName: 'not_in_view' });
    const clean = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_call', false, [call]), context: { objects: [closingDeal()] } });
    expect(gaps([...clean.errors, ...clean.advisories])).toEqual([]);
    const held = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_call', true, [call]), context: { objects: [closingDeal()] } });
    expect(gaps(held.errors)).toHaveLength(1);
  });

  it('refuses an object write that starts to close on the field of a live flow\'s approval that pauses between two steps', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object', item: closingDeal(), context: { objects: [deal()], flows: [approvalFlow('deal_wait', true)] },
    });
    expect(gaps(result.errors)).toEqual([expect.objectContaining({ severity: 'error', path: 'flows.deal_wait' })]);
  });

  it('lets an object write through where the live flows meet every condition', () => {
    const result = runRuntimeAuthoringRules({
      type: 'object', item: closingDeal(), context: { objects: [deal()], flows: [approvalFlow('deal_ok', false)] },
    });
    expect(gaps([...result.errors, ...result.advisories])).toEqual([]);
  });

  it('does not charge an unrelated object write with a gap the stored universe already holds', () => {
    const relabelled = { ...closingDeal(), label: 'Opportunity' };
    const result = runRuntimeAuthoringRules({
      type: 'object', item: relabelled, context: { objects: [closingDeal()], flows: [approvalFlow('deal_wait', true)] },
    });
    expect(gaps([...result.errors, ...result.advisories])).toEqual([]);
  });

  it('judges a package publish in two halves: the object write without the flow the batch redrafts, and that flow at its own write against the batch\'s object', () => {
    // In a package publish the door leaves a live flow the batch redrafts out
    // of an object write's subjects (`objectWriteFlowSubjects`) and judges the
    // draft at its own write, against the batch's objects. The real batch is
    // pinned on the kernel in plugin-approvals'
    // `approval-closed-states-37766.integration.test.ts`.
    const objectHalf = runRuntimeAuthoringRules({ type: 'object', item: closingDeal(), context: { objects: [deal()], flows: [] } });
    expect(gaps([...objectHalf.errors, ...objectHalf.advisories])).toEqual([]);
    const repaired = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_wait', false), context: { objects: [closingDeal()] } });
    expect(gaps([...repaired.errors, ...repaired.advisories])).toEqual([]);
    const unrepaired = runRuntimeAuthoringRules({ type: 'flow', item: approvalFlow('deal_wait', true), context: { objects: [closingDeal()] } });
    expect(gaps(unrepaired.errors)).toHaveLength(1);
  });
});
