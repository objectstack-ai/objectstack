// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ObjectQL#planReadScope` on the real stack: a `find` on `sys_comment` whose
 * `record_id` is scoped by a planned, caller-run read of a business object
 * reaches the SQL driver as ONE statement, and answers exactly the rows the
 * two-step route answers — read the object's ids as the caller, then `$in` —
 * for an unrestricted member, a row-scoped member and a member with no read
 * on the object.
 *
 * `record_id` is a platform-stamped text pointer, not a declared relation
 * (ADR-0139 E7), so the nested-relation form cannot reach it; the planned
 * read is the mechanism that form already uses (`relation-semi-join.ts`),
 * entered by name. The comment gate is unchanged: the comment read is an
 * ordinary caller-context `find`, and `AuditPlugin`'s read middleware ANDs
 * its thread gate into it as on any read.
 *
 *  - the REAL `AuditPlugin` (the comment object, its parent-pair stamp and its
 *    read gate);
 *  - the REAL `SecurityPlugin` with the shipped baseline plus three
 *    permission sets on the parent object: a full read, a read narrowed by a
 *    row-level rule with one field the holder may not read, and none;
 *  - the REAL `SqlDriver`, one cell per dialect.
 *
 * An `afterFind` hook on the business object counts against that one statement
 * only where it would run on the planned read (`after-find-hook-verdict.ts` in
 * `@objectstack/objectql`): the last case holds it on each dialect.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs. The PostgreSQL cell runs where
 * `OS_TEST_POSTGRES_URL` is set and is a named skip otherwise; it creates a
 * database of its own on that server and drops it afterwards. CI sets it.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, assembleExecutionContext, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { isComposedReadableIds, isReadableIds } from '@objectstack/spec/data';
import type { EngineQueryOptions, FilterCondition } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const COMMENT = 'sys_comment';
/** The parent object a list page would show. */
const ACCOUNT = 'rss_account';
/** A second parent object: its comments must never reach an account-scoped read. */
const BOARD = 'rss_board';
const ORG = 'org_rss';

const ALICE = 'usr_rss_alice';
const BOB = 'usr_rss_bob';
const CAROL = 'usr_rss_carol';

/** Reads every account, every field. */
const FULL_SET = PermissionSetSchema.parse({
  name: 'rss_account_full',
  label: 'Accounts — full read',
  objects: {
    [ACCOUNT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    [BOARD]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
});

/** Reads the accounts outside region HIDDEN, and may not read `secret`. */
const SCOPED_SET = PermissionSetSchema.parse({
  name: 'rss_account_scoped',
  label: 'Accounts — row-scoped read',
  objects: {
    [ACCOUNT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    [BOARD]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
  fields: { [`${ACCOUNT}.secret`]: { readable: false, editable: false } },
  rowLevelSecurity: [{ name: 'rss_account_region', object: ACCOUNT, operation: 'all', using: "record.region != 'HIDDEN'" }],
});

/** Reads the board only: no read on accounts at all. */
const BOARD_ONLY_SET = PermissionSetSchema.parse({
  name: 'rss_board_only',
  label: 'Board only',
  objects: { [BOARD]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});

const SYS = { isSystem: true, tenantId: ORG } as const;

interface Cell {
  id: 'sqlite' | 'pg';
  label: string;
  env: string | null;
  url: string | undefined;
}

const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, url: 'sqlite' },
  { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', url: process.env.OS_TEST_POSTGRES_URL },
];

/** The accounts: region, status, the field the scoped set may not read. */
const ACCOUNTS = [
  { id: 'acc_na_open', name: 'NA open', region: 'NA', status: 'open', secret: 's1' },
  { id: 'acc_eu_open', name: 'EU open', region: 'EU', status: 'open', secret: 's2' },
  { id: 'acc_hidden_open', name: 'Hidden open', region: 'HIDDEN', status: 'open', secret: 's3' },
  { id: 'acc_na_closed', name: 'NA closed', region: 'NA', status: 'closed', secret: 's4' },
];

/** Each case: the `where` on accounts, as a list page's filter would carry it. */
const CASES: ReadonlyArray<readonly [string, FilterCondition | undefined]> = [
  ['no filter — every account the caller reads', undefined],
  ['status = open', { status: 'open' }],
  ['region in (NA, HIDDEN)', { region: { $in: ['NA', 'HIDDEN'] } }],
  ['$or of two columns', { $or: [{ status: 'closed' }, { region: 'EU' }] }],
  ['no account matches', { status: 'archived' }],
];

function driverPlugin(driver: SqlDriver): Plugin {
  return {
    name: 'test.driver.sql',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('driver.default', driver);
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.comment-read-scope',
        namespace: 'rss',
        version: '1.0.0',
        type: 'plugin',
        name: 'Comment read scope fixture',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          {
            name: ACCOUNT,
            label: 'Account',
            // Org-wide readable: this fixture's subject is the permission-set grants, not
            // row sharing.
            sharingModel: 'public_read',
            fields: {
              name: { type: 'text', label: 'Name' },
              region: { type: 'text', label: 'Region' },
              status: { type: 'text', label: 'Status' },
              secret: { type: 'text', label: 'Secret' },
            },
          },
          { name: BOARD, label: 'Board', sharingModel: 'public_read', fields: { name: { type: 'text', label: 'Name' } } },
        ],
      });
    },
  };
}

