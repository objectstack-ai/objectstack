// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45520] An approval step's `outcomeNotice`: who tells the submitter how the
 * approval ended. The runtime half is pinned in `plugin-approvals`
 * (`outcome-notice-45520.integration.test.ts`).
 *
 * - the four values parse, the default is the platform, anything else is
 *   refused at the key's own path;
 * - the flow door takes it on the approval node's config, and only there;
 * - the JSON Schema the designer reads offers the four values and the default,
 *   and does not require the key;
 * - the field help says that nobody checks the flow really sends something.
 */

import { describe, expect, it } from 'vitest';

import { ApprovalNodeConfigSchema, getApprovalNodeConfigJsonSchema } from './approval.zod';
import { FlowSchema } from './flow.zod';

const VALUES = ['platform', 'flow', 'flow_on_approve', 'flow_on_reject'];
const BASE = { approvers: [{ type: 'position', value: 'finance_manager' }] };

function issues(schema: { safeParse: (v: unknown) => any }, value: unknown): { code: string; path: string }[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i: any) => ({ code: i.code, path: i.path.join('.') }));
}

function flowWith(node: Record<string, unknown>, top: Record<string, unknown> = {}) {
  return {
    name: 'invoice_request', label: 'Invoice request', type: 'autolaunched', ...top,
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'review', type: 'approval', label: 'Finance review', ...node },
      { id: 'approved', type: 'end', label: 'Approved' },
      { id: 'rejected', type: 'end', label: 'Rejected' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'review' },
      { id: 'e2', source: 'review', target: 'approved', label: 'approve' },
      { id: 'e3', source: 'review', target: 'rejected', label: 'reject' },
    ],
  };
}

describe('ApprovalNodeConfig.outcomeNotice (#45520)', () => {
  it.each(VALUES)("'%s' parses, on the config and inside a flow", (value) => {
    const config = { ...BASE, outcomeNotice: value };
    expect(ApprovalNodeConfigSchema.parse(config).outcomeNotice).toBe(value);
    expect(issues(FlowSchema, flowWith({ config }))).toEqual([]);
  });

  it('omitted, it is the platform', () => {
    expect(ApprovalNodeConfigSchema.parse(BASE).outcomeNotice).toBe('platform');
  });

  it.each(['none', true, null])('refuses %j at its own path', (value) => {
    expect(issues(ApprovalNodeConfigSchema, { ...BASE, outcomeNotice: value })).toEqual([
      { code: 'invalid_value', path: 'outcomeNotice' },
    ]);
  });

  it('belongs to the step config: beside it on the node, or on the flow, it is refused', () => {
    expect(issues(FlowSchema, flowWith({ config: BASE, outcomeNotice: 'flow' }))).toEqual([
      { code: 'unrecognized_keys', path: 'nodes.1' },
    ]);
    expect(issues(FlowSchema, flowWith({ config: BASE }, { outcomeNotice: 'flow' }))).toEqual([
      { code: 'unrecognized_keys', path: '' },
    ]);
  });

  it('the designer is offered the four values and the default, and never told to require the key', () => {
    const js = getApprovalNodeConfigJsonSchema() as {
      properties: Record<string, { enum?: string[]; default?: unknown; description?: string }>;
      required?: string[];
    };
    expect(js.properties.outcomeNotice).toMatchObject({ enum: VALUES, default: 'platform' });
    expect(js.required ?? []).not.toContain('outcomeNotice');
    expect(js.properties.outcomeNotice!.description).toContain('does not check that the flow really sends something');
  });
});
