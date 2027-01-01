// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An approver's `organization` RETIRED (ADR-0105 D9, whose D1 as amended
 * 2026-12-23 closed the only tenancy posture it worked under).
 *
 * Pinned below:
 *   1. The `retiredKey()` tombstone, for the key and for its `org` spelling, and
 *      that a flow carrying it is refused at the approver that does.
 *   2. At rest, and only there, the same flow loads with one finding at each such
 *      approver (`AT_REST_TOLERATED_RULES`).
 *   3. The ADR-0087 registration: the key and one D3 entry, and NO D2
 *      conversion. The key is never dropped automatically.
 *   4. The exports that only worked the key are gone.
 *
 * The approval node's own refusal, for a config nothing has parsed, is pinned in
 * `packages/plugins/plugin-approvals/src/approval-service.test.ts`.
 *
 * A schema refusal here is a `ZodError` with `code` and `path` and no ADR-0112
 * `status` (this schema has no authoring door of its own), so the pins assert
 * those and the prescription.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyMetaMigrations } from '../migrations/chain';
import { MIGRATIONS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { APPROVER_ORGANIZATION_RETIRED, ApprovalNodeApproverSchema, type ApprovalNodeApprover } from './approval.zod';
import { describeAtRestFinding, parseAtRest } from './at-rest-tolerance';
import { FlowSchema } from './flow.zod';
import * as automation from './index';

const D3_ID = 'approval-approver-organization-retired';
const CFO = { type: 'position', value: 'cfo' } as const;
const flowWith = (config: Record<string, unknown>) => ({
  name: 'po_approval', label: 'PO approval', type: 'record_change',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'purchase_order', triggerType: 'record-after-create' } },
    { id: 'sign', type: 'approval', label: 'Sign', config },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'sign' }, { id: 'e2', source: 'sign', target: 'end' }],
});

describe('an approver\'s `organization`: the tombstone', () => {
  it('the prescription says what to change, and promises no migrate tool', () => {
    expect(APPROVER_ORGANIZATION_RETIRED).toMatch(/^`ApprovalNodeApprover\.organization` was removed in @objectstack\/spec 19\.2\.0 /);
    expect(APPROVER_ORGANIZATION_RETIRED).toContain('Delete `organization` from this approver');
    expect(APPROVER_ORGANIZATION_RETIRED).not.toMatch(/os migrate meta/);
  });

  it.each(['$root', '$parent', 'acme-group', '', null])('refuses %j at the key, with the prescription', (organization) => {
    const r = ApprovalNodeApproverSchema.safeParse({ ...CFO, organization });
    expect(r.error?.issues).toMatchObject([{ code: 'invalid_type', path: ['organization'], message: APPROVER_ORGANIZATION_RETIRED }]);
  });

  it('answers the `org` spelling with the same prescription, and never with the retired key', () => {
    const issue = ApprovalNodeApproverSchema.safeParse({ ...CFO, org: '$root' }).error!.issues[0]!;
    expect(issue.code).toBe('unrecognized_keys');
    expect(issue.message).toContain(APPROVER_ORGANIZATION_RETIRED);
    expect(issue.message).not.toContain('`org` → `organization`');
  });

  it.each([
    ['approvers', { approvers: [CFO, { ...CFO, organization: '$root' }] }, ['approvers', 1]],
    ['fallbackApprovers', { approvers: [CFO], onEmptyApprovers: 'fallback', fallbackApprovers: [{ ...CFO, organization: '$root' }] }, ['fallbackApprovers', 0]],
  ])('a flow is refused at the approver that carries it, in `%s`', (_key, config, at) => {
    const issues = FlowSchema.safeParse(flowWith(config)).error!.issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toEqual(['nodes', 1, 'config', ...at, 'organization']);
    expect(issues[0]!.message).toContain(APPROVER_ORGANIZATION_RETIRED);
  });

  it('CONTROL: the same flow without the key parses, and no `organization` grows', () => {
    expect(FlowSchema.safeParse(flowWith({ approvers: [CFO] })).success).toBe(true);
    expect(ApprovalNodeApproverSchema.parse(CFO)).not.toHaveProperty('organization');
  });

  it('fails tsc at the authoring site', () => {
    const approver: ApprovalNodeApprover = {
      ...CFO,
      // @ts-expect-error — `organization` is a retiredKey() tombstone: no value is assignable.
      organization: '$root',
    };
    expect(ApprovalNodeApproverSchema.safeParse(approver).success).toBe(false);
  });
});

