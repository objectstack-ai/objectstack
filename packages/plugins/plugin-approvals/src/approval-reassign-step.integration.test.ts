// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47724] The `approval_reassign` flow step: when the record names another
 * approver while its approval waits, a flow of the app moves the request.
 *
 * What is pinned: the hand-over itself (slate, index, history, notice, who may
 * decide afterwards); that a `from` which is not waiting moves nothing, also
 * when the slate moves while the step is at work; that the step gives a run no
 * more than the *Reassign* action gives the same person; and that a misspelt
 * key is refused where the flow is registered.
 *
 * The real kernel, engine, automation service and approval nodes, over
 * driver-sql on better-sqlite3 `:memory:`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
const SYS = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] }) as any;
const text = (name: string) => ({ name, type: 'text' as const });

const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

const INVOICE = { name: 'crm_invoice', label: 'Invoice', fields: { name: text('name'), approver: text('approver'), second: text('second') } };
const BATCH = { name: 'crm_batch', label: 'Batch', fields: { name: text('name') } };

const cel = (source: string) => ({ dialect: 'cel', source });
const edge = (source: string, target: string, more: Record<string, unknown> = {}) => ({ id: `${source}_${target}`, source, target, ...more });
const flow = (name: string, nodes: unknown[], edges: unknown[], more: Record<string, unknown> = {}) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges, ...more,
});
const hand = (config: Record<string, unknown>) => ({ id: 'hand', type: 'approval_reassign', label: 'Hand over', config });
const handing = (name: string, config: Record<string, unknown>, runAs = 'system') =>
  flow(name, [hand(config)], [edge('start', 'hand'), edge('hand', 'end')], { runAs });
const ask = (name: string, approvers: unknown[], behavior = 'first_response') => flow(
  name, [{ id: 'only', type: 'approval', label: 'Only', config: { approvers, behavior } }],
  [edge('start', 'only'), edge('only', 'end', { id: 'yes', label: 'approve' }), edge('only', 'end', { id: 'no', label: 'reject' })],
);
const FOLLOW = { to: cel('record.approver'), from: cel('previous.approver') };
const FLOWS = [
  ask('one', [{ type: 'field', value: 'approver' }]),
  ask('two', [{ type: 'field', value: 'approver' }, { type: 'field', value: 'second' }], 'unanimous'),
  handing('follow', { ...FOLLOW, comment: 'The record names another approver' }),
  handing('follow_as_user', FOLLOW, 'user'),
  handing('no_from', { to: cel('record.approver') }),
  handing('to_nobody', { to: 'usr_gone', from: cel('previous.approver') }),
  flow('caught', [hand({ to: 'usr_gone' }), { id: 'rest', type: 'assignment', label: 'Rest', config: { assignments: { caught: true } } }], [
    edge('start', 'hand'), edge('hand', 'end'), edge('hand', 'rest', { type: 'fault' }), edge('rest', 'end'),
  ], { runAs: 'system' }),
  flow('reads_answer', [hand(FOLLOW), { id: 'rest', type: 'assignment', label: 'Rest', config: { assignments: { told: true } } }], [
    edge('start', 'hand'), edge('hand', 'end', { condition: 'vars.hand.reassigned' }),
    edge('hand', 'rest', { condition: '!vars.hand.reassigned && vars.hand.reason == "from_not_waiting"' }), edge('rest', 'end'),
  ], { runAs: 'system' }),
  flow('each', [{
    id: 'all', type: 'loop', label: 'All',
    config: {
      collection: cel('vars.ids'), iteratorVariable: 'item',
      body: { nodes: [hand({ to: 'bob', from: 'ann', objectName: 'crm_invoice', recordId: cel('item') })], edges: [] },
    },
  }], [edge('start', 'all'), edge('all', 'end')], { runAs: 'system', variables: [{ name: 'ids', type: 'list', isInput: true }] }),
];

