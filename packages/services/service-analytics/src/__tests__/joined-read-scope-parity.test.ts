// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46536] A dataset query answers one number, whichever strategy runs it and
 * whichever measure stands beside it, for a reader who may read some of the
 * related records.
 *
 * The native SQL strategy put a joined object's read scope in the `WHERE` of the
 * statement, so a record whose related record the reader may not read was left
 * out of every measure. The scope now stands in the `ON` of the join.
 *
 * The second half is the other side of that move: such a record stays in the
 * statement, so nothing of its related record may come out of it.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set, each in a database of its own.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ReadableIds, RLS_DENY_FILTER, SharedRecordIds, type FilterCondition } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null, live: true },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL, pool: { min: 1, max: 1 } } : null, live: true },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const INVOICE = 'os46536_invoice';
const ACCOUNT = 'os46536_account';
const REP = 'os46536_rep';
const PRODUCT = 'os46536_product';
const SHARE = 'sys_record_share';
const DATABASE = 'os46536_joined_scope';

/** Run `statements` on the database the URL names, where this suite creates and drops its own. */
async function onServer(config: object, statements: string[]) {
  const admin = new SqlDriver(config as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}
const inOwnDatabase = (config: { connection: unknown }) => {
  const url = new URL(String(config.connection));
  url.pathname = `/${DATABASE}`;
  return { ...config, connection: url.toString() };
};

/** The reader's row rules, one per object; the invoices of the `closed` channel are not theirs either. */
const SCOPES: Record<string, Record<string, unknown>> = {
  [INVOICE]: { channel: { $ne: 'closed' } },
  [ACCOUNT]: { tier: 'gold' },
  [REP]: { area: { $in: ['north', 'east'] } },
  [PRODUCT]: { line: 'open' },
};

/** Values only a record the reader may not read holds. */
const UNREADABLE = ['silver', 'secret note', 'south', 'hidden line', 7000, 9000];

const REPS = [
  { id: 'r_n', area: 'north', quota: 1 },
  { id: 'r_s', area: 'south', quota: 9000 },
];
const ACCOUNTS = [
  { id: 'a_gold', tier: 'gold', vip: true, note: null, credit: 100, since: '2024-01-02', rep: 'r_n' },
  { id: 'a_gold2', tier: 'gold', vip: false, note: 'vip', credit: 200, since: null, rep: 'r_s' },
  // Not readable, though its own rep is.
  { id: 'a_silver', tier: 'silver', vip: true, note: 'secret note', credit: 7000, since: '2020-05-06', rep: 'r_n' },
  { id: 'a_silver2', tier: 'silver', vip: false, note: null, credit: 7000, since: '2020-05-06', rep: 'r_n' },
];
const PRODUCTS = [
  { id: 'p_open', line: 'open', price: 5 },
  { id: 'p_hidden', line: 'hidden line', price: 9000 },
];
/** id, region, channel, total, account, product, others. */
const INVOICES: Array<[string, string, string, number, string | null, string | null, string[]]> = [
  ['i1', 'emea', 'web', 1, 'a_gold', 'p_open', ['a_gold', 'a_silver']],
  ['i2', 'emea', 'store', 2, 'a_silver', 'p_open', ['a_silver']],
  ['i3', 'emea', 'store', 4, null, 'p_hidden', []],
  ['i4', 'emea', 'web', 8, 'a_gold2', 'p_hidden', ['a_gold2']],
  ['i5', 'apac', 'store', 16, 'a_gold', null, []],
  ['i6', 'apac', 'web', 32, 'a_silver2', 'p_open', ['a_silver']],
  ['i7', 'apac', 'closed', 64, 'a_gold', 'p_open', ['a_gold']],
];

const dataset = (extra: Record<string, unknown> = {}) => DatasetSchema.parse({
  name: 'os46536_invoices',
  label: 'Invoices',
  object: INVOICE,
  include: ['account', 'account.rep', 'product', 'others'],
  dimensions: [
    { name: 'region', field: 'region', type: 'string' },
    { name: 'tier', field: 'account.tier', type: 'string' },
    { name: 'note', field: 'account.note', type: 'string' },
    { name: 'vip', field: 'account.vip', type: 'boolean' },
    { name: 'credit', field: 'account.credit', type: 'number' },
    { name: 'since', field: 'account.since', type: 'date' },
    { name: 'line', field: 'product.line', type: 'string' },
    { name: 'area', field: 'account.rep.area', type: 'string' },
  ],
  measures: [
    { name: 'invoices', aggregate: 'count' },
    { name: 'total', aggregate: 'sum', field: 'total' },
    { name: 'average', aggregate: 'avg', field: 'total' },
    { name: 'credits', aggregate: 'sum', field: 'account.credit' },
    { name: 'top_credit', aggregate: 'max', field: 'account.credit' },
    { name: 'accounts', aggregate: 'count_distinct', field: 'account.tier' },
    { name: 'prices', aggregate: 'sum', field: 'product.price' },
    { name: 'quotas', aggregate: 'sum', field: 'account.rep.quota' },
    { name: 'gold', aggregate: 'count', filter: { 'account.tier': 'gold' } },
    { name: 'gold_or_store', aggregate: 'count', filter: { $or: [{ 'account.tier': 'gold' }, { channel: 'store' }] } },
    { name: 'not_vip_or_none', aggregate: 'count', filter: { $or: [{ 'account.note': { $ne: 'vip' } }, { account: { $null: true } }] } },
    { name: 'through_several', aggregate: 'count', filter: { 'others.tier': 'gold' } },
  ],
  ...extra,
});

type Row = Record<string, unknown>;

const READER = { userId: 'reader' };
const SYSTEM = { isSystem: true };

for (const { label, config, live } of CELLS) {
  describe.skipIf(!config)(`[#46536] a reader who may read some of the related records (${label})`, () => {
    let engine: ObjectQL;
    const services: Record<string, AnalyticsService> = {};
    /** Every statement the native strategy ran: an answer under a read rule does not echo its own. */
    const statements: string[] = [];

    const service = async (options: Record<string, unknown>) => {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin(options as any).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      return registered.analytics as AnalyticsService;
    };

    beforeAll(async () => {
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`, `create database ${DATABASE}`]);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(new SqlDriver((live ? inOwnDatabase(config!) : config) as never) as never, true);
      await engine.init();
      const execute = engine.execute.bind(engine);
      engine.execute = async (command: any, options?: any) => {
        statements.push(String(command));
        return execute(command, options);
      };
      const text = { type: 'text' };
      const number = { type: 'number' };
      const lookup = (reference: string) => ({ type: 'lookup', reference });
      const register = (name: string, fields: Record<string, unknown>) =>
        engine.registry.registerObject({ name, label: name, fields } as never);
      register(REP, { area: text, quota: number });
      register(ACCOUNT, { tier: text, vip: { type: 'boolean' }, note: text, credit: number, since: { type: 'date' }, rep: lookup(REP) });
      register(PRODUCT, { line: text, price: number });
      register(INVOICE, {
        region: text, channel: text, total: number,
        account: lookup(ACCOUNT), product: lookup(PRODUCT), others: { ...lookup(ACCOUNT), multiple: true },
      });
      register(SHARE, { object_name: text, record_id: text, recipient_type: text, recipient_id: text });
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      // The engine's half of the reader's rules, which the security plugin is in a
      // running app: the engine reads a related record as the reader. Bound to no
      // object, as that plugin's is, so the native strategy does not decline.
      engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
        const scope = op.context?.isSystem ? undefined : SCOPES[op.object];
        if (scope && op.ast) op.ast.where = op.ast.where ? { $and: [op.ast.where, scope] } : scope;
        await next();
      });
      const system = { context: SYSTEM } as never;
      await engine.insert(REP, REPS, system);
      await engine.insert(ACCOUNT, ACCOUNTS, system);
      await engine.insert(PRODUCT, PRODUCTS, system);
      for (const [id, region, channel, total, account, product, others] of INVOICES) {
        await engine.insert(INVOICE, { id, region, channel, total, account, product, others }, system);
      }
      const getReadScope = (object: string) => SCOPES[object];
      const aggregateOnly = () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false });
      services.native = await service({ getReadScope });
      services.engine = await service({ getReadScope, queryCapabilities: aggregateOnly });
    });

    afterAll(async () => {
      await engine?.destroy();
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`]);
    });

    const answer = (path: string, selection: Record<string, unknown>, extra?: Record<string, unknown>) =>
      services[path].queryDataset(dataset(extra) as any, selection as any, READER as any);
    const plain = (rows: Row[]) => rows.map((row) => Object.fromEntries(Object.entries(row).map(
      ([k, v]) => [k, v == null || v === '' || Number.isNaN(Number(v)) ? v ?? null : Number(v)],
    )));
    const sorted = (rows: Row[]) => plain(rows).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const native = async (selection: Record<string, unknown>, extra?: Record<string, unknown>) => {
      statements.length = 0;
      const result = await answer('native', selection, extra);
      expect(statements.length, 'ran on the native path').toBeGreaterThan(0);
      expect(Object.keys(result.rows[0] ?? {}).filter((k) => k.startsWith('__'))).toEqual([]);
      for (const value of UNREADABLE) expect(JSON.stringify([result.rows, result.drillRawRows, result.totals])).not.toContain(String(value));
      return result;
    };

    describe('one number', () => {
      it.each<[string, Record<string, unknown>, Row[]]>([
        ['a related field under $or', { dimensions: ['region'], measures: ['gold_or_store'] },
          [{ region: 'apac', gold_or_store: 1 }, { region: 'emea', gold_or_store: 4 }]],
        ['$or with "no related record"', { dimensions: ['region'], measures: ['not_vip_or_none'] },
          [{ region: 'apac', not_vip_or_none: 1 }, { region: 'emea', not_vip_or_none: 2 }]],
        ['a related field alone', { dimensions: ['region'], measures: ['gold', 'invoices'] },
          [{ region: 'apac', gold: 1, invoices: 2 }, { region: 'emea', gold: 2, invoices: 4 }]],
      ])('%s', async (_name, selection, rows) => {
        expect(sorted((await native(selection)).rows)).toEqual(rows);
        expect(sorted((await answer('engine', selection)).rows)).toEqual(rows);
      });

      it('a count and a sum do not depend on the measures beside them', async () => {
        const own = ['invoices', 'total', 'average'];
        const alone = (await answer('native', { dimensions: ['region'], measures: own })).rows;
        const beside = (await native({ dimensions: ['region'], measures: [...own, 'credits', 'prices', 'quotas'] })).rows;
        expect(sorted(beside)).toEqual([
          { region: 'apac', invoices: 2, total: 48, average: 24, credits: 100, prices: 5, quotas: 1 },
          { region: 'emea', invoices: 4, total: 15, average: 3.75, credits: 300, prices: 10, quotas: 1 },
        ]);
        expect(sorted(beside.map((row) => Object.fromEntries(['region', ...own].map((k) => [k, row[k]])))))
          .toEqual(sorted(alone));
      });

      it('two measures over two relationships each count their own records', async () => {
        const together = plain((await native({ measures: ['credits', 'prices'] })).rows);
        expect(together).toEqual([{ credits: 400, prices: 15 }]);
        for (const measure of ['credits', 'prices']) {
          expect(plain((await native({ measures: [measure] })).rows)).toEqual([{ [measure]: together[0][measure] }]);
        }
      });

      it('a path through a lookup that holds several records is the engine\'s to answer', async () => {
        statements.length = 0;
        const [ours, theirs] = await Promise.all(['native', 'engine'].map((path) => answer(path, { measures: ['through_several'] })));
        expect(statements).toEqual([]);
        // i1 and i4 hold a gold account.
        expect(plain(ours.rows)).toEqual([{ through_several: 2 }]);
        expect(plain(theirs.rows)).toEqual([{ through_several: 2 }]);
      });

      it.each(['native', 'engine'])('a group or a measure over such a lookup is refused by the field\'s name and the reason (%s)', async (path) => {
        const extra = {
          dimensions: [{ name: 'other_tier', field: 'others.tier', type: 'string' }],
          measures: [{ name: 'invoices', aggregate: 'count' }, { name: 'other_credits', aggregate: 'sum', field: 'others.credit' }],
        };
        const why = `the field "others" of "${INVOICE}" holds several records (\`multiple: true\`)`;
        statements.length = 0;
        for (const [selection, member, param, asked] of [
          [{ dimensions: ['other_tier'], measures: ['invoices'] }, 'other_tier', 'dimensions', 'group by "others.tier"'],
          [{ measures: ['invoices', 'other_credits'] }, 'other_credits', 'measures', 'compute a measure over "others.credit"'],
        ] as const) {
          const refusal = await answer(path, selection, extra).then(() => undefined, (e) => e);
          expect(refusal).toMatchObject({ code: 'INVALID_FIELD', status: 400, member, param });
          expect(refusal.message).toContain(`${asked}: ${why}`);
          expect(refusal.message).not.toContain('native-SQL driver');
        }
        expect(statements).toEqual([]);
      });

      it.each(['native', 'engine'])('a filter through such a lookup, beside what only a join can answer, is refused by both names (%s)', async (path) => {
        const why = `with a filter on "others.tier": the field "others" of "${INVOICE}" holds several records (\`multiple: true\`)`;
        statements.length = 0;
        for (const [selection, member, param, beside] of [
          [{ measures: ['credits'], runtimeFilter: { 'others.tier': 'gold' } }, 'credits', 'measures', 'the measure "credits"'],
          [{ dimensions: ['area'], measures: ['through_several'] }, 'area', 'dimensions', 'the grouping by "area"'],
          [{ measures: ['through_several'], runtimeFilter: { $not: { 'account.tier': 'gold' } } }, 'account.tier', 'where', 'Write it with $ne or $nin instead'],
          [{ measures: ['through_several'], runtimeFilter: { 'account.credit': { $gt: { $field: 'total' } } } }, 'account.credit', 'where', 'which compares it with another field'],
          // $ne asks whether one of the records differs, so it is not offered here.
          [{ measures: ['invoices'], runtimeFilter: { $not: { 'others.tier': 'gold' } } }, 'others.tier', 'where', 'not when none matches'],
          [{ measures: ['through_several'], timeDimensions: [{ dimension: 'since', dateRange: ['2024-01-01', '2024-12-31'] }] }, 'since', 'timeDimensions', 'the time dimension "since"'],
        ] as const) {
          const refusal = await answer(path, selection).then(() => undefined, (e) => e);
          expect(refusal, member).toMatchObject({ code: 'INVALID_FIELD', status: 400, member, param });
          expect(refusal.message).toContain(why);
          expect(refusal.message).toContain(beside);
          expect(refusal.message).not.toMatch(/native-SQL/);
        }
        expect(statements).toEqual([]);
      });
    });

    describe.each(['native', 'engine'])('the list behind a number holds the records it counted (%s)', (path) => {
      it.each<[string, string[]]>([
        // The engine refuses a measure over a related field; the native path runs it.
        ['measures over two relationships in one query', path === 'native' ? ['invoices', 'total', 'credits', 'prices'] : ['invoices', 'total']],
        ['measures filtered by a related field', ['gold', 'gold_or_store', 'not_vip_or_none', 'through_several']],
      ])('%s', async (_name, measures) => {
        const { rows, drillRawRows, drillScopes } = await answer(path, { dimensions: ['region'], measures });
        expect(Object.keys(drillScopes!)).toEqual(measures);
        const read = async (object: string, where: unknown) => await engine.find(object, { where: where as FilterCondition, context: READER as ExecutionContext }) as Row[];
        const values = { credits: ['account', 'credit', ACCOUNT], prices: ['product', 'price', PRODUCT] } as Record<string, [string, string, string]>;
        for (const [i, row] of rows.entries()) {
          for (const measure of measures) {
            const listed = await read(INVOICE, { $and: [{ region: drillRawRows![i].region }, drillScopes![measure]] });
            let expected = listed.length;
            if (measure === 'total') expected = listed.reduce((sum, r) => sum + Number(r.total), 0);
            if (values[measure]) {
              const [relation, column, object] = values[measure];
              const related = new Map((await read(object, {})).map((r) => [r.id, Number(r[column])]));
              expected = listed.reduce((sum, r) => sum + related.get(r[relation])!, 0);
            }
            expect(Number(row[measure]), `${row.region} ${measure}`).toBe(expected);
          }
        }
      });
    });

    describe('grouped by a related field, both paths answer the same groups', () => {
      it.each(['tier', 'note', 'credit', 'since', 'line'])('%s', async (dimension) => {
        const selection = { dimensions: [dimension], measures: ['invoices', 'total'], totals: { groupings: [[]] } };
        const ours = await native(selection);
        const theirs = await answer('engine', selection);
        expect(sorted(ours.rows)).toEqual(sorted(theirs.rows));
        expect(plain(ours.totals![0].rows)).toEqual([{ invoices: 6, total: 63 }]);
        expect(sorted((ours.drillRawRows ?? []) as Row[])).toEqual(sorted((theirs.drillRawRows ?? []) as Row[]));
        expect(sorted(ours.rows).map((row) => row[dimension])).toContain('(restricted)');
      });

      it('an empty value stays apart from a record the reader may not read', async () => {
        const { drillRawRows, rows } = await native({ dimensions: ['note'], measures: ['invoices'] });
        const groups = Object.fromEntries(rows.map((row, i) => [String(drillRawRows![i].note), Number(row.invoices)]));
        // Of the three, one has no account at all: both paths answer the two alike.
        expect(groups).toEqual({ null: 2, vip: 1, '(restricted)': 3 });
      });

      it.each([['note', 'asc'], ['note', 'desc'], ['vip', 'asc'], ['vip', 'desc']] as const)('sorted by %s (%s), and cut: the same rows in the same order', async (by, dir) => {
        for (const limit of [undefined, 1, 2, 3]) {
          const selection = { dimensions: [by, 'region'], measures: ['invoices'], order: { [by]: dir, region: 'asc' }, limit };
          expect(plain((await native(selection)).rows), String(limit)).toEqual(plain((await answer('engine', selection)).rows));
        }
        if (by === 'vip') {
          // The record nobody reached sorts by its label, before `false`.
          const { rows } = await native({ dimensions: ['vip'], measures: ['invoices'], order: { vip: dir } });
          expect(rows.map((row) => Number(row.invoices))).toEqual(dir === 'asc' ? [3, 1, 2] : [2, 1, 3]);
        }
      });

      it('two relationships in one grid', async () => {
        const selection = { dimensions: ['tier', 'line'], measures: ['invoices', 'total'] };
        expect(sorted((await native(selection)).rows)).toEqual(sorted((await answer('engine', selection)).rows));
      });
    });

    describe('nothing of a record the reader may not read comes out', () => {
      it.each<[string, Record<string, unknown>]>([
        ['is a value only such a record holds', { 'account.tier': 'silver' }],
        ['is one of such values', { 'account.tier': { $in: ['silver'] } }],
        ['is not a value', { 'account.tier': { $ne: 'silver' } }],
        ['is none of some values', { 'account.tier': { $nin: ['silver'] } }],
        ['is empty', { 'account.note': { $null: true } }],
        ['is set', { 'account.note': { $null: false } }],
        ['is above a number', { 'account.credit': { $gt: 1000 } }],
        ['contains a text', { 'account.note': { $contains: 'secret' } }],
        ['does not contain a text', { 'account.note': { $notContains: 'secret' } }],
        ['is not a value, or there is no related record', { $or: [{ 'account.tier': { $ne: 'silver' } }, { account: { $null: true } }] }],
        ['is a value, or the record itself matches', { $or: [{ 'account.tier': 'silver' }, { channel: 'web' }] }],
        ['two steps on, past a record the reader may not read', { 'account.rep.area': 'north' }],
        ['two steps on, is not a value', { 'account.rep.area': { $ne: 'south' } }],
      ])('a filter that a related field %s selects what the engine selects', async (_name, filter) => {
        const byReader = { measures: ['invoices', 'total'], runtimeFilter: filter };
        const engines = plain((await answer('engine', byReader)).rows);
        expect(plain((await native(byReader)).rows)).toEqual(engines);
        const asMeasure = { measures: [{ name: 'matched', aggregate: 'count', filter }] };
        expect(plain((await native({ measures: ['matched'] }, asMeasure)).rows)).toEqual([{ matched: engines[0]?.invoices ?? 0 }]);
        const ofDataset = { filter, measures: [{ name: 'matched', aggregate: 'count' }] };
        expect(plain((await native({ measures: ['matched'] }, ofDataset)).rows)).toEqual([{ matched: engines[0]?.invoices ?? 0 }]);
      });

      it('under $not, which the engine refuses, the answer does not depend on the values of such a record', async () => {
        const count = async (filter: Record<string, unknown>) =>
          plain((await native({ measures: ['matched'] }, { measures: [{ name: 'matched', aggregate: 'count', filter: { $not: filter } }] })).rows)[0].matched;
        // i2, i3 and i6 have no account the reader may read. Whatever is asked of one, they answer together.
        expect(await count({ 'account.tier': 'silver' })).toBe(await count({ 'account.tier': 'no such tier' }));
        expect(await count({ 'account.note': 'secret note' })).toBe(await count({ 'account.note': 'no such note' }));
        expect(await count({ 'account.credit': { $gt: 1000 } })).toBe(await count({ 'account.credit': { $gt: 1000000 } }));
        expect(await count({ 'account.note': { $null: true } })).toBe(1);
      });

      it('as a measure, one and two steps on', async () => {
        expect(plain((await native({ measures: ['credits', 'top_credit', 'accounts', 'quotas'] })).rows))
          .toEqual([{ credits: 400, top_credit: 200, accounts: 1, quotas: 2 }]);
      });

      it('as a dimension two steps on: a readable rep behind an account that is not is not reached', async () => {
        const { rows, drillRawRows } = await native({ dimensions: ['area'], measures: ['invoices'] });
        const groups = Object.fromEntries(rows.map((row, i) => [String(drillRawRows![i].area), Number(row.invoices)]));
        expect(groups).toEqual({ north: 2, '(restricted)': 4 });
      });

      it('the reader\'s rule for the records counted still decides which are counted', async () => {
        // i7 is closed: in no group and in no total.
        const { rows } = await native({ dimensions: ['tier'], measures: ['total'] });
        expect(rows.reduce((sum, row) => sum + Number(row.total), 0)).toBe(63);
      });
    });

    describe('a related object whose rule admits the records shared with the reader (ADR-0155)', () => {
      const own = SCOPES[ACCOUNT];
      beforeAll(async () => {
        // Only the first is a grant to this reader on this object.
        for (const [id, object_name, record_id, recipient_id] of [
          ['s1', ACCOUNT, 'a_silver', READER.userId], ['s2', ACCOUNT, 'a_silver2', 'another'], ['s3', PRODUCT, 'a_silver2', READER.userId],
        ]) await engine.insert(SHARE, { id, object_name, record_id, recipient_type: 'user', recipient_id }, { context: SYSTEM } as never);
      });
      afterAll(() => { SCOPES[ACCOUNT] = own; });

      it.each<[string, () => Record<string, unknown>, Row[]]>([
        ['beside its own rule', () => ({ $or: [own, { id: { $in: SharedRecordIds.read(ACCOUNT, READER.userId) } }] }), [
          { tier: '(restricted)', invoices: 2, total: 36, gold_or_store: 1, credits: 0 },
          { tier: 'gold', invoices: 3, total: 25, gold_or_store: 3, credits: 400 },
          { tier: 'silver', invoices: 1, total: 2, gold_or_store: 1, credits: 7000 },
        ]],
        ['as its only rule', () => ({ id: { $in: SharedRecordIds.read(ACCOUNT, READER.userId) } }), [
          { tier: '(restricted)', invoices: 5, total: 61, gold_or_store: 2, credits: 0 },
          { tier: 'silver', invoices: 1, total: 2, gold_or_store: 1, credits: 7000 },
        ]],
      ])('%s', async (_name, scope, expected) => {
        SCOPES[ACCOUNT] = scope();
        // Values are bound before, inside and after the join that holds the subquery.
        const selection = {
          dimensions: ['tier'], measures: ['invoices', 'total', 'gold_or_store'], runtimeFilter: { region: { $in: ['emea', 'apac'] } },
        };
        const withCredits = { ...selection, measures: [...selection.measures, 'credits'] };
        statements.length = 0;
        const ours = await answer('native', withCredits);
        expect(statements.join()).toMatch(/LEFT JOIN .*? ON .*?IN \(SELECT .*?sys_record_share.*? WHERE .*\bWHERE\b/s);
        expect(sorted(ours.rows).map((row) => ({ ...row, credits: Number(row.credits ?? 0) }))).toEqual(expected);
        // The engine path adds up no related field, so it is asked for the rest.
        expect(sorted((await answer('engine', selection)).rows)).toEqual(expected.map(({ credits: _credits, ...row }) => row));
        if (config!.client !== 'mysql2') return;
        // The scope of a joined object is evaluated per joined row, whatever plan the server takes.
        const plans = ['firstmatch', 'materialization', 'duplicateweedout', 'loosescan', 'subquery_materialization_cost_based', 'derived_merge'];
        const counted = { dimensions: ['tier'], measures: ['invoices', 'total'] };
        const rows = expected.map(({ tier, invoices, total }) => ({ tier, invoices, total }));
        try {
          for (let mask = 0; mask < 2 ** plans.length; mask++) {
            const plan = plans.map((name, i) => `${name}=${(mask >> i) & 1 ? 'off' : 'on'}`).join(',');
            await engine.execute(`set session optimizer_switch='${plan}'`);
            for (const path of ['native', 'engine']) expect(sorted((await answer(path, counted)).rows), `${path} ${plan}`).toEqual(rows);
          }
        } finally {
          await engine.execute('set session optimizer_switch=default');
        }
      });
    });

    describe('[#46830] records read through the one they belong to, whose scope the service and the engine both write', () => {
      const own = SCOPES[INVOICE];
      /** Every statement the driver ran, without its identifier quotes. */
      const driven: string[] = [];
      beforeAll(() => {
        // What `ObjectQLPlugin` does on a kernel: the scope of the record they belong to is the security service's.
        (engine as any)[Symbol.for('objectstack.objectql.securityServiceSource')] = () => ({
          canReadObject: async () => true,
          getReadFilter: async (object: string) => SCOPES[object],
        });
        (engine.getDriverForObject(INVOICE) as any).knex.on('query', ({ sql }: { sql: string }) => driven.push(sql.replace(/[`"]/g, '')));
      });
      afterAll(() => { SCOPES[INVOICE] = own; });

      it.each<[string, () => Record<string, unknown>, Row[]]>([
        // i1, i4, i5 and i7 have an account the reader may read, i3 has none.
        ['the account', () => ({ account: { $in: ReadableIds.of(ACCOUNT) } }), [{ region: 'apac', invoices: 2, total: 80 }, { region: 'emea', invoices: 2, total: 9 }]],
        ['the account, or none', () => ({ $or: [{ account: { $in: ReadableIds.of(ACCOUNT) } }, { account: null }] }),
          [{ region: 'apac', invoices: 2, total: 80 }, { region: 'emea', invoices: 3, total: 13 }]],
      ])('%s: the same sums, with the scope once in the statement', async (_name, scope, expected) => {
        SCOPES[INVOICE] = scope();
        const copies = async (selection: Record<string, unknown>) => {
          driven.length = 0;
          const { rows } = await answer('engine', { measures: ['invoices', 'total'], ...selection });
          const counted = driven.filter((sql) => sql.includes(` from ${INVOICE} `)).join();
          return { rows: sorted(rows), scopes: counted.split(`select id from ${ACCOUNT} `).length - 1 };
        };
        expect(await copies({ dimensions: ['region'] })).toEqual({ rows: expected, scopes: 1 });
        // Another condition over the same record is not the scope, and stays beside it.
        const vip = await copies({ dimensions: ['region'], runtimeFilter: { 'account.note': 'vip' } });
        expect(vip).toEqual({ rows: [{ region: 'emea', invoices: 1, total: 8 }], scopes: 2 });
      });
    });

    describe('[#46737] the group of a row no related record was found for', () => {
      const own = SCOPES[PRODUCT];
      const ownAccount = SCOPES[ACCOUNT];
      const open: Record<string, AnalyticsService> = {};
      beforeAll(async () => {
        open.native = await service({});
        open.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
      });
      afterEach(() => { SCOPES[PRODUCT] = own; SCOPES[ACCOUNT] = ownAccount; });

      it.each([undefined, 'asc', 'desc'] as const)('no rule on the related object: a row with no related record is in the empty group on both paths (order: %s)', async (dir) => {
        const selection = { dimensions: ['tier'], measures: ['invoices', 'total'], ...(dir ? { order: { tier: dir } } : {}) };
        const rows = [
          { tier: 'gold', invoices: 4, total: 89 }, { tier: 'silver', invoices: 2, total: 34 }, { tier: null, invoices: 1, total: 4 },
        ];
        if (dir === 'desc') rows.unshift(rows.splice(1, 1)[0]);
        for (const path of ['native', 'engine']) {
          const answered = plain((await open[path].queryDataset(dataset() as any, selection as any, SYSTEM as any)).rows);
          expect(dir ? answered : sorted(answered), path).toEqual(dir ? rows : sorted(rows));
        }
      });

      it('a rule on one related object does not name the group of another', async () => {
        delete SCOPES[PRODUCT];
        for (const path of ['native', 'engine']) {
          expect(sorted((await answer(path, { dimensions: ['line'], measures: ['invoices'] })).rows), path)
            .toEqual(sorted([{ line: 'open', invoices: 3 }, { line: 'hidden line', invoices: 2 }, { line: null, invoices: 1 }]));
          const tiers = (await answer(path, { dimensions: ['tier'], measures: ['invoices'] })).rows;
          expect(sorted(tiers), path).toEqual(sorted([{ tier: 'gold', invoices: 3 }, { tier: '(restricted)', invoices: 3 }]));
        }
      });

      it.each(['asc', 'desc'] as const)('a restricted reader cannot tell a hidden record from none: the same group, count and place (%s)', async (dir) => {
        // i1 has a readable account, i2 a hidden one and i3 none.
        for (const path of ['native', 'engine']) {
          const beside = async (total: number) => plain((await answer(path, {
            dimensions: ['tier'], measures: ['invoices'], order: { tier: dir }, runtimeFilter: { total: { $in: [1, total] } },
          })).rows);
          const rows = [{ tier: '(restricted)', invoices: 1 }, { tier: 'gold', invoices: 1 }];
          expect(await beside(2), `${path}, hidden`).toEqual(dir === 'asc' ? rows : rows.reverse());
          expect(await beside(4), `${path}, none`).toEqual(await beside(2));
        }
      });

      it('a reader who may read no record of the related object gets "(restricted)" alone', async () => {
        SCOPES[ACCOUNT] = RLS_DENY_FILTER;
        for (const path of ['native', 'engine']) {
          expect(plain((await answer(path, { dimensions: ['tier'], measures: ['invoices'] })).rows), path)
            .toEqual([{ tier: '(restricted)', invoices: 6 }]);
        }
      });

      it('a read scope that cannot be resolved refuses the query, and one nobody was asked for is never the empty group', async () => {
        const selection = { dimensions: ['tier'], measures: ['invoices'] };
        for (const queryCapabilities of [undefined, () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })]) {
          const failing = await service({
            getReadScope: (object: string) => { if (object === ACCOUNT) throw new Error('down'); return undefined; },
            ...(queryCapabilities ? { queryCapabilities } : {}),
          });
          await expect(failing.queryDataset(dataset() as any, selection as any, READER as any))
            .rejects.toMatchObject({ code: 'READ_SCOPE_COMPILE_FAILED', status: 500 });
        }
        const unasked = new AnalyticsService({
          logger: quiet,
          queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
          // No host names the lookup's target here, so the relation is asked for by its own name.
          executeAggregate: async (object: string, { filter, context, groupBy, aggregations }: any) => engine.aggregate(object === 'account' ? ACCOUNT : object, {
            where: filter, groupBy, context, aggregations: aggregations?.map(({ method, ...rest }: any) => ({ ...rest, function: method })),
          } as any),
        } as any);
        const { rows } = await unasked.queryDataset(dataset() as any, selection as any, READER as any);
        expect(sorted(rows)).toEqual([{ tier: '(restricted)', invoices: 3 }, { tier: 'gold', invoices: 3 }]);
      });
    });

    it('CONTROL a reader with no rule reads the related values, and an empty relationship stays an empty group', async () => {
      const open = await service({});
      statements.length = 0;
      const { rows } = await open.queryDataset(dataset() as any, { dimensions: ['tier'], measures: ['invoices'] } as any, SYSTEM as any);
      expect(statements.join()).toContain('LEFT JOIN');
      expect(statements.join()).not.toContain('CASE WHEN');
      expect(rows.map((row) => Number(row.invoices)).sort()).toEqual([1, 2, 4]);
      expect(JSON.stringify(rows)).toContain('silver');
      expect(JSON.stringify(rows)).not.toContain('(restricted)');
    });
  });
}
