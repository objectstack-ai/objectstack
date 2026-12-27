// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1 · ADR-0090 Addendum] The sharing service hands the
 * hierarchy-scope resolver every leg of a depth
 * (`HierarchyScopeContext.depthLegs`), beside the widest scope, on every path
 * that turns a depth into an owner set: the read filter, the write filter, the
 * by-id gates, their set forms, share management, and the delegator's pass of
 * an on-behalf-of read or write. One resolver call answers all the legs.
 *
 * The resolver here is this suite's own: each unit has its owners, a unit's
 * subtree is listed, a leg without a unit is answered from the person's own
 * units, and the reports leg from the people below the person.
 */

import { describe, it, expect, vi } from 'vitest';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import type { HierarchyScopeContext, IHierarchyScopeResolver, RecordDepth } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SharingService, type SharingServiceOptions } from './sharing-service.js';
import { buildSharingMiddleware } from './sharing-plugin.js';
import { HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE, stampedReadDepth, stampedWriteDepth } from './record-depth-stamp.js';

const ORG = 'org_a';
const PAT = 'pat';

/** The people of each unit, each unit's subtree, and each person's own units. */
const PEOPLE: Record<string, string[]> = { east: ['eve'], east_1: ['ed'], west: ['wes'], home: ['hana'] };
const SUBTREE: Record<string, string[]> = { east: ['east', 'east_1'], home: ['home'], west: ['west'] };
const OWN_UNITS: Record<string, string[]> = { [PAT]: ['home'] };
/** Everyone below each person on the manager chain. */
const REPORTS: Record<string, string[]> = { [PAT]: ['rita'] };

/** Head of the reports, lead in the east subtree, viewer in west, and a post without a unit. */
const DEPTH: RecordDepth = {
  scope: 'unit_and_below',
  legs: [
    { scope: 'own_and_reports' },
    { scope: 'unit', units: ['west'] },
    { scope: 'unit', units: null },
    { scope: 'unit_and_below', units: ['east'] },
  ],
};
const REACH = ['ed', 'eve', 'hana', PAT, 'rita', 'wes'];

type Call = { ctx: HierarchyScopeContext; scope: string };

function unitResolver(calls: Call[], marker: { appliesDepthLegs?: boolean } = { appliesDepthLegs: true }): IHierarchyScopeResolver {
  return {
    ...marker,
    async resolveOwnerIds(ctx, scope) {
      calls.push({ ctx, scope });
      const owners = new Set([ctx.userId]);
      const legs = ctx.depthLegs ?? [scope === 'own_and_reports' ? { scope } : { scope: scope as 'unit' | 'unit_and_below', units: null }];
      for (const leg of legs) {
        if (!('units' in leg)) {
          for (const p of REPORTS[ctx.userId] ?? []) owners.add(p);
          continue;
        }
        for (const unit of leg.units ?? OWN_UNITS[ctx.userId] ?? []) {
          for (const u of leg.scope === 'unit_and_below' ? SUBTREE[unit] ?? [unit] : [unit]) for (const p of PEOPLE[u] ?? []) owners.add(p);
        }
      }
      return [...owners];
    },
  };
}

const ACCOUNT = { name: 'account', sharingModel: 'private', fields: { id: {}, owner_id: {} } };
const ROWS = ['eve', 'ed', 'wes', 'hana', 'pat', 'rita', 'nora'].map((owner) => ({ id: `r_${owner}`, owner_id: owner }));

/** An engine double over `ROWS`: equality and `$in` lists, no share rows. */
function engine() {
  const tables: Record<string, Array<Record<string, unknown>>> = { account: ROWS };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`this double reads field predicates only, not ${k}`);
      const list = (v as { $in?: unknown } | null)?.$in;
      return Array.isArray(list) ? list.includes(row[k]) : row[k] === v;
    });
  return {
    getSchema: (name: string) => (name === 'account' ? ACCOUNT : undefined),
    async find(object: string, options?: { where?: Record<string, unknown>; limit?: number }) {
      const rows = (tables[object] ?? []).filter((r) => matches(r, options?.where));
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    async findOne(object: string, query?: EngineFindOneQueryInput) {
      assertEngineFindOnePredicate(object, query);
      return (tables[object] ?? []).find((r) => matches(r, query?.where as Record<string, unknown>)) ?? null;
    },
  };
}

