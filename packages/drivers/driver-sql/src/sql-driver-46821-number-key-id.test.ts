// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46821] An id that a number key of an external table cannot be compared with
 * is a 400 on PostgreSQL, SQL Server and Oracle, as it is on MySQL.
 *
 * It was a server fault on the three. The first block asks each live server; no
 * CI job provides SQL Server or Oracle. The second needs none.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import knex from 'knex';
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
import { mapDataError } from '@objectstack/types';
import { forObject } from './builder-object.js';
import { SqlDriver } from './sql-driver.js';
import { assertExactKeyText, assertExactKeys, assertExactRowKeys, primeKeyColumnTypes, type KeyTextFilterHost } from './sql-driver-federated-key-text.js';
import { predicateValueRefusal } from './sql-driver-value-refusal.js';
import {
  EXPECT_MSSQL_FEDERATION, LIVE_CELL_TIMEOUT_MS, MSSQL_FEDERATION_CELL, MYSQL_CELL, ORACLE_CELL, PG_CELL, declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as never;
const NUMBERS = 'os46821_numbers';
const RENAMED = 'os46821_renamed';
const EMPTY = 'os46821_empty';
const SPELT = 'os46821_spelt';
const RETYPED = 'os46821_retyped';
const TRIGGERED = 'os46821_triggered';
const VIEW = 'os46821_view';
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };
const refusedId = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id', code: 'invalid_number' })] };
/** What the caller is answered: a read's error has the envelope, a write's gets it on its way out. */
const statusOf = (error: unknown): number => mapDataError(error, 'ext').status;
/** The words of what this rule refuses, which tell it from what was refused before it: a value that would be rounded or misread. */
const BY_THIS_RULE = /(?:is not a number, and the key is|is outside the range of the key, which is) a number in the database\. Send/;

const long = (text: string, times: number) => text.repeat(times);
/** Spellings a caller could send, by what they could be to a server. */
const SPELLINGS: readonly string[] = [
  // Words, and numbers with something beside them.
  'abc', '12abc', 'abc12', '12 a', 'a 12', '1;5', '_1', '1_', '_12', '12_', '1__2', 'n an', 'x1F', long('x', 5000),
  // Blanks.
  '', ' ', '  ', '\t', '\n', '\v', '\f', '\r', '\u00a0', ' 12', '12 ', ' 12 ', '\t12', '12\t', '12\n', '\n12\n', '\v12', '\f12', '\r12', ' \t12', '\t 12', '12 \t', '12\t ',
  '\u00a012', '12\u00a0', '\u200312', '\u008512', '12\u0085', '\u180e12', '12\u180e', '\ufeff12',
  // Signs.
  '+', '-', '+12', '-12', '+ 12', '- 12', '--12', '-+12', '+-12', '+-', '-\t12', '- \t5', '\t-12', '\t+.5', '-0', '- 0',
  '12-', '12+', '12-3', '12+3', '1.5-2', '-12-', '-12-3', '12-3-', '12--3', '12+-3', '12- 3', ' 12-3 ', '1e5-', '1e5-2', '.5-1', '5.-1', '12-3.5', '12-e3', '1,5-2', '.-1',
  // Points, commas and exponents.
  '.', '+.', '-.', '- .', '.5', '5.', '.0', '0.', '00.00', '1.0', '1.5', '1,5', ',5', '1,000', ',', '0,0', '1,,5', '1,5,', '5,5.5',
  '1e0', '1E2', '1e-0', '1e', '1e ', '1 e5', 'e5', '1e5a', '12e5e5', '1d2', '1f', '1e39', '1e125', '1e126', '1e400', '-1e400',
  // Other spellings of a number.
  '1_2', '0x1F', '0X1f', '+0x1F', '0x_1F', '0o17', '0b101', '-0b1', '0b_1', '0x', '0xg', '0b', '0o', '0b1_', '0x1p3', '0x1.8', '0x1.', '0x.8', '0x.', '0x1p+', '0xp3',
  'nan', 'NaN', ' nan ', '-nan', '+nan', 'nan_', 'nan()', 'nan(1)', 'nan(', 'nan(a b)', '\u0085nan', 'inf', '+inf', '-inf ', '+ inf', 'infinity', '-Infinity',
  'true', 'false', 'TRUE', 'yes', 'no', 'on', 'T', '$12', '\u20ac12', '\u0661\u0662', '\uff11\uff12', '12\0', '12\0x', '1\u00002', '\0',
  // Whole numbers, to and past every range.
  '12', '00012', `${long('0', 50)}12`, '2', '255', '256', '-1', '32767', '32768', '-32768', '-32769', '2147483647', '2147483648', '-2147483648', '-2147483649', '99999999999',
  '9223372036854775807', '9223372036854775808', '-9223372036854775808', '-9223372036854775809', '99999999999999999999', `1${long('0', 60)}`, `1${long('0', 400)}`, long('1', 5000), `${long('0', 5000)}1`,
  // Decimals, to and past every range and scale.
  '999.99', '999.994', '999.995', '-999.995', '1000', '99999999999999999999.5', '214748.3647', '214748.3648', '-214748.3648', '-214748.3649', '214748.36475',
  '922337203685477.5807', '922337203685477.5808', '-922337203685477.5808', '-922337203685477.5809',
];

