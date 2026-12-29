// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46908] The platform's own hooks on every object say `settledRollUps`: one run
// on the last total does what a run for each line does. This file holds each of
// them to it, on a booted kernel where all of them are bound: the `updated_by`
// stamp, the identity guard, file references, the audit writer, both approval
// locks and the search companion.
//
// One order has a Chinese name (so a companion), a file, and an approval. An app's
// hook sets its three lines to 0 in a loop, twice: once as is, where the order is
// updated once, and once with a hook on the order that does nothing, where it is
// updated for each line as before. Everything the platform's hooks leave behind is
// compared.
//
// Env toggle, so this file stays in the `isolated` vitest project.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field, RAW_FILE_VALUES_CONTEXT_KEY } from '@objectstack/spec/data';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { PinyinSearchPlugin } from '@objectstack/plugin-pinyin-search';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { StorageServicePlugin } from '@objectstack/service-storage';

const SYS = { isSystem: true } as const;
const APPROVER = 'hlplat-approver@verify.test';
const sharingModel = 'public_read_write' as const;
const order = (name: string, line: string, more = {}) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel, nameField: 'name',
  closedStates: { approval_status: ['approved', 'rejected'] },
  fields: {
    name: Field.text({ label: 'Name', required: true, searchable: true }),
    paper: Field.file({ label: 'Paper' }),
    approval_status: Field.select({ label: 'Approval', defaultValue: 'draft', options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })) }),
    total: Field.summary({ label: 'Total', summaryOperations: { object: line, field: 'amount', function: 'sum' } }),
    ...more,
  },
} as never);
const line = (name: string, of: string) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel,
  fields: { parent: Field.lookup(of, { label: 'Parent' }), amount: Field.number({ label: 'Amount' }) },
});

/** Runs between the approver's decision and the outcome on the order. */
let meanwhile: () => Promise<void> = async () => undefined;

const app = defineStack({
  manifest: { id: 'com.dogfood.hlplat', namespace: 'hlplat', version: '0.0.0', type: 'app', name: 'Hook loop, platform hooks' },
  objects: [
    order('hlplat_order', 'hlplat_line'), line('hlplat_line', 'hlplat_order'),
    order('hlplat_whole', 'hlplat_piece', { due: Field.number({ label: 'Due', expression: { dialect: 'cel', source: 'double(round(record.total * 2.0))' } }) }), line('hlplat_piece', 'hlplat_whole'),
    ObjectSchema.create({ name: 'hlplat_doc', label: 'Doc', pluralLabel: 'Docs', sharingModel, fields: { target: Field.text({ label: 'Lines of' }), parent_id: Field.text({ label: 'Parent' }) } }),
    ObjectSchema.create({ name: 'hlplat_log', label: 'Log', pluralLabel: 'Logs', sharingModel, fields: { note: Field.text({ label: 'Note' }) } }),
  ],
  hooks: [{
    name: 'hlplat_cancel', label: 'Cancel', object: 'hlplat_doc', events: ['afterInsert'], runAs: 'system',
    body: {
      language: 'js', capabilities: ['api.read', 'api.write'],
      // Keeps which lines were refused, each caught where it was written.
      source: `const lines = ctx.api.object(ctx.result.target); const refused = [];
        for (const line of await lines.find({ where: { parent: ctx.result.parent_id }, orderBy: [{ field: 'amount', order: 'asc' }] })) {
          try { await lines.update({ id: line.id, amount: 0 }); } catch (error) { refused.push(line.amount); }
        }
        await ctx.api.object('hlplat_log').insert({ note: 'refused ' + refused.join(' ') });`,
    },
  }],
  functions: { hlplat_wait: async () => { await meanwhile(); return true; } },
  flows: [{
    name: 'hlplat_approval', label: 'Approval', type: 'autolaunched', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'gate', type: 'approval', label: 'Gate', config: { approvers: [{ type: 'user', value: APPROVER }], approvalStatusField: 'approval_status' } },
      { id: 'wait', type: 'script', label: 'Wait', config: { function: 'hlplat_wait' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'gate' }, { id: 'e2', source: 'gate', target: 'wait', label: 'approve' }, { id: 'e3', source: 'gate', target: 'end', label: 'reject' }, { id: 'e4', source: 'wait', target: 'end' }],
  }],
} as never, { strict: false });