function service(resolver: IHierarchyScopeResolver, more: Partial<SharingServiceOptions> = {}) {
  return new SharingService({
    engine: engine() as unknown as SharingServiceOptions['engine'],
    hierarchyResolver: () => resolver,
    tenancy: () => ({ posture: 'single' }),
    ...more,
  });
}

const as = (stamps: Record<string, unknown>, userId = PAT) => ({ userId, tenantId: ORG, ...stamps }) as unknown as ExecutionContext;
/** The owners a composed filter's owner arm names. */
const ownersOf = (filter: unknown): string[] => {
  const arms = (filter as { $or?: Array<Record<string, unknown>> }).$or ?? [filter as Record<string, unknown>];
  const owner = arms.find((arm) => 'owner_id' in arm)?.owner_id as string | { $in: string[] };
  return typeof owner === 'string' ? [owner] : [...owner.$in].sort();
};
const editable = async (ids: readonly string[], ask: (id: string) => Promise<boolean>) => {
  const out: string[] = [];
  for (const id of ids) if (await ask(id)) out.push(id);
  return out.sort();
};
const IDS = ROWS.map((r) => r.id);
const REACHED = REACH.map((p) => `r_${p}`).sort();

describe('[ADR-0090 Addendum] the resolver is handed every leg of a depth', () => {
  it('read filter: one call, the widest scope and every leg', async () => {
    const calls: Call[] = [];
    const filter = await service(unitResolver(calls)).buildReadFilter('account', as({ __readScope: DEPTH }));
    expect(ownersOf(filter)).toEqual(REACH);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ scope: 'unit_and_below', ctx: { userId: PAT, organizationId: ORG, depthLegs: DEPTH.legs } });
  });

  it('write filter: one call, the same legs', async () => {
    const calls: Call[] = [];
    const filter = await service(unitResolver(calls)).buildWriteFilter('account', as({ __writeScope: DEPTH }), 'update');
    expect(ownersOf(filter)).toEqual(REACH);
    expect(calls.map((c) => c.ctx.depthLegs)).toEqual([DEPTH.legs]);
  });

  it.each(['canEdit', 'canDelete'] as const)('by-id gate (%s): one call per row, the same legs', async (gate) => {
    const calls: Call[] = [];
    const svc = service(unitResolver(calls));
    expect(await editable(IDS, (id) => svc[gate]('account', id, as({ __writeScope: DEPTH })))).toEqual(REACHED);
    expect(calls.every((c) => c.ctx.depthLegs === DEPTH.legs)).toBe(true);
    // The row the person owns needs no owner set.
    expect(calls.length).toBeLessThanOrEqual(IDS.length);
  });

  it('the set form of the gate: one call for every row', async () => {
    const calls: Call[] = [];
    const verdicts = await service(unitResolver(calls)).checkEditMany('account', IDS, as({ __writeScope: DEPTH }));
    expect(IDS.filter((_, i) => verdicts[i] === 'allow').sort()).toEqual(REACHED);
    expect(calls.map((c) => c.ctx.depthLegs)).toEqual([DEPTH.legs]);
  });

  it('share management: the whole write depth, where the security service answers it', async () => {
    const calls: Call[] = [];
    const resolveWriteScope = vi.fn(async () => 'unit_and_below' as const);
    const svc = service(unitResolver(calls), {
      securityService: () => ({ hasWriteBypass: async () => false, resolveWriteScope, resolveWriteDepth: async () => DEPTH }),
    });
    expect(await editable(IDS, (id) => svc.canManageShares('account', id, as({})))).toEqual(REACHED);
    expect(calls.every((c) => c.scope === 'unit_and_below' && c.ctx.depthLegs === DEPTH.legs)).toBe(true);
    expect(resolveWriteScope).not.toHaveBeenCalled();
  });

  it('share management beside a security service with no resolveWriteDepth: the scope alone', async () => {
    const calls: Call[] = [];
    const svc = service(unitResolver(calls), {
      securityService: () => ({ hasWriteBypass: async () => false, resolveWriteScope: async () => 'unit_and_below' as const }),
    });
    expect(await svc.canManageShares('account', 'r_hana', as({}))).toBe(true);
    expect(await svc.canManageShares('account', 'r_wes', as({}))).toBe(false);
    expect(calls.every((c) => !('depthLegs' in c.ctx))).toBe(true);
  });

  it('an on-behalf-of read: the delegator\'s pass carries the delegator\'s legs, the agent\'s its scope alone', async () => {
    const calls: Call[] = [];
    const mw = buildSharingMiddleware(service(unitResolver(calls)), { warn: vi.fn() } as never);
    const ast: { where?: unknown } = {};
    await mw({
      object: 'account', operation: 'find', ast,
      context: { userId: 'agent', tenantId: ORG, onBehalfOf: { userId: PAT }, __readScope: { scope: 'org' }, __delegatorReadScope: DEPTH },
    } as never, async () => undefined);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.ctx).toMatchObject({ userId: PAT, depthLegs: DEPTH.legs });
    expect(JSON.stringify(ast.where)).toContain(JSON.stringify([PAT, 'rita', 'wes', 'hana', 'eve', 'ed']));
  });

  it('an on-behalf-of write: the same, through the by-id gate', async () => {
    const calls: Call[] = [];
    const svc = service(unitResolver(calls));
    const context = as({ onBehalfOf: { userId: PAT }, __writeScope: { scope: 'org' }, __delegatorWriteScope: DEPTH }, 'agent');
    expect(await editable(IDS, (id) => svc.admitsByIdWrite('account', id, 'update', context))).toEqual(REACHED);
    expect(calls.every((c) => c.ctx.userId === PAT && c.ctx.depthLegs === DEPTH.legs)).toBe(true);
  });

  it('a depth with no legs hands none, and own or org depth asks no resolver', async () => {
    const calls: Call[] = [];
    const svc = service(unitResolver(calls));
    await svc.buildReadFilter('account', as({ __readScope: { scope: 'own_and_reports' } }));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ scope: 'own_and_reports' });
    expect(calls[0]!.ctx).not.toHaveProperty('depthLegs');
    expect(ownersOf(await svc.buildReadFilter('account', as({ __readScope: { scope: 'own' } })))).toEqual([PAT]);
    expect(await svc.buildReadFilter('account', as({ __readScope: { scope: 'org' } }))).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe('the stamp accessor reads a depth, and anything else as own', () => {
  it.each([undefined, null, 'org', 'unit', {}, { scope: 'everything' }, [], 7])('%j reads as own', (stamp) => {
    expect(stampedReadDepth(as({ __readScope: stamp }))).toEqual({ scope: 'own' });
    expect(stampedWriteDepth(as({ __writeScope: stamp }))).toEqual({ scope: 'own' });
  });

  it('a depth is read as it was stamped, each verb from its own stamp', () => {
    const context = as({ __readScope: DEPTH, __writeScope: { scope: 'org' } });
    expect(stampedReadDepth(context)).toBe(DEPTH);
    expect(stampedWriteDepth(context)).toEqual({ scope: 'org' });
  });
});

