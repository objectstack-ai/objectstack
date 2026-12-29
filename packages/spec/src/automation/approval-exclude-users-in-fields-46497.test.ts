// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46497] An approval step's `excludeUsersInFields`: fields of the record
 * whose people may not approve on the step. The protocol half; what the engine
 * does with them is `plugin-approvals`' `exclude-users-in-fields` tests.
 */

import { describe, expect, it } from 'vitest';

import { ApprovalNodeApproverSchema, ApprovalNodeConfigSchema, getApprovalNodeConfigJsonSchema } from './approval.zod';
import { flowNodeConfigRefusals } from './flow-node-config-refusals';
import { FlowSchema } from './flow.zod';

const BASE = { approvers: [{ type: 'manager' }] };
const FALLBACK = [{ type: 'org_membership_level', value: 'owner' }];
const paths = (config: unknown): string[] =>
  ApprovalNodeConfigSchema.safeParse(config).error?.issues.map((i) => i.path.join('.')) ?? [];
const flowWith = (config: unknown, node: Record<string, unknown> = {}) => ({
  name: 'purchase_order_approval', label: 'Purchase order approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'gate', type: 'approval', label: 'Manager', config, ...node },
    { id: 'approved', type: 'end', label: 'Approved' },
    { id: 'rejected', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'gate' },
    { id: 'e2', source: 'gate', target: 'approved', label: 'approve' },
    { id: 'e3', source: 'gate', target: 'rejected', label: 'reject' },
  ],
});

describe('[#46497] excludeUsersInFields on an approval step', () => {
  it('takes the names of one or more fields, alone or beside excludeSubmitter, and carries them through', () => {
    const fields = ['created_by', 'prepared_by'];
    expect(ApprovalNodeConfigSchema.parse({ ...BASE, excludeUsersInFields: fields }).excludeUsersInFields).toEqual(fields);
    expect(paths({ ...BASE, excludeSubmitter: true, excludeUsersInFields: ['created_by'] })).toEqual([]);
    expect(FlowSchema.safeParse(flowWith({ ...BASE, excludeUsersInFields: fields })).error?.issues ?? []).toEqual([]);
  });

  it('omitted, stays absent after the parse', () => {
    expect(ApprovalNodeConfigSchema.parse(BASE)).not.toHaveProperty('excludeUsersInFields');
  });

  it.each([
    ['one name in place of a list', 'created_by', 'excludeUsersInFields'],
    ['an empty list', [], 'excludeUsersInFields'],
    ['an empty name', [''], 'excludeUsersInFields.0'],
    ['a path to another record', ['account.owner_id'], 'excludeUsersInFields.0'],
    ['a list of names in one text', ['created_by prepared_by'], 'excludeUsersInFields.0'],
    ['a value that is not a name', [{ field: 'created_by' }], 'excludeUsersInFields.0'],
  ])('refuses %s at its own path', (_label, value, path) => {
    expect([...new Set(paths({ ...BASE, excludeUsersInFields: value }))]).toEqual([path]);
  });

  it('belongs to the step config: on an approver, or beside the config, it is refused', () => {
    expect(ApprovalNodeApproverSchema.safeParse({ type: 'manager', excludeUsersInFields: ['created_by'] }).success).toBe(false);
    const beside = FlowSchema.safeParse(flowWith(BASE, { excludeUsersInFields: ['created_by'] }));
    expect(beside.error?.issues.map((i) => [i.code, i.path.join('.')])).toEqual([['unrecognized_keys', 'nodes.1']]);
  });

  describe("beside onEmptyApprovers: 'auto_approve'", () => {
    const PAIR = { ...BASE, excludeUsersInFields: ['created_by'], onEmptyApprovers: 'auto_approve' };

    it('is refused at onEmptyApprovers, naming the policies to choose instead', () => {
      const issues = ApprovalNodeConfigSchema.safeParse(PAIR).error?.issues ?? [];
      expect(issues.map((i) => [i.code, i.path.join('.')])).toEqual([['custom', 'onEmptyApprovers']]);
      for (const named of ['excludeUsersInFields', "'admin_rescue'", "'fail'", "'fallback'", 'fallbackApprovers']) {
        expect(issues[0]!.message, named).toContain(named);
      }
    });

    it('is refused where a flow is saved and where it is built', () => {
      expect(FlowSchema.safeParse(flowWith(PAIR)).error?.issues.map((i) => i.path.join('.'))).toEqual(['nodes.1.config.onEmptyApprovers']);
      expect(flowNodeConfigRefusals('approval', PAIR).map(({ code, path }) => ({ code, path }))).toEqual([
        { code: 'node-config-refused-by-contract', path: 'onEmptyApprovers' },
      ]);
    });

    it.each([
      ['admin_rescue', {}],
      ['fail', { onEmptyApprovers: 'fail' }],
      ['fallback', { onEmptyApprovers: 'fallback', fallbackApprovers: FALLBACK }],
    ])('control: beside %s it parses', (_label, policy) => {
      expect(paths({ ...BASE, excludeUsersInFields: ['created_by'], ...policy })).toEqual([]);
    });
  });

  it('the designer is offered a list whose entries are fields of the record the flow starts on', () => {
    const js = getApprovalNodeConfigJsonSchema() as {
      properties: Record<string, { type?: string; default?: unknown; minItems?: number; description?: string; items?: Record<string, unknown> }>;
      required?: string[];
    };
    const key = js.properties.excludeUsersInFields!;
    expect(key).toMatchObject({
      type: 'array', minItems: 1, items: { type: 'string', xRef: { kind: 'object-field', objectSource: '$trigger' } },
    });
    expect(key).not.toHaveProperty('default');
    expect(js.required ?? []).not.toContain('excludeUsersInFields');
    expect(key.description).toContain('`onEmptyApprovers`');
    expect(key.description).toContain("'auto_approve'");
  });
});