/**
 * What a server may refuse with a fault of its own, and this rule leaves to it: a
 * spelling another version, encoding or session reads, one past the largest number
 * or the longest text, and a few that name a number up to their last sign.
 */
const LEFT_TO_THE_SERVER: Readonly<Record<string, readonly string[]>> = {
  pg: ['\u00a012', '12\u00a0', '\u008512', '12\u0085', '\u0085nan', '1_2', '0x1F', '0X1f', '+0x1F', '0x_1F', '0o17', '0b101', '-0b1', '0b_1'],
  mssql: ['\ufeff12', `${long('0', 5000)}1`, long('1', 5000)],
  oracle: ['\u00a012', '12\u00a0', '\u008512', '12\u0085', '\u0085nan', '1.0', '1.5', '1,5', ',5', '0,0', '1,000', '1e126', '1e400', '-1e400',
    `1${long('0', 400)}`, long('1', 5000), `${long('0', 5000)}1`, '12-3-', '12- 3', '1,5-2'],
};

const caught = (call: () => Promise<unknown>): Promise<any> =>
  call().then((answer) => { throw new Error(`expected a refusal, got ${JSON.stringify(answer)}`); }, (error) => error);

interface Server {
  readonly dialect: 'pg' | 'mysql' | 'mssql' | 'oracle';
  readonly config: () => object;
  readonly whole: string;
  readonly text: string;
  /** Every number type a key can have there. */
  readonly numbers: readonly string[];
}

