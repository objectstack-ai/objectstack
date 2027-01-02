// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46742] A record shared twice with one person is one record: in a list, a
 * page of it, a count, a sum and a group, on every live dialect cell.
 *
 * `id IN (SELECT record_id …)` may never repeat a record. MySQL can run it as a
 * join all the same, and then answers the record once per grant that names it.
 * Which plan it takes depends on the data and the server, so on MySQL every
 * reading here is made under the default plan and with each of the server's
 * strategies forced in turn. What is asserted is rows and numbers, ⛔ never a
 * duration or a plan.
 *
 * A statement that counts reads each id once, unless the grants stand beside
 * another arm of an `$or` (`besideAnotherArm`); a list, and a record opened by
 * its id, read the grants as they stand (`forRecords`). So on MySQL the lists here
 * are the evidence that a list needs no more: every row, its order, and each
 * page's borders.
 *
 * The control sends one of these statements with the grants as they stand, not
 * each id once: under a forced plan it must count too many, or the data proves
 * nothing.
 *
 * The statement itself is pinned per dialect in
 * `sql-driver-fixed-read-leaf-conformance.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { ReadableIds, SharedRecordIds, UnitSharedRecordIds, lowerFilterCondition } from '@objectstack/spec/data';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { RELATION_GROUP_JOINS } from './sql-driver-aggregation.js';
import { SqlDriver } from './sql-driver.js';

const GRANTS = 'sys_record_share';
const INVOICE = 'twice_invoice';
const ACCOUNT = 'twice_account';
const ME = 'person_twice';
const UNITS = ['unit_a', 'unit_b'];

const accounts = Array.from({ length: 6 }, (_, i) => ({ id: `acc${i}`, name: `Account ${i}` }));
const invoices = Array.from({ length: 48 }, (_, i) => ({ id: `inv${String(i).padStart(2, '0')}`, account: `acc${i % 6}`, payer: `acc${(i * 5 + 1) % 6}`, region: `r${i % 3}`, total: i + 1 }));
/** Shared with me by hand and by a rule. */
const twiceDirectly = (id: string, i: number) => i % 4 === 0 || id === 'acc0' || id === 'acc3';
/** Shared with two units of mine. */
const twiceByUnit = (id: string, i: number) => i % 4 === 1 || id === 'acc0';

type Grant = Record<'id' | 'object_name' | 'record_id' | 'recipient_type' | 'recipient_id' | 'access_level' | 'source' | 'organization_id', string>;
const grants: Grant[] = [[INVOICE, invoices], [ACCOUNT, accounts]].flatMap(([object, rows]) =>
  (rows as { id: string }[]).flatMap(({ id }, i) => {
    const grant = (type: string, to: string, source: string): Grant => ({
      id: `${id}_${to}_${source}`, object_name: object as string, record_id: id, recipient_type: type, recipient_id: to, access_level: 'read', source, organization_id: 'org_a',
    });
    return [
      ...(twiceDirectly(id, i) ? [grant('user', ME, 'manual'), grant('user', ME, 'rule')] : []),
      ...(twiceByUnit(id, i) ? UNITS.map((unit) => grant('business_unit', unit, 'rule')) : []),
      grant('user', 'someone_else', 'manual'),
    ];
  }));

const direct = (object: string) => ({ id: { $in: SharedRecordIds.read(object, ME) } });
const byUnit = (object: string) => ({ id: { $in: UnitSharedRecordIds.read({ object, user: ME, recipientType: 'business_unit', organization: 'org_a', units: UNITS }) } });
const either = (object: string) => ({ $or: [direct(object), byUnit(object)] });
/** The accounts I may read, as the scope of a joined or nested account. */
const readableAccounts = (scope: unknown) => ReadableIds.compose(ReadableIds.of(ACCOUNT), scope as never);
const seamed = (where: unknown): any => lowerFilterCondition(where as never, { isDatetimeColumn: () => false });

const has = (rows: readonly { id: string }[], test: (id: string, i: number) => boolean) => new Set(rows.filter((r, i) => test(r.id, i)).map((r) => r.id));
const DIRECT = { invoices: has(invoices, twiceDirectly), accounts: has(accounts, twiceDirectly) };
const UNIT = { invoices: has(invoices, twiceByUnit), accounts: has(accounts, twiceByUnit) };
type Invoice = (typeof invoices)[number];

const CASES: { name: string; where: () => unknown; expected: (r: Invoice) => boolean }[] = [
  { name: 'shared with me twice', where: () => direct(INVOICE), expected: (r) => DIRECT.invoices.has(r.id) },
  { name: 'shared with two units of mine', where: () => byUnit(INVOICE), expected: (r) => UNIT.invoices.has(r.id) },
  { name: 'shared with me or with a unit of mine', where: () => either(INVOICE), expected: (r) => DIRECT.invoices.has(r.id) || UNIT.invoices.has(r.id) },
  // [#46765] The scope record sharing writes: a count reads the grants as they stand here too.
  {
    name: 'mine, or shared with me or with a unit of mine',
    where: () => ({ $or: [{ region: 'r1' }, direct(INVOICE), byUnit(INVOICE)] }),
    expected: (r) => r.region === 'r1' || DIRECT.invoices.has(r.id) || UNIT.invoices.has(r.id),
  },
  // Arms a server could fold away: the grants would stand alone, and could repeat a record.
  ...([
    ['in an empty list', { region: { $in: [] } }],
    ['without an id, which no record is', { id: null }],
    ['shared with me, asked a second time', direct(INVOICE)],
  ] as const).map(([arm, other]) => ({
    name: `${arm}, or shared with me twice`,
    where: () => ({ $or: [other, direct(INVOICE)] }),
    expected: (r: Invoice) => DIRECT.invoices.has(r.id),
  })),
  {
    name: 'mine, or an account shared with me twice',
    where: () => ({ $or: [{ region: 'r1' }, { account: { $in: readableAccounts(direct(ACCOUNT)) } }] }),
    expected: (r) => r.region === 'r1' || DIRECT.accounts.has(r.account),
  },
  {
    name: 'both, each mine or shared',
    where: () => ({
      $and: [
        { $or: [{ region: 'r1' }, direct(INVOICE)] },
        { account: { $in: readableAccounts({ $or: [{ name: 'Account 1' }, byUnit(ACCOUNT)] }) } },
      ],
    }),
    expected: (r) => (r.region === 'r1' || DIRECT.invoices.has(r.id)) && (r.account === 'acc1' || UNIT.accounts.has(r.account)),
  },
  {
    name: 'an account shared with me twice',
    where: () => ({ account: { $in: readableAccounts(direct(ACCOUNT)) } }),
    expected: (r) => DIRECT.accounts.has(r.account),
  },
  {
    name: 'both, the record and its account',
    where: () => ({ $and: [direct(INVOICE), { account: { $in: readableAccounts(direct(ACCOUNT)) } }] }),
    expected: (r) => DIRECT.invoices.has(r.id) && DIRECT.accounts.has(r.account),
  },
  {
    name: 'both, through my units',
    where: () => ({ $and: [byUnit(INVOICE), { account: { $in: readableAccounts(byUnit(ACCOUNT)) } }] }),
    expected: (r) => UNIT.invoices.has(r.id) && UNIT.accounts.has(r.account),
  },
];

/** The engine's own directive: grouped by the names of two related accounts, each read under my scope. */
const byAccounts = (scope: (object: string) => unknown, where?: unknown): any => ({
  ...(where === undefined ? {} : { where: seamed(where) }),
  groupBy: [],
  aggregations: [{ function: 'count', alias: 'n' }],
  [RELATION_GROUP_JOINS]: ['account', 'payer'].map((field) => ({
    field, parent: readableAccounts(seamed(scope(ACCOUNT))), attrs: [{ attr: 'name', alias: `${field}_name` }], resolvedAlias: `${field}_resolved`,
  })),
});
const groupsOf = (answer: readonly any[]): Record<string, number> =>
  Object.fromEntries(answer.map((g) => [`${g.account_name ?? 'none'} / ${g.payer_name ?? 'none'}`, Number(g.n)]));
/** An account I may not read is no account. */
const groupsWanted = (rows: readonly Invoice[], readable: ReadonlySet<string>): Record<string, number> => {
  const name = (id: string) => (readable.has(id) ? accounts.find((a) => a.id === id)!.name : 'none');
  const want: Record<string, number> = {};
  for (const r of rows) {
    const key = `${name(r.account)} / ${name(r.payer)}`;
    want[key] = (want[key] ?? 0) + 1;
  }
  return want;
};

const STRATEGIES = ['firstmatch', 'materialization', 'loosescan', 'duplicateweedout'];
/** What `optimizer_switch` is set to: MySQL's own choice, and each strategy alone. */
const MYSQL_PLANS: Record<string, string> = {
  'the default plan': 'default',
  ...Object.fromEntries(STRATEGIES.map((only) => [
    `${only} alone`,
    [...STRATEGIES.map((s) => `${s}=${s === only ? 'on' : 'off'}`), 'subquery_materialization_cost_based=off'].join(','),
  ])),
};

function declareRepeatedGrants(cell: DialectCell): void {
  describe(`[#46742] driver-sql, a record shared twice with one person (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    const drop = async () => {
      for (const table of [GRANTS, INVOICE, ACCOUNT]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
    };

    beforeAll(async () => {
      // One connection, so that a plan forced on the session holds for every statement.
      driver = new SqlDriver({ ...(cell.config() as object), pool: { min: 1, max: 1 } } as never);
      knex = (driver as any).knex;
      await drop();
      const text = { type: 'text', maxLength: 100 };
      await driver.initObjects([
        {
          name: GRANTS,
          fields: Object.fromEntries(Object.keys(grants[0]).filter((f) => f !== 'id').map((f) => [f, text])),
          indexes: [{ fields: ['object_name', 'recipient_type', 'recipient_id'] }, { fields: ['object_name', 'record_id'] }],
        },
        { name: ACCOUNT, fields: { name: text } },
        { name: INVOICE, fields: { account: text, payer: text, region: text, total: { type: 'number' } } },
      ] as any);
      await knex(ACCOUNT).insert(accounts);
      await knex(INVOICE).insert(invoices);
      await knex.batchInsert(GRANTS, grants, 50);
      if (cell.id === 'mysql') await knex.raw(`analyze table ${GRANTS}, ${INVOICE}, ${ACCOUNT}`);
    }, 60_000);

    afterAll(async () => {
      await drop();
      await driver?.disconnect?.();
    });

    const plans = cell.id === 'mysql' ? MYSQL_PLANS : { 'the default plan': null };
    for (const [plan, setting] of Object.entries(plans)) {
      describe(plan, () => {
        beforeAll(async () => {
          if (setting === null) return;
          await knex.raw("set session optimizer_switch = 'default'");
          await knex.raw('set session optimizer_switch = ?', [setting]);
        });

        for (const c of CASES) {
          it(`${c.name}: every page of the list has the next records, none twice and none lost`, async () => {
            // By a key that ties, then by id: one record too many would push the next one off its page.
            const rows = invoices.filter(c.expected).sort((a, b) => (a.region < b.region ? 1 : a.region > b.region ? -1 : a.id < b.id ? -1 : 1));
            const orderBy = [{ field: 'region', order: 'desc' }, { field: 'id', order: 'asc' }] as const;
            for (const limit of [1, 5]) {
              for (let offset = 0; offset <= rows.length; offset += limit) {
                const page = await driver.find(INVOICE, { where: seamed(c.where()), orderBy: [...orderBy], limit, offset });
                expect(page.map((r: any) => r.id), `${limit} from ${offset}`).toEqual(rows.slice(offset, offset + limit).map((r) => r.id));
              }
            }
            const [first] = rows;
            const opened = await driver.find(INVOICE, { where: { $and: [seamed(c.where()), { id: first.id }] } });
            expect(opened.map((r: any) => r.id)).toEqual([first.id]);
            expect((await driver.distinct(INVOICE, 'region', seamed(c.where()))).sort()).toEqual([...new Set(rows.map((r) => r.region))].sort());
          });

          it(`${c.name}: page, count, sum and groups have each record once`, async () => {
            const where = () => seamed(c.where());
            const rows = invoices.filter(c.expected);
            expect(rows.length).toBeGreaterThan(0);
            const sum = (list: Invoice[]) => list.reduce((n, r) => n + r.total, 0);

            const page = await driver.find(INVOICE, { where: where(), orderBy: [{ field: 'id', order: 'asc' }], limit: 50 });
            expect(page.map((r: any) => r.id)).toEqual(rows.map((r) => r.id));
            expect(await driver.count(INVOICE, { where: where() })).toBe(rows.length);

            const measures = [{ function: 'count', alias: 'n' }, { function: 'sum', field: 'total', alias: 'amount' }] as const;
            const [all] = await driver.aggregate(INVOICE, { where: where(), aggregations: [...measures] }) as any[];
            expect([Number(all.n), Number(all.amount)]).toEqual([rows.length, sum(rows)]);

            const byRegion = await driver.aggregate(INVOICE, { where: where(), groupBy: ['region'], aggregations: [...measures] }) as any[];
            expect(Object.fromEntries(byRegion.map((g) => [g.region, [Number(g.n), Number(g.amount)]]))).toEqual(
              Object.fromEntries([...new Set(rows.map((r) => r.region))].map((region) => {
                const own = rows.filter((r) => r.region === region);
                return [region, [own.length, sum(own)]];
              })),
            );
          });
        }

        for (const [name, scope, readable] of [
          ['with me twice', direct, DIRECT.accounts],
          ['with two units of mine', byUnit, UNIT.accounts],
        ] as const) {
          it(`grouped by the names of two accounts shared ${name}: each record once`, async () => {
            for (const c of [undefined, ...CASES]) {
              const rows = c ? invoices.filter(c.expected) : invoices;
              expect(groupsOf(await driver.aggregate(INVOICE, byAccounts(scope, c?.where())))).toEqual(groupsWanted(rows, readable));
            }
          });
        }
      });
    }

    if (cell.id === 'mysql') {
      const force = (plan: string) => knex.raw('set session optimizer_switch = ?', [MYSQL_PLANS[plan]]);
      const total = (groups: Record<string, number>) => Object.values(groups).reduce((n, g) => n + g, 0);

      it('the control: with the grants read as they stand, a forced plan counts a record more than once', async () => {
        await force('duplicateweedout alone');
        const seen: { sql: string; bindings: readonly unknown[] }[] = [];
        const onQuery = (q: { sql: string; bindings: readonly unknown[] }) => void seen.push(q);
        knex.on('query', onQuery);
        let answer: Record<string, number>;
        try {
          answer = groupsOf(await driver.aggregate(INVOICE, byAccounts(direct)));
        } finally {
          knex.removeListener('query', onQuery);
        }
        expect(total(answer)).toBe(invoices.length);
        const { sql, bindings } = seen.find((q) => q.sql.includes(GRANTS))!;
        const once = 'from (select distinct `record_id`, CAST(`record_id` AS BINARY) AS `spelling` from';
        expect(sql.split(once)).toHaveLength(3);
        const [rows] = await knex.raw(sql.split(once).join('from').split(') as `granted`)').join(')'), bindings as any[]);
        expect(rows.reduce((n: number, g: any) => n + Number(g.n), 0)).toBeGreaterThan(invoices.length);
      });

      // A grant table made before the exact text collation, beside a record table made after it.
      it('two ids that differ only in case are both found where the grant table folds case', async () => {
        await force('the default plan');
        const pair = ['CaseId', 'caseid'];
        await knex.raw(`alter table ${GRANTS} modify record_id varchar(100) character set utf8mb4 collate utf8mb4_general_ci`);
        await knex(INVOICE).insert(pair.map((id) => ({ id, account: 'acc1', payer: 'acc1', region: 'case', total: 1 })));
        await knex(GRANTS).insert(pair.flatMap((id, i) => ['manual', 'rule'].map((source) => (
          { ...grants[0], id: `case_${i}_${source}`, object_name: INVOICE, record_id: id, recipient_type: 'user', recipient_id: ME, source }))));
        const where = seamed({ $and: [direct(INVOICE), { region: 'case' }] });
        expect((await driver.find(INVOICE, { where })).map((r: any) => r.id).sort()).toEqual(pair);
        expect(await driver.count(INVOICE, { where })).toBe(2);
        const beside = seamed({ $and: [{ $or: [{ region: 'none' }, direct(INVOICE)] }, { region: 'case' }] });
        expect(await driver.count(INVOICE, { where: beside })).toBe(2);
      });
    }
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'a record shared twice', declareRepeatedGrants);
