// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46908] A hook's loop writes each parent once, with permissions and sharing on:
// an app's hook that changes lines in a loop, as a clerk whom sharing limits. Each
// case runs twice. The first run has a hook on the order that does nothing, which
// alone keeps one recompute for each line.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { defineStack, definePermissionSet } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { bindHooksToEngine } from '@objectstack/objectql';
import { catalogPermissionSet } from './catalog-permission-set.js';

const [ORDER, LINE, DETAIL, NOTE] = ['loopshare_order', 'loopshare_line', 'loopshare_detail', 'loopshare_note'];
const SYS = { isSystem: true } as const;
const CLERK = 'loopshare-clerk@verify.test';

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
const Clerk = definePermissionSet({ name: 'loopshare_clerk', label: 'Clerk', objects: { [ORDER]: rights, [LINE]: rights, [DETAIL]: rights, [NOTE]: rights } });
const app = defineStack({
  manifest: { id: 'com.example.loopshare', namespace: 'loopshare', version: '0.0.1', type: 'app', name: 'Hook loop sharing probe', engines: { protocol: '^19' } },
  objects: [Order, Line, Detail, Note],
  permissions: [Clerk],
});

describe('[#46908] the loop of a hook as a user whom sharing limits: the same access as with one recompute for each line', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let clerk: string;
  let clerkId: string;
  let adminId: string;
  /** The loop the clerk's note runs, as the clerk. */
  let call: ((api: any) => Promise<unknown>) | undefined;
  let seen: unknown[] = [];
  const sql: string[] = [];
  /** Is the rule one this server does not know yet, stored on another? */
  let elsewhere = false;
  const byName = () => (ql.hooks.get('afterUpdate') as any[]).some((entry) => entry.packageId === 'plugin-sharing:rules' && [entry.object].flat().includes(ORDER));

  beforeAll(async () => {
    stack = await bootStack(app, { security: new SecurityPlugin({ fallbackPermissionSet: 'member_default' }) });
    admin = await stack.signIn();
    clerk = await stack.signUp(CLERK);
    ql = await stack.kernel.getServiceAsync('objectql');
    clerkId = (await ql.findOne('sys_user', { where: { email: CLERK }, context: SYS })).id;
    adminId = (await ql.findOne('sys_user', { where: { email: { $ne: CLERK } }, context: SYS })).id;
    const set = await catalogPermissionSet(ql, 'loopshare_clerk');
    await ql.insert('sys_user_permission_set', { user_id: clerkId, permission_set: set!.name }, { context: SYS });
    const bound = bindHooksToEngine(ql, [{ name: 'loop_lines', object: NOTE, events: ['beforeInsert'], runAs: 'user', handler: async (ctx: any) => { await call?.(ctx.api); } }] as any, { packageId: 'com.example.loopshare.probe' } as any);
    expect(bound.errors).toEqual([]);
    ql.getDriverForObject(ORDER).knex.on('query', (q: { sql: string }) => { sql.push(q.sql); });
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  /** An order of the admin's with 3 lines (1, 2, 3) and 3 details (1, 2, 3), all created by the clerk, who sets each of `object` to `amounts`. */
  async function save(eachLine: boolean, object: string, amounts: number[], look: boolean) {
    for (const name of [LINE, DETAIL, ORDER, NOTE]) await ql.delete(name, { where: {}, multi: true, context: SYS });
    const { id: order } = await ql.insert(ORDER, { title: 'o', owner_id: adminId }, { context: SYS });
    const ids: string[] = [];
    for (const name of [LINE, DETAIL]) {
      for (const amount of [1, 2, 3]) {
        const row = await ql.insert(name, { order, amount, created_by: clerkId }, { context: SYS });
        if (name === object) ids.push(row.id);
      }
    }
    seen = [];
    let answer: unknown;
    call = async (api) => {
      for (const [i, id] of ids.entries()) {
        await api.object(object).update({ id, amount: amounts[i] });
        if (!look) continue;
        const orders = await api.object(ORDER).find({ fields: ['id', 'total', 'detail_total'] });
        seen.push([orders.map((o: any) => [Number(o.total ?? 0), Number(o.detail_total ?? 0)]), (await api.object(DETAIL).find({ fields: ['id'] })).length]);
      }
      answer = 'done';
    };
    if (elsewhere) {
      // The first write that finds the rule binds its hooks by name, on its own time.
      await vi.waitFor(() => expect(byName()).toBe(true), 10_000);
      ql.unregisterHooksByPackage('plugin-sharing:rules');
    }
    if (eachLine) ql.registerHook('afterUpdate', () => {}, { object: ORDER, packageId: 'each-line', accessReads: () => [] });
    const from = sql.length;
    const res = await stack.apiAs(clerk, 'POST', `/data/${NOTE}`, { title: 'n' });
    call = undefined;
    ql.unregisterHooksByPackage('each-line');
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
  async function compare(object: string, amounts: number[], look: boolean) {
    const before = await save(true, object, amounts, look);
    const after = await save(false, object, amounts, look);
    expect(after.same).toEqual(before.same);
    return [before.sums, after.sums];
  }

  for (const look of [false, true]) {
    it.each<[string, Record<string, unknown> | undefined, string]>([
      ['lines of an order the clerk cannot read', undefined, LINE],
      ['a total that ends the access', { total: { $lt: 10 } }, LINE],
      ['a total that gives the access', { total: { $gt: 10 } }, LINE],
      ['a rule on another field', { title: 'o' }, DETAIL],
      ['details changed through the order', { detail_total: { $lt: 1000 } }, DETAIL],
      ['a detail that ends the access refuses the next one', { detail_total: { $lt: 10 } }, DETAIL],
    ])(`%s, the loop ${look ? 'reads the orders' : 'reads nothing'}`, async (_name, criteria, object) => {
      await rule(criteria);
      const [each, once] = await compare(object, [10, 20, 30], look);
      expect(once).toBeLessThanOrEqual(each);
      // Three lines; the loop that reads the order between them needs each sum. A sharing rule on the order is a hook on it.
      if (!criteria) expect(once).toBe(look ? each : each / 3);
    });
  }

  it.each<[string, Record<string, unknown>, number]>([
    ['ends', { total: { $lt: 10 } }, 0],
    ['gives', { total: { $gt: 10 } }, 1],
    ['gives for a moment only', { total: { $gte: 15, $lt: 40 } }, 0],
  ])('a total that %s the access by a rule stored on another server: one sum, and the same grants', async (_name, criteria, shares) => {
    await rule(criteria);
    elsewhere = true;
    try {
      const before = await save(true, LINE, [10, 20, 30], false);
      const after = await save(false, LINE, [10, 20, 30], false);
      expect(after.same).toEqual(before.same);
      expect(after.same).toMatchObject({ totals: [60, 6], shares });
      expect(after.sums).toBe(before.sums / 3);
    } finally { elsewhere = false; }
  });
});
