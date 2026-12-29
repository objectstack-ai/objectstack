// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42834] A value PostgreSQL or MySQL will not store is refused
 * `VALIDATION_FAILED` / 400 naming its field, and a predicate value holding
 * U+0000 on PostgreSQL is refused `INVALID_FILTER` / 400. Both were a 500
 * `DATABASE_ERROR`, and an upsert of a bad date on MySQL was a 409
 * `UNIQUE_VIOLATION`, because the statement text says `on duplicate key`.
 *
 * The live cells need real servers (`OS_TEST_POSTGRES_URL`,
 * `OS_TEST_MYSQL_URL`); see `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapDataError } from '@objectstack/types';
import { SqlDriver } from './sql-driver.js';
import { writeValueRefusal, type ValueRefusalHost } from './sql-driver-value-refusal.js';
import {
  DIALECT_CELLS,
  MYSQL_CELL,
  PG_CELL,
  currentLiveSchema,
  declareDialectCell,
  type DialectCell,
} from './live-dialect-matrix.testkit.js';

const T = 'os42834_values';
const X = 'os42834_remote';
const W = 'os42834_widths';
const FIELDS = {
  title: { type: 'text' },
  notes: { type: 'textarea' },
  body: { type: 'markdown' },
  site: { type: 'url' },
  mail: { type: 'email' },
  day: { type: 'date' },
  at: { type: 'datetime' },
  clock: { type: 'time' },
  stars: { type: 'rating' },
  amount: { type: 'number' },
  done: { type: 'boolean' },
  extra: { type: 'json' },
};

const caught = async (run: () => Promise<unknown>): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a refusal, and the call was answered');
};

/** The envelope, at the driver and at the HTTP mapping, with no value and no dialect word in the text. */
function expectRefused(error: any, fields: Array<[field: string, code: string]>, secret?: string): void {
  expect({ code: error.code, status: error.status }).toEqual({ code: 'VALIDATION_FAILED', status: 400 });
  expect(error.fields.map((f: any) => [f.field, f.code])).toEqual(fields);
  const answer = mapDataError(error, T);
  expect(answer.status).toBe(400);
  expect(answer.body).toMatchObject({ code: 'VALIDATION_FAILED', fields: error.fields });
  const text = JSON.stringify(answer.body) + JSON.stringify(error);
  expect(text).not.toMatch(/insert into|update |select |\$\d|at row|character varying/i);
  if (secret) expect(text).not.toContain(secret);
}

/** Refused on both servers, whichever words each of them uses. */
const BOTH: Array<[label: string, field: string, value: unknown, code: string]> = [
  ['an empty date', 'day', '', 'invalid_date'],
  ['a boolean date', 'day', true, 'invalid_date'],
  ['a word for a date', 'day', 'zz-secret', 'invalid_date'],
  ['an empty datetime', 'at', '', 'invalid_date'],
  ['a boolean datetime', 'at', false, 'invalid_date'],
  ['an impossible datetime', 'at', '2024-13-45T00:00:00Z', 'invalid_date'],
  ['a word for a time', 'clock', 'zzsecret', 'invalid_time'],
  ['a time in an unknown zone', 'clock', '10:00 zz/secret', 'invalid_time'],
  ['a rating past the integer range', 'stars', 1e12, 'max_value'],
  ['a rating below the integer range', 'stars', -1e12, 'min_value'],
  ['a number past the column precision', 'amount', 1e40, 'max_value'],
  ['a word for a number', 'amount', 'zz-secret', 'invalid_number'],
  ['a word for a boolean', 'done', 'zz-secret', 'invalid_boolean'],
  ['a 256-character url', 'site', `h${'x'.repeat(255)}`, 'max_length'],
];

const PG_ONLY: typeof BOTH = [
  ['an empty time', 'clock', '', 'invalid_time'],
  ['a boolean time', 'clock', true, 'invalid_time'],
  ['NUL in a text', 'title', 'zz\0secret', 'invalid_format'],
  ['NUL in a text area', 'notes', 'zz\0secret', 'invalid_format'],
];

const MYSQL_ONLY: typeof BOTH = [
  ['a text area of 65,536 characters', 'notes', 'x'.repeat(65_536), 'max_length'],
  ['a text area of 22,000 Chinese characters', 'notes', '中'.repeat(22_000), 'max_length'],
  ['a markdown of 70,000 characters', 'body', 'x'.repeat(70_000), 'max_length'],
];

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'a refused value names its field (#42834)', (c: DialectCell) => {
    describe(`a value ${c.label} will not store (#42834)`, () => {
      let driver: SqlDriver;
      let id: string;
      const isPg = c.id === 'pg';

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.execute(`drop table if exists ${T}`);
        await driver.execute(`drop table if exists ${X}`);
        await driver.initObjects([{ name: T, fields: FIELDS }] as never);
        id = String((await driver.create(T, { title: 'kept' })).id);
      });

      afterAll(async () => {
        await driver.execute(`drop table if exists ${T}`).catch(() => {});
        await driver.execute(`drop table if exists ${X}`).catch(() => {});
        await driver.disconnect();
      });

      it.each([...BOTH, ...(isPg ? PG_ONLY : MYSQL_ONLY)])('create refuses %s', async (_label, field, value, code) => {
        const error = await caught(() => driver.create(T, { title: 'other', ...{ [field]: value } }));
        expectRefused(error, [[field, code]], 'secret');
      });

      it('every write door gives the same answer, and stores nothing', async () => {
        const bad = { day: '' };
        const doors: Record<string, () => Promise<unknown>> = {
          update: () => driver.update(T, id, bad),
          updateMany: () => driver.updateMany(T, { where: { title: 'kept' } } as never, bad),
          bulkCreate: () => driver.bulkCreate(T, [{ title: 'fine' }, { title: 'bad', ...bad }]),
          bulkUpdate: () => driver.bulkUpdate(T, [{ id, data: bad }] as never),
          upsert: () => driver.upsert(T, { id: 'fresh', ...bad }, ['id']),
          'upsert over a stored row': () => driver.upsert(T, { id, title: 'moved', ...bad }, ['id']),
        };
        for (const [door, run] of Object.entries(doors)) {
          const error = await caught(run);
          expect(error.fields, door).toHaveLength(1);
          expectRefused(error, [['day', 'invalid_date']]);
        }
        const rows = await driver.find(T, {} as never);
        expect(rows.map((r) => [r.id, r.title])).toEqual([[id, 'kept']]);
      });

      it('names the field that is over, not a long text beside it, and every field that is', async () => {
        const long = 'x'.repeat(300);
        const one = await caught(() => driver.create(T, { title: long, notes: long, extra: { long }, site: long }));
        expectRefused(one, [['site', 'max_length']]);
        const two = await caught(() => driver.create(T, { site: long, mail: long }));
        // PostgreSQL does not say which; both are over. MySQL names the first it met.
        expect(two.fields.map((f: any) => f.field).sort()).toEqual(isPg ? ['mail', 'site'] : ['mail']);
      });

      // PostgreSQL states the limit and not the column; MySQL names the column.
      const widths: Array<[label: string, row: Record<string, unknown>, field: string]> = [
        ['not a longer url whose column takes it', { site: 'x'.repeat(300), mail: 'x'.repeat(256) }, 'mail'],
        ['not a multi-select stored as JSON', { tags: Array.from({ length: 60 }, (_, i) => `option_${i}`), mail: 'x'.repeat(256) }, 'mail'],
        ['a unique text of a narrow column, not a longer email', { code: 'x'.repeat(30), mail: 'x'.repeat(100) }, 'code'],
        ['an id, not a longer url', { id: 'x'.repeat(256), site: 'x'.repeat(300) }, 'id'],
      ];
      it.each(widths)('names the field whose column has the limit: %s', async (_label, row, field) => {
        await driver.execute(`drop table if exists ${W}`);
        await driver.initObjects([{
          name: W,
          fields: {
            site: { type: 'url', maxLength: 2000 },
            mail: { type: 'email' },
            tags: { type: 'select', multiple: true, options: [] },
            code: { type: 'text', unique: true, maxLength: 20 },
          },
        }] as never);
        try {
          expectRefused(await caught(() => driver.create(W, row)), [[field, 'max_length']]);
          const { id: _, ...change } = row;
          if (field === 'id') return;
          const stored = await driver.create(W, { mail: 'kept' });
          expectRefused(await caught(() => driver.update(W, String(stored.id), change)), [[field, 'max_length']]);
          expectRefused(await caught(() => driver.updateMany(W, { where: { mail: 'kept' } } as never, change)), [[field, 'max_length']]);
        } finally {
          await driver.execute(`drop table ${W}`);
        }
      });

      it('on a table whose columns are not the declared ones, names a field only when a single one is over', async () => {
        await driver.execute(`drop table if exists ${W}`);
        await driver.initObjects([{ name: W, fields: { site: { type: 'url' }, mail: { type: 'email' } } }] as never);
        try {
          await driver.execute(isPg ? `alter table ${W} alter column mail type varchar(40)` : `alter table ${W} modify mail varchar(40)`);
          const long = 'x'.repeat(50);
          expectRefused(await caught(() => driver.create(W, { mail: long })), [['mail', 'max_length']]);
          const both = await caught(() => driver.create(W, { site: long, mail: long }));
          expectRefused(both, isPg ? [] : [['mail', 'max_length']]);
          if (isPg) expect(both.message).toBe(`A value of this '${W}' record is longer than its database column can store (at most 40 characters).`);
        } finally {
          await driver.execute(`drop table ${W}`);
        }
      });

      it('names the declared field of a mapped column, and never the remote name', async () => {
        await driver.execute(`create table ${X} (remote_id varchar(40) primary key, remote_day date)`);
        driver.registerExternalObject({
          name: 'visit',
          fields: { id: { type: 'text' }, day: { type: 'date' } },
          external: { remoteName: X, writable: true, columnMap: { remote_id: 'id', remote_day: 'day' } },
        } as never);
        const error = await caught(() => driver.create('visit', { id: 'v1', day: '' }));
        expectRefused(error, [['day', 'invalid_date']]);
        expect(JSON.stringify([error.message, error.fields])).not.toContain('remote_');
      });

      it('a refusal that is not about a value stays what it was', async () => {
        const twice = await caught(() => driver.create(T, { id }));
        expect(mapDataError(twice, T)).toMatchObject({ status: 409, body: { code: 'UNIQUE_VIOLATION' } });
        const unknown = await caught(() => driver.create(T, { no_such_column: 'x' }));
        expect(unknown.code).not.toBe('VALIDATION_FAILED');
        // Refused while a predicate was read, not while a value was stored.
        if (isPg) {
          const read = await caught(() => driver.find(T, { where: { amount: 'abc' } } as never));
          expect({ code: read.code, status: read.status }).toEqual({ code: 'DATABASE_ERROR', status: 500 });
        }
      });

      it('a value a trigger wrote is not blamed on the caller', async () => {
        const audit = `${T}_audit`;
        const table = isPg ? `"${currentLiveSchema()}"."${audit}"` : `\`${audit}\``;
        await driver.execute(`drop table if exists ${table}`);
        await driver.execute(`create table ${table} (note varchar(3))`);
        if (isPg) {
          await driver.execute(
            `create or replace function ${T}_fn() returns trigger language plpgsql as 'begin insert into ${table} values (''too long''); return new; end'`,
          );
          await driver.execute(`create trigger ${T}_tr before insert on ${T} for each row execute function ${T}_fn()`);
        } else {
          await driver.execute(`create trigger ${T}_tr before insert on ${T} for each row insert into ${table} values ('too long')`);
        }
        try {
          const error = await caught(() => driver.create(T, { title: 'a' }));
          expect(error.code).not.toBe('VALIDATION_FAILED');
          expect(mapDataError(error, T).status).toBe(500);
        } finally {
          await driver.execute(isPg ? `drop trigger ${T}_tr on ${T}` : `drop trigger ${T}_tr`);
          await driver.execute(`drop table ${table}`);
        }
      });

      const NUL = 'a\0b';
      const reads: Record<string, () => Promise<unknown>> = {
        'an equality filter': () => driver.find(T, { where: { title: NUL } } as never),
        'a contains filter': () => driver.find(T, { where: { title: { $contains: NUL } } } as never),
        'a list filter': () => driver.find(T, { where: { title: { $in: ['a', NUL] } } } as never),
        'a read by id': () => driver.findOne(T, { where: { id: NUL } } as never),
        'a count': () => driver.count(T, { where: { title: NUL } } as never),
        'a distinct': () => driver.distinct(T, 'title', { title: NUL } as never),
        'an aggregate': () =>
          driver.aggregate(T, { where: { title: NUL }, aggregations: [{ function: 'count', alias: 'n' }] } as never),
        'a raw statement': () => driver.execute(`select * from ${T} where title = ?`, [NUL]),
        'an update by id': () => driver.update(T, NUL, { title: 'x' }),
        'an update by filter': () => driver.updateMany(T, { where: { title: NUL } } as never, { notes: 'x' }),
        'a delete by id': () => driver.delete(T, NUL),
        'a delete by filter': () => driver.deleteMany(T, { where: { title: NUL } } as never),
        'a bulk delete': () => driver.bulkDelete(T, [NUL]),
      };
      it.each(Object.keys(reads))('NUL in %s', async (name) => {
        if (!isPg) {
          await reads[name](); // MySQL compares it like any other character.
          return;
        }
        const error = await caught(reads[name]);
        expect({ code: error.code, status: error.status }).toEqual({ code: 'INVALID_FILTER', status: 400 });
        expect(mapDataError(error, T)).toMatchObject({ status: 400, body: { code: 'INVALID_FILTER' } });
        expect(error.message).not.toContain(NUL);
      });

      // [label, filter, refused by MySQL too]: MySQL reads a boolean, and any number, where PostgreSQL does not.
      const comparands: Array<[string, Record<string, unknown>, boolean]> = [
        ['an empty string on a date', { day: '' }, true],
        ['a boolean on a date', { day: true }, false],
        ['an empty string on a datetime', { at: '' }, true],
        ['a boolean on a datetime', { at: true }, false],
        ['an empty string on a time', { clock: '' }, false],
        ['a boolean on a time', { clock: true }, false],
        ['a rating past the integer range', { stars: 1e12 }, false],
        ['a rating JavaScript spells with an exponent', { stars: 1e40 }, false],
      ];
      it.each(comparands)('a filter comparing %s', async (_label, where, onMysql) => {
        const doors: Array<() => Promise<unknown>> = [
          () => driver.find(T, { where } as never),
          () => driver.count(T, { where } as never),
          () => driver.distinct(T, 'title', where as never),
          () => driver.aggregate(T, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never),
          () => driver.execute(`select * from ${T} where ${Object.keys(where)[0]} = ?`, Object.values(where)),
        ];
        for (const door of doors) {
          if (!isPg && !onMysql) {
            await door();
            continue;
          }
          const error = await caught(door);
          expect({ code: error.code, status: error.status }).toEqual({ code: 'INVALID_FILTER', status: 400 });
          expect(mapDataError(error, T)).toMatchObject({ status: 400, body: { code: 'INVALID_FILTER' } });
          expect(error.message).not.toMatch(/insert into|select |\$\d|Incorrect|syntax/);
        }
      });

      it('an update or a delete by such a filter answers the same, and touches nothing', async () => {
        const before = await driver.count(T);
        for (const door of [
          () => driver.updateMany(T, { where: { day: '' } } as never, { notes: 'x' }),
          () => driver.deleteMany(T, { where: { day: '' } } as never),
        ]) {
          const error = await caught(door);
          expect({ code: error.code, status: error.status }).toEqual({ code: 'INVALID_FILTER', status: 400 });
        }
        expect(await driver.count(T)).toBe(before);
      });

      it('a raw statement with the value written in its text stays a fault', async () => {
        const error = await caught(() => driver.execute(`select * from ${T} where day = 'zz-secret'`));
        expect({ code: error.code, status: error.status }).toEqual({ code: 'DATABASE_ERROR', status: 500 });
      });
    });
  });
}

