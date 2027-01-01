// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0105 D9 (amended 2026-12-23): a stored flow with the retired `organization`
 * on one approver, on the real stack: a real {@link ObjectKernel}, the ObjectQL
 * engine over `@objectstack/driver-sql` + better-sqlite3 `:memory:`, the
 * record-change trigger, the automation engine and the {@link ApprovalService}.
 *
 * The flow asks `boss` first, in a step without the key, and then a second step
 * whose approver carries it, the way a flow saved by an earlier version does:
 *  - armed at rest it registers with one finding, its trigger opens the first
 *    request, and that request can be decided;
 *  - only the second step is refused, when it looks that approver up, with the
 *    sentence that says what to change, and no request opens there; a step that
 *    looks nobody up by the key opens its request;
 *  - a write door (`registerFlow` with no posture) refuses the flow.
 *
 * The artifact doors are pinned in `@objectstack/core` (artifact-packages) and
 * `@objectstack/metadata` (plugin-artifact-at-rest-39282), the save doors in
 * `@objectstack/metadata-protocol` (protocol.save-at-rest-pause-39282).
 */

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { APPROVER_ORGANIZATION_RETIRED, APPROVER_ORGANIZATION_RULE_ID } from '@objectstack/spec/automation';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
// The shared expected-noise capture, declared in `CROSS_PACKAGE_TEST_INPUTS`
// (see `status-mirror-cascade.integration.test.ts`).
import { captureExpectedReadRefusals } from '../../../runtime/src/expected-read-refusal-noise.js';

const noise = captureExpectedReadRefusals([]);
afterAll(() => { expect(noise.silentChannels()).toEqual([]); });

const ORG = 'org_a';
const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const SUBMITTER = { userId: 'submitter', tenantId: ORG, positions: [], permissions: [] };
const BOSS = { userId: 'boss', tenantId: ORG, positions: [], permissions: [] } as any;
const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };

const text = (name: string) => ({ name, type: 'text' as const });
const object = (name: string, columns: string[], extra: Record<string, unknown> = {}) => ({
  name, label: name, fields: Object.fromEntries([...columns, 'organization_id'].map((c) => [c, text(c)])), ...extra,
});
/** What the authorization read of a decision reads, and no more. */
const DIRECTORY: Array<[owner: string, def: unknown]> = [
  ['@objectstack/plugin-auth', object('sys_user', ['name', 'email'])],
  ['@objectstack/plugin-auth', object('sys_member', ['user_id', 'role'])],
  ['@objectstack/plugin-auth', { ...object('sys_organization', ['name', 'slug']), managedBy: 'better-auth' }],
  ['@objectstack/plugin-security', object('sys_user_position', ['user_id', 'position'])],
  ['@objectstack/plugin-security', object('sys_user_permission_set', ['user_id', 'permission_set_id'])],
  ['@objectstack/plugin-security', object('sys_position', ['name'])],
];

const FLOW = 'claim_approval';
const step = (id: string, approver: Record<string, unknown>) => ({
  id, type: 'approval', label: id, config: { approvers: [approver], behavior: 'first_response', lockRecord: false },
});
/** start → `manager` (no key) → approve → `group_cfo` (the key) → end; reject → end. */
const flow = {
  name: FLOW, label: 'Claim approval', type: 'record_change', status: 'active',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'fin_claim', triggerType: 'record-after-create' } },
    step('manager', { type: 'user', value: 'boss' }),
    step('group_cfo', { type: 'position', value: 'cfo', organization: '$root' }),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'manager' },
    { id: 'e2', source: 'manager', target: 'group_cfo', label: 'approve' },
    { id: 'e3', source: 'manager', target: 'end', label: 'reject' },
    { id: 'e4', source: 'group_cfo', target: 'end', label: 'approve' },
    { id: 'e5', source: 'group_cfo', target: 'end', label: 'reject' },
  ],
};

