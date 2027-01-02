// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * App automation does not write an approval request directly.
 *
 * A flow, a hook, an action body or a job that runs as the system could write
 * `sys_approval_request`: a new name in `pending_approvers` showed the request
 * to somebody whose decision was then refused, and `status: 'approved'` closed
 * a request whose flow kept waiting. Each such write is refused, and the
 * refusal names the `approval_reassign` step. The step, the decision door and
 * the engine's own clearing of a reference to a deleted record write as before.
 *
 * The real kernel, engine, automation service, approval nodes and hooks, over
 * driver-sql on better-sqlite3 `:memory:`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext, ObjectKernel } from '@objectstack/core';
import { bindHooksToEngine, ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { registerApprovalReassignNode } from './approval-reassign-node.js';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const REQUEST = 'sys_approval_request';
const SYS = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string, more: Record<string, unknown> = {}) => ({ userId, tenantId: ORG, positions: [], permissions: [], ...more }) as any;
const text = (name: string) => ({ name, type: 'text' as const });
const key = { ...text('id'), primaryKey: true };

const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id: key, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id: key, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id: key, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id: key, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;
const INVOICE = { name: 'crm_invoice', label: 'Invoice', fields: { name: text('name') } };
/** What the app's hooks are bound to: one as its caller runs, one declared to run as the system. */
const SIGNAL = { name: 'crm_signal', label: 'Signal', fields: { name: text('name') } };
const ALARM = { name: 'crm_alarm', label: 'Alarm', fields: { name: text('name') } };

const edge = (source: string, target: string, label?: string) =>
  ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
