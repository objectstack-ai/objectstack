// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0158 L1, U7 R2] `recomputeBaseQuantities`, the run behind
// `os migrate recompute-base-quantities`, on the real SQL drivers with the
// platform's own `sys_unit`: rows written before the declaration existed, then
// a changed ratio. What only a database shows is here: a stored decimal a
// driver answers as text (PostgreSQL) must read as the number it is, or every
// run would rewrite every row. The reasons, the counts and the audit entry are
// packages/objectql's `base-quantity-recompute.test.ts`.
//
// Cells: better-sqlite3 and sqlite-wasm always run; PostgreSQL runs where
// `OS_TEST_POSTGRES_URL` is set and is a named skip otherwise. The Postgres
// cell owns one schema, named from this file, created before and dropped after.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ObjectQL, baseQuantityRecomputeComplete, recomputeBaseQuantities } from '@objectstack/objectql';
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
const LINE = 'bq_recompute_line';

const line = (declared: boolean) => ({
  name: LINE,
  label: 'Line',
  fields: {
    quantity: { name: 'quantity', type: 'number' as const, scale: 5, ...(declared ? { unitConfig: {
      unitMode: 'record', unitField: 'unit_code',
      baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
    } } : {}) },
    unit_code: { name: 'unit_code', type: 'text' as const },
    units_per_pack: { name: 'units_per_pack', type: 'number' as const, scale: 5 },
    base_quantity: { name: 'base_quantity', type: 'number' as const, scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
    base_factor: { name: 'base_factor', type: 'number' as const, scale: 12, readonly: true },
  },
});

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(
    `the explicit recompute of base quantities — ${cell.id}${cell.url ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let driver: SqlDriver;
      let engine: ObjectQL;
      const app = (declared: boolean) => engine.registerApp({
        id: 'com.objectstack.dogfood.base-quantity-recompute', name: 'Base quantity recompute',
        version: '1.0.0', type: 'plugin', scope: 'system', objects: [SysUnit, line(declared)],
      } as never);

      beforeAll(async () => {
        driver = await cell.make();
        engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        app(false);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
      });

      afterAll(async () => {
        await engine?.destroy();
        await cell.teardown();
      });

      const run = (apply = false) => recomputeBaseQuantities(engine as never, { info() {}, warn() {} }, { object: LINE, apply });
      async function stored(): Promise<Record<string, unknown[]>> {
        const rows = await engine.find(LINE, { context: SYS.context } as never) as Array<Record<string, unknown>>;
        const read = (value: unknown) => (value === null || value === undefined ? null : Number(value));
        return Object.fromEntries(rows.map((r) => [r.id, [read(r.base_quantity), read(r.base_factor)]]));
      }

      it('fills the rows stored before the declaration, then follows a changed ratio, and each time finishes', async () => {
        const unit = await engine.insert('sys_unit', { code: 'JIN1', label: 'Jin', dimension: 'mass', ratio: 0.123456789012 }, SYS);
        await engine.insert(LINE, [
          { id: 'gram', quantity: 1500, unit_code: 'GRM' },
          { id: 'jin', quantity: 1000, unit_code: 'JIN1' },
          { id: 'drum', quantity: 1.5, unit_code: 'XDR', units_per_pack: 180 },
          { id: 'open', quantity: 1, unit_code: 'XDR' },
          { id: 'blank' },
        ] as never, SYS);
        expect(await stored()).toMatchObject({ gram: [null, null], drum: [null, null] });

        const stamps = async () => (await engine.find(LINE, { context: SYS.context } as never) as Array<Record<string, unknown>>)
          .map((r) => [r.id, String(r.updated_at)]).sort();
        const written = await stamps();
        app(true);
        const preview = await run();
        expect(preview).toMatchObject({ scannedRecords: 5, unchanged: 1, changed: 3, neverConverted: 3, written: 0, skips: [{ recordId: 'open', reason: 'factor_missing' }] });
        expect(await stored()).toMatchObject({ gram: [null, null], drum: [null, null] });
        expect(await run(true)).toMatchObject({ changed: 3, written: 3, failures: [] });
        expect(await stored()).toEqual({
          gram: [1.5, 0.001], jin: [123.457, 0.123456789012], drum: [270, 180], open: [null, null], blank: [null, null],
        });

        expect(await stamps()).toEqual(written);

        await engine.update(LINE, { id: 'open', units_per_pack: 200 }, SYS as never);
        const clean = await run(true);
        expect(clean).toMatchObject({ unchanged: 5, changed: 0, written: 0 });
        expect(baseQuantityRecomputeComplete(clean)).toBe(true);

        await engine.update('sys_unit', { id: unit.id, ratio: 0.5 }, SYS as never);
        expect((await stored()).jin).toEqual([123.457, 0.123456789012]);
        expect(await run()).toMatchObject({ changed: 1, neverConverted: 0 });
        expect(await run(true)).toMatchObject({ written: 1 });
        expect(await stored()).toMatchObject({ jin: [500, 0.5], gram: [1.5, 0.001] });
        expect(await run(true)).toMatchObject({ changed: 0, written: 0 });
      });
    },
  );
}
