// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach } from 'vitest';
import { bindSecurityCatalogReader } from '@objectstack/core';
import {
  reconcileOrgAdminGrant,
  backfillOrgAdminGrants,
  AUTO_ORG_ADMIN_GRANT_REASON_PREFIX,
  autoOrgAdminGrantReason,
} from './auto-org-admin-grant.js';

// ---------------------------------------------------------------------------
// [#4640] The double speaks the ENGINE's signatures — or it proves nothing.
//
// The previous stub implemented `delete(object, id)`, a signature ObjectQL has
// never had. The module called `ql.delete(object, id, ctx)`; the stub happily
// deleted the row, every revoke test in this file went green, and in production
// the id landed in the option-bag slot where `rejectUnknownEngineOptions` reads its
// character indices as unknown keys and throws — straight into a swallowing
// `catch`. So for this module's entire life NOTHING was ever revoked: demoted
// admins kept `organization_admin`, hence tenant admin.
//
// A double looser than the real thing is not a weaker test — it is a test of a
// different program. This one therefore mirrors the engine's entry-point
// contract (`packages/objectql/src/engine.ts`) on both axes that matter:
//
//   1. ARITY AND ARGUMENT ROLES, which is where this bug lived:
//        find(object, query: EngineQueryOptions, options?: EngineReadOptions)
//        insert(object, data, options?)          ← context in the 3rd arg
//        delete(object, options?)                ← context in the 2nd arg
//   2. `rejectUnknownEngineOptions`'s rule that an option key the engine does
//      not execute is an ERROR — never something to quietly ignore. A
//      positional argument in the bag slot fails this the same way it fails in
//      the engine, so the same drift is loud here next time.
// ---------------------------------------------------------------------------

/** Mirrors `ENGINE_FIND_OPTION_KEYS` in `packages/objectql/src/engine.ts`. */
const FIND_QUERY_KEYS = new Set([
  'context', 'where', 'fields', 'orderBy', 'limit', 'offset', 'search', 'searchFields', 'expand',
]);
/** Mirrors `ENGINE_DELETE_OPTION_KEYS` — note `where`, and note NO id argument. */
const DELETE_OPTION_KEYS = new Set(['context', 'where', 'multi']);
/** The trailing read/write options bag (`EngineReadOptions` and friends). */
const TRAILING_OPTION_KEYS = new Set(['context']);

/**
 * The engine's own unknown-key rule, applied to a double.
 *
 * Rejecting a non-object bag is the half that catches a positional argument:
 * `Object.entries('ups_1')` yields `'0'/'1'/'2'…`, which is exactly how the
 * real engine reports a mis-shaped call — the message just reads better here.
 */
function assertOptionBag(
  operation: string,
  object: string,
  bag: unknown,
  legal: ReadonlySet<string>,
): void {
  if (bag === undefined || bag === null) return;
  if (typeof bag !== 'object' || Array.isArray(bag)) {
    throw new Error(
      `${operation}('${object}') takes an OPTION BAG in this position, got ${typeof bag} ` +
        `(${String(bag)}). The engine names rows by \`where\`, never positionally — ` +
        `e.g. delete(object, { where: { id }, context }).`,
    );
  }
  const unknown = Object.entries(bag as Record<string, unknown>)
    .filter(([k, v]) => v != null && !legal.has(k))
    .map(([k]) => k);
  if (unknown.length > 0) {
    throw new Error(
      `${operation}('${object}') does not recognise option${unknown.length > 1 ? 's' : ''} ` +
        `${unknown.map((k) => `'${k}'`).join(', ')}. The engine executes none of them, so the ` +
        `call would succeed with the option silently ignored (#4371). ` +
        `Legal keys for ${operation}: ${[...legal].sort().join(', ')}.`,
    );
  }
}

/**
 * This module's writes must run as the system (better-auth's identity tables
 * refuse user-context writes — ADR-0092 D2). Dropping the context was the
 * *other* casualty of the three-arg delete, so the double checks for it too.
 */
function assertSystemContext(operation: string, object: string, context: any): void {
  if (!context || context.isSystem !== true) {
    throw new Error(
      `${operation}('${object}') reached the datastore without a system context ` +
        `(got ${JSON.stringify(context) ?? 'undefined'}). The reconciler's own writes are ` +
        `system writes; a dropped context is how a call shape silently loses its privileges.`,
    );
  }
}

/**
 * [#11670] `SqlDriver.applyTenantScope`, as much of it as this module can
 * observe.
 *
 * A scoped read returns the caller's rows AND organization-less ones — that
 * compatibility arm is exactly why "the first row wins" stopped being right for
 * a catalog read, so a double without it would answer the scoped question the
 * unscoped way and prove nothing about the repair. It also makes `limit` mean
 * what it means in production: a scoped page holds this organization's rows
 * plus the platform bucket, not every tenant's copy.
 *
 * Absent `tenantId` is the unscoped system read (`SYSTEM_CTX`), which sees
 * everything — the question every other read in this module asks.
 */