describe('an approver\'s `organization`: a flow already stored', () => {
  const carrying = { approvers: [CFO, { ...CFO, organization: '$root' }] };

  it('loads at rest with one finding at the approver, and keeps the key for the run to refuse', () => {
    const loaded = parseAtRest(FlowSchema, flowWith(carrying));
    expect(loaded.success).toBe(true);
    expect(loaded.findings.map((f) => [f.ruleId, f.path.join('.')])).toEqual([[D3_ID, 'nodes.1.config.approvers.1.organization']]);
    expect(loaded.success && (loaded.data.nodes[1]!.config as typeof carrying).approvers[1]).toEqual(carrying.approvers[1]);
    const warning = describeAtRestFinding(loaded.findings[0]!);
    expect(warning).toContain(APPROVER_ORGANIZATION_RETIRED);
    expect(warning).toContain('only the approval step that carries the key fails');
  });

  it('is found inside a region body too, at the path the author wrote', () => {
    const flow = flowWith({ approvers: [CFO] });
    flow.nodes.splice(1, 0, { id: 'try', type: 'try_catch', label: 'Try', config: {
      try: { nodes: [{ id: 'inner', type: 'approval', label: 'Inner', config: carrying }], edges: [] },
      catch: { nodes: [{ id: 'note', type: 'assignment', label: 'Note', config: {} }], edges: [] },
    } });
    expect(parseAtRest(FlowSchema, flow).findings.map((f) => f.path.join('.'))).toEqual(
      ['nodes.1.config.try.nodes.0.config.approvers.1.organization'],
    );
  });

  it('any other finding beside it, or a value that is not text, still refuses the flow at rest', () => {
    for (const config of [{ approvers: [{ ...CFO, organization: 42 }] }, { approvers: [{ ...CFO, organization: null }] }, { ...carrying, bogus: 1 }, { approvers: [{ ...CFO, org: '$root' }] }]) {
      expect(parseAtRest(FlowSchema, flowWith(config)).success).toBe(false);
    }
  });

  it('the posture does not outlive the call', () => {
    parseAtRest(FlowSchema, flowWith(carrying));
    expect(FlowSchema.safeParse(flowWith(carrying)).success).toBe(false);
  });
});

describe('an approver\'s `organization`: the registration', () => {
  it('registers the key and one D3 entry in step 19', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('automation/ApprovalNodeApprover:organization');
    expect(MIGRATIONS_BY_MAJOR[19]!.semantic.filter((entry) => entry.id === D3_ID)).toHaveLength(1);
  });

  it('is never dropped automatically: the chain leaves the key where it is and lists the decision', () => {
    const stack = { flows: [flowWith({ approvers: [{ ...CFO, organization: '$root' }] })] };
    const result = applyMetaMigrations(stack as never, 18);
    expect(JSON.stringify(result.stack)).toContain('"organization":"$root"');
    expect(JSON.stringify(result)).toContain(D3_ID);
    expect(ALL_CONVERSIONS.filter((c) => /approver/.test(c.id) && /organization/.test(c.id))).toEqual([]);
  });

  it('the exports that only worked the key are gone', () => {
    for (const name of ['APPROVER_ORG_SYMBOLS', 'approverTypeIsOrgScoped']) {
      expect(automation).not.toHaveProperty(name);
    }
  });
});
