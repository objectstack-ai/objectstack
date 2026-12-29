// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46117] A parent's total agrees with its lines after saves that overlap, on
 * real databases. The case that found it is "40 buyers of 10" of
 * `update-increment-dialects.test.ts`, on a second datasource; this file asks
 * the same of every way a line is written.
 *
 * Two engines share one database, as two servers of one deployment do, and six
 * lines of one parent are written at once, three through each:
 *
 * - each write on its own, on the default datasource and on a second one. There
 *   the older total was sometimes stored last;
 * - each in a transaction, on the default datasource. There it was wrong every
 *   time: no recompute saw the lines of the others, which were not committed.
 *
 * The orders of statements, one by one, are held still in
 * `packages/objectql/src/summary-overlapping-saves-46117.test.ts`.
 *
 * [#46412] A save that finds its total unmoved does not write the parent. The
 * last cases hold one save open, in both orders, while the other finds that:
 * the lowest line is deleted by one, and the line that is then the lowest is
 * changed by the other. Neither sees the other's line, and the right total is
 * known only to whoever comes second.
 *
 * [#46464] Two saves move the same line to different parents. The second runs
 * whole inside a hook of the first, after the first has read the line: it has
 * committed, or its recompute is held before the parent in between is written,
 * or its transaction is still open. The totals of all three parents are right
 * once both are done.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs, with one engine: its database is in memory. The
 * PostgreSQL and MySQL cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` are set and are a named skip otherwise. CI sets both.
 * Each live cell owns its tables, dropped before and after.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const REGION = 'rest_totals_region_46117';
const SHELF = 'rest_totals_shelf_46117';
const LINE = 'rest_totals_line_46117';
const BIN = 'rest_totals_bin_46412';
const AT_ONCE = 6;
const ROUNDS = 4;

const OBJECTS = [
  { name: REGION, label: 'Region', fields: { grand: { name: 'grand', type: 'summary' as const, summaryOperations: { object: SHELF, function: 'sum', field: 'total' } } } },
  {
    name: SHELF, label: 'Shelf',
    fields: {
      region: { name: 'region', type: 'lookup' as const, reference: REGION },
      total: { name: 'total', type: 'summary' as const, summaryOperations: { object: LINE, function: 'sum', field: 'qty' } },
      lines: { name: 'lines', type: 'summary' as const, summaryOperations: { object: LINE, function: 'count' } },
    },
  },
  { name: BIN, label: 'Bin', fields: { low: { name: 'low', type: 'summary' as const, summaryOperations: { object: LINE, function: 'min', field: 'qty' } } } },
  {
    name: LINE, label: 'Line',
    fields: {
      bin: { name: 'bin', type: 'lookup' as const, reference: BIN },
      shelf: { name: 'shelf', type: 'master_detail' as const, reference: SHELF },
      qty: { name: 'qty', type: 'number' as const },
    },
  },
];

interface Cell { id: 'sqlite' | 'pg' | 'mysql'; label: string; env: string | null; config: () => Record<string, unknown> | null }
const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null) },
  { id: 'mysql', label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null) },
];

type Write = (engine: ObjectQL, id: string, shelves: { from: string; to: string }, context: unknown) => Promise<unknown>;
const WRITES: ReadonlyArray<[string, Write]> = [
  ['insert a line', (engine, id, { from }, context) => engine.insert(LINE, { id: `${id}n`, shelf: from, qty: 3 } as never, { context } as never)],
  ['change a line', (engine, id, _shelves, context) => engine.update(LINE, { id, qty: 5 }, { context } as never)],
  ['delete a line', (engine, id, _shelves, context) => engine.delete(LINE, { where: { id }, context } as never)],
  ['move a line to another parent', (engine, id, { to }, context) => engine.update(LINE, { id, shelf: to }, { context } as never)],
];

for (const cell of CELLS) for (const where of ['default', 'second'] as const) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#46117] totals after saves that overlap — ${cell.label}, ${where} datasource${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      const engines: ObjectQL[] = [];
      let driver: SqlDriver;
      let round = 0;

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const { name } of [...OBJECTS].reverse()) await driver.execute(`drop table if exists ${name}`).catch(() => {});
      };
      const boot = async (more: Record<string, unknown> = {}): Promise<ObjectQL> => {
        const engine = new ObjectQL();
        const own = new SqlDriver({ ...config, ...more } as any);
        if (engines.length === 0) { driver = own; await dropTables(); }
        if (where === 'second') {
          engine.registerDriver(new SqlDriver(CELLS[0]!.config() as any) as never, true);
          Object.defineProperty(own, 'name', { value: 'totals_db' });
        }
        engine.registerDriver(own as never, where === 'default');
        await engine.init();
        for (const object of OBJECTS) engine.registry.registerObject({ ...object, ...(where === 'second' ? { datasource: 'totals_db' } : {}) } as any);
        await engine.syncSchemas();
        if (engines.length === 0 || where === 'second') await installDefaultOrganization(engine);
        else engine.registry.registerObject({ name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } } as any);
        return engine;
      };

      beforeAll(async () => {
        engines.push(await boot());
        if (cell.id !== 'sqlite') engines.push(await boot());
      });

      afterAll(async () => {
        await dropTables();
        for (const engine of engines) await engine.destroy().catch(() => {});
      });

      // `engine.transaction()` opens one on the default datasource alone.
      for (const inTransaction of where === 'default' ? [false, true] : [false]) {
        it.each(WRITES)(`%s, ${AT_ONCE} at once, ${inTransaction ? 'each in a transaction' : 'each on its own'}`, async (_name, write) => {
          const engine = engines[0]!;
          for (let i = 0; i < ROUNDS; i++) {
            const r = ++round;
            const shelves = { from: `s${r}a`, to: `s${r}b` };
            const ids = Array.from({ length: AT_ONCE }, (_, k) => `l${r}_${k}`);
            await engine.insert(REGION, { id: `r${r}` } as never);
            for (const id of Object.values(shelves)) await engine.insert(SHELF, { id, region: `r${r}` } as never);
            await engine.insert(LINE, ids.map((id) => ({ id, shelf: shelves.from, qty: 1 })) as never);

            const done = await Promise.allSettled(ids.map((id, k) => {
              const server = engines[k % engines.length]!;
              return inTransaction ? server.transaction((context: any) => write(server, id, shelves, context)) : write(server, id, shelves, undefined);
            }));
            expect(done.filter((one) => one.status === 'rejected')).toEqual([]);

            const lines = await engine.find(LINE, { where: { shelf: { $in: Object.values(shelves) } } } as never) as Array<Record<string, any>>;
            const sum = (rows: Array<Record<string, any>>) => rows.reduce((total, row) => total + Number(row.qty), 0);
            for (const id of Object.values(shelves)) {
              const own = lines.filter((line) => line.shelf === id);
              const shelf = await engine.findOne(SHELF, { where: { id } } as never) as Record<string, any>;
              expect([Number(shelf.total), Number(shelf.lines)], `round ${i}, ${id}`).toEqual([sum(own), own.length]);
            }
            const region = await engine.findOne(REGION, { where: { id: `r${r}` } } as never) as Record<string, any>;
            expect(Number(region.grand), `round ${i}, the total over both`).toBe(sum(lines));
          }
        });
      }

      const MOVES: ReadonlyArray<[string, (engine: ObjectQL, id: string, shelf: string, context?: unknown) => Promise<unknown>]> = [
        ['by id', (engine, id, shelf, context) => engine.update(LINE, { id, shelf }, { context } as never)],
        ['by a condition', (engine, id, shelf, context) => engine.update(LINE, { shelf } as never, { where: { id: { $in: [id] } }, multi: true, context } as never)],
      ];
      type Standing = 'has committed' | 'has committed and its recompute still runs' | 'is in a transaction still open';
      const STANDINGS: readonly Standing[] = cell.id === 'sqlite' ? ['has committed'] : ['has committed', 'has committed and its recompute still runs', 'is in a transaction still open'];
      // One engine holds the one connection of SQLite, so nothing can overlap a transaction there.
      for (const [how, move] of MOVES) for (const standing of STANDINGS) for (const own of where === 'default' && cell.id !== 'sqlite' ? ['on its own', 'in a transaction'] as const : ['on its own'] as const) {
        // `engine.transaction()` opens one on the default datasource alone.
        if (where !== 'default' && standing === 'is in a transaction still open') continue;
        it(`[#46464] a line moved ${how}, ${own}, while another save that moved it ${standing}: three right totals`, async () => {
          const r = ++round;
          const one = engines[0]!;
          const two = engines[1] ?? one;
          const [x, y, z, line] = [`m${r}x`, `m${r}y`, `m${r}z`, `m${r}l`] as const;
          await one.insert(REGION, { id: `r${r}` } as never);
          for (const id of [x, y, z]) await one.insert(SHELF, { id, region: `r${r}` } as never);
          await one.insert(LINE, [{ id: line, shelf: x, qty: 9 }, ...[x, y, z].map((shelf) => ({ id: `${shelf}k`, shelf, qty: 1 }))] as never);

          let release: () => void = () => {};
          const released = new Promise<void>((resolve) => { release = resolve; });
          let other: Promise<unknown> = Promise.resolve();
          let ran = false;
          const beside = async (): Promise<void> => {
            if (standing === 'has committed') return void await move(two, line, y);
            await new Promise<void>((arrived) => {
              if (standing === 'is in a transaction still open') {
                other = two.transaction(async (context: any) => { await move(two, line, y, context); arrived(); await released; });
                // The first save waits for this one, or goes on without it. Both are given the time.
                setTimeout(() => release(), 300);
                return;
              }
              let held = false;
              two.registerHook('beforeUpdate', async (ctx: any) => { if (String(ctx.input.id) !== y || held) return; held = true; arrived(); await released; }, { object: SHELF });
              other = move(two, line, y);
            });
          };
          one.registerHook('beforeUpdate', async (ctx: any) => {
            if (ran || ctx.input.data?.shelf !== z) return;
            ran = true;
            await beside();
          }, { object: LINE });

          await (own === 'on its own' ? move(one, line, z) : one.transaction((context: any) => move(one, line, z, context)));
          release();
          await other;

          expect(ran).toBe(true);
          expect(await one.findOne(LINE, { where: { id: line } } as never)).toMatchObject({ shelf: z });
          const stored = await one.find(SHELF, { where: { id: { $in: [x, y, z] } }, orderBy: [{ field: 'id', order: 'asc' }] } as never) as Array<Record<string, any>>;
          expect(stored.map((shelf) => [shelf.id, Number(shelf.total), Number(shelf.lines)])).toEqual([[x, 1, 1], [y, 1, 1], [z, 10, 2]]);
          expect(Number((await one.findOne(REGION, { where: { id: `r${r}` } } as never) as any).grand)).toBe(12);
        });
      }

      if (where !== 'default') return;

      /** `count` parents of two lines each, `a…` and `b…`, and how often one of them is updated from here on. */
      const parents = async (engine: ObjectQL, count: number) => {
        const r = ++round;
        const ids = Array.from({ length: count }, (_, k) => `s${r}_${k}`);
        await engine.insert(REGION, { id: `r${r}` } as never);
        await engine.insert(SHELF, ids.map((id) => ({ id, region: `r${r}` })) as never);
        await engine.insert(LINE, ids.flatMap((id) => ['a', 'b'].map((side) => ({ id: `${side}${id}`, shelf: id, qty: 1 }))) as never);
        const updates = { count: 0 };
        for (const one of engines) one.registerHook('afterUpdate', async (ctx: any) => { if (ids.includes(String(ctx.input.id))) updates.count += 1; }, { object: SHELF });
        return { ids, updates };
      };
      /** Each line stored again as it is, as one batch. */
      const again = (engine: ObjectQL, ids: string[], context?: unknown) => engine.deferSummaryRecompute(async () => {
        for (const id of ids) await engine.update(LINE, { id, qty: 1 }, { context } as never);
      });

      it('[#46412] a pool of one connection: a save that moves no total does not wait for itself', async () => {
        // SQLite's own pool is one connection.
        const engine = cell.id === 'sqlite' ? engines[0]! : await boot({ pool: { min: 0, max: 1 } });
        if (cell.id !== 'sqlite') engines.push(engine);
        try {
          const { ids, updates } = await parents(engine, 12);
          await engine.update(LINE, { id: `a${ids[0]}`, qty: 1 }, {} as never);
          await again(engine, ids.map((id) => `a${id}`));
          await engine.update(LINE, { qty: 1 } as never, { where: { shelf: { $in: ids } }, multi: true } as never);
          await engine.transaction(async (context: any) => {
            await engine.update(LINE, { id: `a${ids[0]}`, qty: 1 }, { context } as never);
            await again(engine, ids.map((id) => `b${id}`), context);
          });
          expect(updates.count).toBe(0);
          await engine.update(LINE, { id: `a${ids[0]}`, qty: 4 }, {} as never);
          expect(updates.count).toBe(1);
        } finally {
          if (cell.id !== 'sqlite') await engines.pop()!.destroy();
        }
      });

      it('[#46412] a save sent again after ERR_SUMMARY_RECOMPUTE repairs the record above, whose total is wrong beside a right one', async () => {
        const engine = engines[0]!;
        const { ids: [id], updates } = await parents(engine, 1);
        const region = `r${round}`;
        let cap = 5;
        engine.registerHook('beforeUpdate', async (ctx: any) => { if (ctx.input.id === region && Number(ctx.input.data.grand) > cap) throw new Error('over the cap'); }, { object: REGION });
        const stored = async () => [
          Number((await engine.findOne(SHELF, { where: { id } } as never) as any).total),
          Number((await engine.findOne(REGION, { where: { id: region } } as never) as any).grand),
        ];
        const save = (context?: unknown) => engine.update(LINE, { id: `a${id}`, qty: 30 }, { context } as never);
        await expect(save()).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
        await expect(save()).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE' });
        expect(await stored()).toEqual([31, 2]);
        cap = 100;
        await save();
        expect(await stored()).toEqual([31, 31]);
        expect(updates.count).toBe(1);
      });

      // One engine holds the one connection of SQLite, so nothing can overlap there.
      if (cell.id === 'sqlite') return;

      it('[#46412] two batches over the same parents in opposite order do not lock each other out', async () => {
        const [one, two] = engines as [ObjectQL, ObjectQL];
        const { ids, updates } = await parents(one, 8);
        for (let i = 0; i < ROUNDS; i++) {
          await Promise.all([again(one, ids.map((id) => `a${id}`)), again(two, [...ids].reverse().map((id) => `b${id}`))]);
        }
        expect(updates.count).toBe(0);
        const shelves = await one.find(SHELF, { where: { id: { $in: ids } } } as never) as Array<Record<string, any>>;
        expect(shelves.map((shelf) => [Number(shelf.total), Number(shelf.lines)])).toEqual(ids.map(() => [2, 2]));
      });

      it('[#46412] the check of the record above does not wait for a save that holds it, and leaves that save its total', async () => {
        const [one, two] = engines as [ObjectQL, ObjectQL];
        const { ids: [left, moved] } = await parents(one, 2);
        const region = `r${round}`;
        await one.transaction(async (context: any) => {
          await one.update(LINE, { id: `a${moved}`, qty: 9 }, { context } as never);
          await two.update(LINE, { id: `a${left}`, qty: 1 }, {} as never);
        });
        expect(Number((await one.findOne(REGION, { where: { id: region } } as never) as any).grand)).toBe(12);
      });

      const RAISE: ReadonlyArray<[string, (engine: ObjectQL, id: string, context: unknown) => Promise<unknown>]> = [
        ['by id', (engine, id, context) => engine.update(LINE, { id, qty: 7 }, { context } as never)],
        ['by a condition', (engine, id, context) => engine.update(LINE, { qty: 7 } as never, { where: { id }, multi: true, context } as never)],
      ];
      const settledWithin = (running: Promise<unknown>, ms: number) => Promise.race([running, new Promise((resolve) => setTimeout(resolve, ms))]);
      for (const [how, raise] of RAISE) for (const first of ['the save that moves it', 'the save that does not'] as const) for (const second of ['on its own', 'in a transaction'] as const) {
        it(`a total one save leaves unmoved (${how}), ${first} is open and the other runs ${second}`, async () => {
          const bin = `b${++round}`;
          const [one, two] = engines as [ObjectQL, ObjectQL];
          await one.insert(BIN, { id: bin } as never);
          await one.insert(LINE, [{ id: `${bin}l`, bin, qty: 3 }, { id: `${bin}m`, bin, qty: 5 }] as never);
          const moves = (engine: ObjectQL, context?: unknown) => engine.delete(LINE, { where: { id: `${bin}l` }, context } as never);
          const leaves = (engine: ObjectQL, context?: unknown) => raise(engine, `${bin}m`, context);
          const [open, beside] = first === 'the save that moves it' ? [moves, leaves] : [leaves, moves];

          let running: Promise<unknown> = Promise.resolve();
          await one.transaction(async (context: any) => {
            await open(one, context);
            running = second === 'on its own' ? beside(two) : two.transaction((inner: any) => beside(two, inner));
            running.catch(() => {});
            // It ends without this one, or it waits for it. Both are given the time.
            await settledWithin(running, 400);
          });
          await running;
          expect(await one.findOne(BIN, { where: { id: bin } } as never)).toMatchObject({ low: 7 });
        });
      }
    },
  );
}
