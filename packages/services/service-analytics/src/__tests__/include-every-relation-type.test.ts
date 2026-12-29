// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46553] A dataset's `include` joins through each of the four field types that
 * hold one record's id: `lookup`, `master_detail`, `user` and `tree`. The last
 * two passed every check at publish and were refused by every query.
 *
 * Each is asked next to a `lookup` that holds the same ids and points at the same
 * object: same answer. A `tree` points at the object that declares it, so there
 * every column is on both sides of the join under one name.
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set, each in a database of its own: `sys_user` is a
 * table every live suite may write.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null, live: true },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null, live: true },
];

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
const GROUP = 'os46553_group';
const BINDER = 'os46553_binder';
const DATABASE = 'os46553_include_types';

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

/** id, tier, amount, the group above, the person, the binder. */
const GROUPS: Array<[string, string, number, string | null, string | null, string]> = [
  ['root', 'gold', 1, null, 'ann', 'b1'],
  ['north', 'silver', 10, 'root', 'ann', 'b1'],
  ['south', 'silver', 20, 'root', 'bob', 'b2'],
  ['leaf', 'gold', 40, 'north', null, 'b2'],
];

/** The relation under test, the `lookup` that holds the same ids, a text field of the joined object, and one of its values. */
const RELATIONS = [
  { type: 'tree', via: 'above', twin: 'above_link', column: 'tier', value: 'gold' },
  { type: 'user', via: 'person', twin: 'person_link', column: 'name', value: 'ann' },
  { type: 'master_detail', via: 'binder', twin: 'binder_link', column: 'name', value: 'b1 name' },
  // Two steps up, through the same field twice.
  { type: 'tree over tree', via: 'above.above', twin: 'above_link.above_link', column: 'tier', value: 'gold' },
  { type: 'user over tree', via: 'above.person', twin: 'above_link.person_link', column: 'name', value: 'ann' },
] as const;

const datasetOver = (via: string, column: string, value: string) => DatasetSchema.parse({
  name: `by_${via.replace('.', '_')}`,
  label: 'Groups',
  object: GROUP,
  include: [via],
  dimensions: [
    { name: 'tier', field: 'tier', type: 'string' },
    { name: 'joined', field: `${via}.${column}`, type: 'string' },
  ],
  measures: [
    { name: 'groups', aggregate: 'count' },
    { name: 'amount', aggregate: 'sum', field: 'amount' },
    { name: 'matched', aggregate: 'sum', field: 'amount', filter: { [`${via}.${column}`]: value } },
    { name: 'joined_amount', aggregate: 'sum', field: `${via}.amount` },
  ],
});

