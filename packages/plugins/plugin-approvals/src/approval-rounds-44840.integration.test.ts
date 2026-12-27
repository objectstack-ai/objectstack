// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44840] What submitting and recalling an approval no longer ask of the
 * store, and what stays as it was: the rows of an opening are written together
 * and an app's hooks run for each, the deleted-record hook leaves the flow
 * runs' own rows out and no other, and what a call read once is handed on only
 * where the call has not written there since. How many statements each action
 * sends is pinned in `approval-store-statements.dogfood.test.ts`.
 *
 * The real kernel, engine, automation service and approval nodes, over a file
 * SQLite.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindRecordDeleteCancelHook } from './lifecycle-hooks.js';
import { leftToOthers } from './approval-service/late-outcome.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const text = (name: string) => ({ name, type: 'text' as const });
const id = { ...text('id'), primaryKey: true };
const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;
const MEMO = {
  name: 'crm_memo', label: 'Memo', nameField: 'name',
  fields: { name: text('name'), note: text('note'), approval_status: text('approval_status') },
};

const edge = (source: string, target: string, label?: string) => ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
/** One step that ann and bob approve; the submitter is on its slate and is taken off it. */
const flow = (name: string, config: Record<string, unknown> = {}) => ({
  name, label: name, type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'sign', type: 'approval', label: 'Sign', config: {
      approvers: ['ann', 'bob', 'owner'].map((value) => ({ type: 'user', value })), behavior: 'first_response', excludeSubmitter: true, ...config,
    } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [edge('start', 'sign'), edge('sign', 'end', 'approve'), edge('sign', 'end', 'reject')],
});

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
const sent: any[] = [];
let records = 0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-rounds-'));
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [MEMO, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const user of ['owner', 'ann', 'bob']) {
    await ql.insert('sys_user', { id: user, email: `${user}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${user}`, user_id: user, organization_id: ORG, role: 'member' }, { context: SYS });
  }
  const logger: any = { debug() {}, info() {}, warn() {}, error() {} };
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.attachMessaging({ emit: async (event: any) => { sent.push(event); } } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  bindRecordDeleteCancelHook(ql as any, svc, logger);
  automation.registerFlow('sign_off', flow('sign_off') as any);
  automation.registerFlow('sign_off_mirrored', flow('sign_off_mirrored', { approvalStatusField: 'approval_status' }) as any);
}, 60_000);

afterEach(() => {
  ql.unregisterHooksByPackage('an-app');
  vi.restoreAllMocks();
  sent.length = 0;
});

afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