const events: any[] = [];
const bus = { name: 'dogfood.kept-events', version: '0.0.0', init: async (ctx: any) => { ctx.registerService('realtime', { publish: async (event: any) => { events.push(event); }, subscribe: async () => 's', unsubscribe: async () => {} }); } };
const PINYIN_ENV = process.env.OS_SEARCH_PINYIN_ENABLED;

describe("[#46908] what the platform's hooks leave on an order whose lines a hook changes in a loop", () => {
  let stack: VerifyStack;
  let ql: any;
  let admin = '';
  let approver = '';

  beforeAll(async () => {
    // Read when the registry is constructed, so set before the boot.
    process.env.OS_SEARCH_PINYIN_ENABLED = '1';
    stack = await bootStack(app, {
      automation: true,
      extraPlugins: [
        bus, new PlatformObjectsPlugin(), new AuditPlugin(), new ApprovalsServicePlugin(), new PinyinSearchPlugin({ enabled: true, backfill: false }),
        new StorageServicePlugin({ adapter: 'local', local: { rootDir: mkdtempSync(join(tmpdir(), 'hlplat-')) }, bindToSettings: false }),
      ],
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    admin = await stack.signIn();
    approver = await stack.signUp(APPROVER);
  }, 240_000);
  afterAll(async () => {
    await stack?.stop();
    if (PINYIN_ENV === undefined) delete process.env.OS_SEARCH_PINYIN_ENABLED; else process.env.OS_SEARCH_PINYIN_ENABLED = PINYIN_ENV;
  });

  async function answered(sent: Promise<Response>): Promise<any> {
    const res = await sent;
    const text = await res.text();
    expect(res.status, text).toBeLessThan(300);
    return text ? JSON.parse(text) : undefined;
  }
  const json = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, body: JSON.stringify(body) });

  async function upload(): Promise<string> {
    const { data } = await answered(stack.api('/storage/upload/presigned', json({ filename: 'a.txt', mimeType: 'text/plain', size: 5, scope: 'user' })));
    await answered(stack.raw(String(data.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), { method: 'PUT', headers: data.headers ?? { 'content-type': 'text/plain' }, body: 'paper' }));
    await answered(stack.api('/storage/upload/complete', json({ fileId: data.fileId })));
    return String(data.fileId);
  }

  /** One order with three lines and an approval, whose lines the hook of one save sets to 0 while the approval is `at`. */
  async function cancelAll(object: string, lines: string, at: 'pending' | 'decided') {
    const paper = await upload();
    const made = await answered(stack.apiAs(admin, 'POST', `/data/${object}`, { name: '翟璐', paper }));
    const id = String(made.id ?? made.record?.id ?? made.data?.id);
    for (const amount of [10, 20, 30]) await ql.insert(lines, { parent: id, amount }, { context: SYS });
    const [owner] = await ql.find('sys_user', { where: { email: APPROVER }, context: SYS });
    // Last written by someone else than the one whose save runs the loop.
    await ql.update(object, { id, name: '翟璐' }, { context: { ...SYS, userId: owner.id } });
    await (stack.kernel.getService('automation') as IAutomationService).execute('hlplat_approval', { object, record: await ql.findOne(object, { where: { id }, context: SYS }), userId: owner.id } as never);
    const [request] = await ql.find('sys_approval_request', { where: { record_id: id, status: 'pending' }, context: SYS });
    expect(request, 'the approval is open').toBeTruthy();

    let left: any;
    const loop = async () => {
      const known = new Set((await stack.rows('sys_audit_log', { object_name: object, record_id: id })).map((row: any) => row.id));
      await ql.delete('hlplat_log', { where: {}, multi: true, context: SYS });
      events.length = 0;
      await answered(stack.apiAs(admin, 'POST', '/data/hlplat_doc', { target: lines, parent_id: id }));
      const { id: _id, created_at: _c, updated_at: _u, paper: kept, ...row } = await ql.findOne(object, { where: { id }, context: { ...SYS, [RAW_FILE_VALUES_CONTEXT_KEY]: true } });
      const file = await ql.findOne('sys_file', { where: { id: paper }, context: SYS });
      left = {
        // Not served by a read, so taken from the table.
        row, companion: await ql.execute(`select __search from ${object} where id = '${id}'`),
        updates: events.filter((event) => event.type === 'data.record.updated' && event.object === object).length,
        file: [kept === paper, file.ref_object, String(file.ref_id) === id, file.ref_field, file.status],
        files: (await ql.find('sys_file', { where: { ref_object: object, ref_id: id }, context: SYS })).length,
        amounts: (await ql.find(lines, { where: { parent: id }, context: SYS })).map((l: any) => Number(l.amount)).sort((a: number, b: number) => a - b),
        history: (await stack.rows('sys_audit_log', { object_name: object, record_id: id })).filter((entry: any) => !known.has(entry.id)).length,
        refused: (await ql.find('hlplat_log', { context: SYS })).map((l: any) => l.note),
      };
    };
    if (at === 'pending') await loop();
    else {
      meanwhile = loop;
      try { await answered(stack.apiAs(approver, 'POST', `/approvals/requests/${request.id}/approve`, {})); } finally { meanwhile = async () => undefined; }
    }
    expect(left, 'the loop ran').toBeTruthy();
    return left;
  }

  async function both(object: string, lines: string, at: 'pending' | 'decided') {
    const once = await cancelAll(object, lines, at);
    ql.registerHook('afterUpdate', () => {}, { object, packageId: 'each-line' });
    try { return [once, await cancelAll(object, lines, at)]; } finally { ql.unregisterHooksByPackage('each-line'); }
  }

  it('binds every one of those hooks, and each says that it needs no run for each recompute', () => {
    const wide = ['beforeUpdate', 'afterUpdate'].flatMap((event) => (ql.hooks.get(event) as any[])
      .filter((entry) => entry.object === undefined || entry.object === '*').map((entry) => ({ of: `${event} of ${entry.packageId}`, says: entry.settledRollUps })));
    expect(wide.filter((entry) => entry.says !== true)).toEqual([]);
    expect(wide.map((entry) => entry.of).sort()).toMatchInlineSnapshot(`
      [
        "afterUpdate of com.objectstack.audit",
        "afterUpdate of com.objectstack.service.storage",
        "afterUpdate of plugin-sharing:rules-other-objects",
        "beforeUpdate of com.objectstack.plugin-auth.identity-write-guard",
        "beforeUpdate of com.objectstack.service.storage",
        "beforeUpdate of plugin-approvals:lock",
        "beforeUpdate of plugin-approvals:lock",
        "beforeUpdate of plugin-pinyin-search:companion",
        "beforeUpdate of plugin-sharing:rules-other-objects",
        "beforeUpdate of sys:audit",
      ]
    `);
  });

  it.each(['pending', 'decided'] as const)('leaves the same on an order whose approval is %s, updated once or for each line', async (at) => {
    const [once, each] = await both('hlplat_order', 'hlplat_line', at);
    expect([once.updates, each.updates]).toEqual([1, 3]);
    expect({ ...once, updates: 0 }).toEqual({ ...each, updates: 0 });
    // Not the same because nothing is there.
    expect(once).toMatchObject({ amounts: [0, 0, 0], history: 0, refused: ['refused '], files: 1, file: [true, 'hlplat_order', true, 'paper', 'committed'] });
    expect(JSON.stringify(once.companion)).toContain('zhailu');
    // A hook that runs as the system writes for nobody, so the approver's stamp is gone.
    expect(once.row).toMatchObject({ total: 0, updated_by: null });
  });

  it.each(['pending', 'decided'] as const)('an order that stores a rounded value from its total, whose approval is %s: updated for each line', async (at) => {
    const [as, each] = await both('hlplat_whole', 'hlplat_piece', at);
    expect(as).toEqual(each);
    // While the outcome is due the lock refuses a recompute that stores more than
    // totals. The hook is not told, its save succeeds, and the total stays.
    expect(as).toMatchObject(at === 'pending'
      ? { row: { total: 0, due: 0 }, updates: 3, history: 3, refused: ['refused '] }
      : { row: { total: 60, due: 120 }, updates: 0, history: 0, refused: ['refused '] });
  });
});