function declareServer(label: string, server: Server): void {
  describe(`[#46821] an id that is no number, over a number key (${label})`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    const { dialect, whole, text } = server;
    const quoted = (name: string) => (dialect === 'mysql' ? `\`${name}\`` : dialect === 'mssql' ? `[${name}]` : `"${name}"`);
    const connect = (config: object = {}) => {
      const made = new SqlDriver({ ...server.config(), ...config, schemaMode: 'external' } as never);
      (made as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
      return made;
    };
    const drop = async () => {
      const db = driver.getKnex();
      await db.schema.dropViewIfExists(VIEW);
      for (const table of [NUMBERS, RENAMED, EMPTY, SPELT, RETYPED, TRIGGERED]) await db.schema.dropTableIfExists(table);
      if (dialect === 'pg') await db.raw('drop function if exists os46821_fault()');
    };
    const create = (table: string, columns: Record<string, string>) =>
      driver.getKnex().raw(`create table ${quoted(table)} (${Object.entries(columns).map(([name, type]) => `${quoted(name)} ${type}`).join(', ')})`);
    const textId = { id: { type: 'text' }, title: { type: 'text' }, parent: { type: 'lookup', reference: 'declared' } };
    /** `declared`, `undeclared` and `renamed` read filled tables, `none` an empty one. */
    const register = (made: SqlDriver) => {
      const { id: _id, ...noId } = textId;
      for (const [name, table, fields, columnMap] of [
        ['declared', NUMBERS, textId], ['undeclared', NUMBERS, noId], ['none', EMPTY, textId], ['renamed', RENAMED, textId, { KEY_NO: 'id' }],
      ] as const) {
        made.registerExternalObject({ name, external: { remoteName: table, ...(columnMap && { columnMap }) }, fields } as never);
      }
    };
    const rows = (object: string) => driver.find(object, { orderBy: [{ field: 'title', order: 'asc' }] } as never, BYPASS);
    const isCatalog = (sql: string) => /pg_attribute|information_schema|describe_first_result_set|sys\.|all_tab|user_tab/i.test(sql);

    beforeAll(async () => {
      driver = connect();
      await drop();
      for (const [table, key] of [[NUMBERS, 'id'], [EMPTY, 'id'], [RENAMED, 'KEY_NO']] as const) {
        await create(table, { [key]: `${whole} not null primary key`, title: text, parent: whole });
        if (table !== EMPTY) for (const at of [1, 2, 3]) await driver.getKnex()(table).insert({ [key]: at, title: `t${at}`, parent: 1 });
      }
      register(driver);
    });
    afterAll(async () => {
      await drop();
      await driver.disconnect();
    });

    describe.each(['declared', 'undeclared', 'renamed'])('id %s', (object) => {
      it('is a 400 at every door, inside a transaction too, and no row changes', async () => {
        const before = await rows(object);
        const where = { id: 'abc' };
        const list = { id: { $in: ['1', 'abc'] } };
        for (const [door, call, answer] of [
          ['findOne', (options: never) => driver.findOne(object, { where } as never, options), refusedFilter],
          ['find', (options: never) => driver.find(object, { where } as never, options), refusedFilter],
          ['find a list', (options: never) => driver.find(object, { where: list } as never, options), refusedFilter],
          ['find by a related id', (options: never) => driver.find(object, { where: { parent: 'abc' } } as never, options), refusedFilter],
          ['count', (options: never) => driver.count(object, { where } as never, options), refusedFilter],
          ['aggregate', (options: never) => driver.aggregate(object, { where, aggregations: [{ function: 'count', alias: 'n' }] } as never, options), refusedFilter],
          ['distinct', (options: never) => driver.distinct(object, 'title', where as never, options), refusedFilter],
          ['update', (options: never) => driver.update(object, 'abc', { title: 'x' }, options), refusedId],
          ['delete', (options: never) => driver.delete(object, 'abc', options), refusedId],
          ['bulkDelete', (options: never) => driver.bulkDelete(object, ['1', 'abc'], options), refusedId],
          ['updateMany', (options: never) => driver.updateMany(object, { where: list } as never, { title: 'x' }, options), refusedFilter],
          ['deleteMany', (options: never) => driver.deleteMany(object, { where: list } as never, options), refusedFilter],
        ] as const) {
          const alone = await caught(() => call(BYPASS));
          expect(alone, door).toMatchObject(answer);
          expect(mapDataError(alone, object).status, door).toBe(400);
          expect(await caught(() => driver.getKnex().transaction(async (transaction) => { await call({ bypassTenantAudit: true, transaction } as never); })), `${door} in a transaction`)
            .toMatchObject(answer);
        }
        expect(await rows(object)).toEqual(before);
        expect(before).toHaveLength(3);
      });

      it('finds, changes and deletes nothing else: a good id is answered as before', async () => {
        expect(await driver.findOne(object, { where: { id: '2' } } as never, BYPASS)).toMatchObject({ title: 't2' });
        expect(await driver.find(object, { where: { id: { $in: ['1', '3', '7'] } } } as never, BYPASS)).toHaveLength(2);
        expect(await driver.find(object, { where: { id: { $ne: '1' } } } as never, BYPASS)).toHaveLength(2);
        expect(await driver.find(object, { where: { parent: '1' } } as never, BYPASS)).toHaveLength(3);
        expect(await driver.findOne(object, { where: { id: 2 } } as never, BYPASS)).toMatchObject({ title: 't2' });
        expect(await driver.update(object, '2', { title: 't2' }, BYPASS)).toMatchObject({ title: 't2' });
        expect(await driver.delete(object, '7', BYPASS)).toBe(false);
        expect(await driver.find(object, { where: { id: null } } as never, BYPASS)).toEqual([]);
      });
    });

    it.each<[shape: string, where: object]>([
      ['an equality', { id: 'abc' }],
      ['a list', { id: { $in: ['1', 'abc'] } }],
      ['a list it is not in', { id: { $nin: ['1', 'abc'] } }],
      ['a comparison', { id: { $gt: 'abc' } }],
      ['a range', { id: { $between: ['1', 'abc'] } }],
      ['an inequality', { id: { $ne: 'abc' } }],
      ['a negation', { $not: { id: 'abc' } }],
      ['a related id', { parent: 'abc' }],
      ['a filter that is always true beside it', { $or: [{ id: { $null: false } }, { id: 'abc' }] }],
      ['a filter that is always true beside a related id', { $or: [{ title: { $null: true } }, { title: { $null: false } }, { parent: 'abc' }] }],
      ['a filter that is never true beside it', { title: { $in: [] }, id: 'abc' }],
      ['a filter no row meets beside it', { title: 'none', id: 'abc' }],
      ['a filter every row meets beside it', { $or: [{ title: { $contains: 't' } }, { id: 'abc' }] }],
    ])('%s is a 400 over a filled and an empty table, and an update or a delete by it changes nothing', async (_shape, where) => {
      const before = await rows('declared');
      for (const object of ['declared', 'none']) {
        const filter = () => structuredClone(where) as never;
        for (const [door, call] of [
          ['find', () => driver.find(object, { where: filter() } as never, BYPASS)],
          ['find with no page', () => driver.find(object, { where: filter(), limit: 0 } as never, BYPASS)],
          ['count', () => driver.count(object, { where: filter() } as never, BYPASS)],
          ['updateMany', () => driver.updateMany(object, { where: filter() } as never, { title: 'x' }, BYPASS)],
          ['deleteMany', () => driver.deleteMany(object, { where: filter() } as never, BYPASS)],
        ] as const) {
          expect(await caught(call), `${object} ${door}`).toMatchObject(refusedFilter);
        }
      }
      expect(await rows('declared')).toEqual(before);
    });

    it('a true or a false: PostgreSQL refuses it, and the others read it as 1 or 0', async () => {
      for (const where of [{ id: true }, { parent: true }, { id: { $in: [true, 1] } }]) {
        if (dialect === 'pg') expect(await caught(() => driver.find('undeclared', { where } as never, BYPASS))).toMatchObject(refusedFilter);
        else expect((await driver.find('undeclared', { where } as never, BYPASS)).length).toBeGreaterThan(0);
      }
      // As the text an `id` declared a text is sent as, it is no number anywhere.
      expect(await caught(() => driver.find('declared', { where: { id: 'true' } } as never, BYPASS))).toMatchObject(refusedFilter);
    });

    it('a number out of the range of the key is refused on SQL Server, as on PostgreSQL, and finds nothing on the others', async () => {
      for (const id of ['99999999999', '-99999999999']) {
        for (const where of [{ id }, { parent: id }, { $or: [{ id: { $null: false } }, { id }] }]) {
          const find = () => driver.find('declared', { where } as never, BYPASS);
          if (dialect === 'pg' || dialect === 'mssql') expect(await caught(find), id).toMatchObject(refusedFilter);
          else expect((await find()).length, id).toBe('$or' in where ? 3 : 0);
        }
        const gone = () => driver.delete('declared', id, BYPASS);
        if (dialect === 'mssql') expect(await caught(gone), id).toMatchObject(refusedId);
        else if (dialect !== 'pg') expect(await gone(), id).toBe(false);
      }
      expect(await rows('declared')).toHaveLength(3);
    });

    it.skipIf(dialect === 'mysql')('refuses only what the server refuses, by every number type, with =, > and a list', async () => {
      const wrong: string[] = [];
      const left = new Set<string>();
      let refused = 0;
      const db = driver.getKnex();
      for (const type of server.numbers) {
        await db.schema.dropTableIfExists(SPELT);
        await create(SPELT, { id: type });
        await db(SPELT).insert({ id: 1 });
        // A driver of its own reads the type of this table.
        const judge = connect({ pool: { min: 0, max: 1 } });
        judge.registerExternalObject({ name: 'spelt', external: { remoteName: SPELT }, fields: { id: { type: 'text' } } } as never);
        try {
          for (const id of SPELLINGS) {
            const asked = await Promise.all([db(SPELT).where('id', id), db(SPELT).where('id', '>', id), db(SPELT).whereIn('id', ['1', id])]
              .map((statement) => statement.then(() => true, () => false)));
            const answer = await judge.find('spelt', { where: { id } } as never, BYPASS).then(() => undefined, (error) => error as { status: number; message: string });
            const name = `${type} ${JSON.stringify(id.length > 40 ? `${id.slice(0, 5)}… ${id.length}` : id)}`;
            if (answer?.status === 400 && BY_THIS_RULE.test(answer.message)) {
              refused += 1;
              if (asked.some((read) => read)) wrong.push(`${name}: refused, and the server reads it`);
            } else if (answer?.status === 500 && !LEFT_TO_THE_SERVER[dialect]!.includes(id)) {
              wrong.push(`${name}: still a fault`);
            } else if (answer?.status === 500) left.add(id);
          }
        } finally {
          await judge.disconnect();
        }
      }
      expect(wrong).toEqual([]);
      expect(refused).toBeGreaterThan(50 * server.numbers.length);
      expect(left.size).toBeGreaterThan(0);
    });

    it.skipIf(dialect !== 'oracle')('leaves a comma to the session, and a number from 1e126 up is still a fault', async () => {
      const session = connect({ pool: { min: 1, max: 1 } });
      try {
        register(session);
        await session.getKnex().raw(`alter session set nls_numeric_characters = ',.'`);
        expect(await session.find('declared', { where: { id: '1,0' } } as never, BYPASS)).toHaveLength(1);
        expect(statusOf(await caught(() => session.find('declared', { where: { id: '1.0' } } as never, BYPASS)))).toBe(500);
        expect(await driver.find('declared', { where: { id: '1.0' } } as never, BYPASS)).toHaveLength(1);
        expect(statusOf(await caught(() => driver.find('declared', { where: { id: '1,0' } } as never, BYPASS)))).toBe(500);
        expect(await driver.find('declared', { where: { id: '9e125' } } as never, BYPASS)).toEqual([]);
        for (const id of ['1e126', '1e400']) expect(statusOf(await caught(() => driver.find('declared', { where: { id } } as never, BYPASS))), id).toBe(500);
      } finally {
        await session.disconnect();
      }
    });

    it.skipIf(dialect === 'mysql')('a value the platform supplies stays a fault, at every door and depth, and the caller\'s beside it is refused', async () => {
      const policy = (node: object) => markFilterSubtreeProvenance(structuredClone(node), 'policy');
      const shapes: ReadonlyArray<readonly [string, object]> = [
        ['a value', { id: 'abc' }],
        ['a list', { id: { $in: ['1', 'abc'] } }],
        ['a comparison', { id: { $gt: 'abc' } }],
        ['a range', { id: { $between: ['1', 'abc'] } }],
        ['a related id', { parent: 'abc' }],
        ['below groups', { $or: [{ $and: [{ title: 'none' }, { $or: [{ parent: { $in: ['abc'] } }, { id: { $eq: 'abc' } }] }] }, { $not: { id: 'abc' } }] }],
      ];
      for (const [shape, node] of shapes) {
        for (const where of [() => policy(node), () => ({ $and: [{ title: { $contains: 't' } }, policy(node)] })]) {
          for (const [door, call] of [
            ['find', () => driver.find('declared', { where: where() } as never, BYPASS)],
            ['findOne', () => driver.findOne('declared', { where: where() } as never, BYPASS)],
            ['count', () => driver.count('declared', { where: where() } as never, BYPASS)],
            ['aggregate', () => driver.aggregate('declared', { where: where(), aggregations: [{ function: 'count', alias: 'n' }] } as never, BYPASS)],
            ['distinct', () => driver.distinct('declared', 'title', where() as never, BYPASS)],
            ['updateMany', () => driver.updateMany('declared', { where: where() } as never, { title: 'x' }, BYPASS)],
            ['deleteMany', () => driver.deleteMany('declared', { where: where() } as never, BYPASS)],
          ] as const) {
            expect(statusOf(await caught(call)), `${shape} ${door}`).toBe(500);
          }
        }
        const both = { $and: [policy({ id: { $ne: '2' } }), structuredClone(node)] };
        expect(await caught(() => driver.find('declared', { where: both } as never, BYPASS)), `${shape} of the caller`).toMatchObject(refusedFilter);
      }
      expect(await rows('declared')).toHaveLength(3);
    });

    it.skipIf(dialect === 'mysql')('refuses nothing where the catalog does not answer', async () => {
      const blind = connect();
      try {
        register(blind);
        const client = blind.getKnex().client as { raw: (...args: unknown[]) => unknown };
        const raw = client.raw.bind(client);
        let asked = 0;
        client.raw = (...args) => {
          if (!isCatalog(String(args[0]))) return raw(...args);
          asked += 1;
          return Promise.reject(new Error('catalog unreachable'));
        };
        expect(statusOf(await caught(() => blind.find('declared', { where: { id: 'abc' } } as never, BYPASS)))).toBe(500);
        expect(statusOf(await caught(() => blind.delete('declared', 'abc', BYPASS)))).toBe(500);
        expect(await blind.find('declared', { where: { title: 'none', id: '1' } } as never, BYPASS)).toEqual([]);
        expect(asked).toBeGreaterThan(1);
      } finally {
        await blind.disconnect();
      }
    });

    it.skipIf(dialect === 'mysql').each([false, true])('a key another connection changed to a text is asked for again before it refuses (in an open transaction: %s)', async (open) => {
      await driver.getKnex().schema.dropTableIfExists(RETYPED);
      await create(RETYPED, { id: whole, title: text });
      const fresh = connect();
      const other = connect();
      const now = Date.now.bind(Date);
      let later = 0;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
      try {
        fresh.registerExternalObject({ name: 'retyped', external: { remoteName: RETYPED }, fields: { id: { type: 'text' }, title: { type: 'text' } } } as never);
        const within = async (call: (options: never) => Promise<void>) => {
          if (!open) return call(BYPASS);
          return fresh.getKnex().transaction(async (transaction) => {
            await transaction.raw(dialect === 'oracle' ? 'select 1 from dual' : 'select 1');
            await call({ bypassTenantAudit: true, transaction } as never);
          });
        };
        await within(async (options) => {
          expect(await caught(() => fresh.find('retyped', { where: { id: 'abc' } } as never, options))).toMatchObject(refusedFilter);
          expect(await caught(() => fresh.delete('retyped', 'abc', options))).toMatchObject(refusedId);
          await other.getKnex().raw(dialect === 'pg' ? `alter table "${RETYPED}" alter column "id" type varchar(20)`
            : dialect === 'mssql' ? `alter table [${RETYPED}] alter column [id] nvarchar(20)` : `alter table "${RETYPED}" modify ("id" varchar2(20))`);
          await other.getKnex()(RETYPED).insert({ id: 'abc', title: 'a' });
          later = 10_000;
          expect(await fresh.find('retyped', { where: { id: 'abc' } } as never, options)).toHaveLength(1);
          expect(await fresh.update('retyped', 'abc', { title: 'b' }, options)).toMatchObject({ title: 'b' });
        });
      } finally {
        clock.mockRestore();
        await fresh.disconnect();
        await other.disconnect();
      }
    });

    it.skipIf(dialect === 'mysql')('a cast in a view and a statement of a trigger stay a fault', async () => {
      const db = driver.getKnex();
      await db.raw(`create view ${quoted(VIEW)} as select ${quoted('id')}, ${quoted('title')}, cast(${quoted('title')} as ${whole}) as ${quoted('amount')} from ${quoted(NUMBERS)}`);
      driver.registerExternalObject({ name: 'cast', external: { remoteName: VIEW }, fields: { id: { type: 'text' }, title: { type: 'text' }, amount: { type: 'number' } } } as never);
      expect(statusOf(await caught(() => driver.find('cast', { where: { id: '1', amount: 5 } } as never, BYPASS)))).toBe(500);
      expect(await caught(() => driver.find('cast', { where: { id: 'abc' } } as never, BYPASS))).toMatchObject(refusedFilter);

      await create(TRIGGERED, { id: `${whole} not null primary key`, title: text });
      await db(TRIGGERED).insert({ id: 1, title: 'abc' });
      if (dialect === 'pg') {
        await db.raw(`create function os46821_fault() returns trigger language plpgsql as $$ begin perform old.title::int; return old; end $$`);
        await db.raw(`create trigger os46821_trigger before delete on "${TRIGGERED}" for each row execute function os46821_fault()`);
      } else if (dialect === 'mssql') {
        await db.raw(`create trigger os46821_trigger on [${TRIGGERED}] after delete as begin declare @n int; select @n = cast(title as int) from deleted; end`);
      } else {
        await db.raw(`create trigger "os46821_trigger" before delete on "${TRIGGERED}" for each row declare n number; begin n := to_number(:old."title"); end;`);
      }
      driver.registerExternalObject({ name: 'triggered', external: { remoteName: TRIGGERED }, fields: { id: { type: 'text' }, title: { type: 'text' } } } as never);
      expect(statusOf(await caught(() => driver.delete('triggered', '1', BYPASS)))).toBe(500);
      expect(await caught(() => driver.delete('triggered', 'abc', BYPASS))).toMatchObject(refusedId);
      expect(await driver.count('triggered', {} as never, BYPASS)).toBe(1);
    });

    it('a good id asks the catalog nothing on a warm driver, and a refused one once in ten seconds', async () => {
      const warm = connect();
      const now = Date.now.bind(Date);
      let later = 0;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + later);
      try {
        register(warm);
        let asked = 0;
        warm.getKnex().on('query', ({ sql }: { sql: string }) => { if (isCatalog(sql)) asked += 1; });
        const cost = async (call: () => Promise<unknown>) => { asked = 0; await call().catch(() => undefined); return asked; };
        const good = [
          () => warm.find('declared', { where: { id: '2' } } as never, BYPASS), () => warm.find('declared', { where: { id: { $in: ['1', '2'] } } } as never, BYPASS),
          () => warm.find('declared', { where: { parent: '1' } } as never, BYPASS), () => warm.update('declared', '2', { title: 't2' }, BYPASS), () => warm.delete('declared', '7', BYPASS),
        ];
        const bad = [() => warm.find('declared', { where: { id: 'abc' } } as never, BYPASS), () => warm.delete('declared', 'abc', BYPASS)];
        for (const call of [...good, ...bad]) await call().catch(() => undefined);
        later += 60_000;
        for (const [at, call] of good.entries()) expect(await cost(call), `good ${at}`).toBe(0);
        if (dialect === 'mysql') return;
        for (const call of bad) {
          later += 10_000;
          expect(await cost(call)).toBe(1);
          for (let i = 0; i < 5; i += 1) expect(await cost(call)).toBe(0);
        }
      } finally {
        clock.mockRestore();
        await warm.disconnect();
      }
    });
  });
}