let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
const notices: any[] = [];
let records = 0;

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [INVOICE, BATCH, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann', 'bob', 'cat', 'boss', 'stranger']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }
  const logger: any = { debug() {}, info() {}, warn() {}, error() {} };
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async (notice: any) => { notices.push(notice); } } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  bindApprovalLockHook(ql as any, logger);
  for (const f of FLOWS) automation.registerFlow(f.name, f as any);
}, 60_000);

afterAll(async () => { await kernel?.shutdown(); });
beforeEach(() => { notices.length = 0; vi.restoreAllMocks(); });

const rows = (object: string, where: Record<string, unknown>): Promise<any[]> => ql.find(object, { where, context: SYS });
const requestOf = async (recordId: string) => (await rows('sys_approval_request', { record_id: recordId }))[0];
const slateOf = async (recordId: string) => String((await requestOf(recordId)).pending_approvers).split(',');
const moves = async (recordId: string) =>
  rows('sys_approval_action', { request_id: (await requestOf(recordId)).id, action: 'reassign' });

/** An invoice whose approval waits on `approver` (and `second`). */
async function waiting(approver = 'ann', second?: string): Promise<any> {
  const row: any = await ql.insert('crm_invoice', {
    id: `inv_${++records}`, name: 'Invoice', approver, ...(second && { second }), organization_id: ORG,
  }, { context: SYS } as any);
  const run = await automation.execute(second ? 'two' : 'one', { object: 'crm_invoice', record: row, userId: 'owner', tenantId: ORG } as any);
  expect(run).toMatchObject({ status: 'paused' });
  notices.length = 0;
  return row;
}

/** A run of a flow, when `approver` of the record changed from `was` to `now`. */
async function run(name: string, row: any, change: { was?: unknown; now?: unknown } = {}, userId = 'owner', more: Record<string, unknown> = {}) {
  const result: any = await automation.execute(name, {
    object: 'crm_invoice', record: { ...row, approver: change.now ?? 'bob' }, previous: { ...row, approver: change.was === undefined ? row.approver : change.was },
    userId, tenantId: ORG, ...more,
  } as any);
  const log: any = (await automation.listRuns(name))[0];
  return { ok: result.success, error: String(result.error ?? ''), ran: log?.steps?.filter((s: any) => s.status !== 'skipped').map((s: any) => s.nodeId) };
}

/** What the service answered the step. */
const answers = () => vi.spyOn(svc, 'reassignWaiting');
const answerOf = (spy: ReturnType<typeof answers>) => spy.mock.results[0]!.value;

