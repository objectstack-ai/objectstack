// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A request that ends without its approval leaves the record to another
 * approval that opened on it since and was approved or is still open.
 *
 * The real kernel, engine, automation service, approval nodes and record lock,
 * over a file SQLite.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const as = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const text = (name: string) => ({ name, type: 'text' as const });

const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

const MEMO = {
  name: 'crm_memo', label: 'Memo',
  fields: {
    name: text('name'), amount: { name: 'amount', type: 'number' as const },
    approval_status: {
      name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
      options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
    },
    legal_status: text('legal_status'),
  },
};

const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
/** A sign-off whose step mirrors onto `approvalStatusField`, or onto no field. */
const signOff = (name: string, approvalStatusField?: string) => ({
  name, label: 'Sign-off', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'step', type: 'approval', label: 'Step',
      config: {
        approvers: [{ type: 'user', value: 'ann' }],
        behavior: 'first_response', maxRevisions: 3, ...(approvalStatusField ? { approvalStatusField } : {}),
      },
    },
    { id: 'revise', type: 'approval_revise', label: 'Revise' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    edge('start', 'step'), edge('step', 'end', 'approve'), { ...edge('step', 'end', 'reject'), id: 'step_end_reject' },
    edge('step', 'revise', 'revise'), edge('revise', 'step', 'resubmit', 'back'),
  ],
});

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-earlier-returned-'));
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
  });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [MEMO, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }

  const logger: any = { debug() {}, info() {}, warn() {}, error() {} };
  bindApprovalLockHook(ql as any, logger);
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.attachMessaging({ emit: async () => {} } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  automation.registerFlow('sign_off', signOff('sign_off', 'approval_status') as any);
  automation.registerFlow('legal_review', signOff('legal_review', 'legal_status') as any);
  automation.registerFlow('no_field', signOff('no_field') as any);
}, 60_000);

afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

const memoOf = async (id: string) => (await ql.find('crm_memo', { where: { id }, context: SYS }) as any[])[0];
const requestOf = async (id: string) => (await ql.find('sys_approval_request', { where: { id }, context: SYS }) as any[])[0];

/** Save `amount` on the memo and start its approval, by `flow`, off that save. */
async function submit(memo: string, amount: number, flow = 'sign_off'): Promise<{ id: string; run: string }> {
  const previous = await memoOf(memo);
  await ql.update('crm_memo', { id: memo, amount }, { context: SYS });
  await automation.execute(flow, {
    object: 'crm_memo', record: await memoOf(memo), previous, userId: 'owner', event: 'update',
  } as any);
  const [request] = await ql.find('sys_approval_request', {
    where: { record_id: memo, status: 'pending' }, context: SYS,
  }) as any[];
  // A later request opens at a later instant.
  await new Promise((r) => setTimeout(r, 3));
  return { id: request.id, run: request.flow_run_id };
}