declareDialectCell(PG_CELL, 'an id that is no number (#46821)', (cell) => declareServer(cell.label, {
  dialect: 'pg', config: () => cell.config(), whole: 'int', text: 'varchar(20)',
  numbers: ['int2', 'int4', 'int8', 'numeric', 'numeric(5,2)', 'float4', 'float8'],
}));
declareDialectCell(MYSQL_CELL, 'an id that is no number (#46821)', (cell) => declareServer(cell.label, {
  dialect: 'mysql', config: () => cell.config(), whole: 'int', text: 'varchar(20)', numbers: [],
}));
declareDialectCell(ORACLE_CELL, 'an id that is no number (#46821)', (cell) => declareServer(cell.label, {
  dialect: 'oracle', config: () => cell.config(), whole: 'number(9)', text: 'varchar2(20)',
  numbers: ['number', 'number(9)', 'number(5,2)', 'float', 'binary_float', 'binary_double'],
}));
if (MSSQL_FEDERATION_CELL.available) {
  declareServer(MSSQL_FEDERATION_CELL.label, {
    dialect: 'mssql', config: () => MSSQL_FEDERATION_CELL.config(), whole: 'int', text: 'nvarchar(20)',
    numbers: ['bit', 'tinyint', 'smallint', 'int', 'bigint', 'decimal(5,2)', 'decimal(20,0)', 'smallmoney', 'money', 'real', 'float'],
  });
} else {
  it.skipIf(!EXPECT_MSSQL_FEDERATION)(`[#46821] SQL Server: ${MSSQL_FEDERATION_CELL.env} names no server, the cell did not run`, () => {
    expect.fail(`${MSSQL_FEDERATION_CELL.env} is unset while OS_EXPECT_MSSQL_FEDERATION=1.`);
  });
}

