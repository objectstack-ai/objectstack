// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 U7 R2] The write-time base quantity on the real SQL drivers, with
// the platform's own `sys_unit` object: an organization's ratio is read back
// through each dialect's exact-decimal column, the base quantity and the
// factor are stored and read back through theirs, and `increment` (which the
// in-memory face has no driver for) moves both numbers in one statement. The
// strips, hooks, rules, the preview and the roll-ups are packages/objectql's
// `engine-base-quantity-projection.test.ts`.
//
// Cells: better-sqlite3 and sqlite-wasm always run; PostgreSQL runs where
// `OS_TEST_POSTGRES_URL` is set and is a named skip otherwise. The Postgres
// cell owns one schema, named from this file, created before and dropped after.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysUnit } from '@objectstack/platform-objects/system';
import { installDefaultOrganization, DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';

const LIVE_NAMESPACE = `os_lv_${basename(fileURLToPath(import.meta.url)).replace(/\.test\.ts$/, '').replace(/[^a-z0-9]+/gi, '_')}`;
const PG_URL = process.env.OS_TEST_POSTGRES_URL;

async function adminRaw(config: Record<string, unknown>, statements: string[]): Promise<void> {
  const admin = new SqlDriver(config as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}

interface Cell {
  readonly id: string;
  readonly env: string | null;
  readonly url: string | undefined;
  readonly make: () => Promise<SqlDriver>;
  readonly teardown: () => Promise<void>;
}

const CELLS: readonly Cell[] = [
  {
    id: 'driver-sql (better-sqlite3 :memory:)',
    env: null,
    url: 'sqlite',
    make: async () => new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    teardown: async () => {},
  },
  {
    id: 'driver-sqlite-wasm (:memory:)',
    env: null,
    url: 'sqlite-wasm',
    make: async () => new SqliteWasmDriver({ filename: ':memory:' }),
    teardown: async () => {},
  },
  {
    id: 'driver-sql (pg)',
    env: 'OS_TEST_POSTGRES_URL',
    url: PG_URL,
    make: async () => {
      await adminRaw({ client: 'pg', connection: PG_URL }, [
        `drop schema if exists ${LIVE_NAMESPACE} cascade`,
        `create schema ${LIVE_NAMESPACE}`,
      ]);
      return new SqlDriver({ client: 'pg', connection: PG_URL, searchPath: [LIVE_NAMESPACE] } as never);
    },
    teardown: async () => {
      await adminRaw({ client: 'pg', connection: PG_URL }, [`drop schema if exists ${LIVE_NAMESPACE} cascade`]);
    },
  },
];

const SYS = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } };

const number = (name: string, rest: object = {}) => ({ [name]: { name, type: 'number' as const, ...rest } });
const text = (name: string) => ({ [name]: { name, type: 'text' as const } });
const STOCK_LINE = {
  name: 'bq_stock_line',
  label: 'Stock line',
  fields: {
    ...number('quantity', { scale: 5, unitConfig: {
      unitMode: 'record', unitField: 'unit_code',
      baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
    } }),
    ...text('unit_code'),
    ...number('units_per_pack', { scale: 5 }),
    ...text('base_unit_code'),
    ...number('base_quantity', { scale: 3, readonly: true, unitConfig: { unitMode: 'record', unitField: 'base_unit_code' } }),
    ...number('base_factor', { scale: 12, readonly: true }),
  },
};

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(
    `the write-time base quantity — ${cell.id}${cell.url ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: SqlDriver;
      let engine: ObjectQL;

      beforeAll(async () => {
        driver = await cell.make();
        engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registerApp({
          id: 'com.objectstack.dogfood.base-quantity-projection', name: 'Base quantity projection',
          version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysUnit, STOCK_LINE],
        });
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        // Twelve decimals, the column's scale.
        await engine.insert('sys_unit', { code: 'JIN1', label: 'Jin', dimension: 'mass', ratio: 0.123456789012 }, SYS);
      });

      afterAll(async () => {
        await engine?.destroy();
        await cell.teardown();
      });

      async function read(id: unknown) {
        const row = await engine.findOne('bq_stock_line', { where: { id }, context: SYS.context } as never) as Record<string, unknown>;
        return { quantity: Number(row.quantity), base: Number(row.base_quantity), factor: Number(row.base_factor) };
      }
      async function written(row: Record<string, unknown>) {
        const { id } = await engine.insert('bq_stock_line', row, SYS);
        return { id, ...await read(id) };
      }

      it('converts by the app\'s factor, by the standard ratio and by the organization\'s own', async () => {
        expect(await written({ quantity: 1.5, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' }))
          .toMatchObject({ base: 300, factor: 200 });
        expect(await written({ quantity: 1, unit_code: 'GLL', base_unit_code: 'LTR' }))
          .toMatchObject({ base: 3.785, factor: 3.785411784 });
        expect(await written({ quantity: 1000, unit_code: 'JIN1', base_unit_code: 'KGM' }))
          .toMatchObject({ base: 123.457, factor: 0.123456789012 });
      });

      it('an edit of a row read back from the store sends its unit unchanged and is no change of unit', async () => {
        const { id } = await written({ quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' });
        await engine.update('bq_stock_line', { id, quantity: 2, unit_code: 'XBX' }, SYS as never);
        expect(await read(id)).toEqual({ quantity: 2, base: 400, factor: 200 });
      });

      it('an increment of the quantity or of the app\'s factor converts again; one of a stored result is refused', async () => {
        const { id } = await written({ quantity: 1, unit_code: 'XBX', units_per_pack: 200, base_unit_code: 'H87' });
        const add = (increment: object) => engine.update('bq_stock_line', { id }, { ...SYS, increment } as never);
        await add({ quantity: { by: 2 } });
        expect(await read(id)).toEqual({ quantity: 3, base: 600, factor: 200 });
        await add({ units_per_pack: { by: -100, min: 1 } });
        expect(await read(id)).toEqual({ quantity: 3, base: 300, factor: 100 });
        for (const output of ['base_quantity', 'base_factor']) await expect(add({ [output]: { by: 1 } })).rejects.toThrow(/computed/);
        expect(await read(id)).toEqual({ quantity: 3, base: 300, factor: 100 });
      });
    },
  );
}