for (const { label, config, live } of CELLS) {
  describe.skipIf(!config)(`a dataset joins through every relation type (${label})`, () => {
    let engine: ObjectQL;
    const services: Record<string, AnalyticsService> = {};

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
      const text = { type: 'text' };
      const number = { type: 'number' };
      const lookup = (reference: string) => ({ type: 'lookup', reference });
      engine.registry.registerObject({ name: 'sys_user', label: 'User', managedBy: 'better-auth', fields: { name: text, amount: number } } as never);
      engine.registry.registerObject({ name: BINDER, label: 'Binder', fields: { name: text, amount: number } } as never);
      engine.registry.registerObject({
        name: GROUP,
        label: 'Group',
        fields: {
          tier: text, amount: number,
          // Neither names its object: a tree points at its own, a user field at the users.
          above: { type: 'tree' }, person: { type: 'user' },
          binder: { type: 'master_detail', reference: BINDER },
          above_link: lookup(GROUP), person_link: lookup('sys_user'), binder_link: lookup(BINDER),
        },
      } as never);
      await engine.syncSchemas();
      await installDefaultOrganization(engine);
      const system = { context: { isSystem: true } } as never;
      await engine.insert('sys_user', [{ id: 'ann', name: 'ann', amount: 100 }, { id: 'bob', name: 'bob', amount: 200 }], system);
      await engine.insert(BINDER, [{ id: 'b1', name: 'b1 name', amount: 100 }, { id: 'b2', name: 'b2 name', amount: 200 }], system);
      for (const [id, tier, amount, above, person, binder] of GROUPS) {
        await engine.insert(GROUP, {
          id, tier, amount, above, person, binder, above_link: above, person_link: person, binder_link: binder,
        }, system);
      }
      services.native = await service({});
      services.engine = await service({ queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) });
    });

    afterAll(async () => {
      await engine?.destroy();
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`]);
    });

    describe.each(['native', 'engine'])('%s path', (path) => {
      const ask = async (via: string, column: string, value: string, selection: Record<string, unknown>) => {
        const { rows } = await services[path].queryDataset(datasetOver(via, column, value) as any, selection as any);
        return rows
          .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v == null || Number.isNaN(Number(v)) ? v : Number(v)])))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      };
      const refusal = (e: { code?: unknown; status?: unknown }) => ({ code: e.code, status: e.status });
      const measures = ['groups', 'amount', 'matched'];

      describe.each(RELATIONS)('$type', ({ via, twin, column, value }) => {
        it.each([
          ['as a dimension', { dimensions: ['tier', 'joined'], measures }],
          ['as a filter of the reader', { dimensions: ['tier'], measures, runtimeFilter: { joined: value } }],
          ['with totals', { dimensions: ['joined'], measures, totals: { groupings: [[]] } }],
          ['as a measure', { dimensions: ['tier'], measures: ['joined_amount'] }],
        ])('%s: the answer of a lookup to the same object', async (asked, selection) => {
          const [own, twins] = await Promise.all([via, twin].map((name) => ask(name, column, value, selection).catch(refusal)));
          expect(own).toEqual(twins);
          // The engine joins for one step and for no measure of the joined object, whatever the field's type.
          const beyondTheEngine = asked === 'as a measure' || (via.includes('.') && asked !== 'as a filter of the reader');
          if (path === 'engine' && beyondTheEngine) expect(own).toEqual({ code: 'INVALID_FIELD', status: 400 });
          else expect((own as unknown[]).length).toBeGreaterThan(0);
        });
      });

      it('a tree keeps the group and the group above it apart', async () => {
        const rows = await ask('above', 'tier', 'gold', { dimensions: ['tier', 'joined'], measures });
        expect(rows).toHaveLength(3);
        // The third is the root, which has no group above it.
        expect(rows).toEqual(expect.arrayContaining([
          { tier: 'gold', joined: 'silver', groups: 1, amount: 40, matched: 0 },
          { tier: 'silver', joined: 'gold', groups: 2, amount: 30, matched: 30 },
          expect.objectContaining({ tier: 'gold', groups: 1, amount: 1, matched: 0 }),
        ]));
        // The group's own tier and the tier above it, each filtered under its own name.
        expect(await ask('above', 'tier', 'gold', { measures, runtimeFilter: { tier: 'gold', joined: 'silver' } }))
          .toEqual([{ groups: 1, amount: 40, matched: 0 }]);
        if (path === 'native') {
          expect(await ask('above', 'tier', 'gold', { dimensions: ['tier'], measures: ['amount', 'joined_amount'] }))
            .toEqual([{ tier: 'gold', amount: 41, joined_amount: 10 }, { tier: 'silver', amount: 30, joined_amount: 2 }]);
        }
      });
    });
  });
}

/**
 * The object an `include` joins is asked its own exposure (ADR-0049), whatever the
 * type of the field that reaches it: a `user` or `tree` field opens no way into an
 * object its author closed to the API.
 */
describe('an include whose joined object is closed to the API is refused, whatever the field type', () => {
  const OPEN = 'os46553_open';
  const CLOSED = 'os46553_closed';
  const NO_AGGREGATE = 'os46553_no_aggregate';
  const CLOSED_TREE = 'os46553_closed_tree';
  const engines: ObjectQL[] = [];
  afterAll(async () => { for (const engine of engines) await engine.destroy(); });

  describe.each([
    ['native', {}],
    ['engine', { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) }],
  ])('%s path', (_path, options) => {
    let service: AnalyticsService;
    const reads: string[] = [];

    beforeAll(async () => {
      const engine = new ObjectQL({ logger: quiet } as any);
      engines.push(engine);
      engine.registerDriver(new SqlDriver(CELLS[0].config as never) as never, true);
      await engine.init();
      const name = { type: 'text' };
      const fields = (target: string) => Object.fromEntries(
        ['lookup', 'master_detail', 'tree'].map((type) => [`by_${type}`, { type, reference: target }]),
      );
      const register = (object: Record<string, unknown>) => engine.registry.registerObject({ label: 'X', ...object } as never);
      register({ name: CLOSED, enable: { apiEnabled: false }, fields: { name } });
      register({ name: NO_AGGREGATE, enable: { apiMethods: ['get'] }, fields: { name } });
      register({ name: CLOSED_TREE, enable: { apiEnabled: false }, fields: { name, above: { type: 'tree' } } });
      register({ name: 'sys_user', managedBy: 'better-auth', enable: { apiEnabled: false }, fields: { name } });
      register({ name: OPEN, fields: { name, ...fields(CLOSED), person: { type: 'user' }, link: { type: 'lookup', reference: 'sys_user' } } });
      register({ name: `${OPEN}_2`, fields: { name, ...fields(NO_AGGREGATE) } });
      await engine.syncSchemas();

      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin(options as any).init({
        getService: (key: string) => (key === 'data' ? engine : registered[key]),
        registerService: (key: string, svc: unknown) => { registered[key] = svc; },
        replaceService: (key: string, svc: unknown) => { registered[key] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      service = registered.analytics as AnalyticsService;
      for (const door of ['execute', 'aggregate', 'find'] as const) {
        const real = (engine as any)[door].bind(engine);
        (engine as any)[door] = (...args: unknown[]) => { reads.push(door); return real(...args); };
      }
    });

    const ask = (object: string, via: string, selection: Record<string, unknown>) => service.queryDataset(DatasetSchema.parse({
      name: 'closed_target', label: 'Closed target', object, include: [via],
      dimensions: [{ name: 'joined', field: `${via}.name`, type: 'string' }],
      measures: [
        { name: 'records', aggregate: 'count' },
        { name: 'matched', aggregate: 'count', filter: { [`${via}.name`]: 'x' } },
      ],
    }) as any, selection as any).then(
      ({ rows }) => ({ rows }),
      (e: { code?: string; status?: number; object?: string }) => ({ code: e.code, status: e.status, object: e.object }),
    );

    const disabled = { code: 'OBJECT_API_DISABLED', status: 404 };
    const noAggregate = { code: 'OBJECT_API_METHOD_NOT_ALLOWED', status: 405 };
    it.each([
      ...['by_lookup', 'by_master_detail', 'by_tree'].flatMap((via) => [
        { object: OPEN, via, refusal: { ...disabled, object: CLOSED } },
        { object: `${OPEN}_2`, via, refusal: { ...noAggregate, object: NO_AGGREGATE } },
      ]),
      // A user field always points at the users; next to it, the lookup that names them.
      ...['link', 'person'].map((via) => ({ object: OPEN, via, refusal: { ...disabled, object: 'sys_user' } })),
      // A tree that names no object points at the object that declares it.
      { object: CLOSED_TREE, via: 'above', refusal: { ...disabled, object: CLOSED_TREE } },
    ])('$object through $via', async ({ object, via, refusal }) => {
      reads.length = 0;
      for (const selection of [
        { dimensions: ['joined'], measures: ['records'] },
        { measures: ['matched'] },
        { measures: ['records'], runtimeFilter: { joined: 'x' } },
      ]) expect(await ask(object, via, selection), JSON.stringify(selection)).toEqual(refusal);
      expect(reads, 'nothing was read').toEqual([]);
    });
  });
});
