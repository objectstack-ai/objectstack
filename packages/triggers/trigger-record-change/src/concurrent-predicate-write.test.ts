// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44389] A conditional write is the lock an app has: of several callers that
 * run `update({ is_low: true }, { where: { …, is_low: false }, multi: true })`,
 * one changes the row. The record-change flow started for the losers too, once
 * per row they had READ, so two servers sent every notice twice.
 *
 * Two engines on one database, the real trigger, the real SQL driver. SQLite
 * runs everywhere, both engines over the one connection. The PostgreSQL and
 * MySQL cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and
 * are named skips otherwise; no CI job sets them for this file. CI measures the
 * lock itself on both servers, in driver-sql's `sql-driver-34373-lock-rows.test.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';

const STOCK = 'os44389_stock';
/** A record with cascade-deleted lines: its predicate delete walks them first and deletes by id. */
const BATCH = 'os44389_batch';
const BATCH_LINE = 'os44389_batch_line';
const silent = { info() {}, warn() {}, debug() {}, error() {} };
const SYS = { isSystem: true } as const;

type Config = ConstructorParameters<typeof SqlDriver>[0];
const CELLS: Array<{ label: string; env?: string; config: () => Config | null }> = [
  { label: 'SQLite', config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL, pool: { min: 0, max: 10 } } : null),
  },
  {
    label: 'MySQL', env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL, pool: { min: 0, max: 10 } } : null),
  },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe(`[#44389] one change starts the flow once — ${cell.label}`, { timeout: 60_000 }, () => {
    if (!config) {
      it.skip(`set ${cell.env} to run this cell`, () => {});
      return;
    }
    const drivers: SqlDriver[] = [];
    const servers: ObjectQL[] = [];
    /** Every flow start, as `event:id`, from both servers. */
    const starts: string[] = [];
    /** Runs once, between a server's read of the rows and its statement. */
    let between: (() => Promise<unknown>) | undefined;

    const connect = async () => {
      const driver = new SqlDriver(config);
      await driver.connect();
      drivers.push(driver);
      return driver;
    };
    const server = async (driver: SqlDriver) => {
      const engine = new ObjectQL({ logger: silent } as never);
      engine.registerDriver(driver as never, true);
      engine.registry.registerObject({
        name: STOCK, label: 'Stock', tenancy: { enabled: false },
        fields: { bin: { type: 'number', label: 'Bin' }, is_low: { type: 'boolean', label: 'Low' } },
      } as never, 'com.objectstack.qa.os44389');
      engine.registry.registerObject({
        name: BATCH, label: 'Batch', tenancy: { enabled: false }, fields: { is_low: { type: 'boolean', label: 'Low' } },
      } as never, 'com.objectstack.qa.os44389');
      engine.registry.registerObject({
        name: BATCH_LINE, label: 'Batch Line', tenancy: { enabled: false },
        fields: { batch: { type: 'lookup', label: 'Batch', reference: BATCH, deleteBehavior: 'cascade' } },
      } as never, 'com.objectstack.qa.os44389');
      await engine.syncSchemas();
      const pause = async () => { const run = between; between = undefined; await run?.(); };
      engine.registerHook('beforeUpdate', pause, { object: STOCK });
      engine.registerHook('beforeDelete', pause, { object: [STOCK, BATCH] });
      const trigger = new RecordChangeTrigger(engine as unknown as RecordChangeDataEngine, silent);
      for (const event of ['record-after-update', 'record-after-delete']) {
        trigger.start({ flowName: event, object: STOCK, event }, async (ctx: AutomationContext) => {
          starts.push(`${event}:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
        });
      }
      trigger.start({ flowName: 'batch', object: BATCH, event: 'record-after-delete' }, async (ctx: AutomationContext) => {
        starts.push(`batch:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
      });
      trigger.start({ flowName: 'line', object: BATCH_LINE, event: 'record-after-delete' }, async (ctx: AutomationContext) => {
        starts.push(`line:${String((ctx.record as { id?: unknown } | undefined)?.id)}`);
      });
      servers.push(engine);
    };
    const seed = async (count: number) => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      await knex(STOCK).del();
      for (let i = 0; i < count; i += 200) {
        await knex(STOCK).insert(Array.from({ length: Math.min(200, count - i) }, (_, j) => ({ id: id(i + j), bin: i + j, is_low: false })));
      }
      starts.length = 0;
    };
    const id = (n: number) => `s${String(n).padStart(4, '0')}`;
    const write = async (engine: ObjectQL, verb: 'update' | 'delete', where: Record<string, unknown>, context: object = SYS) => Number(
      verb === 'update'
        ? await engine.update(STOCK, { is_low: true }, { where, multi: true, context } as never)
        : await engine.delete(STOCK, { where, multi: true, context } as never),
    );
    const total = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
    const once = (verb: string, count: number) => Array.from({ length: count }, (_, i) => `record-after-${verb}:${id(i)}`);

    beforeAll(async () => {
      const first = await connect();
      for (const table of [BATCH_LINE, BATCH, STOCK]) await (first as unknown as { knex: any }).knex.schema.dropTableIfExists(table);
      await server(first);
      await server(cell.env ? await connect() : first);
    });
    beforeEach(() => { between = undefined; });
    afterAll(async () => {
      for (const table of [BATCH_LINE, BATCH, STOCK]) await (drivers[0] as unknown as { knex: any }).knex.schema.dropTableIfExists(table);
      for (const driver of drivers) await driver.disconnect();
    });

    for (const verb of ['update', 'delete'] as const) {
      it(`${verb}: two servers, one row per call`, async () => {
        await seed(60);
        const counts = await Promise.all(Array.from({ length: 60 }, (_, i) => servers.map((s) => write(s, verb, { id: id(i), is_low: false }))).flat());
        expect(total(counts)).toBe(60);
        expect([...starts].sort()).toEqual(once(verb, 60));
      });

      it(`${verb}: two servers, half-overlapping sets`, async () => {
        for (let round = 0; round < 5; round++) {
          await seed(90);
          const counts = await Promise.all([
            write(servers[0]!, verb, { is_low: false, bin: { $lt: 60 } }),
            write(servers[1]!, verb, { is_low: false, bin: { $gte: 30 } }),
          ]);
          expect(total(counts)).toBe(90);
          expect([...starts].sort()).toEqual(once(verb, 90));
        }
      });

      it(`${verb}: rows another writer took after the read start nothing, past the id limit too`, async () => {
        for (const count of [1, 3, 620]) {
          await seed(count);
          between = () => drivers[drivers.length - 1]!.updateMany(STOCK, { object: STOCK, where: { bin: { $lt: 1 } } } as never, { is_low: true });
          expect(await write(servers[0]!, verb, { is_low: false })).toBe(count - 1);
          expect([...starts].sort()).toEqual(once(verb, count).slice(1));
        }
      });

      it(`${verb}: the caller that got 0 starts nothing`, async () => {
        await seed(3);
        between = () => drivers[drivers.length - 1]!.updateMany(STOCK, { object: STOCK } as never, { is_low: true });
        expect(await write(servers[0]!, verb, { is_low: false })).toBe(0);
        expect(starts).toEqual([]);
      });

      it(`${verb}: inside the caller's own transaction`, async () => {
        await seed(3);
        const counts = await Promise.all(servers.map((s) => s.transaction((trx: object) => write(s, verb, { is_low: false }, trx), SYS)));
        expect(total(counts)).toBe(3);
        expect([...starts].sort()).toEqual(once(verb, 3));
      });
    }

    // [#44872] The lines are deleted by a set of ids, inside the unit the parent's
    // delete opens. MySQL must not wait there for the lines of the other parent.
    it.each([40, 200, 450])('two servers delete different records with %i lines each: both are deleted', async (lines) => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      for (let round = 0; round < 6; round++) {
        await knex(BATCH_LINE).del();
        await knex(BATCH).del();
        const batches = Array.from({ length: servers.length * 2 }, (_, i) => `p${i}`);
        await knex(BATCH).insert(batches.map((b) => ({ id: b, is_low: false })));
        const rows = Array.from({ length: lines * batches.length }, (_, i) => ({ id: `l${String(i).padStart(5, '0')}`, batch: batches[i % batches.length] }));
        for (let i = 0; i < rows.length; i += 300) await knex(BATCH_LINE).insert(rows.slice(i, i + 300));
        starts.length = 0;
        const answers = await Promise.allSettled(batches.map((b, i) => servers[i % servers.length]!.delete(BATCH, { where: { id: b }, context: SYS } as never)));
        expect(answers.filter((answer) => answer.status === 'rejected')).toEqual([]);
        expect(await knex(BATCH_LINE).select('id')).toEqual([]);
        expect(starts.filter((start) => start.startsWith('line:')).sort()).toEqual(rows.map((row) => `line:${row.id}`));
      }
    });

    it('a delete that walks a cascade starts nothing for a batch another writer took after the read', async () => {
      const knex = (drivers[0] as unknown as { knex: any }).knex;
      await knex(BATCH).insert(['b1', 'b2', 'b3'].map((b) => ({ id: b, is_low: false })));
      await knex(BATCH_LINE).insert(['b1', 'b2', 'b3'].map((b) => ({ id: `l_${b}`, batch: b })));
      starts.length = 0;
      between = () => drivers[drivers.length - 1]!.updateMany(BATCH, { object: BATCH, where: { id: 'b2' } } as never, { is_low: true });
      expect(Number(await servers[0]!.delete(BATCH, { where: { is_low: false }, multi: true, context: SYS } as never))).toBe(2);
      expect([...starts].sort()).toEqual(['batch:b1', 'batch:b3', 'line:l_b1', 'line:l_b3']);
      expect((await knex(BATCH_LINE).select('id')).map((r: { id: string }) => r.id)).toEqual(['l_b2']);
    });
  });
}
