// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46908] An app's hook that cancels the lines of an order in a loop, on a booted
// kernel with the audit, approvals and search plugins on:
//
// - the platform's own hooks are on every object and do not count, so the order is
//   updated once, and one event tells of it;
// - the history leaves a roll-up out, so it holds nothing of such an update, as
//   before. An order that stores a value computed from its total is updated for
//   each line, and its history has an entry for each, as before;
// - a flow that starts on the order's update counts as a hook of the order: it
//   starts for each line, with the totals between them.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { PinyinSearchPlugin } from '@objectstack/plugin-pinyin-search';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';

const SYS = { isSystem: true } as const;
const sharingModel = 'public_read_write' as const;
const parent = (name: string, line: string, more = {}) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel, nameField: 'name',
  fields: { name: Field.text({ label: 'Name' }), total: Field.summary({ label: 'Total', summaryOperations: { object: line, field: 'amount', function: 'sum' } }), ...more },
});
const child = (name: string, of: string) => ObjectSchema.create({
  name, label: name, pluralLabel: name, sharingModel,
  fields: { parent: Field.lookup(of, { label: 'Parent' }), amount: Field.number({ label: 'Amount' }) },
});
const app = defineStack({
  manifest: { id: 'com.example.hloop', namespace: 'hloop', version: '0.0.1', type: 'app', name: 'Hook loop', engines: { protocol: '^19' } },
  objects: [
    parent('hloop_order', 'hloop_line'), child('hloop_line', 'hloop_order'),
    parent('hloop_watched', 'hloop_part'), child('hloop_part', 'hloop_watched'),
    parent('hloop_bill', 'hloop_item', { due: Field.number({ label: 'Due', expression: { dialect: 'cel', source: 'record.total * 2' } }) }), child('hloop_item', 'hloop_bill'),
    ObjectSchema.create({ name: 'hloop_doc', label: 'Doc', pluralLabel: 'Docs', sharingModel, fields: { target: Field.text({ label: 'Lines of' }), parent_id: Field.text({ label: 'Parent' }) } }),
    ObjectSchema.create({ name: 'hloop_log', label: 'Log', pluralLabel: 'Logs', sharingModel, fields: { total: Field.number({ label: 'Total' }) } }),
  ],
  flows: [{
    name: 'hloop_on_watched', label: 'On watched', type: 'record_change', status: 'active', runAs: 'system',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'hloop_watched', triggerType: 'record-after-update' } },
      { id: 'write', type: 'create_record', label: 'Write', config: { objectName: 'hloop_log', fields: { total: { dialect: 'cel', source: 'record.total' } } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
  }],
  hooks: [{
    name: 'hloop_cancel', label: 'Cancel', object: 'hloop_doc', events: ['afterInsert'], runAs: 'system',
    body: {
      language: 'js', capabilities: ['api.read', 'api.write'],
      source: "const lines = ctx.api.object(ctx.result.target); for (const line of await lines.find({ where: { parent: ctx.result.parent_id }, orderBy: [{ field: 'amount', order: 'asc' }] })) await lines.update({ id: line.id, amount: 0 });",
    },
  }],
} as never, { strict: false });

/** Keeps what the engine publishes, which is what a webhook is sent from. */
const events: any[] = [];
const bus = { name: 'dogfood.kept-events', version: '0.0.0', init: async (ctx: any) => { ctx.registerService('realtime', { publish: async (event: any) => { events.push(event); }, subscribe: async () => 's', unsubscribe: async () => {} }); } };

describe("[#46908] a hook's loop over the lines of an order, on a booted kernel", () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';

  beforeAll(async () => {
    stack = await bootStack(app, {
      automation: true,
      extraPlugins: [bus, new AuditPlugin(), new ApprovalsServicePlugin(), new PinyinSearchPlugin(), new RecordChangeTriggerPlugin()],
    });
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  /** Three lines of 10, 20 and 30, set to 0 by the hook of one save. Answers the stored total, how many events tell of an update of the order, and its new history entries. */
  async function cancelAll(order: string, line: string) {
    const { id } = await ql.insert(order, { name: 'o' }, { context: SYS });
    for (const amount of [10, 20, 30]) await ql.insert(line, { parent: id, amount }, { context: SYS });
    await ql.delete('hloop_log', { where: {}, multi: true, context: SYS });
    const known = new Set((await stack.rows('sys_audit_log', { object_name: order, record_id: id })).map((row: any) => row.id));
    events.length = 0;
    const res = await stack.apiAs(token, 'POST', '/data/hloop_doc', { target: line, parent_id: id });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const parsed = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : value) as any;
    const history = (await stack.rows('sys_audit_log', { object_name: order, record_id: id })).filter((row: any) => !known.has(row.id))
      .map((row: any) => [Number(parsed(row.old_value)?.due), Number(parsed(row.new_value)?.due)]);
    const [stored] = await stack.rows(order, { id });
    const told = events.filter((event) => event.type === 'data.record.updated' && event.object === order).length;
    return { total: Number(stored.total), told, history: history.sort((a, b) => b[0] - a[0]) };
  }

  it('an order without a hook of its own: one update and one event, and nothing in its history', async () => {
    expect(await cancelAll('hloop_order', 'hloop_line')).toEqual({ total: 0, told: 1, history: [] });
  });

  it('the same order with a hook in code: one update for each line, and nothing in its history either', async () => {
    ql.registerHook('afterUpdate', () => {}, { object: 'hloop_order', packageId: 'each-line' });
    try {
      expect(await cancelAll('hloop_order', 'hloop_line')).toEqual({ total: 0, told: 3, history: [] });
    } finally { ql.unregisterHooksByPackage('each-line'); }
  });

  it('an order that stores a value computed from its total: one update and one entry for each line', async () => {
    expect(await cancelAll('hloop_bill', 'hloop_item')).toEqual({ total: 0, told: 3, history: [[120, 100], [100, 60], [60, 0]] });
  });

  it('an order a flow starts on: one run for each line, with the totals between them', async () => {
    expect(await cancelAll('hloop_watched', 'hloop_part')).toEqual({ total: 0, told: 3, history: [] });
    const runs = (await stack.rows('hloop_log', {})).map((row: any) => Number(row.total));
    expect(runs.sort((a, b) => b - a)).toEqual([50, 30, 0]);
  });

  it("the platform's hooks on every object all say that they need no run for each recompute", () => {
    const open = ['beforeUpdate', 'afterUpdate'].flatMap((event) => (ql.hooks.get(event) as any[])
      .filter((entry) => (entry.object === undefined || entry.object === '*') && entry.settledRollUps !== true)
      .map((entry) => `${event} of ${entry.packageId}`));
    expect(open).toEqual([]);
  });
});
