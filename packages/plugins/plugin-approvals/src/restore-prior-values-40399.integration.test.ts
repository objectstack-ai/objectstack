// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, R5, N5, #40399] The restore on the real stack: a
 * real {@link ObjectKernel}, the real ObjectQL engine over
 * `@objectstack/driver-sql` + better-sqlite3 `:memory:`, the real record-change
 * trigger and automation engine, and the real {@link ApprovalService}.
 *
 * What only a real driver shows:
 *  - N5: a value the driver hands back in another spelling (a date, a
 *    datetime, a decimal, a multi-select in another order) is neither read as
 *    moved nor written again, and a value written lands as itself;
 *  - the conditional update (the row named by id and by its `updated_at` as
 *    read) reaches the real driver's predicate update and writes the row;
 *  - a validation rule of the object refuses the restore with its own
 *    message, and the transition stands;
 *  - a `readonlyWhen` that holds drops a value without refusing: recorded as
 *    not landed;
 *  - the restore's write is an ordinary update of the record: another flow
 *    bound to the object starts off it.
 *
 * The fixture is `status-mirror-cascade.integration.test.ts`'s (its notes on
 * the expected read refusal and the authz objects hold here unchanged).
 */

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { SysUnit } from '@objectstack/platform-objects/system';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
// The shared expected-noise capture, declared in `CROSS_PACKAGE_TEST_INPUTS`
// (see `status-mirror-cascade.integration.test.ts`).
import { captureExpectedReadRefusals } from '../../../runtime/src/expected-read-refusal-noise.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const EXPECTED_ABSENT_PROBE_TABLES = [
  'sys_approval_delegation',
] as const;

/**
 * ⚠️ [#17985] The authz objects a real approval decision makes core's
 * `resolveUserAuthzGrants` read. They belong to `@objectstack/plugin-auth` and
 * `@objectstack/plugin-security`; they are spelled LOCALLY here, with only the
 * columns that resolver reads, so this fixture adds no dependency edge onto
 * either package (the `find-envelope-limb-removal.test.ts` /
 * `signup-existing-address-refusal.test.ts` precedent, applied by PR #17982 to
 * the two `plugin-auth` fixtures that carried the same defect).
 *
 * Columns, and why each one is here — every other column of the real objects is
 * deliberately absent, because no read on this path touches it:
 *   `sys_user`                 id (filter), email (the RLS owner-email fallback)
 *   `sys_member`               user_id / organization_id (filters), role
 *   `sys_user_position`        user_id (filter), position, organization_id
 *   `sys_user_permission_set`  user_id (filter), permission_set_id, organization_id
 *   `sys_position`             name (filter), id, active (`isRowActive`),
 *                              organization_id (the driver's tenant scope)
 *
 * ⛔ `sys_position_permission_set` and `sys_permission_set` are NOT here: the
 * resolver reaches them only once a `sys_position` row resolves and a
 * permission-set id is collected, and these cases seed neither — registering
 * them would add fixture surface no read in this file touches. The ADR-0091
 * validity columns are absent for the reason `sys_member` lacks them today:
 * `isGrantActive` reads an absent bound as unbounded, so declaring them would
 * change no verdict here.
 */