describe('the hand-over', () => {
  it('moves the request to the new approver, as the Reassign action does', async () => {
    const row = await waiting();
    const spy = answers();
    expect((await run('follow', row)).ok).toBe(true);
    const request = await requestOf(row.id);
    expect(await answerOf(spy)).toEqual({ reassigned: true, requestId: request.id });
    expect(request).toMatchObject({ status: 'pending', pending_approvers: 'bob' });
    expect((await rows('sys_approval_approver', { request_id: request.id })).map((r) => r.approver)).toEqual(['bob']);
    expect(await moves(row.id)).toMatchObject([
      { reassign_from: 'ann', reassign_to: 'bob', actor_id: 'owner', comment: 'The record names another approver' },
    ]);
    expect(notices.map((n) => [n.topic, n.audience])).toEqual([['approval.reassigned', ['bob']]]);
    await expect(svc.decide(request.id, { decision: 'approve', actorId: 'ann' } as any, as('ann'))).rejects.toThrow(/FORBIDDEN|NOT_FOUND/);
    await svc.decide(request.id, { decision: 'approve', actorId: 'bob' } as any, as('bob'));
    expect((await requestOf(row.id)).status).toBe('approved');
  });

  it('moves one place of several, and leaves the others', async () => {
    const row = await waiting('ann', 'cat');
    expect((await run('follow', row)).ok).toBe(true);
    expect((await slateOf(row.id)).sort()).toEqual(['bob', 'cat']);
  });

  it('reads `from` in the other spelling of the same person', async () => {
    const row = await waiting('ann@example.test');
    const [held] = await slateOf(row.id);
    expect((await run('follow', row, { was: 'ANN@example.test' })).ok).toBe(true);
    expect(await slateOf(row.id)).toEqual(['bob']);
    expect(await moves(row.id)).toMatchObject([{ reassign_from: held }]);
  });

  it.each([
    ['a user id where the slate holds the email', 'ann@example.test', 'ann'],
    ['an email where the slate holds the user id', 'ann', 'ann@example.test'],
    ['an email in another letter case where the slate holds the user id', 'ann', 'ANN@example.test'],
  ])('finds the place of the person `from` names: %s', async (_what, slot, was) => {
    const row = await waiting(slot, 'cat');
    const before = await slateOf(row.id);
    expect(before).toContain(slot);
    expect((await run('follow', row, { was })).ok).toBe(true);
    expect((await slateOf(row.id)).sort()).toEqual(['bob', 'cat']);
    expect(await moves(row.id)).toMatchObject([{ reassign_from: slot, reassign_to: 'bob' }]);
  });

  it.each(['ann', 'ann@example.test'])('a request that holds a person twice loses the place `from` spells: %s', async (was) => {
    const row = await waiting('ann', 'ann@example.test');
    expect((await slateOf(row.id)).sort()).toEqual(['ann', 'ann@example.test']);
    expect((await run('follow', row, { was })).ok).toBe(true);
    expect((await slateOf(row.id)).sort()).toEqual(['ann', 'ann@example.test', 'bob'].filter((slot) => slot !== was));
    expect(await moves(row.id)).toMatchObject([{ reassign_from: was, reassign_to: 'bob' }]);
  });

  it.each([['ann', 'ann@example.test'], ['ann@example.test', 'ann']])(
    'a place held as %s does not move to the same person named as %s', async (slot, now) => {
      const row = await waiting(slot);
      const spy = answers();
      expect((await run('follow', row, { was: slot, now })).ok).toBe(true);
      expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'same_approver' });
      expect(await slateOf(row.id)).toEqual([slot]);
    },
  );

  it('takes the record from `objectName` and `recordId`, in a loop on another object', async () => {
    const [a, b] = [await waiting(), await waiting()];
    const result: any = await automation.execute('each', { params: { ids: [a.id, b.id] }, object: 'crm_batch', userId: 'owner', tenantId: ORG } as any);
    expect(result.error).toBeUndefined();
    expect([await slateOf(a.id), await slateOf(b.id)]).toEqual([['bob'], ['bob']]);
  });
});

