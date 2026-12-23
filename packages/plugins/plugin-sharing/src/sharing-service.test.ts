// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ORGANIZATION_FACES_KEY } from '@objectstack/core';
import { assertEngineDeleteDispatch } from '@objectstack/objectql';
import {
  SharingService,
  HIERARCHY_RESOLVER_ABSENT_NOTICE,
  type SharingServiceOptions,
} from './sharing-service.js';
import { buildSharingMiddleware } from './sharing-plugin.js';
import { bootRequestContext } from './exec-context-seam.testkit.js';
import { SysRecordShare } from './objects/sys-record-share.object.js';
import { SysSharingRule } from './objects/sys-sharing-rule.object.js';
import { QUEUE_FIELD_DEF, SharedRecordIds, isSharedRecordIds } from '@objectstack/spec/data';
import { OWNER_FIELD_DEF } from '@objectstack/metadata-core';
import { WRITE_ACCESS_LEVELS } from './access-level.js';
import { inMembers } from './shared-record-ids.testkit.js';

/** [ADR-0155 D3] The share arm of a read scope: the leaf, never an id list. */
const shareArm = (object: string, user: string) => ({ id: { $in: SharedRecordIds.read(object, user) } });
/** [ADR-0155 D3, ③ ruled A] The share arm of a bulk-update scope: the leaf's write form. */
const editShareArm = (object: string, user: string) => ({ id: { $in: SharedRecordIds.write(object, user, WRITE_ACCESS_LEVELS) } });

// ─────────────────────────────────────────────────────────────────────
// In-memory fake engine
// ─────────────────────────────────────────────────────────────────────

interface FakeRow {
  [k: string]: any;
}

function makeFakeEngine(schemas: Record<string, any>) {
  const tables: Record<string, FakeRow[]> = {};
  const ensure = (name: string) => (tables[name] ??= []);

  function matches(row: FakeRow, filter: any): boolean {
    if (!filter || typeof filter !== 'object') return true;
    // `$or` / `$and` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them — a short-circuiting `return` here would discard every
    // sibling equality key in the same object. See #7620.
    if (filter.$or && Array.isArray(filter.$or) && !filter.$or.some((f: any) => matches(row, f))) {
      return false;
    }
    if (filter.$and && Array.isArray(filter.$and) && !filter.$and.every((f: any) => matches(row, f))) {
      return false;
    }
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or' || k === '$and') continue;
      const rv = row[k];
      if (v != null && typeof v === 'object' && '$in' in (v as any)) {
        // [ADR-0155] A share-grant leaf resolves over this double's own rows.
        if (!inMembers((v as any).$in, tables.sys_record_share).includes(rv)) return false;
        continue;
      }
      if (rv !== v) return false;
    }
    return true;
  }

  return {
    _tables: tables,
    schemas,
    getSchema(name: string) { return schemas[name]; },
    async find(object: string, options?: any) {
      const table = ensure(object);
      const filter = options?.filter ?? options?.where;
      let out = table.filter(r => matches(r, filter));
      if (options?.orderBy?.[0]) {
        // Canonical SortNode key only (spec/data/query.zod.ts): the real
        // engine strips an unknown `direction:` key and defaults to asc, so
        // the mock must too — honoring both keys masks wrong-key sorts.
        const { field, order } = options.orderBy[0];
        out = [...out].sort((a, b) => {
          const av = a[field]; const bv = b[field];
          if (av === bv) return 0;
          const cmp = av > bv ? 1 : -1;
          return order === 'desc' ? -cmp : cmp;
        });
      }
      return out.slice(0, options?.limit ?? 1000);
    },
    async insert(object: string, data: any) {
      const row = { ...data };
      ensure(object).push(row);
      return row;
    },
    async update(object: string, idOrData: any, dataOrOptions?: any) {
      // Engine signature is overloaded — handle the (data, options)
      // shape used by SharingService.grant() where id lives on data.
      const data = typeof idOrData === 'object' ? idOrData : dataOrOptions;
      const id = typeof idOrData === 'object' ? idOrData.id : idOrData;
      const table = ensure(object);
      const i = table.findIndex(r => r.id === id);
      if (i >= 0) table[i] = { ...table[i], ...data };
      return table[i];
    },
    async delete(object: string, options?: any) {
      // [#4550] Pinned to ObjectQL.delete's own dispatch predicate — see the
      // note in sharing-rule.test.ts for what a looser fake cost (#4434).
      assertEngineDeleteDispatch(options);
      const table = ensure(object);
      if (options?.multi) {
        const gone = table.filter((r) => matches(r, options.where));
        for (const row of gone) table.splice(table.indexOf(row), 1);
        return gone.length;
      }
      const id = options?.where?.id ?? options?.id;
      const i = table.findIndex(r => r.id === id);
      if (i >= 0) table.splice(i, 1);
      return { id };
    },
  };
}

const ACCOUNT_SCHEMA = {
  name: 'account',
  sharingModel: 'private',
  fields: { id: {}, name: {}, owner_id: {} },
};

const LEAD_SCHEMA = {
  name: 'lead',
  sharingModel: 'public_read',
  fields: { id: {}, name: {}, owner_id: {} },
};

// [ADR-0090 D1] A CUSTOM object with NO sharingModel + an owner field —
// the objectui#2348 leave_request incident shape. Under the secure default
// this now resolves PRIVATE (owner-scoped), never silently public.
const UNSET_OWD_SCHEMA = {
  name: 'task',
  // no sharingModel — custom object ⇒ defaults to private (ADR-0090 D1)
  fields: { id: {}, name: {}, owner_id: {} },
};

// A SYSTEM object with no sharingModel keeps the public fall-through
// (explicit ADR-0066 posture + bypass lists own the sys_* surface).
// Explicitly-public custom object (post-ADR-0090 D1 the only way to be public).
const EXPLICIT_PUBLIC_SCHEMA = {
  name: 'task',
  sharingModel: 'public_read_write',
  fields: { id: {}, name: {}, owner_id: {} },
};

const SYS_UNSET_OWD_SCHEMA = {
  name: 'sys_widget',
  isSystem: true,
  fields: { id: {}, name: {}, owner_id: {} },
};

// ADR-0056 D1 — canonical OWD vocabulary maps onto the same enforced behaviours.
const CANON_PUBLIC_READ_SCHEMA = {
  name: 'kbarticle',
  sharingModel: 'public_read', // canonical alias of legacy `read`
  fields: { id: {}, name: {}, owner_id: {} },
};
const CANON_PUBLIC_RW_SCHEMA = {
  name: 'whiteboard',
  sharingModel: 'public_read_write', // canonical alias of "public" (no record filter)
  fields: { id: {}, name: {}, owner_id: {} },
};

const ORPHAN_SCHEMA = {
  name: 'note',
  sharingModel: 'private',
  // no owner_id — sharing skipped
  fields: { id: {}, body: {} },
};

// ─────────────────────────────────────────────────────────────────────

describe('SharingService.buildReadFilter', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      task: UNSET_OWD_SCHEMA,
      sys_widget: SYS_UNSET_OWD_SCHEMA,
      note: ORPHAN_SCHEMA,
      kbarticle: CANON_PUBLIC_READ_SCHEMA,
      whiteboard: CANON_PUBLIC_RW_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
  });

  it('returns null for system context', async () => {
    expect(await svc.buildReadFilter('account', { isSystem: true })).toBeNull();
  });

  it('returns null for objects in the bypass list', async () => {
    expect(await svc.buildReadFilter('sys_user', { userId: 'u1' })).toBeNull();
  });

  it('[ADR-0090 D1] custom object with UNSET sharingModel defaults to PRIVATE (the objectui#2348 incident regression)', async () => {
    // 张三 (u1) must NOT read 李四's records on an OWD-less custom object:
    // the read filter narrows to owner_id = u1 instead of passing null.
    const f = await svc.buildReadFilter('task', { userId: 'u1' });
    expect(f).toEqual({ $or: [{ owner_id: 'u1' }, shareArm('task', 'u1')] });
  });

  it('[ADR-0090 D1] system object with unset sharingModel keeps the public fall-through', async () => {
    expect(await svc.buildReadFilter('sys_widget', { userId: 'u1' })).toBeNull();
  });

  it('[ADR-0090 D4] an unrecognised stored sharingModel fails CLOSED to private', async () => {
    engine.schemas.legacy = { name: 'legacy', sharingModel: 'read_write', fields: { id: {}, owner_id: {} } } as any;
    const f = await svc.buildReadFilter('legacy', { userId: 'u1' });
    expect(f).toEqual({ $or: [{ owner_id: 'u1' }, shareArm('legacy', 'u1')] });
  });

  it('returns null for read-only-sharing objects (writes are gated, reads are not)', async () => {
    expect(await svc.buildReadFilter('lead', { userId: 'u1' })).toBeNull();
  });

  it('canonical public_read reads like `read` (everyone reads → no filter) [ADR-0056 D1]', async () => {
    expect(await svc.buildReadFilter('kbarticle', { userId: 'u1' })).toBeNull();
  });

  it('canonical public_read_write is unscoped on read [ADR-0056 D1]', async () => {
    expect(await svc.buildReadFilter('whiteboard', { userId: 'u1' })).toBeNull();
  });

  it('returns null for objects without owner_id even when private', async () => {
    expect(await svc.buildReadFilter('note', { userId: 'u1' })).toBeNull();
  });

  it('returns deny-all for private object with no userId', async () => {
    const f = await svc.buildReadFilter('account', {});
    expect(f).toEqual({ id: '__deny_all__' });
  });

  it('[ADR-0155 D3] carries the share arm with no grant at all: the statement does not depend on the grant count', async () => {
    const f = await svc.buildReadFilter('account', { userId: 'alice' });
    expect(f).toEqual({ $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] });
  });

  it('[ADR-0155 D3] returns owner OR the share-grant leaf, which denotes every grant to the caller', async () => {
    // Setup grants run as system — grant authorization has its own suite below.
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'alice' }, { isSystem: true });
    await svc.grant({ object: 'account', recordId: 'a2', recipientId: 'alice', accessLevel: 'edit' }, { isSystem: true });
    await svc.grant({ object: 'account', recordId: 'a3', recipientId: 'bob' }, { isSystem: true });
    const f: any = await svc.buildReadFilter('account', { userId: 'alice' });
    expect(f).toEqual({ $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] });
    // The branded leaf, never an unbranded copy (which the engine's door refuses).
    expect(isSharedRecordIds(f.$or[1].id.$in)).toBe(true);
    expect([...inMembers(f.$or[1].id.$in, engine._tables.sys_record_share)].sort()).toEqual(['a1', 'a2']);
  });
});

// [#26180 · ruling 6429330267, letter A] The records a pending approval step
// lets the caller READ, asked of the late-bound `approvals` service and ORed in
// beside the record shares. The derivation (who, while, where, cost) is the
// approvals service's own suite; the door, on a real boot, is dogfood's
// `approval-pending-approver-record-read`. What this level states is the
// composition: the ids join the shares on the READ filter only, and every
// failure grants nothing.
describe('[#26180] SharingService — the pending approver\'s read', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  const grants = (entries: Array<[string, string[]]>) => new Map<string, readonly string[]>(entries);
  const serviceWith = (approvals: SharingServiceOptions['approvals']) => new SharingService({ engine, approvals });
  const asked: Array<{ object: string; userId?: string }> = [];
  const pendingOn = (entries: Array<[string, string[]]>) => () => ({
    pendingApproverReadGrants: async (object: string, context: any) => {
      asked.push({ object, userId: context?.userId });
      return grants(entries);
    },
  });

  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    asked.length = 0;
  });

  it('ORs the pending-approval record ids in beside the owner-match', async () => {
    const svc = serviceWith(pendingOn([['a9', ['apr_1']]]));
    expect(await svc.buildReadFilter('account', { userId: 'alice' })).toEqual({
      $or: [{ owner_id: 'alice' }, shareArm('account', 'alice'), { id: { $in: ['a9'] } }],
    });
    expect(asked).toEqual([{ object: 'account', userId: 'alice' }]);
  });

  it('[ADR-0155 D3] stands as a disjunct of its own beside the share arm, never merged into it', async () => {
    await new SharingService({ engine }).grant({ object: 'account', recordId: 'a1', recipientId: 'alice' }, { isSystem: true });
    const svc = serviceWith(pendingOn([['a1', ['apr_1']], ['a9', ['apr_2']]]));
    const f: any = await svc.buildReadFilter('account', { userId: 'alice' });
    expect(f.$or[0]).toEqual({ owner_id: 'alice' });
    expect(f.$or[1]).toEqual(shareArm('account', 'alice'));
    expect(f.$or[2]).toEqual({ id: { $in: ['a1', 'a9'] } });
  });

  it('never reaches a write gate: an approver on the slate who owns nothing edits and deletes nothing', async () => {
    const svc = serviceWith(pendingOn([['a9', ['apr_1']]]));
    await engine.insert('account', { id: 'a9', owner_id: 'bob' });
    expect(await svc.canEdit('account', 'a9', { userId: 'alice' })).toBe(false);
    expect(await svc.canDelete('account', 'a9', { userId: 'alice' })).toBe(false);
    expect(await svc.buildWriteFilter('account', { userId: 'alice' })).toEqual({
      $or: [{ owner_id: 'alice' }, editShareArm('account', 'alice')],
    });
  });

  it('is not asked where the read filter imposes nothing, or denies all', async () => {
    const svc = serviceWith(pendingOn([['a9', ['apr_1']]]));
    expect(await svc.buildReadFilter('lead', { userId: 'alice' })).toBeNull();
    expect(await svc.buildReadFilter('account', {})).toEqual({ id: '__deny_all__' });
    expect(asked).toEqual([]);
  });

  it('grants nothing to an on-behalf-of principal: the grant is the person\'s own (ADR-0090 D10)', async () => {
    const svc = serviceWith(pendingOn([['a9', ['apr_1']]]));
    const delegated = { userId: 'agent_1', onBehalfOf: { userId: 'alice' } } as any;
    expect(await svc.buildReadFilter('account', delegated)).toEqual({ $or: [{ owner_id: 'agent_1' }, shareArm('account', 'agent_1')] });
    expect(await svc.listApprovalReadGrants('account', 'a9', delegated)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('fails closed: no service, no member, a throwing lookup or a rejected read all grant nothing', async () => {
    const ownerOnly = { $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] };
    const warn = vi.fn();
    const variants: Array<SharingServiceOptions['approvals']> = [
      undefined,
      () => null,
      () => { throw new Error('[Kernel] Service \'approvals\' not found'); },
      () => ({}),
      () => ({ pendingApproverReadGrants: async () => { throw new Error('store unavailable'); } }),
    ];
    for (const approvals of variants) {
      const svc = new SharingService({ engine, approvals, logger: { warn } });
      expect(await svc.buildReadFilter('account', { userId: 'alice' })).toEqual(ownerOnly);
      expect(await svc.listApprovalReadGrants('account', 'a9', { userId: 'alice' })).toEqual([]);
    }
    // The rejected read is the one failure that is said, once per read.
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0][0])).toContain('granting none (fail-closed)');
  });

  it('names, for explain, the requests that grant the one record', async () => {
    const svc = serviceWith(pendingOn([['a9', ['apr_1', 'apr_2']], ['a8', ['apr_3']]]));
    expect(await svc.listApprovalReadGrants('account', 'a9', { userId: 'alice' })).toEqual(['apr_1', 'apr_2']);
    expect(await svc.listApprovalReadGrants('account', 'a7', { userId: 'alice' })).toEqual([]);
  });
});

