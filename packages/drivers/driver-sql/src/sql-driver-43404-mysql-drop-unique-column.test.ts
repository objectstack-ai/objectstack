// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43404 — `os migrate apply --allow-destructive` finishes on MySQL when a
 * removed field sits under a UNIQUE index.
 *
 * MySQL refuses to drop a column a generated column reads, and the driver
 * carries a UNIQUE index too wide for a MySQL key on exactly such a column (the
 * hash shadow). It also keeps a multi-column UNIQUE index minus the dropped
 * column, a narrower constraint nobody declared. Both are read here from the
 * PHYSICAL catalog after an apply, never from the differ's report on itself.
 *
 * The PostgreSQL cell pins the end state the MySQL one must match.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { hashShadowColumnFor, type ManagedDriftEntry } from './schema-drift.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

/** Too wide for a MySQL key, so a UNIQUE index over it is carried by a hash shadow. */
const WIDE = { type: 'text' };
const NARROW = { type: 'text', maxLength: 50 };

type Spec = { fields: Record<string, any>; indexes?: any[] };

const opName = (d: ManagedDriftEntry) => `${d.op.type} ${(d.op as any).indexName ?? (d.op as any).column}`;

/** One table per case: created from `before`, then applied against `after` by a fresh driver. */
function harness(cell: DialectCell) {
  let open: SqlDriver[] = [];
  const connect = async (object: any): Promise<{ driver: SqlDriver; knex: any; logs: string[] }> => {
    const driver = new SqlDriver(cell.config());
    open.push(driver);
    const logs: string[] = [];
    (driver as any).logger = {
      warn: (m: string, e?: unknown) => logs.push(typeof e === 'string' ? `${m} ${e}` : m),
      error: (m: string) => logs.push(m),
      info: () => {},
      debug: () => {},
    };
    await driver.initObjects([object]);
    return { driver, knex: (driver as any).knex, logs };
  };
  return {
    close: async () => {
      for (const d of open) await d.disconnect().catch(() => {});
      open = [];
    },
    create: async (table: string, before: Spec) => (await connect({ name: table, ...before })).knex,
    apply: async (table: string, after: Spec) => {
      const object = { name: table, ...after };
      const { driver, knex, logs } = await connect(object);
      logs.length = 0;
      const drift = (await driver.detectManagedDrift([object])).filter((d) => d.table === table);
      const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: true });
      const columns = Object.keys(await knex(table).columnInfo());
      const indexes = (await (driver as any).introspectIndexes(table)) as Array<{ name: string; columns: string[] }>;
      return { applied: applied.map(opName), skipped: skipped.map(opName), logs, knex, columns, indexes: indexes.map((i) => i.name) };
    },
  };
}

const REMOVED = { keep: WIDE, qa_u: WIDE, qa_x: WIDE };
const KEPT: Spec = { fields: { keep: WIDE } };

