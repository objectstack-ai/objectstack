// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The comment threads read, `POST /api/v1/comments/threads/query`: the
// top-level comments on the records a list filter selects, read as the
// caller — the read a list page's comment panel asks.
//
// ## What is pinned here, and where
//
// The first describe is the HTTP acceptance, on a real org-bound boot (the
// real Hono app, better-auth sign-ups, the real SecurityPlugin with the
// shipped baseline plus the fixture's sets, the real AuditPlugin and its
// comment registrar, the SQLite driver). One request per case, as members
// with different row scope:
//
//   - a filter selecting 3 of 5 records answers only their open top-level
//     threads, newest first, each with the record's id and name, its reply
//     count and its latest three distinct repliers;
//   - a member whose row scope hides one of the 3 is not answered its
//     threads; a member with no read on the object gets that read's own
//     `403 PERMISSION_DENIED`;
//   - `showResolved` and `onlyMine`;
//   - `limit` + `cursor` walk every thread once while a comment is posted
//     between pages;
//   - an unknown body key, any query parameter, a `limit` out of range:
//     `400 VALIDATION_ERROR`, and neither the planned read nor a read of the
//     object or of `sys_comment` happened; a filter on a field the caller
//     cannot read: `PERMISSION_DENIED`; comments off: `403`; anonymous: `401`;
//   - a view past the engine's id cap (1,005 matching records) answered in
//     full, the threads read reaching the driver as ONE statement carrying
//     the planned read as a subquery (the driver's call log is the query log).
//
// Inside it, `[hosted]` drives the same read on the same boot through a runtime
// `HttpDispatcher` alone (`hosted-dispatcher.testkit.ts`), the way a hosted
// tenant kernel with no `http.server` is reached: the dispatcher's `/comments`
// domain forwards the request to the kernel's comment member. A full reader
// and the row-scoped member are each answered exactly the threads on the
// records they read; the member with no read gets `403 PERMISSION_DENIED`;
// anonymous `401`; and behind a host whose kernel resolver places the request
// in an environment, a signed-in non-member is refused
// `403 PROJECT_MEMBERSHIP_REQUIRED` before the read is planned while a member
// of it is answered. The membership store is a fixture standing in for the
// cloud-provided `sys_environment_member`; the judgment over it is the
// dispatcher's own. Without the domain's `POST` shape each of those answers,
// except the membership refusal (the preamble answers it before any route is
// matched), is the dispatcher's route miss instead.
//
// The second describe drives the same read (`queryCommentThreads`, the body
// the route runs after its shell) on the real engine, the real SecurityPlugin
// and the SQL driver, one cell per dialect: the past-the-cap view and the one
// threads statement on SQLite AND PostgreSQL, the row-scoped member, the
// member with no read, and two users through one engine — each request plans
// its own scope under its own context, never a scope kept from another
// request; the keyset walking two threads stored one microsecond apart (on
// PostgreSQL, where the column keeps microseconds and every read hands back
// milliseconds) across a page edge, each answered once; and the reply count
// and latest repliers taken from the stored thread root on that driver —
// replies microseconds past their millisecond, three deep — the same before
// the backfill (no reply stamped) and after it. The PostgreSQL cell runs
// where `OS_TEST_POSTGRES_URL` is set (it
// creates a database of its own there and drops it) and is a named skip
// otherwise; no CI job provisions that variable for this suite, so it is
// red-capable and un-run in CI, and the PR that landed this file names its
// local PostgreSQL 16 run.
//
// `@objectstack/plugin-audit` resolves through its BUILT output here.
// Fixtures are synthetic.
//
// The authorization conformance matrix row this file proves (the
// `authz-row:` line below is the row id, read by `authz-conformance.test.ts`):
// authz-row: comment-threads-read-session

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin, backfillCommentParticipants, queryCommentThreads } from '@objectstack/plugin-audit';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { ObjectKernel, assembleExecutionContext, resolveAuthzContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field, isComposedReadableIds } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { catalogPermissionSet } from './catalog-permission-set.js';
import { hostedDispatcherDoor, type HostedDoorCall } from './hosted-dispatcher.testkit.js';

const SYS = { isSystem: true } as const;
const COMMENT = 'sys_comment';
const ROUTE = '/comments/threads/query';

type Row = Record<string, any>;
type Answer = { status: number; json: any };

/** Every `$in` comparand in a driver `where`, by kind: a composed leaf over `object`, or a literal id list. */
function inComparands(where: unknown, object: string): Array<'leaf' | 'list'> {
  const found: Array<'leaf' | 'list'> = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === '$in') {
        if (isComposedReadableIds(x)) {
          if ((x as { object: string }).object === object) found.push('leaf');
        } else if (Array.isArray(x)) found.push('list');
      } else walk(x);
    }
  };
  walk(where);
  return found;
}

/**
 * The comment read gate's own probe for rows its parent pair has not reached
 * (`object_name IS NULL` ANDed into a read): paid on every `sys_comment` read,
 * this read's or any other, and not one of this read's statements.
 */
const isGateNullParentProbe = (where: unknown): boolean => JSON.stringify(where ?? null).includes('{"object_name":{"$null":true}}');