// [ADR-0138 D3 item 6, as the maintainer's ruling C amends it — comment
// 6148183570 on #23266] The guest reaches rows through share links only, never
// through the object's sharing model: its read filter is deny-all on every
// object record sharing scopes. Share links are redeemed at their own door and
// never pass through this filter (the door-level control is in
// `packages/qa/dogfood/test/guest-grants-channel.dogfood.test.ts`).
describe('SharingService.buildReadFilter — the guest never takes the OWD branch', () => {
  const GUEST = { principalKind: 'guest', positions: ['guest'], permissions: ['bound_reader'], isSystem: false } as const;
  const DENY_ALL = { id: '__deny_all__' };
  let svc: SharingService;
  beforeEach(() => {
    svc = new SharingService({
      engine: makeFakeEngine({
        account: ACCOUNT_SCHEMA,
        lead: LEAD_SCHEMA,
        whiteboard: CANON_PUBLIC_RW_SCHEMA,
        line_item: {
          name: 'line_item',
          sharingModel: 'controlled_by_parent',
          fields: { id: {}, name: {}, owner_id: {}, account: {} },
        },
        note: ORPHAN_SCHEMA,
        sys_record_share: { name: 'sys_record_share' },
      }),
    });
  });

  for (const [object, model] of [
    ['account', 'private'],
    ['lead', 'public_read'],
    ['whiteboard', 'public_read_write'],
    ['line_item', 'controlled_by_parent'],
    ['note', 'private, with no owner column (the OWD-public fall-through)'],
  ] as const) {
    it(`${model}: the guest's read filter is deny-all`, async () => {
      expect(await svc.buildReadFilter(object, { ...GUEST } as any)).toEqual(DENY_ALL);
    });
  }

  it('control: a signed-in member still takes the OWD branch — no filter on public_read and public_read_write', async () => {
    expect(await svc.buildReadFilter('lead', { principalKind: 'human', userId: 'u1' } as any)).toBeNull();
    expect(await svc.buildReadFilter('whiteboard', { principalKind: 'human', userId: 'u1' } as any)).toBeNull();
  });

  it('control: the system context is never the guest — no filter', async () => {
    expect(await svc.buildReadFilter('lead', { principalKind: 'guest', isSystem: true } as any)).toBeNull();
  });
});

describe('SharingService.canEdit', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      task: EXPLICIT_PUBLIC_SCHEMA,
      kbarticle: CANON_PUBLIC_READ_SCHEMA,
      whiteboard: CANON_PUBLIC_RW_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
    engine._tables.account = [
      { id: 'a1', name: 'Acme', owner_id: 'alice' },
      { id: 'a2', name: 'Beta', owner_id: 'bob' },
    ];
    engine._tables.lead = [
      { id: 'l1', name: 'Lead1', owner_id: 'alice' },
    ];
    engine._tables.kbarticle = [
      { id: 'k1', name: 'KB1', owner_id: 'alice' },
    ];
  });

  it('returns true for system context', async () => {
    expect(await svc.canEdit('account', 'a1', { isSystem: true })).toBe(true);
  });

  it('returns true for public objects', async () => {
    expect(await svc.canEdit('task', 'anything', { userId: 'bob' })).toBe(true);
  });

  it('returns true for record owner', async () => {
    expect(await svc.canEdit('account', 'a1', { userId: 'alice' })).toBe(true);
  });

  it('returns false for non-owner without share', async () => {
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(false);
  });

  it('returns false for read-only share', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'read' }, { isSystem: true });
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(false);
  });

  it('returns true for edit share', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(true);
  });

  // [#3865] Enforcement stays deliberately WIDER than authoring: `full` is no
  // longer grantable, but a row persisted before the boot backfill ran still
  // means `edit`. Dropping it from the gate would silently REVOKE access.
  it("still honours a stored 'full' share written before it was retired", async () => {
    engine._tables.sys_record_share = [
      {
        id: 'shr_legacy', object_name: 'account', record_id: 'a1',
        recipient_type: 'user', recipient_id: 'bob', access_level: 'full',
      },
    ];
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(true);
  });

  it('enforces canEdit for sharingModel=read', async () => {
    expect(await svc.canEdit('lead', 'l1', { userId: 'alice' })).toBe(true);
    expect(await svc.canEdit('lead', 'l1', { userId: 'bob' })).toBe(false);
  });

  it('canonical public_read gates writes to the owner [ADR-0056 D1]', async () => {
    expect(await svc.canEdit('kbarticle', 'k1', { userId: 'alice' })).toBe(true);
    expect(await svc.canEdit('kbarticle', 'k1', { userId: 'bob' })).toBe(false);
  });

  it('canonical public_read_write lets anyone write [ADR-0056 D1]', async () => {
    expect(await svc.canEdit('whiteboard', 'anything', { userId: 'bob' })).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────
// [#4647] Modify All Data on the WRITE gates.
//
// The reported contradiction: `security/explain` answered `allowed: true` for a
// Modify-All holder against an OWNERLESS row of a `private` object ("ownership
// and sharing checks are skipped"), while the write path returned 403 — because
// these gates never asked about the bypass, and the `__writeScope === 'org'`
// proxy they leaned on is checked only AFTER `matchesOwnerScope` has already
// refused a NULL `owner_id`. Ruling (2026-08-04): Modify All Data means an
// admin edits any record regardless of ownership, so the gate asks — through
// the SAME `hasWriteBypass` predicate explain reports.
// ─────────────────────────────────────────────────────────────────────

describe('[#4647] SharingService write gates consult Modify All Data', () => {
  const OWNERLESS_ID = 'a_orphan';
  let engine: ReturnType<typeof makeFakeEngine>;
  /** Counts probe calls so "asked LAST, never on the fast path" is a fact, not a hope. */
  let probeCalls: number;

  const withBypass = (held: boolean) => {
    probeCalls = 0;
    return new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => { probeCalls++; return held; },
      }),
    });
  };

  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    probeCalls = 0;
    engine._tables.account = [
      // The seed-shaped row: the platform ownership column is NULL.
      { id: OWNERLESS_ID, name: 'Seeded', owner_id: null },
      { id: 'a1', name: 'Acme', owner_id: 'alice' },
    ];
  });

  it('canEdit admits a Modify All holder on an OWNERLESS private record', async () => {
    expect(await withBypass(true).canEdit('account', OWNERLESS_ID, { userId: 'admin' })).toBe(true);
  });

  it('canDelete admits a Modify All holder on an OWNERLESS private record', async () => {
    expect(await withBypass(true).canDelete('account', OWNERLESS_ID, { userId: 'admin' })).toBe(true);
  });

  it("a principal WITHOUT the modify bit stays excluded (View All Data is not a write bypass)", async () => {
    const svc = withBypass(false); // what hasWriteBypass answers for a view-only set
    expect(await svc.canEdit('account', OWNERLESS_ID, { userId: 'auditor' })).toBe(false);
    expect(await svc.canDelete('account', OWNERLESS_ID, { userId: 'auditor' })).toBe(false);
  });

  it('a throwing probe fails CLOSED — a broken security service never widens a write', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({ hasWriteBypass: async () => { throw new Error('boom'); } }),
    });
    expect(await svc.canEdit('account', OWNERLESS_ID, { userId: 'admin' })).toBe(false);
    expect(await svc.canDelete('account', OWNERLESS_ID, { userId: 'admin' })).toBe(false);
  });

  it('no security service at all (no plugin-security) degrades to owner-only', async () => {
    const svc = new SharingService({ engine });
    expect(await svc.canEdit('account', OWNERLESS_ID, { userId: 'admin' })).toBe(false);
    expect(await svc.canDelete('account', OWNERLESS_ID, { userId: 'admin' })).toBe(false);
  });

  it('the probe is asked LAST — ownership and an edit share never pay for it', async () => {
    const svc = withBypass(true);
    expect(await svc.canEdit('account', 'a1', { userId: 'alice' })).toBe(true); // owner
    expect(probeCalls, 'owner fast-path does not probe').toBe(0);

    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(true); // share
    expect(probeCalls, 'share branch does not probe either').toBe(0);

    expect(await svc.canEdit('account', OWNERLESS_ID, { userId: 'admin' })).toBe(true);
    expect(probeCalls, 'only the otherwise-denied path probes').toBe(1);
  });
});

describe('[ADR-0111 D3] SharingService.canDelete — the verb boundary', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      task: EXPLICIT_PUBLIC_SCHEMA,
      note: ORPHAN_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
    engine._tables.account = [
      { id: 'a1', name: 'Acme', owner_id: 'alice' },
      { id: 'a2', name: 'Beta', owner_id: 'bob' },
    ];
  });

  it('system context and owner-less objects allow delete (matches canEdit)', async () => {
    expect(await svc.canDelete('account', 'a1', { isSystem: true })).toBe(true);
    engine._tables.note = [{ id: 'n1', body: 'x' }];
    expect(await svc.canDelete('note', 'n1', { userId: 'carol' })).toBe(true);
  });

  it('[ruling of record 7288570890] an owned public_read_write object: everyone edits, the owner deletes', async () => {
    engine._tables.task = [{ id: 't1', name: 'Board', owner_id: 'alice' }];
    expect(await svc.canEdit('task', 't1', { userId: 'carol' }), 'the OWD opens edit').toBe(true);
    expect(await svc.canDelete('task', 't1', { userId: 'carol' }), 'but not delete').toBe(false);
    expect(await svc.canDelete('task', 't1', { userId: 'alice' }), 'the owner deletes').toBe(true);
    expect(await svc.checkDelete('task', 't1', { userId: 'carol' })).toBe('deny');
    expect(await svc.checkEdit('task', 't1', { userId: 'carol' })).toBe('abstain');
  });

  it('the record owner may delete', async () => {
    expect(await svc.canDelete('account', 'a1', { userId: 'alice' })).toBe(true);
  });

  it('a non-owner without ownership may NOT delete', async () => {
    expect(await svc.canDelete('account', 'a1', { userId: 'bob' })).toBe(false);
  });

  it('an EDIT share grants canEdit but NOT canDelete', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(true);
    expect(await svc.canDelete('account', 'a1', { userId: 'bob' })).toBe(false);
  });

  it("a legacy 'full' share likewise grants edit but not delete", async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_legacy', object_name: 'account', record_id: 'a1',
      recipient_type: 'user', recipient_id: 'bob', access_level: 'full',
    }];
    expect(await svc.canEdit('account', 'a1', { userId: 'bob' })).toBe(true);
    expect(await svc.canDelete('account', 'a1', { userId: 'bob' })).toBe(false);
  });

  it('Modify All (writeScope=org) may delete a record it does not own', async () => {
    expect(await svc.canDelete('account', 'a1', { userId: 'admin', __writeScope: 'org' } as any)).toBe(true);
  });

  it('a principal-less context may not delete a private record', async () => {
    expect(await svc.canDelete('account', 'a1', {})).toBe(false);
  });
});

describe('SharingService.grant / listShares / revoke', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    svc = new SharingService({ engine });
    // [ADR-0111 D1] admin OWNS a1 — the grants below exercise the legitimate
    // owner path through the management gate (unauthorized paths have their
    // own suite below).
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'admin' }];
  });

  it('creates a new grant on first call', async () => {
    const r = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' },
      { userId: 'admin' },
    );
    expect(r.id).toMatch(/^shr_/);
    expect(r.access_level).toBe('edit');
    expect(r.granted_by).toBe('admin');
    expect(engine._tables.sys_record_share.length).toBe(1);
  });

  it('upserts on second call with same (object, record, recipient)', async () => {
    const a = await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob' }, { userId: 'admin' });
    const b = await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' }, { userId: 'admin' });
    expect(engine._tables.sys_record_share.length).toBe(1);
    expect(b.id).toBe(a.id);
    expect(b.access_level).toBe('edit');
  });

  // [#3865] `full` claimed "Full Access (Transfer, Share, Delete)" while both
  // gates matched `edit`/`full` alike — it granted exactly `edit`. Retired from
  // the authoring surface; an older client still sending it is normalised
  // rather than rejected (that would revoke access it already had).
  it("normalises the retired 'full' level to 'edit' instead of persisting it", async () => {
    const r = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'full' as any },
      { userId: 'admin' },
    );
    expect(r.access_level).toBe('edit');
    expect(engine._tables.sys_record_share[0].access_level).toBe('edit');
  });

  it('rejects an unrecognised access level instead of silently persisting it', async () => {
    // A level no gate matches is a grant that looks issued and enforces
    // nothing — the same declared-but-inert trap `full` was (ADR-0078).
    await expect(
      svc.grant(
        { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'admin' as any },
        { userId: 'admin' },
      ),
    ).rejects.toThrow(/VALIDATION_FAILED/);
    // Rejected before the upsert even queries — the table is never touched.
    expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
  });


  it('listShares returns all grants on a record', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob' }, { userId: 'admin' });
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'carol', accessLevel: 'edit' }, { userId: 'admin' });
    const rows = await svc.listShares('account', 'a1', { userId: 'admin' });
    expect(rows.length).toBe(2);
  });

  it('listShares returns the newest grant first', async () => {
    // Regression: the query sorted with the non-canonical `direction: 'desc'`
    // key, which SortNode strips — so it sorted ascending (oldest first).
    engine._tables.sys_record_share = [
      { id: 'shr_old', object_name: 'account', record_id: 'a1', recipient_id: 'bob', created_at: '2026-01-01T00:00:00Z' },
      { id: 'shr_new', object_name: 'account', record_id: 'a1', recipient_id: 'carol', created_at: '2026-02-01T00:00:00Z' },
    ];
    const rows = await svc.listShares('account', 'a1', { userId: 'admin' });
    expect(rows.map(r => r.id)).toEqual(['shr_new', 'shr_old']);
  });

  it('revoke removes the row', async () => {
    const r = await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob' }, { userId: 'admin' });
    await svc.revoke(r.id, { userId: 'admin' });
    expect(engine._tables.sys_record_share.length).toBe(0);
  });

  it('rejects grant input missing required fields', async () => {
    await expect(svc.grant({} as any, {})).rejects.toThrow(/VALIDATION_FAILED/);
    await expect(svc.grant({ object: 'account' } as any, {})).rejects.toThrow(/VALIDATION_FAILED/);
    await expect(svc.grant({ object: 'account', recordId: 'a1' } as any, {})).rejects.toThrow(/VALIDATION_FAILED/);
  });
});

