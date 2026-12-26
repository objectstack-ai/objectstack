// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45861] A query names a field of the object it reads by that field's
 * declared name, or by a declared path, and any other name is refused before
 * the read. Measured through a real `ObjectQL` over a real SQL driver, with the
 * real `SecurityPlugin` middleware on it: in every clause that shapes rows, for
 * a member and for a system context, on every dialect.
 *
 * The other half is pinned beside it: a field written by its declared name is
 * answered as before, by the rows it means or by the refusal its own rule gives.
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named skip
 * otherwise. Each live cell owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const DEAL = 'qa_dn_deal';
const OWNER = 'qa_dn_owner';
const PACKAGE = 'com.objectstack.qa.query-declared-names';
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;
const SYSTEM = { isSystem: true };
const MEMBER = { userId: 'usr_dn', positions: ['qa_pos'], permissions: ['qa_dn_reader'], posture: 'MEMBER' };

const DEAL_FIELDS = {
  title: { name: 'title', type: 'text' },
  amount: { name: 'amount', type: 'number' },
  budget: { name: 'budget', type: 'number' },
  owner: { name: 'owner', type: 'lookup', reference: OWNER },
  // Not readable by the member.
  margin: { name: 'margin', type: 'number' },
  pin: { name: 'pin', type: 'password' },
  note: { name: 'note', type: 'text', internal: true },
};

const ROWS = [
  { id: 'd1', title: 'a', amount: 30, budget: 10, owner: 'o1', margin: 3, note: 'z' },
  { id: 'd2', title: 'b', amount: 10, budget: 20, owner: 'o2', margin: 2, note: 'y' },
  { id: 'd3', title: 'c', amount: 20, budget: 10, owner: 'o1', margin: 1, note: 'x' },
];

interface Cell { label: string; env: string | null; config: () => Record<string, unknown> | null }
const CELLS: readonly Cell[] = [
  { label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  {
    label: 'live postgres', env: 'OS_TEST_POSTGRES_URL',
    config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null),
  },
  {
    label: 'live mysql', env: 'OS_TEST_MYSQL_URL',
    config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null),
  },
];

/** Names the object does not declare, for every field it does. */
const OTHER_NAMES: readonly string[] = [
  '', 'ghost',
  ...['id', ...Object.keys(DEAL_FIELDS)].flatMap((field) => [[DEAL, field].join('.'), field.toUpperCase(), `${field} `]),
];

type Refusal = Error & { code?: string; status?: number; statusCode?: number; field?: string };
type Run = (engine: any, name: string, context: Record<string, unknown>) => Promise<unknown>;
const COUNT = { function: 'count', alias: 'n' };

/** clause · the refusal's code (the comparand's is the filter compiler's own) · the call that names `name` in it. */
const CLAUSES: ReadonlyArray<readonly [string, string, Run]> = [
  ['filter (find)', 'INVALID_FIELD', (e, n, context) => e.find(DEAL, { where: { [n]: { $gt: 0 } }, context })],
  ['filter (findOne)', 'INVALID_FIELD', (e, n, context) => e.findOne(DEAL, { where: { [n]: { $gt: 0 } }, context })],
  ['filter (count)', 'INVALID_FIELD', (e, n, context) => e.count(DEAL, { where: { [n]: { $gt: 0 } }, context })],
  ['filter (aggregate)', 'INVALID_FIELD', (e, n, context) => e.aggregate(DEAL, { where: { [n]: { $gt: 0 } }, aggregations: [COUNT], context })],
  ['filter (update)', 'INVALID_FIELD', (e, n, context) => e.update(DEAL, { title: 'swept' }, { where: { [n]: { $gt: 0 } }, multi: true, context })],
  ['filter (delete)', 'INVALID_FIELD', (e, n, context) => e.delete(DEAL, { where: { [n]: { $gt: 0 } }, multi: true, context })],
  ['comparand', 'INVALID_FILTER', (e, n, context) => e.find(DEAL, { where: { amount: { $gt: { $field: n } } }, context })],
  ['sort (find)', 'INVALID_SORT', (e, n, context) => e.find(DEAL, { orderBy: [{ field: n, order: 'asc' }], context })],
  ['sort (findOne)', 'INVALID_SORT', (e, n, context) => e.findOne(DEAL, { where: { title: 'a' }, orderBy: [{ field: n, order: 'asc' }], context })],
  ['group', 'INVALID_FIELD', (e, n, context) => e.aggregate(DEAL, { groupBy: [n], aggregations: [COUNT], context })],
  ['aggregation', 'INVALID_FIELD', (e, n, context) => e.aggregate(DEAL, { aggregations: [{ function: 'max', field: n, alias: 'top' }], context })],
  ['aggregation filter', 'INVALID_FIELD', (e, n, context) => e.aggregate(DEAL, { aggregations: [{ ...COUNT, filter: { [n]: { $gt: 0 } } }], context })],
];

const refusalOf = (p: Promise<unknown>): Promise<Refusal | undefined> => p.then(() => undefined, (e: Refusal) => e);
const ids = (rows: unknown) => (rows as Array<{ id: string }>).map((row) => row.id);

