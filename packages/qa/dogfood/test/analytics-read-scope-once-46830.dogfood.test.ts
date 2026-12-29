// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46830] A report over a `controlled_by_parent` object states a person's read
 * scope once in its statement, and answers the rows it answered with two copies.
 *
 * The analytics service ANDs the scope into the query, and the security
 * middleware ANDs the same scope again when the engine runs it, on the object
 * the report counts and on the related one it groups by. SQLite builds each
 * `IN (SELECT …)` in full, so the second copy doubled the cost for a person
 * without View All. The engine now leaves the repeat out
 * (`packages/objectql/src/repeated-scope-conditions.ts`).
 *
 * The real security, sharing and analytics plugins over a real database. Every
 * record adds its own power of two, so a sum names exactly the rows it counted.
 *
 * The SQLite cell always runs. The PostgreSQL cell runs where `OS_TEST_POSTGRES_URL`
 * is set, in a database of its own. MySQL and PostgreSQL run in CI in
 * `joined-read-scope-parity.test.ts` of `@objectstack/service-analytics`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel, assembleExecutionContext, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import type { IAnalyticsService } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { DatasetSchema } from '@objectstack/spec/ui';

const PG = process.env.OS_TEST_POSTGRES_URL;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null, live: true },
];
const DATABASE = `os46830_scope_once_${process.pid}`;

const ACCOUNT = 'rso_account';
const ORDER = 'rso_order';
/** Its order is required. */
const LINE = 'rso_line';
/** Its order is optional: one without an order is its owner's, and View All's. */
const MEMO = 'rso_memo';
const HOME = 'org_rso_home';
const OTHER = 'org_rso_other';
const SYSTEM = { isSystem: true };

const read = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const viewAll = { ...read, viewAllRecords: true };
/** What each person holds on [account, order, line and memo]. */
const READERS = {
  /** Owns one account, and one is shared with them. */
  plain: [read, read, read],
  line_only: [read, read, viewAll],
  parents_only: [viewAll, viewAll, read],
  account_only: [viewAll, read, read],
  everything: [viewAll, viewAll, viewAll],
} as const;
type Reader = keyof typeof READERS;
const userOf = (reader: string) => `usr_rso_${reader}`;
const SETS = Object.entries(READERS).map(([name, [account, order, detail]]) => PermissionSetSchema.parse({
  name: `rso_${name}`, label: name, objects: { [ACCOUNT]: account, [ORDER]: order, [LINE]: detail, [MEMO]: detail },
}));
/** The most an agent may read, whoever it acts for: only accounts of the north. */
const AGENT = PermissionSetSchema.parse({
  name: 'rso_agent', label: 'Agent', objects: { [ACCOUNT]: read, [ORDER]: read, [LINE]: read, [MEMO]: read },
  rowLevelSecurity: [{ name: 'rso_north', object: ACCOUNT, operation: 'select', using: "record.area == 'north'" }],
});