describe('buildSharingMiddleware (engine integration)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      task: EXPLICIT_PUBLIC_SCHEMA,
      sys_record_share: {},
    });
    svc = new SharingService({ engine });
    engine._tables.account = [
      { id: 'a1', name: 'Acme', owner_id: 'alice' },
      { id: 'a2', name: 'Beta', owner_id: 'bob' },
    ];
  });

  it('adds visibility filter on find', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'find',
      ast: {},
      context: { userId: 'alice' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] });
    // [ADR-0155 plan step 6] The scope lands in `where` only: never mirrored
    // under `filter`, which the engine's executor seam does not walk.
    expect(ctx.ast.filter).toBeUndefined();
  });

  it('skips read filter for system context', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'find',
      ast: {},
      context: { isSystem: true },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toBeUndefined();
  });

  it('throws FORBIDDEN on update by non-owner', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      data: { id: 'a1', name: 'X' },
      context: { userId: 'bob' },
    };
    await expect(mw(ctx, async () => {})).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('allows update by owner', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      data: { id: 'a1', name: 'X' },
      context: { userId: 'alice' },
    };
    let nextCalled = false;
    await mw(ctx, async () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
  });

  // [#27175] The by-id gate is ONE method the middleware refuses on, so a
  // reader asking `admitsByIdWrite` (the record field-access answer's
  // `writable`) gets the middleware's own verdict — both verbs, both ways.
  it('admitsByIdWrite is the middleware\'s by-id verdict: it refuses exactly where the method answers false', async () => {
    await svc.grant({ object: 'account', recordId: 'a2', recipientId: 'alice', accessLevel: 'edit' }, { isSystem: true });
    const mw = buildSharingMiddleware(svc);
    const passes = (operation: 'update' | 'delete', id: string, userId: string) =>
      // Each verb in the shape the engine hands its middleware: an update binds the payload id, a delete `where.id`.
      mw({
        object: 'account', operation, context: { userId },
        ...(operation === 'update' ? { data: { id } } : { options: { where: { id } } }),
      } as any, async () => {}).then(() => true, (e: any) => {
        expect(e).toMatchObject({ code: 'FORBIDDEN', status: 403 });
        return false;
      });
    const spy = vi.spyOn(svc, 'admitsByIdWrite');
    for (const verb of ['update', 'delete'] as const) {
      for (const [id, userId] of [['a1', 'alice'], ['a1', 'bob'], ['a2', 'alice'], ['a2', 'carol']] as const) {
        const verdict = await svc.admitsByIdWrite('account', id, verb, { userId } as any);
        expect(await passes(verb, id, userId), `${verb} ${id} as ${userId}`).toBe(verdict);
      }
    }
    // The middleware asked the method itself, once per write.
    expect(spy.mock.calls.filter((c) => c[2] === 'update')).toHaveLength(8);
    // The edit share widens update, never delete (ADR-0111 D3), through the method too.
    await expect(svc.admitsByIdWrite('account', 'a2', 'update', { userId: 'alice' } as any)).resolves.toBe(true);
    await expect(svc.admitsByIdWrite('account', 'a2', 'delete', { userId: 'alice' } as any)).resolves.toBe(false);
  });

  // [ADR-0111 D3] The verb boundary: an edit-level share opens UPDATE but NOT
  // delete. alice holds an edit share on a2 (owned by bob) — update passes,
  // delete is refused (delete needs ownership / write depth / Modify All).
  it('an edit share allows update but NOT delete (ADR-0111 D3)', async () => {
    await svc.grant({ object: 'account', recordId: 'a2', recipientId: 'alice', accessLevel: 'edit' }, { isSystem: true });
    const mw = buildSharingMiddleware(svc);

    let updateNext = false;
    await mw(
      { object: 'account', operation: 'update', data: { id: 'a2', name: 'X' }, context: { userId: 'alice' } } as any,
      async () => { updateNext = true; },
    );
    expect(updateNext).toBe(true);

    await expect(
      mw(
        { object: 'account', operation: 'delete', options: { where: { id: 'a2' } }, context: { userId: 'alice' } } as any,
        async () => {},
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('the record owner may delete their own record', async () => {
    const mw = buildSharingMiddleware(svc);
    let nextCalled = false;
    await mw(
      { object: 'account', operation: 'delete', options: { where: { id: 'a1' } }, context: { userId: 'alice' } } as any,
      async () => { nextCalled = true; },
    );
    expect(nextCalled).toBe(true);
  });

  it('Modify All (writeScope=org) may delete a record it does not own', async () => {
    const mw = buildSharingMiddleware(svc);
    let nextCalled = false;
    await mw(
      { object: 'account', operation: 'delete', options: { where: { id: 'a2' } }, context: { userId: 'admin', __writeScope: 'org' } } as any,
      async () => { nextCalled = true; },
    );
    expect(nextCalled).toBe(true);
  });

  it('bulk delete scopes to owned rows ALONE — an edit share does not widen it (ADR-0111 D3)', async () => {
    await svc.grant({ object: 'account', recordId: 'a2', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'delete',
      options: { multi: true, where: {} },
      ast: {},
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    // bob's edit share on a2 widens a bulk UPDATE but NOT a bulk delete.
    expect(ctx.ast.where).toEqual({ owner_id: 'bob' });
  });

  it('bulk update DOES widen by the edit share (contrast with delete)', async () => {
    await svc.grant({ object: 'account', recordId: 'a2', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      options: { multi: true, where: {} },
      ast: {},
      data: { status: 'x' },
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ $or: [{ owner_id: 'bob' }, editShareArm('account', 'bob')] });
    expect(inMembers((ctx.ast.where as any).$or[1].id.$in, engine._tables.sys_record_share)).toEqual(['a2']);
    // [ADR-0155 plan step 6] …and the write scope is not mirrored under `filter` either.
    expect(ctx.ast.filter).toBeUndefined();
  });

  it('does not block insert', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'insert',
      data: { id: 'a3', owner_id: 'eve' },
      context: { userId: 'eve' },
    };
    let nextCalled = false;
    await mw(ctx, async () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
  });

  it('preserves caller-provided filter via $and', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'find',
      ast: { where: { name: 'Acme' } },
      context: { userId: 'alice' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ $and: [{ name: 'Acme' }, { $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] }] });
  });

  // ─── Bulk (multi) write owner scoping (#2982) ───────────────────
  it('bulk update: injects the editable-rows filter so a non-owner cannot touch peers', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      options: { multi: true, where: { name: 'X' } },
      ast: { where: { name: 'X' } },
      data: { status: 'archived' },
      context: { userId: 'bob' },
    };
    let nextCalled = false;
    await mw(ctx, async () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    // bob's bulk update is constrained to rows bob owns, or edit-shares to bob.
    expect(ctx.ast.where).toEqual({ $and: [{ name: 'X' }, { $or: [{ owner_id: 'bob' }, editShareArm('account', 'bob')] }] });
  });

  it('bulk delete: injects the owner filter (no single id to canEdit-gate)', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'delete',
      options: { multi: true, where: {} },
      ast: {},
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ owner_id: 'bob' });
  });

  it('bulk update: edit-shared records widen the editable set', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' }, { isSystem: true });
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      options: { multi: true, where: {} },
      ast: {},
      data: { status: 'x' },
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ $or: [{ owner_id: 'bob' }, editShareArm('account', 'bob')] });
    expect(inMembers((ctx.ast.where as any).$or[1].id.$in, engine._tables.sys_record_share)).toEqual(['a1']);
  });

  it('bulk update on a public_read (read) object is STILL owner-write-scoped', async () => {
    // The crux of #2982: reads are open on a public_read object (buildReadFilter
    // returns null), but writes remain owner-scoped — a distinction the old
    // single-id-only gate missed for multi writes.
    engine._tables.lead = [{ id: 'l1', owner_id: 'alice' }];
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'lead',
      operation: 'update',
      options: { multi: true, where: {} },
      ast: {},
      data: { status: 'x' },
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ $or: [{ owner_id: 'bob' }, editShareArm('lead', 'bob')] });
  });

  it('bulk update: system context is unrestricted', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'account',
      operation: 'update',
      options: { multi: true, where: {} },
      ast: {},
      data: { status: 'x' },
      context: { isSystem: true },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toBeUndefined();
  });

  it('bulk update on a fully public object: no owner filter', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'task', // EXPLICIT_PUBLIC_SCHEMA
      operation: 'update',
      options: { multi: true, where: {} },
      ast: {},
      data: { status: 'x' },
      context: { userId: 'bob' },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────
// [ADR-0111] Share-management authority — the #3902 reproduction.
// mallory: an ordinary signed-in user with no grants of any kind.
// alice:   owner of account a1.  admin: holds Modify All via the probe.
// ─────────────────────────────────────────────────────────────────────

describe('[ADR-0111 D1] SharingService.canManageShares', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
  });

  it('system context manages everything', async () => {
    const svc = new SharingService({ engine });
    expect(await svc.canManageShares('account', 'a1', { isSystem: true })).toBe(true);
  });

  it('the record owner manages their record', async () => {
    const svc = new SharingService({ engine });
    expect(await svc.canManageShares('account', 'a1', { userId: 'alice' })).toBe(true);
  });

  it('a non-owner without Modify All does NOT manage (fail closed, no security plugin)', async () => {
    const svc = new SharingService({ engine });
    expect(await svc.canManageShares('account', 'a1', { userId: 'mallory' })).toBe(false);
  });

  it('Modify All Data (security probe) manages a record it does not own', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({ hasWriteBypass: async () => true }),
    });
    expect(await svc.canManageShares('account', 'a1', { userId: 'admin' })).toBe(true);
  });

  it('a throwing probe fails CLOSED to deny', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({ hasWriteBypass: async () => { throw new Error('boom'); } }),
    });
    expect(await svc.canManageShares('account', 'a1', { userId: 'admin' })).toBe(false);
  });

  it('a missing record and a principal-less context both deny', async () => {
    const svc = new SharingService({ engine });
    expect(await svc.canManageShares('account', 'nope', { userId: 'alice' })).toBe(false);
    expect(await svc.canManageShares('account', 'a1', {})).toBe(false);
  });

  // ── [ADR-0111 D1 DEPTH] hierarchy-manager authority ──────────────────
  // a1 is owned by alice. bob is alice's manager (own_and_reports covers alice);
  // carol is an unrelated peer. The enterprise resolver is stubbed.
  //
  // [#5859] These two contexts come from the SEAM (`bootRequestContext`), not
  // from an object literal. The stubs below ignore the organization, so the
  // verdicts do not change — what changes is that the DEPTH branch is now
  // exercised with the context shape the runtime actually produces (an active
  // org included), instead of one no transport ever emits.
  it('a hierarchy manager whose write DEPTH covers the owner may manage the record', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => false,
        resolveWriteScope: async () => 'own_and_reports',
      }),
      hierarchyResolver: () => ({
        // bob manages alice; nobody else in bob's reports.
        resolveOwnerIds: async (ctx: any) => ctx.userId === 'bob' ? ['bob', 'alice'] : [ctx.userId],
      }),
    });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    expect(await svc.canManageShares('account', 'a1', bob)).toBe(true);
  });

  it('a peer with the same DEPTH scope but NOT covering the owner is denied', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => false,
        resolveWriteScope: async () => 'unit',
      }),
      hierarchyResolver: () => ({
        resolveOwnerIds: async (ctx: any) => [ctx.userId], // carol's unit owner-set excludes alice
      }),
    });
    const carol = await bootRequestContext({ userId: 'carol', activeOrganizationId: 'org_a' });
    expect(await svc.canManageShares('account', 'a1', carol)).toBe(false);
  });

  it("a probe reporting 'org' does NOT widen management (fail-open guard — only Modify All via hasWriteBypass grants org)", async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => false, // NOT a real Modify-All holder
        resolveWriteScope: async () => 'org', // the fail-open unmatched-object default
      }),
      // A resolver that would (wrongly) return everyone if consulted.
      hierarchyResolver: () => ({ resolveOwnerIds: async () => ['alice', 'bob', 'carol'] }),
    });
    expect(await svc.canManageShares('account', 'a1', { userId: 'stranger' })).toBe(false);
  });

  it("'own' scope adds nothing beyond the ownership check (non-owner denied)", async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => false,
        resolveWriteScope: async () => 'own',
      }),
      hierarchyResolver: () => ({ resolveOwnerIds: async (ctx: any) => [ctx.userId] }),
    });
    expect(await svc.canManageShares('account', 'a1', { userId: 'mallory' })).toBe(false);
  });

  it('DEPTH branch needs the enterprise resolver — a manager scope with no resolver falls back to owner-only', async () => {
    const svc = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => false,
        resolveWriteScope: async () => 'unit',
      }),
      // No hierarchyResolver → resolveOwnerScopeIds fails closed to [me], which
      // excludes alice, so bob cannot manage alice's record.
    });
    // [#5859] A seam context WITH an active organization, so the missing
    // resolver is unambiguously the only thing standing between bob and
    // alice's record.
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    expect(await svc.canManageShares('account', 'a1', bob)).toBe(false);
  });
});

describe('[ADR-0111 D1/D4/D5] the #3902 Mallory reproduction', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
  });

  it('① Mallory cannot revoke a share alice granted (was: 204, silent revoke)', async () => {
    const share = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'colleague', accessLevel: 'edit' },
      { userId: 'alice' },
    );
    await expect(
      svc.revoke(share.id, { userId: 'mallory' }, { object: 'account', recordId: 'a1' }),
    ).rejects.toThrow(/PERMISSION_DENIED/);
    expect(engine._tables.sys_record_share.length).toBe(1); // still there
    // alice (owner) still can — symmetric with grant.
    await svc.revoke(share.id, { userId: 'alice' }, { object: 'account', recordId: 'a1' });
    expect(engine._tables.sys_record_share.length).toBe(0);
  });

  it('② Mallory cannot enumerate the shares on alice\'s record (was: 200, full list)', async () => {
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'colleague' }, { userId: 'alice' });
    await expect(
      svc.listShares('account', 'a1', { userId: 'mallory' }),
    ).rejects.toThrow(/PERMISSION_DENIED/);
    // The owner keeps the list.
    expect((await svc.listShares('account', 'a1', { userId: 'alice' })).length).toBe(1);
  });

  it('③ Mallory cannot grant herself access (was: 201, row persisted with granted_by=mallory)', async () => {
    await expect(
      svc.grant(
        { object: 'account', recordId: 'a1', recipientId: 'mallory', accessLevel: 'edit' },
        { userId: 'mallory' },
      ),
    ).rejects.toThrow(/PERMISSION_DENIED/);
    expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
  });

  it('missing/invisible record reads as NOT_FOUND, not as a permission verdict', async () => {
    await expect(
      svc.listShares('account', 'ghost', { userId: 'mallory' }),
    ).rejects.toThrow(/NOT_FOUND/);
  });
});

describe('[ADR-0111 D4] revoke ownership + source validation', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      lead: LEAD_SCHEMA,
      sys_record_share: {},
    });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', owner_id: 'alice' }];
    engine._tables.lead = [{ id: 'l1', owner_id: 'alice' }];
  });

  it('a share id cannot be revoked through an unrelated record path (scope mismatch → NOT_FOUND)', async () => {
    const share = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob' },
      { userId: 'alice' },
    );
    await expect(
      svc.revoke(share.id, { userId: 'alice' }, { object: 'lead', recordId: 'l1' }),
    ).rejects.toThrow(/NOT_FOUND/);
    expect(engine._tables.sys_record_share.length).toBe(1);
  });

  it('a rule-materialised share refuses manual revoke (CONFLICT — the reconcile would resurrect it)', async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_rule', object_name: 'account', record_id: 'a1',
      recipient_type: 'user', recipient_id: 'bob', access_level: 'read',
      source: 'rule', source_id: 'srule_1',
    }];
    await expect(
      svc.revoke('shr_rule', { userId: 'alice' }, { object: 'account', recordId: 'a1' }),
    ).rejects.toThrow(/CONFLICT/);
    // The system path (rule reconciliation) still deletes by id.
    await svc.revoke('shr_rule', { isSystem: true });
    expect(engine._tables.sys_record_share.length).toBe(0);
  });

  it('a missing share id is NOT_FOUND for a user, a no-op for system', async () => {
    await expect(
      svc.revoke('shr_ghost', { userId: 'alice' }, { object: 'account', recordId: 'a1' }),
    ).rejects.toThrow(/NOT_FOUND/);
    await svc.revoke('shr_ghost', { isSystem: true }); // no throw
  });
});

