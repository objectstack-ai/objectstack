// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44884] A lookup that holds a uuid as text, beside a related table keyed by
 * `BINARY(16)` on the same MySQL database, and the two the other way round.
 *
 * MySQL compares text with bytes one by one, so `lookup IN (SELECT id FROM
 * parent WHERE …)` matched no row, and a person who may read the parents saw an
 * empty list of their children. Two parts:
 *  1. the compiled statement, without a server: what an unlike pair becomes, and
 *     that every other pair and every other dialect is compiled as before;
 *  2. the rows on a live MySQL, which runs in the "Temporal Conformance
 *     (live PG + MySQL)" job.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { ReadableIds, lowerFilterCondition } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { primeKeyColumnTypes } from './sql-driver-federated-key-text.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const seamed = (where: unknown): never => lowerFilterCondition(where as never, { isDatetimeColumn: () => false }) as never;
const TEXT = { type: 'text' };

describe('[#44884] the compiled statement', () => {
  const CHILD = 'os44884_child';
  const PARENT = 'os44884_parent';
  const leaf = () => ({ parent: { $in: ReadableIds.compose(ReadableIds.of(PARENT), { owner: 'me' }) } });

  /** The `where` as `client` compiles it. `kinds` is what the MySQL catalog answers for the two columns. */
  const compiled = async (client: string, kinds?: { child: string; parent: string }): Promise<string> => {
    const driver = new SqlDriver({ client, connection: {}, schemaMode: 'external' } as never);
    driver.registerExternalObject({ name: CHILD, external: { remoteName: CHILD }, fields: { id: TEXT, parent: { type: 'lookup', reference: PARENT } } } as never);
    driver.registerExternalObject({ name: PARENT, external: { remoteName: PARENT }, fields: { id: TEXT, owner: TEXT } } as never);
    const knex = driver.getKnex();
    if (kinds) {
      const row = (name: string, type: string) => ({ name, type, length: 16 });
      vi.spyOn(knex.client, 'raw').mockImplementation((async (_sql: string, bindings: unknown[]) =>
        [bindings.includes(CHILD) ? [row('parent', kinds.child)] : [row('id', kinds.parent), row('owner', 'varchar')]]) as never);
      await primeKeyColumnTypes(driver as never, CHILD, leaf());
      vi.restoreAllMocks();
    }
    const builder = knex(CHILD);
    (driver as unknown as { applyFilters(b: unknown, w: unknown): void }).applyFilters(builder, seamed(leaf()));
    return builder.toSQL().sql;
  };

  it.each(['better-sqlite3', 'pg', 'mssql', 'oracledb', 'mysql2'])('%s: compares the two columns as they are', async (client) => {
    const bare = (await compiled(client)).replace(/[`"[\]]/g, '').replace(/@p\d+|\$\d+/g, '?');
    expect(bare).toBe(`select * from ${CHILD} where parent in (select id from ${PARENT} where owner = ?)`);
  });

  it.each([
    ['varchar', 'varchar'], ['binary', 'binary'],
    // Bytes of any width are compared with bytes as they are, so neither column is wrapped.
    ['varbinary', 'binary'], ['binary', 'varbinary'], ['varbinary', 'varchar'], ['varchar', 'varbinary'],
  ])('mysql: a %s lookup beside a %s key is compiled as before', async (child, parent) => {
    expect(await compiled('mysql2', { child, parent })).toBe(await compiled('mysql2'));
  });

  it('mysql: the text side is the one converted, so the side that holds bytes keeps its index', async () => {
    const lookup = await compiled('mysql2', { child: 'varchar', parent: 'binary' });
    expect(lookup).toMatch(/where CASE .*UNHEX\(REPLACE\(CONVERT\(`parent` USING utf8mb4\).* in \(select `id` from/);
    const key = await compiled('mysql2', { child: 'binary', parent: 'varchar' });
    expect(key).toMatch(/where `parent` in \(select CASE .*UNHEX\(REPLACE\(CONVERT\(`id` USING utf8mb4\)/);
  });
});

declareDialectCell(MYSQL_CELL, 'a uuid lookup kept as text beside a key kept as bytes', (cell) => {
  describe(`[#44884] a uuid held in two forms (${cell.label})`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    /** Letters in every group, so a comparison by case would show. `H` is the parent of another owner. */
    const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const H = 'bbbbbbbb-0000-4000-8000-00000000000b';
    const C = 'cccccccc-0000-4000-8000-00000000000c';
    const undashed = (uuid: string): string => uuid.replace(/-/g, '');
    const BYTES = 'os44884_bytes_parent';
    const TEXTS = 'os44884_text_parent';
    const MAPPED = 'os44884_mapped_parent';
    const OF_BYTES = 'os44884_text_child';
    const OF_TEXTS = 'os44884_bytes_child';
    const MAPPED_CHILD = 'os44884_mapped_child';
    const ANY_BYTES = 'os44884_varbinary_child';
    const MANAGED = 'os44884_managed_child';
    const TABLES = [BYTES, TEXTS, OF_BYTES, OF_TEXTS, ANY_BYTES, MANAGED];
    let driver: SqlDriver;
    let knex: Knex;
    const hex = (uuid: string): Knex.Raw => knex.raw('UNHEX(?)', [undashed(uuid)]);

    const drop = async (): Promise<void> => {
      for (const table of TABLES) await knex.raw(`drop table if exists ${table}`);
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config() as never);
      (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
      knex = driver.getKnex();
      await drop();
      await knex.raw(`create table ${BYTES} (id binary(16) primary key, owner varchar(20), title varchar(20))`);
      await knex.raw(`create table ${TEXTS} (id varchar(64) primary key, owner varchar(20), title varchar(20))`);
      await knex.raw(`create table ${OF_BYTES} (id varchar(64) primary key, parent varchar(64) collate utf8mb4_bin, title varchar(20), key (parent))`);
      await knex.raw(`create table ${OF_TEXTS} (id int primary key, parent binary(16), title varchar(20), key (parent))`);
      await knex.raw(`create table ${ANY_BYTES} (id int primary key, parent varbinary(16), title varchar(20), key (parent))`);

      const object = (name: string, fields: object, external: object = {}) =>
        driver.registerExternalObject({ name, external: { remoteName: name, ...external }, fields } as never);
      const parent = { id: TEXT, owner: TEXT, title: TEXT };
      const child = (reference: string) => ({ id: TEXT, parent: { type: 'lookup', reference }, title: TEXT });
      object(BYTES, parent);
      object(TEXTS, parent);
      object(MAPPED, { id: TEXT, boss: TEXT, title: TEXT }, { remoteName: BYTES, columnMap: { owner: 'boss' } });
      object(OF_BYTES, child(BYTES));
      object(OF_TEXTS, child(TEXTS));
      object(MAPPED_CHILD, { id: TEXT, above: { type: 'lookup', reference: BYTES }, title: TEXT }, { remoteName: OF_BYTES, columnMap: { parent: 'above' } });
      object(ANY_BYTES, child(BYTES));
      await driver.initObjects([{ name: MANAGED, fields: { parent: { type: 'lookup', reference: BYTES }, title: TEXT } }] as never);

      for (const [id, owner, title] of [[A, 'me', 'a'], [C, 'me', 'c'], [H, 'other', 'h']] as const) {
        await knex(BYTES).insert({ id: hex(id), owner, title });
      }
      // A text key in each spelling, and one that is no uuid.
      await knex(TEXTS).insert([
        { id: A, owner: 'me', title: 'a' }, { id: undashed(C).toUpperCase(), owner: 'me', title: 'c' },
        { id: H.toUpperCase(), owner: 'other', title: 'h' }, { id: 'abc', owner: 'me', title: 'junk' },
      ]);
      const lookups: ReadonlyArray<readonly [string, string | null]> = [
        ['lower', A], ['upper', A.toUpperCase()], ['bare', undashed(A)], ['bare upper', undashed(A).toUpperCase()],
        ['hidden', H], ['hidden bare', undashed(H)], ['missing', 'dddddddd-0000-4000-8000-00000000000d'], ['none', null],
        ['empty', ''], ['junk', 'abc'], ['line', `${undashed(A)}\n`], ['16 letters', 'aaaaaaaaaaaaaaaa'],
      ];
      await knex(OF_BYTES).insert(lookups.map(([title, value], i) => ({ id: String(i), parent: value, title })));
      await driver.bulkCreate(MANAGED, lookups.map(([title, value], i) => ({ id: String(i), parent: value, title })), BYPASS);
      const bytes = [['a', A], ['c', C], ['hidden', H], ['none', null]] as const;
      for (const table of [OF_TEXTS, ANY_BYTES]) {
        await knex(table).insert(bytes.map(([title, value], i) => ({ id: i, parent: value === null ? null : hex(value), title })));
      }
    });
    afterAll(async () => {
      if (!driver) return;
      await drop();
      await driver.disconnect();
    });

    const readable = (parent: string, scope: unknown = { owner: 'me' }) => ({ $in: ReadableIds.compose(ReadableIds.of(parent), scope as never) });
    const titles = async (object: string, where: unknown): Promise<unknown[]> =>
      (await driver.find(object, { where: seamed(where) } as never, BYPASS)).map((row) => row.title).sort();
    const SPELLED = ['bare', 'bare upper', 'lower', 'upper'];
    const NAMES_NONE = ['16 letters', 'empty', 'junk', 'line', 'missing'];

    it.each([OF_BYTES, MANAGED])('%s, a text lookup of a key kept as bytes: every spelling, and no parent the scope does not hold', async (object) => {
      expect(await titles(object, { parent: readable(BYTES) })).toEqual(SPELLED);
      expect(await driver.count(object, { where: seamed({ parent: readable(BYTES) }) } as never, BYPASS)).toBe(SPELLED.length);
      expect(await titles(object, { parent: readable(BYTES, { owner: 'other' }) })).toEqual(['hidden', 'hidden bare']);
      expect(await titles(object, { parent: readable(BYTES, { owner: 'nobody' }) })).toEqual([]);
      // Narrower than the owner's rows.
      expect(await titles(object, { parent: readable(BYTES, { $and: [{ owner: 'me' }, { title: 'c' }] }) })).toEqual([]);
      expect(await titles(object, { $and: [{ parent: readable(BYTES) }, { title: { $ne: 'lower' } }] })).toEqual(['bare', 'bare upper', 'upper']);
    });

    it('a lookup kept as bytes of a text key: every spelling of the key', async () => {
      expect(await titles(OF_TEXTS, { parent: readable(TEXTS) })).toEqual(['a', 'c']);
      expect(await titles(OF_TEXTS, { parent: readable(TEXTS, { owner: 'other' }) })).toEqual(['hidden']);
      expect(await titles(OF_TEXTS, { parent: readable(TEXTS, { title: 'junk' }) })).toEqual([]);
    });

    it('a negation answers the rows the list does not hold', async () => {
      // Lowered, as every read is, a negation also answers the empty lookup.
      expect(await titles(OF_BYTES, { $not: { parent: readable(BYTES) } })).toEqual([...NAMES_NONE, 'hidden', 'hidden bare', 'none'].sort());
      expect(await titles(OF_TEXTS, { $not: { parent: readable(TEXTS) } })).toEqual(['hidden', 'none']);
      // The bare predicate, which leaves it out.
      const bare = async (object: string, parent: string) =>
        (await driver.find(object, { where: { $not: { parent: readable(parent) } } } as never, BYPASS)).map((row) => row.title).sort();
      const alike = await bare(ANY_BYTES, BYTES);
      expect(await bare(OF_TEXTS, TEXTS)).toEqual(alike);
      expect(alike).toEqual(['hidden']);
      expect(await bare(OF_BYTES, BYTES)).toEqual([...NAMES_NONE, 'hidden', 'hidden bare'].sort());
    });

    it('in a chain of parents, through a column map, in an $or, an aggregate and an update', async () => {
      const chain = readable(BYTES, { id: readable(TEXTS, { owner: 'me' }) });
      expect(await titles(OF_BYTES, { parent: chain })).toEqual(SPELLED);
      expect(await titles(MAPPED_CHILD, { above: readable(MAPPED, { boss: 'me' }) })).toEqual(SPELLED);
      expect(await titles(OF_BYTES, { $or: [{ parent: readable(BYTES) }, { title: 'none' }] })).toEqual([...SPELLED, 'none'].sort());
      const where = seamed({ parent: readable(BYTES) });
      expect(await driver.aggregate(OF_BYTES, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)).toEqual([{ n: 4 }]);
      expect(await driver.updateMany(MANAGED, { where } as never, { title: 'changed' }, BYPASS)).toBe(4);
      expect(await driver.updateMany(MANAGED, { where: { title: 'changed' } } as never, { title: 'lower' }, BYPASS)).toBe(4);
    });

    it('a VARBINARY(16) lookup of a key kept as bytes answers as it did', async () => {
      expect(await titles(ANY_BYTES, { parent: readable(BYTES) })).toEqual(['a', 'c']);
    });

    it('that lookup is found by its index', async () => {
      // Enough rows that reading the whole table costs more than the index.
      await knex(ANY_BYTES).insert(Array.from({ length: 500 }, (_, i) => ({ id: 100 + i, parent: hex(`eeeeeeee-0000-4000-8000-${String(i).padStart(12, '0')}`), title: 'filler' })));
      await knex.raw(`analyze table ${ANY_BYTES}, ${BYTES}`);
      const statements: Array<{ sql: string; bindings: unknown[] }> = [];
      const note = (query: { sql: string; bindings: unknown[] }): void => void statements.push(query);
      knex.on('query', note);
      try {
        expect(await titles(ANY_BYTES, { parent: readable(BYTES) })).toEqual(['a', 'c']);
      } finally {
        knex.removeListener('query', note);
      }
      const read = statements.find(({ sql }) => sql.includes(`from \`${ANY_BYTES}\``))!;
      const [plan] = (await knex.raw(`explain ${read.sql}`, read.bindings as never)) as unknown as [Array<{ table: string; type: string; key: string | null }>];
      expect(plan.find(({ table }) => table === ANY_BYTES)).toMatchObject({ type: 'ref', key: 'parent' });
    });
  });
});