const rowsOf = async (object: string, where: Record<string, unknown>) =>
  await ql.find(object, { where, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[];

/** Start `name` on a new memo; the memo, what the start answered, and the request it opened. */
async function open(name = 'sign_off'): Promise<{ memo: string; result: any; request: any }> {
  const memo = `memo_${++records}`;
  const record = await ql.insert('crm_memo', { id: memo, name: `Memo ${records}`, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  const result = await automation.execute(name, { object: 'crm_memo', record, userId: 'owner', event: 'create' } as any);
  return { memo, result, request: (await rowsOf('sys_approval_request', { record_id: memo }))[0] };
}

const hook = (event: string, object: string, run: (ctx: any) => void) =>
  ql.registerHook(event, async (ctx: any) => { run(ctx); }, { object, packageId: 'an-app' } as any);

describe('the rows an opening writes together', () => {
  it('run the app\'s hooks for each row, in the order they are listed in', async () => {
    const seen: string[] = [];
    for (const event of ['beforeInsert', 'afterInsert']) {
      hook(event, 'sys_approval_approver', (ctx) => seen.push(`${event} ${ctx.input.data.approver}`));
      hook(event, 'sys_approval_action', (ctx) => seen.push(`${event} ${ctx.input.data.action}`));
    }

    const { request } = await open();

    expect(seen).toEqual([
      'beforeInsert ann', 'beforeInsert bob', 'afterInsert ann', 'afterInsert bob',
      'beforeInsert submit', 'beforeInsert comment', 'afterInsert submit', 'afterInsert comment',
    ]);
    expect((await rowsOf('sys_approval_approver', { request_id: request.id })).map((r) => r.approver).sort()).toEqual(['ann', 'bob']);
  });

  it('stand on the timeline in the order they are written in, though they carry one time', async () => {
    for (let i = 0; i < 12; i++) {
      const { request } = await open();
      expect((await rowsOf('sys_approval_action', { request_id: request.id })).map((r) => [r.action, r.actor_id])).toEqual([['submit', 'owner'], ['comment', null]]);
      expect((await svc.listActions(request.id, SYS as any)).map((r) => r.action)).toEqual(['submit', 'comment']);
    }
  });

  it.each([
    ['sys_approval_approver', (row: any) => row.approver === 'bob'],
    ['sys_approval_action', (row: any) => row.action === 'comment'],
  ] as const)('fail the step with the app\'s own refusal where it refuses one of them: %s', async (object, refuses) => {
    hook('beforeInsert', object, (ctx) => { if (refuses(ctx.input.data)) throw new Error('the app refuses this row'); });

    const { request, result } = await open();

    expect(result.success).toBe(false);
    expect(result.error).toContain('the app refuses this row');
    expect(await rowsOf(object, { request_id: request.id })).toEqual([]);
  });
});

describe('a deleted record', () => {
  it('ends the approval open on it', async () => {
    const { memo, request } = await open();

    await ql.delete('crm_memo', { where: { id: memo }, context: SYS });

    expect((await rowsOf('sys_approval_request', { id: request.id }))[0]).toMatchObject({ status: 'cancelled', cancel_reason: 'record_deleted' });
  });

  it('asks for no approval where it is the row of a flow run', async () => {
    const { request } = await open();
    const asked = vi.spyOn(svc, 'cancelForDeletedRecord');

    await ql.delete('sys_automation_run', { where: { id: request.flow_run_id }, context: SYS });

    expect(asked).not.toHaveBeenCalled();
    expect((await rowsOf('sys_approval_request', { id: request.id }))[0].status).toBe('pending');
  });
});

describe('the record a notice of an opening names', () => {
  it('is read as the opening left it: the app renamed it as its status was written', async () => {
    hook('beforeUpdate', 'crm_memo', (ctx) => { if (ctx.input.data.approval_status === 'pending') ctx.input.data.name = 'Renamed'; });

    await open('sign_off_mirrored');

    expect(sent.map((event) => [event.topic, event.audience, JSON.stringify(event.payload).includes('Renamed')]))
      .toEqual([['approval.requested', ['ann'], true], ['approval.requested', ['bob'], true]]);
  });

  it('is the one the opening read, where it wrote nothing on it', async () => {
    const find = vi.spyOn(ql, 'find');

    const { memo } = await open();

    expect(sent.map((event) => JSON.stringify(event.payload).includes(`Memo ${records}`))).toEqual([true, true]);
    expect(find.mock.calls.filter(([object, options]) => object === 'crm_memo' && (options as any)?.where?.id === memo)).toHaveLength(1);
  });
});

describe('what the other approvals on a record leave to one', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
  const request = (n: number, run: string, status = 'approved') => ({
    id: `r${n}`, object_name: 'crm_memo', record_id: 'm', root_run_id: run, flow_run_id: run, status, created_at: at(n), node_config_json: '{}',
  });
  /** `leftToOthers` over `stored`, as a store answers its reads; how many reads it made. */
  async function left(stored: any[], own: any) {
    const reads: any[] = [];
    const find = async (object: string, query: any) => {
      if (object !== 'sys_approval_request') return [];
      reads.push(query);
      const rows = stored.filter((r) => Object.entries(query.where).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`request double: combinator ${k} is not implemented`);
        return r[k] === v;
      }))
        .sort((a, b) => (a.created_at < b.created_at ? -1 : 1) * (query.orderBy[0].order === 'desc' ? -1 : 1));
      return rows.slice(0, query.limit).map((r) => ({ ...r }));
    };
    return { ...(await leftToOthers({ engine: { find }, systemContext: SYS } as any, own)), reads: reads.length };
  }

  it('counts only the approvals opened since its own first request, from one read', async () => {
    const own = [request(2, 'own'), request(4, 'own', 'pending')];
    expect(await left([request(1, 'older', 'pending'), ...own], own[1])).toMatchObject({ open: false, reads: 1 });
    expect(await left([request(3, 'newer', 'pending'), ...own], own[1])).toMatchObject({ open: true, reads: 1 });
  });

  it('asks for its first request by itself where the record has more requests than one read takes', async () => {
    const own = [request(2, 'own'), request(900, 'own', 'pending')];
    const many = Array.from({ length: 600 }, (_, i) => request(100 + i, `run${i}`));
    expect(await left([request(3, 'newer', 'pending'), ...own, ...many], own[1])).toMatchObject({ open: false, reads: 2 });
    expect(await left([request(800, 'newer', 'pending'), ...own, ...many], own[1])).toMatchObject({ open: true, reads: 2 });
  });
});