function tenantVisible(row: any, context: any): boolean {
  const tenantId = context?.tenantId;
  if (typeof tenantId !== 'string' || tenantId === '') return true;
  const owner = row?.organization_id ?? null;
  return owner === tenantId || owner === null;
}

/**
 * Tiny in-memory ObjectQL double: just enough surface for the reconciler
 * (find / insert / delete), with the engine's call shapes ENFORCED.
 */
function makeStub(
  seed: {
    sys_permission_set?: any[];
    sys_member?: any[];
    sys_user_permission_set?: any[];
  } = {},
  /**
   * How the double's datastore compares two values for `$gt` and `orderBy`.
   * Default: JavaScript's `<` (a binary / C collation). A linguistic
   * collation (Postgres `en_US.utf8`, MySQL `utf8mb4_0900_ai_ci`) orders
   * mixed-case ids differently, and the keyset walk must not care which.
   */
  compare: (a: any, b: any) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0),
) {
  const tables: Record<string, any[]> = {
    sys_permission_set: seed.sys_permission_set ?? [],
    sys_member: seed.sys_member ?? [],
    sys_user_permission_set: seed.sys_user_permission_set ?? [],
  };
  /** Every delete the module issued, as the engine received it. */
  const deleteCalls: Array<{ object: string; options: any }> = [];
  /**
   * [#11670] Every read the module issued, as the engine received it — the
   * `single`-posture invariance pin measures this multiset, and a query is the
   * only place a leak of the walled scoping into `single` could show up.
   */
  const findCalls: Array<{ object: string; where: any; limit: any; context: any }> = [];

  const matches = (row: any, where: any): boolean => {
    for (const [k, v] of Object.entries(where ?? {})) {
      // `$and` — the shared keyset walk ANDs its seek onto a filtered page's `where`.
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((part) => matches(row, part))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      // `$in` — the ADR-0105 D4 backfill sweeps BOTH org-admin variants in one read.
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
        if (!(v as any).$in.includes(row[k])) return false;
        continue;
      }
      // `$gt` — the backfill's keyset pages (`id > last`).
      if (v && typeof v === 'object' && '$gt' in (v as any)) {
        if (!(compare(row[k], (v as any).$gt) > 0)) return false;
        continue;
      }
      if (row[k] !== v) return false;
    }
    return true;
  };

  return {
    tables,
    deleteCalls,
    findCalls,
    // find(object, query, options) — `where`/`limit` in the query, execution
    // context in either bag (`options.context` wins, as in the engine).
    async find(object: string, query?: any, options?: any) {
      assertOptionBag('find', object, query, FIND_QUERY_KEYS);
      assertOptionBag('find', object, options, TRAILING_OPTION_KEYS);
      const context = options?.context ?? query?.context;
      assertSystemContext('find', object, context);
      findCalls.push({ object, where: query?.where, limit: query?.limit, context });
      const rows = (tables[object] ?? [])
        .filter((r) => tenantVisible(r, context))
        .filter((r) => matches(r, query?.where));
      // `orderBy` — honoured, so a keyset walk over the double pages the way
      // it pages over the engine. Without one, insertion order (unordered).
      for (const sort of [...(query?.orderBy ?? [])].reverse()) {
        const dir = sort.order === 'desc' ? -1 : 1;
        rows.sort((a, b) => dir * compare(a[sort.field], b[sort.field]));
      }
      return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
    },
    // insert(object, data, options) — context in the TRAILING bag.
    async insert(object: string, data: any, options?: any) {
      assertOptionBag('insert', object, options, TRAILING_OPTION_KEYS);
      assertSystemContext('insert', object, options?.context);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error(`insert('${object}') takes a record object as its second argument.`);
      }
      const id = data.id ?? `${object}_${tables[object].length + 1}`;
      const row = { ...data, id };
      tables[object] = [...(tables[object] ?? []), row];
      return row;
    },
    // delete(object, options) — TWO arguments. The row is named by
    // `where.id`; there is no positional id and no third argument.
    async delete(object: string, options?: any) {
      assertOptionBag('delete', object, options, DELETE_OPTION_KEYS);
      assertSystemContext('delete', object, options?.context);
      deleteCalls.push({ object, options });
      const where = options?.where;
      const id = where && typeof where === 'object' ? (where as any).id : undefined;
      const scalarId = typeof id === 'string' || typeof id === 'number' ? id : undefined;
      if (scalarId === undefined && options?.multi !== true) {
        // The engine's own refusal — an unscoped delete never runs by accident.
        throw new Error('Delete requires an ID or options.multi=true');
      }
      const before = tables[object] ?? [];
      tables[object] =
        scalarId !== undefined
          ? before.filter((r) => r.id !== scalarId)
          : before.filter((r) => !matches(r, where));
      return before.length - tables[object].length;
    },
  };
}