describe('a stored flow with the retired `organization` on one approver', () => {
  let data: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let kernel: ObjectKernel;

  beforeEach(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    data = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    noise.captureDriver(driver);
    await driver.connect();
    data.registerDriver(driver, true);
    noise.captureEngine(data);
    for (const def of [object('fin_claim', ['title']), SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
      data.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const [owner, def] of DIRECTORY) data.registry.registerObject(def as any, owner);
    await data.syncSchemas();
    await data.insert('sys_organization', { id: ORG, name: 'A', slug: 'a', organization_id: ORG }, { context: SYSTEM });
    for (const id of ['boss', 'submitter']) {
      await data.insert('sys_user', { id, name: id, email: `${id}@example.test`, organization_id: ORG }, { context: SYSTEM });
      await data.insert('sys_member', { id: `m_${id}`, user_id: id, role: 'member', organization_id: ORG }, { context: SYSTEM });
    }

    svc = new ApprovalService({ engine: data as any, tenancyPosture: () => 'isolated' });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet);
  });

  afterEach(async () => { await kernel.shutdown(); });

  const requests = async () => (await data.find('sys_approval_request', { context: SYSTEM })) as any[];
  const until = async (ready: () => Promise<boolean>) => {
    await expect.poll(ready, { timeout: 5_000, interval: 20 }).toBe(true);
  };
  /** Arm the flow as a start does, then save a claim; answers the request its trigger opened. */
  const openFromTrigger = async (body: unknown = flow) => {
    automation.registerFlow(FLOW, body as any, undefined, { posture: 'at-rest' });
    await data.insert('fin_claim', { id: 'c1', title: 'Taxi', organization_id: ORG }, { context: SUBMITTER as any });
    await until(async () => (await requests()).length === 1);
    return (await requests())[0];
  };

  it('arms with one finding, and its trigger opens the request of the step without the key', async () => {
    const request = await openFromTrigger();
    expect(request).toMatchObject({ flow_node_id: 'manager', status: 'pending', record_id: 'c1' });
    const registration = automation.getFlowRegistration(FLOW);
    expect(registration.state).toBe('registered');
    const findings = registration.state === 'registered' ? registration.atRestFindings ?? [] : [];
    expect(findings.map((f) => [f.ruleId, f.path])).toEqual([
      [APPROVER_ORGANIZATION_RULE_ID, 'nodes.2.config.approvers.0.organization'],
    ]);
    expect(findings[0]!.message).toContain(APPROVER_ORGANIZATION_RETIRED);
  });

  it('a request that is open on the step without the key can be decided, and the run ends', async () => {
    const request = await openFromTrigger();
    const answer = await svc.decide(request.id, { decision: 'reject', actorId: 'boss', comment: 'no' }, BOSS);
    expect(answer.request.status).toBe('rejected');
    await until(async () => (await automation.listRuns(FLOW))[0]?.status === 'completed');
    expect((await requests()).map((r) => r.status)).toEqual(['rejected']);
  });

  it('only the step with the key is refused, when a run reaches it, with the sentence that says what to change', async () => {
    const request = await openFromTrigger();
    await svc.decide(request.id, { decision: 'approve', actorId: 'boss' }, BOSS).catch(() => undefined);
    await until(async () => (await automation.listRuns(FLOW))[0]?.status === 'failed');
    const [run] = await automation.listRuns(FLOW);
    expect(JSON.stringify(run)).toContain('Delete `organization` from this approver');
    // The decision stands, and nobody was asked in the second step.
    expect((await requests()).map((r) => [r.flow_node_id, r.status])).toEqual([['manager', 'approved']]);
  });

  /** The same flow with `config` on its first step, and the second step without the key. */
  const withFirstStep = (config: Record<string, unknown>) => {
    const copy = structuredClone(flow) as any;
    copy.nodes[1].config = { ...copy.nodes[1].config, ...config };
    delete copy.nodes[2].config.approvers[0].organization;
    return copy;
  };
  const BOSS_ENTRY = { type: 'user', value: 'boss' };
  /** A step that never looks the key's organization up runs as it did before the key was retired. */
  const STILL_OPENS: Array<[string, Record<string, unknown>]> = [
    ['blank', { approvers: [{ ...BOSS_ENTRY, organization: '' }] }],
    ['white space', { approvers: [{ ...BOSS_ENTRY, organization: '  ' }] }],
    ['on a fallback approver, while the approvers name somebody', {
      approvers: [BOSS_ENTRY], onEmptyApprovers: 'fallback', fallbackApprovers: [{ ...BOSS_ENTRY, organization: '$root' }],
    }],
    ['on an expression that names a person', { approvers: [{ type: 'expression', value: "'boss'", organization: '$root' }] }],
  ];

  it.each(STILL_OPENS)('the key %s: the stored flow loads, its step opens a request, and that is decided', async (_where, config) => {
    const body = withFirstStep(config);
    expect(() => automation.registerFlow(FLOW, body)).toThrow(/Delete `organization` from this approver/);
    const request = await openFromTrigger(body);
    expect(request).toMatchObject({ flow_node_id: 'manager', status: 'pending' });
    expect((await svc.decide(request.id, { decision: 'reject', actorId: 'boss', comment: 'no' }, BOSS)).request.status).toBe('rejected');
  });

  it.each([
    ['a fallback approver, once the approvers name nobody', {
      approvers: [{ type: 'expression', value: 'null' }], onEmptyApprovers: 'fallback',
      fallbackApprovers: [{ ...BOSS_ENTRY, organization: '$root' }],
    }, 'Delete `organization` from this approver'],
    ['an approver beside another error of the config', {
      approvers: [{ ...BOSS_ENTRY, organization: 42 }],
    }, "Approval node 'manager' has invalid config"],
  ])('the step fails on %s', async (_where, config, sentence) => {
    const body = withFirstStep(config);
    automation.registerFlow(FLOW, body, undefined, { posture: 'at-rest' });
    await data.insert('fin_claim', { id: 'c1', title: 'Taxi', organization_id: ORG }, { context: SUBMITTER as any });
    await until(async () => (await automation.listRuns(FLOW))[0]?.status === 'failed');
    expect(JSON.stringify((await automation.listRuns(FLOW))[0])).toContain(sentence);
    expect(await requests()).toEqual([]);
  });

  it('a write door refuses the flow with the same sentence', () => {
    expect(() => automation.registerFlow(FLOW, flow as any)).toThrow(/Delete `organization` from this approver/);
    expect(automation.getFlowRegistration(FLOW).state).not.toBe('registered');
  });
});