/**
 * The top-level comment statements of one threads read that carry a planned
 * read over `object` as a subquery: the threads statement, and the gate's own
 * null-parent probe of that read. (The replies read names the page's record
 * ids and carries only the gate's own leaf; it asks `parent_id` not null.)
 */
function plannedStatements(reads: Array<{ object: string; query: any }>, object: string) {
  const carrying = reads.filter(
    (r) => r.object === COMMENT && inComparands(r.query?.where, object).includes('leaf') && JSON.stringify(r.query?.where).includes('"parent_id":{"$null":true}'),
  );
  return {
    threads: carrying.filter((r) => !isGateNullParentProbe(r.query?.where)),
    gateProbes: carrying.filter((r) => isGateNullParentProbe(r.query?.where)),
  };
}

/** Every driver read while `run` runs: the object and the query the driver was handed. */
async function driverReadsDuring<T>(driver: any, run: () => Promise<T>): Promise<{ result: T; reads: Array<{ object: string; query: any }> }> {
  const reads: Array<{ object: string; query: any }> = [];
  const saved: Record<string, (...a: unknown[]) => unknown> = {};
  for (const verb of ['find', 'findOne', 'count', 'aggregate', 'findStream']) {
    if (typeof driver[verb] !== 'function') continue;
    saved[verb] = driver[verb];
    driver[verb] = (object: string, ...rest: unknown[]) => {
      reads.push({ object, query: rest[0] });
      return saved[verb].call(driver, object, ...rest);
    };
  }
  try {
    return { result: await run(), reads };
  } finally {
    for (const [verb, fn] of Object.entries(saved)) driver[verb] = fn;
  }
}

// ───────────────────────────── the HTTP acceptance ─────────────────────────────

const DEAL = 'ctq_deal';
const QUIET = 'ctq_quiet';

const CtqDeal = ObjectSchema.create({
  name: DEAL,
  label: 'Thread Deal',
  pluralLabel: 'Thread Deals',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    region: Field.text({ label: 'Region' }),
    status: Field.text({ label: 'Status' }),
    secret: Field.text({ label: 'Secret' }),
  },
});

const CtqQuiet = ObjectSchema.create({
  name: QUIET,
  label: 'Thread Quiet Record',
  pluralLabel: 'Thread Quiet Records',
  sharingModel: 'public_read_write',
  enable: { feeds: false },
  fields: { name: Field.text({ label: 'Name', required: true }) },
});

const threadsStack = defineStack({
  manifest: {
    id: 'com.dogfood.comment-threads-query',
    namespace: 'ctq',
    version: '0.0.0',
    type: 'app',
    name: 'Comment Threads Read Fixture',
    description: 'Two objects for the comment threads read: one whose records carry threads, one with comments switched off.',
  },
  objects: [CtqDeal, CtqQuiet],
});

/** The members who read every deal: read and write both fixture objects. */
const ctqMemberSet: PermissionSet = PermissionSetSchema.parse({
  name: 'ctq_member',
  label: 'Threads fixture — deal member',
  objects: {
    [DEAL]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    [QUIET]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
  },
});

/** Reads the deals outside region HIDDEN, and may not read `secret`. */
const ctqScopedSet: PermissionSet = PermissionSetSchema.parse({
  name: 'ctq_scoped',
  label: 'Threads fixture — row-scoped deal read',
  objects: { [DEAL]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
  fields: { [`${DEAL}.secret`]: { readable: false, editable: false } },
  rowLevelSecurity: [{ name: 'ctq_deal_region', object: DEAL, operation: 'all', using: "record.region != 'HIDDEN'" }],
});

/** Reads the quiet object only: no read on deals at all. */
const ctqNoDealSet: PermissionSet = PermissionSetSchema.parse({
  name: 'ctq_no_deal',
  label: 'Threads fixture — no deal read',
  objects: { [QUIET]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});

/** The environment-membership store a hosted host judges against (cloud-provided; a fixture here). */
const ENV_MEMBER = 'sys_environment_member';
/** The environment the `[hosted]` environment host places every request in. */
const HOSTED_ENV = 'env_ctq_hosted';

/**
 * Registers `sys_environment_member` with the two columns the dispatcher's
 * membership judgment reads (`environment_id`, `user_id`). The object is
 * provided by the cloud runtime and absent from an open-source boot, where the
 * judgment does not apply at all; this fixture stands in for that store so the
 * dispatcher's own gate can be driven over the real stack.
 */
function environmentMembersPlugin(): Plugin {
  return {
    name: 'test.ctq.environment-members',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.ctq.environment-members',
        namespace: 'ctqh',
        version: '1.0.0',
        type: 'plugin',
        name: 'Environment membership store fixture',
        objects: [
          {
            name: ENV_MEMBER,
            label: 'Environment Member',
            fields: {
              environment_id: { type: 'text', label: 'Environment' },
              user_id: { type: 'text', label: 'User' },
            },
          },
        ],
      });
    },
  };
}

/**
 * A hosted host's kernel: it serves nothing itself, and its `kernel-resolver`
 * places every request in {@link HOSTED_ENV} on `tenant` — the shape a cloud
 * host hands the dispatcher, so its environment-membership gate applies.
 */