// ---------------------------------------------------------------------------
// [#11670] What `sys_permission_set` actually holds for these two names.
//
// It is not one row each, and the fixtures used to say it was — which is why
// every walled case in this file described a deployment shape that stopped
// existing at #10103. Post-#10103 the catalog is materialized PER ORGANIZATION
// and the name is unique per organization (ADR-0120 D3), so one name carries:
//
//   - the ORGANIZATION-LESS platform-bucket row, minted by
//     `bootstrapPlatformAdmin` on every boot and ruled to stay (2026-08-20).
//     On a fresh walled rig it is written 1.3 s BEFORE the first
//     `sys_organization` exists (#11532), so it is also the OLDEST row bearing
//     the name — the one a name-only `limit: 1` read has every reason to
//     return;
//   - one row per organization, created by the per-organization catalog
//     seeding on organization creation and on every boot sweep.
//
// The `single` carve-out keeps the bucket rows FIRST, because `single` reads
// unscoped with `limit: 1` and the first row is the row — that ordering is part
// of what the invariance pin measures.
// ---------------------------------------------------------------------------
const ORG_ADMIN_SET = { id: 'ps_org_admin', name: 'organization_admin' };
// [ADR-0105 D4] The wall-less variant a `single`-posture deployment grants instead.
const ORG_ADMIN_NO_BYPASS_SET = { id: 'ps_org_admin_nb', name: 'organization_admin_no_bypass' };
/** The organization-less platform bucket — both names, no `organization_id`. */
const PLATFORM_BUCKET = [ORG_ADMIN_SET, ORG_ADMIN_NO_BYPASS_SET];
/** One organization's own catalog copies of both names. */
const ownSets = (org: string) => [
  { id: `ps_org_admin_${org}`, name: 'organization_admin', organization_id: org },
  { id: `ps_org_admin_nb_${org}`, name: 'organization_admin_no_bypass', organization_id: org },
];
/** The bucket plus each named organization's own copies, bucket first. */
const catalogFor = (...orgs: string[]) => [...PLATFORM_BUCKET, ...orgs.flatMap(ownSets)];

// Every pre-ADR-0105 case in this file exercised the WALLED behavior (the only
// behavior that existed), so they pin `isolated` explicitly. The wall-less
// posture — which grants the de-VAMA'd variant — gets its own describe below.
const WALLED = { posture: 'isolated' } as const;

describe('reconcileOrgAdminGrant', () => {
  let stub: ReturnType<typeof makeStub>;

  beforeEach(() => {
    stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [],
      sys_user_permission_set: [],
    });
  });

  it('grants when membership role is "owner"', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('granted');
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    const row = stub.tables.sys_user_permission_set[0];
    expect(row.organization_id).toBe('o1');
    // [ADR-0131 D4] The grant names its set; no id is written (D10).
    expect(row.permission_set).toBe('organization_admin');
    expect(row.permission_set_id).toBeUndefined();
  });

  it('grants when membership role is "admin"', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'admin' }];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('granted');
  });

  it('handles comma-separated roles like "owner,admin"', async () => {
    stub.tables.sys_member = [
      { id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner,admin' },
    ];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('granted');
  });

  it('does NOT grant when role is just "member"', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'member' }];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('noop');
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
  });

  it('revokes the scoped grant on demotion (admin → member)', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'member' }];
    stub.tables.sys_user_permission_set = [
      {
        id: 'ups1',
        user_id: 'u1',
        organization_id: 'o1',
        permission_set: 'organization_admin',
      },
    ];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('revoked');
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
  });

  it('revokes when membership is gone entirely', async () => {
    stub.tables.sys_user_permission_set = [
      {
        id: 'ups1',
        user_id: 'u1',
        organization_id: 'o1',
        permission_set: 'organization_admin',
      },
    ];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('revoked');
  });

  it('is idempotent — re-running keeps exactly one grant row', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }];
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('noop');
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
  });

  it('only grants org-scoped (organization_id is set, not null)', async () => {
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }];
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    const grant = stub.tables.sys_user_permission_set[0];
    expect(grant.organization_id).toBe('o1');
    expect(grant.organization_id).not.toBeNull();
  });

  it('[ADR-0131 D4] grants with ZERO sys_permission_set rows — no row is needed to name the set', async () => {
    stub.tables.sys_permission_set = [];
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('granted');
    expect(stub.tables.sys_user_permission_set).toEqual([
      expect.objectContaining({ user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' }),
    ]);
  });

  it('skips cleanly when the bound security catalog does not hold the set', async () => {
    bindSecurityCatalogReader(stub, { resolve: async () => undefined, list: async () => [] });
    stub.tables.sys_member = [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res).toEqual({ action: 'skipped', reason: 'permission_set_missing' });
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
  });
});