declareDialectCell(MYSQL_CELL, 'drop a column under a UNIQUE index (#43404)', (cell) => {
  describe('one apply removes the column and what the driver built on it', () => {
    const h = harness(cell);
    afterEach(h.close);

    it.each([
      ['an index with its own name', 'os43404_own', { name: 'os43404_own_u', fields: ['qa_u'], unique: true }],
      ['an index with a generated name', 'os43404_gen', { fields: ['qa_u'], unique: true }],
      ['a two-column index', 'os43404_two', { name: 'os43404_two_u', fields: ['qa_u', 'keep'], unique: true }],
      [
        'an index name so long the hash column name is shortened',
        'os43404_long',
        { name: 'os43404_a_declared_unique_index_name_close_to_the_limit_uq', fields: ['qa_u'], unique: true },
      ],
    ])('%s', async (_what, table, index) => {
      const knex = await h.create(table, { fields: REMOVED, indexes: [index] });
      const before = Object.keys(await knex(table).columnInfo());
      const shadow = before.find((c) => c.endsWith('__hash'));
      expect(shadow, 'the index must really be carried by a hash column').toBeTruthy();

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual([]);
      expect(after.applied).toEqual(expect.arrayContaining(['drop_column qa_u', 'drop_column qa_x']));
      expect(after.columns).toContain('keep');
      for (const gone of ['qa_u', 'qa_x', shadow]) expect(after.columns).not.toContain(gone);
      expect(after.indexes.filter((i) => /_u$|_uq$|^uniq_/.test(i))).toEqual([]);
    }, LIVE_CELL_TIMEOUT_MS);

    it('an organization-scoped index, whose digest folds a NULL organization', async () => {
      const table = 'os43404_org';
      const org = { ...REMOVED, organization_id: { type: 'text', maxLength: 64 } };
      const knex = await h.create(table, { fields: org, indexes: [{ name: `${table}_u`, fields: ['qa_u'], unique: 'organization' }] });
      expect(Object.keys(await knex(table).columnInfo())).toContain(hashShadowColumnFor(`${table}_u`));

      const after = await h.apply(table, { fields: { keep: WIDE, organization_id: org.organization_id } });

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.columns).not.toContain(hashShadowColumnFor(`${table}_u`));
    }, LIVE_CELL_TIMEOUT_MS);

    it('a digest folding a NULL-safe key part is recognised as the driver\'s', async () => {
      const table = 'os43404_nullsafe';
      const index = `${table}_u`;
      const shadow = hashShadowColumnFor(index);
      const knex = await h.create(table, { fields: REMOVED });
      // The expression the driver emits for a NULL-safe part (ADR-0120 D3).
      await knex.raw(
        'ALTER TABLE ?? ADD COLUMN ?? VARBINARY(32) GENERATED ALWAYS AS '
          + "(UNHEX(SHA2(CONCAT(COALESCE(`keep`, '__global__'), 0x1f, `qa_u`), 256))) STORED, ADD UNIQUE KEY ?? (??)",
        [table, shadow, index, shadow],
      );

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.columns).not.toContain(shadow);
    }, LIVE_CELL_TIMEOUT_MS);

    it('a hash column an interrupted run left with no index', async () => {
      const table = 'os43404_left';
      const knex = await h.create(table, { fields: REMOVED, indexes: [{ name: `${table}_u`, fields: ['qa_u'], unique: true }] });
      await knex.raw('ALTER TABLE ?? DROP INDEX ??', [table, `${table}_u`]);

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.columns).not.toContain(hashShadowColumnFor(`${table}_u`));
    }, LIVE_CELL_TIMEOUT_MS);

    it('a plain index with a generated name is reported applied, not skipped', async () => {
      const table = 'os43404_plain';
      await h.create(table, { fields: { keep: WIDE, qa_u: NARROW }, indexes: [{ fields: ['qa_u'], unique: true }] });

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual([]);
      expect(after.applied).toEqual(expect.arrayContaining(['drop_column qa_u', `drop_index uniq_${table}_qa_u`]));
    }, LIVE_CELL_TIMEOUT_MS);
  });

  describe('a multi-column UNIQUE index goes with its column, never narrowed', () => {
    const h = harness(cell);
    afterEach(h.close);

    it('rows that differ only in the dropped column survive, and more may follow', async () => {
      const table = 'os43404_comp';
      const knex = await h.create(table, {
        fields: { a: NARROW, qa_u: NARROW },
        indexes: [{ name: `${table}_u`, fields: ['a', 'qa_u'], unique: true }],
      });
      await knex(table).insert([{ id: '1', a: 'x', qa_u: '1' }, { id: '2', a: 'x', qa_u: '2' }]);

      const after = await h.apply(table, { fields: { a: NARROW } });

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.indexes).not.toContain(`${table}_u`);
      await after.knex(table).insert({ id: '3', a: 'x' });
      expect(await after.knex(table).where({ a: 'x' })).toHaveLength(3);
    }, LIVE_CELL_TIMEOUT_MS);
  });

  describe('an index metadata still declares, over fewer columns', () => {
    const h = harness(cell);
    afterEach(h.close);
    const spec = (table: string, columns: string[], fields: Record<string, any>): Spec => ({
      fields,
      indexes: [{ name: `${table}_u`, fields: columns, unique: true }],
    });

    it('is rebuilt first, and still enforced after the column goes', async () => {
      const table = 'os43404_redecl';
      await h.create(table, spec(table, ['qa_u', 'keep'], REMOVED));

      const after = await h.apply(table, spec(table, ['keep'], KEPT.fields));

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.indexes).toContain(`${table}_u`);
      await after.knex(table).insert({ id: '1', keep: 'same' });
      await expect(after.knex(table).insert({ id: '2', keep: 'same' })).rejects.toMatchObject({ errno: 1062 });
    }, LIVE_CELL_TIMEOUT_MS);

    it.each([
      ['on a hash column', 'os43404_held', WIDE],
      ['plain', 'os43404_heldplain', NARROW],
    ])('is kept when its rebuild is refused, and only its own column stays: %s', async (_what, table, type) => {
      await h.create(table, spec(table, ['qa_u', 'keep'], { keep: type, qa_u: type, qa_x: type }));
      const object = { name: table, ...spec(table, ['keep'], { keep: type }) };
      const driver = new SqlDriver(cell.config());
      try {
        await driver.initObjects([object]);
        const drift = (await driver.detectManagedDrift([object])).filter((d) => d.table === table);
        expect(drift.map(opName)).toContain(`recreate_index ${table}_u`);
        const real = (driver as any).applyIndexDriftOp.bind(driver);
        (driver as any).applyIndexDriftOp = async (op: any) => (op.type === 'recreate_index' ? false : real(op));

        const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: true });

        expect(skipped.map(opName).sort()).toEqual(['drop_column qa_u', `recreate_index ${table}_u`]);
        expect(applied.map(opName)).toContain('drop_column qa_x');
        const indexes = await (driver as any).introspectIndexes(table);
        expect(indexes.map((i: any) => i.name)).toContain(`${table}_u`);
        expect(Object.keys(await (driver as any).knex(table).columnInfo())).toContain('qa_u');
      } finally {
        await driver.disconnect().catch(() => {});
      }
    }, LIVE_CELL_TIMEOUT_MS);
  });

  describe('a generated column the driver did not make is never dropped on the way', () => {
    const h = harness(cell);
    afterEach(h.close);

    it.each([
      ['a name with the shadow suffix, another expression', 'os43404_foreign', 'op__hash', 'INT GENERATED ALWAYS AS (CHAR_LENGTH(`qa_u`)) STORED'],
      ['another hash over the same column', 'os43404_foreign1', 'op__hash', 'VARBINARY(20) GENERATED ALWAYS AS (UNHEX(SHA1(`qa_u`))) STORED'],
    ])('%s', async (_what, table, name, definition) => {
      const knex = await h.create(table, { fields: REMOVED });
      await knex.raw(`ALTER TABLE ?? ADD COLUMN ?? ${definition}`, [table, name]);

      const after = await h.apply(table, KEPT);

      // The refused entry is skipped and its line names the column in the way;
      // the other column of the same table still goes.
      expect(after.skipped).toEqual(['drop_column qa_u']);
      expect(after.applied).toContain('drop_column qa_x');
      expect(after.columns).toEqual(expect.arrayContaining(['qa_u', name]));
      expect(after.logs.some((l) => l.includes(`'${name}'`) && l.includes("'qa_u'"))).toBe(true);
    }, LIVE_CELL_TIMEOUT_MS);

    it('a hash column a second index keys: nothing is dropped, the declared index included', async () => {
      const table = 'os43404_second';
      const shadow = hashShadowColumnFor(`${table}_u`);
      const knex = await h.create(table, { fields: REMOVED, indexes: [{ name: `${table}_u`, fields: ['qa_u'], unique: true }] });
      await knex.raw('ALTER TABLE ?? ADD INDEX ?? (??)', [table, `${table}_hand`, shadow]);

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual(['drop_column qa_u']);
      expect(after.columns).toEqual(expect.arrayContaining(['qa_u', shadow]));
      expect(after.indexes).toEqual(expect.arrayContaining([`${table}_u`, `${table}_hand`]));
    }, LIVE_CELL_TIMEOUT_MS);
  });
});

