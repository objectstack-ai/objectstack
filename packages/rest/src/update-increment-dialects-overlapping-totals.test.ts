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
  {
    name: LINE, label: 'Line',
    fields: {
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
      const boot = async (): Promise<ObjectQL> => {
        const engine = new ObjectQL();
        const own = new SqlDriver(config as any);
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
    },
  );
}