describe('backfillOrgAdminGrants', () => {
  it('grants for every owner/admin membership and revokes orphans', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1', 'o2'),
      sys_member: [
        { id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' },
        { id: 'm2', user_id: 'u2', organization_id: 'o1', role: 'admin' },
        { id: 'm3', user_id: 'u3', organization_id: 'o1', role: 'member' },
      ],
      sys_user_permission_set: [
        // Orphan grant — no matching membership in o2. [#11670] It points at
        // O2'S OWN copy, which is what a post-repair grant looks like; the
        // sweep's set ids are resolved installation-wide precisely so a grant
        // written for another organization stays reachable.
        {
          id: 'ups_orphan',
          user_id: 'u4',
          organization_id: 'o2',
          permission_set: 'organization_admin',
        },
      ],
    });

    const summary = await backfillOrgAdminGrants(stub, WALLED);
    expect(summary.scanned).toBe(3);
    expect(summary.granted).toBe(2);
    expect(summary.revoked).toBe(1);

    const grants = stub.tables.sys_user_permission_set;
    expect(grants).toHaveLength(2);
    const grantedUsers = grants.map((g) => g.user_id).sort();
    expect(grantedUsers).toEqual(['u1', 'u2']);
  });
});

// ---------------------------------------------------------------------------
// The boot backfill reads EVERY row, in keyset pages.
//
// It used to read one unordered window of `sys_member` (and of each grant
// variant) and reconcile only what landed in it: on a deployment past the
// window, owners and admins outside it got no grant at boot, orphan grants
// outside it were never revoked, and the closing log line still read
// "complete". These cases drive the walk past the old window and past a page
// boundary, and pin that only the pairs whose grant can change are asked.
// ---------------------------------------------------------------------------
describe('backfillOrgAdminGrants walks every row in keyset pages', () => {
  const member = (n: number, role = 'member') => ({
    id: `m${String(n).padStart(5, '0')}`,
    user_id: `u${n}`,
    organization_id: 'o1',
    role,
  });

  it('an owner past the first 5,000 membership rows gets the grant, with the default options', async () => {
    const rows = Array.from({ length: 6000 }, (_, i) => member(i));
    rows[5999] = member(5999, 'owner');
    // The owner's row is the newest by insertion AND the last by id: no
    // window and no page boundary hands it in by accident.
    const stub = makeStub({ sys_permission_set: catalogFor('o1'), sys_member: rows });

    const summary = await backfillOrgAdminGrants(stub, WALLED);

    expect(summary).toEqual({ scanned: 6000, granted: 1, revoked: 0, skipped: 0 });
    expect(stub.tables.sys_user_permission_set.map((g) => [g.user_id, g.permission_set])).toEqual([
      ['u5999', 'organization_admin'],
    ]);
  });

  it('grants and revokes across page boundaries, and every page read is keyed and ordered by id', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [
        member(1), member(2), member(3), member(4),
        member(5, 'admin'),
        // A legacy duplicate of pair u6|o1: the pair qualifies through either row.
        member(6), { ...member(6, 'owner'), id: 'm00007' },
      ],
      sys_user_permission_set: [
        { id: 'g1', user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' }, // demoted
        { id: 'g2', user_id: 'u2', organization_id: 'o1', permission_set: 'organization_admin' }, // demoted
        { id: 'g3', user_id: 'u90', organization_id: 'o1', permission_set: 'organization_admin' }, // orphan
        { id: 'g4', user_id: 'u91', organization_id: 'o1', permission_set: 'organization_admin' }, // orphan
        { id: 'g5', user_id: 'u92', organization_id: 'o1', permission_set: 'organization_admin' }, // orphan, page 3
      ],
    });

    const summary = await backfillOrgAdminGrants(stub, { ...WALLED, limit: 2 });

    expect(summary).toEqual({ scanned: 6, granted: 2, revoked: 5, skipped: 0 });
    expect(stub.tables.sys_user_permission_set.map((g) => g.user_id).sort()).toEqual(['u5', 'u6']);

    const pageReads = stub.findCalls.filter((c) => c.limit === 2);
    const memberPages = pageReads.filter((c) => c.object === 'sys_member');
    expect(memberPages.map((c) => c.where?.id?.$gt ?? null)).toEqual([null, 'm00002', 'm00004', 'm00006']);
    const grantPages = pageReads.filter((c) => c.object === 'sys_user_permission_set');
    // A filtered walk's later pages AND the seek onto the filter: `{ $and: [filter, { id: { $gt } }] }`.
    const flat = (where: any) => Object.assign({}, ...(where?.$and ?? [where]));
    // The two sets are walked side by side, each in its own id order.
    const pagesOf = (set: string) => grantPages
      .filter((c) => flat(c.where).permission_set === set)
      .map((c) => [set, flat(c.where).id?.$gt ?? null]);
    expect(grantPages).toHaveLength(4);
    expect([...pagesOf('organization_admin'), ...pagesOf('organization_admin_no_bypass')]).toEqual([
      ['organization_admin', null],
      ['organization_admin', 'g2'],
      ['organization_admin', 'g4'],
      ['organization_admin_no_bypass', null],
    ]);
  });

  it('asks the reconcile only about pairs whose grant can change', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [member(1), member(2, 'owner')],
      // u2 already holds the posture's grant; u1 holds nothing and qualifies for nothing.
      sys_user_permission_set: [
        { id: 'g2', user_id: 'u2', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });

    const summary = await backfillOrgAdminGrants(stub, WALLED);

    expect(summary).toEqual({ scanned: 2, granted: 0, revoked: 0, skipped: 0 });
    // Three walks (members, the posture's grants, the superseded grants) and
    // no per-pair read: neither pair can change.
    expect(stub.findCalls.map((c) => [c.object, c.where?.permission_set ?? null])).toEqual([
      ['sys_member', null],
      ['sys_user_permission_set', 'organization_admin'],
      ['sys_user_permission_set', 'organization_admin_no_bypass'],
    ]);
    expect(stub.tables.sys_user_permission_set.map((g) => g.id)).toEqual(['g2']);
  });

  it('refuses a driver that hands back a row it already returned, rather than looping', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [member(1), member(2), member(3)],
    });
    // A driver that ignores `where` hands the first page back forever.
    const ignoresBound = {
      ...stub,
      find: (object: string, query: any, options: any) =>
        stub.find(object, { ...query, where: {} }, options),
    };

    await expect(backfillOrgAdminGrants(ignoresBound, { ...WALLED, limit: 2 })).rejects.toThrow(
      /already returned/,
    );
    expect(stub.tables.sys_user_permission_set).toEqual([]);
  });

  it('pages in the database collation, not in code-unit order: mixed-case ids are all read', async () => {
    // Platform ids are mixed-case; a database on a linguistic collation
    // (Postgres `en_US.utf8`, MySQL `utf8mb4_0900_ai_ci`) orders `aZ3k` before
    // `Bq9x`, the reverse of JavaScript's `<`. The double is built to order and
    // bound by that collation, as such a database does.
    const collator = new Intl.Collator('en');
    const ids = ['Bq9x', 'aZ3k', '_x1', '-y2', '9ab', 'Cc', 'bb'];
    const stub = makeStub(
      {
        sys_permission_set: catalogFor('o1'),
        sys_member: ids.map((id, n) => ({ id, user_id: `u${n}`, organization_id: 'o1', role: 'owner' })),
      },
      (a, b) => collator.compare(String(a), String(b)),
    );

    const summary = await backfillOrgAdminGrants(stub, { ...WALLED, limit: 2 });

    expect(summary).toMatchObject({ scanned: ids.length, granted: ids.length });
    expect(stub.tables.sys_user_permission_set.map((g) => g.user_id).sort()).toEqual(
      ids.map((_, n) => `u${n}`).sort(),
    );
  });
});

