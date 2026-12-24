// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44239] `POST /batch` recomputes a parent's roll-ups once per batch, and
// what is pending runs before anything that could tell the difference. Access
// is one such thing: a sharing rule whose criteria name the total grants the
// record from the sharing plugin's own update hook, when the roll-up is
// written, and the driver answers a caller's read scope from those grants
// (`SharedRecordIds`), for the lines of a `controlled_by_parent` detail inside
// the master's own scope (`ReadableIds`).
//
// So a user whose own line ends their access to the order is refused on the
// next line, as they are when each line recomputes by itself. Real stack: the
// route, the security and sharing plugins, the engine and SQLite. Each case
// runs twice on one build, once as shipped and once on an engine without
// `deferSummaryRecompute`, and both must answer alike.
//
// [#44353] Most rules read an owner, a region or an approver. The sharing
// plugin tells the engine what its rules read, so under such a rule the order is
// written once per batch, for a user whom sharing limits too. The second
// describe counts those writes, and holds the per-line answer wherever a rule
// or another hook could still move the access.

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { defineStack, definePermissionSet } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { RecordChangeTrigger } from '@objectstack/trigger-record-change';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const ORDER = 'rollshare_order';
const LINE = 'rollshare_line';
const NOTE = 'rollshare_note';
const CUSTOMER = 'rollshare_customer';
const SYS = { isSystem: true } as const;