function environmentHostKernel(tenant: unknown): unknown {
  const resolver = {
    resolveKernel: async (context: { environmentId?: string }) => {
      context.environmentId = HOSTED_ENV;
      return tenant;
    },
  };
  return {
    getService(name: string) {
      if (name === 'kernel-resolver') return resolver;
      throw new Error(`the host kernel serves no '${name}'`);
    },
  };
}

describe('POST /comments/threads/query — at HTTP, as members with different row scope', () => {
  let stack: VerifyStack;
  let ql: any;
  const tok: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const deal: Record<string, string> = {};
  const t: Record<string, string> = {};

  const call = async (who: string, body: unknown, path = ROUTE): Promise<Answer> => {
    const res = await stack.apiAs(tok[who], 'POST', path, body);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const ok = async (who: string, body: unknown) => {
    const res = await call(who, body);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json.data as { threads: Array<Row>; nextCursor: string | null };
  };
  const ids = (data: { threads: Row[] }) => data.threads.map((x) => String(x.comment.id));
  const post = async (who: string, dealKey: string, extra: Row = {}): Promise<string> => {
    const res = await stack.apiAs(tok[who], 'POST', `/data/${COMMENT}`, { thread_id: `${DEAL}:${deal[dealKey]}`, body: `${who} on ${dealKey}`, ...extra });
    const json: any = await res.json().catch(() => ({}));
    expect(res.status, JSON.stringify(json)).toBeLessThan(300);
    return String(json.id ?? json.record?.id ?? json.data?.id);
  };
  const OPEN = { object: DEAL, filter: [['status', '=', 'open']] };

  /** Engine calls the read itself makes during `run`: planned reads, and reads of the object or of sys_comment. */
  const engineCallsDuring = async (run: () => Promise<unknown>) => {
    const calls: string[] = [];
    const saved = { planReadScope: ql.planReadScope, find: ql.find, getSchema: ql.getSchema };
    ql.planReadScope = (...a: any[]) => { calls.push(`planReadScope ${a[1]}`); return saved.planReadScope.apply(ql, a); };
    ql.find = (object: string, ...a: any[]) => { if (object === DEAL || object === COMMENT) calls.push(`find ${object}`); return saved.find.call(ql, object, ...a); };
    ql.getSchema = (object: string, ...a: any[]) => { if (object === DEAL) calls.push(`getSchema ${object}`); return saved.getSchema.call(ql, object, ...a); };
    try {
      await run();
    } finally {
      Object.assign(ql, saved);
    }
    return calls;
  };

  beforeAll(async () => {
    stack = await bootStack(threadsStack as never, {
      security: new SecurityPlugin({
        // No fallback set: a fallback is held by every member beside its own grants, and Carol must hold no
        // read on deals at all. Each member holds exactly the set granted below.
        defaultPermissionSets: [...securityDefaultPermissionSets, ctqMemberSet, ctqScopedSet, ctqNoDealSet],
      }),
      extraPlugins: [new AuditPlugin(), environmentMembersPlugin()],
      orgContext: true,
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    tok.admin = await stack.signIn();
    uid.admin = String((await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, context: SYS }))?.id);
    for (const who of ['bob', 'carol', 'dee', 'erin', 'fay']) {
      const email = `ctq-${who}@verify.test`;
      tok[who] = await stack.signUp(email, undefined, who[0].toUpperCase() + who.slice(1));
      uid[who] = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id);
    }
    for (const [who, set] of [
      ['bob', ctqScopedSet], ['carol', ctqNoDealSet], ['dee', ctqMemberSet], ['erin', ctqMemberSet], ['fay', ctqMemberSet],
    ] as const) {
      const served = await catalogPermissionSet(ql, set.name);
      expect(served, `${set.name} is served by the security catalog`).toBeTruthy();
      await ql.insert('sys_user_permission_set', { user_id: uid[who], permission_set: set.name }, { context: SYS });
    }

    // Five deals; `status = open` selects d1, d2, d3; d3 is in the region Bob cannot read.
    for (const [key, region, status] of [
      ['d1', 'NA', 'open'], ['d2', 'EU', 'open'], ['d3', 'HIDDEN', 'open'], ['d4', 'NA', 'closed'], ['d5', 'EU', 'closed'],
    ] as const) {
      deal[key] = String((await ql.insert(DEAL, { name: `Deal ${key}`, region, status, secret: `s-${key}` }, { context: SYS })).id);
    }

    // Threads, oldest first.
    t.d1 = await post('admin', 'd1');
    t.d4 = await post('admin', 'd4');
    t.d2resolved = await post('dee', 'd2');
    t.d3 = await post('admin', 'd3');
    t.d2 = await post('erin', 'd2', { mentions: JSON.stringify([uid.fay]) });
    // Replies on d1's thread: four distinct repliers, one nested under another reply.
    const r1 = await post('dee', 'd1', { parent_id: t.d1 });
    await post('erin', 'd1', { parent_id: r1 });
    await post('fay', 'd1', { parent_id: t.d1 });
    await post('bob', 'd1', { parent_id: t.d1 });
    const resolved = await stack.apiAs(tok.admin, 'PUT', `/comments/${t.d2resolved}/resolution`, { resolved: true });
    expect(resolved.status).toBe(200);

    // Controls: the row scope this file leans on, through the list read.
    const readable = async (who: string) => {
      const res = await stack.apiAs(tok[who], 'GET', `/data/${DEAL}?$top=50`);
      const json: any = await res.json().catch(() => ({}));
      return { status: res.status, ids: (json.records ?? []).map((r: Row) => String(r.id)).sort() };
    };
    expect((await readable('admin')).ids).toEqual(Object.values(deal).sort());
    expect((await readable('bob')).ids).toEqual([deal.d1, deal.d2, deal.d4, deal.d5].sort());
    expect((await readable('carol')).status).toBe(403);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('a filter selecting 3 of 5 records: only their open top-level threads, newest first, with record, reply count and latest repliers', async () => {
    const data = await ok('admin', OPEN);
    expect(ids(data)).toEqual([t.d2, t.d3, t.d1]);
    expect(data.nextCursor).toBeNull();
    const byId = new Map(data.threads.map((x) => [String(x.comment.id), x]));
    expect(byId.get(t.d1)).toMatchObject({ record: { id: deal.d1, name: 'Deal d1' }, replyCount: 4 });
    expect(byId.get(t.d1)!.repliers.map((r: Row) => r.id)).toEqual([uid.bob, uid.fay, uid.erin]);
    expect(byId.get(t.d1)!.repliers[0]).toEqual({ id: uid.bob, name: 'Bob', avatarUrl: null });
    expect(byId.get(t.d2)).toMatchObject({ record: { id: deal.d2, name: 'Deal d2' }, replyCount: 0, repliers: [] });
    expect(byId.get(t.d3)!.record).toEqual({ id: deal.d3, name: 'Deal d3' });
    for (const x of data.threads) {
      expect(x.comment.parent_id ?? null).toBeNull();
      expect(x.comment.object_name).toBe(DEAL);
    }
  });

  it('a member whose row scope hides one of the 3 is not answered its thread; a member with no read on the object gets that read\'s refusal', async () => {
    expect(ids(await ok('bob', OPEN))).toEqual([t.d2, t.d1]);
    const carol = await call('carol', OPEN);
    expect(carol.status).toBe(403);
    expect(carol.json?.error?.code).toBe('PERMISSION_DENIED');
  });

  it('showResolved absent: no resolved thread; true: it appears', async () => {
    expect(ids(await ok('admin', OPEN))).not.toContain(t.d2resolved);
    expect(ids(await ok('admin', { ...OPEN, showResolved: true }))).toEqual([t.d2, t.d3, t.d2resolved, t.d1]);
  });

  it('onlyMine: only the threads the caller started, replied in or is mentioned in', async () => {
    expect(ids(await ok('fay', { ...OPEN, onlyMine: true }))).toEqual([t.d2, t.d1]); // mentioned; replied
    expect(ids(await ok('erin', { ...OPEN, onlyMine: true }))).toEqual([t.d2, t.d1]); // started; replied under a reply
    expect(ids(await ok('dee', { ...OPEN, onlyMine: true }))).toEqual([t.d1]); // replied (her own thread is resolved)
    expect(ids(await ok('dee', { ...OPEN, onlyMine: true, showResolved: true }))).toEqual([t.d2resolved, t.d1]);
    expect(ids(await ok('admin', { object: DEAL, filter: [['status', '=', 'closed']], onlyMine: true }))).toEqual([t.d4]);
  });

  it('limit + cursor walk every thread once, with no repeat, while a new comment is posted between pages', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let posted = '';
    for (let page = 0; page < 10; page++) {
      const data = await ok('admin', { object: DEAL, showResolved: true, limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...ids(data));
      if (page === 0) posted = await post('dee', 'd5');
      if (!data.nextCursor) break;
      cursor = data.nextCursor;
    }
    expect(seen).toEqual([t.d2, t.d3, t.d2resolved, t.d4, t.d1]);
    expect(new Set(seen).size).toBe(seen.length);
    expect(ids(await ok('admin', { object: DEAL, limit: 1 }))).toEqual([posted]);
    await ql.delete(COMMENT, { where: { id: posted }, context: SYS });
  });

  it('an unknown body key, any query parameter, a limit out of range: 400 VALIDATION_ERROR, and the read never reached the engine', async () => {
    const cases: Array<[string, unknown, string]> = [
      ['unknown body key', { ...OPEN, search: 'acme' }, ROUTE],
      ['query parameter', OPEN, `${ROUTE}?limit=5`],
      ['limit 0', { ...OPEN, limit: 0 }, ROUTE],
      ['limit 51', { ...OPEN, limit: 51 }, ROUTE],
    ];
    for (const [label, body, path] of cases) {
      let res: Answer | undefined;
      const calls = await engineCallsDuring(async () => {
        res = await call('admin', body, path);
      });
      expect(res!.status, label).toBe(400);
      expect(res!.json?.error?.code, label).toBe('VALIDATION_ERROR');
      expect(calls, label).toEqual([]);
    }
    // CONTROL the same spy sees a served request reach the engine.
    const served = await engineCallsDuring(() => call('admin', OPEN));
    expect(served).toContain(`planReadScope ${DEAL}`);
    expect(served).toContain(`find ${COMMENT}`);
  });

  it('a filter on a field the caller cannot read: PERMISSION_DENIED, never an empty answer', async () => {
    const bob = await call('bob', { object: DEAL, filter: { secret: 's-d1' } });
    expect(bob.status).toBe(403);
    expect(bob.json?.error?.code).toBe('PERMISSION_DENIED');
    // CONTROL a caller who reads the field is served that record's thread.
    expect(ids(await ok('admin', { object: DEAL, filter: { secret: 's-d1' } }))).toEqual([t.d1]);
  });

  it('an object with comments off: 403 FEEDS_DISABLED; anonymous: 401 UNAUTHENTICATED', async () => {
    const quiet = await call('admin', { object: QUIET });
    expect(quiet.status).toBe(403);
    expect(quiet.json?.error?.code).toBe('FEEDS_DISABLED');
    const anonymous = await stack.api(ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(OPEN),
    });
    expect(anonymous.status).toBe(401);
    expect(((await anonymous.json()) as any)?.error?.code).toBe('UNAUTHENTICATED');
  });

  it('a view past the id cap (1,005 matching records) is answered in full, and the threads read is ONE driver statement carrying the planned read', async () => {
    const bulk = Array.from({ length: 1005 }, (_, i) => ({ name: `Bulk ${i}`, region: 'NA', status: 'bulk', secret: 'x' }));
    const inserted: Row[] = await ql.insert(DEAL, bulk, { context: SYS });
    const first = String(inserted[0].id);
    const last = String(inserted[inserted.length - 1].id);
    deal.bulkFirst = first;
    deal.bulkLast = last;
    const onFirst = await post('admin', 'bulkFirst');
    const onLast = await post('admin', 'bulkLast');

    const driver = ql.getDriverForObject(COMMENT);
    const { result, reads } = await driverReadsDuring(driver, () => call('bob', { object: DEAL, filter: [['status', '=', 'bulk']] }));
    expect(result.status, JSON.stringify(result.json)).toBe(200);
    expect(ids(result.json.data)).toEqual([onLast, onFirst]);
    expect(result.json.data.threads.map((x: Row) => x.record.name)).toEqual(['Bulk 1004', 'Bulk 0']);

    // The threads statement: ONE comment statement, carrying the planned deal read as a subquery and no id
    // list. (The comment read gate also probes, once per comment read, for rows its parent pair has not
    // reached — its own statement on every read of sys_comment, ANDed with this read's where.)
    const planned = plannedStatements(reads, DEAL);
    expect(planned.threads).toHaveLength(1);
    expect(planned.threads[0].query.limit).toBe(26);
    expect(inComparands(planned.threads[0].query.where, DEAL)).not.toContain('list');
    expect(planned.gateProbes.length).toBeLessThanOrEqual(1);
    // The deals were never read for their ids: the only deal read is the page's names, for the page's two ids.
    const dealReads = reads.filter((r) => r.object === DEAL);
    expect(dealReads).toHaveLength(1);
    expect(dealReads[0].query?.limit ?? 0).toBeLessThanOrEqual(2);
  }, 120_000);

  describe('[hosted] the same read on the dispatcher alone: a hosted tenant kernel with no http.server', () => {
    let hosted: HostedDoorCall;
    let environmentHost: HostedDoorCall;
    const hostedCall = async (door: HostedDoorCall, who: string | undefined, body: unknown): Promise<Answer> => {
      const res = await door(who ? tok[who] : undefined, 'POST', ROUTE, body);
      return { status: res.status, json: await res.json().catch(() => ({})) };
    };

    beforeAll(async () => {
      hosted = hostedDispatcherDoor(stack);
      environmentHost = hostedDispatcherDoor({ kernel: environmentHostKernel(stack.kernel) } as VerifyStack);
      // Dee is a member of the environment; Erin, who reads every deal, is not.
      await ql.insert(ENV_MEMBER, { environment_id: HOSTED_ENV, user_id: uid.dee }, { context: SYS });
    });

    it('[hosted] a full reader and a row-scoped member: each answered exactly the threads on the records they read — not a route miss', async () => {
      const admin = await hostedCall(hosted, 'admin', OPEN);
      expect(admin.status, JSON.stringify(admin.json)).toBe(200);
      expect(ids(admin.json.data)).toEqual([t.d2, t.d3, t.d1]);
      const bob = await hostedCall(hosted, 'bob', OPEN);
      expect(bob.status, JSON.stringify(bob.json)).toBe(200);
      expect(ids(bob.json.data)).toEqual([t.d2, t.d1]);
      expect(bob.json.data.threads.map((x: Row) => x.record.id)).toEqual([deal.d2, deal.d1]);
    });

    it('[hosted] a member with no read on the object: that read\'s 403 PERMISSION_DENIED; anonymous: 401 UNAUTHENTICATED', async () => {
      const carol = await hostedCall(hosted, 'carol', OPEN);
      expect(carol.status, JSON.stringify(carol.json)).toBe(403);
      expect(carol.json?.error?.code).toBe('PERMISSION_DENIED');
      const anonymous = await hostedCall(hosted, undefined, OPEN);
      expect(anonymous.status, JSON.stringify(anonymous.json)).toBe(401);
      expect(anonymous.json?.error?.code).toBe('UNAUTHENTICATED');
    });

    it('[hosted] behind a host that places the request in an environment: a signed-in non-member is refused 403 PROJECT_MEMBERSHIP_REQUIRED before the read is planned; a member is answered', async () => {
      let refused: Answer | undefined;
      const calls = await engineCallsDuring(async () => {
        refused = await hostedCall(environmentHost, 'erin', OPEN);
      });
      expect(refused!.status, JSON.stringify(refused!.json)).toBe(403);
      expect(refused!.json?.error?.code).toBe('PROJECT_MEMBERSHIP_REQUIRED');
      expect(calls).toEqual([]);
      // CONTROL a member of the environment is answered the read, through the same host.
      const member = await hostedCall(environmentHost, 'dee', OPEN);
      expect(member.status, JSON.stringify(member.json)).toBe(200);
      expect(ids(member.json.data)).toEqual([t.d2, t.d3, t.d1]);
    });
  });
});

// ─────────────────── the engine cells: SQLite and PostgreSQL ───────────────────

const ACCOUNT = 'ctqe_account';
const ORG = 'org_ctqe';
const ALICE = 'usr_ctqe_alice';
const BOB = 'usr_ctqe_bob';
const CAROL = 'usr_ctqe_carol';
const SYS_ORG = { isSystem: true, tenantId: ORG } as const;

const FULL_SET = PermissionSetSchema.parse({
  name: 'ctqe_account_full',
  label: 'Accounts — full read',
  objects: { [ACCOUNT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});
const SCOPED_SET = PermissionSetSchema.parse({
  name: 'ctqe_account_scoped',
  label: 'Accounts — row-scoped read',
  objects: { [ACCOUNT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
  fields: { [`${ACCOUNT}.secret`]: { readable: false, editable: false } },
  rowLevelSecurity: [{ name: 'ctqe_account_region', object: ACCOUNT, operation: 'all', using: "record.region != 'HIDDEN'" }],
});
const NONE_SET = PermissionSetSchema.parse({
  name: 'ctqe_none',
  label: 'No account read',
  objects: { sys_comment: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});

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
        id: 'test.comment-threads-query',
        namespace: 'ctqe',
        version: '1.0.0',
        type: 'plugin',
        name: 'Comment threads read fixture',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          {
            name: ACCOUNT,
            label: 'Account',
            // Org-wide readable: this cell's subject is the permission-set grants
            // (full vs row-scoped), not row sharing.
            sharingModel: 'public_read',
            fields: {
              name: { type: 'text', label: 'Name' },
              region: { type: 'text', label: 'Region' },
              status: { type: 'text', label: 'Status' },
              secret: { type: 'text', label: 'Secret' },
            },
          },
        ],
      });
    },
  };
}