// ---------------------------------------------------------------------------
// [ADR-0105 D4] Posture-selected org-admin variant.
//
// `organization_admin` carries wildcard viewAllRecords/modifyAllRecords, which
// is safe ONLY because Layer 0 bounds it to the caller's organization scope.
// A wall-less posture has no such bound — finding F2: with personal orgs on
// signup, every owner/admin would become an environment-wide superuser — so the
// auto-grant hands out the de-VAMA'd variant there instead.
// ---------------------------------------------------------------------------
describe('[ADR-0105 D4] posture selects the org-admin variant', () => {
  const seedBoth = () =>
    makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [],
    });

  it('grants the de-VAMA\'d variant under the wall-less `single` posture', async () => {
    const stub = seedBoth();
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'single' });
    expect(res.action).toBe('granted');
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');
  });

  it('grants the full set under `isolated` (the wall bounds the superuser bits)', async () => {
    const stub = seedBoth();
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'isolated' });
    expect(res.action).toBe('granted');
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');
  });

  it('grants the full set under `group` (the union wall bounds them too)', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'group' });
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');
  });

  it('defaults to the de-VAMA\'d variant when no posture is supplied (fail safe)', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1');
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');
  });

  // The F2 close-out: a deployment that drops its wall must not leave the
  // unbounded grant in force. Reconciling converges on exactly one row.
  it('revokes the superseded variant when the posture changes', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'isolated' });
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');

    // [#11670] The flip crosses COPIES: the standing grant names o1's own row,
    // the `single` pass resolves the organization-less one. Convergence
    // therefore depends on the revoke matching every copy of the superseded
    // name — a revoke narrowed to the posture's own copy converges on nothing
    // and leaves the unbounded bits in force, which is the F2 outcome this test
    // is the close-out for.
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'single' });
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');

    // ...and back again.
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'isolated' });
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');
  });

  it('backfill converges every pair onto the posture\'s variant', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [
        { id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' },
        { id: 'm2', user_id: 'u2', organization_id: 'o1', role: 'admin' },
      ],
      // Pre-existing unbounded grants from a previously-walled boot.
      sys_user_permission_set: [
        { id: 'ups1', user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' },
        { id: 'ups2', user_id: 'u2', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });

    await backfillOrgAdminGrants(stub, { posture: 'single' });

    const grants = stub.tables.sys_user_permission_set;
    expect(grants).toHaveLength(2);
    expect(grants.every((g) => g.permission_set === 'organization_admin_no_bypass')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// [#12699] Deployment-declared suppression of the unbounded walled grant.
//
// D4's "the wall bounds the superbits" rationale stops holding on a deployment
// that carves platform-global objects OUT of the wall
// (`OrgScopingEntitlement.platformGlobalObjects`), so the same entitlement may
// declare `suppressUnboundedOrgAdminGrant: true` and the walled auto-grant
// hands out the de-VAMA'd variant there too. Fail closed: absent ⇒ D4's
// posture-keyed behaviour byte-identical (the block above IS that pin).
// ---------------------------------------------------------------------------
describe('[#12699] suppressUnboundedOrgAdminGrant', () => {
  const seedBoth = () =>
    makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [],
    });

  it('suppression ON: `isolated` grants the de-VAMA\'d variant', async () => {
    const stub = seedBoth();
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      posture: 'isolated',
      suppressUnboundedOrgAdminGrant: true,
    });
    expect(res.action).toBe('granted');
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');
  });

  it('suppression ON: `group` grants the de-VAMA\'d variant too', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      posture: 'group',
      suppressUnboundedOrgAdminGrant: true,
    });
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');
  });

  it('suppression OFF (explicit false) is byte-identical to today: `isolated` grants the full set', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      posture: 'isolated',
      suppressUnboundedOrgAdminGrant: false,
    });
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');
  });

  it('turning suppression on REVOKES a standing unbounded grant (superseded-variant convergence)', async () => {
    const stub = seedBoth();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'isolated' });
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');

    await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      posture: 'isolated',
      suppressUnboundedOrgAdminGrant: true,
    });
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin_no_bypass');

    // ...and a deployment that withdraws the declaration converges back —
    // the fail-closed default protects any deployment RELYING on the auto-grant.
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'isolated' });
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(stub.tables.sys_user_permission_set[0].permission_set).toBe('organization_admin');
  });

  it('backfill threads the suppression to every pair AND the orphan sweep', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [
        { id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' },
        { id: 'm2', user_id: 'u2', organization_id: 'o1', role: 'admin' },
      ],
      // Pre-existing unbounded grants from a pre-suppression walled boot, plus
      // one orphan (no membership row) that only the sweep can reach.
      //
      // [#11670] They point at the ORGANIZATION-LESS row, which is what every
      // walled grant written before this repair looks like. Converging them is
      // a revoke, so it stays reachable: the sweep and the per-pair revoke both
      // match every copy of the name. (⛔ Nothing re-points them — a row still
      // held by someone who qualifies is left exactly as it is.)
      sys_user_permission_set: [
        { id: 'ups1', user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' },
        { id: 'ups2', user_id: 'u2', organization_id: 'o1', permission_set: 'organization_admin' },
        { id: 'ups3', user_id: 'u9', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });

    await backfillOrgAdminGrants(stub, {
      posture: 'isolated',
      suppressUnboundedOrgAdminGrant: true,
    });

    const grants = stub.tables.sys_user_permission_set;
    expect(grants).toHaveLength(2);
    expect(grants.every((g) => g.permission_set === 'organization_admin_no_bypass')).toBe(true);
    expect(grants.some((g) => g.user_id === 'u9')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// [#4586] Hop 2 of the elevation chain stops discarding provenance.
//
// The chain is `sys_member.role` → this reconciler → `sys_user_permission_set`
// → `isTenantAdmin()`. The grant row had a `granted_by` column and wrote `null`
// into it unconditionally, so "why is X a tenant admin" dead-ended one hop in.
// Now the row records BOTH halves of the answer: the human whose better-auth
// call changed the grade (`granted_by`), and the machine writer + the exact
// membership row that triggered it (`reason`).
// ---------------------------------------------------------------------------
describe('[#4586] the auto-grant records its provenance', () => {
  const seed = () =>
    makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'mem_42', user_id: 'u1', organization_id: 'o1', role: 'admin' }],
      sys_user_permission_set: [],
    });

  it('stamps the attributed human into granted_by', async () => {
    const stub = seed();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { ...WALLED, attributedUserId: 'usr_boss' });
    expect(stub.tables.sys_user_permission_set[0].granted_by).toBe('usr_boss');
  });

  it('names the machine writer and the triggering sys_member row in reason', async () => {
    const stub = seed();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { ...WALLED, attributedUserId: 'usr_boss' });
    const reason: string = stub.tables.sys_user_permission_set[0].reason;
    // The marker a reader matches on — one constant, not a re-derived string.
    expect(reason.startsWith(AUTO_ORG_ADMIN_GRANT_REASON_PREFIX)).toBe(true);
    // …and the rest of the chain: which membership, at which grade, to which set.
    expect(reason).toContain('mem_42');
    expect(reason).toContain('admin');
    expect(reason).toContain('organization_admin');
    expect(reason).toBe(
      autoOrgAdminGrantReason({ id: 'mem_42', role: 'admin' }, 'organization_admin'),
    );
  });

  it('a machine-originated grade change leaves granted_by NULL — never a sentinel', async () => {
    // ADR-0118 D1: `granted_by` is a `sys_user` lookup, so the only two legal
    // values are a real id and null. The kernel:ready backfill and any boot
    // bind have no human, and writing 'system' there would break the join and
    // force every reader to special-case it.
    const stub = seed();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    const row = stub.tables.sys_user_permission_set[0];
    expect(row.granted_by).toBeNull();
    // The machine provenance is still recorded — in the column that takes text.
    expect(row.reason.startsWith(AUTO_ORG_ADMIN_GRANT_REASON_PREFIX)).toBe(true);
  });

  it('attribution changes nothing about WHETHER the grant happens', async () => {
    // The threaded human is attribution, not authority: a member-grade row does
    // not become grantable because an admin triggered the write.
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'mem_9', user_id: 'u1', organization_id: 'o1', role: 'member' }],
      sys_user_permission_set: [],
    });
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      ...WALLED,
      attributedUserId: 'usr_boss',
    });
    expect(res.action).toBe('noop');
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
  });

  it('demotion still revokes — with or without an attributed actor', async () => {
    const stub = seed();
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { ...WALLED, attributedUserId: 'usr_boss' });
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);

    stub.tables.sys_member = [
      { id: 'mem_42', user_id: 'u1', organization_id: 'o1', role: 'member' },
    ];
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', {
      ...WALLED,
      attributedUserId: 'usr_boss',
    });
    expect(res.action).toBe('revoked');
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
  });

  it('the backfill grants with no human — it is machine-originated by construction', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'mem_7', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [],
    });
    await backfillOrgAdminGrants(stub, WALLED);
    const row = stub.tables.sys_user_permission_set[0];
    expect(row.granted_by).toBeNull();
    expect(row.reason).toContain('mem_7');
  });
});