describe('[ADR-0111 D7] no inert grants', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      whiteboard: CANON_PUBLIC_RW_SCHEMA,
      note: ORPHAN_SCHEMA,
      detail_item: {
        name: 'detail_item',
        sharingModel: 'controlled_by_parent',
        fields: { id: {}, owner_id: {} },
      },
      sys_record_share: {},
    });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', owner_id: 'alice' }];
    engine._tables.whiteboard = [{ id: 'w1', owner_id: 'alice' }];
    engine._tables.note = [{ id: 'n1' }];
    engine._tables.detail_item = [{ id: 'd1', owner_id: 'alice' }];
  });

  it('refuses non-user recipient types instead of persisting rows no gate reads', async () => {
    // Every non-`user` member of RecordShareRecipientType — no `as any`
    // needed since #4539 aligned the contract type to the storage select.
    for (const recipientType of ['group', 'position', 'unit_and_subordinates'] as const) {
      await expect(
        svc.grant(
          { object: 'account', recordId: 'a1', recipientId: 'g1', recipientType },
          { userId: 'alice' },
        ),
      ).rejects.toThrow(/VALIDATION_FAILED/);
    }
    expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
  });

  it("[ADR-0138 D8] refuses the retired 'guest' recipient with its prescription, never the sharing-rule route", async () => {
    // `guest` left RecordShareRecipientType, so only an untyped caller (a REST
    // body) can still send it. The grant's one error channel is the message
    // prefix (`rest-server.ts`'s `respondSharingError` maps it to a 400); the
    // pin asserts that prefix, the prescription, and that nothing was written.
    // A sharing rule cannot deliver a guest either, so a remedy naming a rule
    // route ("delivered via a sharing rule …") would misdirect the caller.
    const refusal = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'anyone', recipientType: 'guest' as never },
      { userId: 'alice' },
    ).then(() => null, (e: unknown) => e);
    expect(refusal).toBeInstanceOf(Error);
    const message = (refusal as Error).message;
    expect(message.startsWith("VALIDATION_FAILED: recipientType 'guest' was removed (ADR-0138 D8)")).toBe(true);
    expect(message).toMatch(/guest access flows through the guest position and share links \(ADR-0090 D11\)/);
    expect(message).toMatch(/Expose the record through a public form or a share link instead\.$/);
    expect(message).not.toMatch(/sharing rule/);
    expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
  });

  describe('[ADR-0111 D7] the refusal names the sharing-rule recipient that delivers each non-user value', () => {
    /** A select field's option values, in declared order. */
    const selectValues = (field: unknown): unknown[] =>
      ((field as { options?: unknown[] }).options ?? [])
        .map((o) => (typeof o === 'object' && o !== null ? (o as { value: unknown }).value : o));

    // The pin the guest case above sets for its own value, for every value the
    // generic refusal answers. A rule spells `group` as `team` (the ADR-0090 D3
    // rename, recorded by the ADR-0087 entry `sharing-rule-recipient-reconcile`);
    // the other two keep their own name.
    const RULE_ROUTES = {
      group: 'team',
      position: 'position',
      unit_and_subordinates: 'unit_and_subordinates',
    } as const;

    const refusalFor = async (recipientType: string): Promise<string> => {
      const refusal = await svc.grant(
        { object: 'account', recordId: 'a1', recipientId: 'g1', recipientType: recipientType as never },
        { userId: 'alice' },
      ).then(() => null, (e: unknown) => e);
      expect(refusal, `${recipientType} was granted`).toBeInstanceOf(Error);
      return (refusal as Error).message;
    };

    it('covers exactly the non-user values a record-share row declares, and routes each to a rule recipient', () => {
      // Read from both selects, so neither vocabulary moves without this table.
      expect(Object.keys(RULE_ROUTES)).toEqual(
        selectValues(SysRecordShare.fields.recipient_type).filter((v) => v !== 'user'),
      );
      const ruleRecipients = selectValues(SysSharingRule.fields.recipient_type);
      for (const rule of Object.values(RULE_ROUTES)) expect(ruleRecipients).toContain(rule);
      // The record-share spelling `group` is no rule recipient: naming it would
      // send the caller to a route that does not exist.
      expect(ruleRecipients).not.toContain('group');
    });

    for (const [recipientType, rule] of Object.entries(RULE_ROUTES)) {
      it(`${recipientType} → a sharing rule with recipient type '${rule}'`, async () => {
        const message = await refusalFor(recipientType);
        expect(message.startsWith(
          `VALIDATION_FAILED: recipientType must be 'user' (received "${recipientType}") — `
          + `a ${recipientType} recipient is delivered via a sharing rule with recipient type '${rule}'`,
        )).toBe(true);
        expect(message).toMatch(/\(ADR-0111 D7\)$/);
        expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
      });
    }

    it("group's remedy cites the rename and never names a `group` rule recipient", async () => {
      const message = await refusalFor('group');
      expect(message).toMatch(/recipient type 'team', its name since the ADR-0090 D3 rename \(ADR-0111 D7\)$/);
      expect(message).not.toMatch(/recipient type 'group'/);
      // The two values whose rule spelling is their own carry no rename clause.
      for (const unchanged of ['position', 'unit_and_subordinates']) {
        expect(await refusalFor(unchanged)).not.toMatch(/rename/);
      }
    });

    it('a value no record share declares is told so, and is named no route', async () => {
      // `team` is a RULE recipient an untyped caller (a REST body) may send here.
      // It is no record-share value, so no route is invented for it.
      const message = await refusalFor('team');
      expect(message).toBe(
        `VALIDATION_FAILED: recipientType must be 'user' (received "team") — `
        + '"team" is not a record-share recipient type (ADR-0111 D7)',
      );
      expect(message).not.toMatch(/delivered via/);
      expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
    });
  });

  it('refuses a grant on a public object (no gate would ever consult it)', async () => {
    await expect(
      svc.grant({ object: 'whiteboard', recordId: 'w1', recipientId: 'bob' }, { userId: 'alice' }),
    ).rejects.toThrow(/SHARING_NOT_ENABLED/);
  });

  it('refuses a grant on an owner-less object', async () => {
    await expect(
      svc.grant({ object: 'note', recordId: 'n1', recipientId: 'bob' }, { userId: 'alice' }),
    ).rejects.toThrow(/SHARING_NOT_ENABLED/);
  });

  it('refuses a grant on a controlled_by_parent detail (share the master instead)', async () => {
    await expect(
      svc.grant({ object: 'detail_item', recordId: 'd1', recipientId: 'bob' }, { userId: 'alice' }),
    ).rejects.toThrow(/SHARING_NOT_ENABLED.*master/);
  });

  it('refuses a grant on a bypass object', async () => {
    await expect(
      svc.grant({ object: 'sys_user', recordId: 'u1', recipientId: 'bob' }, { userId: 'alice' }),
    ).rejects.toThrow(/SHARING_NOT_ENABLED/);
  });

  it('a manual grant coexists with a rule-materialised row instead of clobbering it', async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_rule', object_name: 'account', record_id: 'a1',
      recipient_type: 'user', recipient_id: 'bob', access_level: 'read',
      source: 'rule', source_id: 'srule_1',
    }];
    const manual = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' },
      { userId: 'alice' },
    );
    expect(manual.id).not.toBe('shr_rule');
    expect(engine._tables.sys_record_share.length).toBe(2);
    const rule = engine._tables.sys_record_share.find(r => r.id === 'shr_rule');
    expect(rule?.source).toBe('rule'); // untouched
  });

  it('a second rule reaching the same user writes its own row; the first rule\'s row keeps its level and id', async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_rule', object_name: 'account', record_id: 'a1',
      recipient_type: 'user', recipient_id: 'bob', access_level: 'edit',
      source: 'rule', source_id: 'srule_1',
    }];
    const second = await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'read', source: 'rule', sourceId: 'srule_2' } as any,
      { isSystem: true } as any,
    );
    expect(second.id).not.toBe('shr_rule');
    const rows = engine._tables.sys_record_share.map(r => `${r.source_id}:${r.access_level}`).sort();
    expect(rows).toEqual(['srule_1:edit', 'srule_2:read']);

    // The same rule granting again upserts its own row, never the other's.
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit', source: 'rule', sourceId: 'srule_2' } as any,
      { isSystem: true } as any,
    );
    expect(engine._tables.sys_record_share.map(r => `${r.source_id}:${r.access_level}`).sort())
      .toEqual(['srule_1:edit', 'srule_2:edit']);
  });

  // A direct (non-system) grant that carries a `source` other than 'manual',
  // or any `sourceId`, is refused before the upsert is reached, so it has no
  // key to keep — pinned in "a direct grant is always a manual share" below.
});

describe('[ADR-0111 D7] a direct grant is always a manual share', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  let reads: number;
  const OWNER = { userId: 'alice' };
  const SYSTEM = { isSystem: true } as any;
  const base = { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'read' as const };
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', owner_id: 'alice' }];
    reads = 0;
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => { reads += 1; return find(object, options); };
  });

  const refused: Array<[string, Record<string, unknown>]> = [
    ["source 'rule' with a sourceId", { source: 'rule', sourceId: 'srule_1' }],
    ["source 'rule' alone", { source: 'rule' }],
    ["source 'team'", { source: 'team', sourceId: 'team_1' }],
    ["source 'inherited'", { source: 'inherited' }],
    ['an unknown source string', { source: 'bogus' }],
    ['an empty source string', { source: '' }],
    ['a sourceId with no source', { sourceId: 'srule_1' }],
    ["a sourceId with source 'manual'", { source: 'manual', sourceId: 'srule_1' }],
  ];

  for (const [label, extra] of refused) {
    it(`refuses a non-system caller's grant with ${label}: VALIDATION_FAILED, nothing read, no row`, async () => {
      await expect(svc.grant({ ...base, ...extra } as any, OWNER)).rejects.toThrow(/^VALIDATION_FAILED: /);
      expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
      // Refused ahead of the authorization pre-flight's record read and the
      // upsert's lookup: a refused caller pays nothing.
      expect(reads).toBe(0);
    });
  }

  it('refuses a caller without manage-shares rights the same way, before authorization reads anything', async () => {
    await expect(
      svc.grant({ ...base, source: 'rule', sourceId: 'srule_1' } as any, { userId: 'mallory' }),
    ).rejects.toThrow(/^VALIDATION_FAILED: /);
    expect(reads).toBe(0);
    expect(engine._tables.sys_record_share ?? []).toHaveLength(0);
  });

  it('CONTROL: no source grants a manual share', async () => {
    const r = await svc.grant(base, OWNER);
    expect(r.source).toBe('manual');
    expect(engine._tables.sys_record_share).toHaveLength(1);
    expect(engine._tables.sys_record_share[0]).toMatchObject({ source: 'manual', source_id: null });
  });

  it('CONTROL: a null source and a null sourceId read as absent and grant a manual share', async () => {
    const r = await svc.grant({ ...base, source: null, sourceId: null } as any, OWNER);
    expect(r.source).toBe('manual');
    expect(engine._tables.sys_record_share[0]).toMatchObject({ source: 'manual', source_id: null });
  });

  it("CONTROL: an explicit 'manual' source grants a manual share, and its revoke still works", async () => {
    const r = await svc.grant({ ...base, source: 'manual' }, OWNER);
    expect(engine._tables.sys_record_share[0]).toMatchObject({ source: 'manual', source_id: null });
    await svc.revoke(r.id, OWNER, { object: 'account', recordId: 'a1' });
    expect(engine._tables.sys_record_share).toHaveLength(0);
  });

  it('CONTROL: the system context still writes a rule share with its sourceId', async () => {
    const r = await svc.grant({ ...base, source: 'rule', sourceId: 'srule_1' }, SYSTEM);
    expect(r).toMatchObject({ source: 'rule', source_id: 'srule_1' });
    expect(engine._tables.sys_record_share).toHaveLength(1);
    expect(engine._tables.sys_record_share[0]).toMatchObject({ source: 'rule', source_id: 'srule_1' });
  });

  it('CONTROL: a non-system revoke of a system-written rule share is still CONFLICT', async () => {
    const r = await svc.grant({ ...base, source: 'rule', sourceId: 'srule_1' }, SYSTEM);
    await expect(
      svc.revoke(r.id, OWNER, { object: 'account', recordId: 'a1' }),
    ).rejects.toThrow(/^CONFLICT: /);
    expect(engine._tables.sys_record_share).toHaveLength(1);
  });
});