/** A memo that held 100, submitted at 500 and sent back. */
async function sentBack(): Promise<{ memo: string; old: { id: string; run: string } }> {
  const memo = `memo_${++records}`;
  await ql.insert('crm_memo', { id: memo, name: memo, amount: 100, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  const old = await submit(memo, 500);
  await svc.sendBack(old.id, { actorId: 'ann' } as any, as('ann'));
  expect(await requestOf(old.id)).toMatchObject({ status: 'returned' });
  expect(await memoOf(memo)).toMatchObject({ approval_status: 'returned', amount: 500 });
  return { memo, old };
}

describe('an earlier returned request is closed', () => {
  it('leaves the record alone, and locked, while a newer approval is pending', async () => {
    const { memo, old } = await sentBack();
    const newer = await submit(memo, 900);
    const before = await memoOf(memo);

    const closed = await svc.recall(old.id, { actorId: 'owner' }, as('owner'));

    expect(closed.restore).toBeUndefined();
    expect(await requestOf(old.id)).toMatchObject({ status: 'recalled' });
    expect(await requestOf(newer.id)).toMatchObject({ status: 'pending', pending_approvers: 'ann' });
    expect(await memoOf(memo)).toEqual(before);
    await expect(ql.update('crm_memo', { id: memo, amount: 1 }, { context: as('owner') })).rejects.toThrow(/RECORD_LOCKED/);
  });

  it('leaves the record alone when a newer approval was approved', async () => {
    const { memo, old } = await sentBack();
    const newer = await submit(memo, 900);
    await svc.decide(newer.id, { decision: 'approve', actorId: 'ann' }, as('ann'));
    const before = await memoOf(memo);

    await svc.recall(old.id, { actorId: 'owner' }, as('owner'));

    expect(await requestOf(old.id)).toMatchObject({ status: 'recalled' });
    expect(await requestOf(newer.id)).toMatchObject({ status: 'approved' });
    expect(await memoOf(memo)).toEqual(before);
  });

  it.each([
    ['another status field', 'legal_review', 'approved'],
    ['no status field', 'no_field', null],
  ])('writes only its own status field where a newer approval mirrors onto %s', async (_onto, flow, legal) => {
    const { memo, old } = await sentBack();
    const newer = await submit(memo, 900, flow);
    await svc.decide(newer.id, { decision: 'approve', actorId: 'ann' }, as('ann'));

    await svc.recall(old.id, { actorId: 'owner' }, as('owner'));

    expect(await requestOf(old.id)).toMatchObject({ status: 'recalled' });
    expect(await requestOf(newer.id)).toMatchObject({ status: 'approved' });
    expect(await memoOf(memo)).toMatchObject({ approval_status: 'recalled', legal_status: legal, amount: 900 });
  });

  it('puts the record back when no newer approval exists', async () => {
    const { memo, old } = await sentBack();

    const closed = await svc.recall(old.id, { actorId: 'owner' }, as('owner'));

    expect(closed.restore).toMatchObject({ status: 'restored' });
    expect(await requestOf(old.id)).toMatchObject({ status: 'recalled' });
    expect(await memoOf(memo)).toMatchObject({ approval_status: 'recalled', amount: 100 });
  });
});

describe('an approval that began before another one ends without approving', () => {
  /** The request `flow`'s approval opens next on `memo`, once another approval, by `other`, was decided or recalled. */
  async function nextRequestAfter(other?: { flow: string; ends: 'approve' | 'reject' | 'recall' }): Promise<{ memo: string; id: string }> {
    const { memo, old } = await sentBack();
    if (other) await end((await submit(memo, 900, other.flow)).id, other.ends);
    await svc.resubmit(old.id, { actorId: 'owner' } as any, as('owner'));
    const [next] = await ql.find('sys_approval_request', { where: { record_id: memo, status: 'pending' }, context: SYS }) as any[];
    return { memo, id: next.id };
  }
  const end = (id: string, how: 'approve' | 'reject' | 'recall') => (how === 'recall'
    ? svc.recall(id, { actorId: 'owner' }, as('owner'))
    : svc.decide(id, { decision: how, actorId: 'ann', comment: 'read' }, as('ann')));

  const ENDS = [['recall', 'recalled'], ['reject', 'rejected']] as const;

  it.each(ENDS)('by %s: puts no value back over an approved one, and writes its own status', async (how, status) => {
    const { memo, id } = await nextRequestAfter({ flow: 'sign_off', ends: 'approve' });

    const closed = await end(id, how);

    expect(closed.restore).toBeUndefined();
    expect(await requestOf(id)).toMatchObject({ status });
    expect(await memoOf(memo)).toMatchObject({ approval_status: status, amount: 900 });
  });

  it.each(ENDS)('by %s: leaves the status field of an approved one alone', async (how, status) => {
    const { memo, id } = await nextRequestAfter({ flow: 'legal_review', ends: 'approve' });

    await end(id, how);

    expect(await memoOf(memo)).toMatchObject({ approval_status: status, legal_status: 'approved', amount: 900 });
  });

  it.each(ENDS)('by %s: puts the record back where the other one was rejected or recalled', async (how, status) => {
    for (const ends of ['reject', 'recall'] as const) {
      const { memo, id } = await nextRequestAfter({ flow: 'sign_off', ends });

      const closed = await end(id, how);

      expect(closed.restore).toMatchObject({ status: 'restored' });
      expect(await memoOf(memo)).toMatchObject({ approval_status: status, amount: 100 });
    }
  });

  it.each(ENDS)('by %s: puts the record back where no other approval opened', async (how, status) => {
    const { memo, id } = await nextRequestAfter();

    const closed = await end(id, how);

    expect(closed.restore).toMatchObject({ status: 'restored' });
    expect(await memoOf(memo)).toMatchObject({ approval_status: status, amount: 100 });
  });

  it('by the revision limit, or by a run that ended: puts no value back over an approved one', async () => {
    const limited = await nextRequestAfter({ flow: 'sign_off', ends: 'approve' });
    const row = await requestOf(limited.id);
    await ql.update('sys_approval_request', {
      id: limited.id, node_config_json: JSON.stringify({ ...JSON.parse(row.node_config_json), maxRevisions: 0 }),
    }, { context: SYS });
    await svc.sendBack(limited.id, { actorId: 'ann' } as any, as('ann'));
    expect(await memoOf(limited.memo)).toMatchObject({ approval_status: 'rejected', amount: 900 });

    const dead = await nextRequestAfter({ flow: 'sign_off', ends: 'approve' });
    await automation.cancelRun((await requestOf(dead.id)).flow_run_id, 'stopped');
    await svc.releaseDeadRunRequests();
    expect(await requestOf(dead.id)).toMatchObject({ status: 'recalled' });
    expect(await memoOf(dead.memo)).toMatchObject({ approval_status: 'recalled', amount: 900 });
  });

  it('puts the record back when a returned request is recalled after a newer approval was rejected or recalled', async () => {
    for (const ends of ['reject', 'recall'] as const) {
      const { memo, old } = await sentBack();
      await end((await submit(memo, 900)).id, ends);

      await svc.recall(old.id, { actorId: 'owner' }, as('owner'));

      expect(await memoOf(memo)).toMatchObject({ amount: 100 });
    }
  });
});
