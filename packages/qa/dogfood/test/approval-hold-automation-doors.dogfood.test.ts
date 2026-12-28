// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// While the outcome of an approval is due on an object that declares
// `closedStates`, app automation outside that approval does not change the
// document, through one real door of each kind on a booted stack: a flow, a
// hook, a button's action, a job's body, a job's handler and a job's connector
// pull. The approval's own flow writes it, and the document closes on what was
// approved.
//
// The same stack shows what a person meets: the button's refusal says to try
// again once the approval's outcome has taken effect, a scheduled flow that
// keeps being refused reaches the administrators, and a refused row that an
// incremental pull's read position has passed is on the run's list.
//
// The approval's flow calls a function of the app between the decision and its
// end; the cases run in that function, so the outcome is still to land.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { defineStack } from '@objectstack/spec';
import type { IAutomationService, IJobService } from '@objectstack/spec/contracts';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const APP = 'com.dogfood.docdoors';
const SYS = { isSystem: true } as const;
const cel = (source: string) => ({ dialect: 'cel', source });
const never = { type: 'cron', expression: '0 0 29 2 *' };

/** The invoice each door writes a line of. */
const target = { id: '' };
/** What the source of the incremental pull holds. */
let changes: Array<{ id: string; invoice: string; seq: number }> = [];
/** Runs between the decision and the outcome. */
let meanwhile: () => Promise<void> = async () => undefined;

const addLine = (by: string) => ({
  id: 'write', type: 'create_record', label: 'Write',
  config: { objectName: 'docdoors_line', fields: { invoice: cel('invoice.id'), name: by, price: 999 } },
});
const invoiceToWrite = {
  id: 'read', type: 'get_record', label: 'Read',
  config: { objectName: 'docdoors_invoice', filter: { is_target: true }, outputVariable: 'invoice' },
};
const path = (...ids: string[]) => ids.slice(1).map((target, i) => ({ id: `e${i}`, source: ids[i], target }));
const lineBody = (by: string) => `
  const [invoice] = await ctx.api.object('docdoors_invoice').find({ where: { is_target: true } });
  await ctx.api.object('docdoors_line').insert({ name: '${by}', price: 999, invoice: invoice.id });`;

let source: Server;
let stack: VerifyStack;
let ql: any;
let jobs: IJobService;
let admin = '';
let approver = '';
const priorSwitch = process.env[SCHEDULED_WORK_ENV];

