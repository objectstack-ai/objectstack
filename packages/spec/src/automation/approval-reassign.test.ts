// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The contract of the `approval_reassign` flow step (#47724), at the contract
 * and at the flow parse every publish door runs.
 */

import { describe, expect, it } from 'vitest';
import { APPROVAL_REASSIGN_NODE_TYPE, ApprovalReassignNodeConfigSchema, ApprovalReassignSkipReason } from './approval-reassign.zod';
import { flowNodeConfigRefusals } from './flow-node-config-refusals';
import { FlowNodeAction, FLOW_PAUSE_CAPABLE_NODE_TYPES, FlowSchema } from './flow.zod';
import { RestrictionProfileNodeType } from '../system/restriction-profile.zod';

const cel = (source: string) => ({ dialect: 'cel' as const, source });
const WHOLE = { to: cel('record.approver'), from: cel('previous.approver'), comment: 'The record names another approver' };

const issuesOf = (config: unknown) => {
  const r = ApprovalReassignNodeConfigSchema.safeParse(config);
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
};
const flowWith = (config: unknown) => ({
  name: 'reassign_probe', label: 'Probe', type: 'record_change',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_invoice', triggerType: 'record-after-update' } },
    { id: 'hand', type: APPROVAL_REASSIGN_NODE_TYPE, label: 'Hand over', config },
    { id: 'done', type: 'end', label: 'Done' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'hand' }, { id: 'e2', source: 'hand', target: 'done' }],
});

describe('the approval_reassign contract', () => {
  it('takes a text or a CEL value envelope in every slot', () => {
    expect(issuesOf(WHOLE)).toEqual([]);
    expect(issuesOf({ to: 'position:finance' })).toEqual([]);
    expect(issuesOf({ to: 'bob', from: 'ann', objectName: 'crm_invoice', recordId: cel('item.id'), comment: cel('record.note') })).toEqual([]);
  });

  it('requires `to`, and refuses an empty one', () => {
    expect(issuesOf({ from: 'ann' }).map((i) => i.path)).toEqual(['to']);
    expect(issuesOf({ to: '' }).map((i) => i.path)).toEqual(['to']);
  });

  it('refuses a misspelt key and names the declared one', () => {
    const [issue] = issuesOf({ to: 'bob', newApprover: 'ann' });
    expect(issue!.message).toContain('newApprover');
    expect(issue!.message).toContain('`to`');
  });

  it('refuses a single-brace token, which would be stored as text', () => {
    expect(issuesOf({ to: '{record.approver}' }).map((i) => i.path)).toEqual(['to']);
  });

  it('refuses an object named without its record', () => {
    expect(issuesOf({ to: 'bob', objectName: 'crm_invoice' }).map((i) => i.path)).toEqual(['recordId']);
  });

  it('closes the reasons a step moved nothing', () => {
    expect(ApprovalReassignSkipReason.options).toEqual(['no_pending_request', 'from_not_waiting', 'same_approver']);
  });
});

describe('the flow parse judges the step against its contract', () => {
  it('accepts a whole config and refuses a misspelt key at its own path', () => {
    expect(FlowSchema.safeParse(flowWith(WHOLE)).success).toBe(true);
    const refused = FlowSchema.safeParse(flowWith({ ...WHOLE, form: 'ann' }));
    expect(refused.success).toBe(false);
    expect(refused.error!.issues.map((i) => i.path.join('.'))).toEqual(['nodes.1.config.form']);
  });

  it('refuses a step with no config at all', () => {
    expect(flowNodeConfigRefusals(APPROVAL_REASSIGN_NODE_TYPE, undefined).length).toBeGreaterThan(0);
  });
});

describe('where the step type is listed', () => {
  it('a restriction profile can list it, and it is neither a builtin nor a pausing type', () => {
    expect(RestrictionProfileNodeType.options).toContain(APPROVAL_REASSIGN_NODE_TYPE);
    expect(FlowNodeAction.options as readonly string[]).not.toContain(APPROVAL_REASSIGN_NODE_TYPE);
    expect(FLOW_PAUSE_CAPABLE_NODE_TYPES).not.toContain(APPROVAL_REASSIGN_NODE_TYPE);
  });
});
