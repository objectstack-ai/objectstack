// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ApprovalActors` (`approval-service/approval-actors.ts`): who the caller is,
 * and when a request's SLA falls due. `ApprovalService` builds one and asks it
 * from every door, so these pins drive the module through the service:
 *
 * - the service holds exactly one instance, and its doors route through THAT
 *   instance — breaking a method on it changes what the door answers (the
 *   positive controls for every test that overrides or spies on the module);
 * - the platform-administrator standing is asked once per request context and
 *   user, and a new context asks again;
 * - the late-bound tenancy posture is read when the module asks, so a provider
 *   attached after construction (`attachTenancyPosture`) is the one in force;
 * - the read of a caller's own account stays on the service (it reads as the
 *   system) and the module reaches it through the `accountEmail` callback.
 */

import { describe, expect, it } from 'vitest';
import { ApprovalService } from './approval-service.js';
import { ApprovalActors } from './approval-service/approval-actors.js';

interface FakeRow { [k: string]: any }

/** Equality/`$in`/`$ne` WHERE matcher, counting every `find`. */
function makeFakeEngine(users: FakeRow[] = []) {
  const tables: Record<string, FakeRow[]> = { sys_user: users.map((u) => ({ ...u })) };
  const ensure = (n: string) => (tables[n] ??= []);
  const reads = { count: 0 };

  function matches(row: FakeRow, filter: any): boolean {
    if (!filter || typeof filter !== 'object') return true;
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or') {
        if (!(v as any[]).some((sub) => matches(row, sub))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`fake engine: unsupported filter operator ${k}`);
      const rv = row[k];
      if (v != null && typeof v === 'object' && '$in' in (v as any)) {
        if (!(v as any).$in.includes(rv)) return false;
        continue;
      }
      if (v != null && typeof v === 'object' && '$ne' in (v as any)) {
        if (rv === (v as any).$ne) return false;
        continue;
      }
      if (rv !== v) return false;
    }
    return true;
  }

  return {
    _tables: tables,
    reads,
    async find(object: string, options?: any) {
      reads.count++;
      const rows = ensure(object).filter((r) => matches(r, options?.filter ?? options?.where));
      const start = options?.offset ?? 0;
      return rows.slice(start, start + (options?.limit ?? 1000));
    },
    async insert(object: string, data: any) {
      ensure(object).push({ ...data });
      return { ...data };
    },
    async update(object: string, idOrData: any, opts?: any) {
      const data = typeof idOrData === 'object' ? idOrData : opts;
      const id = typeof idOrData === 'object' ? idOrData.id : idOrData;
      const table = ensure(object);
      const i = table.findIndex((r) => r.id === id);
      if (i >= 0) table[i] = { ...table[i], ...data };
      return table[i];
    },
    async delete(object: string, options?: any) {
      const table = ensure(object);
      const id = options?.where?.id ?? options?.id;
      const i = table.findIndex((r) => r.id === id);
      if (i >= 0) table.splice(i, 1);
      return { id };
    },
    registerHook() {},
    unregisterHooksByPackage() { return 0; },
  };
}

const ALICE = { userId: 'alice', tenantId: 't1', positions: [], permissions: [] } as any;
const BOB = { userId: 'bob', tenantId: 't1', positions: [], permissions: [] } as any;
const MALLORY = { userId: 'mallory', tenantId: 't1', positions: [], permissions: [] } as any;
/** A tenant administrator by posture (ADR-0095 D3), outside any request's organization question. */
const TENANT_ADMIN = { userId: 'tadmin', tenantId: 't1', positions: [], permissions: [], posture: 'TENANT_ADMIN' } as any;

const USERS = [
  { id: 'alice', email: 'alice@example.com' },
  { id: 'bob', email: 'bob@example.com' },
  { id: 'mallory', email: 'mallory@example.com' },
];

function build(extra: Record<string, unknown> = {}) {
  const engine = makeFakeEngine(USERS);
  let n = 0;
  const svc = new ApprovalService({
    engine: engine as any,
    clock: { now: () => new Date(Date.parse('2026-01-15T10:00:00Z') + (n++) * 1000) },
    ...extra,
  });
  const actors = (svc as any).actors as ApprovalActors;
  return { engine, svc, actors };
}

/** A request submitted by alice, pending on bob. */
const open = (svc: ApprovalService, recordId = 'opp1') => svc.openNodeRequest({
  object: 'opportunity', recordId, runId: `run_${recordId}`, nodeId: 'approve_step', flowName: 'deal_approval',
  config: { approvers: [{ type: 'user' as const, value: 'bob' }], behavior: 'first_response' as const },
  record: { id: recordId, amount: 100 },
}, ALICE) as Promise<{ id: string }>;

describe('ApprovalService builds one ApprovalActors', () => {
  it('holds exactly one instance for its lifetime', () => {
    const { svc, actors } = build();
    expect(actors).toBeInstanceOf(ApprovalActors);
    expect((svc as any).actors).toBe(actors);
  });
});