describe('[ADR-0111 D5] sys_record_share read self-scope (middleware)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    svc = new SharingService({ engine });
  });

  const findCtx = (context: any): any => ({
    object: 'sys_record_share',
    operation: 'find',
    ast: {},
    context,
  });

  it('a plain user is scoped to rows that NAME them (recipient or grantor)', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx = findCtx({ userId: 'mallory', systemPermissions: [] });
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({
      $or: [{ recipient_id: 'mallory' }, { granted_by: 'mallory' }],
    });
    // [ADR-0155 plan step 6] `where` only, as on the general read path.
    expect(ctx.ast.filter).toBeUndefined();
  });

  it('manage_sharing (and the legacy manage_platform_settings) keeps the tenant-wide list', async () => {
    const mw = buildSharingMiddleware(svc);
    for (const cap of ['manage_sharing', 'manage_platform_settings']) {
      const ctx = findCtx({ userId: 'admin', systemPermissions: [cap] });
      await mw(ctx, async () => {});
      expect(ctx.ast.where).toBeUndefined();
    }
  });

  it('a principal-less caller sees nothing (deny-all)', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx = findCtx({});
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({ id: '__deny_all__' });
    expect(ctx.ast.filter).toBeUndefined();
  });

  it('system context is untouched', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx = findCtx({ isSystem: true });
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toBeUndefined();
  });

  it('composes with a caller-provided filter instead of replacing it', async () => {
    const mw = buildSharingMiddleware(svc);
    const ctx: any = {
      object: 'sys_record_share',
      operation: 'find',
      ast: { where: { object_name: 'account' } },
      context: { userId: 'bob', systemPermissions: [] },
    };
    await mw(ctx, async () => {});
    expect(ctx.ast.where).toEqual({
      $and: [
        { object_name: 'account' },
        { $or: [{ recipient_id: 'bob' }, { granted_by: 'bob' }] },
      ],
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// [#5859 / #5852] The hierarchy resolver's tenancy authority.
//
// `HierarchyScopeContext.organizationId` is the AUTHORITATIVE tenancy field
// (#5858 / commit abeb3751f) and the only one an enterprise resolver scopes its owner
// query by. This producer used to fill it from `(context as any).organizationId`
// — a key NO transport ever sets — so every resolver ran unscoped and the whole
// DEPTH tenant isolation was inert: in #5852 an ordinary member of org_a
// `POST`ed a share onto a SIBLING organization's record and got 201.
//
// Every context below is produced by the seam (`bootRequestContext` →
// `resolveAuthzContext`, the one resolver both HTTP entry points delegate to).
// No test in this block names a tenancy field on a context — the org enters
// the way a real login carries it (`session.activeOrganizationId`) and the
// resolver decides which field it lands on. That is the whole point: the old
// unit tests hand-wrote `{ userId, organizationId }`, a shape the runtime never
// produces, which is exactly how this defect stayed green.
// ─────────────────────────────────────────────────────────────────────

describe('[#5859] resolveOwnerScopeIds fills the AUTHORITATIVE organization', () => {
  const MANAGER_PROBE = {
    hasWriteBypass: async () => false,
    resolveWriteScope: async () => 'unit_and_below' as const,
  };

  /**
   * A reference resolver shaped like the enterprise one: it scopes its owner
   * set by `context.organizationId` and — this is the measured #5852 shape —
   * runs the query UNSCOPED when it gets no organization, returning every user
   * it can see. Fixing the producer is what stops it ever being asked that way;
   * the resolver's own fail-closed duty (contract doc) is cloud#1148's half.
   */
  const ORG_MEMBERS: Record<string, string[]> = {
    org_a: ['alice', 'bob'],
    org_b: ['dana'],
  };
  function orgScopedResolver(seen: any[]) {
    return () => ({
      async resolveOwnerIds(ctx: any): Promise<string[]> {
        seen.push(ctx);
        if (ctx.organizationId == null) return Object.values(ORG_MEMBERS).flat();
        return ORG_MEMBERS[String(ctx.organizationId)] ?? [String(ctx.userId)];
      },
    });
  }

  /**
   * [ADR-0105 D1] The deployment posture, stated the way the `tenancy` service
   * states it. `single` = no organization wall (the pure single-tenant end of
   * the spectrum the ADR-0057 D1 proofs boot); `group` / `isolated` = a wall is
   * in force. Every fixture below says which deployment it is talking about,
   * because after #5859 the answer to "no active organization" depends on it.
   */
  const posture = (p: string) => () => ({ posture: p });

  let engine: ReturnType<typeof makeFakeEngine>;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    engine._tables.account = [
      { id: 'a1', name: 'Acme (org_a)', owner_id: 'alice' },
      { id: 'b1', name: 'Beta (org_b)', owner_id: 'dana' },
    ];
  });

  it('the seam carries the active org on ONE field, and it is not the authoritative one', async () => {
    const ctx = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    // Measured, not assumed: `resolveAuthzContext` resolves
    // `session.activeOrganizationId` onto `tenantId` (and `ExecutionContext`
    // documents it as exactly that). Nothing sets `organizationId` — so a
    // producer reading that key reads `undefined` on every real request, which
    // is the defect this issue closes.
    expect((ctx as any).tenantId).toBe('org_a');
    expect(Object.keys(ctx as any)).not.toContain('organizationId');
    expect((ctx as any).organizationId).toBeUndefined();
  });

  it('hands the resolver a NON-EMPTY organizationId equal to the caller active org', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      tenancy: posture('isolated'),
    });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });

    expect(await svc.canManageShares('account', 'a1', bob)).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0].organizationId).not.toBeNull();
    expect(seen[0].organizationId).toBe('org_a');
    expect(seen[0].userId).toBe('bob');
    // The @deprecated alias keeps carrying what it always carried — it is not
    // the authority, and the producer never substitutes one for the other.
    expect(seen[0].tenantId).toBe('org_a');
  });

  it('#5852 flip: a member cannot manage shares on a SIBLING organization record', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      tenancy: posture('group'),
    });
    const bob = await bootRequestContext({
      userId: 'bob',
      // A `group`-posture member of BOTH orgs, active in org_a — the #5852
      // posture. Membership is read reach; it is NOT hierarchy-scope reach.
      activeOrganizationId: 'org_a',
      memberships: [{ organization_id: 'org_a' }, { organization_id: 'org_b' }],
    });

    // Same org → the DEPTH branch still grants (no over-closing).
    expect(await svc.canManageShares('account', 'a1', bob)).toBe(true);
    // Sibling org → denied. Before the fix the resolver got no organization,
    // answered with every user it could see, dana was in the owner set, and the
    // real HTTP probe returned 201 on `POST /data/account/b1/shares`.
    expect(await svc.canManageShares('account', 'b1', bob)).toBe(false);
    expect(seen.every((c) => c.organizationId === 'org_a')).toBe(true);
  });

  it('write radius: cross-org edit / delete / bulk-write filter all stay closed', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      hierarchyResolver: orgScopedResolver(seen),
      tenancy: posture('group'),
      // NO securityService: no `modifyAllRecords` bypass, and no owner-only RLS
      // anywhere — the sharing service is the ONLY gate in this fixture, which
      // is the deployment shape #5852 named as unprotected (the probe app was
      // masked by a `member_default` owner_only_writes rule keyed on
      // `created_by`).
    });
    const base = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    // `__writeScope` is stamped by plugin-security's middleware onto a spread of
    // the request context (security-plugin.ts) — mirrored here exactly.
    const bob: any = { ...base, __writeScope: 'unit_and_below' };

    expect(await svc.canEdit('account', 'a1', bob)).toBe(true);   // alice, org_a
    expect(await svc.canEdit('account', 'b1', bob)).toBe(false);  // dana, org_b
    expect(await svc.canDelete('account', 'a1', bob)).toBe(true);
    expect(await svc.canDelete('account', 'b1', bob)).toBe(false);

    // The bulk path reads the same owner set — dana must not be in it.
    const filter: any = await svc.buildWriteFilter('account', bob, 'update');
    expect(filter).toEqual({ $or: [{ owner_id: { $in: ['alice', 'bob'] } }, editShareArm('account', 'bob')] });
  });

  // ── [ADR-0105 D1] The posture fork on "no active organization" ────────
  // Same caller, same absent org, two deployments, two answers — the same
  // fork Layer 0 already makes (`computeTenantLayer0Filter`: `single` inert,
  // walled postures deny). Both directions are pinned; neither is a default.

  it('single posture: no organization at all → DEPTH still widens, and the null is HONEST', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      // The pure single-tenant end of the spectrum — the shape the verify
      // harness boots deliberately (`autoDefaultOrganization: false`) and the
      // ADR-0057 D1 dogfood proofs run in. "No org" here is the one implicit
      // tenant, not "every org", so refusing would retire DEPTH for every
      // org-less deployment.
      tenancy: posture('single'),
    });
    const orgless = await bootRequestContext({ userId: 'bob', activeOrganizationId: null });
    expect((orgless as any).tenantId).toBeUndefined();

    expect(await svc.canManageShares('account', 'a1', orgless)).toBe(true);
    expect(seen).toHaveLength(1);
    // `string | null` per the contract: the producer STATES the absence rather
    // than omitting the key (omission is what let a resolver read `undefined`
    // and query unscoped without anyone noticing). What a resolver must then do
    // with that null is its own obligation — cloud#1148's half.
    expect(seen[0]).toHaveProperty('organizationId');
    expect(seen[0].organizationId).toBeNull();
  });

  it.each(['group', 'isolated'])(
    '%s posture: no active organization → the resolver is NOT consulted, loudly',
    async (p) => {
      const seen: any[] = [];
      const warn = vi.fn();
      const svc = new SharingService({
        engine,
        securityService: () => MANAGER_PROBE,
        hierarchyResolver: orgScopedResolver(seen),
        tenancy: posture(p),
        logger: { warn },
      });
      const orgless = await bootRequestContext({ userId: 'bob', activeOrganizationId: null });

      // A wall is in force and the caller carries no organization to scope by:
      // owner-only, never widened — and the resolver is not even asked, so an
      // out-of-tree implementation cannot answer for every org on its own.
      expect(await svc.canManageShares('account', 'a1', orgless)).toBe(false);
      expect(await svc.canEdit('account', 'b1', { ...(orgless as any), __writeScope: 'unit' })).toBe(false);
      expect(seen).toHaveLength(0);
      expect(warn).toHaveBeenCalled();
      const [message, meta] = warn.mock.calls[0];
      expect(String(message)).toContain('organization wall is in force');
      expect(String(message)).toContain('ADR-0095 D1 / ADR-0105 D1');
      expect(meta).toMatchObject({ userId: 'bob' });
    },
  );

  it('an UNRESOLVABLE posture is not evidence of `single` — it refuses too', async () => {
    const orgless = await bootRequestContext({ userId: 'bob', activeOrganizationId: null });
    const probes: Array<SharingServiceOptions['tenancy']> = [
      undefined,                                      // no `tenancy` wired at all
      () => null,                                     // service not registered
      () => { throw new Error('tenancy unavailable'); },
      () => ({ posture: 'not-a-posture' }),           // outside the vocabulary
    ];
    for (const tenancy of probes) {
      const seen: any[] = [];
      const svc = new SharingService({
        engine,
        securityService: () => MANAGER_PROBE,
        hierarchyResolver: orgScopedResolver(seen),
        tenancy,
      });
      expect(await svc.canManageShares('account', 'a1', orgless)).toBe(false);
      expect(seen).toHaveLength(0);
    }
  });

  it('the legacy `isolationActive: false` shape still states "no wall" (single)', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      // Pre-ADR-0105 `tenancy` shape — a POSITIVE statement that no wall is
      // enforced, unlike a missing/unknown posture.
      tenancy: () => ({ isolationActive: false }),
    });
    const orgless = await bootRequestContext({ userId: 'bob', activeOrganizationId: null });
    expect(await svc.canManageShares('account', 'a1', orgless)).toBe(true);
    expect(seen).toHaveLength(1);
  });

  it('fail closed: a THROWING resolver falls back to owner-only and SAYS so', async () => {
    const warn = vi.fn();
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: () => ({
        async resolveOwnerIds(): Promise<string[]> { throw new Error('resolver exploded'); },
      }),
      tenancy: posture('isolated'),
      logger: { warn },
    });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    // Unchanged verdict (owner-only), newly AUDIBLE: a swallowed resolver
    // failure and "the hierarchy legitimately covers nobody else" used to look
    // identical from outside, which is a large part of why #5852 went unseen.
    expect(await svc.canManageShares('account', 'a1', bob)).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0][1]).toMatchObject({ organizationId: 'org_a', error: 'resolver exploded' });
  });

  it('a blank organization normalizes to null rather than travelling as a junk id', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      tenancy: posture('single'),
    });
    const blank = await bootRequestContext({ userId: 'bob', activeOrganizationId: '   ' });
    await svc.canManageShares('account', 'a1', blank);
    expect(seen).toHaveLength(1);
    // A whitespace org is not an organization: it must not reach a resolver as
    // a literal that silently matches no rows and reads as "scoped" in a log.
    expect(seen[0].organizationId).toBeNull();
  });

  it('a blank organization is ALSO an absent one under a wall (same normalization, refusing side)', async () => {
    const seen: any[] = [];
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: orgScopedResolver(seen),
      tenancy: posture('isolated'),
    });
    const blank = await bootRequestContext({ userId: 'bob', activeOrganizationId: '   ' });
    expect(await svc.canManageShares('account', 'a1', blank)).toBe(false);
    expect(seen).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────
// [#6428] Tri-state write verdicts (#5492 ruling B, step 1).
//
// `canEdit` answered ONE `true` for two different facts — "I permit this
// write" and "record sharing does not enforce on this row at all". #5492's E2
// experiment delegated a pre-image write gate to it and measured the cost: on
// an object with NO `owner_id` column, an ordinary member's cross-creator
// UPDATE came back `ok: true` where `main` answers 403, because the platform's
// `created_by` ownership floor is that object's only row-level write gate and
// an abstaining `true` overrode it.
//
// `checkEdit` / `checkDelete` separate the two; `canEdit` / `canDelete` stay
// exactly as they were (`verdict !== 'deny'`), which the parity block below
// pins branch by branch so a two-state caller cannot drift under this change.
// ─────────────────────────────────────────────────────────────────────

describe('[#6428] SharingService.checkEdit / checkDelete — allow / abstain / deny', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;

  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,            // private + owner_id  → sharing enforces
      whiteboard: CANON_PUBLIC_RW_SCHEMA, // public_read_write   → sharing does not
      note: ORPHAN_SCHEMA,                // private, NO owner_id → the E2 shape
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
    engine._tables.whiteboard = [{ id: 'w1', name: 'Board', owner_id: 'alice' }];
    engine._tables.note = [{ id: 'n1', body: 'an object with no owner column' }];
  });

  it('allow — the record owner, on both verbs', async () => {
    expect(await svc.checkEdit('account', 'a1', { userId: 'alice' })).toBe('allow');
    expect(await svc.checkDelete('account', 'a1', { userId: 'alice' })).toBe('allow');
  });

  it('deny — a stranger on a sharing-enforced object', async () => {
    expect(await svc.checkEdit('account', 'a1', { userId: 'bob' })).toBe('deny');
    expect(await svc.checkDelete('account', 'a1', { userId: 'bob' })).toBe('deny');
  });

  it('deny — a principal-less context (no userId is not "no opinion")', async () => {
    expect(await svc.checkEdit('account', 'a1', {})).toBe('deny');
    expect(await svc.checkDelete('account', 'a1', {})).toBe('deny');
  });

  it('deny — a read-level share', async () => {
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'read' },
      { isSystem: true },
    );
    expect(await svc.checkEdit('account', 'a1', { userId: 'bob' })).toBe('deny');
  });

  it('[ADR-0111 D3] an edit share is allow on update and DENY on delete — the verb boundary survives the tri-state', async () => {
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' },
      { isSystem: true },
    );
    expect(await svc.checkEdit('account', 'a1', { userId: 'bob' })).toBe('allow');
    // NOT `abstain`: the delete gate has a real opinion here and it is "no".
    // An abstain would hand the row to a caller's fallback and let an edit
    // share leak the delete verb through the back door.
    expect(await svc.checkDelete('account', 'a1', { userId: 'bob' })).toBe('deny');
  });

  it('[#5492 E2] abstain — an object with NO owner_id column, where the boolean said `true`', async () => {
    // THE pin this card exists for. The verdict is "I do not enforce here",
    // so #5492 step 2 can keep the platform `created_by` floor in force…
    expect(await svc.checkEdit('note', 'n1', { userId: 'bob' })).toBe('abstain');
    expect(await svc.checkDelete('note', 'n1', { userId: 'bob' })).toBe('abstain');
    // …while the two-state projection every current caller reads is unchanged.
    expect(await svc.canEdit('note', 'n1', { userId: 'bob' })).toBe(true);
    expect(await svc.canDelete('note', 'n1', { userId: 'bob' })).toBe(true);
  });

  it('abstain — a public object, and an object this engine has no schema for', async () => {
    expect(await svc.checkEdit('whiteboard', 'w1', { userId: 'bob' })).toBe('abstain');
    expect(await svc.checkEdit('ghost', 'g1', { userId: 'bob' })).toBe('abstain');
    expect(await svc.checkDelete('ghost', 'g1', { userId: 'bob' })).toBe('abstain');
  });

  it('[ruling of record 7288570890] DELETE on an owned public_read_write object does not abstain: ownership answers it', async () => {
    expect(await svc.checkDelete('whiteboard', 'w1', { userId: 'bob' })).toBe('deny');
  });

  it('the two bypass reasons split: a system context ALLOWS, a bypass-listed object ABSTAINS', async () => {
    // Merging these was the ambiguity in miniature. A platform-internal writer
    // is positively permitted; `sys_user` is merely not sharing-enforced, and
    // saying `allow` there would invite a composing caller to skip the gate
    // that actually guards those tables.
    expect(await svc.checkEdit('account', 'a1', { isSystem: true })).toBe('allow');
    expect(await svc.checkDelete('account', 'a1', { isSystem: true })).toBe('allow');
    expect(await svc.checkEdit('sys_user', 'u1', { userId: 'bob' })).toBe('abstain');
    expect(await svc.checkDelete('sys_user', 'u1', { userId: 'bob' })).toBe('abstain');
  });

  it('[#4647] allow — Modify All Data, still asked LAST', async () => {
    let probeCalls = 0;
    const withBypass = new SharingService({
      engine,
      securityService: () => ({
        hasWriteBypass: async () => { probeCalls++; return true; },
      }),
    });
    expect(await withBypass.checkEdit('account', 'a1', { userId: 'bob' })).toBe('allow');
    expect(await withBypass.checkDelete('account', 'a1', { userId: 'bob' })).toBe('allow');
    expect(probeCalls).toBe(2);
    // The owner never pays for the probe: ownership answers first.
    probeCalls = 0;
    expect(await withBypass.checkEdit('account', 'a1', { userId: 'alice' })).toBe('allow');
    expect(probeCalls).toBe(0);
  });
});

describe('[#6428] fail-closed: an unresolvable verdict is DENY, never abstain', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let logged: any[];
  let svc: SharingService;

  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    logged = [];
    svc = new SharingService({
      engine,
      // [#10556 (c)] `warn` is a REQUIRED member of this options type as of the
      // #9754 repair, so an `{ error }`-only spy no longer satisfies it. Both
      // channels land in the SAME `logged` array deliberately, and that is
      // coverage rather than a formality: #9754's whole rule is that a
      // fail-closed report DEGRADES to `warn` when `error` is absent, so a
      // double capturing only `error` is one that would not notice the
      // degradation this test exists to assert on.
      logger: {
        error: (...args: any[]) => { logged.push(args); },
        warn: (...args: any[]) => { logged.push(args); },
      },
    });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
  });

  it('a throwing ownership lookup denies — and says so in the log', async () => {
    // Non-vacuity: this caller is ALLOWED while the engine works.
    expect(await svc.checkEdit('account', 'a1', { userId: 'alice' })).toBe('allow');

    engine.find = async () => { throw new Error('engine down'); };

    // `abstain` here would be the fail-open: it tells a composing caller
    // "nobody objects", on a row this service is supposed to be guarding.
    expect(await svc.checkEdit('account', 'a1', { userId: 'alice' })).toBe('deny');
    expect(await svc.checkDelete('account', 'a1', { userId: 'alice' })).toBe('deny');
    // The boolean projection converges with it: a denial, not a thrown 500.
    expect(await svc.canEdit('account', 'a1', { userId: 'alice' })).toBe(false);
    expect(await svc.canDelete('account', 'a1', { userId: 'alice' })).toBe(false);

    expect(logged.length).toBeGreaterThan(0);
    expect(String(logged[0][0])).toContain('fail-closed');
    expect(String(logged[0][0])).toContain('an abstention would hand the row to the other write authorities');
  });

  it('a throwing SHARE lookup denies too — the whole evaluation is covered, not just the first query', async () => {
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' },
      { isSystem: true },
    );
    // Non-vacuity: the share is what makes this caller `allow`…
    expect(await svc.checkEdit('account', 'a1', { userId: 'bob' })).toBe('allow');

    const realFind = engine.find.bind(engine);
    engine.find = async (object: string, options?: any) => {
      if (object === 'sys_record_share') throw new Error('share table unavailable');
      return realFind(object, options);
    };

    // …so losing exactly that lookup must refuse, never fall back to "I have
    // no opinion about a row I was gating a second ago".
    expect(await svc.checkEdit('account', 'a1', { userId: 'bob' })).toBe('deny');
  });
});