declareDialectCell(PG_CELL, 'drop a column under a UNIQUE index (#43404)', (cell) => {
  describe('PostgreSQL already ends this way', () => {
    const h = harness(cell);
    afterEach(h.close);

    it.each([
      ['its own name', 'os43404_pg_own', { name: 'os43404_pg_own_u', fields: ['qa_u'], unique: true }],
      ['a generated name', 'os43404_pg_gen', { fields: ['qa_u'], unique: true }],
      ['two columns', 'os43404_pg_comp', { name: 'os43404_pg_comp_u', fields: ['keep', 'qa_u'], unique: true }],
    ])('an index with %s', async (_what, table, index) => {
      await h.create(table, { fields: REMOVED, indexes: [index] });

      const after = await h.apply(table, KEPT);

      expect(after.skipped).toEqual([]);
      expect(after.columns).not.toContain('qa_u');
      expect(after.columns).not.toContain('qa_x');
      expect(after.indexes.filter((i) => /_u$|^uniq_/.test(i))).toEqual([]);
    }, LIVE_CELL_TIMEOUT_MS);

    it('a column the database refuses to drop does not stop the others', async () => {
      const table = 'os43404_pg_refused';
      const knex = await h.create(table, { fields: REMOVED });
      await knex.raw('CREATE VIEW ?? AS SELECT qa_u FROM ??', [`${table}_view`, table]);
      try {
        const after = await h.apply(table, KEPT);
        expect(after.skipped).toEqual(['drop_column qa_u']);
        expect(after.applied).toContain('drop_column qa_x');
        expect(after.columns).toContain('qa_u');
      } finally {
        await knex.raw('DROP VIEW IF EXISTS ??', [`${table}_view`]);
      }
    }, LIVE_CELL_TIMEOUT_MS);
  });
});