// ---------------------------------------------------------------------------
// [#4640] The revoke channel, pinned at the call SHAPE.
//
// Every `revoked` assertion in this file was already green while production
// revoked nothing, because the double implemented the wrong signature. The
// tests below pin the two things that green-ness depended on and nobody was
// checking: the exact call the module hands the engine, and the double's
// refusal to accept anything else.
// ---------------------------------------------------------------------------
describe('[#4640] revoke speaks the engine\'s delete signature', () => {
  const seedDemoted = () =>
    makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'member' }],
      sys_user_permission_set: [
        { id: 'ups1', user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });

  it('names the row by `where.id` in a TWO-argument call carrying the system context', async () => {
    const stub = seedDemoted();
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);

    expect(res.action).toBe('revoked');
    expect(stub.deleteCalls).toHaveLength(1);
    const [call] = stub.deleteCalls;
    expect(call.object).toBe('sys_user_permission_set');
    // The whole bug in one assertion: the id belongs INSIDE the option bag.
    expect(call.options).toEqual({ where: { id: 'ups1' }, context: { isSystem: true } });
  });

  it('the double refuses the three-argument call the module used to make', async () => {
    // The drift guard. If a future edit reverts the call shape — or loosens
    // this double back toward `delete(object, id)` — this is what goes red
    // instead of the whole feature going silently inert.
    const stub = seedDemoted();
    await expect(
      (stub as any).delete('sys_user_permission_set', 'ups1', { context: { isSystem: true } }),
    ).rejects.toThrow(/takes an OPTION BAG/);
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
  });

  it('a delete the datastore rejects is REPORTED — never a silent no-op', async () => {
    // The other half of why this survived: the wrapper's `catch {}` turned a
    // throwing revoke into `false` and told nobody. The capability is still in
    // force, so that has to reach an operator.
    const stub = seedDemoted();
    stub.delete = async () => {
      throw new Error('driver exploded');
    };
    const warnings: Array<{ msg: string; meta?: any }> = [];
    const logger = { warn: (msg: string, meta?: any) => warnings.push({ msg, meta }) };

    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', { ...WALLED, logger });

    expect(res).toEqual({ action: 'skipped', reason: 'delete_failed' });
    // The grant row is still there — the state the warning is about.
    expect(stub.tables.sys_user_permission_set).toHaveLength(1);
    expect(warnings.map((w) => w.msg)).toEqual([
      '[security] org-admin grant revoke FAILED — capability still in force',
      '[security] org-admin capability could NOT be revoked — grant rows remain',
    ]);
    expect(warnings[0].meta.error).toBe('driver exploded');
  });

  it('"nothing to revoke" stays distinguishable from "revoke failed"', async () => {
    // `noop` and `skipped/delete_failed` are different facts about the
    // platform's state; collapsing them is how the failure hid.
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'member' }],
      sys_user_permission_set: [],
    });
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res).toEqual({ action: 'noop' });
    expect(stub.deleteCalls).toHaveLength(0);
  });

  it('membership removal revokes through the same channel', async () => {
    // The `sys_member` delete path: no membership row at all, grant still there.
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [],
      sys_user_permission_set: [
        { id: 'ups1', user_id: 'u1', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });
    const res = await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED);
    expect(res.action).toBe('revoked');
    expect(stub.tables.sys_user_permission_set).toHaveLength(0);
    expect(stub.deleteCalls[0].options.where).toEqual({ id: 'ups1' });
  });
});