/** A fresh database on the live server for the PostgreSQL cell, and its drop. */
async function provisionPgDatabase(adminUrl: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `os_ctqe_${process.pid}_${Date.now().toString(36)}`;
  const admin = new SqlDriver({ client: 'pg', connection: adminUrl } as never);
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

const ACCOUNTS = [
  { id: 'acc_na_open', name: 'NA open', region: 'NA', status: 'open', secret: 's1' },
  { id: 'acc_eu_open', name: 'EU open', region: 'EU', status: 'open', secret: 's2' },
  { id: 'acc_hidden_open', name: 'Hidden open', region: 'HIDDEN', status: 'open', secret: 's3' },
  { id: 'acc_na_closed', name: 'NA closed', region: 'NA', status: 'closed', secret: 's4' },
];

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(
    `queryCommentThreads on the real engine, SecurityPlugin and SQL driver — ${cell.label}${cell.url ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let kernel: ObjectKernel;
      let ql: ObjectQL;
      let driver: SqlDriver;
      let dropDatabase: (() => Promise<void>) | undefined;
      const as: Record<string, any> = {};
      /** account id → its one top-level thread. */
      const threadOn = new Map<string, string>();

      const contextOf = async (userId: string): Promise<any> => {
        const authz = await resolveAuthzContext({
          ql,
          headers: {},
          getSession: async () => ({
            user: { id: userId },
            session: { id: `ses_${userId}`, userId, activeOrganizationId: ORG },
          }),
        } as never);
        return assembleExecutionContext({ authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined } as never);
      };
      const read = (userId: string, request: Row) => queryCommentThreads(ql as any, { object: ACCOUNT, ...request } as any, as[userId]);
      const threadIds = (answer: { threads: Row[] }) => answer.threads.map((x) => String(x.comment.id));
      const expectedOn = (accounts: string[]) => accounts.map((a) => threadOn.get(a)!);

      beforeAll(async () => {
        let config: Record<string, unknown>;
        if (cell.id === 'pg') {
          const db = await provisionPgDatabase(cell.url!);
          dropDatabase = db.drop;
          config = { client: 'pg', connection: db.url };
        } else {
          config = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
        }
        driver = new SqlDriver(config as never);
        kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
        await kernel.use(driverPlugin(driver));
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(objectsPlugin());
        await kernel.use(new AuditPlugin());
        await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, FULL_SET, SCOPED_SET, NONE_SET] }));
        await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
        await kernel.bootstrap();
        ql = kernel.getService<ObjectQL>('objectql');

        await ql.insert('sys_organization', { id: ORG, name: 'CTQE', slug: 'ctqe' }, { context: SYS_ORG } as never);
        const grants: Record<string, string> = { [ALICE]: FULL_SET.name, [BOB]: SCOPED_SET.name, [CAROL]: NONE_SET.name };
        for (const [userId, set] of Object.entries(grants)) {
          await ql.insert('sys_user', { id: userId, name: userId, email: `${userId}@ctqe.test`, email_verified: true }, { context: SYS_ORG } as never);
          await ql.insert('sys_member', { user_id: userId, organization_id: ORG, role: 'member' }, { context: SYS_ORG } as never);
          await ql.insert('sys_user_permission_set', { user_id: userId, permission_set: set, organization_id: ORG }, { context: SYS_ORG } as never);
        }
        for (const userId of Object.keys(grants)) as[userId] = await contextOf(userId);

        for (const account of ACCOUNTS) await ql.insert(ACCOUNT, { ...account }, { context: SYS_ORG } as never);
        for (const account of ACCOUNTS) {
          const row = await ql.insert(COMMENT, { thread_id: `${ACCOUNT}:${account.id}`, author_id: ALICE, body: account.id }, { context: { ...SYS_ORG, userId: ALICE } } as never);
          threadOn.set(account.id, String(row.id));
          await ql.insert(COMMENT, { thread_id: `${ACCOUNT}:${account.id}`, author_id: BOB, body: 'reply', parent_id: row.id }, { context: { ...SYS_ORG, userId: BOB } } as never);
        }
      }, 180_000);

      afterAll(async () => {
        if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
        if (dropDatabase) await dropDatabase();
      }, 60_000);

      it('a full reader and a row-scoped reader: the open threads on the accounts each reads, newest first', async () => {
        const open = { filter: { status: 'open' } };
        expect(threadIds(await read(ALICE, open))).toEqual(expectedOn(['acc_hidden_open', 'acc_eu_open', 'acc_na_open']));
        const bob = await read(BOB, open);
        expect(threadIds(bob)).toEqual(expectedOn(['acc_eu_open', 'acc_na_open']));
        expect(bob.threads.map((x) => [x.record, x.replyCount, x.repliers.map((r: Row) => r.id)])).toEqual([
          [{ id: 'acc_eu_open', name: 'EU open' }, 1, [BOB]],
          [{ id: 'acc_na_open', name: 'NA open' }, 1, [BOB]],
        ]);
      });

      it('a member with no read on the object: that read\'s PERMISSION_DENIED; a filter on a field the caller cannot read: PERMISSION_DENIED', async () => {
        const carol = await read(CAROL, { filter: { status: 'open' } }).then(() => null, (e: any) => e);
        expect(carol?.code).toBe('PERMISSION_DENIED');
        const secret = await read(BOB, { filter: { secret: 's1' } }).then(() => null, (e: any) => e);
        expect(secret?.code).toBe('PERMISSION_DENIED');
        // CONTROL a reader of the field is served the one account's thread.
        expect(threadIds(await read(ALICE, { filter: { secret: 's1' } }))).toEqual(expectedOn(['acc_na_open']));
      });

      it('two users through one engine: each request plans its own scope under its own context, never one kept from another request', async () => {
        const plans: string[] = [];
        const saved = ql.planReadScope;
        (ql as any).planReadScope = (...a: any[]) => {
          plans.push(String(a[2]?.context?.userId));
          return saved.apply(ql, a as never);
        };
        try {
          const open = { filter: { status: 'open' } };
          const answers = [];
          for (const userId of [BOB, ALICE, BOB, ALICE]) answers.push(threadIds(await read(userId, open)));
          expect(plans).toEqual([BOB, ALICE, BOB, ALICE]);
          const bobs = expectedOn(['acc_eu_open', 'acc_na_open']);
          const alices = expectedOn(['acc_hidden_open', 'acc_eu_open', 'acc_na_open']);
          expect(answers).toEqual([bobs, alices, bobs, alices]);
        } finally {
          (ql as any).planReadScope = saved;
        }
      });

      it('more than 1,000 matching records: answered in full, the threads read ONE statement carrying the planned read, the accounts never read for ids', async () => {
        const bulk = Array.from({ length: 1005 }, (_, i) => ({ id: `acc_bulk_${String(i).padStart(4, '0')}`, name: `bulk ${i}`, region: 'NA', status: 'bulk', secret: 'x' }));
        await ql.insert(ACCOUNT, bulk, { context: SYS_ORG } as never);
        for (const a of [bulk[0], bulk[bulk.length - 1]]) {
          const row = await ql.insert(COMMENT, { thread_id: `${ACCOUNT}:${a.id}`, author_id: ALICE, body: a.id }, { context: { ...SYS_ORG, userId: ALICE } } as never);
          threadOn.set(a.id, String(row.id));
        }
        const { result, reads } = await driverReadsDuring(driver, () => read(BOB, { filter: { status: 'bulk' } }));
        expect(threadIds(result)).toEqual(expectedOn([bulk[bulk.length - 1].id, bulk[0].id]));
        expect(result.threads.map((x) => x.record.name)).toEqual(['bulk 1004', 'bulk 0']);
        const planned = plannedStatements(reads, ACCOUNT);
        expect(planned.threads).toHaveLength(1);
        expect(planned.threads[0].query.limit).toBe(26);
        expect(inComparands(planned.threads[0].query.where, ACCOUNT)).not.toContain('list');
        expect(planned.gateProbes.length).toBeLessThanOrEqual(1);
        const accountReads = reads.filter((r) => r.object === ACCOUNT);
        expect(accountReads).toHaveLength(1);
        expect(accountReads[0].query?.limit ?? 0).toBeLessThanOrEqual(2);
      }, 120_000);

      /** A stored creation time, written past the engine: microseconds on PostgreSQL, the millisecond on SQLite. */
      const stampCreatedAt = async (id: string, pgText: string, sqliteText: string) => {
        if (cell.id === 'pg') await driver.execute(`update ${COMMENT} set created_at = '${pgText}' where id = '${id}'`);
        else await driver.execute(`update ${COMMENT} set created_at = '${sqliteText}' where id = '${id}'`);
      };

      it('two threads stored one microsecond apart, across a page edge: both answered, once each', async () => {
        await ql.insert(ACCOUNT, { id: 'acc_micro', name: 'micro', region: 'NA', status: 'micro', secret: 'x' }, { context: SYS_ORG } as never);
        const ids: string[] = [];
        for (const body of ['x', 'y']) {
          const row = await ql.insert(COMMENT, { thread_id: `${ACCOUNT}:acc_micro`, author_id: ALICE, body }, { context: { ...SYS_ORG, userId: ALICE } } as never);
          ids.push(String(row.id));
        }
        // One microsecond apart inside one millisecond, as a database default stamps them.
        await stampCreatedAt(ids[0], '2022-01-01 00:00:00.000500+00', '2022-01-01T00:00:00.000Z');
        await stampCreatedAt(ids[1], '2022-01-01 00:00:00.000501+00', '2022-01-01T00:00:00.000Z');
        const walked: string[] = [];
        let cursor: string | undefined;
        for (let i = 0; i < 5; i++) {
          const answer = await read(ALICE, { filter: { status: 'micro' }, limit: 1, ...(cursor ? { cursor } : {}) });
          walked.push(...threadIds(answer));
          if (!answer.nextCursor) break;
          cursor = answer.nextCursor;
        }
        expect([...walked].sort()).toEqual([...ids].sort());
        expect(new Set(walked).size).toBe(walked.length);
      });

      it('reply count and latest repliers from the stored thread root, three deep and microseconds past the millisecond: the same before and after the backfill', async () => {
        await ql.insert(ACCOUNT, { id: 'acc_counted', name: 'counted', region: 'NA', status: 'counted', secret: 'x' }, { context: SYS_ORG } as never);
        const post = async (by: string, parent?: string) =>
          String(
            (
              await ql.insert(
                COMMENT,
                { thread_id: `${ACCOUNT}:acc_counted`, author_id: by, body: 'text', ...(parent ? { parent_id: parent } : {}) },
                { context: { ...SYS_ORG, userId: by } } as never,
              )
            ).id,
          );
        const top = await post(ALICE);
        const r1 = await post(BOB, top);
        const r2 = await post(CAROL, r1);
        const r3 = await post(ALICE, r2);
        await stampCreatedAt(r1, '2022-02-01 00:00:01.000100+00', '2022-02-01T00:00:01.000Z');
        await stampCreatedAt(r2, '2022-02-01 00:00:02.000200+00', '2022-02-01T00:00:02.000Z');
        await stampCreatedAt(r3, '2022-02-01 00:00:03.000300+00', '2022-02-01T00:00:03.000Z');
        const answer = async (userId: string) =>
          (await read(userId, { filter: { status: 'counted' } })).threads.map((x) => [String(x.comment.id), x.replyCount, x.repliers.map((r: Row) => r.id)]);
        const expected = [[top, 3, [ALICE, CAROL, BOB]]];
        expect(await answer(ALICE)).toEqual(expected);
        expect(await answer(BOB)).toEqual(expected);

        // A database written before the column: no reply stamped. The count holds.
        await driver.execute(`update ${COMMENT} set thread_root_id = null where record_id = 'acc_counted'`);
        expect(await answer(ALICE)).toEqual(expected);
        expect(await answer(BOB)).toEqual(expected);

        const report = await backfillCommentParticipants(ql as any, { info() {}, warn() {} }, { apply: true });
        expect(report.failures).toBe(0);
        expect(report.roots).toBeGreaterThanOrEqual(3);
        const stored = (await ql.find(COMMENT, { where: { id: { $in: [r1, r2, r3] } }, fields: ['id', 'thread_root_id'], context: SYS_ORG } as never)) as Row[];
        expect(stored.map((r) => r.thread_root_id)).toEqual([top, top, top]);
        expect(await answer(ALICE)).toEqual(expected);
      });
    },
  );
}
