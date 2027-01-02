// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48444] What a save answers when it lost a deadlock, on a real `ObjectQL`
 * over a real `SqlDriver`. Each case once named another reason: a duplicate
 * record, wrong metadata, a record the person may not read. The PostgreSQL and
 * MySQL cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and
 * are named skips otherwise; SQLite has one connection and no deadlock.
 *
 * The deadlock is made, not waited for. The save takes its first lock and then
 * waits for one the other transaction holds, which then asks for the save's
 * first. MySQL stops the one that wrote less, so the other writes more; and
 * PostgreSQL the one that waited first. Both are the save.
 *
 * This file's name begins with that of `hook-write-unit-real-driver-44854`,
 * because the CI step for live databases selects by that name.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';

const ORDER = 'os48444_order';
const LINE = 'os48444_line';
const ITEM = 'os48444_item';
const NUMBERED = 'os48444_numbered';
const TABLES = [LINE, ITEM, NUMBERED, ORDER];
const PACKAGE = 'com.objectstack.test.os48444';
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const USER = { context: { userId: 'u1' } } as any;

const CELLS = [
  { label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL', client: 'pg' },
  { label: 'MySQL', env: 'OS_TEST_MYSQL_URL', client: 'mysql2' },
];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

for (const cell of CELLS) {
  describe.skipIf(!process.env[cell.env])(`[#48444] the answer to a save that lost a deadlock, ${cell.label} (${cell.env})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    /** What the hook of an item does. */
    let hook: (ctx: any) => Promise<unknown> = async () => {};

    beforeAll(async () => {
      driver = new SqlDriver({ client: cell.client, connection: process.env[cell.env], pool: { min: 0, max: 6 } } as never);
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
      engine = new ObjectQL({ logger: QUIET } as never);
      engine.registerDriver(driver as never, true);
      await engine.init();
      const register = (name: string, fields: Record<string, unknown>) => engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, fields } as never, PACKAGE);
      register(ORDER, { note: { type: 'number' }, total: { type: 'summary', summaryOperations: { object: LINE, field: 'amount', function: 'sum', relationshipField: 'order_id' } } });
      register(LINE, { amount: { type: 'number' }, order_id: { type: 'lookup', reference: ORDER } });
      register(ITEM, { qty: { type: 'number' } });
      register(NUMBERED, { title: { type: 'text' }, no: { type: 'autonumber', format: 'N-{0000}', unique: true } });
      await engine.syncSchemas();
      engine.registerHook('afterUpdate', (async (ctx: any) => { await hook(ctx); }) as never, { object: ITEM, packageId: PACKAGE } as never);
    });

    beforeEach(async () => {
      hook = async () => {};
      for (const table of TABLES) await driver.deleteMany(table, { where: {} } as never);
      for (const id of ['o1', 'o2']) await driver.create(ORDER, { id, note: 0 });
      await driver.create(ITEM, { id: 'i1', qty: 0 });
    });

    afterAll(async () => {
      await engine.destroy().catch(() => {});
      const after = new SqlDriver({ client: cell.client, connection: process.env[cell.env] } as never);
      for (const table of TABLES) await after.execute(`drop table if exists ${table}`).catch(() => {});
      await after.disconnect();
    });

    /** Runs `save`, which locks `o1` and then wants what `take` has locked, and answers its refusal. */
    async function loses(take: (options: any) => Promise<unknown>, save: () => Promise<unknown>): Promise<any> {
      const transaction = await driver.beginTransaction();
      const options = { transaction } as any;
      try {
        for (let i = 0; i < 40; i++) await driver.create(ITEM, { id: `heavy${i}`, qty: i }, options);
        await take(options);
        const settled = save().then(() => undefined, (error: unknown) => error);
        await sleep(400);
        await driver.update(ORDER, 'o1', { note: 1 } as never, options);
        const refusal = await settled;
        expect(refusal, 'the save lost').toBeDefined();
        return refusal;
      } finally {
        await driver.rollback(transaction);
      }
    }

    const holdOrder2 = (options: any) => driver.update(ORDER, 'o2', { note: 1 } as never, options);
    const lines = () => driver.count(LINE, {} as never);

    it('at the first number of a series: a lost lock, not a duplicate', async () => {
      await driver.execute(`delete from _objectstack_sequences where object = '${NUMBERED}'`);
      const refusal = await loses(
        (options) => driver.create(NUMBERED, { id: 'n1', title: 'other' }, options),
        () => engine.transaction(async (context: any) => {
          const options = { context: { ...context, ...USER.context } };
          await engine.update(ORDER, { id: 'o1', note: 2 }, options);
          await engine.insert(NUMBERED, { title: 'mine' }, options);
        }),
      );
      expect(refusal).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      expect(await driver.count(NUMBERED, {} as never)).toBe(0);
    });

    it('in the own transaction of a hook whose record is stored: 500, with no word about the metadata', async () => {
      hook = (ctx) => ctx.api.transaction(async (api: any) => {
        await api.object(LINE).insert({ amount: 1, order_id: 'o1' });
        await api.object(LINE).insert({ amount: 1, order_id: 'o2' });
      });
      const refusal = await loses(holdOrder2, () => engine.update(ITEM, { id: 'i1', qty: 5 }, USER));
      expect(refusal).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
      expect(refusal.message).not.toContain('summaryOperations');
      expect([Number((await driver.findOne(ITEM, { where: { id: 'i1' } } as never) as any).qty), await lines()]).toEqual([5, 0]);
    });

    it('caught by a hook that then writes a reference: a lost lock, not a record that cannot be read', async () => {
      hook = async (ctx) => {
        try {
          await ctx.api.object(ORDER).update({ id: 'o1', note: 2 });
          await ctx.api.object(ORDER).update({ id: 'o2', note: 2 });
        } catch { /* carries on, as a hook may */ }
        await ctx.api.object(LINE).insert({ amount: 1, order_id: 'o1' });
      };
      const save = () => engine.transaction((context: any) => engine.update(ITEM, { id: 'i1', qty: 5 }, { context: { ...context, ...USER.context } }));
      expect(await loses(holdOrder2, save)).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      expect([Number((await driver.findOne(ITEM, { where: { id: 'i1' } } as never) as any).qty), await lines()]).toEqual([0, 0]);
    });
  });
}
