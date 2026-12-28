// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32500] A short transaction sends the same read once, and never answers from
 * memory what its own work has changed. Rows on `@libsql/client` over a `file:`
 * database, so an answer from memory is compared with what the database says.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, type Client, type InStatement, type ResultSet } from '@libsql/client';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RemoteUnitPlaces } from './remote-unit-places.js';
import { MAX_ASKED_BEHIND, MAX_IN_VAIN, MAX_KEPT_ROWS, MAX_ROWS_BEHIND, SCHEMA_QUESTION, UnitReads } from './remote-unit-reads.js';
import { isUnitStep, MAX_READS_TOGETHER, RemoteUnit, type ShortTransaction, type ShortTransactionOptions, type ShortTransactionReading } from './remote-unit.js';

const scratch = mkdtempSync(join(tmpdir(), 'turso-32500-reads-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let db: Client;
let unit: RemoteUnit;
/** The requests sent, without the steps of the unit itself. */
let sent: string[][];
let heads: string[][];
let readings: ShortTransactionReading[];

const sqlOf = (statement: InStatement) => (typeof statement === 'string' ? statement : statement.sql);

beforeEach(async () => {
  db = createClient({ url: `file:${join(scratch, `${files++}.db`)}` });
  await db.batch([
    'CREATE TABLE quote (id TEXT PRIMARY KEY, total INTEGER)',
    'CREATE TABLE quote_line (id TEXT PRIMARY KEY, quote TEXT, amount INTEGER)',
    `INSERT INTO quote VALUES ('q', 0), ('r', 0)`,
  ]);
  sent = [];
  heads = [];
  readings = [];
  unit = open();
});
afterEach(async () => {
  await unit.disconnect();
  db.close();
});

function open(options?: ShortTransactionOptions): RemoteUnit {
  const places = new RemoteUnitPlaces();
  return new RemoteUnit({
    open: async () => {
      const tx = await db.transaction('write');
      return {
        batch: (statements: InStatement[]) => {
          sent.push(statements.map(sqlOf).filter((sql) => !isUnitStep(sql)));
          heads.push(statements.map(sqlOf).filter(isUnitStep));
          return tx.batch(statements);
        },
        rollback: () => tx.rollback(),
        close: () => tx.close(),
      } as never;
    },
    write: async () => [],
    warn: () => undefined,
    takePlace: () => places.take(),
    onHandle: () => undefined,
    onEnd: () => undefined,
    onReading: (reading) => readings.push(reading),
  }, options);
}

const run = (sql: string, args: InStatement extends infer S ? (S extends { args?: infer A } ? A : never) : never = [], on: ShortTransaction = unit.handle) =>
  unit.execute(on, { sql, args } as InStatement);
const QUOTE = 'SELECT * FROM "quote" WHERE "id" = ?';
const LINES = 'SELECT sum(amount) AS s FROM "quote_line" WHERE "quote" = ?';
const LINE = `INSERT INTO "quote_line" VALUES (?, 'q', ?)`;
const rowsOf = async (answer: Promise<ResultSet>) => (await answer).rows.map((row) => ({ ...row }));

describe('[#32500] the same read inside one short transaction', () => {
  it('is sent once, and answers the same', async () => {
    const first = await run(QUOTE, ['q']);
    const second = await run(QUOTE, ['q']);
    expect(sent).toEqual([[QUOTE]]);
    expect(second.rows).toEqual(first.rows);
    expect(second.columns).toEqual(first.columns);
    expect(second.rows[0]![1]).toBe(0);
    expect(second.rows[0]!.length).toBe(2);
  });

  it('with other values, or values of another type, is another read', async () => {
    await run(QUOTE, ['q']);
    await run(QUOTE, ['r']);
    await run('SELECT ? AS v', [1]);
    await run('SELECT ? AS v', ['1']);
    expect(sent).toHaveLength(4);
  });

  it('a caller that changes a row it got changes no later answer', async () => {
    const first = await run(QUOTE, ['q']);
    (first.rows[0] as Record<string, unknown>).total = 99;
    const second = await run(QUOTE, ['q']);
    expect(second.rows[0]!.total).toBe(0);
    (second.rows[0] as Record<string, unknown>).total = 98;
    expect((await run(QUOTE, ['q'])).rows[0]!.total).toBe(0);
  });

  it('with a limit is answered by the read without one, when that is within the limit', async () => {
    await run(QUOTE, ['q']);
    expect(await rowsOf(run(`${QUOTE} LIMIT ?`, ['q', 1]))).toEqual([{ id: 'q', total: 0 }]);
    expect(sent).toHaveLength(1);
    await expect(run(`${QUOTE} LIMIT ?`, ['q', 1.5])).rejects.toThrow('SQLITE_MISMATCH');
    await run(QUOTE, ['q']);
    await expect(run(`${QUOTE} LIMIT ?`, ['q', 1e30])).rejects.toThrow('SQLITE_MISMATCH');
    sent.length = 1;
    await run('SELECT id FROM "quote" ORDER BY id');
    expect(await rowsOf(run('SELECT id FROM "quote" ORDER BY id LIMIT ?', [1]))).toEqual([{ id: 'q' }]);
    expect(sent).toHaveLength(3);
  });

  it('several reads in one request are answered together, or sent together', async () => {
    const both = [{ sql: QUOTE, args: ['q'] }, { sql: LINES, args: ['q'] }];
    await run(QUOTE, ['q']);
    await unit.batch(unit.handle, both);
    await unit.batch(unit.handle, both);
    expect(sent).toEqual([[QUOTE], [QUOTE, LINES]]);
  });

  it('is no request in the reading of the host', async () => {
    await run(QUOTE, ['q']);
    await run(QUOTE, ['q']);
    await unit.commit(unit.handle);
    expect(readings).toEqual([expect.objectContaining({ requests: 2, outcome: 'committed' })]);
  });

  it('is refused when the short transaction is over', async () => {
    await run(QUOTE, ['q']);
    await unit.commit(unit.handle);
    await expect(run(QUOTE, ['q'])).rejects.toMatchObject({ code: 'ERR_TRANSACTION_ENDED' });
    unit = open({ maxHoldMs: 20 });
    await run(QUOTE, ['q']);
    await new Promise((resolve) => setTimeout(resolve, 40));
    await expect(run(QUOTE, ['q'])).rejects.toMatchObject({ code: 'ERR_TRANSACTION_TIME_LIMIT' });
  });

  it('another short transaction knows nothing of it', async () => {
    await run(QUOTE, ['q']);
    await unit.rollback(unit.handle);
    await db.execute(`UPDATE quote SET total = 5 WHERE id = 'q'`);
    unit = open();
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 5 }]);
  });
});