describe('[#6428] the boolean projection does not drift (compatibility clause)', () => {
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;

  beforeEach(async () => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      whiteboard: CANON_PUBLIC_RW_SCHEMA,
      note: ORPHAN_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
    engine._tables.whiteboard = [{ id: 'w1', name: 'Board', owner_id: 'alice' }];
    engine._tables.note = [{ id: 'n1', body: 'no owner column' }];
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'carol', accessLevel: 'edit' },
      { isSystem: true },
    );
  });

  // Every branch of both gates, with the boolean answer `main` gives today.
  // `resolveSharingCanEdit` (plugin-security :3484) and the `sys_attachment`
  // parent gate read exactly this column, so a single flipped cell here is a
  // silent enforcement change in packages this PR does not touch.
  const CASES: Array<{
    what: string;
    object: string;
    id: string;
    ctx: any;
    edit: boolean;
    del: boolean;
  }> = [
    { what: 'owner', object: 'account', id: 'a1', ctx: { userId: 'alice' }, edit: true, del: true },
    { what: 'stranger', object: 'account', id: 'a1', ctx: { userId: 'bob' }, edit: false, del: false },
    { what: 'edit-share holder', object: 'account', id: 'a1', ctx: { userId: 'carol' }, edit: true, del: false },
    { what: 'no principal', object: 'account', id: 'a1', ctx: {}, edit: false, del: false },
    { what: 'system context', object: 'account', id: 'a1', ctx: { isSystem: true }, edit: true, del: true },
    // [Ruling of record 7288570890] An owned `public_read_write` object opens
    // edit, and its delete follows the owner: the one cell that moved.
    { what: 'public object, not the owner', object: 'whiteboard', id: 'w1', ctx: { userId: 'bob' }, edit: true, del: false },
    { what: 'public object, the owner', object: 'whiteboard', id: 'w1', ctx: { userId: 'alice' }, edit: true, del: true },
    { what: 'no owner column', object: 'note', id: 'n1', ctx: { userId: 'bob' }, edit: true, del: true },
    { what: 'unknown object', object: 'ghost', id: 'g1', ctx: { userId: 'bob' }, edit: true, del: true },
    { what: 'bypass-listed object', object: 'sys_user', id: 'u1', ctx: { userId: 'bob' }, edit: true, del: true },
  ];

  it('canEdit / canDelete are `verdict !== deny` on every branch, and unchanged from the two-state era', async () => {
    for (const c of CASES) {
      const editVerdict = await svc.checkEdit(c.object, c.id, c.ctx);
      const deleteVerdict = await svc.checkDelete(c.object, c.id, c.ctx);
      expect(await svc.canEdit(c.object, c.id, c.ctx), `canEdit — ${c.what}`).toBe(c.edit);
      expect(await svc.canDelete(c.object, c.id, c.ctx), `canDelete — ${c.what}`).toBe(c.del);
      expect(editVerdict !== 'deny', `projection parity, canEdit — ${c.what}`).toBe(c.edit);
      expect(deleteVerdict !== 'deny', `projection parity, canDelete — ${c.what}`).toBe(c.del);
    }
  });

  it('the abstain set is exactly where the boolean `true` carried no permission', async () => {
    // Anti-vacuity for the table above: three of its `true` cells are abstains,
    // not allows — which is the whole content of this change. If a later edit
    // made these `allow`, the parity test would stay green and the fail-open
    // would be back.
    for (const [object, id] of [['whiteboard', 'w1'], ['note', 'n1'], ['ghost', 'g1'], ['sys_user', 'u1']]) {
      expect(await svc.checkEdit(object, id, { userId: 'bob' }), `${object} must abstain`).toBe('abstain');
    }
    // …and the ones that are real permissions stay `allow`.
    expect(await svc.checkEdit('account', 'a1', { userId: 'alice' })).toBe('allow');
    expect(await svc.checkEdit('account', 'a1', { isSystem: true })).toBe('allow');
  });
});

// ─────────────────────────────────────────────────────────────────────

describe('[#13551 → ADR-0155] the scopes read no grant row: a nullish `record_id` is the evaluator\'s to drop', () => {
  // #13551 repaired the guard in front of the id list both scopes used to
  // bind: a row with a nullish `record_id` contributed no member. From the
  // switch on there is no list to guard. Both scopes carry the share-grant
  // leaf, which this service builds without reading `sys_record_share` at all,
  // and the guard moved into the leaf's fixed inner read, which every
  // evaluator runs (`record_id IS NOT NULL AND record_id <> ''` on SQL,
  // pinned per dialect in driver-sql; and against a real SQLite table in
  // `shared-record-ids-switch.test.ts`, where a corrupt row admits nothing).
  //
  // The rows are seeded straight into the fake table on purpose: `grant()`
  // refuses a nullish `recordId` at the front door, so writing the row
  // directly is the only way to stand up the already-corrupt state.
  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;

  const shareRow = (record_id: unknown) => ({
    id: `shr_${String(record_id)}`,
    object_name: 'account',
    record_id,
    recipient_type: 'user',
    recipient_id: 'alice',
    access_level: 'edit', // in WRITE_ACCESS_LEVELS, so the write form denotes it too
  });

  beforeEach(() => {
    engine = makeFakeEngine({
      account: ACCOUNT_SCHEMA,
      sys_record_share: { name: 'sys_record_share' },
    });
    svc = new SharingService({ engine });
  });

  it('corrupt, numeric, ordinary or no grant rows: both scopes are the same leaf, built without reading a row', async () => {
    const tables = [
      [],
      [shareRow('a1'), shareRow(null), shareRow(undefined)],
      [shareRow(null), shareRow(undefined)],
      [shareRow(42), shareRow(''), shareRow('a1')],
    ];
    for (const rows of tables) {
      engine._tables.sys_record_share = rows;
      expect(await svc.buildReadFilter('account', { userId: 'alice' }))
        .toEqual({ $or: [{ owner_id: 'alice' }, shareArm('account', 'alice')] });
      expect(await svc.buildWriteFilter('account', { userId: 'alice' }, 'update'))
        .toEqual({ $or: [{ owner_id: 'alice' }, editShareArm('account', 'alice')] });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────
// [commit 3f64fe6c6] Every sys_record_share write carries organization_id
// ─────────────────────────────────────────────────────────────────────
//
// Ruled 2026-09-02 (decision batch #11 item 3, A adopted): a rule-materialised
// grant carries the granting RULE's organization, a direct grant the shared
// RECORD's. Pinned here against the service's own engine double, one direction
// per case, with the precedence stated where two answers exist.
describe('[#14484] grant stamps organization_id on both halves of the upsert', () => {
  const ORG_RECORD = 'org_record';
  const ORG_CALLER = 'org_caller';
  const ORG_RULE = 'org_rule';

  /** An org-walled business object — the injected `organization_id` column is declared. */
  const DEAL_SCHEMA = {
    name: 'deal',
    sharingModel: 'private',
    fields: { id: {}, name: {}, owner_id: {}, organization_id: {} },
  };

  let engine: ReturnType<typeof makeFakeEngine>;
  let svc: SharingService;
  beforeEach(() => {
    engine = makeFakeEngine({ deal: DEAL_SCHEMA, account: ACCOUNT_SCHEMA, sys_record_share: {} });
    svc = new SharingService({ engine });
    engine._tables.deal = [{ id: 'd1', name: 'Big deal', owner_id: 'admin', organization_id: ORG_RECORD }];
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'admin' }];
  });

  it("a DIRECT grant carries the RECORD's organization — not the caller's active one", async () => {
    // The caller acts from ORG_CALLER; the record lives in ORG_RECORD. Under a
    // `single` posture holding several organizations both are real, and the
    // ruling names the record's.
    await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob' },
      { userId: 'admin', tenantId: ORG_CALLER } as any,
    );
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_RECORD);
  });

  it('the organization rides the WRITE CONTEXT too — the #8844 `{ isSystem, tenantId }` shape', async () => {
    const insert = vi.spyOn(engine, 'insert');
    await svc.grant({ object: 'deal', recordId: 'd1', recipientId: 'bob' }, { userId: 'admin' } as any);
    expect(insert).toHaveBeenCalledTimes(1);
    // The double's `insert(object, data)` is 2-ary; the service passes the
    // options bag as a third argument, which is what this pin reads.
    const options = (insert.mock.calls[0] as unknown[])[2] as any;
    expect(options.context).toMatchObject({ isSystem: true, tenantId: ORG_RECORD });
  });

  it("a record on an object with NO tenant column falls back to the acting session's organization", async () => {
    // `account` declares no `organization_id`; the acting organization is a
    // fact of the write (the `sys_approval_request` writer's ruled fallback).
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob' },
      { userId: 'admin', tenantId: ORG_CALLER } as any,
    );
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_CALLER);
  });

  it('nothing to derive from ⇒ an EXPLICIT null on the row, for the engine\'s #8844 rule to decide', async () => {
    const insert = vi.spyOn(engine, 'insert');
    await svc.grant({ object: 'account', recordId: 'a1', recipientId: 'bob' }, { userId: 'admin' } as any);
    const row = engine._tables.sys_record_share[0];
    expect(row).toHaveProperty('organization_id', null);
    // …and no tenant is threaded on the context either: `undefined`, which the
    // engine reads as "not carried" — never `''` or `'null'`.
    expect(((insert.mock.calls[0] as unknown[])[2] as any).context.tenantId).toBeUndefined();
  });

  it("a SYSTEM caller carrying an organization (the rule evaluator's criteriaContext) wins over the record's", async () => {
    // `SharingRuleService.reconcile` passes `{ ...SYSTEM_CTX, tenantId: rule.organization_id }`.
    // The record lives in ORG_RECORD; the grant belongs to the RULE.
    await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob', source: 'rule', sourceId: 'rule_1' },
      { isSystem: true, tenantId: ORG_RULE } as any,
    );
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_RULE);
  });

  it("a SYSTEM caller carrying NO organization (a platform-global rule) derives the record's", async () => {
    await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob', source: 'rule', sourceId: 'rule_global' },
      { isSystem: true } as any,
    );
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_RECORD);
  });

  it('the UPDATE half stamps a pre-repair NULL row in place, and threads the organization on its context', async () => {
    // A row written before the writer was repaired: same upsert key, no organization.
    engine._tables.sys_record_share = [{
      id: 'shr_legacy', object_name: 'deal', record_id: 'd1', recipient_type: 'user', recipient_id: 'bob',
      access_level: 'read', source: 'manual', organization_id: null, created_at: '2026-01-01T00:00:00Z',
    }];
    const update = vi.spyOn(engine, 'update');
    const r = await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob', accessLevel: 'edit' },
      { userId: 'admin' } as any,
    );
    expect(r.id).toBe('shr_legacy');
    expect(engine._tables.sys_record_share).toHaveLength(1);
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_RECORD);
    expect((update.mock.calls[0]![2] as any).context).toMatchObject({ isSystem: true, tenantId: ORG_RECORD });
  });

  it('an update that resolves NOTHING leaves the stored organization alone (never clears a backfilled value)', async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_kept', object_name: 'account', record_id: 'a1', recipient_type: 'user', recipient_id: 'bob',
      access_level: 'read', source: 'manual', organization_id: 'org_backfilled', created_at: '2026-01-01T00:00:00Z',
    }];
    const update = vi.spyOn(engine, 'update');
    await svc.grant(
      { object: 'account', recordId: 'a1', recipientId: 'bob', accessLevel: 'edit' },
      { userId: 'admin' } as any,
    );
    const patch = update.mock.calls[0]![1] as any;
    expect(patch).not.toHaveProperty('organization_id');
    expect(engine._tables.sys_record_share[0].organization_id).toBe('org_backfilled');
  });

  /**
   * Fail ONLY the organization read (the one projected to the tenant column);
   * the management pre-flight's owner read (`['id', 'owner_id']`) keeps
   * working, so the grant reaches the stamp instead of being refused before it.
   */
  function failOrganizationRead(): void {
    const originalFind = engine.find.bind(engine);
    vi.spyOn(engine, 'find').mockImplementation(async (object: string, options?: any) => {
      if (object === 'deal' && Array.isArray(options?.fields) && options.fields.includes('organization_id')) {
        throw new Error('simulated driver outage');
      }
      return originalFind(object, options);
    });
  }

  it('a record read that FAILS is logged and leaves the grant to the engine — never a stamped guess', async () => {
    const warn = vi.fn();
    svc = new SharingService({ engine, logger: { warn } });
    failOrganizationRead();
    await svc.grant({ object: 'deal', recordId: 'd1', recipientId: 'bob' }, { userId: 'admin' } as any);
    expect(engine._tables.sys_record_share[0]).toHaveProperty('organization_id', null);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/could not read the shared record's organization/);
  });

  // ── The with-session-organization variant (2026-09-02 contract review, BLOCKING 1) ──
  //
  // The record lives in ORG_RECORD; the caller acts from ORG_CALLER — a
  // `single` install holding several organizations, or a `group` member
  // active in a sibling — and the read that would say ORG_RECORD failed.
  // Before the fix a failed read and "no organization" were the same `null`,
  // so the direct path fell through to the session's organization and the
  // row was written into ORG_CALLER: invisible to ORG_RECORD under a
  // tenant-scoped read, visible to the sibling, and not NULL, so the backfill
  // (`WHERE organization_id IS NULL`) could never repair it.

  it("a record read that FAILS with a session organization present does NOT stamp the session's — unknown is not absent", async () => {
    const warn = vi.fn();
    svc = new SharingService({ engine, logger: { warn } });
    const insert = vi.spyOn(engine, 'insert');
    failOrganizationRead();
    await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob' },
      { userId: 'admin', tenantId: ORG_CALLER } as any,
    );
    const row = engine._tables.sys_record_share[0];
    expect(row).toHaveProperty('organization_id', null);
    expect(row.organization_id).not.toBe(ORG_CALLER);
    // …and nothing is threaded on the write context either: the engine's
    // ruled derive-or-refuse decides the row, not the session.
    expect(((insert.mock.calls[0] as unknown[])[2] as any).context.tenantId).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    // The warn says what was NOT done, which is the one thing its reader needs.
    expect(String(warn.mock.calls[0]![0])).toMatch(/acting session's organization is NOT substituted/);
  });

  it("the UPDATE half on a failed read leaves the stored organization alone — never overwritten with the session's", async () => {
    engine._tables.sys_record_share = [{
      id: 'shr_stamped', object_name: 'deal', record_id: 'd1', recipient_type: 'user', recipient_id: 'bob',
      access_level: 'read', source: 'manual', organization_id: ORG_RECORD, created_at: '2026-01-01T00:00:00Z',
    }];
    svc = new SharingService({ engine, logger: { warn: vi.fn() } });
    const update = vi.spyOn(engine, 'update');
    failOrganizationRead();
    await svc.grant(
      { object: 'deal', recordId: 'd1', recipientId: 'bob', accessLevel: 'edit' },
      { userId: 'admin', tenantId: ORG_CALLER } as any,
    );
    const patch = update.mock.calls[0]![1] as any;
    expect(patch).not.toHaveProperty('organization_id');
    expect((update.mock.calls[0]![2] as any).context.tenantId).toBeUndefined();
    expect(engine._tables.sys_record_share[0]).toMatchObject({ organization_id: ORG_RECORD, access_level: 'edit' });
  });

  it("CONTROL: a record that carries NO organization (a real row, empty column — not a failed read) still falls back to the session's", async () => {
    // `none` and `read-failed` are the two facts the fix keeps apart; this is
    // the half that must NOT move. `d_orgless` is a live row on the walled
    // object whose organization column is simply empty.
    engine._tables.deal.push({ id: 'd_orgless', name: 'Orgless', owner_id: 'admin', organization_id: null });
    await svc.grant(
      { object: 'deal', recordId: 'd_orgless', recipientId: 'bob' },
      { userId: 'admin', tenantId: ORG_CALLER } as any,
    );
    expect(engine._tables.sys_record_share[0].organization_id).toBe(ORG_CALLER);
  });
});