// ── With no server ───────────────────────────────────────────────────────────

/** An external table `ext` of the dialect, whose catalog answers `columns`; `ref` holds a related record's id. */
function over(client: 'mssql' | 'oracledb' | 'pg' | 'mysql2', columns: Record<string, { type: string; digits?: number; precision?: number }>) {
  const db = knex({ client });
  const raw = vi.fn(async () => (client === 'pg'
    ? { rows: Object.entries(columns).map(([name, { type }]) => ({ name, type, modifier: -1 })) }
    : Object.entries(columns).map(([column_name, { type, digits, precision }]) => ({ column_name, type_name: type, digits: digits ?? null, total_digits: precision ?? null }))));
  (db.client as { raw: unknown }).raw = raw;
  const host = {
    knex: db,
    getBuilder: (object: string) => forObject(db(object), object),
    remoteColumn: (_object: string, _field: string, local: string) => local,
    physicalTableByObject: { ext: 'ext' },
    managedObjectFields: new Map(),
    valueShapeFields: { ext: { id: { type: 'text' }, n: { type: 'text' }, ref: { type: 'lookup' }, done: { type: 'boolean' } } },
    booleanFields: { ext: ['done'] },
  } as unknown as Parameters<typeof assertExactRowKeys>[0] & KeyTextFilterHost;
  const filter = async (field: string, value: unknown) => {
    const where = { [field]: value };
    await primeKeyColumnTypes(host, 'ext', where);
    assertExactKeyText(host, 'ext', field, field, '=', value, where);
  };
  return { host, raw, filter };
}