describe('ApprovalActors.platformAdminStanding — one read per request context and user', () => {
  it('answers a repeated ask on the same context from the memo, with no second read', async () => {
    const { engine, actors } = build();
    const ctx = { ...BOB };
    const before = engine.reads.count;
    const first = actors.platformAdminStanding(ctx, 'bob');
    await first;
    const cost = engine.reads.count - before;
    expect(cost, 'the standing is read from the stored rows').toBeGreaterThan(0);
    expect(await actors.platformAdminStanding(ctx, 'bob')).toBe(await first);
    expect(engine.reads.count - before).toBe(cost);
  });

  it('reads again for a new context, and for another user on the same context', async () => {
    const { engine, actors } = build();
    const ctx = { ...BOB };
    await actors.platformAdminStanding(ctx, 'bob');
    const afterFirst = engine.reads.count;
    await actors.platformAdminStanding({ ...BOB }, 'bob');
    const afterNewContext = engine.reads.count;
    expect(afterNewContext).toBeGreaterThan(afterFirst);
    await actors.platformAdminStanding(ctx, 'alice');
    expect(engine.reads.count).toBeGreaterThan(afterNewContext);
  });

  it('shares the memo across the module\'s readers: actingCaller then resolveActor on one context read once', async () => {
    const { engine, actors } = build();
    const ctx = { ...BOB };
    await actors.actingCaller(ctx);
    const afterCaller = engine.reads.count;
    // `platform_admin:*` is admitted only through the standing; the memo answers it.
    await expect(actors.resolveActor('platform_admin:*', ctx)).rejects.toThrow(/^FORBIDDEN: cannot act as /);
    // The refusal fell through to the email arm, which reads no account for a
    // name without `@`: no read at all.
    expect(engine.reads.count).toBe(afterCaller);
  });

  it('answers false with no read for no user', async () => {
    const { engine, actors } = build();
    const before = engine.reads.count;
    expect(await actors.platformAdminStanding({ ...BOB }, '')).toBe(false);
    expect(engine.reads.count).toBe(before);
  });
});

describe('ApprovalActors reads the tenancy posture when it asks', () => {
  it('a posture attached after construction takes effect: a tenant admin loses an organization-less request behind a wall', () => {
    const { svc, actors } = build();
    // No posture: no wall, so the tenant admin administers it.
    expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
    svc.attachTenancyPosture(() => 'isolated');
    expect(actors.organizationWallStands()).toBe(true);
    expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(false);
    svc.attachTenancyPosture(() => 'single');
    expect(actors.organizationWallStands()).toBe(false);
    expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
  });

  it('replaces a provider given at construction', () => {
    const { svc, actors } = build({ tenancyPosture: () => 'group' });
    expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(false);
    svc.attachTenancyPosture(() => undefined);
    expect(actors.isOverrideActor(TENANT_ADMIN, null)).toBe(true);
  });
});

describe('ApprovalActors reaches the caller\'s account through the service', () => {
  it('admits an actor named by the caller\'s own account email, and refuses another person\'s', async () => {
    const { actors } = build();
    expect(await actors.resolveActor('bob@example.com', BOB)).toBe('bob@example.com');
    await expect(actors.resolveActor('bob@example.com', MALLORY)).rejects.toThrow(/^FORBIDDEN: cannot act as /);
  });

  it('serves the submitter\'s slots from the account read, and none when the step does not exclude them', async () => {
    const { actors } = build();
    expect(await actors.submitterSlots('bob')).toEqual(['bob', 'bob@example.com']);
    expect(await actors.excludedSubmitterSlots({ excludeSubmitter: true }, 'bob')).toEqual(['bob', 'bob@example.com']);
    expect(await actors.excludedSubmitterSlots({}, 'bob')).toEqual([]);
    expect(await actors.submitterSlots(null)).toEqual([]);
  });

  it('asks the service\'s account read on every call (positive control: replacing it changes the module\'s answer)', async () => {
    const { svc, actors } = build();
    (svc as any).callerAccountEmail = async () => 'planted@example.com';
    expect(await actors.submitterSlots('bob')).toEqual(['bob', 'planted@example.com']);
    expect((await actors.actingCaller(BOB))?.email).toBe('planted@example.com');
  });
});

describe('the service\'s doors route through its one ApprovalActors (positive controls)', () => {
  it('isOverrideActor: overriding it on the module admits a stranger at decideNode; the real gate refuses them', async () => {
    const { svc, actors } = build();
    const refused = await open(svc, 'opp_refused');
    // A party to nothing is not even shown the request.
    await expect(svc.decideNode(refused.id, { decision: 'approve' }, MALLORY)).rejects.toThrow(/^REQUEST_NOT_FOUND: /);
    const admitted = await open(svc, 'opp_admitted');
    (actors as any).isOverrideActor = () => true;
    const out = await svc.decideNode(admitted.id, { decision: 'approve' }, MALLORY);
    expect(out.request.status).toBe('approved');
  });

  it('resolveActor: a refusal planted on the module is the door\'s answer', async () => {
    const { svc, actors } = build();
    const req = await open(svc);
    (actors as any).resolveActor = async () => { throw new Error('FORBIDDEN: planted on the module'); };
    await expect(svc.decideNode(req.id, { decision: 'approve' }, BOB)).rejects.toThrow('FORBIDDEN: planted on the module');
  });

  it('takenSlot: a module that finds no slot refuses the pending approver at decideNode', async () => {
    const { svc, actors } = build();
    const req = await open(svc);
    (actors as any).takenSlot = async () => undefined;
    await expect(svc.decideNode(req.id, { decision: 'approve' }, BOB)).rejects.toThrow(/^FORBIDDEN/);
    expect((await svc.getRequest(req.id, ALICE))?.status).toBe('pending');
  });

  it('projectWorkingTimeDue and actingCaller: a request read asks the module', async () => {
    const { svc, actors } = build();
    const req = await open(svc);
    const due: unknown[] = [];
    const callers: unknown[] = [];
    const realDue = actors.projectWorkingTimeDue.bind(actors);
    const realCaller = actors.actingCaller.bind(actors);
    (actors as any).projectWorkingTimeDue = async (raws: any[], rows: any[]) => { due.push(raws.length); return realDue(raws, rows); };
    (actors as any).actingCaller = async (ctx: any) => { callers.push(ctx); return realCaller(ctx); };
    expect((await svc.getRequest(req.id, ALICE))?.id).toBe(req.id);
    expect(due).toEqual([1]);
    expect(callers.length).toBeGreaterThan(0);
  });
});