describe('[#32500] what a short transaction asks again', () => {
  it('a read of the table it wrote, and no other', async () => {
    await run(QUOTE, ['q']);
    await run(LINES, ['q']);
    await run(LINE, ['a', 7]);
    expect(await rowsOf(run(LINES, ['q']))).toEqual([{ s: 7 }]);
    await run(QUOTE, ['q']);
    expect(sent).toEqual([[QUOTE], [LINES], [LINE, LINES]]);
  });

  it.each([
    ['UPDATE "quote" SET total = 3 WHERE id = ?', 'written with quotes'],
    ['update quote set total = 3 where id = ?', 'written without'],
    ['UPDATE `quote` SET total = 3 WHERE id = ?', 'written with backticks'],
    ['UPDATE OR REPLACE Quote SET total = 3 WHERE id = ?', 'in other letters'],
    ['UPDATE main.quote SET total = 3 WHERE id = ?', 'behind the name of its schema'],
    ['UPDATE "main"."quote" SET total = 3 WHERE id = ?', 'behind the quoted name of its schema'],
    ['WITH x AS (SELECT 3 AS n) UPDATE quote SET total = (SELECT n FROM x) WHERE id = ?', 'behind a WITH'],
    ['UPDATE main/**/.quote SET total = 3 WHERE id = ?', 'with a comment in the name'],
    ['/* why */ UPDATE quote SET total = 3 WHERE id = ?', 'behind a comment'],
  ])('%s', async (write) => {
    await run(QUOTE, ['q']);
    await run(write, ['q']);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 3 }]);
  });

  it.each([
    ['INSERT INTO', `INSERT INTO "quote" VALUES ('s', 1)`, 3],
    ['INSERT OR IGNORE', `INSERT OR IGNORE INTO "quote" VALUES ('s', 1)`, 3],
    ['REPLACE', `REPLACE INTO "quote" VALUES ('s', 1)`, 3],
    ['DELETE', `DELETE FROM "quote" WHERE id = 'r'`, 1],
  ])('after %s', async (_name, write, rows) => {
    const count = 'SELECT id FROM "quote" WHERE total >= ?';
    await run(count, [0]);
    await run(write);
    expect((await run(count, [0])).rows).toHaveLength(rows);
  });

  it('a read behind the write of the same request, with what the write left', async () => {
    await run(QUOTE, ['q']);
    await unit.batch(unit.handle, [`UPDATE quote SET total = 4 WHERE id = 'q'`, { sql: QUOTE, args: ['q'] }]);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 4 }]);
    expect(sent).toHaveLength(2);
  });

  it('everything after a part was undone', async () => {
    await run(QUOTE, ['q']);
    await expect(unit.handle.transaction(async (part) => {
      await run(`UPDATE quote SET total = 9 WHERE id = 'q'`, [], part);
      expect(await rowsOf(run(QUOTE, ['q'], part))).toEqual([{ id: 'q', total: 9 }]);
      throw new Error('undo');
    })).rejects.toThrow('undo');
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 0 }]);
  });

  it('everything after a refused request, whose first statements were undone with it', async () => {
    await run(LINES, ['q']);
    await expect(unit.batch(unit.handle, [
      { sql: LINE, args: ['a', 1] }, { sql: LINES, args: ['q'] }, `INSERT INTO "quote" VALUES ('q', 1)`,
    ])).rejects.toThrow();
    expect(await rowsOf(run(LINES, ['q']))).toEqual([{ s: null }]);
  });

  it.each([
    'SELECT random() % 10 AS v', "SELECT datetime('now') AS v", 'SELECT CURRENT_TIMESTAMP AS v', 'SELECT changes() AS v', 'SELECT last_insert_rowid() AS v',
    'SELECT * FROM pragma_page_count', `SELECT "datetime"('now') AS v`, `SELECT datetime /* now */ ('now') AS v`,
  ])('%s, every time', async (sql) => {
    await run(sql);
    await run(sql);
    expect(sent).toHaveLength(2);
  });

  it('a large answer, and one with bytes in it', async () => {
    const many = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i <= ${MAX_KEPT_ROWS}) SELECT i FROM n`;
    for (const sql of [`SELECT * FROM (${many})`, `SELECT x'00ff' AS b`]) {
      await run(sql);
      await run(sql);
    }
    expect(sent).toHaveLength(4);
  });
});

describe('[#45880] a read whose answer a write changes', () => {
  const SET = 'UPDATE "quote" SET total = ? WHERE id = ?';

  it('is asked again behind the write, so the caller waits for no request of its own', async () => {
    await run(QUOTE, ['q']);
    await run(LINES, ['q']);
    for (const amount of [1, 2, 3]) {
      await run(LINE, [`l${amount}`, amount]);
      const total = (await rowsOf(run(LINES, ['q'])))[0]!.s as number;
      const write = await run(SET, [total, 'q']);
      expect(write.rowsAffected).toBe(1);
      expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total }]);
    }
    // The lines name the quote's table in their column, so they are asked behind both writes.
    expect(sent).toEqual([[QUOTE], [LINES], ...[1, 2, 3].flatMap(() => [[LINE, LINES], [SET, QUOTE, LINES]])]);
    await unit.commit(unit.handle);
    expect(await rowsOf(db.execute({ sql: QUOTE, args: ['q'] }))).toEqual([{ id: 'q', total: 6 }]);
  });

  it('gives the caller of the write the answers to what it asked, and no more', async () => {
    await run(QUOTE, ['q']);
    const answers = await unit.batch(unit.handle, [{ sql: SET, args: [4, 'q'] }, 'SELECT id FROM "quote" WHERE total = 4']);
    expect(answers).toHaveLength(2);
    expect(answers[1]!.rows.map((row) => ({ ...row }))).toEqual([{ id: 'q' }]);
  });

  it('is not asked again when its caller sent it together with a write', async () => {
    await unit.batch(unit.handle, [{ sql: SET, args: [4, 'q'] }, { sql: QUOTE, args: ['q'] }]);
    await run(SET, [5, 'q']);
    expect(sent[sent.length - 1]).toEqual([SET]);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 5 }]);
  });

  it('that the database now refuses does not refuse the write', async () => {
    const parsed = `SELECT json_extract(quote, '$.a') AS a FROM quote_line`;
    await run(`INSERT INTO quote_line VALUES ('a', '{"a":1}', 1)`);
    await run(parsed);
    await run(`INSERT INTO quote_line VALUES ('b', 'no json', 2)`);
    expect(sent.slice(-2)).toEqual([[`INSERT INTO quote_line VALUES ('b', 'no json', 2)`, parsed], [`INSERT INTO quote_line VALUES ('b', 'no json', 2)`]]);
    await expect(run(parsed)).rejects.toThrow('malformed JSON');
    await run(LINE, ['c', 3]);
    await unit.commit(unit.handle);
    expect(await rowsOf(db.execute('SELECT id FROM quote_line ORDER BY id'))).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  });

  it('changes nothing of how a refused write is answered', async () => {
    await run(QUOTE, ['q']);
    await expect(run(`INSERT INTO "quote" VALUES ('q', 1)`)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });
    expect(sent).toHaveLength(2);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 0 }]);
  });

  it('inside a part that has just begun: undone and sent once more there, and counted twice', async () => {
    const parsed = `SELECT json_extract(quote, '$.a') AS a FROM quote_line`;
    await run(parsed);
    await unit.handle.transaction(async (part) => {
      await run(`INSERT INTO quote_line VALUES ('b', 'no json', 2)`, [], part);
      expect(await rowsOf(run('SELECT id FROM quote_line', [], part))).toEqual([{ id: 'b' }]);
    });
    await unit.commit(unit.handle);
    expect(await rowsOf(db.execute('SELECT id FROM quote_line'))).toEqual([{ id: 'b' }]);
    expect(readings[0]!.requests).toBe(sent.length);
    expect(sent).toHaveLength(5);
  });

  it('changes no place in the error of a refused request', async () => {
    await run(QUOTE, ['q']);
    await expect(unit.batch(unit.handle, [{ sql: SET, args: [1, 'q'] }, `INSERT INTO "quote" VALUES ('q', 1)`])).rejects.toMatchObject({ statementIndex: 1 });
    expect(sent[1]).toHaveLength(3);
  });

  it('is asked again a few times only while nobody wants its answer', async () => {
    const write = async (times: number) => {
      sent.length = 0;
      for (let n = 0; n < times; n += 1) await run(SET, [n, 'q']);
      return sent.filter((request) => request.length === 2).length;
    };
    await run(QUOTE, ['q']);
    expect(await write(10)).toBe(MAX_IN_VAIN.untried);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 9 }]);
    await run(QUOTE, ['q']);
    expect(await write(12)).toBe(MAX_IN_VAIN.wanted);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 11 }]);
  });

  it('is asked again behind every write for as long as somebody uses its answer', async () => {
    await run(QUOTE, ['q']);
    for (let n = 1; n <= 3 * MAX_IN_VAIN.wanted; n += 1) {
      await run(SET, [n, 'q']);
      expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: n }]);
    }
    expect(sent).toHaveLength(1 + 3 * MAX_IN_VAIN.wanted);
  });

  it('that comes back after more writes than that is known from then on', async () => {
    await run(QUOTE, ['q']);
    for (let round = 0; round < 3; round += 1) {
      for (let n = 0; n <= MAX_IN_VAIN.untried; n += 1) await run(SET, [n, 'q']);
      await run(QUOTE, ['q']);
    }
    expect(sent.filter(([first]) => first === QUOTE)).toHaveLength(2);
  });

  it('is one of so many at most: the ones asked twice, then the ones asked last', async () => {
    const numbered = (n: number) => `SELECT ${n} AS n FROM "quote" WHERE "id" = ?`;
    for (const n of [0, 0, 1, 2]) await run(numbered(n), ['q']);
    for (let n = 3; n <= MAX_ASKED_BEHIND; n += 1) await run(numbered(n), ['q']);
    await run(SET, [1, 'q']);
    const [, ...behind] = sent[sent.length - 1]!;
    expect(behind).toHaveLength(MAX_ASKED_BEHIND);
    expect(behind).toContain(numbered(0));
    expect(behind).not.toContain(numbered(1));
    expect(behind).toContain(numbered(2));
  });

  it('is left out when the answers together would be large', async () => {
    await db.batch(Array.from({ length: 150 }, (_, n) => `INSERT INTO quote VALUES ('n${n}', 0)`));
    for (const column of ['id', 'total', 'id AS a']) await run(`SELECT ${column} FROM "quote" WHERE id LIKE 'n%'`);
    await run(SET, [1, 'q']);
    expect(sent[sent.length - 1]).toHaveLength(1 + Math.floor(MAX_ROWS_BEHIND / 150));
  });

  it('is sent on its own where a write can reach any table', async () => {
    await db.execute('CREATE VIEW all_lines AS SELECT * FROM quote_line');
    await run(QUOTE, ['q']);
    await run(SET, [1, 'q']);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 1 }]);
    expect(sent).toEqual([[QUOTE], [SET], [QUOTE]]);
  });
});

describe('[#32500] a schema in which a write reaches more than its table', () => {
  it('is asked for once, with the first request', async () => {
    await run(QUOTE, ['q']);
    await run(LINES, ['q']);
    expect(heads.flat().filter((sql) => sql === SCHEMA_QUESTION)).toHaveLength(1);
    expect(heads[0]![0]).toBe(SCHEMA_QUESTION);
  });

  it.each([
    ['a trigger', 'CREATE TRIGGER roll AFTER INSERT ON quote_line BEGIN UPDATE quote SET total = total + NEW.amount WHERE id = NEW.quote; END', QUOTE, { id: 'q', total: 7 }],
    ['a view', 'CREATE VIEW all_lines AS SELECT sum(amount) AS s FROM quote_line WHERE quote = \'q\'', 'SELECT s FROM all_lines WHERE ? = \'q\'', { s: 7 }],
  ])('%s: a write forgets everything', async (_name, ddl, read, after) => {
    await db.execute(ddl);
    await run(read, ['q']);
    await run(read, ['q']);
    expect(sent).toHaveLength(1);
    await run(LINE, ['a', 7]);
    expect(await rowsOf(run(read, ['q']))).toEqual([after]);
  });

  it('a counter of AUTOINCREMENT: the same', async () => {
    await db.execute('CREATE TABLE numbered (id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT)');
    const last = 'SELECT seq FROM sqlite_sequence WHERE name = ?';
    for (const seq of [1, 2]) {
      await run(`INSERT INTO numbered (t) VALUES ('x')`);
      expect(await rowsOf(run(last, ['numbered']))).toEqual([{ seq }]);
    }
  });

  it('a foreign key that cascades: the same', async () => {
    await db.batch([
      'CREATE TABLE note (id TEXT PRIMARY KEY, quote TEXT REFERENCES quote(id) ON DELETE CASCADE)',
      `INSERT INTO note VALUES ('n', 'r')`,
    ]);
    await db.execute('PRAGMA foreign_keys = ON');
    await run('SELECT id FROM note WHERE quote = ?', ['r']);
    await run(`DELETE FROM quote WHERE id = 'r'`);
    expect((await run('SELECT id FROM note WHERE quote = ?', ['r'])).rows).toEqual([]);
    expect(sent).toHaveLength(3);
  });

  it('a virtual table over rows of another one: the same', async () => {
    await db.batch([
      `CREATE VIRTUAL TABLE found USING fts5(quote, content='quote_line')`,
      `INSERT INTO quote_line VALUES ('a', 'old', 1)`,
      `INSERT INTO found (found) VALUES ('rebuild')`,
    ]);
    const read = 'SELECT quote FROM found WHERE found MATCH ?';
    expect(await rowsOf(run(read, ['old']))).toEqual([{ quote: 'old' }]);
    await run(`UPDATE quote_line SET quote = 'new'`);
    expect(await rowsOf(run(read, ['old']))).toEqual([{ quote: 'new' }]);
  });

  it.each([
    'CREATE TRIGGER roll AFTER INSERT ON quote_line BEGIN UPDATE quote SET total = total + NEW.amount WHERE id = NEW.quote; END',
    'CREATE TEMP TRIGGER roll AFTER INSERT ON quote_line BEGIN UPDATE quote SET total = total + NEW.amount WHERE id = NEW.quote; END',
  ])('made by the short transaction itself: the same (%s)', async (ddl) => {
    await run(QUOTE, ['q']);
    await run(ddl);
    await run(QUOTE, ['q']);
    await run(LINE, ['a', 7]);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 7 }]);
  });

  it('a function that makes a new value each time is not kept', () => {
    const reads = new UnitReads();
    const answer = { rows: [], columns: [], columnTypes: [], rowsAffected: 0 } as unknown as ResultSet;
    for (const sql of ['SELECT uuid4() AS v', 'SELECT gen_random_uuid() AS v']) {
      reads.took([sql], [answer]);
      expect(reads.recall([sql])).toBeUndefined();
    }
  });

  it('no answer about the schema: a write forgets everything', () => {
    const reads = new UnitReads();
    const answer = { rows: [], columns: [], columnTypes: [], rowsAffected: 0 } as unknown as ResultSet;
    reads.took([QUOTE], [answer]);
    expect(reads.recall([QUOTE])).toBeDefined();
    reads.took([`UPDATE other SET a = 1`], [answer]);
    expect(reads.recall([QUOTE])).toBeUndefined();
  });
});

describe('[#46215] reads of one row for other columns', () => {
  const WHOLE = 'SELECT * FROM "quote" WHERE "id" = ? LIMIT ?';
  const NAMED = 'SELECT "id", "total" FROM "quote" WHERE "id" = ? ORDER BY "id" ASC LIMIT ?';

  it('take the whole row once, whatever their limit and order, and whether the id is equal or in a list of one', async () => {
    expect(await rowsOf(run(NAMED, ['q', 1]))).toEqual([{ id: 'q', total: 0 }]);
    expect(await rowsOf(run('SELECT "total" FROM "quote" WHERE "id" = ?', ['q']))).toEqual([{ total: 0 }]);
    expect(await rowsOf(run('SELECT "id" FROM "quote" WHERE "id" = ? LIMIT ?', ['q', 7]))).toEqual([{ id: 'q' }]);
    expect(await rowsOf(run('SELECT "id" FROM "quote" WHERE ("id" IN (?)) ORDER BY "id" ASC LIMIT ?', ['q', 1]))).toEqual([{ id: 'q' }]);
    expect(await rowsOf(run(QUOTE, ['q']))).toEqual([{ id: 'q', total: 0 }]);
    expect(sent).toEqual([[WHOLE]]);
  });

  it('answer as the database does: the names, the places, the number of columns, and a row that may be changed', async () => {
    const asked = 'SELECT "total", "id" FROM "quote" WHERE "id" = ?';
    const own = await db.execute({ sql: asked, args: ['q'] });
    await run(QUOTE, ['q']);
    const told = await run(asked, ['q']);
    expect(sent).toHaveLength(1);
    expect({ columns: told.columns, types: told.columnTypes, rows: told.rows, length: told.rows[0]!.length, first: told.rows[0]![0], second: told.rows[0]![1], keys: Object.keys(told.rows[0]!) })
      .toEqual({ columns: own.columns, types: own.columnTypes, rows: own.rows, length: 2, first: 0, second: 'q', keys: ['total', 'id'] });
    (told.rows[0] as Record<string, unknown>).total = 99;
    expect((await run(asked, ['q'])).rows[0]!.total).toBe(0);
  });

  it('know that there is no such row', async () => {
    expect(await rowsOf(run(NAMED, ['none', 1]))).toEqual([]);
    expect(await rowsOf(run('SELECT "total" FROM "quote" WHERE "id" = ?', ['none']))).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('may ask more of the row, in the same words and with the same values', async () => {
    const open = (columns: string, id: string) => `SELECT ${columns} FROM "quote" WHERE ((${id}) AND ("total" IN (SELECT "amount" FROM "quote_line" WHERE "quote" = ? OR "amount" = ?)))`;
    await db.execute(`INSERT INTO quote_line VALUES ('a', 'q', 0)`);
    expect(await rowsOf(run(open('"id"', '"id" IN (?)'), ['q', 'q', 1]))).toEqual([{ id: 'q' }]);
    expect(await rowsOf(run(open('"total"', '"id" = ?'), ['q', 'q', 1]))).toEqual([{ total: 0 }]);
    expect(sent).toHaveLength(1);
    await run(open('"total"', '"id" = ?'), ['q', 'q', 2]);
    await run('SELECT "total" FROM "quote" WHERE "id" = ?', ['q']);
    expect(sent).toHaveLength(3);
  });

  it.each([
    ['UPDATE "quote" SET "total" = 6 WHERE "id" = ?', 'of its table'],
    ['WITH x AS (SELECT 6 AS n) UPDATE quote SET total = (SELECT n FROM x) WHERE id = ?', 'whose table cannot be read'],
  ])('are asked of the database again after a write: %s', async (write) => {
    await run(NAMED, ['q', 1]);
    await run(write, ['q']);
    expect(await rowsOf(run('SELECT "total" FROM "quote" WHERE "id" = ?', ['q']))).toEqual([{ total: 6 }]);
    // Asked behind the write (#45880), or by itself: in both cases the database has answered it.
    expect(sent.slice(1).flat()).toEqual([write, WHOLE]);
  });

  it('are forgotten by a write that brings nothing along', async () => {
    await run(NAMED, ['q', 1]);
    for (let n = 0; n <= MAX_IN_VAIN.wanted; n += 1) await run('UPDATE "quote" SET "total" = ? WHERE "id" = ?', [n, 'q']);
    sent.length = 0;
    expect(await rowsOf(run('SELECT "total" FROM "quote" WHERE "id" = ?', ['q']))).toEqual([{ total: MAX_IN_VAIN.wanted }]);
    expect(sent).toEqual([[WHOLE]]);
  });

  it.each([
    ['an expression', 'SELECT "total" + 1 AS "total" FROM "quote" WHERE "id" = ?'],
    ['a function', 'SELECT upper("id") FROM "quote" WHERE "id" = ?'],
    ['an aggregate', 'SELECT count(*) FROM "quote" WHERE "id" = ?'],
    ['another name', 'SELECT "total" AS "id" FROM "quote" WHERE "id" = ?'],
    ['DISTINCT', 'SELECT DISTINCT "total" FROM "quote" WHERE "id" = ?'],
    ['a join', 'SELECT "total" FROM "quote" JOIN "quote_line" ON 1 WHERE "id" = ?'],
    ['an OFFSET', 'SELECT "total" FROM "quote" WHERE "id" = ? LIMIT 1 OFFSET 1'],
    ['an OR beside the id', 'SELECT "total" FROM "quote" WHERE "id" = ? OR "total" = 0'],
    ['a name without quotes', 'SELECT total FROM "quote" WHERE "id" = ?'],
    ['the id without quotes', 'SELECT "total" FROM "quote" WHERE id = ?'],
    ['a UNION', 'SELECT "total" FROM "quote" WHERE "id" = ? UNION SELECT 1'],
  ])('with %s go to the database as they are', async (_name, asked) => {
    await run(QUOTE, ['q']);
    await run(asked, ['q']).catch(() => undefined);
    expect(sent.slice(1)).toEqual([[asked]]);
  });

  it.each([[0], [-1]])('with the limit %i go to the database: the value counts, not the text', async (limit) => {
    await run(NAMED, ['q', 1]);
    const { rows } = await run(NAMED, ['q', limit]);
    expect(rows).toHaveLength(limit === 0 ? 0 : 1);
    expect(sent).toEqual([[WHOLE], [NAMED]]);
  });

  it('that asked first with an OR beside the id are not sent wider', async () => {
    const either = 'SELECT "id" FROM "quote" WHERE ("id" = ?) OR ("total" = ?)';
    const nested = 'SELECT "id" FROM "quote" WHERE (("id" = ?) AND "total" = ? OR 1)';
    for (const asked of [either, nested]) expect((await run(asked, ['q', 0])).rows).toHaveLength(2);
    expect(sent).toEqual([[either], [nested]]);
  });

  it('answer nothing when an id has two rows, and each is asked as it is', async () => {
    await db.batch(['CREATE TABLE twice (id TEXT, n INTEGER)', `INSERT INTO twice VALUES ('q', 1), ('q', 2)`]);
    const asked = 'SELECT "n" FROM "twice" WHERE "id" = ?';
    expect((await run(asked, ['q'])).rows).toHaveLength(2);
    expect(sent).toEqual([['SELECT * FROM "twice" WHERE "id" = ? LIMIT ?'], [asked]]);
    const limited = `${asked} LIMIT ?`;
    sent.length = 0;
    expect((await run('SELECT "id" FROM "twice" WHERE "id" = ? LIMIT ?', ['q', 1])).rows).toHaveLength(1);
    expect((await run(limited, ['q', 1])).rows).toHaveLength(1);
    expect(sent[sent.length - 1]).toEqual([limited]);
  });

  it('with a name in other letters are answered by the database', async () => {
    const asked = 'SELECT "TOTAL" FROM "quote" WHERE "id" = ?';
    await run(QUOTE, ['q']);
    expect((await run(asked, ['q'])).rows[0]![0]).toBe(0);
    expect(sent[sent.length - 1]).toEqual([asked]);
  });

  it('that name a column the table has not are answered by the database', async () => {
    const asked = 'SELECT "id", "nothing" FROM "quote" WHERE "id" = ?';
    const own = await db.execute({ sql: asked, args: ['q'] }).then(({ rows }) => ({ rows }), (error: Error) => ({ message: error.message }));
    const told = await run(asked, ['q']).then(({ rows }) => ({ rows }), (error: Error) => ({ message: error.message }));
    expect(told).toEqual(own);
  });
});

describe('[#46215] whether a short transaction may have written a table', () => {
  const wrote = (table = 'sys_approval_request') => unit.handle.mayHaveWritten(table);
  beforeEach(async () => {
    await db.execute('CREATE TABLE sys_approval_request (id TEXT PRIMARY KEY)');
  });

  it('it has not before its first write, nor after one to another table', async () => {
    expect(wrote()).toBe(false);
    await run(QUOTE, ['q']);
    await run(LINE, ['a', 1]);
    expect([wrote(), wrote('quote_line'), wrote('QUOTE_LINE')]).toEqual([false, true, true]);
  });

  it.each([
    'INSERT INTO "sys_approval_request" VALUES (?)',
    'insert into SYS_APPROVAL_REQUEST values (?)',
    'INSERT OR IGNORE INTO `sys_approval_request` VALUES (?)',
    'INSERT INTO main.sys_approval_request VALUES (?)',
    'WITH x AS (SELECT 1) INSERT INTO sys_approval_request VALUES (?)',
    'INSERT INTO /* here */ sys_approval_request VALUES (?)',
  ])('it has from the moment it is handed %s', async (write) => {
    await run(QUOTE, ['q']);
    const underWay = run(write, ['r']);
    expect(wrote()).toBe(true);
    await underWay;
    expect(wrote()).toBe(true);
  });

  it('it has when a part around the write was undone, and when the write was refused', async () => {
    await run(QUOTE, ['q']);
    await unit.handle.transaction(async (part) => {
      await run('INSERT INTO sys_approval_request VALUES (?)', ['r'], part);
      expect(part.mayHaveWritten('sys_approval_request')).toBe(true);
      throw new Error('undo');
    }).catch(() => undefined);
    expect(wrote()).toBe(true);
  });

  it('any table, once it wrote one in a schema where a write can reach another', async () => {
    await db.execute('CREATE TRIGGER t AFTER INSERT ON quote_line BEGIN INSERT INTO sys_approval_request VALUES (NEW.id); END');
    await run(QUOTE, ['q']);
    expect(wrote()).toBe(false);
    await run(LINE, ['a', 1]);
    expect(wrote()).toBe(true);
  });
});

describe('[#46325] reads asked for at the same time', () => {
  const TOTAL = 'SELECT "total" FROM "quote" WHERE "id" = ? LIMIT ?';
  const IDS = 'SELECT "id" FROM "quote" ORDER BY "id"';
  const MISSING = 'SELECT "x" FROM "missing"';

  it('are one request, and each caller gets the answer of their own', async () => {
    const [quote, lines, ids] = await Promise.all([run(QUOTE, ['r']), run(LINES, ['q']), run(IDS)]);
    expect(sent).toEqual([[QUOTE, LINES, IDS]]);
    expect([quote.rows[0]!.id, lines.rows[0]!.s, ids.rows.map(({ id }) => id)]).toEqual(['r', null, ['q', 'r']]);
  });

  it('also when each has to compute first, but not when one needs the answer of another', async () => {
    const later = async <T>(read: () => Promise<T>) => { for (let i = 0; i < 50; i += 1) await Promise.resolve(); return read(); };
    await Promise.all([run(LINES, ['q']), later(() => run(IDS))]);
    await run(QUOTE, ['q']).then(() => run(LINES, ['r']));
    expect(sent).toEqual([[LINES, IDS], [QUOTE], [LINES]]);
  });

  it('answer the later ones as if each had been sent on its own', async () => {
    // The read by id goes as the whole row, with or without company.
    const [total] = await Promise.all([run(TOTAL, ['q', 1]), run(IDS)]);
    expect(total.rows.map((row) => ({ ...row }))).toEqual([{ total: 0 }]);
    await Promise.all([run(QUOTE, ['q']), run(IDS), run(LINES, ['q'])]);
    expect(sent).toEqual([['SELECT * FROM "quote" WHERE "id" = ? LIMIT ?', IDS], [LINES]]);
  });

  it('never go in front of a write that was asked for before them', async () => {
    await run(LINES, ['r']);
    const [before, , after] = await Promise.all([run(LINES, ['q']), run(LINE, ['1', 5]), run(LINES, ['q']), run(IDS)]);
    expect([before.rows[0]!.s, after.rows[0]!.s]).toEqual([null, 5]);
    expect(sent.map(([first]) => first)).toEqual([LINES, LINES, LINE, IDS]);
    expect(sent[1]).toEqual([LINES]);
  });

  it('see a write that ended before they were asked, together as well', async () => {
    await Promise.all([run(LINES, ['q']), run(IDS)]);
    await run(LINE, ['1', 5]);
    const [lines] = await Promise.all([run(LINES, ['q']), run(LINES, ['r'])]);
    expect(lines.rows[0]!.s).toBe(5);
  });

  it('of a part and of the code around it are not mixed', async () => {
    await unit.handle.transaction(async (part) => {
      await Promise.all([run(LINES, ['q'], part), run(IDS, [], part)]);
      await run(LINE, ['1', 5], part);
    });
    await Promise.all([run(LINES, ['q']), run(QUOTE, ['q'])]);
    expect(sent.map((request) => request.length)).toEqual([2, 2, 1]);
    // Undone with its part, for the reads that go together too.
    await unit.handle.transaction(async (part) => { await run(LINE, ['2', 7], part); throw new Error('no'); }).catch(() => undefined);
    const [lines] = await Promise.all([run(LINES, ['q']), run(IDS)]);
    expect(lines.rows[0]!.s).toBe(5);
  });

  it('are each asked on their own when the database refuses one, and only that caller is refused', async () => {
    await run(LINE, ['1', 5]);
    sent.length = 0;
    const [lines, missing, ids] = await Promise.allSettled([run(LINES, ['q']), run(MISSING), run(IDS)]);
    expect(missing).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('no such table: missing') } });
    expect([lines, ids]).toMatchObject([{ status: 'fulfilled', value: { rows: [{ s: 5 }] } }, { status: 'fulfilled', value: { rows: [{ id: 'q' }, { id: 'r' }] } }]);
    expect(sent).toEqual([[LINES, MISSING, IDS], [LINES], [MISSING], [IDS]]);
    // What the save wrote before is still there.
    await unit.commit(unit.handle);
    expect((await db.execute('SELECT amount FROM quote_line')).rows).toMatchObject([{ amount: 5 }]);
  });

  it('are at most so many in one request', async () => {
    const answers = await Promise.all(Array.from({ length: MAX_READS_TOGETHER + 3 }, (_, i) => run('SELECT ? AS v', [i])));
    expect(sent.map((request) => request.length)).toEqual([MAX_READS_TOGETHER, 3]);
    expect(answers.map(({ rows }) => rows[0]!.v)).toEqual(answers.map((_, i) => i));
  });
});
