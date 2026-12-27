// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SqlDriver } from '../src/index.js';

/**
 * Managed-schema drift detection + reconcile (#2186).
 *
 * The driver's `initObjects` sync is additive-only. These tests exercise the
 * non-additive paths it could never fix before: detecting divergence, the
 * dev-only loosen auto-reconcile, and the destructive reconcile `os migrate`
 * uses.
 */
describe('SqlDriver managed-schema drift (#2186)', () => {
  let knexInstance: any;

  const makeDriver = (opts: any = {}) => {
    const d = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      ...opts,
    });
    knexInstance = (d as any).knex;
    (d as any).logger = { warn: vi.fn(), info: vi.fn() };
    return d;
  };

  afterEach(async () => {
    await knexInstance?.destroy();
  });

  // Build an "existing DB" table where an optional field's column is NOT NULL
  // (the shape a DB created while the field was `required: true` has — the
  // #2178 repro, re-keyed off `region_code`: the tenant column's
  // nullability is the ownership ceremony's, never drift — pinned below).
  const seedLegacyTable = async (driver: SqlDriver) => {
    await knexInstance.schema.createTable('biz_unit', (t: any) => {
      t.string('id').primary();
      t.timestamp('created_at');
      t.timestamp('updated_at');
      t.string('name').notNullable();
      t.string('region_code').notNullable();
    });
    await knexInstance('biz_unit').insert({ id: '1', name: 'Acme', region_code: 'emea' });
  };

  // Metadata after #2178: the field is now optional.
  const relaxedMeta = [
    {
      name: 'biz_unit',
      fields: {
        name: { type: 'string', required: true },
        region_code: { type: 'string', required: false },
      },
    },
  ];

  describe('detectManagedDrift', () => {
    it('a NOT NULL on the table\'s tenant column is no drift: its nullability is the ownership ceremony\'s (ruling ② A)', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_owned', (t: any) => {
        t.string('id').primary();
        t.timestamp('created_at');
        t.timestamp('updated_at');
        t.string('organization_id').notNullable();
        t.string('note').notNullable();
      });
      await driver.initObjects([
        { name: 'biz_owned', fields: { organization_id: { type: 'string', required: false }, note: { type: 'string', required: false } } },
      ]);
      const drift = (await driver.detectManagedDrift()).filter((d) => d.table === 'biz_owned' && d.kind === 'nullability_mismatch');
      // The ceremony's NOT NULL on organization_id is not reported; the same constraint on any other column still is.
      expect(drift.map((d) => [d.column, d.op.type])).toEqual([['note', 'relax_not_null']]);
    });

    it('flags a NOT NULL column on a non-required optional field as needs_confirm (ADR-0113 — ratify or relax, never auto-applied)', async () => {
      const driver = makeDriver();
      await seedLegacyTable(driver);
      await driver.initObjects(relaxedMeta);

      const drift = await driver.detectManagedDrift();
      const orgDrift = drift.find((d) => d.column === 'region_code');
      expect(orgDrift).toBeDefined();
      expect(orgDrift!.kind).toBe('nullability_mismatch');
      expect(orgDrift!.category).toBe('needs_confirm');
      expect(orgDrift!.op.type).toBe('relax_not_null');
      // The write-gated sibling is SILENT: `name` is required-without-storage
      // over its legacy NOT NULL column — the pre-17 posture after a runtime
      // upgrade; the validator makes the column constraint unreachable.
      expect(drift.find((d) => d.column === 'name')).toBeUndefined();
    });

    it('flags an orphaned physical column as destructive (unmapped_column)', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name');
        t.string('legacy_code'); // not in metadata
      });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string' } } }]);

      const drift = await driver.detectManagedDrift();
      const orphan = drift.find((d) => d.column === 'legacy_code');
      expect(orphan).toBeDefined();
      expect(orphan!.kind).toBe('unmapped_column');
      expect(orphan!.category).toBe('destructive');
      expect(orphan!.op.type).toBe('drop_column');
    });

    describe('the `owning_business_unit_id` column earlier versions added to nearly every table', () => {
      const lookup = { type: 'lookup', reference: 'sys_business_unit' };
      const after = [{ name: 'biz_unit', fields: { name: { type: 'string' } } }];
      /** The table as an earlier version left it: the column nullable, and no index on it. */
      const upgrade = async () => {
        const driver = makeDriver();
        await driver.initObjects(after);
        await knexInstance.schema.alterTable('biz_unit', (t: any) => t.string('owning_business_unit_id'));
        await knexInstance('biz_unit').insert({ id: '1', name: 'Acme', owning_business_unit_id: 'bu_1' });
        return driver;
      };

      it('is left out of the report after the upgrade, and stays with its values', async () => {
        const driver = await upgrade();
        const warn = (driver as any).logger.warn as ReturnType<typeof vi.fn>;
        warn.mockClear();
        await driver.initObjects(after);
        expect(await driver.detectManagedDrift()).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
        await knexInstance('biz_unit').insert({ id: '2', name: 'Beta' });
        expect(await knexInstance('biz_unit').select('id', 'owning_business_unit_id').orderBy('id')).toEqual([
          { id: '1', owning_business_unit_id: 'bu_1' },
          { id: '2', owning_business_unit_id: null },
        ]);
      });

      it('an app that declares a field of that name takes the column over, values included', async () => {
        const driver = await upgrade();
        await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string' }, owning_business_unit_id: lookup } }]);
        expect((await driver.detectManagedDrift()).filter((d) => d.column === 'owning_business_unit_id')).toEqual([]);
        expect(await driver.find('biz_unit', { where: { owning_business_unit_id: 'bu_1' } } as any)).toMatchObject([
          { id: '1', owning_business_unit_id: 'bu_1' },
        ]);
      });

      it('a NOT NULL column of that name is not the platform\'s, and is still reported', async () => {
        const driver = makeDriver();
        await knexInstance.schema.createTable('biz_unit', (t: any) => {
          t.string('id').primary();
          t.string('name');
          t.string('owning_business_unit_id').notNullable();
        });
        await driver.initObjects(after);
        const drift = await driver.detectManagedDrift();
        expect(drift.map((d) => [d.column, d.op.type])).toContainEqual(['owning_business_unit_id', 'drop_column']);
      });
    });

    it('flags a declared storage.notNull over a nullable column as destructive (tighten) — ADR-0113', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name'); // nullable
      });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string', required: true, storage: { notNull: true } } } }]);

      const drift = await driver.detectManagedDrift();
      const d = drift.find((x) => x.column === 'name');
      expect(d?.category).toBe('destructive');
      expect(d?.op.type).toBe('tighten_not_null');
    });

    it('required WITHOUT storage.notNull over a nullable column is the declared posture — no drift (ADR-0113)', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name'); // nullable — exactly what the declaration asks for
      });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string', required: true } } }]);

      expect(await driver.detectManagedDrift()).toHaveLength(0);
    });

    it('does not flag varchar length on SQLite (no length enforcement)', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name');
      });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string', maxLength: 999 } } }]);
      const drift = await driver.detectManagedDrift();
      expect(drift.filter((d) => d.kind === 'type_mismatch')).toHaveLength(0);
    });

    it('reports no drift when metadata and physical schema agree', async () => {
      const driver = makeDriver();
      await driver.initObjects(relaxedMeta); // fresh table, built to spec
      const drift = await driver.detectManagedDrift();
      expect(drift).toHaveLength(0);
    });
  });

  describe("dev auto-reconcile (autoMigrate: 'safe')", () => {
    it('does NOT auto-relax a stray NOT NULL — needs_confirm survives dev auto-reconcile (ADR-0113, supersedes the #2178 self-heal)', async () => {
      // Pre-ADR-0113 this scenario self-healed: relax_not_null was `safe`, so
      // dev auto-reconcile silently stripped the constraint. That silence cuts
      // both ways — the same auto-relax would strip a constraint an operator
      // added deliberately. The relax is now `needs_confirm`: reported loudly,
      // applied only on purpose (ratify with `storage.notNull` or run the
      // migrate apply). Data is untouched either way.
      const driver = makeDriver({ autoMigrate: 'safe' });
      await seedLegacyTable(driver);

      await driver.initObjects(relaxedMeta); // simulates restart after pull+rebuild

      // The column is NOT auto-relaxed...
      const info = await knexInstance('biz_unit').columnInfo();
      expect(info.region_code.nullable).toBe(false);

      // ...the pre-existing row is untouched...
      const rows = await knexInstance('biz_unit').select('*');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: '1', name: 'Acme', region_code: 'emea' });

      // ...and the divergence is reported for a human decision.
      const drift = await driver.detectManagedDrift();
      const d = drift.find((x) => x.column === 'region_code');
      expect(d?.category).toBe('needs_confirm');
      expect(d?.op.type).toBe('relax_not_null');
    });

    it('does NOT auto-apply destructive drift (orphan column kept; warned instead)', async () => {
      const driver = makeDriver({ autoMigrate: 'safe' });
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name');
        t.string('legacy_code');
      });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string' } } }]);

      const info = await knexInstance('biz_unit').columnInfo();
      expect(info).toHaveProperty('legacy_code'); // not dropped
      // P1 acceptance: boot logs a clear, actionable warning per divergence.
      const warn = (driver as any).logger.warn as ReturnType<typeof vi.fn>;
      expect(warn).toHaveBeenCalled();
      const warnedDrift = warn.mock.calls.map((c: any[]) => String(c[0])).join('\n');
      expect(warnedDrift).toMatch(/os migrate/);
    });

    // The production guard is pinned with a `safe` drift — the only category
    // auto-reconcile applies — so the guard is the sole reason it stays put:
    // a pre-#4560 build wrote the `current_user` token as the column DEFAULT,
    // and `drop_column_default` removes it. The control below proves the same
    // boot applies it outside production.
    const PRODUCTION_GUARD_WARNING = "[schema-drift] autoMigrate='safe' is ignored under NODE_ENV=production";
    const seedTokenDefaultTable = async () => {
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.timestamp('created_at');
        t.timestamp('updated_at');
        t.string('owner').defaultTo('current_user');
      });
    };
    const tokenDefaultMeta = [{ name: 'biz_unit', fields: { owner: { type: 'string', defaultValue: 'current_user' } } }];
    const warned = (driver: SqlDriver): string =>
      ((driver as any).logger.warn as ReturnType<typeof vi.fn>).mock.calls.map((c: any[]) => String(c[0])).join('\n');

    it('applies the safe drop_column_default drift outside production (control for the guard below)', async () => {
      const prev = process.env.NODE_ENV;
      process.env.NODE_ENV = 'development';
      try {
        const driver = makeDriver({ autoMigrate: 'safe' });
        await seedTokenDefaultTable();
        await driver.initObjects(tokenDefaultMeta);

        const info = await knexInstance('biz_unit').columnInfo();
        expect(info.owner.defaultValue ?? null).toBeNull();
        expect(await driver.detectManagedDrift()).toHaveLength(0);
        expect(warned(driver)).not.toContain(PRODUCTION_GUARD_WARNING);
      } finally {
        process.env.NODE_ENV = prev;
      }
    });

    it('is force-disabled under NODE_ENV=production (warns, does not alter)', async () => {
      const prev = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const driver = makeDriver({ autoMigrate: 'safe' });
        await seedTokenDefaultTable();
        await driver.initObjects(tokenDefaultMeta);

        // Unchanged: the token DEFAULT the control above sees removed is still there...
        const info = await knexInstance('biz_unit').columnInfo();
        expect(String(info.owner.defaultValue)).toContain('current_user');
        // ...the drift is still the `safe` one auto-reconcile would have applied...
        const d = (await driver.detectManagedDrift()).find((x) => x.column === 'owner');
        expect(d?.category).toBe('safe');
        expect(d?.op.type).toBe('drop_column_default');
        // ...and the boot said why.
        expect(warned(driver)).toContain(PRODUCTION_GUARD_WARNING);
      } finally {
        process.env.NODE_ENV = prev;
      }
    });
  });

  describe('in-place ALTER SQL (Postgres / MySQL)', () => {
    // No live PG/MySQL in CI — assert the generated DDL by spying on knex.raw.
    const opFor = (type: string): any => ({
      kind: 'x', table: 'biz_unit', column: 'region_code', severity: 'warning',
      category: 'safe', message: 'm', op: { type, table: 'biz_unit', column: 'region_code', to: 120 },
    });

    const spyDriver = (client: string, columnInfo?: any, catalog?: Record<string, unknown>) => {
      const d = new SqlDriver({ client, connection: { host: 'x', database: 'y', user: 'u' } } as any);
      knexInstance = (d as any).knex;
      (d as any).logger = { warn: vi.fn(), info: vi.fn() };
      const calls: string[] = [];
      (d as any).knex = Object.assign(
        (_t: string) => ({ columnInfo: async () => columnInfo ?? {} }),
        {
          raw: vi.fn(async (sql: string) => {
            // [#37333] The MySQL arms read the column from information_schema
            // (one row, mysql2's `[rows, fields]` answer) and restate it whole.
            if (/information_schema\.COLUMNS/.test(sql)) return [catalog ? [catalog] : [], []];
            calls.push(sql);
            return {};
          }),
        },
      );
      return { d, calls };
    };

    it('Postgres emits standard ALTER COLUMN statements', async () => {
      const { d, calls } = spyDriver('pg');
      expect(await (d as any).applyDriftOpInPlace(opFor('relax_not_null').op)).toBe(true);
      expect(await (d as any).applyDriftOpInPlace(opFor('tighten_not_null').op)).toBe(true);
      expect(await (d as any).applyDriftOpInPlace(opFor('widen_varchar').op)).toBe(true);
      expect(await (d as any).applyDriftOpInPlace(opFor('drop_column').op)).toBe(true);
      expect(calls[0]).toMatch(/ALTER COLUMN \?\? DROP NOT NULL/);
      expect(calls[1]).toMatch(/ALTER COLUMN \?\? SET NOT NULL/);
      expect(calls[2]).toMatch(/TYPE varchar\(120\)/);
      expect(calls[3]).toMatch(/DROP COLUMN/);
    });

    it('MySQL MODIFY reconstructs char length so a nullability change keeps it', async () => {
      const { d, calls } = spyDriver('mysql2', undefined, { dt: 'varchar', ct: 'varchar(255)', nl: 'NO', dv: null, ex: '', cs: null, co: null, cm: '' });
      expect(await (d as any).applyDriftOpInPlace(opFor('relax_not_null').op)).toBe(true);
      expect(calls[0]).toMatch(/MODIFY \?\? varchar\(255\) NULL/);
    });
  });

  describe('applyMigrationEntries (os migrate apply core)', () => {
    it('relaxes NOT NULL without allowDestructive', async () => {
      const driver = makeDriver();
      await seedLegacyTable(driver);
      await driver.initObjects(relaxedMeta);

      const drift = await driver.detectManagedDrift();
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(applied.some((d) => d.op.type === 'relax_not_null')).toBe(true);
      expect(skipped).toHaveLength(0);
      expect((await knexInstance('biz_unit').columnInfo()).region_code.nullable).toBe(true);
    });

    it('skips destructive drops unless allowDestructive, then drops with it', async () => {
      const driver = makeDriver();
      await knexInstance.schema.createTable('biz_unit', (t: any) => {
        t.string('id').primary();
        t.string('name');
        t.string('legacy_code');
      });
      await knexInstance('biz_unit').insert({ id: '1', name: 'Acme', legacy_code: 'x' });
      await driver.initObjects([{ name: 'biz_unit', fields: { name: { type: 'string' } } }]);

      const drift = await driver.detectManagedDrift();

      // Without the flag: orphan is skipped, column kept.
      const r1 = await driver.applyMigrationEntries(drift, { allowDestructive: false });
      expect(r1.skipped.some((d) => d.op.type === 'drop_column')).toBe(true);
      expect(await knexInstance('biz_unit').columnInfo()).toHaveProperty('legacy_code');

      // With the flag: orphan dropped, data preserved.
      const r2 = await driver.applyMigrationEntries(drift, { allowDestructive: true });
      expect(r2.applied.some((d) => d.op.type === 'drop_column')).toBe(true);
      const info = await knexInstance('biz_unit').columnInfo();
      expect(info).not.toHaveProperty('legacy_code');
      const rows = await knexInstance('biz_unit').select('*');
      expect(rows[0]).toMatchObject({ id: '1', name: 'Acme' });
    });
  });
});