for (const cell of CELLS) {
  const config = cell.config();
  const suite = config ? describe : describe.skip;
  suite(`[#45861] a query names a declared field: ${cell.label}${config ? '' : ` (${cell.env} not set)`}`, () => {
    let engine: any;
    let driver: any;
    const dropTables = async () => {
      for (const table of [DEAL, OWNER]) await driver.execute(`DROP TABLE IF EXISTS ${table}`).catch(() => undefined);
    };

    beforeAll(async () => {
      engine = new ObjectQL();
      driver = new SqlDriver(config as never);
      engine.registerDriver(driver, true);
      await engine.init();
      await dropTables();
      engine.registerApp({
        id: PACKAGE, name: 'A query names a declared field', version: '1.0.0', type: 'plugin', scope: 'system',
        objects: [
          { name: OWNER, label: 'Owner', sharingModel: 'public_read_write', fields: { region: { name: 'region', type: 'text' } } },
          { name: DEAL, label: 'Deal', sharingModel: 'public_read_write', fields: DEAL_FIELDS },
        ],
      });
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      await engine.insert(OWNER, [{ id: 'o1', region: 'NA' }, { id: 'o2', region: 'EU' }], { context: SYSTEM });
      await engine.insert(DEAL, ROWS, { context: SYSTEM });

      const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
      const reader = PermissionSetSchema.parse({
        name: 'qa_dn_reader',
        objects: { [DEAL]: crud, [OWNER]: crud },
        fields: { [`${DEAL}.margin`]: { readable: false, editable: false } },
      });
      const services: Record<string, unknown> = {
        manifest: { register: vi.fn() },
        objectql: engine,
        metadata: {
          get: async (type: string, name: string) =>
            (type === 'permission' ? [MEMBER_DEFAULT, reader].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
          list: async () => [MEMBER_DEFAULT, reader],
        },
      };
      const ctx = {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        registerService: vi.fn(),
        hook: () => undefined,
        getService: (name: string) => {
          if (!(name in services)) throw new Error(`service not registered: ${name}`);
          return services[name];
        },
      };
      const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
      await plugin.init(ctx as never);
      await plugin.start(ctx as never);
    }, 60_000);

    afterAll(async () => {
      if (!engine) return;
      await dropTables();
      await engine.destroy().catch(() => undefined);
    });

    for (const [who, context] of [['a member', MEMBER], ['a system context', SYSTEM]] as const) {
      for (const [clause, code, run] of CLAUSES) {
        it(`${clause}: any other name is refused, for ${who}`, async () => {
          for (const name of OTHER_NAMES) {
            const err = await refusalOf(run(engine, name, { ...context }));
            expect({ name, code: err?.code, status: err?.status, field: err?.field })
              .toEqual({ name, code, status: 400, field: clause === 'comparand' ? err?.field : name });
          }
        });
      }

      it(`having names a column of the aggregated row alone, for ${who}`, async () => {
        for (const name of OTHER_NAMES) {
          const err = await refusalOf(engine.aggregate(DEAL, {
            groupBy: ['title'], aggregations: [COUNT], having: { [name]: { $gt: 0 } }, context: { ...context },
          }));
          expect({ name, status: err?.status }).toEqual({ name, status: 400 });
        }
      });

      it(`a declared name is answered as before, for ${who}`, async () => {
        const c = () => ({ ...context });
        expect(ids(await engine.find(DEAL, { where: { amount: { $gt: 10 } }, orderBy: [{ field: 'amount', order: 'asc' }], context: c() }))).toEqual(['d3', 'd1']);
        expect(ids(await engine.find(DEAL, { orderBy: [{ field: 'title', order: 'desc' }], context: c() }))).toEqual(['d3', 'd2', 'd1']);
        expect(ids(await engine.find(DEAL, { where: { amount: { $gt: { $field: 'budget' } } }, orderBy: [{ field: 'id', order: 'asc' }], context: c() }))).toEqual(['d1', 'd3']);
        expect(await engine.count(DEAL, { where: { title: 'a' }, context: c() })).toBe(1);
        const groups = await engine.aggregate(DEAL, {
          groupBy: ['owner'], aggregations: [COUNT, { function: 'sum', field: 'amount', alias: 'total', filter: { budget: 10 } }],
          having: { n: { $gt: 1 } }, context: c(),
        });
        expect(groups.map((g: any) => [g.owner, Number(g.n), Number(g.total)])).toEqual([['o1', 2, 50]]);
      });

      it(`a condition on a related object and an expand are answered as before, for ${who}`, async () => {
        expect(ids(await engine.find(DEAL, { where: { owner: { region: 'NA' } }, orderBy: [{ field: 'id', order: 'asc' }], context: { ...context } }))).toEqual(['d1', 'd3']);
        const [row] = await engine.find(DEAL, { where: { id: 'd2' }, expand: { owner: { object: OWNER, fields: ['id', 'region'] } }, context: { ...context } });
        expect(row.owner).toMatchObject({ id: 'o2', region: 'EU' });
      });
    }

    it('a declared field with a rule of its own keeps that rule\'s refusal, and nothing was written', async () => {
      for (const run of [
        (n: string) => engine.find(DEAL, { where: { [n]: { $gt: 0 } }, context: { ...MEMBER } }),
        (n: string) => engine.find(DEAL, { orderBy: [{ field: n, order: 'asc' }], context: { ...MEMBER } }),
        (n: string) => engine.aggregate(DEAL, { groupBy: [n], aggregations: [COUNT], context: { ...MEMBER } }),
      ]) {
        expect(await refusalOf(run('margin'))).toMatchObject({ code: 'PERMISSION_DENIED' });
        expect(await refusalOf(run('pin'))).toBeInstanceOf(Error);
        expect(await refusalOf(run('note'))).toBeInstanceOf(Error);
      }
      expect(ids(await engine.find(DEAL, { orderBy: [{ field: 'margin', order: 'asc' }], context: { ...SYSTEM } }))).toEqual(['d3', 'd2', 'd1']);
      const rows = await engine.find(DEAL, { orderBy: [{ field: 'id', order: 'asc' }], context: { ...SYSTEM } });
      expect(rows.map((row: any) => row.title)).toEqual(['a', 'b', 'c']);
    });
  });
}
