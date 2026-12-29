// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46908] `updateEach` sums the lines of a parent once, with permissions and
// sharing on. The recompute runs as the system, whoever writes the lines, so a
// user who may change the lines and not read the order leaves the same total. A
// sharing rule on that total grants or ends access when the total is written,
// and what the user's own hooks then read follows it.
//
// Real stack: the security and sharing plugins, the engine and SQLite, a clerk
// whom sharing limits. Each case runs twice on one build: as shipped, and with a
// raw command after each line. The engine cannot tell what a raw command wrote,
// so it recomputes for every line, as it did before. Both must leave the same
// answer, the same reads by the clerk, the same rows and the same shares.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack, definePermissionSet } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const [ORDER, LINE, DETAIL, NOTE] = ['eachshare_order', 'eachshare_line', 'eachshare_detail', 'eachshare_note'];
const SYS = { isSystem: true } as const;
const CLERK = 'eachshare-clerk@verify.test';

const total = (object: string) => Field.summary({ label: 'Total', summaryOperations: { object, field: 'amount', function: 'sum' } });
const Order = ObjectSchema.create({
  name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'private',
  fields: { title: Field.text({ label: 'Title' }), total: total(LINE), detail_total: total(DETAIL), owner_id: Field.lookup('sys_user', { label: 'Owner' }) },
});
/** The clerk may change a line whether or not they can read its order. */
const Line = ObjectSchema.create({
  name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'public_read_write',
  fields: { order: Field.lookup(ORDER, { label: 'Order' }), amount: Field.number({ label: 'Amount' }) },
});
/** The clerk may change a detail only while they may change its order. */
const Detail = ObjectSchema.create({
  name: DETAIL, label: 'Detail', pluralLabel: 'Details', sharingModel: 'controlled_by_parent',
  fields: { order: Field.masterDetail(ORDER, { label: 'Order', required: true }), amount: Field.number({ label: 'Amount' }) },
});
const Note = ObjectSchema.create({ name: NOTE, label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write', fields: { title: Field.text({ label: 'Title' }) } });
const rights = { allowRead: true, allowCreate: true, allowEdit: true };
const Clerk = definePermissionSet({ name: 'eachshare_clerk', label: 'Clerk', objects: { [ORDER]: rights, [LINE]: rights, [DETAIL]: rights, [NOTE]: rights } });
const app = defineStack({
  manifest: { id: 'com.example.eachshare', namespace: 'eachshare', version: '0.0.1', type: 'app', name: 'updateEach Sharing Probe', engines: { protocol: '^19' } },
  objects: [Order, Line, Detail, Note],
  permissions: [Clerk],
});

describe('[#46908] updateEach by a user whom sharing limits: one sum per order, the same access', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let clerk: string;
  let clerkId: string;
  let adminId: string;
  /** The `updateEach` the clerk's note runs, as the clerk. */
  let call: ((api: any) => Promise<unknown>) | undefined;
  let everyLine = false;
  let seen: unknown[] = [];
  const sql: string[] = [];

  beforeAll(async () => {
    stack = await bootStack(app, { security: new SecurityPlugin({ fallbackPermissionSet: 'member_default' }) });
    admin = await stack.signIn();
    clerk = await stack.signUp(CLERK);
    ql = await stack.kernel.getServiceAsync('objectql');
    clerkId = (await ql.findOne('sys_user', { where: { email: CLERK }, context: SYS })).id;
    adminId = (await ql.findOne('sys_user', { where: { email: { $ne: CLERK } }, context: SYS })).id;
    const set = await catalogPermissionSet(ql, 'eachshare_clerk');
    await ql.insert('sys_user_permission_set', { user_id: clerkId, permission_set: set!.name }, { context: SYS });
    ql.registerHook('beforeInsert', async (ctx: any) => { await call?.(ctx.api); }, { object: NOTE });
    for (const object of [LINE, DETAIL]) {
      ql.registerHook('afterUpdate', async (ctx: any) => {
        if (!call) return;
        // What the clerk can read once this line, and every one before it, has finished.
        const orders = await ctx.api.object(ORDER).find({ fields: ['id', 'total', 'detail_total'] });
        seen.push([ctx.previous.amount, orders.map((o: any) => [Number(o.total ?? 0), Number(o.detail_total ?? 0)]), (await ctx.api.object(DETAIL).find({ fields: ['id'] })).length]);
        if (everyLine) await ql.execute('select 1', { transaction: ctx.api.context?.transaction ?? ctx.transaction });
      }, { object });
    }
    ql.getDriverForObject(ORDER).knex.on('query', (q: { sql: string }) => { sql.push(q.sql); });
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  /** An order of the admin's with 3 lines (1, 2, 3) and 3 details (1, 2, 3), all created by the clerk, who sets each of `object` to `amounts`. */
  async function save(shipped: boolean, object: string, amounts: number[]) {
    for (const name of [LINE, DETAIL, ORDER, NOTE]) await ql.delete(name, { where: {}, multi: true, context: SYS });
    const { id: order } = await ql.insert(ORDER, { title: 'o', owner_id: adminId }, { context: SYS });
    const ids: string[] = [];
    for (const name of [LINE, DETAIL]) {
      for (const amount of [1, 2, 3]) {
        const row = await ql.insert(name, { order, amount, created_by: clerkId }, { context: SYS });
        if (name === object) ids.push(row.id);
      }
    }
    seen = []; everyLine = !shipped;
    let answer: unknown;
    call = async (api) => { answer = await api.object(object).updateEach(ids.map((id, i) => ({ where: { id }, data: { amount: amounts[i] } }))); };
    const from = sql.length;
    const res = await stack.apiAs(clerk, 'POST', `/data/${NOTE}`, { title: 'n' });
    call = undefined;
    const ran = sql.slice(from);
    const body: any = await res.json();
    const stored = await ql.findOne(ORDER, { where: { id: order }, context: SYS });
    return {
      sums: ran.filter((q) => /^select.*sum\(/i.test(q) && q.includes(object)).length,
      same: {
        status: res.status, code: body.error?.code ?? body.code, answer, seen,
        totals: [Number(stored.total), Number(stored.detail_total)],
        rows: (await ql.find(object, { where: {}, orderBy: [{ field: 'amount', order: 'asc' }], context: SYS })).map((row: any) => Number(row.amount)),
        shares: await ql.count('sys_record_share', { where: { object_name: ORDER, record_id: order }, context: SYS }),
      },
    };
  }
  async function rule(criteria: Record<string, unknown> | undefined) {
    await ql.delete('sys_sharing_rule', { where: {}, multi: true, context: SYS });
    if (!criteria) return;
    const res = await stack.apiAs(admin, 'POST', '/sharing/rules', { name: 'r', label: 'R', object: ORDER, criteria, recipientType: 'user', recipientId: clerkId, accessLevel: 'edit' });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  }
  async function compare(object: string, amounts: number[]) {
    const before = await save(false, object, amounts);
    const after = await save(true, object, amounts);
    expect(after.same).toEqual(before.same);
    // Two looks at the lines for the order's one recompute, where each of the three lines took two.
    expect([before.sums, after.sums]).toEqual([6, 2]);
    return after.same;
  }

  it('lines of an order the clerk cannot read', async () => {
    await rule(undefined);
    expect(await compare(LINE, [10, 20, 30])).toMatchObject({ status: 201, answer: { changed: 3 }, totals: [60, 6], shares: 0, seen: [[1, [], 0], [2, [], 0], [3, [], 0]] });
  });

  it('a total that ends the clerk\'s access to the order', async () => {
    await rule({ total: { $lt: 10 } });
    const { seen: reads, ...rest } = await compare(LINE, [10, 20, 30]);
    expect(rest).toMatchObject({ status: 201, totals: [60, 6], shares: 0 });
    expect(reads).toEqual([[1, [[6, 6]], 3], [2, [], 0], [3, [], 0]]);
  });

  it('a total that gives the clerk access to the order', async () => {
    await rule({ total: { $gt: 10 } });
    const { seen: reads, ...rest } = await compare(LINE, [10, 20, 30]);
    expect(rest).toMatchObject({ status: 201, totals: [60, 6], shares: 1 });
    expect(reads).toEqual([[1, [], 0], [2, [[60, 6]], 3], [3, [[60, 6]], 3]]);
  });

  it('details the clerk may change only through the order', async () => {
    await rule({ detail_total: { $lt: 1000 } });
    expect(await compare(DETAIL, [10, 20, 30])).toMatchObject({ status: 201, answer: { changed: 3 }, totals: [6, 60], shares: 1 });
  });

  // `updateEach` asks for the access of all rows before it writes the first, so
  // the list is saved whole, and the access is gone afterwards.
  it('details whose total ends the access they were changed through', async () => {
    await rule({ detail_total: { $lt: 10 } });
    const { seen: reads, ...rest } = await compare(DETAIL, [10, 20, 30]);
    expect(rest).toMatchObject({ status: 201, answer: { changed: 3 }, totals: [6, 60], shares: 0 });
    expect(reads).toEqual([[1, [[6, 6]], 3], [2, [], 0], [3, [], 0]]);
  });
});