// ---------------------------------------------------------------------------
// [ADR-0131 D4/D10] Grants are read and written by name alone.
//
// A grant is written by name with no `sys_permission_set` read, in every
// posture, and no catalog row id reaches a grant any more: the legacy
// `permission_set_id` is retired (C7b). A grant written before the name column
// existed names nothing until the v18 ceremony's verified rewrite names it;
// until then it confers nothing and no reconcile reaches it, and once named,
// the boot sweep revokes it by name where its pair no longer qualifies.
// ---------------------------------------------------------------------------
describe('[ADR-0131 D4/D10] by-name grants; no id reaches a grant', () => {
  it('an unnamed legacy grant is reached by neither a demotion nor the sweep: it confers nothing, and it is the ceremony\'s to name', async () => {
    const stub = makeStub({
      sys_permission_set: [...PLATFORM_BUCKET],
      sys_member: [],
      sys_user_permission_set: [{ id: 'ups_old', user_id: 'u1', organization_id: 'o3' }],
    });
    expect((await reconcileOrgAdminGrant(stub, 'u1', 'o3', WALLED)).action).toBe('noop');
    expect((await backfillOrgAdminGrants(stub, WALLED)).revoked).toBe(0);
    expect(stub.tables.sys_user_permission_set.map((r) => r.id)).toEqual(['ups_old']);
  });

  it('[Q-S3b (ii)] a qualifying pair holding an unnamed legacy grant in that organization is written nothing: the ceremony names that grant', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1', 'o2'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [{ id: 'ups_pre', user_id: 'u1', organization_id: 'o1', permission_set: null }],
    });
    expect(await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED)).toEqual({ action: 'skipped', reason: 'unnamed_grant_awaits_ceremony' });
    expect(stub.tables.sys_user_permission_set).toEqual([{ id: 'ups_pre', user_id: 'u1', organization_id: 'o1', permission_set: null }]);
  });

  it('CONTROL — an unnamed grant in ANOTHER organization does not hold back this one: the pair is granted by name', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1', 'o2'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [{ id: 'ups_o2', user_id: 'u1', organization_id: 'o2', permission_set: null }],
    });
    expect((await reconcileOrgAdminGrant(stub, 'u1', 'o1', WALLED)).action).toBe('granted');
    expect(stub.tables.sys_user_permission_set.filter((r) => r.permission_set === 'organization_admin')).toHaveLength(1);
  });

  it('the backfill grants with ZERO sys_permission_set rows, and an orphan by name is swept', async () => {
    const stub = makeStub({
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      sys_user_permission_set: [
        { id: 'ups_orphan', user_id: 'u9', organization_id: 'o1', permission_set: 'organization_admin' },
      ],
    });
    const summary = await backfillOrgAdminGrants(stub, WALLED);
    expect(summary).toMatchObject({ scanned: 1, granted: 1, revoked: 1 });
    expect(stub.tables.sys_user_permission_set.map((g) => [g.user_id, g.permission_set])).toEqual([
      ['u1', 'organization_admin'],
    ]);
  });

  it('NO read carries a tenantId, in any posture: the catalog is environment-level (ADR-0131 D3)', async () => {
    for (const posture of ['single', 'isolated'] as const) {
      const stub = makeStub({
        sys_permission_set: catalogFor('o1'),
        sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
      });
      await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture });
      await backfillOrgAdminGrants(stub, { posture });
      expect(stub.findCalls.length).toBeGreaterThan(0);
      expect(stub.findCalls.every((c) => c.context?.tenantId === undefined)).toBe(true);
    }
  });

  it('the read ORDER of a grant: no catalog row is read, to revoke or to write', async () => {
    const stub = makeStub({
      sys_permission_set: catalogFor('o1'),
      sys_member: [{ id: 'm1', user_id: 'u1', organization_id: 'o1', role: 'owner' }],
    });
    await reconcileOrgAdminGrant(stub, 'u1', 'o1', { posture: 'single' });
    expect(stub.findCalls.map((c) => c.object)).toEqual([
      'sys_member', // does the pair qualify
      'sys_user_permission_set', // superseded grants for the pair, by name
      'sys_user_permission_set', // does the grant already exist, by name
      'sys_user_permission_set', // does the pair hold an unnamed legacy grant (Q-S3b)
    ]);
    const grantReads = stub.findCalls.filter((c) => c.object === 'sys_user_permission_set');
    expect(grantReads.map((c) => c.where?.permission_set ?? null)).toEqual([
      'organization_admin', 'organization_admin_no_bypass', null,
    ]);
    expect(grantReads.every((c) => !('permission_set_id' in (c.where ?? {})))).toBe(true);
  });
});
