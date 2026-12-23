// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43351] A SQLite table rebuild keeps the indexes no metadata declares.
 *
 * Every column op SQLite cannot do in place rebuilds the table, and dropping
 * the original drops its indexes. The sync afterwards builds the declared ones
 * only, so an operator's own UNIQUE index went without a word and duplicates
 * were accepted. The ops go through `applyMigrationEntries`, the seam
 * `os migrate apply`, the development start and a publish share.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './sql-driver.js';

type Fields = Record<string, Record<string, unknown>>;

describe('a SQLite table rebuild keeps undeclared indexes (#43351)', () => {
  let driver: SqlDriver;
  let warn: ReturnType<typeof vi.fn>;
  let error: ReturnType<typeof vi.fn>;

  afterEach(async () => {
    await driver?.disconnect();
  });

  const item = (fields: Fields, indexes?: unknown[]) => ({ name: 'item', fields, ...(indexes ? { indexes } : {}) });

  const start = async (object: ReturnType<typeof item>, statements: string[]) => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    warn = vi.fn();
    error = vi.fn();
    (driver as unknown as { logger: unknown }).logger = { warn, error };
    await driver.initObjects([object]);
    for (const sql of statements) await driver.getKnex().raw(sql);
  };

  /** Sync the new declaration, then apply what the drift report says. */
  const migrate = async (object: ReturnType<typeof item>, allowDestructive = false) => {
    await driver.initObjects([object]);
    warn.mockClear();
    error.mockClear();
    return driver.applyMigrationEntries(await driver.detectManagedDrift(), { allowDestructive });
  };

  /** Index name to its stored statement; the primary key's own index left out. */
  const indexes = async (): Promise<Record<string, string>> => {
    const rows: Array<{ name: string; sql: string | null }> = await driver
      .getKnex()
      .raw(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'item' AND sql IS NOT NULL`);
    return Object.fromEntries(rows.map((r) => [r.name, r.sql as string]));
  };

  const insert = (id: string, row: Record<string, unknown>) => driver.getKnex()('item').insert({ id, ...row });
  const logged = (spy: ReturnType<typeof vi.fn>, name: string) =>
    spy.mock.calls.map((c) => String(c[0])).filter((m) => m.includes(`'${name}'`));

  const OWN = [
    'CREATE UNIQUE INDEX my_own_ux ON item (code)',
    'CREATE INDEX my_own_ix ON item (colour)',
    `CREATE UNIQUE INDEX my_partial ON item (colour, code) WHERE colour <> 'a?b' AND code IS NOT NULL`,
    'CREATE INDEX my_expression ON item (lower(code), colour DESC)',
  ];
  const text = { type: 'text' };

  it('keeps them, statement for statement, when a column is dropped', async () => {
    await start(item({ code: text, colour: text, extra: text }), OWN);
    const before = await indexes();

    const { applied } = await migrate(item({ code: text, colour: text }), true);

    expect(applied.map((d) => d.op.type)).toEqual(['drop_column']);
    expect(await indexes()).toEqual(before);
    expect(Object.keys(before)).toEqual(expect.arrayContaining(['my_own_ux', 'my_own_ix', 'my_partial', 'my_expression']));
    await insert('a', { code: 'X' });
    await expect(insert('b', { code: 'X' })).rejects.toThrow(/UNIQUE constraint failed: item\.code/);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('keeps them through a safe op, and one skipped as destructive stays too', async () => {
    const n = (o: object) => ({ code: text, colour: text, n: { type: 'number', ...o } });
    await start(item(n({})), [...OWN, 'CREATE UNIQUE INDEX uniq_item_colour_code ON item (colour, code)']);
    const before = await indexes();

    const { applied, skipped } = await migrate(item(n({ defaultValue: 5 })));

    expect(applied.map((d) => d.op.type)).toEqual(['set_column_default']);
    expect(skipped.map((d) => d.op.type)).toEqual(['drop_index']);
    expect(await indexes()).toEqual(before);
  });

  it('removes and names an index that needs the dropped column, in any part of it', async () => {
    await start(item({ code: text, colour: text, extra: text }), [
      'CREATE UNIQUE INDEX by_key ON item (code, extra)',
      'CREATE INDEX by_expression ON item (lower("Extra"))',
      'CREATE INDEX by_where ON item (code) WHERE [extra] IS NOT NULL',
      'CREATE INDEX by_bare_where ON item (code) WHERE colour = EXTRA',
      // The name only as text, as a comment and as the index's own name: all stay.
      `CREATE INDEX by_literal ON item (code) WHERE colour <> 'it''s extra' /* extra's */`,
      'CREATE INDEX extra ON item (colour)',
    ]);

    await migrate(item({ code: text, colour: text }), true);

    const after = Object.keys(await indexes());
    expect(after).toEqual(expect.arrayContaining(['by_literal', 'extra']));
    for (const name of ['by_key', 'by_expression', 'by_where', 'by_bare_where']) {
      expect(after).not.toContain(name);
      expect(logged(warn, name), name).toHaveLength(1);
    }
    expect(warn).toHaveBeenCalledTimes(4);
    expect(error).not.toHaveBeenCalled();
  });

  it('leaves a declared index to the sync, which builds the declared shape', async () => {
    const declared = [{ name: 'item_colour', fields: ['colour'] }];
    await start(item({ code: text, colour: text, extra: text }), ['CREATE INDEX ITEM_COLOUR ON item (code)']);

    await driver.initObjects([item({ code: text, colour: text }, declared)]);
    const drop = (await driver.detectManagedDrift()).filter((d) => d.op.type === 'drop_column');
    await driver.applyMigrationEntries(drop, { allowDestructive: true });

    const columns: Array<{ name: string }> = await driver.getKnex().raw('PRAGMA index_info(item_colour)');
    expect(columns.map((c) => c.name)).toEqual(['colour']);
  });

  it('names an inline UNIQUE it cannot build again, on the error channel', async () => {
    await start(item({ code: text, colour: text, extra: text }), []);
    const knex = driver.getKnex();
    const [{ sql }] = await knex.raw(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'item'`);
    await knex.raw('DROP TABLE item');
    await knex.raw(String(sql).replace(/\)$/, ', UNIQUE (code, colour))'));

    await migrate(item({ code: text, colour: text }), true);

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain('(code, colour)');
  });

  it('rolls the whole rebuild back when a statement cannot run again', async () => {
    await start(item({ code: text, colour: text, extra: text }), OWN);
    const before = await indexes();
    await insert('a', { code: 'X', extra: 'kept' });
    const knex = driver.getKnex();
    await driver.initObjects([item({ code: text, colour: text })]);
    const drift = await driver.detectManagedDrift();
    // Fail the statement as it is sent: nothing in the data makes it fail here.
    const hook = (q: { sql: string }) => {
      if (/^CREATE UNIQUE INDEX my_own_ux/.test(q.sql)) throw new Error('injected');
    };
    knex.on('query', hook);
    const { applied, skipped } = await driver.applyMigrationEntries(drift, { allowDestructive: true });
    knex.removeListener('query', hook);

    expect(applied).toEqual([]);
    expect(skipped.map((d) => d.op.type)).toEqual(['drop_column']);
    expect(await indexes()).toEqual(before);
    expect((await knex('item').select('extra')).map((r: { extra: string }) => r.extra)).toEqual(['kept']);
  });
});