const appOf = (baseUrl: string) => defineStack({
  manifest: { id: APP, namespace: 'docdoors', version: '0.0.0', type: 'app', name: 'Document doors fixture' },
  requires: ['automation', 'triggers', 'job'],
  objects: [
    {
      name: 'docdoors_invoice', label: 'Invoice', sharingModel: 'public_read_write',
      closedStates: { approval_status: ['approved', 'rejected'] },
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        is_target: { type: 'boolean', label: 'Target' },
        approval_status: {
          type: 'select', label: 'Approval', defaultValue: 'draft',
          options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
        },
        total: { type: 'summary', label: 'Total', summaryOperations: { object: 'docdoors_line', field: 'price', function: 'sum' } },
      },
    },
    {
      name: 'docdoors_line', label: 'Line', sharingModel: 'controlled_by_parent',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        price: { type: 'number', label: 'Price' },
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'docdoors_invoice', required: true },
      },
    },
    {
      name: 'docdoors_pulled_line', label: 'Pulled line', managedBy: 'synced', sharingModel: 'controlled_by_parent',
      fields: {
        external_id: { type: 'text', label: 'External id' },
        seq: { type: 'number', label: 'Sequence', precision: 12, scale: 0 },
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'docdoors_invoice', required: true },
      },
    },
    { name: 'docdoors_signal', label: 'Signal', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name', required: true } } },
  ],
  hooks: [{
    name: 'docdoors_signal_adds_line', object: 'docdoors_signal', events: ['afterInsert'], runAs: 'system',
    body: { language: 'js', capabilities: ['api.read', 'api.write'], source: lineBody('hook') },
  }],
  actions: [{
    name: 'docdoors_add_line', label: 'Add a line', objectName: 'docdoors_invoice', type: 'script',
    body: { language: 'js', capabilities: ['api.read', 'api.write'], source: `${lineBody('button')} return { ok: true };` },
  }],
  functions: {
    docdoors_wait: async () => { await meanwhile(); return true; },
    docdoors_handler: async ({ ql: engine, executionContext }: any) => {
      await engine.insert('docdoors_line', { name: 'handler', price: 999, invoice: target.id }, { context: executionContext });
    },
  },
  connectors: [{ name: 'docdoors_api', label: 'Lines API', type: 'api', provider: 'rest', providerConfig: { baseUrl } }],
  mappings: [{
    name: 'docdoors_changes', label: 'Changes', targetObject: 'docdoors_pulled_line',
    fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'invoice', target: 'invoice' }, { source: 'seq', target: 'seq' }],
    mode: 'upsert', upsertKey: ['external_id'],
    connectorSource: {
      connector: 'docdoors_api', action: 'request', input: { method: 'GET', path: '/changes' }, deletePolicy: 'ignore',
      watermark: { field: 'seq', param: 'since' }, paging: { style: 'none' },
    },
  }, {
    name: 'docdoors_lines', label: 'Lines', targetObject: 'docdoors_pulled_line',
    fieldMapping: [{ source: 'id', target: 'external_id' }, { source: 'invoice', target: 'invoice' }],
    mode: 'upsert', upsertKey: ['external_id'],
    connectorSource: { connector: 'docdoors_api', action: 'request', input: { method: 'GET', path: '/lines' }, deletePolicy: 'ignore' },
  }],
  jobs: [
    { name: 'docdoors_body', label: 'Body', schedule: never, body: { language: 'js', capabilities: ['api.read', 'api.write'], source: lineBody('job') } },
    { name: 'docdoors_handled', label: 'Handler', schedule: never, handler: 'docdoors_handler' },
    { name: 'docdoors_pull', label: 'Pull', schedule: never, pull: { mapping: 'docdoors_lines' } },
    { name: 'docdoors_changes_pull', label: 'Changes', schedule: never, pull: { mapping: 'docdoors_changes' } },
  ],
  flows: [
    {
      name: 'docdoors_approval', label: 'Approval', type: 'autolaunched', status: 'active', runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        {
          id: 'gate', type: 'approval', label: 'Gate',
          config: { approvers: [{ type: 'user', value: 'docdoors-approver@verify.test' }], approvalStatusField: 'approval_status' },
        },
        { id: 'wait', type: 'script', label: 'Wait', config: { function: 'docdoors_wait' } },
        { id: 'own', type: 'create_record', label: 'Own', config: { objectName: 'docdoors_line', fields: { invoice: cel('record.id'), name: 'own', price: 5 } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'wait', label: 'approve' },
        { id: 'e3', source: 'gate', target: 'end', label: 'reject' }, { id: 'e4', source: 'wait', target: 'own' }, { id: 'e5', source: 'own', target: 'end' },
      ],
    },
    {
      name: 'docdoors_nightly', label: 'Nightly', type: 'schedule', status: 'active', runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { schedule: never } },
        invoiceToWrite, addLine('flow'), { id: 'end', type: 'end', label: 'End' },
      ],
      edges: path('start', 'read', 'write', 'end'),
    },
  ],
} as never);

/** Each kind of door, and what its caller is told. */
const DOORS: Record<string, () => Promise<unknown>> = {
  flow: () => jobs.trigger('flow-schedule:docdoors_nightly'),
  hook: () => answered(stack.apiAs(admin, 'POST', '/data/docdoors_signal', { name: 'go' })),
  button: () => answered(stack.apiAs(admin, 'POST', '/actions/docdoors_invoice/docdoors_add_line', {})),
  job: () => jobs.trigger('docdoors_body'),
  handler: () => jobs.trigger('docdoors_handled'),
  pull: () => jobs.trigger('docdoors_pull'),
};
async function answered(sent: Promise<Response>): Promise<unknown> {
  const res = await sent;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(JSON.stringify(body)), { status: res.status, body });
  return body;
}
const linesOf = async (id: string) => [
  ...(await ql.find('docdoors_line', { where: { invoice: id }, context: SYS })).map((l: any) => l.name),
  ...(await ql.find('docdoors_pulled_line', { where: { invoice: id }, context: SYS })).map(() => 'pull'),
].sort();

/** Approve a new invoice with one line of 10, and run `during` before its outcome lands. */
async function approveWhile(during: (id: string) => Promise<void>): Promise<string> {
  await ql.update('docdoors_invoice', { is_target: false }, { where: { is_target: true }, multi: true, context: SYS });
  const created: any = await ql.insert('docdoors_invoice', { name: 'Invoice', is_target: true }, { context: SYS });
  target.id = String(created.id);
  await ql.insert('docdoors_line', { name: 'one', price: 10, invoice: target.id }, { context: SYS });
  const automation = stack.kernel.getService('automation') as IAutomationService;
  const [owner] = await ql.find('sys_user', { where: { email: 'docdoors-approver@verify.test' }, context: SYS });
  await automation.execute('docdoors_approval', { object: 'docdoors_invoice', record: await ql.findOne('docdoors_invoice', { where: { id: target.id }, context: SYS }), userId: owner.id });
  const [request] = await ql.find('sys_approval_request', { where: { record_id: target.id, status: 'pending' }, context: SYS });
  let ran = false;
  meanwhile = async () => { ran = true; await during(target.id); };
  try {
    await answered(stack.apiAs(approver, 'POST', `/approvals/requests/${request.id}/approve`, {}));
  } finally { meanwhile = async () => undefined; }
  expect(ran, 'the case ran before the outcome').toBe(true);
  return target.id;
}

beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  source = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://source');
    const since = Number(url.searchParams.get('since') ?? 0);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(url.pathname === '/changes' ? changes.filter((c) => c.seq >= since) : [{ id: `l_${target.id}`, invoice: target.id }]));
  });
  await new Promise<void>((done) => source.listen(0, '127.0.0.1', done));
  stack = await bootStack(appOf(`http://127.0.0.1:${(source.address() as AddressInfo).port}`) as never, {
    automation: true, extraPlugins: [new ApprovalsServicePlugin(), new ConnectorRestPlugin()],
  } as never);
  ql = await stack.kernel.getServiceAsync('objectql');
  jobs = stack.kernel.getService('job') as IJobService;
  admin = await stack.signIn();
  approver = await stack.signUp('docdoors-approver@verify.test');
}, 240_000);

afterAll(async () => {
  await stack?.stop();
  source?.close();
  if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV]; else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
});

describe('a document whose outcome is due', () => {
  it.each(Object.keys(DOORS))('gets no line from the %s, and gets it once the outcome is on it', async (door) => {
    let during: string[] = [];
    const id = await approveWhile(async (invoice) => {
      // A job's trigger answers for the run it started, a request door refuses.
      await DOORS[door]!().catch(() => undefined);
      during = await linesOf(invoice);
    });
    expect(during, 'no line while the outcome was due').toEqual(['one']);
    expect(await linesOf(id), 'the line of the approval\'s own flow').toEqual(['one', 'own']);
    expect(await ql.findOne('docdoors_invoice', { where: { id }, context: SYS })).toMatchObject({ approval_status: 'approved', total: 15 });

    await DOORS[door]!();
    expect(await linesOf(id)).toEqual(['one', 'own', door].sort());
  });

  it('tells the person who pressed the button to try again once the outcome has taken effect', async () => {
    let refusal: any;
    await approveWhile(async () => { refusal = await DOORS.button!().catch((err) => err); });
    expect(refusal.body).toMatchObject({
      error: {
        code: 'RECORD_LOCKED',
        userMessage: "The outcome of the approval of this Invoice has not taken effect yet, so it cannot be changed now. Try again after the approval's outcome has taken effect.",
      },
    });
  });

  it('is named to the administrators where a scheduled flow keeps being refused', async () => {
    await approveWhile(async () => {
      // Three failed runs in a row is the default a job is named after.
      for (let run = 0; run < 3; run++) await DOORS.flow!();
      expect((await jobs.getExecutions!('flow-schedule:docdoors_nightly', 3)).map((run) => [run.status, /has not taken effect yet/.test(String(run.error))]))
        .toEqual([['failed', true], ['failed', true], ['failed', true]]);
    });
    const { data } = await answered(stack.apiAs(admin, 'GET', '/notifications')) as any;
    expect(data.notifications.map((n: any) => n.title)).toContain('The job flow-schedule:docdoors_nightly keeps failing');
  });

  it('keeps a refused row on the list of an incremental pull that has read past it, until the source sends it again', async () => {
    const pull = async () => {
      await jobs.trigger('docdoors_changes_pull');
      const runs = await ql.find('sys_sync_run', { where: { mapping: 'docdoors_changes' }, orderBy: [{ field: 'started_at', order: 'desc' }], context: SYS });
      return [runs[0].status, Number(runs[0].open_refused_count ?? 0)];
    };
    const other: any = await ql.insert('docdoors_invoice', { name: 'Other' }, { context: SYS });
    changes = [{ id: 'moves', invoice: other.id, seq: 1 }];
    expect([await pull(), await linesOf(other.id)]).toEqual([['completed', 0], ['pull']]);

    // The upsert would update the stored row, and move it into the held invoice.
    let during: unknown;
    const id = await approveWhile(async (invoice) => {
      changes = [{ id: 'moves', invoice, seq: 2 }, { id: 'new', invoice: other.id, seq: 3 }];
      during = [await pull(), await linesOf(invoice), await linesOf(other.id)];
    });
    expect(during).toEqual([['degraded', 1], ['one'], ['pull', 'pull']]);

    // The outcome landed. The next run asks from 3 on, so the row is not read again.
    expect([await pull(), await linesOf(id)]).toEqual([['degraded', 1], ['one', 'own']]);
    changes[0]!.seq = 4;
    expect([await pull(), await linesOf(id)]).toEqual([['completed', 0], ['one', 'own', 'pull']]);
  });
});
