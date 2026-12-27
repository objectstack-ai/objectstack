// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A column name is one quoted name in every statement the remote transport
 * builds, whatever characters it holds.
 *
 * A declared column of a table this platform does not own may be named outside
 * the plain shape, so the read and write doors escape the name and refuse
 * nothing. The doors that check the name first keep refusing it. The same holds
 * for the name of a dropped table, and a sort direction is one of the two words
 * the query schema declares.
 *
 * Every case pins the statement text and runs it: libsql is SQLite, so
 * `makeLibsqlSqliteStub` executes what the transport sends.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RemoteTransport, UNSAFE_IDENTIFIER_CODE, UNSAFE_IDENTIFIER_STATUS } from './remote-transport.js';
import { asLibsqlClient, makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const PRICE = 'unit "net" price';
const SKU = 'sku "own"';
const ORG = 'org "own"';
const PRICE_SQL = '"unit ""net"" price"';
const SKU_SQL = '"sku ""own"""';
const ORG_SQL = '"org ""own"""';

describe('RemoteTransport: a column name is one quoted name', () => {
  let stub: LibsqlSqliteStub;
  let transport: RemoteTransport;
  let seen: string[];

  const textOf = (stmt: unknown) => (typeof stmt === 'string' ? stmt : (stmt as { sql: string }).sql);
  const stored = () => stub.raw.prepare(`SELECT * FROM line ORDER BY id`).all();

  beforeEach(() => {
    stub = makeLibsqlSqliteStub();
    stub.raw.prepare(`CREATE TABLE line (id TEXT PRIMARY KEY, ${PRICE_SQL} REAL, ${SKU_SQL} TEXT UNIQUE, ${ORG_SQL} TEXT)`).run();
    const insert = stub.raw.prepare('INSERT INTO line VALUES (?, ?, ?, ?)');
    insert.run('a', 30, 's-a', 'o1');
    insert.run('b', 10, 's-b', 'o1');
    insert.run('c', null, 's-c', 'o2');
    seen = [];
    transport = new RemoteTransport();
    transport.setClient(asLibsqlClient({
      ...stub,
      execute: async (stmt) => { seen.push(textOf(stmt)); return stub.execute(stmt); },
      batch: async (stmts) => { seen.push(...stmts.map(textOf)); return stub.batch(stmts); },
    }));
  });
  afterEach(() => stub.close());

  const ids = (rows: Record<string, unknown>[]) => rows.map((row) => row.id);

  describe('reads', () => {
    it('sort: one statement, in the order asked for', async () => {
      const rows = await transport.find('line', { orderBy: [{ field: PRICE, order: 'desc' }] });
      expect(seen).toEqual([`SELECT * FROM "line" ORDER BY ${PRICE_SQL} DESC`]);
      expect(ids(rows)).toEqual(['a', 'b', 'c']);
    });

    it('sort by a column the table lacks: the first statement still carries the whole name', async () => {
      const rows = await transport.find('line', { orderBy: [{ field: 'not "there"', order: 'asc' }] });
      expect(seen[0]).toBe('SELECT * FROM "line" ORDER BY "not ""there""" ASC');
      expect(rows).toHaveLength(3);
    });

    it('sort direction: every spelling of desc is DESC, everything else is ASC', async () => {
      const cases: Array<[unknown, string]> = [
        ['desc', 'DESC'], ['DESC', 'DESC'], ['Desc', 'DESC'],
        ['asc', 'ASC'], ['ASC', 'ASC'], [undefined, 'ASC'], [null, 'ASC'], ['', 'ASC'], ['down', 'ASC'], ['descending', 'ASC'],
      ];
      for (const [order] of cases) await transport.find('line', { orderBy: [{ field: 'id', order }] });
      expect(seen).toEqual(cases.map(([, sql]) => `SELECT * FROM "line" ORDER BY "id" ${sql}`));
    });

    it('sort direction in the order of a field\'s options', async () => {
      const read = async (order: string) => ids(await transport.find('line', {
        orderBy: [{ field: ORG, order }, { field: 'id' }], [Symbol.for('objectstack.driver.find.optionOrder')]: new Map([[ORG, ['o2', 'o1']]]),
      }));
      expect(await read('desc')).toEqual(['a', 'b', 'c']);
      expect(await read('DESC')).toEqual(['a', 'b', 'c']);
      expect(await read('down')).toEqual(['c', 'a', 'b']);
      const [desc, upper, other] = seen;
      expect(upper).toBe(desc);
      expect(desc).toContain(`, ${ORG_SQL} DESC, "id" ASC`);
      expect(other).toContain(`, ${ORG_SQL} ASC, "id" ASC`);
    });

    it('projection: the value comes back under the column\'s own name', async () => {
      const rows = await transport.find('line', { fields: ['id', PRICE], where: { id: 'a' } });
      expect(seen).toEqual([`SELECT "id", ${PRICE_SQL} FROM "line" WHERE "id" = ?`]);
      expect(rows).toEqual([{ id: 'a', [PRICE]: 30 }]);
    });

    it('filter by an operator', async () => {
      const rows = await transport.find('line', { where: { [PRICE]: { $gt: 20 } } });
      expect(seen).toEqual([`SELECT * FROM "line" WHERE ${PRICE_SQL} > ?`]);
      expect(ids(rows)).toEqual(['a']);
    });

    it('filter by null', async () => {
      const rows = await transport.find('line', { where: { [PRICE]: null } });
      expect(seen).toEqual([`SELECT * FROM "line" WHERE ${PRICE_SQL} IS NULL`]);
      expect(ids(rows)).toEqual(['c']);
    });

    it('filter by a value', async () => {
      const rows = await transport.find('line', { where: { [PRICE]: 10 } });
      expect(seen).toEqual([`SELECT * FROM "line" WHERE ${PRICE_SQL} = ?`]);
      expect(ids(rows)).toEqual(['b']);
    });
  });

  describe('writes', () => {
    it('create', async () => {
      const row = await transport.create('line', { id: 'd', [PRICE]: 5 });
      expect(seen[0]).toBe(`INSERT INTO "line" ("id", ${PRICE_SQL}) VALUES (?, ?)`);
      expect(row).toMatchObject({ id: 'd', [PRICE]: 5 });
    });

    it('update', async () => {
      const row = await transport.update('line', 'a', { [PRICE]: 31 });
      expect(seen[0]).toBe(`UPDATE "line" SET ${PRICE_SQL} = ? WHERE "id" = ?`);
      expect(row).toMatchObject({ id: 'a', [PRICE]: 31 });
    });

    it('updateMany', async () => {
      expect(await transport.updateMany('line', { where: { [ORG]: 'o1' } }, { [PRICE]: 1 })).toBe(2);
      expect(seen).toEqual([`UPDATE "line" SET ${PRICE_SQL} = ? WHERE ${ORG_SQL} = ?`]);
      expect(stored().map((row) => row[PRICE])).toEqual([1, 1, null]);
    });

    it('upsert: the columns, the conflict target, the merge, the fence and the read-back', async () => {
      const row = await transport.upsert(
        'line', { id: 'x', [SKU]: 's-a', [PRICE]: 7, [ORG]: 'o1' }, [SKU], 'line', ['id'], { column: ORG, value: 'o1' },
      );
      expect(seen).toEqual([
        `INSERT INTO "line" ("id", ${SKU_SQL}, ${PRICE_SQL}, ${ORG_SQL}) VALUES (?, ?, ?, ?)`
          + ` ON CONFLICT(${SKU_SQL}) DO UPDATE SET ${PRICE_SQL} = excluded.${PRICE_SQL}, ${ORG_SQL} = excluded.${ORG_SQL}`
          + ` WHERE "line".${ORG_SQL} IS excluded.${ORG_SQL}`,
        `SELECT * FROM "line" WHERE ${SKU_SQL} = ? AND ${ORG_SQL} = ?`,
      ]);
      expect(row).toMatchObject({ id: 'a', [PRICE]: 7 });
    });

    it('upsert with an empty conflict key: the question whether an index backs the target', async () => {
      await transport.upsert('line', { [PRICE]: 8 }, [SKU], 'line', [], undefined, true);
      expect(seen[0]).toBe(`INSERT INTO "line" (${SKU_SQL}) SELECT NULL WHERE 0 ON CONFLICT(${SKU_SQL}) DO NOTHING`);
      expect(stored()).toHaveLength(4);
    });
  });

  it('dropTable: the table name is one quoted name', async () => {
    stub.raw.prepare('CREATE TABLE "line ""old""" (id TEXT)').run();
    await transport.dropTable('line "old"');
    expect(seen).toEqual(['DROP TABLE IF EXISTS "line ""old"""']);
    expect(stub.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all()).toEqual([{ name: 'line' }]);
  });

  it('the doors that check the name first still refuse it, and send nothing', async () => {
    const refusal = { code: UNSAFE_IDENTIFIER_CODE, status: UNSAFE_IDENTIFIER_STATUS };
    await expect(transport.aggregate('line', { groupBy: [PRICE] })).rejects.toMatchObject(refusal);
    await expect(transport.aggregate('line', { aggregations: [{ function: 'sum', field: PRICE, alias: 'total' }] }))
      .rejects.toMatchObject(refusal);
    expect(() => transport.compileDistinct('line', PRICE, undefined)).toThrow(expect.objectContaining(refusal));
    expect(seen).toEqual([]);
  });
});