const authzResolverObjects = [
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_user',
      label: 'User',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        email: { name: 'email', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_member',
      label: 'Member',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
        role: { name: 'role', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_position',
      label: 'User Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        position: { name: 'position', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_permission_set',
      label: 'User Permission Set',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        permission_set_id: { name: 'permission_set_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_position',
      label: 'Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        name: { name: 'name', type: 'text' as const },
        active: { name: 'active', type: 'boolean' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
] as const;

/** [commit c28e4cfae] Shared by both kernels this file boots; asserted once in `afterAll`. */
const noise = captureExpectedReadRefusals([...EXPECTED_ABSENT_PROBE_TABLES]);

/**
 * [commit c28e4cfae] The PIN half. ⛔ Repairing a failure here means re-deriving the list
 * above or finding out why a probe stopped firing — NEVER deleting the channel.
 * In particular a silent `sys_approval_delegation` means the out-of-office
 * delegation lookup stopped running on a decision, which is a finding.
 */
afterAll(() => {
  expect(noise.silentChannels()).toEqual([]);
});

const SUBMITTER = { userId: 'submitter', positions: [], permissions: [] } as any;
const APPROVER = { userId: 'approver', positions: [], permissions: [] } as any;

function makeSqliteDriver() {
  return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
}

const claim = {
  name: 'fin_claim',
  label: 'Claim',
  fields: {
    amount: { name: 'amount', label: 'Amount', type: 'number', scale: 2 },
    due: { name: 'due', label: 'Due', type: 'date' },
    at: { name: 'at', label: 'At', type: 'datetime' },
    tags: {
      name: 'tags', label: 'Tags', type: 'select', multiple: true,
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }],
    },
    memo: { name: 'memo', label: 'Memo', type: 'text', readonlyWhen: 'record.frozen == true' },
    frozen: { name: 'frozen', label: 'Frozen', type: 'boolean' },
    approval_status: { name: 'approval_status', label: 'Approval Status', type: 'text' },
    cascaded: { name: 'cascaded', label: 'Cascaded', type: 'text' },
  },
  validations: [
    { name: 'amount_floor', type: 'script', condition: 'record.amount < 10', message: 'Amount may not go below 10, not {{ record.amount }}', severity: 'error' },
  ],
};

/** Another flow bound to the object: it starts off the restore's write as off any update. */
const onPutBackFlow = {
  name: 'on_put_back',
  label: 'On Put Back',
  type: 'record_change',
  nodes: [
    {
      id: 'start', type: 'start', label: 'Start',
      config: { objectName: 'fin_claim', triggerType: 'record-after-update', condition: 'amount == 50.25' },
    },
    {
      id: 'stamp', type: 'update_record', label: 'Stamp',
      config: { objectName: 'fin_claim', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { cascaded: 'yes' } },
    },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'stamp' }, { id: 'e2', source: 'stamp', target: 'end' }],
};

/** [#40399] What a refused restore's trail row stores. */
const REFUSED_NOTE = 'The values before submission were not put back: the write was refused.';

const nodeConfig = {
  approvers: [{ type: 'user' as const, value: 'approver' }],
  behavior: 'first_response' as const,
  lockRecord: false,
  approvalStatusField: 'approval_status',
};

const SAVED = {
  id: 'c1', amount: 75.5, due: '2026-02-01', at: '2026-02-01T09:30:00.000Z', tags: ['c'],
  memo: 'new', frozen: false, approval_status: 'pending',
};
const BEFORE = {
  id: 'c1', amount: 50.25, due: '2026-01-15', at: '2026-01-15T08:00:00.000Z', tags: ['b', 'a'],
  memo: 'new', frozen: false, approval_status: 'draft',
};

describe('#40399 the restore on a real engine and a real SQL driver', () => {
  let data: ObjectQL;
  let svc: ApprovalService;
  let engine: ObjectQL | undefined;

  afterEach(async () => {
    try { await (engine as any)?.destroy?.(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();

    const objectql = kernel.getService<ObjectQL>('objectql');
    engine = objectql;
    // The engine is the data door these reads and writes go through.
    data = objectql;
    const automation = kernel.getService<AutomationEngine>('automation');

    const driver = makeSqliteDriver();
    noise.captureDriver(driver);
    await driver.connect();
    objectql.registerDriver(driver, true);
    noise.captureEngine(objectql);
    for (const def of [claim, SysApprovalRequest, SysApprovalAction, SysApprovalApprover]) {
      objectql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzResolverObjects) objectql.registry.registerObject(o.def as any, o.owner);
    objectql.registry.registerObject(
      {
        name: 'sys_organization', label: 'Organization', managedBy: 'better-auth',
        fields: { name: { type: 'text', label: 'Name' }, slug: { type: 'text', label: 'Slug' } },
      } as any,
      '@objectstack/plugin-auth',
    );
    await objectql.syncSchemas();
    await data.insert('sys_organization', { id: 'org_default', name: 'Default Organization', slug: 'default' }, { context: { isSystem: true } });
    objectql.registry.registerObject(SysApprovalDelegation as any, 'approvals-test', 'approvals-test');
    automation.registerFlow('on_put_back', onPutBackFlow as any);

    await data.insert('sys_user', { id: 'approver', email: 'approver@example.test' }, { context: { isSystem: true } });
    svc = new ApprovalService({ engine: objectql });
    // The approver may read every field of the claim (the answer names fields only a reader may read).
    const all = ['id', ...Object.keys(claim.fields)];
    svc.attachFieldVisibility({
      async getReadableFields(object: string) { return object === 'fin_claim' ? all : undefined; },
      async getQueryableFields(object: string) { return object === 'fin_claim' ? all : undefined; },
    } as any);
  });

  const readBack = async (): Promise<any> => data.findOne('fin_claim', { where: { id: 'c1' }, context: { isSystem: true } });
  const restoreRows = async (requestId: string) => (await data.find('sys_approval_action', {
    where: { request_id: requestId, action: 'restore' }, context: { isSystem: true },
  })) as any[];

  /** The record as the triggering save left it, and the request that save opened. */
  const openOn = async (saved: Record<string, unknown>, previous: Record<string, unknown>) => {
    await data.insert('fin_claim', saved, { context: { isSystem: true } });
    return (await svc.openNodeRequest({
      object: 'fin_claim', recordId: 'c1', runId: 'run_1', nodeId: 'review',
      flowName: 'claim_approval', config: nodeConfig, submitterId: 'submitter',
      record: saved, previous,
    } as any, SUBMITTER)) as { id: string };
  };
  /** A security service in the engine's slot that lets every reader read every field. */
  const readableToAll = () => {
    const all = async () => ['id', ...Object.keys(claim.fields)];
    (engine as any)[Symbol.for('objectstack.objectql.securityServiceSource')] = () => ({ getReadableFields: all, getQueryableFields: all });
  };
  const reject = (id: string) => svc.decide(id, { decision: 'reject', actorId: 'approver', comment: 'no' }, APPROVER);

  it('N5: a date, a datetime, a decimal and a multi-select are put back and land as themselves; another flow starts off the write', async () => {
    const req = await openOn(SAVED, BEFORE);
    const answer = await reject(req.id);
    expect(answer.request.status).toBe('rejected');
    expect(answer.restore?.status).toBe('restored');
    expect(answer.restore?.skipped).toEqual([]);
    expect([...(answer.restore?.restored ?? [])].sort()).toEqual(['amount', 'at', 'due', 'tags']);

    const row = await readBack();
    expect(Number(row.amount)).toBe(50.25);
    expect(String(row.due).slice(0, 10)).toBe('2026-01-15');
    expect(new Date(row.at).getTime()).toBe(Date.parse('2026-01-15T08:00:00.000Z'));
    expect([...(Array.isArray(row.tags) ? row.tags : JSON.parse(row.tags))].sort()).toEqual(['a', 'b']);
    // The status mirror's own write is not undone.
    expect(row.approval_status).toBe('rejected');

    const [trail] = await restoreRows(req.id);
    expect(trail.actor_id ?? null).toBeNull();
    const outcome = (await data.resolveInternalField('sys_approval_action', [trail.id], 'restore_outcome')).get(trail.id);
    expect(JSON.parse(String(outcome))).toEqual({ amount: 'restored', at: 'restored', due: 'restored', tags: 'restored' });

    await sleep(300);
    expect((await readBack()).cascaded).toBe('yes');
  });

  it('#40399: the restore row\'s outcome is narrowed per reader, on every read and every query of the data door', async () => {
    const req = await openOn(SAVED, BEFORE);
    await reject(req.id);
    const where = { request_id: req.id, action: 'restore' };
    const MEMBER: EngineQueryOptions['context'] = { userId: 'approver' };
    for (const context of [MEMBER, { isSystem: true }]) {
      const rows: any[] = await data.find('sys_approval_action', {
        where, fields: ['id', 'restore_outcome'], expand: { request_id: { object: 'sys_approval_request' } }, context,
      } satisfies EngineQueryOptions);
      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty('restore_outcome');
      expect(await data.findOne('sys_approval_action', { where, context })).not.toHaveProperty('restore_outcome');
    }
    const refused = { code: 'INVALID_FIELD', status: 400 };
    await expect(data.find('sys_approval_action', { where: { restore_outcome: { $ne: null } }, context: MEMBER })).rejects.toMatchObject(refused);
    await expect(data.find('sys_approval_action', { orderBy: [{ field: 'restore_outcome', order: 'asc' }], context: MEMBER })).rejects.toMatchObject(refused);
    await expect(data.aggregate('sys_approval_action', {
      groupBy: ['restore_outcome'], aggregations: [{ function: 'count', alias: 'n' }],
    } satisfies EngineAggregateOptions, { context: MEMBER })).rejects.toMatchObject(refused);
    // The approvals door still serves it, narrowed to the reader.
    const [trail] = (await svc.listActions(req.id, APPROVER)).filter((a) => a.action === 'restore');
    expect(trail.restore).toEqual({ amount: 'restored', at: 'restored', due: 'restored', tags: 'restored' });
  });

  it('N5: a value already there in another spelling is neither read as moved nor written again', async () => {
    const req = await openOn(SAVED, BEFORE);
    // Another writer puts the prior values back while pending, spelled otherwise.
    await data.update('fin_claim', {
      amount: '50.250', due: '2026-01-15', at: '2026-01-15T08:00:00Z', tags: ['a', 'b'],
    }, { where: { id: 'c1' }, context: { isSystem: true } });
    const answer = await reject(req.id);
    expect(answer.restore?.skipped).toEqual([]);
    expect([...(answer.restore?.restored ?? [])].sort()).toEqual(['amount', 'at', 'due', 'tags']);
    const row = await readBack();
    const tags = Array.isArray(row.tags) ? row.tags : JSON.parse(row.tags);
    // Not written again: the other writer's order stands.
    expect(tags).toEqual(['a', 'b']);
  });

  it('a field another writer moved while pending is kept, compared on the value read back from the driver', async () => {
    const req = await openOn(SAVED, BEFORE);
    await data.update('fin_claim', { amount: 80 }, { where: { id: 'c1' }, context: { isSystem: true } });
    const answer = await reject(req.id);
    expect(answer.restore?.skipped).toEqual([{ field: 'amount', reason: 'moved' }]);
    expect([...(answer.restore?.restored ?? [])].sort()).toEqual(['at', 'due', 'tags']);
    expect(Number((await readBack()).amount)).toBe(80);
  });

  it('#40399: a validation rule refuses an approver\'s reject: the answer carries its message, the trail a fixed sentence; nothing is put back and the reject stands', async () => {
    readableToAll();
    const req = await openOn(SAVED, { ...BEFORE, amount: 5 });
    const answer = await reject(req.id);
    expect(answer.request.status).toBe('rejected');
    expect(answer.restore?.status).toBe('refused');
    expect(answer.restore?.restored).toEqual([]);
    expect(answer.restore?.refusal).toContain('Amount may not go below 10, not 5');
    const row = await readBack();
    expect(Number(row.amount)).toBe(75.5);
    expect(String(row.due).slice(0, 10)).toBe('2026-02-01');
    expect(row.approval_status).toBe('rejected');
    const [trail] = await restoreRows(req.id);
    expect(trail.comment).toBe(REFUSED_NOTE);
  });

  it('#40399: a validation rule refuses the dead-run sweep\'s restore: the trail holds a fixed sentence, the administrators\' notice its message', async () => {
    readableToAll();
    const req = await openOn(SAVED, { ...BEFORE, amount: 5 });
    vi.spyOn((svc as any).holders, 'organizationAdministrators').mockResolvedValue({ ids: ['admin'] });
    const notify = vi.spyOn((svc as any).notifier, 'notify').mockResolvedValue(undefined as any);
    svc.attachAutomation({ getRun: async () => ({ status: 'failed' }) } as any);
    await svc.releaseDeadRunRequests();
    expect(Number((await readBack()).amount)).toBe(75.5);
    expect((await restoreRows(req.id)).map((r) => r.comment)).toEqual([REFUSED_NOTE]);
    expect((notify.mock.calls[0][0] as any).text({}).body).toContain('Amount may not go below 10, not 5');
  });

  it('a readonlyWhen that holds drops the value without refusing: recorded as not landed', async () => {
    const req = await openOn({ ...SAVED, frozen: true }, { ...BEFORE, memo: 'old', frozen: true });
    const answer = await reject(req.id);
    expect(answer.restore?.skipped).toEqual([{ field: 'memo', reason: 'not_landed' }]);
    expect((await readBack()).memo).toBe('new');
    expect(Number((await readBack()).amount)).toBe(50.25);
  });
});

/**
 * [ADR-0019 amendment R4 ▲5] The ADR's own case, end to end: an approved 30%
 * discount raised to 40% starts the approval's own flow (`discount > 20`, on a
 * change), the request is rejected, and the restore writes 30% back. 30%
 * meets the start condition again, so without the own-write mark the restore
 * would start that flow and open a new approval. With it, that flow does not
 * start, while another flow bound to the same object starts off the restore
 * as off any update. A caller who names the mark on an ordinary context
 * suppresses nothing.
 */
describe('#40399 the restore is the approval\'s own write: its own flow does not start off it', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let svc: ApprovalService;
  /** The `tally` nodes reached, by flow: one per run started. */
  let tallies: string[];

  const quote = {
    name: 'q_quote',
    label: 'Quote',
    fields: {
      discount: { name: 'discount', label: 'Discount', type: 'number' },
      approval_status: { name: 'approval_status', label: 'Approval Status', type: 'text' },
    },
  };
  const START = (condition: string) => ({
    id: 'start', type: 'start', label: 'Start',
    config: { objectName: 'q_quote', triggerType: 'record-after-update', condition },
  });
  /** A node that tallies a run of `flow` as it starts. */
  const TALLY = (flow: string) => ({ id: 'tally', type: 'mark', label: 'Tally', config: { flow } });
  const END = { id: 'end', type: 'end', label: 'End' };
  /** The approval's own flow: a discount raised above 20% needs approval. */
  const discountReview = {
    name: 'discount_review', label: 'Discount Review', type: 'record_change',
    nodes: [
      START('discount > 20 && previous.discount != discount'), TALLY('discount_review'),
      { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'approver' }], approvalStatusField: 'approval_status' } },
      END,
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'tally' }, { id: 'e2', source: 'tally', target: 'review' },
      { id: 'e3', source: 'review', target: 'end', label: 'approve' }, { id: 'e4', source: 'review', target: 'end', label: 'reject' },
    ],
  };
  /** Another flow on the object: a price notice, which has to see the discount go back. */
  const priceNotice = {
    name: 'price_notice', label: 'Price Notice', type: 'record_change',
    nodes: [START('previous.discount != discount'), TALLY('price_notice'), END],
    edges: [{ id: 'e1', source: 'start', target: 'tally' }, { id: 'e2', source: 'tally', target: 'end' }],
  };

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    tallies = [];
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');
    const driver = makeSqliteDriver();
    noise.captureDriver(driver);
    await driver.connect();
    ql.registerDriver(driver, true);
    noise.captureEngine(ql);
    for (const def of [quote, SysApprovalRequest, SysApprovalAction, SysApprovalApprover]) {
      ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzResolverObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' }, slug: { type: 'text', label: 'Slug' } } } as any,
      '@objectstack/plugin-auth',
    );
    await ql.syncSchemas();
    await ql.insert('sys_organization', { id: 'org_default', name: 'Default Organization', slug: 'default' }, { context: { isSystem: true } });
    ql.registry.registerObject(SysApprovalDelegation as any, 'approvals-test', 'approvals-test');
    for (const id of ['owner', 'approver']) await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: { isSystem: true } });

    const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    svc = new ApprovalService({ engine: ql, logger: quiet as any });
    svc.attachAutomation(automation as any);
    // The approver may read every field of the quote (the answer names fields only a reader may read).
    const all = ['id', ...Object.keys(quote.fields)];
    svc.attachFieldVisibility({
      async getReadableFields(object: string) { return object === 'q_quote' ? all : undefined; },
      async getQueryableFields(object: string) { return object === 'q_quote' ? all : undefined; },
    } as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    (automation as any).registerNodeExecutor({
      type: 'mark',
      descriptor: { type: 'mark', supportsPause: false },
      async execute(node: any) {
        tallies.push(String(node?.config?.flow));
        return { success: true };
      },
    });
    automation.registerFlow('discount_review', discountReview as any);
    automation.registerFlow('price_notice', priceNotice as any);
    // An approved 30%: inserted, which starts neither flow (both are on update).
    await ql.insert('q_quote', { id: 'q1', discount: 30, approval_status: 'approved' }, { context: { isSystem: true } });
  });

  const OWNER = { userId: 'owner', isSystem: true, positions: [], permissions: [] } as any;
  const readQuote = async () => (await ql.find('q_quote', { where: { id: 'q1' }, context: { isSystem: true } }))[0] as any;
  const requests = async () => (await ql.find('sys_approval_request', { where: { record_id: 'q1' }, context: { isSystem: true } })) as any[];
  /** Waits for the record-change dispatch a write set off to settle. */
  const until = async (done: () => Promise<boolean>) => {
    for (let i = 0; i < 40 && !(await done()); i++) await sleep(50);
  };
  const raiseTo40 = async () => {
    await ql.update('q_quote', { discount: 40 }, { where: { id: 'q1' }, context: OWNER });
    await until(async () => (await requests()).some((r) => r.status === 'pending'));
  };

  it('a 30% raised to 40% and rejected is written back to 30%: no new approval and no run of its own flow; another flow on the object starts', async () => {
    await raiseTo40();
    const [opened] = await requests();
    expect(opened?.status).toBe('pending');
    expect(tallies.filter((f) => f === 'discount_review')).toHaveLength(1);
    expect(tallies.filter((f) => f === 'price_notice')).toHaveLength(1);

    const answer = await svc.decide(String(opened.id), { decision: 'reject', actorId: 'approver', comment: 'too much' }, APPROVER);
    expect(answer.restore?.restored).toEqual(['discount']);
    await until(async () => tallies.filter((f) => f === 'price_notice').length >= 2);
    await sleep(200);

    expect(Number((await readQuote()).discount)).toBe(30);
    // The other flow saw the discount go back.
    expect(tallies.filter((f) => f === 'price_notice')).toHaveLength(2);
    // The approval's own flow did not start off the restore, so no new approval opened.
    expect(tallies.filter((f) => f === 'discount_review')).toHaveLength(1);
    expect((await requests()).map((r) => r.status)).toEqual(['rejected']);
  });

  it('a forged mark is ignored: an ordinary caller naming it on its write still starts the flow', async () => {
    await ql.update('q_quote', { discount: 40 }, {
      where: { id: 'q1' },
      context: { userId: 'owner', positions: [], permissions: [], approvalRestoreRequestId: 'areq_forged', approvalRestoreFlowName: 'discount_review' } as any,
    });
    await until(async () => (await requests()).some((r) => r.status === 'pending'));
    expect(tallies.filter((f) => f === 'discount_review')).toHaveLength(1);
    expect((await requests()).map((r) => r.status)).toEqual(['pending']);
  });
});