/** A fresh database on the live server for the PostgreSQL cell, and its drop. */
async function provisionPgDatabase(adminUrl: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `os_rss_${process.pid}_${Date.now().toString(36)}`;
  const admin = new SqlDriver({ client: 'pg', connection: adminUrl } as any);
  await admin.execute(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    drop: async () => {
      try {
        await admin.execute(`drop database if exists ${name} with (force)`);
      } finally {
        await admin.disconnect().catch(() => {});
      }
    },
  };
}

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(
    `planReadScope scopes sys_comment.record_id by a caller-run read of the parent — ${cell.label}${cell.url ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let kernel: ObjectKernel;
      let ql: ObjectQL;
      let driver: SqlDriver;
      let dropDatabase: (() => Promise<void>) | undefined;
      /** Each persona's context as the platform's one resolver gives it. */
      const as: Record<string, any> = {};
      /** account id → the ids of the comments on it (top-level and replies). */
      const commentsOn = new Map<string, string[]>();
      const boardComments: string[] = [];

      const contextOf = async (userId: string): Promise<any> => {
        const authz = await resolveAuthzContext({
          ql,
          headers: {},
          getSession: async () => ({
            user: { id: userId },
            session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG },
          }),
        } as never);
        return assembleExecutionContext({
          authz,
          oauth: undefined,
          localization: undefined,
          requestLocale: undefined,
          accessToken: undefined,
        } as never);
      };

      /** Driver reads per object while `run` runs, and the query each comment read handed the driver. */
      const readsDuring = async <T>(run: () => Promise<T>): Promise<{ result: T; reads: Record<string, number>; commentWheres: unknown[] }> => {
        const reads: Record<string, number> = {};
        const commentWheres: unknown[] = [];
        const d = driver as any;
        const saved: Record<string, (...a: unknown[]) => unknown> = {};
        for (const verb of ['find', 'findOne', 'count', 'aggregate', 'findStream']) {
          if (typeof d[verb] !== 'function') continue;
          saved[verb] = d[verb];
          d[verb] = (object: string, ...rest: unknown[]) => {
            reads[object] = (reads[object] ?? 0) + 1;
            if (object === COMMENT) commentWheres.push((rest[0] as { where?: unknown } | undefined)?.where);
            return saved[verb].call(d, object, ...rest);
          };
        }
        try {
          return { result: await run(), reads, commentWheres };
        } finally {
          for (const [verb, fn] of Object.entries(saved)) d[verb] = fn;
        }
      };

      /** Every `$in` comparand in a driver `where`, by kind: a composed leaf over `object`, or a literal id list. */
      const inComparands = (where: unknown): Array<'leaf' | 'list'> => {
        const found: Array<'leaf' | 'list'> = [];
        const walk = (v: unknown) => {
          if (Array.isArray(v)) { v.forEach(walk); return; }
          if (!v || typeof v !== 'object') return;
          for (const [k, x] of Object.entries(v)) {
            if (k === '$in') {
              if (isComposedReadableIds(x)) { if ((x as { object: string }).object === ACCOUNT) found.push('leaf'); } else if (Array.isArray(x)) found.push('list');
            } else walk(x);
          }
        };
        walk(where);
        return found;
      };

      /** The comment ids a caller is answered, scoped by the planned read. */
      const viaPlannedScope = async (ctx: any, where: FilterCondition | undefined) => {
        const scope = await ql.planReadScope(COMMENT, ACCOUNT, { ...(where ? { where } : {}), context: ctx });
        const rows = await ql.find(COMMENT, { where: { object_name: ACCOUNT, record_id: { $in: scope } }, context: ctx } as EngineQueryOptions);
        return { scope, ids: rows.map((r: any) => String(r.id)).sort() };
      };

      /** The two-step route: read the account ids as the caller, then `$in`. */
      const viaTwoStep = async (ctx: any, where: FilterCondition | undefined) => {
        const accounts = await ql.find(ACCOUNT, { ...(where ? { where } : {}), fields: ['id'], context: ctx } as EngineQueryOptions);
        const ids = accounts.map((r: any) => r.id);
        const rows = await ql.find(COMMENT, { where: { object_name: ACCOUNT, record_id: { $in: ids } }, context: ctx } as EngineQueryOptions);
        return rows.map((r: any) => String(r.id)).sort();
      };

      /** The comment ids on `accounts`. */
      const expectedOn = (accounts: string[]) => accounts.flatMap((a) => commentsOn.get(a) ?? []).sort();

      beforeAll(async () => {
        let config: Record<string, unknown>;
        if (cell.id === 'pg') {
          const db = await provisionPgDatabase(cell.url!);
          dropDatabase = db.drop;
          config = { client: 'pg', connection: db.url };
        } else {
          config = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
        }
        driver = new SqlDriver(config as any);
        kernel = new ObjectKernel({ logger: { level: 'silent' } });
        await kernel.use(driverPlugin(driver));
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(objectsPlugin());
        await kernel.use(new AuditPlugin());
        await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...defaultPermissionSets, FULL_SET, SCOPED_SET, BOARD_ONLY_SET] }));
        await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
        await kernel.bootstrap();
        ql = kernel.getService<ObjectQL>('objectql');

        await ql.insert('sys_organization', { id: ORG, name: 'RSS', slug: 'rss' }, { context: SYS });
        const grants: Record<string, string> = { [ALICE]: FULL_SET.name, [BOB]: SCOPED_SET.name, [CAROL]: BOARD_ONLY_SET.name };
        for (const [userId, set] of Object.entries(grants)) {
          await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@rss.test`, email_verified: true }, { context: SYS });
          await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, { context: SYS });
          await ql.insert('sys_user_permission_set', { user_id: userId, permission_set: set, organization_id: ORG }, { context: SYS } as never);
        }
        for (const userId of Object.keys(grants)) as[userId] = await contextOf(userId);

        for (const account of ACCOUNTS) await ql.insert(ACCOUNT, { ...account }, { context: SYS });
        const board = await ql.insert(BOARD, { id: 'brd_1', name: 'board' }, { context: SYS });
        // Two threads per account, one with a reply; written as Alice, the platform stamps the parent pair.
        for (const account of ACCOUNTS) {
          const ids: string[] = [];
          for (const body of ['first', 'second']) {
            const row = await ql.insert(
              COMMENT,
              { thread_id: `${ACCOUNT}:${account.id}`, author_id: ALICE, body: `${account.id} ${body}` },
              { context: { ...SYS, userId: ALICE } },
            );
            ids.push(String(row.id));
          }
          const reply = await ql.insert(
            COMMENT,
            { thread_id: `${ACCOUNT}:${account.id}`, author_id: ALICE, body: 'reply', parent_id: ids[0] },
            { context: { ...SYS, userId: ALICE } },
          );
          ids.push(String(reply.id));
          commentsOn.set(account.id, ids);
        }
        const onBoard = await ql.insert(
          COMMENT,
          { thread_id: `${BOARD}:${board.id}`, author_id: ALICE, body: 'board thread' },
          { context: { ...SYS, userId: ALICE } },
        );
        boardComments.push(String(onBoard.id));
      }, 180_000);

      afterAll(async () => {
        if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
        if (dropDatabase) await dropDatabase();
      }, 60_000);

      it('the fixture is armed: the parent pair is stamped, and each member reads the accounts its set grants', async () => {
        const stamped = await ql.find(COMMENT, { where: { object_name: ACCOUNT }, fields: ['id', 'record_id'], context: SYS } as EngineQueryOptions);
        expect(stamped).toHaveLength(ACCOUNTS.length * 3);
        const readable = async (userId: string) =>
          (await ql.find(ACCOUNT, { fields: ['id'], context: as[userId] } as EngineQueryOptions)).map((r: any) => r.id).sort();
        expect(await readable(ALICE)).toEqual(ACCOUNTS.map((a) => a.id).sort());
        expect(await readable(BOB)).toEqual(ACCOUNTS.filter((a) => a.region !== 'HIDDEN').map((a) => a.id).sort());
        // Carol holds no read on accounts: the security layer refuses her read of the object outright.
        const carol = await ql.find(ACCOUNT, { fields: ['id'], context: as[CAROL] } as EngineQueryOptions).then(() => 'served', (e: any) => e?.code);
        expect(carol).toBe('PERMISSION_DENIED');
      });

      it('an unrestricted and a row-scoped member: exactly the two-step route\'s rows, the comments on the accounts they read and the filter selects', async () => {
        const pick = (userId: string, where: FilterCondition | undefined) => {
          const visible = ACCOUNTS.filter((a) => userId === ALICE || a.region !== 'HIDDEN');
          if (!where) return visible.map((a) => a.id);
          const matches = (a: (typeof ACCOUNTS)[number], w: any): boolean => {
            if (w.$or) return w.$or.some((x: any) => matches(a, x));
            return Object.entries(w).every(([k, v]: [string, any]) =>
              v && typeof v === 'object' && '$in' in v ? v.$in.includes((a as any)[k]) : (a as any)[k] === v);
          };
          return visible.filter((a) => matches(a, where)).map((a) => a.id);
        };
        for (const userId of [ALICE, BOB]) {
          for (const [name, where] of CASES) {
            const label = `${userId} · ${name}`;
            const planned = await viaPlannedScope(as[userId], where);
            expect(isReadableIds(planned.scope), `${label}: planned, not an id list`).toBe(true);
            expect(planned.ids, label).toEqual(await viaTwoStep(as[userId], where));
            expect(planned.ids, `${label}: the rows it means`).toEqual(expectedOn(pick(userId, where)));
            // Never a comment on another object.
            for (const id of boardComments) expect(planned.ids, label).not.toContain(id);
          }
        }
      });

      it('ONE driver statement for the scoped read: the parent read is planned, never run, and the comment statement carries it as a subquery — no id list', async () => {
        for (const userId of [ALICE, BOB]) {
          const planned = await readsDuring(() => viaPlannedScope(as[userId], { status: 'open' }));
          const twoStep = await readsDuring(() => viaTwoStep(as[userId], { status: 'open' }));
          // The parent is never read: its read was planned.
          expect(planned.reads[ACCOUNT] ?? 0, `${userId}: no account read`).toBe(0);
          // CONTROL the two-step route reads the accounts first.
          expect(twoStep.reads[ACCOUNT], `${userId}: control`).toBe(1);
          // The comment statements are the two-step route's, one for one: the scope adds none. (The comment
          // gate also asks once for rows its parent pair has not reached, `object_name IS NULL` — its own
          // probe, paid on both routes alike.)
          expect(planned.reads[COMMENT], userId).toBe(twoStep.reads[COMMENT]);
          // The threads statement carries the planned read as the composed leaf over the parent; no id list
          // reached the driver anywhere.
          const threads = planned.commentWheres[planned.commentWheres.length - 1];
          expect(inComparands(threads), `${userId}: the threads statement`).toContain('leaf');
          for (const where of planned.commentWheres) expect(inComparands(where), userId).not.toContain('list');
          // CONTROL the two-step route hands the driver the id list.
          expect(inComparands(twoStep.commentWheres[twoStep.commentWheres.length - 1]), `${userId}: control`).toContain('list');
        }
      });

      it('a member with no read on the parent: the same answer as the two-step route — the parent read\'s own refusal, nothing read', async () => {
        const twoStep = await viaTwoStep(as[CAROL], { status: 'open' }).then(() => 'served', (e: any) => e?.code);
        const planned = await readsDuring(() => ql.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' }, context: as[CAROL] }).then(() => 'served', (e: any) => e?.code));
        expect(planned.result).toBe(twoStep);
        expect(planned.result).toBe('PERMISSION_DENIED');
        expect(planned.reads[ACCOUNT] ?? 0).toBe(0);
        // …and the comment read itself serves her no account comment, the gate's own answer.
        const direct = await ql.find(COMMENT, { where: { object_name: ACCOUNT }, context: as[CAROL] } as EngineQueryOptions);
        expect(direct).toEqual([]);
      });

      it('a filter naming a field the caller cannot read is refused PERMISSION_DENIED — never answered empty', async () => {
        const err = await ql.planReadScope(COMMENT, ACCOUNT, { where: { secret: 's1' }, context: as[BOB] }).then(() => null, (e: any) => e);
        expect(err?.code).toBe('PERMISSION_DENIED');
        // The same refusal the two-step route's first read gives.
        const twoStep = await viaTwoStep(as[BOB], { secret: 's1' }).then(() => null, (e: any) => e);
        expect(twoStep?.code).toBe('PERMISSION_DENIED');
        // CONTROL a member who may read the field is served the one account's comments.
        expect((await viaPlannedScope(as[ALICE], { secret: 's1' })).ids).toEqual(expectedOn(['acc_na_open']));
      });

      it('a JSON copy of the planned scope in a where is refused INVALID_FILTER, as any request-written comparand is', async () => {
        const scope = await ql.planReadScope(COMMENT, ACCOUNT, { where: { status: 'open' }, context: as[BOB] });
        const copy = JSON.parse(JSON.stringify(scope));
        const err = await ql.find(COMMENT, { where: { object_name: ACCOUNT, record_id: { $in: copy } }, context: as[BOB] } as unknown as EngineQueryOptions).then(() => null, (e: any) => e);
        expect(err?.code).toBe('INVALID_FILTER');
      });

      // Declared timeout: the 1,005-row insert is ~2.4 s on an idle box but overran the 5 s default on a loaded merge-group shard.
      it('no cap on the planned path: more than 1,000 matching parents, one statement, the comment on the last one is found', async () => {
        const bulk = Array.from({ length: 1005 }, (_, i) => ({ id: `acc_bulk_${String(i).padStart(4, '0')}`, name: `bulk ${i}`, region: 'NA', status: 'bulk', secret: 'x' }));
        await ql.insert(ACCOUNT, bulk, { context: SYS } as any);
        const last = bulk[bulk.length - 1].id;
        const row = await ql.insert(
          COMMENT,
          { thread_id: `${ACCOUNT}:${last}`, author_id: ALICE, body: 'on the last bulk account' },
          { context: { ...SYS, userId: ALICE } },
        );
        commentsOn.set(last, [String(row.id)]);
        const planned = await readsDuring(() => viaPlannedScope(as[BOB], { status: 'bulk' }));
        expect(planned.result.ids).toEqual([String(row.id)]);
        expect(planned.reads[ACCOUNT] ?? 0).toBe(0);
        for (const where of planned.commentWheres) expect(inComparands(where)).not.toContain('list');
        // CONTROL the two-step route reads all 1,005 ids first, and lands on the same row.
        expect(await viaTwoStep(as[BOB], { status: 'bulk' })).toEqual([String(row.id)]);
      }, 30_000);

      it('an afterFind hook on the parent: one whose condition is false leaves the read planned; one that runs narrows, and is refused over the cap', async () => {
        const ran: string[] = [];
        const hook = (name: string, condition?: string) => ql.bindHooks([{
          name, object: ACCOUNT, events: ['afterFind'], ...(condition ? { condition } : {}),
          handler: async (ctx: any) => { ran.push(name); ctx.result = ctx.result.filter((r: any) => !r.id.startsWith('acc_eu')); },
        }] as never, { packageId: `app:${name}` });
        const refusal = async (where: FilterCondition) => viaPlannedScope(as[BOB], where).then(() => null, (e: any) => ({ code: e?.code, status: e?.status }));
        const total = 1010;
        await ql.insert(ACCOUNT, Array.from({ length: total }, (_, i) => ({ id: `acc_hk_${i}`, name: `hk ${i}`, region: 'NA', status: 'hooked', secret: 'x' })), { context: SYS } as any);
        const row = await ql.insert(COMMENT, { thread_id: `${ACCOUNT}:acc_hk_${total - 1}`, author_id: ALICE, body: 'on the last one' }, { context: { ...SYS, userId: ALICE } });

        hook('com.example.never', 'false');
        const planned = await readsDuring(() => viaPlannedScope(as[BOB], { status: 'hooked' }));
        expect(planned.result.ids).toEqual([String(row.id)]);
        expect(planned.reads[ACCOUNT] ?? 0).toBe(0);
        expect((await viaPlannedScope(as[BOB], { status: 'open' })).ids).toEqual(expectedOn(['acc_na_open', 'acc_eu_open']));
        expect(ran).toEqual([]);

        // A hook that runs, with a condition that holds and with none: the record it takes out scopes no comment.
        for (const [name, condition] of [['com.example.holds', 'has(record.ast)'], ['com.example.bare', undefined]] as const) {
          hook(name, condition);
          expect((await viaPlannedScope(as[BOB], { status: 'open' })).ids, name).toEqual(expectedOn(['acc_na_open']));
          expect(ran, name).toContain(name);
          expect(await refusal({ status: 'hooked' }), name).toEqual({ code: 'INVALID_FILTER', status: 400 });
          ql.unregisterHooksByPackage(`app:${name}`);
        }
        ql.unregisterHooksByPackage('app:com.example.never');
      }, 30_000);
    },
  );
}
