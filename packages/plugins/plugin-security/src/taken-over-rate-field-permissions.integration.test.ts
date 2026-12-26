// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An amount that takes over another record's exchange rate
 * (`homeAmount.rateFrom`), with the REAL security plugin installed.
 *
 *  - The takeover asks whether the writer reads the named RECORD. Field
 *    permissions on that record's rate and home amount do not change what is
 *    stored: the engine computes both, as it does for every amount.
 *  - What is stored is served under the field permissions of the record that
 *    stores it, on the answer of the write and on every read.
 *
 * The stack is the real `ObjectKernel`, `ObjectQLPlugin`, `SecurityPlugin` and
 * caller resolution over an in-memory SQLite database. Nothing is staged but
 * the two stored bills.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const BILL = 'tor_bill';
const CREDIT = 'tor_credit';
const ORG = 'org_tor';
const ALICE = 'usr_tor_alice';
const BOB = 'usr_tor_bob';
const SYS = { isSystem: true, tenantId: ORG } as const;

const OBJECTS = {
  [BILL]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  [CREDIT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
};
const hidden = (object: string) => ({
  [`${object}.amount_rate`]: { readable: false, editable: false },
  [`${object}.amount_home`]: { readable: false, editable: false },
});
/** Reads every bill but the restricted ones, without their rate and home amount. */
const CLERK = PermissionSetSchema.parse({
  name: 'tor_clerk',
  label: 'Clerk',
  objects: OBJECTS,
  fields: hidden(BILL),
  rowLevelSecurity: [{ name: 'tor_bill_open', object: BILL, operation: 'all', using: "record.title != 'restricted'" }],
});
/** The same, with the same field permissions on the credit. */
const CLERK_ALIGNED = PermissionSetSchema.parse({
  ...CLERK,
  name: 'tor_clerk_aligned',
  label: 'Clerk, aligned',
  fields: { ...hidden(BILL), ...hidden(CREDIT) },
});

const amountFields = (rateFrom?: string) => ({
  title: { type: 'text', label: 'Title' },
  currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
  doc_date: { type: 'date', label: 'Date' },
  amount: {
    type: 'currency',
    label: 'Amount',
    currencyConfig: {
      currencyMode: 'record',
      currencyField: 'currency_code',
      homeAmount: { field: 'amount_home', rateDate: 'doc_date', rateField: 'amount_rate', ...(rateFrom ? { rateFrom } : {}) },
    },
  },
  amount_home: { type: 'currency', label: 'Home amount', readonly: true },
  amount_rate: { type: 'number', label: 'Rate', readonly: true },
});

function driverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.taken-over-rate',
        namespace: 'tor',
        version: '1.0.0',
        type: 'plugin',
        name: 'Taken-over rate fixture',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          { name: BILL, label: 'Bill', sharingModel: 'public_read', fields: amountFields() },
          {
            name: CREDIT,
            label: 'Credit',
            sharingModel: 'public_read_write',
            fields: {
              ...amountFields('reverses.amount'),
              reverses: { type: 'lookup', label: 'Reverses', reference: BILL, deleteBehavior: 'restrict' },
            },
          },
        ],
      });
    },
  };
}

type Row = Record<string, any>;

describe('an amount that takes over a rate, under field permissions, with the real security plugin', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  const as: Record<string, any> = {};

  const contextOf = async (userId: string, permissions: string[]) => {
    const authz = await resolveAuthzContext({
      ql,
      headers: {},
      getSession: async () => ({
        user: { id: userId },
        session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG },
      }),
    } as never);
    return { ...(assembleExecutionContext({ authz } as never) as object), permissions };
  };
  const credit = async (user: string, id: string, over: Row = {}): Promise<Row> =>
    await ql.insert(CREDIT, {
      id, title: id, currency_code: 'EUR', doc_date: '2026-03-20', amount: -133.33, reverses: 'bill_open', ...over,
    }, { context: as[user] } as never) as Row;
  const read = async (object: string, id: string, context: unknown): Promise<Row> =>
    (await ql.find(object, { where: { id }, context } as never))[0] as Row;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(driverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, CLERK, CLERK_ALIGNED],
      fallbackPermissionSet: CLERK.name,
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    ql.setHomeLocalizationResolver(async () => ({ currency: 'USD' }));

    await ql.insert('sys_organization', { id: ORG, name: 'Bills Co', slug: 'bills' }, { context: SYS } as never);
    for (const id of [ALICE, BOB]) {
      await ql.insert('sys_user', { id, name: id, email: `${id}@bills.test`, email_verified: true }, { context: SYS } as never);
      await ql.insert('sys_member', { user_id: id, organization_id: ORG, role: 'member' }, { context: SYS } as never);
    }
    // Two bills as they were stored at 0.8. No exchange rate is registered: only a takeover can convert EUR.
    const driver = kernel.getService<SqlDriver>('driver.default');
    for (const [id, title] of [['bill_open', 'open'], ['bill_restricted', 'restricted']]) {
      await driver.create(BILL, {
        id, title, currency_code: 'EUR', doc_date: '2026-03-15', amount: 133.33, amount_home: 166.66, amount_rate: 0.8, organization_id: ORG,
      });
    }
    as[ALICE] = await contextOf(ALICE, [CLERK.name]);
    as[BOB] = await contextOf(BOB, [CLERK_ALIGNED.name]);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('a writer who reads the record, and not its rate field, still gets the takeover', async () => {
    const bill = await read(BILL, 'bill_open', as[ALICE]);
    expect(bill).toMatchObject({ id: 'bill_open', amount: 133.33 });
    for (const field of ['amount_rate', 'amount_home']) expect(bill).not.toHaveProperty(field);

    await credit(ALICE, 'c1');
    expect(await read(CREDIT, 'c1', SYS)).toMatchObject({ amount_home: -166.66, amount_rate: 0.8 });
  });

  it('a caller who does not read the rate field of the record that took it over gets it back from no door', async () => {
    const answers: Row[] = [await credit(BOB, 'c2')];
    expect(await read(CREDIT, 'c2', SYS), 'the takeover was stored').toMatchObject({ amount_home: -166.66, amount_rate: 0.8 });
    answers.push(await read(CREDIT, 'c2', as[BOB]));
    answers.push(await ql.update(CREDIT, { amount: -66.66 }, { where: { id: 'c2' }, context: as[BOB] } as never) as Row);
    answers.push(await read(CREDIT, 'c2', as[BOB]));
    for (const [i, row] of answers.entries()) {
      expect(row, `answer ${i}`).toMatchObject({ id: 'c2' });
      for (const field of ['amount_rate', 'amount_home']) expect(row, `answer ${i}`).not.toHaveProperty(field);
    }
  });

  it('CONTROL: a record the writer does not read gives no rate, and nothing is stored', async () => {
    expect(await read(BILL, 'bill_restricted', as[ALICE])).toBeUndefined();
    const err = await credit(ALICE, 'c3', { reverses: 'bill_restricted' }).then(() => undefined, (e) => e);
    expect(err?.fields?.map((f: Row) => [f.field, f.code])).toEqual([['reverses', 'reference_not_found']]);
    expect(await read(CREDIT, 'c3', SYS)).toBeUndefined();
  });
});
