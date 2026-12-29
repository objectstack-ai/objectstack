// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46536] On a running server, for a member who may read some of the related
 * records: a dataset query answers the same numbers on both analytics paths, the
 * list behind each number holds as many records, and nothing of a record the
 * member may not read comes out. The security plugin resolves the row rules here;
 * `joined-read-scope-parity.test.ts` holds the shapes and the databases.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const ORDER = 'jrs_order';
const LINE = 'jrs_line';
const SYS = { context: { isSystem: true } } as const;
/** The status of the order the member may not read. */
const UNREADABLE = 'planted-status';

const rowsAll = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const MEMBER = PermissionSetSchema.parse({
  name: 'jrs_member',
  label: 'Member',
  objects: { [ORDER]: rowsAll, [LINE]: rowsAll },
  rowLevelSecurity: [RLS.ownerPolicy(ORDER, 'created_by')],
});

const app = defineStack({
  manifest: { id: 'com.dogfood.joined-read-scope', namespace: 'jrs', version: '0.0.0', type: 'app', name: 'Joined read scope fixture' },
  objects: [
    ObjectSchema.create({
      name: ORDER, label: 'Order', pluralLabel: 'Orders', sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name' }), status: Field.text({ label: 'Status' }), discount: Field.number({ label: 'Discount' }) },
    }),
    ObjectSchema.create({
      name: LINE, label: 'Line', pluralLabel: 'Lines', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name' }),
        rush: Field.boolean({ label: 'Rush' }),
        order: Field.lookup(ORDER, { label: 'Order' }),
        orders: Field.lookup(ORDER, { label: 'Orders', multiple: true }),
      },
    }),
  ],
} as never);

const FILTERS: Record<string, Record<string, unknown>> = {
  open: { 'order.status': 'open' },
  planted: { 'order.status': UNREADABLE },
  not_planted: { 'order.status': { $ne: UNREADABLE } },
  open_or_rush: { $or: [{ 'order.status': 'open' }, { rush: true }] },
  planted_or_rush: { $or: [{ 'order.status': UNREADABLE }, { rush: true }] },
  not_planted_or_none: { $or: [{ 'order.status': { $ne: UNREADABLE } }, { order: { $null: true } }] },
  one_is_open: { 'orders.status': 'open' },
};

const lines = {
  name: 'jrs_lines',
  label: 'Lines',
  object: LINE,
  include: ['order', 'orders'],
  dimensions: [{ name: 'status', label: 'Status', field: 'order.status', type: 'string' }],
  measures: [
    { name: 'lines', label: 'Lines', aggregate: 'count' },
    { name: 'discount', label: 'Discount', aggregate: 'sum', field: 'order.discount' },
    ...Object.entries(FILTERS).map(([name, filter]) => ({ name, label: name, aggregate: 'count', filter })),
  ],
};

const PATHS = {
  native: undefined,
  engine: { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) },
};

describe.each(Object.entries(PATHS))('dogfood: a report over records whose related record the reader may not read (%s path)', (path, options) => {
  let stack: VerifyStack;
  let member: string;

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, MEMBER], fallbackPermissionSet: MEMBER.name }),
      ...(options ? { analytics: new AnalyticsServicePlugin(options as never) } : {}),
    });
    await stack.signIn();
    member = await stack.signUp('jrs-member@verify.test');
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const uid = async (email: string) => (await ql.findOne('sys_user', { where: { email }, ...SYS })).id as string;
    const [adminId, memberId] = [await uid('admin@objectos.ai'), await uid('jrs-member@verify.test')];
    const add = async (object: string, record: Record<string, unknown>) => (await ql.insert(object, record, SYS)).id as string;
    const own = await add(ORDER, { name: 'own', status: 'open', discount: 5, created_by: memberId });
    const theirs = await add(ORDER, { name: 'theirs', status: UNREADABLE, discount: 7000, created_by: adminId });
    await add(LINE, { name: 'l1', rush: false, order: own, orders: [own, theirs], created_by: memberId });
    await add(LINE, { name: 'l2', rush: true, order: theirs, orders: [theirs], created_by: memberId });
    await add(LINE, { name: 'l3', rush: false, order: theirs, orders: [], created_by: memberId });
    await add(LINE, { name: 'l4', rush: false, order: null, orders: [], created_by: memberId });
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const query = async (selection: unknown) => {
    const res = await stack.apiAs(member, 'POST', '/analytics/dataset/query', { dataset: lines, selection });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text) as { rows: Array<Record<string, unknown>>; drillScopes: Record<string, unknown> };
  };

  it('every measure counts its own records, and its list holds as many', async () => {
    const measures = ['lines', ...Object.keys(FILTERS)];
    const { rows, drillScopes } = await query({ measures });
    expect(rows).toEqual([{
      lines: 4, open: 1, planted: 0, not_planted: 1, open_or_rush: 2, planted_or_rush: 1, not_planted_or_none: 2, one_is_open: 1,
    }]);
    for (const measure of measures) {
      const filter = encodeURIComponent(JSON.stringify(drillScopes[measure]));
      const res = await stack.apiAs(member, 'GET', `/data/${LINE}?filter=${filter}`);
      const listed = (await res.json()) as { records: unknown[] };
      expect(listed.records?.length, `${measure} ${JSON.stringify(listed).slice(0, 200)}`).toBe(rows[0][measure]);
    }
  });

  it('grouped by the related field, the records without a readable one stand together', async () => {
    const { rows } = await query({ dimensions: ['status'], measures: ['lines'], order: { status: 'asc' } });
    expect(rows).toEqual([{ status: '(restricted)', lines: 3 }, { status: 'open', lines: 1 }]);
  });

  // The engine path refuses a sum over a related field.
  it.runIf(path === 'native')('a count stays whole beside a sum over the related record, which leaves out what the member may not read', async () => {
    expect((await query({ measures: ['lines', 'discount'] })).rows).toEqual([{ lines: 4, discount: 5 }]);
  });
});
