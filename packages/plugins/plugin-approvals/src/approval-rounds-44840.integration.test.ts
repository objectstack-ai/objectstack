// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44840] What submitting and recalling an approval no longer ask of the
 * store, and what stays as it was: the rows of an opening are written one after
 * the other, so that an app's hook finds the ones before its own; a notice reads
 * the record's title when it is sent; the deleted-record hook leaves the flow
 * runs' own rows out and no other. How many statements each action sends is
 * pinned in `approval-store-statements.dogfood.test.ts`.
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

const hook = (event: string, object: string, run: (ctx: any) => unknown) =>
  ql.registerHook(event, async (ctx: any) => { await run(ctx); }, { object, packageId: 'an-app' } as any);

describe('the rows an opening writes', () => {
  it('are each found by an app\'s hook on the next one', async () => {
    const seen: unknown[] = [];
    for (const [object, what] of [['sys_approval_approver', 'approver'], ['sys_approval_action', 'action']] as const) {
      hook('beforeInsert', object, async (ctx) => {
        seen.push([ctx.input.data[what], (await rowsOf(object, { request_id: ctx.input.data.request_id })).length]);
      });
    }

    await open();

    expect(seen).toEqual([['ann', 0], ['bob', 1], ['submit', 0], ['comment', 1]]);
  });

  it('are refused by an app that allows a request one approver', async () => {
    hook('beforeInsert', 'sys_approval_approver', async (ctx) => {
      if ((await rowsOf('sys_approval_approver', { request_id: ctx.input.data.request_id })).length > 0) throw new Error('at most one approver');
    });

    const { result } = await open();

    expect(result.success).toBe(false);
    expect(result.error).toContain('at most one approver');
  });

  it('leave out of the approver index whom an app\'s hook added beside the slate', async () => {
    hook('afterInsert', 'sys_approval_request', (ctx) => ql.insert('sys_approval_approver', {
      id: `extra_${ctx.result.id}`, request_id: ctx.result.id, approver: 'eve', organization_id: ORG, created_at: ctx.result.created_at,
    }, { context: SYS }));

    const { request } = await open();

    expect((await rowsOf('sys_approval_approver', { request_id: request.id })).map((r) => r.approver).sort()).toEqual(['ann', 'bob']);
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

  it.each(['sys_approval_request', 'sys_approval_approver', 'sys_approval_action'])('carries the name an app gave it as a row of %s was written', async (object) => {
    hook('afterInsert', object, () => ql.update('crm_memo', { id: `memo_${records}`, name: 'Renamed' }, { context: SYS }));

    await open();

    expect(sent.map((event) => JSON.stringify(event.payload).includes('Renamed'))).toEqual([true, true]);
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