describe('[#46821] an id over a number key, with no server', () => {
  const NUMBER = {
    pg: { type: 'int4' }, mssql: { type: 'int', digits: 0, precision: 10 }, oracledb: { type: 'NUMBER', digits: 0, precision: 9 },
  } as const;

  it.each(['pg', 'mssql', 'oracledb'] as const)('%s: judges the key and a related id where they are compared, and no other column and no stored row', async (client) => {
    const { host, raw, filter } = over(client, { id: NUMBER[client], ref: NUMBER[client], n: NUMBER[client] });
    await expect(filter('n', 'abc')).resolves.toBeUndefined();
    for (const id of ['abc', '1x', 'true']) {
      await expect(filter('id', id), id).rejects.toMatchObject(refusedFilter);
      await expect(filter('ref', id), id).rejects.toMatchObject(refusedFilter);
      await expect(assertExactKeys(host, 'ext', ['1', id]), id).rejects.toMatchObject(refusedId);
      await expect(assertExactRowKeys(host, 'ext', [{ id, ref: id }]), id).resolves.toBeUndefined();
    }
    for (const id of ['1', ' 1 ', '-1', 5, null, undefined]) {
      await expect(filter('id', id), String(id)).resolves.toBeUndefined();
      await expect(assertExactKeys(host, 'ext', [id]), String(id)).resolves.toBeUndefined();
    }
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it.each(['pg', 'mssql', 'oracledb'] as const)('%s: the refusal says what to send, and neither the field nor the value', async (client) => {
    const { filter } = over(client, { id: NUMBER[client] });
    const error = await caught(() => filter('id', 'zq-secret'));
    expect(error.message).toMatch(BY_THIS_RULE);
    expect(error.message + JSON.stringify(error)).not.toContain('zq-secret');
  });

  it.each(['pg', 'mssql', 'oracledb'] as const)('%s: a key kept as text takes any id', async (client) => {
    const { host, filter } = over(client, { id: { type: { pg: 'varchar', mssql: 'nvarchar', oracledb: 'VARCHAR2' }[client] } });
    for (const id of ['abc', '', '1x', true]) {
      await expect(filter('id', id)).resolves.toBeUndefined();
      await expect(assertExactKeys(host, 'ext', [id])).resolves.toBeUndefined();
    }
  });

  it('a true or a false is refused on PostgreSQL alone, and not for a field declared a boolean', async () => {
    const pg = over('pg', { id: NUMBER.pg, done: NUMBER.pg });
    await expect(pg.filter('id', true)).rejects.toMatchObject(refusedFilter);
    await expect(pg.filter('done', true)).resolves.toBeUndefined();
    for (const client of ['mssql', 'oracledb'] as const) await expect(over(client, { id: NUMBER[client] }).filter('id', true), client).resolves.toBeUndefined();
  });

  it('a filter that holds no text asks the types of a table for nothing', async () => {
    const { host, raw } = over('pg', { id: NUMBER.pg, n: { type: 'varchar' } });
    await primeKeyColumnTypes(host, 'ext', { n: 5, id: 5 });
    expect(raw).not.toHaveBeenCalled();
  });

  // [#45994] The column may be one that is no text, which `LIKE` cannot read, or the bits of one.
  it.each([{ n: 'abc' }, { id: '5' }, { id: { $contains: 'abc' } }])('a filter that looks for a text asks them once: %j', async (where) => {
    const { host, raw } = over('pg', { id: NUMBER.pg, n: { type: 'varchar' } });
    await primeKeyColumnTypes(host, 'ext', where);
    await primeKeyColumnTypes(host, 'ext', where);
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('PostgreSQL\'s own error over a number stays unclaimed after the statement: it names no column', () => {
    const cast = Object.assign(new Error('select 1 - invalid input syntax for type integer: "x"'), { code: '22P02' });
    expect(predicateValueRefusal(cast)).toBeUndefined();
  });

  it('a managed table and SQLite are judged as before', async () => {
    const { host, raw, filter } = over('pg', { id: NUMBER.pg });
    (host.managedObjectFields as Map<string, unknown>).set('ext', new Set(['id']));
    // The builder of a managed object carries no object (`getBuilder`).
    Object.assign(host, { physicalTableByObject: {}, getBuilder: (object: string) => host.knex(object) });
    await expect(filter('id', 'abc')).resolves.toBeUndefined();
    await expect(assertExactKeys(host, 'ext', ['abc'])).resolves.toBeUndefined();
    expect(raw).not.toHaveBeenCalled();

    const sqlite = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external' } as never);
    try {
      await sqlite.getKnex().raw('create table ext (id integer primary key, title text)');
      await sqlite.getKnex()('ext').insert({ id: 1, title: 'a' });
      sqlite.registerExternalObject({ name: 'ext', external: { remoteName: 'ext' }, fields: { id: { type: 'text' }, title: { type: 'text' } } } as never);
      expect(await sqlite.find('ext', { where: { id: 'abc' } } as never, BYPASS)).toEqual([]);
      expect(await sqlite.find('ext', { where: { id: '1' } } as never, BYPASS)).toHaveLength(1);
      expect(await sqlite.delete('ext', 'abc', BYPASS)).toBe(false);
    } finally {
      await sqlite.disconnect();
    }
  });
});