const Order = ObjectSchema.create({
  name: ORDER,
  label: 'Order',
  pluralLabel: 'Orders',
  sharingModel: 'private',
  fields: {
    title: Field.text({ label: 'Title' }),
    region: Field.text({ label: 'Region' }),
    due: Field.date({ label: 'Due' }),
    approver: Field.lookup('sys_user', { label: 'Approver' }),
    customer: Field.lookup(CUSTOMER, { label: 'Customer' }),
    small: Field.boolean({ label: 'Small', expression: { dialect: 'cel', source: '(record.total == null ? 0 : record.total) < 5' } }),
    total: Field.summary({ label: 'Total', summaryOperations: { object: LINE, field: 'amount', function: 'sum' } }),
    owner_id: Field.lookup('sys_user', { label: 'Owner' }),
  },
});
const Line = ObjectSchema.create({
  name: LINE,
  label: 'Order Line',
  pluralLabel: 'Order Lines',
  sharingModel: 'controlled_by_parent',
  fields: {
    order: Field.masterDetail(ORDER, { label: 'Order', required: true, deleteBehavior: 'cascade' }),
    amount: Field.number({ label: 'Amount' }),
  },
});
const Note = ObjectSchema.create({
  name: NOTE,
  label: 'Note',
  pluralLabel: 'Notes',
  sharingModel: 'public_read_write',
  fields: { title: Field.text({ label: 'Title' }) },
});
const Customer = ObjectSchema.create({
  name: CUSTOMER,
  label: 'Customer',
  pluralLabel: 'Customers',
  sharingModel: 'public_read_write',
  fields: { title: Field.text({ label: 'Title' }), region: Field.text({ label: 'Region' }) },
});
const Clerk = definePermissionSet({
  name: 'rollshare_clerk',
  label: 'Order clerk',
  objects: {
    [ORDER]: { allowRead: true, allowCreate: true, allowEdit: true },
    [LINE]: { allowRead: true, allowCreate: true, allowEdit: true },
    [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true },
    [CUSTOMER]: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});
const app = defineStack({
  manifest: {
    id: 'com.example.rollshare', namespace: 'rollshare', version: '0.0.1', type: 'app',
    name: 'Roll-up Sharing Probe', engines: { protocol: '^19' },
  },
  objects: [Order, Line, Note, Customer],
  permissions: [Clerk],
});

describe('[#44239] POST /batch: access that a sharing rule grants from a roll-up', () => {
  let stack: VerifyStack;
  let ql: any;
  let clerk: string;
  let shipped: unknown;
  /** What the clerk's hook on a note could read of the orders and lines, by the time it ran. */
  let seen: Array<[orders: number, lines: number]>;

  beforeAll(async () => {
    stack = await bootStack(app, { security: new SecurityPlugin({ fallbackPermissionSet: 'member_default' }) });
    const admin = await stack.signIn();
    clerk = await stack.signUp('rollshare-clerk@verify.test');
    ql = await stack.kernel.getServiceAsync('objectql');
    shipped = ql.deferSummaryRecompute;
    const clerkId = (await ql.findOne('sys_user', { where: { email: 'rollshare-clerk@verify.test' }, context: SYS })).id;
    const set = await catalogPermissionSet(ql, 'rollshare_clerk');
    await ql.insert('sys_user_permission_set', { user_id: clerkId, permission_set: set!.name }, { context: SYS });
    const rule = await stack.apiAs(admin, 'POST', '/sharing/rules', {
      name: 'small_orders_with_clerk', label: 'Small orders', object: ORDER,
      criteria: { total: { $lt: 5 } }, recipientType: 'user', recipientId: clerkId, accessLevel: 'edit',
    });
    expect(rule.status, JSON.stringify(await rule.clone().json())).toBeLessThan(300);
    ql.registerHook('beforeInsert', async (ctx: any) => {
      const of = async (object: string) => (await ctx.api.object(object).find({ fields: ['id'] })).length;
      // The lines first: an answer about the orders would run what is pending for them too.
      const lines = await of(LINE);
      seen.push([await of(ORDER), lines]);
    }, { object: NOTE });
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  /** Post `operations` for a new order of the admin's holding one line of 1; answer the batch and what it left. */
  async function save(mode: 'once' | 'per line', operations: (order: string) => unknown[]) {
    for (const object of [LINE, ORDER, NOTE]) await ql.delete(object, { where: {}, multi: true, context: SYS });
    seen = [];
    const ownerId = (await ql.findOne('sys_user', { where: { email: { $ne: 'rollshare-clerk@verify.test' } }, context: SYS })).id;
    const { id } = await ql.insert(ORDER, { title: mode, owner_id: ownerId }, { context: SYS });
    await ql.insert(LINE, { order: id, amount: 1 }, { context: SYS });
    ql.deferSummaryRecompute = mode === 'once' ? shipped : undefined;
    try {
      const res = await stack.apiAs(clerk, 'POST', '/batch', { operations: operations(id) });
      const body: any = await res.json();
      const { total } = await ql.findOne(ORDER, { where: { id }, context: SYS });
      return {
        status: res.status, failed: (body.failedOperation ?? body.error?.details?.failedOperation)?.index,
        lines: await ql.count(LINE, { where: {}, context: SYS }), total, seen,
      };
    } finally {
      ql.deferSummaryRecompute = shipped;
    }
  }
  const line = (order: string, amount: number) => ({ object: LINE, action: 'create', data: { order, amount } });
  const note = { object: NOTE, action: 'create', data: { title: 'n' } };

  it('lines that keep the order shared are all saved', async () => {
    const expected = { status: 200, failed: undefined, lines: 3, total: 3, seen: [] };
    expect(await save('per line', (id) => [line(id, 1), line(id, 1)])).toEqual(expected);
    expect(await save('once', (id) => [line(id, 1), line(id, 1)])).toEqual(expected);
  });

  it('a line that ends the caller\'s access refuses the next one, and nothing is saved', async () => {
    const operations = (id: string) => [line(id, 10), line(id, 1)];
    const before = await save('per line', operations);
    expect(before).toMatchObject({ failed: 1, lines: 1, total: 1 });
    expect(before.status).toBeGreaterThanOrEqual(400);
    expect(await save('once', operations)).toEqual(before);
  });

  it('a hook that reads the order and its lines as the caller sees neither once the total ended the access', async () => {
    const expected = { status: 200, failed: undefined, lines: 2, total: 11, seen: [[1, 1], [0, 0]] };
    expect(await save('per line', (id) => [note, line(id, 10), note])).toEqual(expected);
    expect(await save('once', (id) => [note, line(id, 10), note])).toEqual(expected);
  });
});

describe('[#44353] POST /batch by a user whom sharing limits: one write of the order, unless access could move', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let clerk: string;
  let clerkId: string;
  let adminId: string;
  let shipped: unknown;
  const sql: string[] = [];

  beforeAll(async () => {
    stack = await bootStack(app, { security: new SecurityPlugin({ fallbackPermissionSet: 'member_default' }) });
    admin = await stack.signIn();
    clerk = await stack.signUp('rollshare-clerk@verify.test');
    ql = await stack.kernel.getServiceAsync('objectql');
    shipped = ql.deferSummaryRecompute;
    clerkId = (await ql.findOne('sys_user', { where: { email: 'rollshare-clerk@verify.test' }, context: SYS })).id;
    adminId = (await ql.findOne('sys_user', { where: { email: { $ne: 'rollshare-clerk@verify.test' } }, context: SYS })).id;
    const set = await catalogPermissionSet(ql, 'rollshare_clerk');
    await ql.insert('sys_user_permission_set', { user_id: clerkId, permission_set: set!.name }, { context: SYS });
    ql.getDriverForObject(ORDER).knex.on('query', (q: { sql: string }) => { sql.push(q.sql); });
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  interface Rule { criteria: Record<string, unknown>; recipientType?: string; recipientId?: string }
  async function setRules(...rules: Rule[]) {
    await ql.delete('sys_sharing_rule', { where: {}, multi: true, context: SYS });
    for (const [i, rule] of rules.entries()) {
      const res = await stack.apiAs(admin, 'POST', '/sharing/rules', {
        name: `rule_${i}`, label: `Rule ${i}`, object: ORDER, accessLevel: 'edit', recipientType: 'user', recipientId: clerkId, ...rule,
      });
      expect(res.status, await res.clone().text()).toBeLessThan(300);
    }
  }

  const line = (order: string, amount = 1) => ({ object: LINE, action: 'create', data: { order, amount } });
  const lines = (n: number, amount = 1) => (order: string) => Array.from({ length: n }, () => line(order, amount));

  /** Post `operations` as the clerk for a stored order of the admin's; what was answered and stored, and the writes of the order. */
  async function save(mode: 'once' | 'per line', operations: (order: string) => unknown[]) {
    const customer = await ql.insert(CUSTOMER, { title: 'c', region: 'north' }, { context: SYS });
    const { id } = await ql.insert(ORDER, {
      title: 'o', owner_id: adminId, region: 'north', due: '2026-01-01', approver: clerkId, customer: customer.id,
    }, { context: SYS });
    // Last changed by the admin, not by the system.
    expect((await stack.apiAs(admin, 'PATCH', `/data/${ORDER}/${id}`, { title: 'order' })).status).toBe(200);
    ql.deferSummaryRecompute = mode === 'once' ? shipped : undefined;
    const from = sql.length;
    try {
      const res = await stack.apiAs(clerk, 'POST', '/batch', { operations: operations(id) });
      const body: any = await res.json();
      const ran = sql.slice(from);
      const { total, approver } = await ql.findOne(ORDER, { where: { id }, context: SYS });
      return {
        answer: {
          status: res.status, failed: (body.failedOperation ?? body.error?.details?.failedOperation)?.index, total, approver,
          lines: await ql.count(LINE, { where: { order: id }, context: SYS }),
          shares: await ql.count('sys_record_share', { where: { object_name: ORDER, record_id: id }, context: SYS }),
        },
        writes: ran.filter((q) => /^update .rollshare_order. /i.test(q)).length,
        statements: ran.length,
      };
    } finally {
      ql.deferSummaryRecompute = shipped;
    }
  }

  /** The same answer as per line; the writes of the order `[per line, once]`. */
  async function writesOf(operations: (order: string) => unknown[], answer: Record<string, unknown> = { status: 200 }) {
    const before = await save('per line', operations);
    expect(before.answer).toMatchObject(answer);
    const after = await save('once', operations);
    expect(after.answer).toEqual(before.answer);
    return [before.writes, after.writes];
  }

  it.each<[string, () => Rule[]]>([
    ['another field', () => [{ criteria: { region: 'north' } }]],
    ['the id, for the user a field names', () => [{ criteria: { id: { $ne: '' } }, recipientType: 'field', recipientId: 'approver' }]],
    ['two fields compared, in a list', () => [{ criteria: { $or: [{ region: { $in: ['no.rth', 'north'] } }, { title: { $eq: { $field: 'region' } } }] } }]],
  ])('rules that read %s: the order is written once', async (_name, rules) => {
    await setRules(...rules());
    expect(await writesOf(lines(3))).toEqual([3, 1]);
  });

  it.each<[string, () => Rule]>([
    ['the total', () => ({ criteria: { total: { $lt: 100 } } })],
    ['a stored field calculated from the total', () => ({ criteria: { small: true } })],
    ['a field of a related record', () => ({ criteria: { customer: { region: 'north' } } })],
    ['the date', () => ({ criteria: { due: { $lte: '2030-01-01' } } })],
  ])('a rule that reads %s: the order is written after each line', async (_name, rule) => {
    await setRules(rule());
    expect(await writesOf(lines(3))).toEqual([3, 3]);
  });

  it('a rule on a calculated field, or on who changed the order last, refuses the next line', async () => {
    await setRules({ criteria: { small: true } });
    await writesOf((id) => [line(id, 10), line(id)], { failed: 1, lines: 0 });
    // The recompute is written as the system, so the first line ends the access.
    await setRules({ criteria: { updated_by: adminId } });
    expect(await writesOf(lines(3), { failed: 1, lines: 0 })).toEqual([1, 1]);
  });

  it('a rule moved to the total and back on a running system is read as it stands', async () => {
    await setRules({ criteria: { region: 'north' } });
    expect(await writesOf(lines(3))).toEqual([3, 1]);
    const { id } = await ql.findOne('sys_sharing_rule', { where: { object_name: ORDER }, context: SYS });
    const total = JSON.stringify({ total: { $lt: 5 } });
    expect((await stack.apiAs(admin, 'PATCH', `/data/sys_sharing_rule/${id}`, { criteria_json: total })).status).toBe(200);
    expect(await writesOf((order) => [line(order, 10), line(order)], { failed: 1, lines: 0 })).toEqual([1, 1]);
    expect((await stack.apiAs(admin, 'PATCH', `/data/sys_sharing_rule/${id}`, { criteria_json: JSON.stringify({ region: 'north' }) })).status).toBe(200);
    expect(await writesOf(lines(3))).toEqual([3, 1]);
    // Another process writes the row: no hook of this one runs, and the next batch reads it all the same.
    await ql.getDriverForObject('sys_sharing_rule').knex('sys_sharing_rule').where({ id }).update({ criteria_json: total });
    expect(await writesOf((order) => [line(order, 10), line(order)], { failed: 1, lines: 0 })).toEqual([1, 1]);
    // Criteria nobody can read share nothing, and count as reading everything beside a rule that shares.
    await setRules({ criteria: { region: 'north' } }, { criteria: { region: 'south' } });
    await ql.getDriverForObject('sys_sharing_rule').knex('sys_sharing_rule').where({ name: 'rule_1' }).update({ criteria_json: 'record.region ==' });
    expect(await writesOf(lines(3))).toEqual([3, 3]);
  });

  describe('other hooks on the order', () => {
    const PROBE = 'test:hooks-on-the-order';
    afterEach(() => { ql.unregisterHooksByPackage(PROBE); });
    beforeEach(async () => { await setRules({ criteria: { id: { $ne: '' } }, recipientType: 'field', recipientId: 'approver' }); });
    const on = (event: string, handler: (ctx: any) => unknown, options: Record<string, unknown> = {}) =>
      ql.registerHook(event, handler, { object: ORDER, packageId: PROBE, priority: 10, ...options });
    /** Names somebody else as the approver once the total reaches 10, which ends the clerk's access. */
    const handOver = (ctx: any) => { if (Number(ctx.input.data.total) >= 10) ctx.input.data.approver = adminId; };

    it.each(['beforeUpdate', 'afterUpdate'])('a hook in code on %s that says nothing: after each line', async (event) => {
      on(event, () => {});
      expect(await writesOf(lines(3))).toEqual([3, 3]);
      ql.unregisterHooksByPackage(PROBE);
      on(event, () => {}, { accessReads: () => [] });
      expect(await writesOf(lines(3))).toEqual([3, 1]);
      ql.unregisterHooksByPackage(PROBE);
      on(event, () => {}, { accessReads: () => { throw new Error('cannot tell'); } });
      expect(await writesOf(lines(3))).toEqual([3, 3]);
    });

    it('a hook in code that moves the approver from the total refuses the next line', async () => {
      on('beforeUpdate', handOver);
      await writesOf((id) => [line(id, 10), line(id)], { failed: 1, lines: 0 });
    });

    it('a flow after the update runs once the batch has committed, so the order is written once; one before it may set any field', async () => {
      const ran: unknown[] = [];
      const trigger = new RecordChangeTrigger(ql, { info() {}, warn() {}, debug() {}, error() {} } as never);
      const flow = (event: string) => trigger.start({ flowName: 'probe', object: ORDER, event } as never, async (ctx: any) => { ran.push(ctx.record?.total); });
      flow('record-after-update');
      try {
        const after = await save('once', lines(3));
        expect([after.answer.status, after.writes, ran]).toEqual([200, 1, [0, 3]]);
        flow('record-before-update');
        expect(await writesOf(lines(3))).toEqual([3, 3]);
      } finally {
        trigger.stop('probe');
      }
    });

    // The one place where a batch lets go of what per line would refuse. An
    // app's hook is not asked what it does, so its hand-over takes the clerk's
    // access when the batch ends, not between two of its lines.
    it('an app hook that moves the approver from the total ends the access when the batch ends', async () => {
      on('beforeUpdate', handOver, { meta: { name: 'hand_over', object: ORDER, events: ['beforeUpdate'] } });
      const operations = (id: string) => [line(id, 10), line(id)];
      expect((await save('per line', operations)).answer).toMatchObject({ failed: 1, lines: 0 });
      expect(await save('once', operations)).toMatchObject({ answer: { status: 200, lines: 2, total: 11, approver: adminId }, writes: 1 });
      const [order] = await ql.find(ORDER, { where: { total: 11 }, context: SYS });
      expect((await stack.apiAs(clerk, 'POST', '/batch', { operations: [line(order.id)] })).status).toBeGreaterThanOrEqual(400);
    });
  });
});