/**
 * [ADR-0019 amendment R8, #46056] A number and its unit come back from one
 * moment: a load saved from 500 to 600 gram, which a step of the approval's
 * own flow rewrites to 0.6 kilogram, holds 500 gram again once the approval
 * ends without approving.
 */
describe('#46056 a number and its unit are put back together', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let svc: ApprovalService;

  const load = {
    name: 'wh_load',
    label: 'Load',
    fields: {
      weight: { name: 'weight', label: 'Weight', type: 'number', scale: 3, unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
      weight_unit: { name: 'weight_unit', label: 'Weight Unit', type: 'text', unitConfig: { unitMode: 'code' } },
      note: { name: 'note', label: 'Note', type: 'text' },
      approval_status: { name: 'approval_status', label: 'Approval Status', type: 'text' },
    },
  };
  /** The same, with one of the two locked while the other holds a value: only the write itself can tell. */
  const lockedLoad = (name: string, field: 'weight' | 'weight_unit', readonlyWhen: string) => ({
    ...load, name, fields: { ...load.fields, [field]: { ...load.fields[field], readonlyWhen: { dialect: 'cel', source: readonlyWhen } } },
  });
  /** A quantity in packs, with the app's factor of its unit. */
  const pack = {
    name: 'wh_pack', label: 'Pack',
    fields: {
      quantity: {
        name: 'quantity', label: 'Quantity', type: 'number',
        unitConfig: { unitMode: 'record', unitField: 'unit', baseQuantity: { field: 'pieces', factorField: 'per_unit', factorUsedField: 'factor_used' } },
      },
      unit: { name: 'unit', label: 'Unit', type: 'text' },
      per_unit: { name: 'per_unit', label: 'Per Unit', type: 'number' },
      pieces: { name: 'pieces', label: 'Pieces', type: 'number', scale: 0, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'H87' } },
      factor_used: { name: 'factor_used', label: 'Factor Used', type: 'number', scale: 12, readonly: true },
      note: load.fields.note, approval_status: load.fields.approval_status,
    },
  };
  const approval = (id: string) => ({
    id, type: 'approval', label: id,
    config: { approvers: [{ type: 'user', value: 'approver' }], approvalStatusField: 'approval_status' },
  });
  /** Two steps, and the flow's own rewrite before the first one or between them. */
  const review = (name: string, order: string[], object = 'wh_load', fields: Record<string, unknown> = { weight: 0.6, weight_unit: 'KGM' }) => ({
    name, label: name, type: 'record_change', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: object, triggerType: 'record-after-update', condition: `note == "${name}" && previous.note != note` } },
      {
        id: 'to_kilogram', type: 'update_record', label: 'To Kilogram',
        config: { objectName: object, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields },
      },
      approval('first'), approval('second'),
      { id: 'revise', type: 'approval_revise', label: 'Revise' },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      ...order.slice(1).map((target, i) => ({ id: `n${i}`, source: order[i], target, ...(['first', 'second'].includes(order[i]) ? { label: 'approve' } : {}) })),
      { id: 'r1', source: 'first', target: 'end', label: 'reject' },
      { id: 'r2', source: 'second', target: 'end', label: 'reject' },
      { id: 'v1', source: 'first', target: 'revise', label: 'revise' },
      { id: 'v2', source: 'revise', target: 'first', label: 'resubmit', type: 'back' },
    ],
  });

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.use(new RecordChangeTriggerPlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');
    const driver = makeSqliteDriver();
    noise.captureDriver(driver);
    await driver.connect();
    ql.registerDriver(driver, true);
    noise.captureEngine(ql);
    for (const def of [
      load, pack, lockedLoad('wh_unit_locked', 'weight_unit', 'record.weight == 500'), lockedLoad('wh_weight_locked', 'weight', 'record.weight_unit == "GRM"'),
      { ...pack, name: 'wh_pack_locked', fields: { ...pack.fields, per_unit: { ...pack.fields.per_unit, readonlyWhen: { dialect: 'cel', source: 'record.quantity == 1' } } } },
      SysUnit, SysApprovalRequest, SysApprovalAction, SysApprovalApprover,
    ]) {
      ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzResolverObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' }, slug: { type: 'text', label: 'Slug' } } } as any,
      '@objectstack/plugin-auth',
    );
    await ql.syncSchemas();
    await ql.insert('sys_organization', { id: 'org_default', name: 'Default Organization', slug: 'default' }, { context: { isSystem: true } });
    ql.registry.registerObject(SysApprovalDelegation as any, 'approvals-test', 'approvals-test');
    for (const id of ['owner', 'approver']) await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: { isSystem: true } });

    const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    svc = new ApprovalService({ engine: ql, logger: quiet as any });
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    automation.registerFlow('converts_first', review('converts_first', ['start', 'to_kilogram', 'first', 'second', 'end']) as any);
    automation.registerFlow('converts_between', review('converts_between', ['start', 'first', 'to_kilogram', 'second', 'end']) as any);
    automation.registerFlow('converts_never', review('converts_never', ['start', 'first', 'second', 'end']) as any);
    await ql.insert('wh_load', { id: 'l1', weight: 500, weight_unit: 'GRM', note: 'old', approval_status: 'draft' }, { context: { isSystem: true } });
  });

  const automationOf = () => kernel.getService<AutomationEngine>('automation');
  const SYSTEM = { isSystem: true } as any;
  const OWNER = { userId: 'owner', isSystem: true, positions: [], permissions: [] } as any;
  const read = async () => {
    const { weight, weight_unit } = (await ql.find('wh_load', { where: { id: 'l1' }, context: SYSTEM }))[0] as any;
    return `${Number(weight)} ${weight_unit}`;
  };
  const write = (values: Record<string, unknown>) => ql.update('wh_load', values, { where: { id: 'l1' }, context: SYSTEM });
  /** The request at `status`, waited for: the record-change trigger starts the flow after the save. */
  const at = async (status: string): Promise<string> => {
    for (let i = 0; i < 60; i++) {
      const found = (await ql.find('sys_approval_request', { where: { record_id: 'l1', status }, context: SYSTEM })) as any[];
      if (found[0]) return String(found[0].id);
      await sleep(25);
    }
    throw new Error(`no ${status} request`);
  };
  const submit = async (flow: string) => {
    await ql.update('wh_load', { weight: 600, note: flow }, { where: { id: 'l1' }, context: OWNER });
    await at('pending');
  };
  const decide = async (decision: 'approve' | 'reject') => svc.decide(await at('pending'), { decision, actorId: 'approver', comment: 'read' }, APPROVER);
  const sendBack = async () => svc.sendBack(await at('pending'), { actorId: 'approver' } as any, APPROVER);
  const resubmit = async () => svc.resubmit(await at('returned'), { actorId: 'owner' } as any, { userId: 'owner', positions: [], permissions: [] } as any);
  const recall = async () => svc.recall(await at('returned'), { actorId: 'owner' }, { userId: 'owner', positions: [], permissions: [] } as any);

  const revise = async () => { await sendBack(); await write({ weight: 600, weight_unit: 'GRM' }); };
  const BOTH = { weight: 0.6, weight_unit: 'KGM' };

  it.each<[how: string, flow: string, steps: () => Promise<unknown>]>([
    ['sent back, revised, approved and rejected at the next step', 'converts_first', async () => { await revise(); await resubmit(); await decide('approve'); await decide('reject'); }],
    ['sent back, revised and rejected', 'converts_first', async () => { await revise(); await resubmit(); await decide('reject'); }],
    ['sent back, revised and recalled', 'converts_first', async () => { await revise(); await recall(); }],
    ['sent back and recalled at once', 'converts_first', async () => { await sendBack(); await recall(); }],
    ['sent back, submitted again as it was, and rejected', 'converts_first', async () => { await sendBack(); await resubmit(); await decide('reject'); }],
    ['rejected at the first step', 'converts_first', async () => { await decide('reject'); }],
    ['rewritten between the steps and rejected at the second', 'converts_between', async () => { await decide('approve'); await decide('reject'); }],
    ['rewritten by somebody else while pending, sent back, revised and rejected', 'converts_never', async () => { await write(BOTH); await revise(); await resubmit(); await decide('reject'); }],
    ['rewritten by somebody else while pending, sent back, submitted again as it was, and rejected', 'converts_never', async () => { await write(BOTH); await sendBack(); await resubmit(); await decide('reject'); }],
    ['rewritten in the revise window and rejected', 'converts_never', async () => { await sendBack(); await write(BOTH); await resubmit(); await decide('reject'); }],
  ])('500 gram comes back: %s', async (_how, flow, steps) => {
    await submit(flow);
    await steps();
    expect(await read()).toBe('500 GRM');
  });

  it.each<[what: string, values: Record<string, unknown>, stays: string]>([
    ['both', BOTH, '0.6 KGM'],
    ['the unit alone', { weight_unit: 'KGM' }, '600 KGM'],
  ])('what somebody else changed while the request was pending stays whole: %s', async (_what, values, stays) => {
    await submit('converts_never');
    await write(values);
    await decide('reject');
    expect(await read()).toBe(stays);
  });

  it('puts neither back where a rule of the app refuses the unit, and the request stays rejected', async () => {
    ql.registerHook('beforeUpdate', async (ctx: any) => {
      if (ctx.input?.data?.weight_unit === 'GRM') throw new Error('the unit may not go back');
    }, { object: 'wh_load', packageId: 'approvals-test' } as any);
    await submit('converts_first');
    const request = await at('pending');
    await decide('reject');
    expect(await read()).toBe('0.6 KGM');
    expect((await ql.find('sys_approval_request', { where: { id: request }, context: SYSTEM }))[0]).toMatchObject({ status: 'rejected' });
    const [row] = await ql.find('sys_approval_action', { where: { request_id: request, action: 'restore' }, context: SYSTEM }) as any[];
    expect(row.comment).toBe('The values before submission were not put back: the write was refused.');
  });

  it.each<[what: string, save: Record<string, unknown>]>([
    ['the quantity', { quantity: 2 }],
    ['the factor', { per_unit: 100 }],
  ])('one pack of 200 comes back with its factor, and so does the note: the save changed %s, and the flow wrote pieces', async (_what, save) => {
    automationOf().registerFlow('counts', review('counts', ['start', 'to_kilogram', 'first', 'second', 'end'], 'wh_pack', { quantity: 400, unit: 'H87', per_unit: 1 }) as any);
    await ql.insert('wh_pack', { id: 'l1', quantity: 1, unit: 'XBX', per_unit: 200, note: 'old' }, { context: SYSTEM });
    await ql.update('wh_pack', { ...save, note: 'counts' }, { where: { id: 'l1' }, context: OWNER });
    await at('pending');
    expect((await ql.find('wh_pack', { where: { id: 'l1' }, context: SYSTEM }))[0]).toMatchObject({ quantity: 400, unit: 'H87', per_unit: 1, pieces: 400 });

    await decide('reject');

    expect((await ql.find('wh_pack', { where: { id: 'l1' }, context: SYSTEM }))[0]).toMatchObject({
      quantity: 1, unit: 'XBX', per_unit: 200, pieces: 200, factor_used: 200, note: 'old',
    });
  });

  /** What the restore of `request` recorded of each field. */
  const recordedOf = async (request: string) => {
    const [row] = await ql.find('sys_approval_action', { where: { request_id: request, action: 'restore' }, context: SYSTEM }) as any[];
    return JSON.parse(String((await ql.resolveInternalField('sys_approval_action', [row.id], 'restore_outcome')).get(row.id)));
  };
  const recordOf = async (object: string) => (await ql.find(object, { where: { id: 'l1' }, context: SYSTEM }))[0];

  it.each(['wh_unit_locked', 'wh_weight_locked'])('a lock on one half keeps both, and the note goes back: %s', async (object) => {
    automationOf().registerFlow('locks', review('locks', ['start', 'to_kilogram', 'first', 'second', 'end'], object) as any);
    // The lock holds once both are back, not on the record as it is.
    await ql.insert(object, { id: 'l1', weight: 500, weight_unit: 'GRM', note: 'old' }, { context: SYSTEM });
    await ql.update(object, { weight: 600, weight_unit: 'TNE', note: 'locks' }, { where: { id: 'l1' }, context: OWNER });
    const request = await at('pending');
    await decide('reject');
    expect(await recordOf(object)).toMatchObject({ weight: 0.6, weight_unit: 'KGM', note: 'old' });
    expect(await recordedOf(request)).toEqual({ weight: 'not_landed', weight_unit: 'not_landed', note: 'restored' });
  });

  it('a lock on the factor keeps the unit and the number, also where the factor holds its value', async () => {
    automationOf().registerFlow('counts', review('counts', ['start', 'to_kilogram', 'first', 'second', 'end'], 'wh_pack_locked', { quantity: 3, unit: 'XPK', per_unit: 200 }) as any);
    await ql.insert('wh_pack_locked', { id: 'l1', quantity: 1, unit: 'XBX', per_unit: 200, note: 'old' }, { context: SYSTEM });
    await ql.update('wh_pack_locked', { quantity: 2, note: 'counts' }, { where: { id: 'l1' }, context: OWNER });
    const request = await at('pending');
    await decide('reject');
    expect(await recordOf('wh_pack_locked')).toMatchObject({ quantity: 3, unit: 'XPK', per_unit: 200, note: 'old' });
    expect(await recordedOf(request)).toEqual({ quantity: 'not_landed', unit: 'not_landed', pieces: 'not_landed', note: 'restored' });
  });

  it.each(['converts_first', 'converts_never'])('a unit of the organization that was retired since keeps the number and the unit, and the note goes back: %s', async (flow) => {
    const own = { ...SYSTEM, tenantId: 'org_default' };
    await ql.insert('sys_unit', { id: 'u1', code: 'JIN1', label: 'Jin', dimension: 'mass', ratio: 0.5, organization_id: 'org_default' }, { context: own });
    await ql.update('wh_load', { weight_unit: 'JIN1' }, { where: { id: 'l1' }, context: own });
    await ql.update('wh_load', { weight: 600, note: flow }, { where: { id: 'l1' }, context: { ...OWNER, tenantId: 'org_default' } });
    const request = await at('pending');
    const before = await recordOf('wh_load');
    await ql.update('sys_unit', { id: 'u1', retired: true }, { context: own });

    await decide('reject');

    expect(await recordOf('wh_load')).toMatchObject({ weight: before.weight, weight_unit: before.weight_unit, note: 'old' });
    expect(await recordedOf(request)).toEqual({
      weight: 'closed_value', note: 'restored', ...(flow === 'converts_first' ? { weight_unit: 'closed_value' } : {}),
    });
  });

  it('takes the unit from the approval whose save its number goes back before, where two overlap', async () => {
    // Sent back, the first approval does not hold the record: the second one opens there.
    await submit('converts_never');
    await sendBack();
    await ql.update('wh_load', { weight: 700, note: 'converts_first' }, { where: { id: 'l1' }, context: OWNER });
    const second = await at('pending');
    expect(await read()).toBe('0.6 KGM');
    await svc.recall(await at('returned'), { actorId: 'owner' }, { userId: 'owner', positions: [], permissions: [] } as any);
    await svc.decide(second, { decision: 'reject', actorId: 'approver', comment: 'read' }, APPROVER);
    expect(await read()).toBe('500 GRM');
  });

  it('puts what a revise window changed back to before the save, where another approval was opened over it in that window', async () => {
    // The save changes the note alone; the flow then writes the load as 0.6 kilogram.
    await ql.update('wh_load', { note: 'converts_first' }, { where: { id: 'l1' }, context: OWNER });
    await at('pending');
    await sendBack();
    await write({ weight: 700, weight_unit: 'GRM' });
    await ql.update('wh_load', { note: 'converts_never' }, { where: { id: 'l1' }, context: OWNER });
    const second = await at('pending');
    await recall();
    await svc.decide(second, { decision: 'reject', actorId: 'approver', comment: 'read' }, APPROVER);
    expect(await read()).toBe('500 GRM');
  });
});
