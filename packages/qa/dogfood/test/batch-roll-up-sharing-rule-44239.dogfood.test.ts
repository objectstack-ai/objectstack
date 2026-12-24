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

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack, definePermissionSet } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const ORDER = 'rollshare_order';
const LINE = 'rollshare_line';
const NOTE = 'rollshare_note';
const SYS = { isSystem: true } as const;

const Order = ObjectSchema.create({
  name: ORDER,
  label: 'Order',
  pluralLabel: 'Orders',
  sharingModel: 'private',
  fields: {
    title: Field.text({ label: 'Title' }),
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
const Clerk = definePermissionSet({
  name: 'rollshare_clerk',
  label: 'Order clerk',
  objects: {
    [ORDER]: { allowRead: true, allowCreate: true, allowEdit: true },
    [LINE]: { allowRead: true, allowCreate: true, allowEdit: true },
    [NOTE]: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});
const app = defineStack({
  manifest: {
    id: 'com.example.rollshare', namespace: 'rollshare', version: '0.0.1', type: 'app',
    name: 'Roll-up Sharing Probe', engines: { protocol: '^19' },
  },
  objects: [Order, Line, Note],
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