describe('SQLite stores what it stored (#42834)', () => {
  it('no value above is refused where the database takes it', async () => {
    const driver = new SqlDriver(DIALECT_CELLS.find((c) => c.id === 'sqlite')!.config());
    await driver.initObjects([{ name: T, fields: FIELDS }] as never);
    const stored = await driver.create(T, { notes: 'x'.repeat(70_000), site: 'x'.repeat(300), title: 'a\0b', day: '' });
    expect([String(stored.notes).length, String(stored.site).length, stored.title]).toEqual([70_000, 300, 'a\0b']);
    await driver.disconnect();
  });
});

describe('an error that traces to no written value is not a refusal (#42834)', () => {
  const host: ValueRefusalHost = {
    getBuilder: undefined as never,
    remoteColumn: ((_o: string, field: string, local: string) => (field === 'day' ? 'remote_day' : local)) as never,
    valueShapeFields: { visit: { day: { type: 'date' } } } as never,
  };
  const pg = (code: string, diagnostic: string, extra: object = {}) =>
    Object.assign(new Error(`insert into "t" ("remote_day", "stray") values ($1, $2) - ${diagnostic}`), { code, ...extra });
  const row = { remote_day: 'x', stray: 'y' };

  it.each([
    ['a constraint', pg('23503', 'violates foreign key constraint')],
    ['a dropped connection', pg('57P01', 'terminating connection')],
    ['a denied table', pg('42501', 'permission denied for table t')],
    ['a cast with no parameter', pg('22P02', 'invalid input syntax for type integer: "x"')],
    ['a parameter the statement does not have', pg('22P02', 'invalid input syntax for type date: "x"', { where: 'unnamed portal parameter $9' })],
    ['a length no written value passes', pg('22001', 'value too long for type character varying(255)')],
    ['a plain Error', new Error('boom')],
  ])('%s', (_label, error) => {
    expect(writeValueRefusal(host, 'visit', [row], error)).toBeUndefined();
  });

  it('a mapped object column with no declared field is refused without its remote name', () => {
    const error: any = writeValueRefusal(host, 'visit', [row], pg('22P02', 'invalid input syntax for type integer: "y"', { where: 'unnamed portal parameter $2' }));
    expect({ code: error.code, status: error.status, fields: error.fields }).toEqual({ code: 'VALIDATION_FAILED', status: 400, fields: [] });
    expect(error.message).not.toContain('stray');
  });
});
