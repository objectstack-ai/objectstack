// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48270] Saves of lines under one order, at the same moment, on a real
 * `ObjectQL` over a real `SqlDriver`: the totals lock their records in one
 * order, so no save is refused because of another. The PostgreSQL and MySQL
 * cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are
 * named skips otherwise. SQLite has one connection, so its saves take turns and
 * it has nothing to show here.
 *
 * The moment is made, not waited for: the first save is stopped right after it
 * has taken the first lock a case names, and goes on when the second one has
 * finished, or has not after a quarter of a second because it waits. So one run
 * of a case says as much as many.
 *
 * This file's name begins with that of `hook-write-unit-real-driver-44854`,
 * because the CI step for live databases selects by that name. The order itself
 * is in `packages/objectql/src/summary-parent-lock-order.test.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';

const REGION = 'os48270_region';
const ORDER = 'os48270_order';
const LINE = 'os48270_line';
const TABLES = [LINE, ORDER, REGION];
const PACKAGE = 'com.objectstack.test.os48270';
const QUIET = { debug() {}, info() {}, warn() {}, error() {} };
const USER = { context: { userId: 'u1' } } as any;

type Row = Record<string, any>;
type Save = () => Promise<unknown>;

const CELLS = [
  { label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL', client: 'pg' },
  { label: 'MySQL', env: 'OS_TEST_MYSQL_URL', client: 'mysql2' },
];

const sum = (object: string, field: string, relationshipField: string) => ({ type: 'summary', summaryOperations: { object, field, function: 'sum', relationshipField } });
const link = (reference: string) => ({ type: 'lookup', reference, deleteBehavior: 'set_null' });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const refusalOf = (settled: PromiseSettledResult<unknown>) => (settled.status === 'rejected' ? `${settled.reason?.code} ${settled.reason?.status}: ${settled.reason?.message}` : 'stored');

for (const cell of CELLS) {
  describe.skipIf(!process.env[cell.env])(`[#48270] saves under one record at the same moment, ${cell.label} (${cell.env})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    /** What the `after*` hooks of a line wait for. */
    let inHook: (title: string) => Promise<void> = async () => {};

    beforeAll(async () => {
      driver = new SqlDriver({ client: cell.client, connection: process.env[cell.env], pool: { min: 0, max: 6 } } as never);
      for (const table of TABLES) await driver.execute(`drop table if exists ${table}`);
      engine = new ObjectQL({ logger: QUIET } as never);
      engine.registerDriver(driver as never, true);
      await engine.init();
      const register = (name: string, fields: Row) => engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, fields } as never, PACKAGE);
      // The region sums its lines and its orders, and the order its lines: two ways from a line to the region.
      register(REGION, { lines: sum(LINE, 'amount', 'region'), orders: sum(ORDER, 'total', 'region'), extras: sum(ORDER, 'extra', 'region') });
      register(ORDER, { region: link(REGION), extra: { type: 'number' }, total: sum(LINE, 'amount', 'order_id') });
      register(LINE, { title: { type: 'text' }, amount: { type: 'number' }, region: link(REGION), order_id: link(ORDER) });
      await engine.syncSchemas();
      // A hook that can refuse the write: the line, its hooks and the totals are one transaction.
      for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
        engine.registerHook(event, (async (ctx: any) => { await inHook(String(ctx.result?.title ?? ctx.previous?.title ?? '')); }) as never,
          { object: LINE, packageId: PACKAGE, meta: { name: `os48270_${event}`, object: LINE, events: [event], onError: 'abort' } } as never);
      }
    });

    beforeEach(async () => {
      inHook = async () => {};
      for (const table of TABLES) await driver.deleteMany(table, { where: {} } as never);
      await driver.create(REGION, { id: 'r1' });
      for (const id of ['o1', 'o2']) await driver.create(ORDER, { id, region: 'r1' });
    });

    afterAll(async () => {
      await engine.destroy().catch(() => {});
      const after = new SqlDriver({ client: cell.client, connection: process.env[cell.env] } as never);
      for (const table of TABLES) await after.execute(`drop table if exists ${table}`).catch(() => {});
      await after.disconnect();
    });

    const add = (row: Row) => engine.insert(LINE, { amount: 1, ...row }, USER);
    const change = (object: string, id: string, data: Row) => engine.update(object, { id, ...data }, USER);
    const inUnit = (save: (options: any) => Promise<unknown>): Save => () => engine.transaction((context: any) => save({ context: { ...context, ...USER.context } }));
    const rows = async (object: string) => (await driver.find(object, {} as never)) as Row[];

    /** Starts `first`, stops it after the first lock it takes on one of `objects` (before it, with `before`), and lets it go on once `second` is done or waits. */
    async function meet(objects: string[], first: Save, second: Save, before = false): Promise<[PromiseSettledResult<unknown>, PromiseSettledResult<unknown>]> {
      const originals = { find: driver.find, update: driver.update, updateMany: driver.updateMany } as Row;
      let arrived!: () => void;
      const stopped = new Promise<void>((resolve) => { arrived = resolve; });
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      let used = false;
      for (const method of Object.keys(originals)) {
        (driver as any)[method] = async function (this: unknown, object: string, ...rest: any[]) {
          const locks = method !== 'find' || rest[1]?.lockRows === true;
          const here = !used && locks && objects.includes(object);
          if (here) used = true;
          if (here && before) { arrived(); await released; }
          const answer = await originals[method].call(this, object, ...rest);
          if (here && !before) { arrived(); await released; }
          return answer;
        };
      }
      try {
        const one = first();
        await Promise.race([stopped, one.catch(() => undefined)]);
        expect(used, `the first save took a lock on ${objects.join(' or ')}`).toBe(true);
        const two = second();
        await Promise.race([two.catch(() => undefined), sleep(250)]);
        release();
        return await Promise.allSettled([one, two]) as [PromiseSettledResult<unknown>, PromiseSettledResult<unknown>];
      } finally {
        release();
        Object.assign(driver, originals);
      }
    }

    async function expectTotalsRight(): Promise<void> {
      const [lines, orders, regions] = [await rows(LINE), await rows(ORDER), await rows(REGION)];
      const total = (of: Row[], field: string) => of.reduce((all, one) => all + Number(one[field] ?? 0), 0);
      for (const order of orders) expect(Number(order.total ?? 0), `total of ${order.id}`).toBe(total(lines.filter((one) => one.order_id === order.id), 'amount'));
      for (const region of regions) {
        expect(Number(region.lines ?? 0), 'lines').toBe(total(lines.filter((one) => one.region === region.id), 'amount'));
        expect(Number(region.orders ?? 0), 'orders').toBe(total(orders.filter((one) => one.region === region.id), 'total'));
      }
      for (const line of lines) if (line.order_id) expect(orders.map((one) => one.id)).toContain(line.order_id);
      for (const order of orders) if (order.region) expect(regions.map((one) => one.id)).toContain(order.region);
    }

    const both = { order_id: 'o1', region: 'r1' };
    const seed = async () => {
      await add({ id: 'l1', ...both });
      await add({ id: 'l2', order_id: 'o2' });
      await add({ id: 'l3', order_id: 'o1' });
    };
    const CASES: Array<[string, string[], Save, Save]> = [
      ['two new lines, one that names the region too', [REGION, ORDER], () => add(both), () => add({ order_id: 'o1' })],
      ['two changed lines', [REGION, ORDER], () => change(LINE, 'l1', { amount: 5 }), () => change(LINE, 'l3', { amount: 7 })],
      ['two deleted lines', [REGION, ORDER], () => engine.delete(LINE, { where: { id: 'l1' }, ...USER }), () => engine.delete(LINE, { where: { id: 'l3' }, ...USER })],
      ['two lines that change orders with each other', [ORDER], () => change(LINE, 'l1', { order_id: 'o2' }), () => change(LINE, 'l2', { order_id: 'o1' })],
      ['two batches that name the orders the other way round', [ORDER],
        () => engine.insert(LINE, [{ amount: 1, order_id: 'o1' }, { amount: 1, order_id: 'o2' }] as any, USER), () => engine.insert(LINE, [{ amount: 1, order_id: 'o2' }, { amount: 1, order_id: 'o1' }] as any, USER)],
      ['an order changed in a transaction, and a new line under it', [REGION, ORDER], inUnit((options) => engine.update(ORDER, { id: 'o1', extra: 3 }, options)), () => add({ order_id: 'o1' })],
      ['lines changed by a condition, and a new line', [REGION, ORDER], () => engine.update(LINE, { amount: 4 }, { where: { region: 'r1' }, multi: true, ...USER } as any), () => add({ order_id: 'o1' })],
      ['lines changed by a condition, and one of them by its id', [LINE, ORDER], () => engine.update(LINE, { amount: 4 }, { where: { order_id: 'o1' }, multi: true, ...USER } as any), () => change(LINE, 'l1', { amount: 9 })],
      ['lines moved by a condition, both ways', [ORDER],
        () => engine.update(LINE, { order_id: 'o2' }, { where: { id: { $in: ['l1'] } }, multi: true, ...USER } as any), () => engine.update(LINE, { order_id: 'o1' }, { where: { id: { $in: ['l2'] } }, multi: true, ...USER } as any)],
    ];

    it.each(CASES)('%s: both are stored', async (_name, at, first, second) => {
      await seed();
      for (const [one, two] of [[first, second], [second, first]]) {
        expect((await meet(at, one!, two!)).map(refusalOf)).toEqual(['stored', 'stored']);
        await expectTotalsRight();
        // The same again with the two in the other order, on fresh lines.
        await driver.deleteMany(LINE, { where: {} } as never);
        for (const [id, order_id] of [['l1', 'o1'], ['l2', 'o2'], ['l3', 'o1']]) await driver.create(LINE, { id, amount: 1, order_id, ...(id === 'l1' ? { region: 'r1' } : {}) });
      }
    });

    it('a line that another save moves before its order is locked: every total is right', async () => {
      await seed();
      const [one, two] = await meet([ORDER], () => change(LINE, 'l1', { amount: 5 }), () => change(LINE, 'l1', { order_id: 'o2' }), true);
      for (const settled of [one, two]) if (settled.status === 'rejected') expect(settled.reason).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
      await expectTotalsRight();
    });

    it('a save whose hook takes long does not hold up a save under another order of the region', async () => {
      let go!: () => void;
      const gate = new Promise<void>((resolve) => { go = resolve; });
      let waiting!: () => void;
      const inside = new Promise<void>((resolve) => { waiting = resolve; });
      inHook = async (title) => { if (title === 'slow') { waiting(); await gate; } };
      const slow = add({ title: 'slow', order_id: 'o1' });
      try {
        await inside;
        const quick = await Promise.race([add({ title: 'quick', order_id: 'o2' }).then(() => 'stored'), sleep(5_000).then(() => 'still waiting')]);
        expect(quick).toBe('stored');
      } finally { go(); }
      await slow;
      await expectTotalsRight();
    });

    it('a region deleted while one of its orders changes: one of the two can be refused, is stored when sent again, and no link names a record that is gone', async () => {
      const save = inUnit((options) => engine.update(ORDER, { id: 'o1', extra: 3 }, options));
      const remove = () => engine.delete(REGION, { where: { id: 'r1' }, ...USER });
      const settled = await meet([REGION, ORDER], save, remove);
      await expectTotalsRight();
      for (const [i, again] of [save, remove].entries()) {
        const one = settled[i]!;
        if (one.status === 'fulfilled') continue;
        expect(one.reason).toMatchObject({ code: 'LOCK_CONFLICT', status: 409 });
        await again();
      }
      expect(await rows(REGION)).toEqual([]);
      expect((await rows(ORDER)).map((order) => [order.id, order.region ?? null, Number(order.extra ?? 0)]).sort()).toEqual([['o1', null, 3], ['o2', null, 0]]);
    });
  });
}
