// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43090] A UNIQUE index no metadata declares is named, with the statement
 * that removes it, and is never drift.
 *
 * An index declared under its own `name` keeps that name once the declaration is
 * gone, so the drift report could not tell it from an operator's and passed it
 * over in silence while it refused rows.
 *
 * On every dialect cell, because three facts are per-dialect: what the sync
 * builds (a constraint on PostgreSQL, where an operator's is a plain index; a
 * digest column on MySQL for a long text key), what introspection reads
 * back, and which statement the server accepts. So the statement is RUN here, and
 * the row it was refusing is then accepted.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver, readUndeclaredUniqueIndexes } from './index.js';
import { diffManagedIndexes, undeclaredUniqueIndexes, type PhysicalIndex } from './schema-drift.js';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os43090_item';
const FIELDS = {
  role: { type: 'text', maxLength: 64 },
  code: { type: 'text', maxLength: 64 },
  colour: { type: 'text', maxLength: 64 },
};
const item = (indexes: any[] = [], fields: Record<string, any> = FIELDS) =>
  ({ name: T, tenancy: { enabled: false }, fields, indexes }) as any;

function declareSuite(cell: DialectCell): void {
  describe(`a UNIQUE index no metadata declares: ${cell.label} (#43090)`, () => {
    let driver: SqlDriver;

    /** A process of its own over the same database, holding `obj` as the metadata. */
    const restart = async (obj: any): Promise<void> => {
      await driver.disconnect();
      driver = new SqlDriver(cell.config());
      await driver.initObjects([obj]);
    };

    beforeEach(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${T}`);
    });
    afterEach(async () => {
      await driver.execute(`drop table if exists ${T}`).catch(() => {});
      await driver.disconnect().catch(() => {});
    });

    // An in-memory SQLite cell loses its tables with its connection, so the
    // metadata is replaced on the live driver there and by a restart elsewhere.
    const replaceMetadata = (obj: any): Promise<void> => (cell.id === 'sqlite' ? driver.initObjects([obj]) : restart(obj));

    const twice = async (row: Record<string, unknown>): Promise<void> => {
      await driver.create(T, { id: 'a', ...row });
      await driver.create(T, { id: 'b', ...row });
    };

    it('names one whose declaration is gone; its statement removes it, and the refused row is accepted', async () => {
      await driver.initObjects([item([{ name: 'qa_ix_role', fields: ['role'], unique: 'global' }])]);
      expect(await readUndeclaredUniqueIndexes(driver)).toEqual([]);

      await replaceMetadata(item());
      const found = await readUndeclaredUniqueIndexes(driver);
      expect(found).toEqual([
        { table: T, indexName: 'qa_ix_role', columns: ['role'], definition: 'UNIQUE (role)', dropStatement: expect.any(String) },
      ]);
      // Not drift: nothing for `os migrate apply` to take.
      const drift = await driver.detectManagedDrift();
      expect(JSON.stringify(drift)).not.toContain('qa_ix_role');
      await driver.applyMigrationEntries(drift, { allowDestructive: true });
      await expect(twice({ role: 'x' })).rejects.toThrow();

      if (cell.id === 'pg') expect(found[0]!.dropStatement).toBe(`ALTER TABLE "${T}" DROP CONSTRAINT "qa_ix_role";`);
      await driver.execute(found[0]!.dropStatement!);
      expect(await readUndeclaredUniqueIndexes(driver)).toEqual([]);
      await driver.create(T, { id: 'b', role: 'x' });
    });

    it('names one built on a table that already stood, and its statement removes it too', async () => {
      await driver.initObjects([item()]);
      await replaceMetadata(item([{ name: 'qa_ix_late', fields: ['role', 'code'], unique: 'global' }]));
      await replaceMetadata(item());
      const [found, ...rest] = await readUndeclaredUniqueIndexes(driver);
      expect(rest).toEqual([]);
      expect(found).toMatchObject({ indexName: 'qa_ix_late', definition: 'UNIQUE (role, code)' });
      await driver.execute(found!.dropStatement!);
      await twice({ role: 'x', code: 'y' });
    });

    it("names an operator's, lists no plain index, and leaves a generated name to the drift report", async () => {
      await driver.initObjects([item([{ fields: ['code'], unique: 'global' }])]);
      // Not through `execute()`, which records the index as one the runtime built.
      const knex = driver.getKnex();
      // MySQL keys a TEXT column only by a prefix.
      const key = (column: string): string => (cell.id === 'mysql' ? `${column}(64)` : column);
      await knex.raw(`create unique index my_own_ux on ${T} (${key('role')})`);
      await knex.raw(`create index my_own_ix on ${T} (${key('colour')})`);

      await driver.initObjects([item()]);
      expect((await readUndeclaredUniqueIndexes(driver)).map((i) => i.indexName)).toEqual(['my_own_ux']);
      const drops = (await driver.detectManagedDrift()).filter((d) => d.op.type === 'drop_index');
      expect(drops.map((d) => (d.op as { indexName: string }).indexName)).toEqual([`uniq_${T}_code`]);

      await driver.applyMigrationEntries(drops, { allowDestructive: true });
      const [own, ...rest] = await readUndeclaredUniqueIndexes(driver);
      expect(rest).toEqual([]);
      expect(own!.indexName).toBe('my_own_ux');
      if (cell.id === 'pg') expect(own!.dropStatement).toBe('DROP INDEX "my_own_ux";');
      await driver.execute(own!.dropStatement!);
      await twice({ role: 'x' });
    });

    it('a key over unbounded text names the declared column, and its statement removes it', async () => {
      const body = { ...FIELDS, body: { type: 'textarea' } };
      await driver.initObjects([item([{ name: 'qa_ix_body', fields: ['body'], unique: 'global' }], body)]);
      await replaceMetadata(item([], body));
      const [found] = await readUndeclaredUniqueIndexes(driver);
      expect(found).toMatchObject({ indexName: 'qa_ix_body', columns: ['body'], definition: 'UNIQUE (body)' });
      await driver.execute(found!.dropStatement!);
      await twice({ body: 'long' });
      // No column the driver added for the index is left behind.
      const columns = Object.keys(await driver.getKnex()(T).columnInfo());
      expect(columns.filter((c) => c.startsWith('qa_ix_body'))).toEqual([]);
    });
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'undeclared unique index', declareSuite);

describe('undeclaredUniqueIndexes: which index is listed (#43090)', () => {
  const read = (physical: Partial<PhysicalIndex> & { name: string }, extra: Record<string, unknown> = {}) => {
    const args = {
      table: T, expected: [], legacy: [],
      physical: [{ columns: ['role'], unique: true, primary: false, ...physical } as PhysicalIndex],
      ...extra,
    };
    return { listed: undeclaredUniqueIndexes(args).map((i) => i.name), drift: diffManagedIndexes(args).length };
  };

  it('lists a UNIQUE index with a name of its own, and offers no drift entry for it', () => {
    expect(read({ name: 'own' })).toEqual({ listed: ['own'], drift: 0 });
  });

  it.each([
    ['a primary key', { name: 'own', primary: true }, {}],
    ['a plain index', { name: 'own', unique: false }, {}],
    ['a partial index', { name: 'own', partial: true }, {}],
    ['an expression index', { name: 'own', expressions: ['lower(role)'] }, {}],
    ['an index this process built itself', { name: 'own' }, { runtimeCreated: new Set(['own']) }],
    ['a declared index', { name: 'own' }, { expected: [{ name: 'own', columns: ['role'], unique: true }] }],
  ])('does not list %s', (_what, physical, extra) => {
    expect(read(physical as never, extra).listed).toEqual([]);
  });

  it('leaves a generated name to the drift report', () => {
    expect(read({ name: `uniq_${T}_role` })).toEqual({ listed: [], drift: 1 });
  });
});

describe('an inline UNIQUE on SQLite (#43090)', () => {
  it('is named without a statement, because SQLite drops no automatic index', async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    try {
      await driver.getKnex().raw(`create table ${T} (id varchar(255) primary key, role varchar(64) unique)`);
      await driver.initObjects([item()]);
      expect(await readUndeclaredUniqueIndexes(driver)).toEqual([
        { table: T, indexName: `sqlite_autoindex_${T}_2`, columns: ['role'], definition: 'UNIQUE (role)', dropStatement: null },
      ]);
    } finally {
      await driver.disconnect();
    }
  });
});