describe('nothing to move', () => {
  it.each([
    ['one person', undefined], ['two people', 'cat'],
  ])('a `from` that is not waiting leaves the slate of %s whole', async (_what, second) => {
    const row = await waiting('ann', second);
    const before = await slateOf(row.id);
    const spy = answers();
    expect((await run('follow', row, { was: 'stranger' })).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'from_not_waiting' });
    expect(await slateOf(row.id)).toEqual(before);
    expect([await moves(row.id), notices]).toEqual([[], []]);
  });

  it('a later step reads the answer', async () => {
    const row = await waiting();
    expect((await run('reads_answer', row, { was: 'stranger' })).ran).toContain('rest');
    expect((await run('reads_answer', row)).ran).not.toContain('rest');
  });

  it('a `from` that came out empty moves nothing', async () => {
    const row = await waiting();
    const spy = answers();
    expect((await run('follow', row, { was: null })).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'from_not_waiting' });
    expect(await slateOf(row.id)).toEqual(['ann']);
  });

  it('a slate that moves after the step looked is not replaced', async () => {
    const row = await waiting('ann', 'cat');
    const spy = answers();
    const door = svc.reassign.bind(svc);
    vi.spyOn(svc, 'reassign').mockImplementationOnce(async (...call) => {
      await door((await requestOf(row.id)).id, { actorId: 'boss', from: 'ann', to: 'boss' }, { ...SYS } as any);
      return door(...call);
    });
    expect((await run('follow', row)).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'from_not_waiting' });
    expect((await slateOf(row.id)).sort()).toEqual(['boss', 'cat']);
  });

  it('a slate that moves after the door looked, before its write, is judged again', async () => {
    const row = await waiting('ann', 'cat');
    const requestId = (await requestOf(row.id)).id;
    const spy = answers();
    const door = svc.reassign.bind(svc);
    let moved = false;
    // The last question the door asks before it claims its write.
    vi.spyOn(svc as any, 'assertReassignTargetIsNotExcluded').mockImplementation(async () => {
      if (moved) return;
      moved = true;
      await door(requestId, { actorId: 'boss', from: 'ann', to: 'boss' }, { ...SYS } as any);
    });
    expect((await run('follow', row)).ok).toBe(true);
    expect(moved).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'from_not_waiting' });
    expect((await slateOf(row.id)).sort()).toEqual(['boss', 'cat']);
    expect(await moves(row.id)).toMatchObject([{ reassign_from: 'ann', reassign_to: 'boss' }]);
  });

  it('a request decided while the step is at work answers as none', async () => {
    const row = await waiting();
    const requestId = (await requestOf(row.id)).id;
    const spy = answers();
    const door = svc.reassign.bind(svc);
    vi.spyOn(svc, 'reassign').mockImplementationOnce(async (...call) => {
      await svc.decide(requestId, { decision: 'approve', actorId: 'ann' } as any, as('ann'));
      return door(...call);
    });
    expect((await run('follow', row)).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'no_pending_request' });
  });

  it('another request opened meanwhile is judged from the start', async () => {
    const row = await waiting();
    const first = (await requestOf(row.id)).id;
    const spy = answers();
    const door = svc.reassign.bind(svc);
    vi.spyOn(svc, 'reassign').mockImplementationOnce(async (...call) => {
      await svc.decide(first, { decision: 'approve', actorId: 'ann' } as any, as('ann'));
      await automation.execute('one', { object: 'crm_invoice', record: row, userId: 'owner', tenantId: ORG } as any);
      return door(...call);
    });
    expect((await run('follow', row)).ok).toBe(true);
    const [second] = await rows('sys_approval_request', { record_id: row.id, status: 'pending' });
    expect(second.id).not.toBe(first);
    expect(await answerOf(spy)).toEqual({ reassigned: true, requestId: second.id });
    expect(second.pending_approvers).toBe('bob');
  });

  it('a record with no waiting request', async () => {
    const spy = answers();
    expect((await run('follow', { id: 'inv_none', approver: 'ann' })).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'no_pending_request' });
  });

  it('a `to` who holds the place already, in either spelling', async () => {
    const row = await waiting();
    const spy = answers();
    expect((await run('follow', row, { now: 'ann' })).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'same_approver' });
    expect(await moves(row.id)).toEqual([]);
  });
});

describe('`from` left out', () => {
  it('is the one person waiting', async () => {
    const row = await waiting();
    expect((await run('no_from', row)).ok).toBe(true);
    expect(await slateOf(row.id)).toEqual(['bob']);
  });

  it('fails the step with several waiting, and names the key to set', async () => {
    const row = await waiting('ann', 'cat');
    const before = await slateOf(row.id);
    const { ok, error } = await run('no_from', row);
    expect(ok).toBe(false);
    expect(error).toContain('2 approvers wait on');
    expect(error).toContain('Set `from`');
    expect(await slateOf(row.id)).toEqual(before);
  });

  it('fails the step on a request that names nobody, and does not ask for a `from`', async () => {
    const row = await waiting();
    await ql.update('sys_approval_request', { id: (await requestOf(row.id)).id, pending_approvers: '' }, { context: SYS } as any);
    const { ok, error } = await run('no_from', row);
    expect(ok).toBe(false);
    expect(error).toContain('names nobody');
    expect(error).not.toContain('`from`');
  });
});