const flow = (name: string, nodes: unknown[], edges: unknown[], runAs?: 'system') => ({
  name, label: name, type: 'autolaunched', ...(runAs ? { runAs } : {}),
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges,
});
const FLOWS = [
  flow('approval', [
    { id: 'step', type: 'approval', label: 'Step', config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response' } },
  ], [edge('start', 'step'), edge('step', 'end', 'approve'), edge('step', 'end', 'reject')]),
  flow('writes_the_approver', [
    { id: 'write', type: 'update_record', label: 'Write', config: {
      objectName: REQUEST, filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { pending_approvers: 'ben' },
    } },
  ], [edge('start', 'write'), edge('write', 'end')], 'system'),
  flow('hands_over', [
    { id: 'hand_over', type: 'approval_reassign', label: 'Hand over', config: { to: 'ben', from: 'ann' } },
  ], [edge('start', 'hand_over'), edge('hand_over', 'end')], 'system'),
];

let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;
let onSignal: (ctx: any) => Promise<void> = async () => undefined;
let onAction: (ctx: any) => Promise<unknown> = async () => undefined;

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
  for (const def of [INVOICE, SIGNAL, ALARM, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann', 'ben', 'leaver']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }

  const logger: any = { debug() {}, info() {}, warn() {}, error() {} };
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  registerApprovalReassignNode(automation as any, svc);
  bindApprovalLockHook(ql as any, logger);
  bindHooksToEngine(ql, [
    { name: 'on_signal', object: 'crm_signal', events: ['afterInsert'], handler: async (ctx: any) => onSignal(ctx) },
    { name: 'on_alarm', object: 'crm_alarm', events: ['afterInsert'], runAs: 'system', handler: async (ctx: any) => onSignal(ctx) },
  ] as any, { packageId: 'com.example.invoices' });
  ql.registerAction('crm_signal', 'touch', async (ctx: any) => onAction(ctx));
  for (const f of FLOWS) automation.registerFlow(f.name, f as any);
}, 60_000);

afterAll(async () => { await kernel?.shutdown(); });

beforeEach(() => {
  onSignal = async () => undefined;
  onAction = async () => undefined;
});

const run = async (name: string, id: string, userId = 'owner') =>
  await automation.execute(name, { object: 'crm_invoice', record: { id, name: id }, userId } as any) as any;
const requestOn = async (id: string) => (await ql.find(REQUEST, { where: { record_id: id }, context: SYS }) as any[])[0];
/** A new invoice whose approval waits on `ann`. */
async function waiting(submitter = 'owner'): Promise<any> {
  const id = `invoice_${++records}`;
  await ql.insert('crm_invoice', { id, name: id, organization_id: ORG }, { context: SYS });
  await run('approval', id, submitter);
  const request = await requestOn(id);
  expect(request).toMatchObject({ status: 'pending', pending_approvers: 'ann' });
  return request;
}

/** What a write met: nothing, or the refusal. */
const met = async (write: Promise<unknown>): Promise<any> => {
  try { await write; return undefined; } catch (err) { return err; }
};
type Api = { object(name: string): any };
type Write = (api: Api) => Promise<unknown>;
const inHook = (object: string, context: unknown, api: (ctx: any) => Api) => async (write: Write) => {
  let refusal: any;
  onSignal = async (ctx) => { refusal = await met(write(api(ctx))); };
  await ql.insert(object, { name: 'go', organization_id: ORG }, { context } as any);
  return refusal;
};
/** The ways an app's code writes as the system. */
const FORMS: Record<string, (write: Write) => Promise<any>> = {
  'a hook that runs as the system': inHook('crm_alarm', as('owner'), (ctx) => ctx.api),
  'a hook set off by a system write': inHook('crm_signal', SYS, (ctx) => ctx.api),
  "a hook's own elevation": inHook('crm_signal', as('owner'), (ctx) => ctx.api.sudo()),
  'an action body': async (write) => {
    let refusal: any;
    onAction = async (ctx) => { refusal = await met(write(ctx.api)); };
    await ql.createContext(as('owner')).object('crm_signal').execute('touch', {});
    return refusal;
  },
  'a scheduled job': (write) => met(write(ql.createContext(appAuthoredSystemContext('job', { tenantId: ORG }) as any))),
};
const WRITES: Record<string, (api: Api, request: any) => Promise<unknown>> = {
  'the approvers': (api, { id }) => api.object(REQUEST).update({ id, pending_approvers: 'ben' }),
  'the status': (api, { id }) => api.object(REQUEST).update({ id, status: 'approved' }),
  'another field': (api, { id }) => api.object(REQUEST).update({ id, submitter_comment: 'changed' }),
  'the approvers, by a filter': (api, { record_id }) =>
    api.object(REQUEST).update({ pending_approvers: 'ben' }, { where: { record_id }, multi: true }),
  'the approvers, each its own, in one call': (api, { id }) =>
    api.object(REQUEST).updateEach([{ where: { id }, data: { pending_approvers: 'ben' } }]),
};
const decideAs = (id: string, actorId: string) =>
  svc.decide(id, { decision: 'approve', actorId } as any, as(actorId));

describe('app automation that runs as the system writes an approval request', () => {
  describe.each(Object.entries(FORMS))('%s', (_form, from) => {
    it.each(Object.entries(WRITES))('is refused %s', async (_what, write) => {
      const before = await waiting();
      const refusal = await from((api) => write(api, before));

      expect(refusal).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, statusCode: 403 });
      expect(refusal.message).toContain("'approval_reassign'");
      expect(await requestOn(before.record_id)).toEqual(before);
      // The request can still be decided, by the person it waits on.
      await decideAs(before.id, 'ann');
      expect((await requestOn(before.record_id)).status).toBe('approved');
    });
  });

  it('is refused from an update step of a flow, which fails with the step to use', async () => {
    const before = await waiting();
    const answer = await automation.execute('writes_the_approver', { object: REQUEST, record: before, userId: 'owner' } as any) as any;

    expect(answer.success).toBe(false);
    expect(String(answer.error)).toContain("'approval_reassign'");
    expect(await requestOn(before.record_id)).toEqual(before);
  });

  it("says to the person who set it off, in their language, what to do instead", async () => {
    const { id } = await waiting();
    const write: Write = (api) => api.object(REQUEST).update({ id, pending_approvers: 'ben' });
    const inLocale = (locale?: string) =>
      inHook('crm_alarm', as('owner', locale ? { locale } : {}), (ctx) => ctx.api)(write);

    const english = (await inLocale()).userMessage as string;
    expect(english).toContain('reassign');
    expect(english).not.toMatch(/sys_|approval_reassign/);
    expect((await inLocale('zh-CN')).userMessage).toContain('转签');
  });
});

describe('what still writes an approval request', () => {
  it('the `approval_reassign` step of a flow that runs as the system: the new approver decides', async () => {
    const { id, record_id } = await waiting();
    expect((await run('hands_over', record_id)).success).toBe(true);
    expect(await requestOn(record_id)).toMatchObject({ status: 'pending', pending_approvers: 'ben' });
    await decideAs(id, 'ben');
    expect((await requestOn(record_id)).status).toBe('approved');
  });

  it("the platform's own system write", async () => {
    const { id, record_id } = await waiting();
    await ql.update(REQUEST, { id, submitter_comment: 'by the platform' }, { context: SYS });
    expect((await requestOn(record_id)).submitter_comment).toBe('by the platform');
  });

  it("the engine, which clears the submitter when an app's job deletes that user", async () => {
    const { record_id } = await waiting('leaver');
    expect((await requestOn(record_id)).submitter_id).toBe('leaver');
    const job = ql.createContext(appAuthoredSystemContext('job', { tenantId: ORG }) as any);
    await job.object('sys_user').delete({ where: { id: 'leaver' } });
    expect((await requestOn(record_id)).submitter_id ?? null).toBeNull();
  });
});