describe('a resolver that does not declare `appliesDepthLegs` is said once', () => {
  const notices = (warn: ReturnType<typeof vi.fn>) => warn.mock.calls.filter((c) => c[0] === HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE);

  it('names the capability and what to install, once per service, and is asked all the same', async () => {
    const calls: Call[] = [];
    const warn = vi.fn();
    const svc = service(unitResolver(calls, {}), { logger: { warn } });
    for (let i = 0; i < 3; i++) expect(ownersOf(await svc.buildReadFilter('account', as({ __readScope: DEPTH })))).toEqual(REACH);
    await svc.buildWriteFilter('account', as({ __writeScope: DEPTH }), 'delete');
    expect(calls).toHaveLength(4);
    expect(notices(warn)).toEqual([[HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE, { capability: 'hierarchy-security', provider: '@objectstack/security-enterprise' }]]);
    expect(HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE).toContain('`appliesDepthLegs`');
    expect(HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE).toContain('Install a release of @objectstack/security-enterprise');
  });

  it('CONTROL: nothing is said of a resolver that declares it, or of a depth with no legs', async () => {
    const warn = vi.fn();
    await service(unitResolver([]), { logger: { warn } }).buildReadFilter('account', as({ __readScope: DEPTH }));
    await service(unitResolver([], {}), { logger: { warn } }).buildReadFilter('account', as({ __readScope: { scope: 'own_and_reports' } }));
    expect(notices(warn)).toEqual([]);
  });

  it('a logger that throws changes no answer', async () => {
    const svc = service(unitResolver([], {}), { logger: { warn: () => { throw new Error('log down'); } } });
    expect(ownersOf(await svc.buildReadFilter('account', as({ __readScope: DEPTH })))).toEqual(REACH);
  });
});