describe('a refusal of the door', () => {
  it('fails the step, and nothing moves', async () => {
    const row = await waiting();
    const { ok, error } = await run('to_nobody', row);
    expect(ok).toBe(false);
    expect(error).toContain('usr_gone');
    expect(await slateOf(row.id)).toEqual(['ann']);
  });

  it('can be taken by a `fault` edge', async () => {
    const row = await waiting();
    const { ok, ran } = await run('caught', row);
    expect(ok).toBe(true);
    expect(ran).toContain('rest');
  });
});

describe("a `runAs: 'user'` run may do what the person may do at the Reassign action", () => {
  it('the submitter, who reads the request and holds no place, is refused, by both doors', async () => {
    const row = await waiting();
    const requestId = (await requestOf(row.id)).id;
    await expect(svc.reassign(requestId, { actorId: 'owner', from: 'ann', to: 'bob' }, as('owner'))).rejects.toThrow(/FORBIDDEN/);
    const { ok, error } = await run('follow_as_user', row);
    expect(ok).toBe(false);
    expect(error).toContain('FORBIDDEN');
    expect(await slateOf(row.id)).toEqual(['ann']);
    expect(await moves(row.id)).toEqual([]);
  });

  it('somebody who may not read the request learns of none', async () => {
    const row = await waiting();
    const spy = answers();
    expect((await run('follow_as_user', row, {}, 'stranger')).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'no_pending_request' });
    expect(await slateOf(row.id)).toEqual(['ann']);
  });

  it('a fellow approver may not move the place of another', async () => {
    const row = await waiting('ann', 'cat');
    const before = await slateOf(row.id);
    const { ok, error } = await run('follow_as_user', row, {}, 'cat');
    expect(ok).toBe(false);
    expect(error).toContain('FORBIDDEN');
    expect(await slateOf(row.id)).toEqual(before);
  });

  it('the approver hands over their own place', async () => {
    const row = await waiting();
    expect((await run('follow_as_user', row, {}, 'ann')).ok).toBe(true);
    expect(await slateOf(row.id)).toEqual(['bob']);
    expect(await moves(row.id)).toMatchObject([{ actor_id: 'ann' }]);
  });

  it('an administrator moves the place of another, and a stale `from` still replaces nobody', async () => {
    const ADMIN = { permissions: ['organization_admin_no_bypass'] };
    const row = await waiting('ann', 'cat');
    const before = await slateOf(row.id);
    const spy = answers();
    expect((await run('follow_as_user', row, { was: 'stranger' }, 'boss', ADMIN)).ok).toBe(true);
    expect(await answerOf(spy)).toEqual({ reassigned: false, reason: 'from_not_waiting' });
    expect(await slateOf(row.id)).toEqual(before);
    expect((await run('follow_as_user', row, {}, 'boss', ADMIN)).ok).toBe(true);
    expect((await slateOf(row.id)).sort()).toEqual(['bob', 'cat']);
    expect(await moves(row.id)).toMatchObject([{ actor_id: 'boss', via_override: true }]);
  });

  it('a run that names nobody is refused', async () => {
    const row = await waiting();
    const result: any = await automation.execute('follow_as_user', { object: 'crm_invoice', record: { ...row, approver: 'bob' }, previous: row, tenantId: ORG } as any);
    expect(result.success).toBe(false);
    expect(await slateOf(row.id)).toEqual(['ann']);
  });
});

describe('registration', () => {
  it('refuses a misspelt key', () => {
    expect(() => automation.registerFlow('misspelt', handing('misspelt', { to: 'bob', form: 'ann' }) as any)).toThrow(/form/);
  });
});