describe('[ADR-0057] a missing hierarchy-scope resolver is said once per boot', () => {
  const MANAGER_PROBE = {
    hasWriteBypass: async () => false,
    resolveWriteScope: async () => 'unit_and_below' as const,
  };
  const notices = (warn: ReturnType<typeof vi.fn>) =>
    warn.mock.calls.filter((c) => c[0] === HIERARCHY_RESOLVER_ABSENT_NOTICE);

  let engine: ReturnType<typeof makeFakeEngine>;
  beforeEach(() => {
    engine = makeFakeEngine({ account: ACCOUNT_SCHEMA, sys_record_share: {} });
    engine._tables.account = [{ id: 'a1', name: 'Acme', owner_id: 'alice' }];
  });

  it('the notice names the capability, its registry provider and the owner-only consequence', () => {
    expect(HIERARCHY_RESOLVER_ABSENT_NOTICE).toContain('"hierarchy-security"');
    expect(HIERARCHY_RESOLVER_ABSENT_NOTICE).toContain('@objectstack/security-enterprise');
    expect(HIERARCHY_RESOLVER_ABSENT_NOTICE).toContain('owner-only');
    // `os validate` / `os verify` / `os serve` quote these opening words
    // (`ENTERPRISE_ABSENCE_RUNTIME_NOTICE` in the CLI's capability-preflight).
    expect(HIERARCHY_RESOLVER_ABSENT_NOTICE.startsWith('[sharing] hierarchy scope NOT widened')).toBe(true);
  });

  it('a hierarchy scope with no resolver warns ONCE across two calls, and still answers owner-only', async () => {
    const warn = vi.fn();
    const svc = new SharingService({ engine, securityService: () => MANAGER_PROBE, logger: { warn } });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    const resolve = (s: any) => (svc as any).resolveOwnerScopeIds(bob, s);

    expect(await resolve('unit_and_below')).toEqual(['bob']);
    expect(await resolve('own_and_reports')).toEqual(['bob']);
    // Through a public gate too: the verdict is the owner-only one.
    expect(await svc.canManageShares('account', 'a1', bob)).toBe(false);

    expect(notices(warn)).toHaveLength(1);
    expect(notices(warn)[0][1]).toMatchObject({
      capability: 'hierarchy-security',
      provider: '@objectstack/security-enterprise',
      scope: 'unit_and_below',
    });
  });

  it('a fresh service instance (a new boot) says it again', async () => {
    const warn = vi.fn();
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    for (let boot = 0; boot < 2; boot++) {
      const svc = new SharingService({ engine, logger: { warn } });
      expect(await (svc as any).resolveOwnerScopeIds(bob, 'unit')).toEqual(['bob']);
    }
    expect(notices(warn)).toHaveLength(2);
  });

  it('CONTROL: non-hierarchy scopes take no fallback and log nothing', async () => {
    const warn = vi.fn();
    const svc = new SharingService({ engine, logger: { warn } });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    for (const scope of [undefined, 'own', 'org'] as const) {
      expect(await (svc as any).resolveOwnerScopeIds(bob, scope)).toEqual(['bob']);
    }
    expect(await svc.canManageShares('account', 'a1', { userId: 'alice' })).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('CONTROL: a registered resolver takes no fallback and logs nothing', async () => {
    const warn = vi.fn();
    const svc = new SharingService({
      engine,
      securityService: () => MANAGER_PROBE,
      hierarchyResolver: () => ({ resolveOwnerIds: async () => ['bob', 'alice'] }),
      tenancy: () => ({ posture: 'single' }),
      logger: { warn },
    });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    expect(await (svc as any).resolveOwnerScopeIds(bob, 'unit_and_below')).toEqual(['bob', 'alice']);
    expect(notices(warn)).toHaveLength(0);
  });

  it('a throwing logger neither fails the gate nor throws again', async () => {
    const warn = vi.fn(() => { throw new Error('sink down'); });
    const svc = new SharingService({ engine, logger: { warn } });
    const bob = await bootRequestContext({ userId: 'bob', activeOrganizationId: 'org_a' });
    expect(await (svc as any).resolveOwnerScopeIds(bob, 'unit')).toEqual(['bob']);
    expect(await (svc as any).resolveOwnerScopeIds(bob, 'unit')).toEqual(['bob']);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// ─────────────────────────────────────────────────────────────────────
// [#35934] The set form of the write verdict
// ─────────────────────────────────────────────────────────────────────

/**
 * A double of the engine for the set-form pins: rows indexed by id, so a
 * `where` on `id` (a scalar or an `$in` list) is a lookup and 10,000 records
 * stay cheap; every other key is an equality or an `$in` list. It counts the
 * reads per object and can be told to throw on a read that names a poisoned id.
 */
function makeVerdictEngine(schemas: Record<string, any>, inert: ReadonlySet<string>) {
  const tables: Record<string, Map<string, Record<string, unknown>>> = {};
  const shares: Record<string, unknown>[] = [];
  const reads: Record<string, number> = {};
  const poisoned = new Set<string>();
  /** A scalar as a row key; anything else is no key at all. */
  const keyOf = (value: unknown): string | null =>
    typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' ? String(value) : null;
  const listOf = (wanted: unknown): string[] => {
    const members = wanted != null && typeof wanted === 'object' ? (wanted as { $in?: unknown }).$in : [wanted];
    return Array.isArray(members) ? members.map(keyOf).filter((k): k is string => k !== null) : [];
  };
  /**
   * Each `$in` list as a Set, built once per list rather than once per row it is tested
   * against: a read costs the rows it scans plus the ids it names, never rows x ids.
   */
  const inSets = new WeakMap<object, ReadonlySet<string>>();
  const valueMatches = (actual: unknown, wanted: unknown): boolean => {
    if (wanted != null && typeof wanted === 'object') {
      let members = inSets.get(wanted);
      if (members === undefined) {
        members = new Set(listOf(wanted));
        inSets.set(wanted, members);
      }
      const key = keyOf(actual);
      return key !== null && members.has(key);
    }
    return actual === wanted;
  };
  /** Counts the read, and fails it when it names a poisoned id. */
  const noteRead = (object: string, where: Record<string, unknown>) => {
    const seen = reads[object];
    reads[object] = (typeof seen === 'number' ? seen : 0) + 1;
    const named = (k: string) => (where[k] === undefined ? [] : listOf(where[k]));
    if ([...named('id'), ...named('record_id')].some((id) => poisoned.has(id))) throw new Error('store unavailable');
  };
  /** The object's rows a `where` on `id` can match, by lookup; every row when it names no id. */
  const rowsNamed = (object: string, where: Record<string, unknown>): Record<string, unknown>[] => {
    const table = tables[object] ?? new Map<string, Record<string, unknown>>();
    if (where.id === undefined) return [...table.values()];
    return listOf(where.id).map((k) => table.get(k)).filter((row): row is Record<string, unknown> => row !== undefined);
  };
  const double = {
    reads,
    poisoned,
    insert(object: string, rows: Record<string, unknown>[]) {
      if (object === 'sys_record_share') { shares.push(...rows); return; }
      const table = (tables[object] ??= new Map());
      for (const row of rows) table.set(String(row.id), row);
    },
    getSchema: (object: string) => schemas[object],
    getDriverForObject: (object: string) => (inert.has(object)
      ? { name: 'mongo-like', supports: {} }
      : { name: 'sql', supports: { fixedReadLeaves: ['SharedRecordIds'] } }),
    fixedReadLeafClassOf: () => null,
    /** The double's reads, counted and failed where told to — {@link storeFind} answers them. */
    async find(object: string, options?: any) {
      noteRead(object, (options?.where ?? {}) as Record<string, unknown>);
      return storeFind(object, options);
    },
    async insertOne() { return {}; },
  };
  return double;

  /** The store's answer: the rows the `where` matches, then the caller's bound, applied only when one is given. */
  async function storeFind(object: string, options?: any) {
    const where = (options?.where ?? {}) as Record<string, unknown>;
    const source = object === 'sys_record_share' ? shares : rowsNamed(object, where);
    const out = source.filter((row) => Object.entries(where).every(([key, wanted]) => {
      // The verdict reads are plain field conjunctions; a combinator is refused, never read as a field name.
      if (key.startsWith('$')) throw new Error(`verdict engine double: combinator ${key} is not implemented`);
      return valueMatches(row[key], wanted);
    }));
    return typeof options?.limit === 'number' ? out.slice(0, options.limit) : out;
  }
}

const VERDICT_ORG = 'org_v';
const ME = 'u_me';
const OTHER = 'u_other';
const MODIFY_ALL = 'u_modify_all';
/** Owns the bulk rows the caller does not, and is in nobody's hierarchy. */
const THIRD = 'u_third';
/** The ids of the record-sharing matrix: every row class one object can hold. */
const MATRIX_IDS = [
  'own', 'own_created_by_other', 'created_not_owned', 'edit_shared', 'read_shared',
  'queued_mine', 'queued_not_mine', 'queued_other_org', 'ownerless', 'missing',
] as const;
const matrixRows = (object: string): Record<string, unknown>[] => [
  { id: `${object}:own`, owner_id: ME, created_by: ME, organization_id: VERDICT_ORG },
  { id: `${object}:own_created_by_other`, owner_id: ME, created_by: OTHER, organization_id: VERDICT_ORG },
  { id: `${object}:created_not_owned`, owner_id: OTHER, created_by: ME, organization_id: VERDICT_ORG },
  { id: `${object}:edit_shared`, owner_id: OTHER, created_by: OTHER, organization_id: VERDICT_ORG },
  { id: `${object}:read_shared`, owner_id: OTHER, created_by: OTHER, organization_id: VERDICT_ORG },
  { id: `${object}:queued_mine`, owner_id: null, queue: 'q_mine', organization_id: VERDICT_ORG },
  { id: `${object}:queued_not_mine`, owner_id: null, queue: 'q_other', organization_id: VERDICT_ORG },
  { id: `${object}:queued_other_org`, owner_id: null, queue: 'q_mine', organization_id: 'org_elsewhere' },
  { id: `${object}:ownerless`, owner_id: null, organization_id: VERDICT_ORG },
];
const matrixShares = (object: string) => [
  { object_name: object, record_id: `${object}:edit_shared`, recipient_type: 'user', recipient_id: ME, access_level: 'edit' },
  { object_name: object, record_id: `${object}:read_shared`, recipient_type: 'user', recipient_id: ME, access_level: 'read' },
];

/** Owner-scoped, with the platform's queue column: every basis applies. */
const V_DEAL = 'v_deal';
/** The same, write-open (`public_read_write`): abstains, after the queue basis. */
const V_OPEN = 'v_open';
/** No owner field: record sharing does not enforce on it. */
const V_MEMO = 'v_memo';
/** A federated object whose `owner_id` is the platform's phantom anchor. */
const V_PHANTOM = 'v_phantom';
/** Stored by a driver that does not evaluate a share grant: shares do not count (ADR-0155 R2). */
const V_INERT = 'v_inert';
/** No registered schema. */
const V_UNKNOWN = 'v_unknown';
const VERDICT_SCHEMAS: Record<string, any> = {
  [V_DEAL]: { name: V_DEAL, sharingModel: 'private', fields: { id: {}, owner_id: {}, created_by: {}, queue: { ...QUEUE_FIELD_DEF } } },
  [V_OPEN]: { name: V_OPEN, sharingModel: 'public_read_write', fields: { id: {}, owner_id: {}, queue: { ...QUEUE_FIELD_DEF } } },
  [V_MEMO]: { name: V_MEMO, sharingModel: 'private', fields: { id: {}, created_by: {} } },
  [V_PHANTOM]: { name: V_PHANTOM, sharingModel: 'private', external: { remoteName: 'customers' }, fields: { owner_id: { ...OWNER_FIELD_DEF }, name: { type: 'text' } } },
  [V_INERT]: { name: V_INERT, sharingModel: 'private', fields: { id: {}, owner_id: {}, created_by: {} } },
  sys_record_share: { name: 'sys_record_share' },
};
const VERDICT_OBJECTS = [V_DEAL, V_OPEN, V_MEMO, V_PHANTOM, V_INERT, V_UNKNOWN, 'sys_user'] as const;

/** The callers: each write authority, and each context a by-id gate treats specially. */
const VERDICT_CALLERS: Record<string, Record<string, unknown>> = {
  member: { userId: ME, tenantId: VERDICT_ORG },
  'member at unit depth': { userId: ME, tenantId: VERDICT_ORG, __writeScope: 'unit' },
  'Modify All holder': { userId: MODIFY_ALL, tenantId: VERDICT_ORG },
  'Modify All holder at org depth': { userId: MODIFY_ALL, tenantId: VERDICT_ORG, __writeScope: 'org' },
  'member on behalf of the Modify All holder (delegated)': { userId: ME, tenantId: VERDICT_ORG, onBehalfOf: { userId: MODIFY_ALL } },
  'principal-less': { tenantId: VERDICT_ORG },
  guest: { tenantId: VERDICT_ORG, principalKind: 'guest' },
  system: { isSystem: true },
};

function verdictRig(options: { logger?: { error?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void } } = {}) {
  const engine = makeVerdictEngine(VERDICT_SCHEMAS, new Set([V_INERT]));
  for (const object of [V_DEAL, V_OPEN, V_MEMO, V_PHANTOM, V_INERT]) {
    // The phantom anchor's remote table has no owner column: its rows carry none.
    engine.insert(object, object === V_PHANTOM
      ? matrixRows(object).map(({ owner_id: _owner, ...row }) => row)
      : matrixRows(object));
    engine.insert('sys_record_share', matrixShares(object));
  }
  const counters = { bypassProbes: 0, memberships: 0, ownerSets: 0 };
  const svc = new SharingService({
    engine: engine as never,
    // The by-id gates' bypass, as plugin-security answers it: Modify All for its
    // holder, and never for an on-behalf-of context (ADR-0111 D2, fail-closed).
    securityService: () => ({
      hasWriteBypass: async (_object: string, context: any) => {
        counters.bypassProbes += 1;
        return context?.userId === MODIFY_ALL && !context?.onBehalfOf;
      },
    }) as never,
    hierarchyResolver: () => ({
      resolveOwnerIds: async (who: { userId: string }) => {
        counters.ownerSets += 1;
        return [who.userId, OTHER];
      },
    }),
    tenancy: () => ({ posture: 'single' }),
    ownershipQueues: () => ({
      queuesOf: async () => ['q_mine'],
      isMember: async (_user: string, queue: string, organizationId: string | null) => {
        counters.memberships += 1;
        return queue === 'q_mine' && organizationId === VERDICT_ORG;
      },
    }),
    logger: { warn: () => undefined, error: () => undefined, ...options.logger } as never,
  });
  return { engine, svc, counters };
}

const idsOf = (object: string, ids: readonly string[] = MATRIX_IDS) => ids.map((id) => `${object}:${id}`);
/** A verdict list as letters: `a` allow, `d` deny, `-` abstain. */
const letters = (verdicts: readonly string[]) =>
  verdicts.map((v) => (v === 'allow' ? 'a' : v === 'deny' ? 'd' : v === 'abstain' ? '-' : '?')).join(' ');

describe('[#35934] checkEditMany / checkDeleteMany answer, per id, the verdict checkEdit / checkDelete answer', () => {
  // Named for V_DEAL, so the comparison below cannot pass by both forms
  // drifting together. `a` allow, `d` deny, in MATRIX_IDS order.
  const EXPECTED_DEAL: Record<string, { update: string; delete: string }> = {
    //                                                      own  ownCbO  crNotOwn edit  read  qMine qOther qOrg  ownerless missing
    member: { update: 'a a d a d a d d d d', delete: 'a a d d d d d d d d' },
    'member at unit depth': { update: 'a a a a a a d d d d', delete: 'a a a a a d d d d d' },
    'Modify All holder': { update: 'a a a a a a a a a a', delete: 'a a a a a a a a a a' },
    'Modify All holder at org depth': { update: 'a a a a a a a a a a', delete: 'a a a a a a a a a a' },
    'member on behalf of the Modify All holder (delegated)': { update: 'a a d a d a d d d d', delete: 'a a d d d d d d d d' },
    'principal-less': { update: 'd d d d d d d d d d', delete: 'd d d d d d d d d d' },
    guest: { update: 'd d d d d d d d d d', delete: 'd d d d d d d d d d' },
    system: { update: 'a a a a a a a a a a', delete: 'a a a a a a a a a a' },
  };

  for (const object of VERDICT_OBJECTS) {
    for (const [name, caller] of Object.entries(VERDICT_CALLERS)) {
      for (const verb of ['update', 'delete'] as const) {
        it(`${object} · ${name} · ${verb}: the set form equals the per-row verdict on every row`, async () => {
          const { svc } = verdictRig();
          const ids = idsOf(object);
          const perRow: string[] = [];
          for (const id of ids) {
            perRow.push(verb === 'update' ? await svc.checkEdit(object, id, caller as never) : await svc.checkDelete(object, id, caller as never));
          }
          const set = verb === 'update'
            ? await svc.checkEditMany(object, ids, caller as never)
            : await svc.checkDeleteMany(object, ids, caller as never);
          expect(set).toEqual(perRow);
          if (object === V_DEAL) expect(letters(set)).toBe(EXPECTED_DEAL[name][verb]);
        });
      }
    }
  }

  it('the named row classes on the other objects: queue before the open-OWD abstain, phantom and inert-share rows', async () => {
    const { svc } = verdictRig();
    const member = VERDICT_CALLERS.member as never;
    // Open OWD: abstains on every row but the one sitting in the caller's queue.
    expect(letters(await svc.checkEditMany(V_OPEN, idsOf(V_OPEN), member))).toBe('- - - - - a - - - -');
    expect(await svc.checkEditMany(V_OPEN, idsOf(V_OPEN, ['own', 'queued_mine']), member)).toEqual(['abstain', 'allow']);
    // [Ruling of record 7288570890] Delete on it follows the owner; the queue basis never reaches delete.
    expect(await svc.checkDeleteMany(V_OPEN, idsOf(V_OPEN, ['own', 'queued_mine']), member)).toEqual(['allow', 'deny']);
    // No owner field, no schema, a bypass-listed table: abstain throughout.
    expect(new Set(await svc.checkEditMany(V_MEMO, idsOf(V_MEMO), member))).toEqual(new Set(['abstain']));
    expect(new Set(await svc.checkEditMany(V_UNKNOWN, idsOf(V_UNKNOWN), member))).toEqual(new Set(['abstain']));
    expect(new Set(await svc.checkEditMany('sys_user', idsOf('sys_user'), member))).toEqual(new Set(['abstain']));
    // The phantom anchor: no row has a provisioned owner, so ownership admits
    // none; the by-id gate still reads the edit share, and so does the set form.
    expect(letters(await svc.checkEditMany(V_PHANTOM, idsOf(V_PHANTOM), member))).toBe('d d d a d d d d d d');
    expect(letters(await svc.checkDeleteMany(V_PHANTOM, idsOf(V_PHANTOM), member))).toBe('d d d d d d d d d d');
    // Shares do not count: the edit share admits nothing there.
    expect(await svc.checkEditMany(V_INERT, idsOf(V_INERT, ['own', 'edit_shared']), member)).toEqual(['allow', 'deny']);
  });

  it('answers an empty list with an empty list, and keeps the order and length of the ids it was handed, repeats included', async () => {
    const { svc } = verdictRig();
    const member = VERDICT_CALLERS.member as never;
    expect(await svc.checkEditMany(V_DEAL, [], member)).toEqual([]);
    const ids = idsOf(V_DEAL, ['missing', 'own', 'edit_shared', 'own', 'read_shared']);
    expect(await svc.checkEditMany(V_DEAL, ids, member)).toEqual(['deny', 'allow', 'allow', 'allow', 'deny']);
  });
});

describe('[#35934] the set form reads per chunk, not per row', () => {
  const seedBulk = (engine: ReturnType<typeof makeVerdictEngine>, n: number) => {
    const ids = Array.from({ length: n }, (_, i) => `bulk_${i}`);
    // Every class the reads must not grow with: owned, edit-shared, other's.
    engine.insert(V_DEAL, ids.map((id, i) => ({
      id, owner_id: i % 3 === 0 ? ME : THIRD, organization_id: VERDICT_ORG,
    })));
    engine.insert('sys_record_share', ids.filter((_, i) => i % 3 === 1).map((id) => ({
      object_name: V_DEAL, record_id: id, recipient_type: 'user', recipient_id: ME, access_level: 'edit',
    })));
    return ids;
  };

  it('10,000 records: two reads per chunk of 1,000, one bypass probe per call, one owner set', async () => {
    const { engine, svc, counters } = verdictRig();
    const ids = seedBulk(engine, 10_000);
    for (const key of Object.keys(engine.reads)) engine.reads[key] = 0;
    const member = { ...VERDICT_CALLERS['member at unit depth'] } as never;
    const set = await svc.checkEditMany(V_DEAL, ids, member);
    expect(engine.reads[V_DEAL]).toBe(10);
    expect(engine.reads.sys_record_share).toBe(10);
    expect(counters.bypassProbes).toBe(1);
    expect(counters.ownerSets).toBe(1);
    // Owned (every third row from the first) and edit-shared rows are allowed; the rest denied by the one probe.
    expect(set.filter((v) => v === 'allow')).toHaveLength(6_667);
    expect(set.filter((v) => v === 'deny')).toHaveLength(3_333);

    // The delete verb reads no share at all.
    engine.reads[V_DEAL] = 0;
    engine.reads.sys_record_share = 0;
    await svc.checkDeleteMany(V_DEAL, ids, VERDICT_CALLERS.member as never);
    expect(engine.reads[V_DEAL]).toBe(10);
    expect(engine.reads.sys_record_share ?? 0).toBe(0);
  });

  it('CONTROL: the per-row gate over the same records reads per row', async () => {
    const { engine, svc, counters } = verdictRig();
    const ids = seedBulk(engine, 300);
    for (const key of Object.keys(engine.reads)) engine.reads[key] = 0;
    for (const id of ids) await svc.checkEdit(V_DEAL, id, VERDICT_CALLERS.member as never);
    expect(engine.reads[V_DEAL]).toBe(300);
    expect(engine.reads.sys_record_share).toBe(200);
    expect(counters.bypassProbes).toBe(100);
  });

  it('a queue membership is asked once per queue, not once per record sitting in it', async () => {
    const { engine, svc, counters } = verdictRig();
    const ids = Array.from({ length: 2_500 }, (_, i) => `queued_${i}`);
    engine.insert(V_DEAL, ids.map((id) => ({ id, owner_id: null, queue: 'q_mine', organization_id: VERDICT_ORG })));
    const set = await svc.checkEditMany(V_DEAL, ids, VERDICT_CALLERS.member as never);
    expect(new Set(set)).toEqual(new Set(['allow']));
    expect(counters.memberships).toBe(1);
    expect(engine.reads[V_DEAL]).toBe(3);
  });
});

describe('[#35934] the set form fails closed per chunk', () => {
  it('a chunk whose read throws answers deny for each of its records, logged once; the other chunk keeps its answers', async () => {
    const error = vi.fn();
    const { engine, svc } = verdictRig({ logger: { error } });
    const ids = Array.from({ length: 1_500 }, (_, i) => `fc_${i}`);
    engine.insert(V_DEAL, ids.map((id) => ({ id, owner_id: ME, organization_id: VERDICT_ORG })));
    engine.poisoned.add('fc_1200');
    const set = await svc.checkEditMany(V_DEAL, ids, VERDICT_CALLERS.member as never);
    expect(set).toHaveLength(1_500);
    expect(new Set(set.slice(0, 1_000))).toEqual(new Set(['allow']));
    expect(new Set(set.slice(1_000))).toEqual(new Set(['deny']));
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain(`could not resolve a verdict for '${V_DEAL}' 500 records`);
  });

  it('a share read that throws denies its chunk too, owned rows included — never abstain', async () => {
    const { engine, svc } = verdictRig();
    const ids = ['fs_owned', 'fs_other'];
    engine.insert(V_DEAL, [
      { id: 'fs_owned', owner_id: ME, organization_id: VERDICT_ORG },
      { id: 'fs_other', owner_id: OTHER, organization_id: VERDICT_ORG },
    ]);
    const find = engine.find.bind(engine);
    engine.find = async (object: string, options: any) => {
      if (object === 'sys_record_share') throw new Error('share store unavailable');
      return find(object, options);
    };
    expect(await svc.checkEditMany(V_DEAL, ids, VERDICT_CALLERS.member as never)).toEqual(['deny', 'deny']);
  });
});

// ─────────────────────────────────────────────────────────────────────
// [ADR-0105 D4] Under `group` a row is judged by its OWN organization: by the
// grants plugin-security stamped for it, and by that organization's business
// units and queues.
// ─────────────────────────────────────────────────────────────────────

describe('[ADR-0105 D4] each organization\'s rows are scoped by what holds in that organization', () => {
  const DEAL = {
    name: 'deal',
    sharingModel: 'private',
    fields: { id: {}, name: {}, owner_id: {}, queue: { ...QUEUE_FIELD_DEF }, organization_id: {} },
  };
  const TEAMS: Record<string, string[]> = { org_a: ['bob', 'alice'], org_b: ['bob', 'dana'] };
  const QUEUES: Record<string, string[]> = { org_a: ['intake'], org_b: ['triage'] };
  const base = { userId: 'bob', tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b'], positions: [], permissions: ['active'] };
  /** The operation's envelope as plugin-security leaves it: one entry per set of grants. */
  const judged = (own: Record<string, unknown>, faces: Array<[string[], Record<string, unknown>]>): any => ({
    ...base, ...own, [ORGANIZATION_FACES_KEY]: faces.map(([organizationIds, context]) => ({ organizationIds, context: { ...base, ...context } })),
  });

  let engine: ReturnType<typeof makeFakeEngine>;
  const service = (over: Partial<SharingServiceOptions> = {}) => new SharingService({
    engine,
    tenancy: () => ({ posture: 'group' }),
    hierarchyResolver: () => ({ resolveOwnerIds: async (ctx: any) => TEAMS[ctx.organizationId] ?? [ctx.userId] }),
    ownershipQueues: () => ({
      queuesOf: async (_user: string, org: string | null) => QUEUES[String(org)] ?? [],
      isMember: async (_user: string, queue: string, org: string | null) => (QUEUES[String(org)] ?? []).includes(queue),
    }),
    ...over,
  });
  const read = async (context: any, svc = service()): Promise<string[]> =>
    (await engine.find('deal', { where: await svc.buildReadFilter('deal', context) })).map((r: any) => r.id).sort();
  const written = async (context: any, verb: 'update' | 'delete', svc = service()): Promise<string[]> => {
    const bulk = (await engine.find('deal', { where: await svc.buildWriteFilter('deal', context, verb) })).map((r: any) => r.id).sort();
    const ids = engine._tables.deal.map((r: any) => r.id);
    const verdicts = await (verb === 'delete' ? svc.checkDeleteMany('deal', ids, context) : svc.checkEditMany('deal', ids, context));
    expect(ids.filter((_: string, i: number) => verdicts[i] === 'allow').sort(), 'by id and by filter agree').toEqual(bulk);
    return bulk;
  };

  beforeEach(() => {
    engine = makeFakeEngine({ deal: DEAL, sys_record_share: {} });
    engine._tables.deal = [
      { id: 'a_alice', owner_id: 'alice', organization_id: 'org_a' },
      { id: 'a_dana', owner_id: 'dana', organization_id: 'org_a' },
      { id: 'a_intake', owner_id: null, queue: 'intake', organization_id: 'org_a' },
      { id: 'a_triage', owner_id: null, queue: 'triage', organization_id: 'org_a' },
      { id: 'b_alice', owner_id: 'alice', organization_id: 'org_b' },
      { id: 'b_bob', owner_id: 'bob', organization_id: 'org_b' },
      { id: 'b_dana', owner_id: 'dana', organization_id: 'org_b' },
      { id: 'b_intake', owner_id: null, queue: 'intake', organization_id: 'org_b' },
      { id: 'b_triage', owner_id: null, queue: 'triage', organization_id: 'org_b' },
    ];
  });

  it('an access depth held in one organization reaches that organization\'s rows only', async () => {
    const context = judged({ __readScope: 'org', __writeScope: 'org' }, [
      [['org_a'], { __readScope: 'org', __writeScope: 'org' }],
      [['org_b'], {}],
    ]);
    const all = ['a_alice', 'a_dana', 'a_intake', 'a_triage'];
    expect(await read(context)).toEqual([...all, 'b_bob', 'b_triage']);
    const bulk = (await engine.find('deal', { where: await service().buildWriteFilter('deal', context, 'delete') })).map((r: any) => r.id);
    expect(bulk.sort()).toEqual([...all, 'b_bob']);
    // By id, a row nobody owns stays refused to an `org` depth as before.
    const verdicts = await service().checkDeleteMany('deal', ['a_alice', 'a_dana', 'b_alice', 'b_bob'], context);
    expect(verdicts).toEqual(['allow', 'allow', 'deny', 'allow']);
  });

  it('a hierarchy depth held in every organization is answered by each organization\'s own units', async () => {
    const context: any = {
      ...base, __readScope: 'unit', __writeScope: 'unit',
      organization_grants: [{ organization_ids: ['org_b'], positions: [], permissions: ['active'], systemPermissions: [] }],
    };
    const expected = ['a_alice', 'a_intake', 'b_bob', 'b_dana', 'b_triage'];
    expect(await read(context)).toEqual(expected);
    expect(await written(context, 'update')).toEqual(expected);
    expect(await written(context, 'delete')).toEqual(['a_alice', 'b_bob', 'b_dana']);
  });

  it('a write bypass held in one organization writes, and manages the shares of, that organization\'s rows only', async () => {
    const svc = service({
      securityService: () => ({ hasWriteBypass: async (_object: string, c: any) => c.permissions.includes('bypass') }) as any,
    });
    const context = judged({ permissions: ['bypass'] }, [[['org_a'], { permissions: ['bypass'] }], [['org_b'], { permissions: [] }]]);
    expect(await svc.checkEditMany('deal', ['a_dana', 'b_dana'], context)).toEqual(['allow', 'deny']);
    expect([await svc.canManageShares('deal', 'a_dana', context), await svc.canManageShares('deal', 'b_dana', context)]).toEqual([true, false]);
    // A context nobody stamped is planned from what it carries.
    const plain = { ...base, permissions: ['bypass'] };
    expect(await svc.checkEditMany('deal', ['a_dana', 'b_dana'], plain)).toEqual(['allow', 'deny']);
    expect([await svc.canManageShares('deal', 'a_dana', plain), await svc.canManageShares('deal', 'b_dana', plain)]).toEqual([true, false]);
  });

  it('a record share opens its record whichever organization is active', async () => {
    engine._tables.sys_record_share = [
      { id: 's1', object_name: 'deal', record_id: 'b_alice', recipient_type: 'user', recipient_id: 'bob', access_level: 'edit' },
    ];
    const context = judged({}, [[['org_a'], {}], [['org_b'], { permissions: [] }]]);
    expect(await read(context)).toContain('b_alice');
    expect(await service().checkEdit('deal', 'b_alice', context)).toBe('allow');
    expect(await service().checkDelete('deal', 'b_alice', context)).toBe('deny');
  });

  it('a delegated write takes each organization\'s delegator depth, never the agent\'s', async () => {
    const context = judged({ userId: 'agent', onBehalfOf: { userId: 'bob' }, __writeScope: 'org', __delegatorWriteScope: 'org' }, [
      [['org_a'], { userId: 'agent', onBehalfOf: { userId: 'bob' }, __writeScope: 'org', __delegatorWriteScope: 'org' }],
      [['org_b'], { userId: 'agent', onBehalfOf: { userId: 'bob' }, __writeScope: 'org', __delegatorWriteScope: 'own' }],
    ]);
    const admits = (id: string) => service().admitsByIdWrite('deal', id, 'delete', context);
    expect([await admits('a_dana'), await admits('b_dana'), await admits('b_bob')]).toEqual([true, false, true]);
  });
});