const text = { type: 'text' };
const master = (reference: string, required: boolean) => ({ type: 'master_detail', reference, required });
const detail = (required: boolean) => ({ name: text, status: text, qty: { type: 'number' }, order: master(ORDER, required) });
const OBJECTS = [
  SysUser, SysMember, SysOrganization,
  { name: ACCOUNT, label: 'Account', sharingModel: 'private', fields: { name: text, area: text } },
  { name: ORDER, label: 'Order', sharingModel: 'controlled_by_parent', fields: { name: text, market: text, approval: text, account: master(ACCOUNT, true) } },
  { name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', fields: detail(true) },
  { name: MEMO, label: 'Memo', sharingModel: 'controlled_by_parent', fields: detail(false) },
];

const reportOn = (object: string) => DatasetSchema.parse({
  name: `${object}_report`, label: 'Report', object, include: ['order'],
  dimensions: [{ name: 'market', label: 'Market', field: 'order.market', type: 'string' }],
  measures: [{ name: 'qty', label: 'Quantity', aggregate: 'sum', field: 'qty' }],
});

/** Each record by its quantity: the market and approval of its order, or no order. */
const ORDER_OF: Record<number, { market: string; approval: string } | undefined> = {
  1: { market: 'eu', approval: 'ok' }, 2: { market: 'us', approval: 'ok' }, 4: { market: 'us', approval: 'no' }, 8: { market: 'eu', approval: 'ok' },
  64: { market: 'eu', approval: 'ok' },
};
const OPEN = [1, 16, 64];
/** The record of the other organization: a person sees it only where no wall stands. */
const OF_THE_OTHER = 64;

/** The lines and the memos each person reads. The memos whose order is blank (128) or gone (256) are nobody's. */
const READS: Record<string, { line: number[]; memo: number[] }> = {
  plain: { line: [1, 2, 4, 64], memo: [1, 2, 4, 64, 16] },
  line_only: { line: [], memo: [16, 32] },
  parents_only: { line: [1, 2, 4, 8, 64], memo: [1, 2, 4, 8, 64] },
  account_only: { line: [1, 2, 4, 8, 64], memo: [1, 2, 4, 8, 64] },
  everything: { line: [1, 2, 4, 8, 64], memo: [1, 2, 4, 8, 64, 16, 32] },
  // What both may read: the agent reaches no account of the south, the person not the account that is theirs alone.
  'agent for plain': { line: [1, 4, 64], memo: [1, 4, 64, 16] },
};

/** What a report asks for, and which records that is. */
const ASKED: Array<[string, Record<string, unknown> | undefined, (qty: number) => boolean]> = [
  ['every record', undefined, () => true],
  ['a condition or another on the order', { $or: [{ status: 'open' }, { 'order.approval': 'no' }] }, (qty) => OPEN.includes(qty) || ORDER_OF[qty]?.approval === 'no'],
  ['not a condition', { $not: { status: 'open' } }, (qty) => !OPEN.includes(qty)],
  ['a condition on the order', { 'order.approval': 'ok' }, (qty) => ORDER_OF[qty]?.approval === 'ok'],
];

/** Runs `statements` on the server the URL names, where this file creates and drops a database of its own. */
async function onServer(config: object, statements: string[]) {
  const admin = new SqlDriver(config as never);
  try {
    for (const statement of statements) await admin.execute(statement);
  } finally {
    await admin.disconnect();
  }
}

for (const { label, config, live } of CELLS) for (const posture of ['single', 'isolated'] as const) {
  describe.skipIf(!config)(`[#46830] one read scope in a report's statement (${label}, ${posture})`, () => {
    let kernel: ObjectKernel;
    let driver: SqlDriver;
    let ql: ObjectQL;
    let analytics: IAnalyticsService;
    const statements: string[] = [];
    const contexts = new Map<string, ExecutionContext>();
    const previous = process.env.OS_TENANCY_POSTURE;

    beforeAll(async () => {
      process.env.OS_TENANCY_POSTURE = posture;
      let own: Record<string, unknown> = config!;
      if (live) {
        await onServer(config!, [`drop database if exists ${DATABASE}`, `create database ${DATABASE}`]);
        const url = new URL(String(config!.connection));
        url.pathname = `/${DATABASE}`;
        own = { ...config, connection: url.toString() };
      }
      driver = new SqlDriver(own as never);
      const plugin = (name: string, init: (ctx: PluginContext) => void, dependencies?: string[]): Plugin =>
        ({ name, type: 'standard', version: '1.0.0', ...(dependencies ? { dependencies } : {}), async init(ctx) { init(ctx); } });
      kernel = new ObjectKernel({ logger: { level: 'silent' } });
      await kernel.use(plugin('test.driver', (ctx) => ctx.registerService('driver.default', driver)));
      await kernel.use(new ObjectQLPlugin());
      await kernel.use(plugin('test.objects', (ctx) => {
        ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
          id: 'test.rso', namespace: 'rso', version: '1.0.0', type: 'plugin', name: 'Read scope once', objects: OBJECTS,
        });
      }, ['com.objectstack.engine.objectql']));
      // The wall between organizations stands only where this service does (`bootStack`'s `posture-only`).
      if (posture === 'isolated') {
        await kernel.use({ ...plugin('test.org-scoping', (ctx) => ctx.registerService('org-scoping', {})), providesServices: ['org-scoping'] } as Plugin);
      }
      await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...SETS, AGENT] }));
      await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
      await kernel.use(new AnalyticsServicePlugin());
      await kernel.bootstrap();
      ql = kernel.getService<ObjectQL>('objectql');
      analytics = kernel.getService<IAnalyticsService>('analytics');

      const add = (object: string, tenantId: string, rows: Array<Record<string, unknown>>) =>
        ql.insert(object, rows as never, { context: { ...SYSTEM, tenantId } } as never);
      await add('sys_organization', HOME, [HOME, OTHER].map((id) => ({ id, name: id, slug: id })));
      const plain = userOf('plain');
      const nobody = userOf('everything');
      for (const reader of Object.keys(READERS)) {
        await add('sys_user', HOME, [{ id: userOf(reader), name: reader, email: `${reader}@rso.test`, email_verified: true }]);
        await add('sys_member', HOME, [{ user_id: userOf(reader), organization_id: HOME, role: 'member' }]);
        await add('sys_user_permission_set', HOME, [{ user_id: userOf(reader), permission_set: `rso_${reader}`, organization_id: HOME }]);
      }
      await add(ACCOUNT, HOME, [
        { id: 'a_mine', name: 'mine', area: 'north', owner_id: plain },
        { id: 'a_mine_south', name: 'mine, south', area: 'south', owner_id: plain },
        { id: 'a_shared', name: 'shared', area: 'north', owner_id: nobody },
        { id: 'a_theirs', name: 'theirs', area: 'north', owner_id: nobody },
      ]);
      // The other organization's account names the same owner: only the wall keeps it apart.
      await add(ACCOUNT, OTHER, [{ id: 'a_other', name: 'other', area: 'north', owner_id: plain }]);
      await add('sys_record_share', HOME, [{
        object_name: ACCOUNT, record_id: 'a_shared', recipient_type: 'user', recipient_id: plain, access_level: 'read', source: 'manual',
      }]);
      const order = (id: string, account: string, market: string, approval: string) => ({ id: `o_${id}`, name: id, account: `a_${account}`, market, approval });
      await add(ORDER, HOME, [
        order('mine', 'mine', 'eu', 'ok'), order('mine_south', 'mine_south', 'us', 'ok'),
        order('shared', 'shared', 'us', 'no'), order('theirs', 'theirs', 'eu', 'ok'),
      ]);
      await add(ORDER, OTHER, [order('other', 'other', 'eu', 'ok')]);
      const row = (qty: number, order: string | null, owner_id = nobody) =>
        ({ id: `r_${qty}`, name: `${qty}`, status: OPEN.includes(qty) ? 'open' : 'done', qty, order: order && `o_${order}`, owner_id });
      const under = [row(1, 'mine'), row(2, 'mine_south'), row(4, 'shared'), row(8, 'theirs')];
      await add(LINE, HOME, under);
      await add(MEMO, HOME, [...under, row(16, null, plain), row(32, null)]);
      for (const object of [LINE, MEMO]) await add(object, OTHER, [row(64, 'other')]);
      // Written past the doors: a blank reference, and one to an order that is gone.
      const knex = (driver as unknown as { knex: (table: string) => { insert(row: unknown): Promise<unknown> } }).knex;
      for (const [qty, reference] of [[128, ''], [256, 'o_gone']] as const) {
        await knex(MEMO).insert({ ...row(qty, null), order: reference, organization_id: HOME });
      }

      for (const reader of Object.keys(READERS)) contexts.set(reader, await contextOf(userOf(reader)));
      contexts.set('agent for plain', await contextOf(plain, AGENT.name));
      (driver as unknown as { knex: { on(event: 'query', seen: (q: { sql: string }) => void): void } }).knex
        .on('query', ({ sql }) => statements.push(sql.replace(/[`"]/g, '')));
    });

    afterAll(async () => {
      if (previous === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = previous;
      await kernel?.shutdown();
      await driver?.disconnect();
      if (live) await onServer(config!, [`drop database if exists ${DATABASE}`]);
    });

    const contextOf = async (userId: string, ceiling?: string): Promise<ExecutionContext> => {
      const authz = await resolveAuthzContext({
        ql, headers: {}, tenancyPosture: posture,
        getSession: async () => ({ user: { id: userId }, session: { id: `ses_${userId}`, userId, activeOrganizationId: HOME } }),
      } as never);
      return assembleExecutionContext({
        authz,
        oauth: ceiling && { userId, scopes: ['data:read'], clientId: 'rso_agent', scopePermissions: [ceiling], delegatesActions: false },
        localization: undefined, requestLocale: undefined, accessToken: undefined,
      } as never) as ExecutionContext;
    };

    /** The sum per market, and the statement that counted it. */
    const ask = async (reader: string, object: string, where?: Record<string, unknown>, dimensions = ['market']) => {
      statements.length = 0;
      const { rows } = await analytics.queryDataset!(reportOn(object) as never, { dimensions, measures: ['qty'], runtimeFilter: where } as never, contexts.get(reader)!);
      const counted = statements.filter((sql) => sql.includes(` from ${object} `));
      return { sums: Object.fromEntries(rows.map((r) => [String(r.market ?? 'all'), Number(r.qty)])), sql: counted.join('\n') };
    };

    describe.each(Object.keys(READS))('%s', (reader) => {
      it.each([['line', LINE], ['memo', MEMO]] as const)('each report over a %s sums the records the person reads', async (kind, object) => {
        const reads = READS[reader][kind].filter((qty) => posture === 'single' || qty !== OF_THE_OTHER);
        for (const [what, where, matches] of ASKED) {
          const expected: Record<string, number> = {};
          for (const qty of reads.filter(matches)) {
            const market = ORDER_OF[qty]?.market ?? '(restricted)';
            expected[market] = (expected[market] ?? 0) + qty;
          }
          expect((await ask(reader, object, where)).sums, what).toEqual(expected);
        }
        const listed = await ql.find(object, { context: contexts.get(reader) } as never) as Array<{ qty: unknown }>;
        expect(listed.map((row) => Number(row.qty)).sort((a, b) => a - b), 'the list').toEqual([...reads].sort((a, b) => a - b));
      });
    });

    it.each(['plain', 'agent for plain'])('the statement holds the scope once per object it reads (%s)', async (reader) => {
      const reads = (sql: string) => [ORDER, ACCOUNT].map((object) => sql.split(`from ${object} `).length - 1);
      for (const object of [LINE, MEMO]) {
        // Ungrouped: the records counted. Grouped by the order: and the orders joined.
        expect(reads((await ask(reader, object, undefined, [])).sql)).toEqual([1, 1]);
        expect(reads((await ask(reader, object)).sql)).toEqual([2, 2]);
        // Another condition over the same order is not the scope, and stays beside it.
        expect(reads((await ask(reader, object, { 'order.approval': 'ok' })).sql)).toEqual([3, 3]);
      }
    });
  });
}
