// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app-authored elevation is judged by its caller's organization wall —
 * the module's own pins. The real-stack half (an
 * action body, a system hook and a system flow, under `isolated`, `group` and
 * `single`, on a local and on a federated object) is
 * `packages/plugins/organizations/src/elevated-organization-wall*.wall.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { appAuthoredSystemContext, markAppAutomationElevation, markFlowWriteReferenceCheck, markRunCaller, runCallerGuest } from '@objectstack/core';
import type { TenantLayer0Verdict } from '@objectstack/spec/security';

import {
  appAutomationWallCaller,
  applyAppAutomationOrganizationWall,
  callerMayLackOrganization,
  carriesDoorFacts,
  RunCallerFactsMemo,
  type AppAutomationWallDeps,
  type CallerLayer0Answer,
} from './app-automation-organization-wall.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';

const DENY: TenantLayer0Verdict = { kind: 'deny' };
const ORG_A: TenantLayer0Verdict = { kind: 'organization', organizationId: 'org_a' };
const UNION: TenantLayer0Verdict = { kind: 'organizations', organizationIds: ['org_a', 'org_b'] };
const NONE: TenantLayer0Verdict = { kind: 'none' };

const filterOf = (v: TenantLayer0Verdict): Record<string, unknown> | null =>
  v.kind === 'deny'
    ? RLS_DENY_FILTER
    : v.kind === 'organization'
      ? { organization_id: v.organizationId }
      : v.kind === 'organizations'
        ? { organization_id: { $in: v.organizationIds } }
        : null;

/** Deps whose verdict is `verdict`; every seam recorded. */
function depsFor(
  verdict: TenantLayer0Verdict,
  over: Partial<AppAutomationWallDeps> & { crossed?: boolean; inScope?: boolean } = {},
) {
  const answer: CallerLayer0Answer = { layer0: filterOf(verdict), tenantLayer0Verdict: verdict, crossedByPlatformAdmin: over.crossed ?? false };
  const deps = {
    isFederated: vi.fn((_object: string) => false),
    completeCaller: vi.fn(async (c: Record<string, unknown>) => ({ ...c, permissions: [], accessible_org_ids: ['org_a'] })),
    callerLayer0: vi.fn(async () => answer),
    delegatorLayer0: vi.fn(async (): Promise<CallerLayer0Answer | null> => null),
    rowInScope: vi.fn(async () => over.inScope ?? true),
    notFound: vi.fn((object: string, id: unknown) => Object.assign(new Error(`not found ${object} ${String(id)}`), { code: 'RECORD_NOT_FOUND', status: 404 })),
    ...over,
  };
  return deps as typeof deps & AppAutomationWallDeps;
}

// The request's envelope an action body and a hook spread (the caller's door facts carried).
const DOOR = { userId: 'u_alice', positions: ['member'], permissions: [], accessible_org_ids: ['org_a'] };
const actionBody = (extra: Record<string, unknown> = {}) => markAppAutomationElevation({ isSystem: true, ...DOOR, ...extra }, 'action');
const systemHook = (extra: Record<string, unknown> = {}) => markAppAutomationElevation({ isSystem: true, ...DOOR, ...extra }, 'hook');
// The envelope a `runAs: 'system'` run's data nodes really carry (`resolveRunDataContext`'s
// system arm, service-automation): no positions or permission sets, the caller's membership
// set and rung only when the run context carried them, the reference-check mark.
const systemFlow = (extra: Record<string, unknown> = {}) =>
  markFlowWriteReferenceCheck({
    isSystem: true,
    actor: 'svc:flow:sweep',
    userId: 'u_alice',
    accessible_org_ids: ['org_a'],
    flowRunId: 'run_1',
    ...extra,
  } as Record<string, unknown>);

const refusalOf = async (run: () => Promise<unknown>): Promise<{ code?: string; status?: number; message?: string }> => {
  try {
    await run();
  } catch (e) {
    return e as { code?: string; status?: number; message?: string };
  }
  throw new Error('expected a refusal');
};

describe('on behalf of a delegator, an app-authored elevation is bounded by the delegator’s organization reach as well as the caller’s (ADR-0090 D10)', () => {
  const CALLER_A_C: TenantLayer0Verdict = { kind: 'organizations', organizationIds: ['org_a', 'org_c'] };
  const DELEGATOR_A: TenantLayer0Verdict = { kind: 'organizations', organizationIds: ['org_a'] };
  const delegatorAnswer = (verdict: TenantLayer0Verdict): CallerLayer0Answer => ({ layer0: filterOf(verdict), tenantLayer0Verdict: verdict });
  const onBehalf = (extra: Record<string, unknown> = {}) =>
    actionBody({ tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_c'], onBehalfOf: { userId: 'u_delegator' }, ...extra });
  const delegatedDeps = (delegator: TenantLayer0Verdict = DELEGATOR_A) =>
    depsFor(CALLER_A_C, { delegatorLayer0: vi.fn(async () => delegatorAnswer(delegator)) });

  it('a read is always judged, and takes both walls: the filters AND-composed, the verdict their intersection', async () => {
    const deps = delegatedDeps();
    const opCtx: any = { object: 'task', operation: 'find', context: onBehalf(), ast: { object: 'task', where: { a: 1 } } };
    await applyAppAutomationOrganizationWall(opCtx, deps);
    expect(deps.callerLayer0).toHaveBeenCalledTimes(1);
    expect(deps.delegatorLayer0).toHaveBeenCalledWith(expect.objectContaining({ onBehalfOf: { userId: 'u_delegator' }, isSystem: false }), 'task', 'find');
    expect(opCtx.ast.where).toEqual({
      $and: [{ a: 1 }, { $and: [{ organization_id: { $in: ['org_a', 'org_c'] } }, { organization_id: { $in: ['org_a'] } }] }],
    });
    expect(opCtx.tenantLayer0Verdict).toEqual({ kind: 'organizations', organizationIds: ['org_a'] });
  });

  it('a write naming, in its data or its options, an organization the caller holds and the delegator does not is refused 403', async () => {
    const named = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: onBehalf(), data: { name: 'x', organization_id: 'org_c' } }, delegatedDeps()),
    );
    expect([named.code, named.status]).toEqual(['PERMISSION_DENIED', 403]);
    for (const operation of ['insert', 'update', 'delete']) {
      const bag = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'task', operation, context: onBehalf(), options: { tenantId: 'org_c' }, data: { name: 'x' }, ast: {} }, delegatedDeps()),
      );
      expect([bag.code, bag.status]).toEqual(['PERMISSION_DENIED', 403]);
    }
  });

  it('a by-id write is checked against the composed wall', async () => {
    const deps = { ...delegatedDeps(), rowInScope: vi.fn(async () => false) };
    const e = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: onBehalf(), data: { id: 't_9', name: 'x' } }, deps),
    );
    expect([e.code, e.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    expect(deps.rowInScope).toHaveBeenCalledWith(
      'task',
      't_9',
      { $and: [{ organization_id: { $in: ['org_a', 'org_c'] } }, { organization_id: { $in: ['org_a'] } }] },
      expect.anything(),
    );
  });

  it('two walls with no organization in common are the deny sentinel, by reference', async () => {
    const opCtx: any = { object: 'task', operation: 'delete', context: onBehalf(), ast: { object: 'task' } };
    await applyAppAutomationOrganizationWall(opCtx, delegatedDeps({ kind: 'organization', organizationId: 'org_z' }));
    expect(opCtx.ast.where).toBe(RLS_DENY_FILTER);
    expect(opCtx.tenantLayer0Verdict).toEqual(DENY);
  });

  it('the driver check judges every explicit key on an insert’s landing, and by the composed wall', async () => {
    const opCtx: any = { object: 'task', operation: 'insert', context: onBehalf(), data: { name: 'x' } };
    await applyAppAutomationOrganizationWall(opCtx, delegatedDeps());
    expect(opCtx.driverTenantScopeCheck.judgesEveryExplicitKey).toBe(true);
    const e = await refusalOf(async () => opCtx.driverTenantScopeCheck.judge({ tenantId: 'org_c' }));
    expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(opCtx.driverTenantScopeCheck.judge({ tenantId: 'org_a' })).toEqual({ tenantId: 'org_a' });
  });

  it('a refusal of the delegator itself (missing, or not a member of the active organization) refuses the operation, every verb', async () => {
    const refusal = Object.assign(new Error('delegator refused'), { code: 'PERMISSION_DENIED', status: 403 });
    for (const operation of ['find', 'insert', 'update', 'delete']) {
      const deps = depsFor(CALLER_A_C, { delegatorLayer0: vi.fn(async () => { throw refusal; }) });
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'task', operation, context: onBehalf(), data: { name: 'x' }, ast: { where: { a: 1 } } }, deps),
      );
      expect(e).toBe(refusal);
    }
  });

  it('a refusal the delegator’s wall decides names the delegator; one the caller’s own wall decides does not', async () => {
    const byDelegator = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: onBehalf(), data: { name: 'x', organization_id: 'org_c' } }, delegatedDeps()),
    );
    expect(byDelegator.message).toContain('delegator');
    const bagByDelegator = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: onBehalf(), options: { tenantId: 'org_c' }, data: { name: 'x' }, ast: {} }, delegatedDeps()),
    );
    expect(bagByDelegator.message).toContain('delegator');
    const insert: any = { object: 'task', operation: 'insert', context: onBehalf(), data: { name: 'x' } };
    await applyAppAutomationOrganizationWall(insert, delegatedDeps());
    expect((await refusalOf(async () => insert.driverTenantScopeCheck.judge({ tenantId: 'org_c' }))).message).toContain('delegator');
    expect((await refusalOf(async () => insert.driverTenantScopeCheck.judge({ tenantId: 'org_z' }))).message).not.toContain('delegator');
    const byCaller = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: onBehalf(), data: { name: 'x', organization_id: 'org_z' } }, delegatedDeps()),
    );
    expect([byCaller.code, byCaller.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(byCaller.message).not.toContain('delegator');
  });

  it('a delegator’s wall that leaves no organization refuses a write, naming the delegator', async () => {
    const deps = delegatedDeps({ kind: 'organization', organizationId: 'org_z' });
    const e = await refusalOf(() => applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: onBehalf(), data: { name: 'x' }, ast: { where: { a: 1 } } }, deps));
    expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(e.message).toContain('delegator');
    expect(e.message).not.toContain('has no active organization');
  });

  it('an envelope that names a delegator with no principal of its own is refused, every verb, before any wall is asked', async () => {
    for (const operation of ['find', 'insert', 'update', 'delete']) {
      const deps = delegatedDeps();
      const context = markAppAutomationElevation({ isSystem: true, tenantId: 'org_a', onBehalfOf: { userId: 'u_delegator' } }, 'action');
      const e = await refusalOf(() => applyAppAutomationOrganizationWall({ object: 'task', operation, context, data: { name: 'x' }, ast: { where: {} } }, deps));
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      expect(deps.callerLayer0).not.toHaveBeenCalled();
      expect(deps.delegatorLayer0).not.toHaveBeenCalled();
    }
  });

  it('an envelope that names a delegator with permission sets and no user is bounded by both walls', async () => {
    const deps = delegatedDeps();
    const context = markAppAutomationElevation(
      { isSystem: true, tenantId: 'org_a', permissions: ['member_default'], accessible_org_ids: ['org_a', 'org_c'], onBehalfOf: { userId: 'u_delegator' } },
      'action',
    );
    const opCtx: any = { object: 'task', operation: 'find', context, ast: { object: 'task', where: { a: 1 } } };
    await applyAppAutomationOrganizationWall(opCtx, deps);
    expect(opCtx.tenantLayer0Verdict).toEqual({ kind: 'organizations', organizationIds: ['org_a'] });
  });

  it('a delegator who narrows nothing leaves the caller’s own answer: no predicate composed, no by-id read, the recycle bin’s verbs unrecorded', async () => {
    const deps = depsFor(CALLER_A_C, { delegatorLayer0: vi.fn(async () => delegatorAnswer(CALLER_A_C)) });
    const read: any = { object: 'task', operation: 'find', context: onBehalf(), ast: { object: 'task', where: { a: 1 } } };
    await applyAppAutomationOrganizationWall(read, deps);
    expect(deps.delegatorLayer0).toHaveBeenCalledTimes(1);
    expect(read.ast.where).toEqual({ a: 1 });
    expect(read.tenantLayer0Verdict).toBeUndefined();
    await applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: onBehalf(), data: { id: 't_9', name: 'x' } }, deps);
    expect(deps.rowInScope).not.toHaveBeenCalled();
    for (const operation of ['purge', 'restore']) {
      const bin: any = { object: 'task', operation, context: onBehalf() };
      await applyAppAutomationOrganizationWall(bin, deps);
      expect(bin.tenantLayer0Verdict).toBeUndefined();
    }
  });

  it('a delegator who narrows the caller’s wall: the recycle bin’s purge takes the composed verdict as recorded, and its restore is refused naming the delegator', async () => {
    const purge: any = { object: 'task', operation: 'purge', context: onBehalf() };
    await applyAppAutomationOrganizationWall(purge, delegatedDeps());
    expect(purge.tenantLayer0Verdict).toEqual({ kind: 'organizations', organizationIds: ['org_a'] });
    const restore = await refusalOf(() => applyAppAutomationOrganizationWall({ object: 'task', operation: 'restore', context: onBehalf() }, delegatedDeps()));
    expect([restore.code, restore.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(restore.message).toContain('delegator');
    const denied = await refusalOf(() =>
      applyAppAutomationOrganizationWall({ object: 'task', operation: 'purge', context: onBehalf() }, delegatedDeps({ kind: 'organization', organizationId: 'org_z' })),
    );
    expect([denied.code, denied.status]).toEqual(['PERMISSION_DENIED', 403]);
    expect(denied.message).toContain('delegator');
  });

  it('the delegator’s wall is asked beside the caller’s, from the envelope, not after the caller’s facts resolve', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const deps = depsFor(CALLER_A_C, {
      delegatorLayer0: vi.fn(async () => delegatorAnswer(DELEGATOR_A)),
      completeCaller: vi.fn(async (c: Record<string, unknown>) => {
        await held;
        return { ...c, permissions: [], accessible_org_ids: ['org_a', 'org_c'] };
      }),
    });
    const opCtx: any = { object: 'task', operation: 'find', context: onBehalf({ accessible_org_ids: undefined }), ast: { object: 'task', where: { a: 1 } } };
    const running = applyAppAutomationOrganizationWall(opCtx, deps);
    await vi.waitFor(() => expect(deps.delegatorLayer0).toHaveBeenCalledTimes(1));
    expect(deps.callerLayer0).not.toHaveBeenCalled();
    release();
    await running;
    expect(opCtx.tenantLayer0Verdict).toEqual({ kind: 'organizations', organizationIds: ['org_a'] });
  });

  it('control: a caller acting for nobody asks no delegator, and keeps the engine’s projection and its landing judgement', async () => {
    const deps = delegatedDeps();
    const read: any = { object: 'task', operation: 'find', context: actionBody({ tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_c'] }), ast: { object: 'task', where: { a: 1 } } };
    await applyAppAutomationOrganizationWall(read, deps);
    expect(deps.callerLayer0).not.toHaveBeenCalled();
    expect(deps.delegatorLayer0).not.toHaveBeenCalled();
    expect(read.ast.where).toEqual({ a: 1 });
    const insert: any = { object: 'task', operation: 'insert', context: actionBody({ tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_c'] }), data: { name: 'x' } };
    await applyAppAutomationOrganizationWall(insert, deps);
    expect(insert.driverTenantScopeCheck.judgesEveryExplicitKey).toBeUndefined();
  });
});

describe('an app-authored elevation is judged by its caller’s organization wall', () => {
  for (const [kind, context] of [
    ['an action body', actionBody],
    ['a system hook', systemHook],
    ['a system flow', systemFlow],
  ] as const) {
    describe(kind, () => {
      it('with no active organization, a read takes the deny sentinel, by reference, and records the verdict', async () => {
        const where = { status: 'open' };
        const opCtx: any = { object: 'task', operation: 'find', context: context(), ast: { object: 'task', where } };
        await applyAppAutomationOrganizationWall(opCtx, depsFor(DENY));
        expect(opCtx.ast.where).toEqual({ $and: [where, RLS_DENY_FILTER] });
        expect(opCtx.ast.where.$and[1]).toBe(RLS_DENY_FILTER);
        expect(opCtx.tenantLayer0Verdict).toEqual(DENY);
        for (const operation of ['findOne', 'count', 'aggregate']) {
          const bare: any = { object: 'task', operation, context: context(), ast: { object: 'task' } };
          await applyAppAutomationOrganizationWall(bare, depsFor(DENY));
          expect(bare.ast.where).toBe(RLS_DENY_FILTER);
        }
      });

      it('with no active organization, every write but a removal is refused 403 PERMISSION_DENIED naming the missing active organization', async () => {
        for (const operation of ['insert', 'update', 'transfer', 'restore']) {
          const opCtx: any = { object: 'task', operation, context: context(), data: { name: 'x' } };
          const e = await refusalOf(() => applyAppAutomationOrganizationWall(opCtx, depsFor(DENY)));
          expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
          expect(e.message).toContain('has no active organization');
        }
      });

      it('with no active organization, a predicate delete or purge matches nothing: the read rule, not a refusal', async () => {
        for (const operation of ['delete', 'purge']) {
          const opCtx: any = { object: 'task', operation, context: context(), ast: { object: 'task', where: { status: 'done' } } };
          await applyAppAutomationOrganizationWall(opCtx, depsFor(DENY));
          expect(opCtx.ast.where).toEqual({ $and: [{ status: 'done' }, RLS_DENY_FILTER] });
          expect(opCtx.ast.where.$and[1]).toBe(RLS_DENY_FILTER);
          expect(opCtx.tenantLayer0Verdict).toEqual(DENY);
        }
      });

      it('with no active organization, a by-id delete or purge answers as a row that is not there', async () => {
        for (const operation of ['delete', 'purge']) {
          const deps = depsFor(DENY);
          const e = await refusalOf(() =>
            applyAppAutomationOrganizationWall({ object: 'task', operation, context: context(), options: { where: { id: 't_9' } } }, deps),
          );
          expect([e.code, e.status]).toEqual(['RECORD_NOT_FOUND', 404]);
          expect(deps.rowInScope).not.toHaveBeenCalled();
        }
      });

      it('control: a caller with an active organization and its membership set reads under the engine’s scope of its own wall', async () => {
        const deps = depsFor(ORG_A);
        const opCtx: any = { object: 'task', operation: 'find', context: context({ tenantId: 'org_a' }), ast: { object: 'task', where: { a: 1 } } };
        await applyAppAutomationOrganizationWall(opCtx, deps);
        expect(deps.callerLayer0).not.toHaveBeenCalled();
        expect(deps.completeCaller).not.toHaveBeenCalled();
        expect(opCtx.ast.where).toEqual({ a: 1 });
      });

      it("control: where the caller's wall contributes nothing (an object outside tenancy), the read is left as it came", async () => {
        const opCtx: any = { object: 'catalog', operation: 'find', context: context(), ast: { object: 'catalog', where: { a: 1 } } };
        await applyAppAutomationOrganizationWall(opCtx, depsFor(NONE));
        expect(opCtx.ast.where).toEqual({ a: 1 });
        await expect(
          applyAppAutomationOrganizationWall({ object: 'catalog', operation: 'insert', context: context() }, depsFor(NONE)),
        ).resolves.toBeUndefined();
      });
    });
  }

  describe('the caller’s wall is applied whole, not only its denial', () => {
    it('a group member with no active organization reads the union: the filter and the verdict are the wall’s', async () => {
      const opCtx: any = { object: 'task', operation: 'find', context: systemFlow({ accessible_org_ids: ['org_a', 'org_b'] }), ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(UNION));
      expect(opCtx.ast.where).toEqual({ organization_id: { $in: ['org_a', 'org_b'] } });
      expect(opCtx.tenantLayer0Verdict).toEqual(UNION);
    });

    it('a predicate write matches only rows the wall admits', async () => {
      const opCtx: any = { object: 'task', operation: 'update', context: actionBody(), ast: { object: 'task', where: { status: 'open' } }, data: { status: 'x' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(UNION));
      expect(opCtx.ast.where).toEqual({ $and: [{ status: 'open' }, { organization_id: { $in: ['org_a', 'org_b'] } }] });
    });

    it('a by-id write of a row the wall does not admit answers as a row that is not there', async () => {
      const deps = depsFor(UNION, { inScope: false });
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: actionBody(), data: { id: 't_9', status: 'x' } }, deps),
      );
      expect([e.code, e.status]).toEqual(['RECORD_NOT_FOUND', 404]);
      expect(deps.rowInScope).toHaveBeenCalledWith('task', 't_9', { organization_id: { $in: ['org_a', 'org_b'] } }, expect.anything());
    });

    it('control: a by-id write of a row the wall admits passes on', async () => {
      await expect(
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'update', context: actionBody(), data: { id: 't_1', status: 'x' } },
          depsFor(UNION, { inScope: true }),
        ),
      ).resolves.toBeUndefined();
    });

    it('a write never names an organization the wall does not admit', async () => {
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'update', context: actionBody(), data: { id: 't_1', organization_id: 'org_z' } },
          depsFor(UNION),
        ),
      );
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
    });

    it('an insert with no active organization has nowhere to land on a walled tenant object, a crossing operator’s included', async () => {
      for (const deps of [depsFor(UNION), depsFor(NONE, { crossed: true })]) {
        const e = await refusalOf(() =>
          applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: actionBody(), data: { name: 'x' } }, deps),
        );
        expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      }
    });
  });

  describe('a federated object, where the engine projects no driver scope', () => {
    it('is judged for a caller with an active organization: its read takes the caller’s filter', async () => {
      const deps = depsFor(ORG_A, { isFederated: vi.fn(() => true) });
      const opCtx: any = { object: 'remote', operation: 'find', context: actionBody({ tenantId: 'org_a' }), ast: { object: 'remote' } };
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(opCtx.ast.where).toEqual({ organization_id: 'org_a' });
      expect(deps.callerLayer0).toHaveBeenCalledOnce();
    });

    it('its by-id write is checked against the row it names', async () => {
      const deps = depsFor(ORG_A, { isFederated: vi.fn(() => true), inScope: false });
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'remote', operation: 'update', context: systemHook({ tenantId: 'org_a' }), data: { id: 'r_b1', touched: 'x' } }, deps),
      );
      expect([e.code, e.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    });

    it('an undeclared organization scope is refused on write and read empty, whatever the caller’s organization', async () => {
      const deps = depsFor(DENY, { isFederated: vi.fn(() => true) });
      const read: any = { object: 'remote', operation: 'find', context: actionBody({ tenantId: 'org_a' }), ast: { object: 'remote' } };
      await applyAppAutomationOrganizationWall(read, deps);
      expect(read.ast.where).toBe(RLS_DENY_FILTER);
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'remote', operation: 'update', context: actionBody({ tenantId: 'org_a' }), data: { id: 'r_1' } }, deps),
      );
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      const removal = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'remote', operation: 'delete', context: actionBody({ tenantId: 'org_a' }), data: { id: 'r_1' } }, deps),
      );
      expect([removal.code, removal.status]).toEqual(['RECORD_NOT_FOUND', 404]);
    });

    it('a deny verdict handed without its projection still walls a removal: the deny sentinel, never no wall', async () => {
      const deps = depsFor(DENY, { callerLayer0: vi.fn(async () => ({ layer0: null, tenantLayer0Verdict: DENY })) });
      const opCtx: any = { object: 'task', operation: 'delete', context: actionBody(), ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(opCtx.ast.where).toBe(RLS_DENY_FILTER);
    });
  });

  describe('the door’s facts', () => {
    it('a context without the caller’s permission sets has them resolved before the wall is asked', async () => {
      const deps = depsFor(UNION);
      await applyAppAutomationOrganizationWall({ object: 'task', operation: 'find', context: systemFlow(), ast: { object: 'task' } } as any, deps);
      expect(deps.completeCaller).toHaveBeenCalledOnce();
      const [completed] = vi.mocked(deps.callerLayer0).mock.calls[0] as unknown as [Record<string, unknown>];
      expect(completed).toMatchObject({ isSystem: false, userId: 'u_alice', permissions: [] });
    });

    it('a context that carries them is used as it is', async () => {
      const deps = depsFor(DENY);
      await applyAppAutomationOrganizationWall({ object: 'task', operation: 'find', context: actionBody(), ast: { object: 'task' } } as any, deps);
      expect(deps.completeCaller).not.toHaveBeenCalled();
    });

    it('may-lack: no active organization, an absent or empty membership set, and a platform operator are judged by the wall’s own verdict', () => {
      expect(callerMayLackOrganization({ accessible_org_ids: ['org_a'] })).toBe(true);
      expect(callerMayLackOrganization({ tenantId: 'org_a' })).toBe(true);
      expect(callerMayLackOrganization({ tenantId: 'org_a', accessible_org_ids: [] })).toBe(true);
      expect(callerMayLackOrganization({ tenantId: 'org_a', accessible_org_ids: ['org_a'], posture: 'PLATFORM_ADMIN' })).toBe(true);
      expect(callerMayLackOrganization({ tenantId: 'org_a', accessible_org_ids: ['org_a'] })).toBe(false);
    });

    it('the refusal names the missing membership for a person outside every organization, and the guest entry as such', async () => {
      const outsider = await refusalOf(() =>
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'insert', context: actionBody({ tenantId: 'org_a', accessible_org_ids: [] }) },
          depsFor(DENY),
        ),
      );
      expect(outsider.message).toContain('holds no current membership in any organization');
      const guest = await refusalOf(() =>
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'update', context: markAppAutomationElevation({ isSystem: true, principalKind: 'guest', permissions: [], accessible_org_ids: [] }, 'action'), data: { id: 't' } },
          depsFor(DENY),
        ),
      );
      expect(guest.message).toContain('the guest entry');
      expect(guest.message).not.toContain('Join or select');
    });
  });

  describe('a write that names or empties the organization, for every judged caller', () => {
    // A member with an active organization and its membership set: the
    // engine's projection already scopes its reads, so only its payload is asked.
    const member = () => actionBody({ tenantId: 'org_a' });

    it('an insert naming another organization is refused 403, though the caller has an active organization', async () => {
      const deps = depsFor(ORG_A);
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: member(), data: { name: 'x', organization_id: 'org_b' } }, deps),
      );
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      expect(deps.callerLayer0).toHaveBeenCalledOnce();
    });

    it('an update moving a row into another organization, or into none, is refused 403', async () => {
      for (const organization_id of ['org_b', null, '']) {
        const e = await refusalOf(() =>
          applyAppAutomationOrganizationWall(
            { object: 'task', operation: 'update', context: member(), data: { id: 't_1', organization_id } },
            depsFor(ORG_A),
          ),
        );
        expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      }
    });

    it('control: a write naming the caller’s own organization passes, and one naming none asks nothing', async () => {
      await expect(
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'insert', context: member(), data: { name: 'x', organization_id: 'org_a' } },
          depsFor(ORG_A),
        ),
      ).resolves.toBeUndefined();
      const quiet = depsFor(ORG_A);
      await applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: member(), data: { name: 'x' } }, quiet);
      expect(quiet.callerLayer0).not.toHaveBeenCalled();
    });

    it('control: an object outside the wall admits any organization the payload names', async () => {
      await expect(
        applyAppAutomationOrganizationWall(
          { object: 'catalog', operation: 'insert', context: member(), data: { organization_id: 'org_b' } },
          depsFor(NONE),
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('a write is judged as it will be stored', () => {
    const member = () => actionBody({ tenantId: 'org_a' });

    it('a judging seam goes on every insert and update, and the caller’s own organization asks no verdict', async () => {
      for (const operation of ['insert', 'update']) {
        const deps = depsFor(ORG_A);
        const opCtx: any = { object: 'task', operation, context: member(), data: { id: 't_1', name: 'x' }, ast: { object: 'task' } };
        await applyAppAutomationOrganizationWall(opCtx, deps);
        expect(typeof opCtx.postHookWriteImageCheck?.evaluate).toBe('function');
        // A predicate update has asked once already, for its event; the seam asks nothing more.
        vi.mocked(deps.callerLayer0).mockClear();
        await opCtx.postHookWriteImageCheck.evaluate([{ id: 't_1', organization_id: 'org_a' }]);
        expect(deps.callerLayer0).not.toHaveBeenCalled();
      }
    });

    it('a stored row in an organization the wall does not admit is refused 403, and an update left in none', async () => {
      const insert: any = { object: 'task', operation: 'insert', context: member(), data: { name: 'x' } };
      await applyAppAutomationOrganizationWall(insert, depsFor(ORG_A));
      const placed = await refusalOf(() => insert.postHookWriteImageCheck.evaluate([{ name: 'x', organization_id: 'org_b' }]));
      expect([placed.code, placed.status]).toEqual(['PERMISSION_DENIED', 403]);
      const update: any = { object: 'task', operation: 'update', context: member(), data: { id: 't_1', touched: 'x' } };
      await applyAppAutomationOrganizationWall(update, depsFor(ORG_A));
      const emptied = await refusalOf(() => update.postHookWriteImageCheck.evaluate([{ id: 't_1', organization_id: null }]));
      expect([emptied.code, emptied.status]).toEqual(['PERMISSION_DENIED', 403]);
    });

    it('control: an organization the wall admits is stored, and a wall with no parts admits any', async () => {
      const union: any = { object: 'task', operation: 'insert', context: member(), data: { name: 'x' } };
      await applyAppAutomationOrganizationWall(union, depsFor(UNION));
      await expect(union.postHookWriteImageCheck.evaluate([{ organization_id: 'org_b' }])).resolves.toBeUndefined();
      const none: any = { object: 'catalog', operation: 'insert', context: member(), data: { name: 'x' } };
      await applyAppAutomationOrganizationWall(none, depsFor(NONE));
      await expect(none.postHookWriteImageCheck.evaluate([{ organization_id: 'org_b' }])).resolves.toBeUndefined();
    });

    it('a seam installed before it is kept: it runs first, and is told it ran', async () => {
      const prior = { evaluate: vi.fn(), honoured: false };
      const opCtx: any = { object: 'task', operation: 'insert', context: member(), data: { name: 'x' }, postHookWriteImageCheck: prior };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(ORG_A));
      await opCtx.postHookWriteImageCheck.evaluate([{ name: 'x' }]);
      expect(prior.evaluate).toHaveBeenCalledOnce();
      expect(prior.honoured).toBe(true);
    });

    it('control: a platform writer’s own system write gets no seam', async () => {
      const opCtx: any = { object: 'task', operation: 'insert', context: { isSystem: true, tenantId: 'org_a' }, data: { name: 'x' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(ORG_A));
      expect(opCtx.postHookWriteImageCheck).toBeUndefined();
    });
  });

  describe('the option bag never widens an elevation past its caller’s wall', () => {
    const member = () => actionBody({ tenantId: 'org_a' });

    it('a read whose bag names or clears an organization scope takes the caller’s wall on its predicate', async () => {
      for (const options of [{ tenantId: 'org_b' }, { tenantIds: ['org_a', 'org_b'] }, { tenantId: null }, { tenantId: '' }]) {
        const read: any = { object: 'task', operation: 'find', context: member(), options, ast: { object: 'task', where: { a: 1 } } };
        await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
        expect(read.ast.where).toEqual({ $and: [{ a: 1 }, { organization_id: 'org_a' }] });
        expect(read.tenantLayer0Verdict).toEqual(ORG_A);
      }
    });

    it('a write whose bag names an organization outside the wall, or clears the key, is refused 403', async () => {
      for (const operation of ['update', 'delete', 'purge']) {
        for (const options of [{ tenantId: 'org_b' }, { tenantIds: ['org_a', 'org_b'] }, { tenantId: null }]) {
          const e = await refusalOf(() =>
            applyAppAutomationOrganizationWall({ object: 'task', operation, context: member(), options, ast: {} }, depsFor(ORG_A)),
          );
          expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
        }
      }
    });

    it('a denied caller’s delete keeps the read rule: it matches nothing', async () => {
      const opCtx: any = { object: 'task', operation: 'delete', context: actionBody(), options: { tenantId: 'org_b' }, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(DENY));
      expect(opCtx.ast.where).toBe(RLS_DENY_FILTER);
    });

    it('the bag the engine builds the driver’s options from is judged there: a write’s past the wall is refused', async () => {
      for (const operation of ['insert', 'update', 'delete', 'purge']) {
        const write: any = { object: 'task', operation, context: member(), options: {}, data: { name: 'x' }, ast: { object: 'task' } };
        await applyAppAutomationOrganizationWall(write, depsFor(ORG_A));
        const check = write.driverTenantScopeCheck;
        for (const asked of [{ tenantId: 'org_b' }, { tenantId: null }, { tenantIds: ['org_a', 'org_b'] }]) {
          const e = await refusalOf(async () => check.judge(asked));
          expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
        }
        expect(check.judge({ tenantId: 'org_a' })).toEqual({ tenantId: 'org_a' });
      }
    });

    it('a read’s bag past the wall is narrowed to it there; a cleared key is left to the operation’s own scope', async () => {
      const read: any = { object: 'task', operation: 'find', context: member(), options: {}, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
      const check = read.driverTenantScopeCheck;
      expect(check.judge({ tenantId: 'org_b' })).toEqual({ tenantId: RLS_DENY_FILTER.id, tenantIds: undefined });
      expect(check.judge({ tenantIds: ['org_a', 'org_b'] })).toEqual({ tenantId: undefined, tenantIds: ['org_a'] });
      expect(check.judge({ tenantIds: ['org_b'] })).toEqual({ tenantId: undefined, tenantIds: [RLS_DENY_FILTER.id] });
      expect(check.judge({ tenantId: null })).toEqual({ tenantId: undefined, tenantIds: undefined });
      expect(check.judge({ tenantId: 'org_a' })).toEqual({ tenantId: 'org_a' });
    });

    it('where the verdict is worked out, the check judges by it: a union member’s bag inside the union passes', async () => {
      const opCtx: any = { object: 'task', operation: 'update', context: member(), options: { tenantIds: ['org_a'] }, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(UNION));
      expect(opCtx.driverTenantScopeCheck.judge({ tenantIds: ['org_a', 'org_b'] })).toEqual({ tenantIds: ['org_a', 'org_b'] });
    });

    it('a denied caller’s delete keeps the read rule at the driver too: its bag is narrowed, not refused', async () => {
      const opCtx: any = { object: 'task', operation: 'delete', context: actionBody(), options: { tenantId: 'org_b' }, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(DENY));
      expect(opCtx.driverTenantScopeCheck.judge({ tenantId: 'org_b' })).toEqual({ tenantId: RLS_DENY_FILTER.id, tenantIds: undefined });
    });

    it('the bag itself is left as the body passed it', async () => {
      const options = { where: {}, tenantId: 'org_a' };
      const opCtx: any = { object: 'task', operation: 'find', context: member(), options, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, depsFor(ORG_A));
      expect(Object.getOwnPropertyDescriptor(options, 'tenantId')).toMatchObject({ value: 'org_a', writable: true, enumerable: true });
    });

    it('control: a bag naming an organization the wall admits passes, and a wall with no parts admits any', async () => {
      const own: any = { object: 'task', operation: 'update', context: member(), options: { tenantId: 'org_a' }, ast: { object: 'task' } };
      await expect(applyAppAutomationOrganizationWall(own, depsFor(ORG_A))).resolves.toBeUndefined();
      const union: any = { object: 'task', operation: 'update', context: member(), options: { tenantIds: ['org_a', 'org_b'] }, ast: { object: 'task' } };
      await expect(applyAppAutomationOrganizationWall(union, depsFor(UNION))).resolves.toBeUndefined();
      const none: any = { object: 'catalog', operation: 'delete', context: member(), options: { tenantId: 'org_b' }, ast: { object: 'catalog' } };
      await expect(applyAppAutomationOrganizationWall(none, depsFor(NONE))).resolves.toBeUndefined();
    });

    it('a tenantIds array is judged by what it holds, not by what its own iterator yields', async () => {
      const read: any = { object: 'task', operation: 'find', context: member(), options: {}, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
      const iterating = ['org_b'];
      Object.defineProperty(iterating, Symbol.iterator, { value: function* () { yield 'org_a'; } });
      expect(read.driverTenantScopeCheck.judge({ tenantIds: iterating })).toEqual({ tenantId: undefined, tenantIds: [RLS_DENY_FILTER.id] });
      const write: any = { object: 'task', operation: 'update', context: member(), options: {}, data: { name: 'x' }, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(write, depsFor(ORG_A));
      const e = await refusalOf(async () => write.driverTenantScopeCheck.judge({ tenantIds: iterating }));
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      const bagged = await refusalOf(() =>
        applyAppAutomationOrganizationWall(
          { object: 'task', operation: 'update', context: member(), options: { tenantIds: iterating }, ast: {} },
          depsFor(ORG_A),
        ),
      );
      expect([bagged.code, bagged.status]).toEqual(['PERMISSION_DENIED', 403]);
    });

    it('a tenantIds array is read once: what passes on is what was judged, whatever an element answers later', async () => {
      const read: any = { object: 'task', operation: 'find', context: member(), options: {}, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
      let reads = 0;
      const shifting: string[] = [];
      Object.defineProperty(shifting, 0, { enumerable: true, configurable: true, get: () => (reads++ === 0 ? 'org_a' : 'org_b') });
      const judged = read.driverTenantScopeCheck.judge({ tenantIds: shifting });
      expect(judged.tenantIds).not.toBe(shifting);
      expect(judged.tenantIds).toEqual(['org_a']);
      expect(judged.tenantIds).toEqual(['org_a']);
    });

    it('a tenantIds element that is not an organization id reaches past the wall: a read’s is dropped, a write’s is refused', async () => {
      const read: any = { object: 'task', operation: 'find', context: member(), options: {}, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
      expect(read.driverTenantScopeCheck.judge({ tenantIds: ['org_a', 7] })).toEqual({ tenantId: undefined, tenantIds: ['org_a'] });
      expect(read.driverTenantScopeCheck.judge({ tenantIds: [7] })).toEqual({ tenantId: undefined, tenantIds: [RLS_DENY_FILTER.id] });
      expect(read.driverTenantScopeCheck.judge({ tenantIds: 'org_b' })).toEqual({ tenantId: undefined, tenantIds: undefined });
      const write: any = { object: 'task', operation: 'update', context: member(), options: {}, data: { name: 'x' }, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(write, depsFor(ORG_A));
      for (const tenantIds of [['org_a', 7], ['org_a', ''], 'org_a']) {
        const e = await refusalOf(async () => write.driverTenantScopeCheck.judge({ tenantIds }));
        expect([e.code, e.status], JSON.stringify(tenantIds)).toEqual(['PERMISSION_DENIED', 403]);
      }
    });

    it('a tenantId is read once: what passes on is what was judged, whatever it answers later', async () => {
      const read: any = { object: 'task', operation: 'find', context: member(), options: {}, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(ORG_A));
      let reads = 0;
      const asked = {};
      Object.defineProperty(asked, 'tenantId', { enumerable: true, get: () => (reads++ === 0 ? 'org_a' : 'org_b') });
      const judged = read.driverTenantScopeCheck.judge(asked);
      expect([judged.tenantId, judged.tenantId]).toEqual(['org_a', 'org_a']);
    });

    it('control: a platform writer’s own system bag is untouched', async () => {
      const options: Record<string, unknown> = { tenantId: 'org_b' };
      const opCtx: any = { object: 'task', operation: 'update', context: { isSystem: true }, options, ast: { object: 'task' } };
      const deps = depsFor(ORG_A);
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(Object.getOwnPropertyDescriptor(options, 'tenantId')).toMatchObject({ value: 'org_b', writable: true });
      expect(opCtx.driverTenantScopeCheck).toBeUndefined();
      expect(deps.callerLayer0).not.toHaveBeenCalled();
    });
  });

  describe('the by-id check is read where the write runs', () => {
    it('the write’s own context, transaction included, is handed to the check', async () => {
      const deps = depsFor(ORG_A, { inScope: true });
      const context = { ...actionBody({ tenantId: 'org_a', posture: 'PLATFORM_ADMIN' }), transaction: { handle: 'trx_1' } };
      await applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context, data: { id: 't_1', touched: 'x' } }, deps);
      expect(vi.mocked(deps.rowInScope).mock.calls[0]?.[3]).toBe(context);
    });
  });

  describe('an external object that states no organization scope', () => {
    it('the refusal names the undeclared scope, not an active organization the caller has', async () => {
      const deps = depsFor(DENY, {
        isFederated: vi.fn(() => true),
        callerLayer0: vi.fn(async () => ({ layer0: RLS_DENY_FILTER, tenantLayer0Verdict: DENY, undeclaredExternalScopePosture: 'isolated' as const })),
      });
      const e = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'remote', operation: 'update', context: actionBody({ tenantId: 'org_a' }), data: { id: 'r_1' } }, deps),
      );
      expect([e.code, e.status]).toEqual(['PERMISSION_DENIED', 403]);
      expect(e.message).toContain('states none the organization wall can enforce');
      expect(e.message).not.toContain('no active organization');
    });
  });

  describe('the caller’s facts, once per run', () => {
    it('a run’s caller is resolved once, a different run or user resolves again, and an operation of no run is never memoised', async () => {
      const memo = new RunCallerFactsMemo<string>();
      const load = vi.fn(async () => 'facts');
      await memo.resolve('run_1', 'u_a', 'org_a', load);
      await memo.resolve('run_1', 'u_a', 'org_a', load);
      expect(load).toHaveBeenCalledTimes(1);
      await memo.resolve('run_2', 'u_a', 'org_a', load);
      await memo.resolve('run_1', 'u_b', 'org_a', load);
      await memo.resolve(undefined, 'u_a', 'org_a', load);
      await memo.resolve(undefined, 'u_a', 'org_a', load);
      expect(load).toHaveBeenCalledTimes(5);
    });

    it('a failed resolution is not kept, and an entry expires', async () => {
      let t = 0;
      const memo = new RunCallerFactsMemo<string>(256, 1_000, () => t);
      const failing = vi.fn(async () => {
        throw new Error('store down');
      });
      await expect(memo.resolve('run_1', 'u_a', undefined, failing)).rejects.toThrow('store down');
      const load = vi.fn(async () => 'facts');
      await memo.resolve('run_1', 'u_a', undefined, load);
      t = 2_000;
      await memo.resolve('run_1', 'u_a', undefined, load);
      expect(load).toHaveBeenCalledTimes(2);
    });

    it('a context carrying the membership set and a rung below the operator’s needs no resolution', () => {
      expect(carriesDoorFacts({ accessible_org_ids: ['org_a'], posture: 'MEMBER' })).toBe(true);
      expect(carriesDoorFacts({ accessible_org_ids: ['org_a'], permissions: [] })).toBe(true);
      expect(carriesDoorFacts({ accessible_org_ids: ['org_a'], posture: 'PLATFORM_ADMIN' })).toBe(false);
      expect(carriesDoorFacts({ accessible_org_ids: ['org_a'] })).toBe(false);
      expect(carriesDoorFacts({ permissions: [] })).toBe(false);
    });
  });

  describe('a bulk write records the organization the engine already holds it to, for its event', () => {
    const bulk = (operation: string, context: unknown, extra: Record<string, unknown> = {}): any => ({
      object: 'task', operation, context, ...(operation === 'update' ? { data: { stage: 'done' } } : {}), ast: { object: 'task', where: { a: 1 } }, ...extra,
    });
    const scheduled = (extra: Record<string, unknown> = {}) =>
      markFlowWriteReferenceCheck({ isSystem: true, actor: 'svc:flow:sweep', positions: [], permissions: [], flowRunId: 'run_s', tenantId: 'org_a', ...extra } as Record<string, unknown>);

    for (const [kind, context] of [['an action body', actionBody], ['a system hook', systemHook], ['a system flow', systemFlow]] as const) {
      it(`${kind} of an ordinary caller: the verdict is recorded and the predicate is left as it came`, async () => {
        for (const verdict of [ORG_A, UNION]) {
          for (const operation of ['update', 'delete']) {
            const deps = depsFor(verdict);
            const opCtx = bulk(operation, context({ tenantId: 'org_a' }));
            await applyAppAutomationOrganizationWall(opCtx, deps);
            expect(opCtx.tenantLayer0Verdict).toEqual(verdict);
            expect(opCtx.ast.where).toEqual({ a: 1 });
            expect(deps.completeCaller).not.toHaveBeenCalled();
          }
        }
      });
    }

    it('it is asked over the facts the engine scopes by, with no exemption to grant', async () => {
      const deps = depsFor(UNION);
      await applyAppAutomationOrganizationWall(bulk('update', systemFlow({ tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b'] })), deps);
      expect(vi.mocked(deps.callerLayer0).mock.calls).toEqual([
        [{ tenantId: 'org_a', accessible_org_ids: ['org_a', 'org_b'], positions: [], permissions: [], posture: 'MEMBER' }, 'task', 'update'],
      ]);
    });

    it('a verdict that names no organization records nothing, so the driver scope stays as it was, and refuses nothing', async () => {
      for (const verdict of [NONE, DENY]) {
        for (const context of [systemFlow({ tenantId: 'org_a' }), scheduled()]) {
          for (const operation of ['update', 'delete']) {
            const opCtx = bulk(operation, context);
            await applyAppAutomationOrganizationWall(opCtx, depsFor(verdict));
            expect(opCtx.tenantLayer0Verdict).toBeUndefined();
            expect(opCtx.ast.where).toEqual({ a: 1 });
          }
        }
      }
    });

    it('a by-id write, an insert, a read and a purge ask nothing', async () => {
      const deps = depsFor(ORG_A);
      for (const context of [systemFlow({ tenantId: 'org_a' }), scheduled()]) {
        for (const opCtx of [
          bulk('update', context, { ast: undefined, data: { id: 't_1', stage: 'done' } }),
          bulk('insert', context, { ast: undefined, data: { stage: 'done' } }),
          bulk('find', context),
          bulk('purge', context),
        ]) {
          await applyAppAutomationOrganizationWall(opCtx, deps);
          expect(opCtx.tenantLayer0Verdict).toBeUndefined();
        }
      }
      expect(deps.callerLayer0).not.toHaveBeenCalled();
    });

    it('a delegator who narrows nothing leaves the caller’s own organization recorded', async () => {
      const deps = depsFor(ORG_A, { delegatorLayer0: vi.fn(async (): Promise<CallerLayer0Answer> => ({ layer0: filterOf(ORG_A), tenantLayer0Verdict: ORG_A })) });
      const opCtx = bulk('update', actionBody({ tenantId: 'org_a', onBehalfOf: { userId: 'u_delegator' } }));
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(opCtx.tenantLayer0Verdict).toEqual(ORG_A);
      expect(opCtx.ast.where).toEqual({ a: 1 });
    });

    it('a scheduled run that declares an organization is recorded with that one and no other, `group` included', async () => {
      // `group` answers with the set the context carries; a schedule carries none, and is scoped by equality.
      for (const verdict of [ORG_A, { kind: 'organizations', organizationIds: ['org_a'] } as TenantLayer0Verdict]) {
        for (const operation of ['update', 'delete']) {
          const deps = depsFor(verdict);
          const opCtx = bulk(operation, scheduled());
          await applyAppAutomationOrganizationWall(opCtx, deps);
          expect(vi.mocked(deps.callerLayer0).mock.calls[0]?.[0]).toMatchObject({ tenantId: 'org_a', accessible_org_ids: ['org_a'] });
          expect(opCtx.tenantLayer0Verdict).toEqual(ORG_A);
          expect(opCtx.ast.where).toEqual({ a: 1 });
        }
      }
    });

    it('a scheduled run records nothing where its organization would not be the rows’', async () => {
      const federated = depsFor(ORG_A, { isFederated: vi.fn(() => true) });
      const onExternal = bulk('update', scheduled());
      await applyAppAutomationOrganizationWall(onExternal, federated);
      expect(onExternal.tenantLayer0Verdict).toBeUndefined();
      for (const extra of [
        { data: { organization_id: 'org_b' } },
        { data: { organization_id: null } },
        { options: { tenantId: 'org_b' } },
        { options: { tenantId: null } },
        { context: scheduled({ tenantId: undefined }) },
      ]) {
        const deps = depsFor(ORG_A);
        const opCtx = bulk('update', scheduled(), extra);
        await applyAppAutomationOrganizationWall(opCtx, deps);
        expect(opCtx.tenantLayer0Verdict).toBeUndefined();
        expect(deps.callerLayer0).not.toHaveBeenCalled();
      }
    });

    it('a job’s bulk write records nothing, with a declared organization and with none', async () => {
      for (const context of [appAuthoredSystemContext('job'), appAuthoredSystemContext('job', { tenantId: 'org_a' })]) {
        for (const operation of ['update', 'delete']) {
          const deps = depsFor(ORG_A);
          const opCtx = bulk(operation, context);
          await applyAppAutomationOrganizationWall(opCtx, deps);
          expect(opCtx.tenantLayer0Verdict).toBeUndefined();
          expect(opCtx.ast.where).toEqual({ a: 1 });
          expect(deps.callerLayer0).not.toHaveBeenCalled();
        }
      }
    });

    it('a scheduled run keeps the record while the rows stay, and loses it when a before-hook changes their organization; nothing is refused', async () => {
      for (const [images, kept] of [
        [[{ id: 't_1', organization_id: 'org_a' }, { id: 't_2', organization_id: 'org_a' }], true],
        [[{ id: 't_1' }], true],
        [[], true],
        [[{ id: 't_1', organization_id: 'org_a' }, { id: 't_2', organization_id: 'org_b' }], false],
        [[{ id: 't_1', organization_id: null }], false],
      ] as const) {
        const opCtx = bulk('update', scheduled());
        await applyAppAutomationOrganizationWall(opCtx, depsFor(ORG_A));
        await expect(opCtx.postHookWriteImageCheck.evaluate(images)).resolves.toBeUndefined();
        expect(opCtx.tenantLayer0Verdict).toEqual(kept ? ORG_A : undefined);
      }
    });

    it('a scheduled run whose option bag a before-hook widens loses the record, and the bag passes as it came', async () => {
      const opCtx = bulk('update', scheduled());
      await applyAppAutomationOrganizationWall(opCtx, depsFor(ORG_A));
      expect(opCtx.tenantLayer0Verdict).toEqual(ORG_A);
      expect(opCtx.driverTenantScopeCheck.judge({ tenantId: 'org_b', tenantIds: undefined })).toEqual({ tenantId: 'org_b', tenantIds: undefined });
      expect(opCtx.tenantLayer0Verdict).toBeUndefined();
    });
  });

  describe('which contexts the rule reads', () => {
    it('platform system work that runs for no caller, or carries neither a run nor the mark, is unchanged', async () => {
      const deps = depsFor(DENY);
      for (const context of [
        { isSystem: true },
        { isSystem: true, userId: 'u_alice' },
        { isSystem: true, flowRunId: 'run_sched', actor: 'svc:flow:sweep' },
        markAppAutomationElevation({ isSystem: true }, 'hook'),
      ]) {
        expect(appAutomationWallCaller(context)).toBeUndefined();
        const opCtx: any = { object: 'task', operation: 'update', context, ast: { object: 'task' } };
        await expect(applyAppAutomationOrganizationWall(opCtx, deps)).resolves.toBeUndefined();
        expect(opCtx.ast.where).toBeUndefined();
      }
      expect(deps.callerLayer0).not.toHaveBeenCalled();
    });

    it('a job acts for no caller, so its reads and writes are unjudged by the wall, whatever the wall would say, with a declared organization and with none', async () => {
      for (const verdict of [DENY, ORG_A, UNION, NONE]) {
        for (const context of [appAuthoredSystemContext('job'), appAuthoredSystemContext('job', { tenantId: 'org_a' })]) {
          const deps = depsFor(verdict);
          expect(appAutomationWallCaller(context)).toBeUndefined();
          for (const operation of ['find', 'count', 'aggregate', 'insert', 'update', 'delete', 'purge']) {
            const opCtx: any = { object: 'task', operation, context, data: { name: 'x', organization_id: 'org_c' }, ast: { object: 'task', where: { a: 1 } } };
            await expect(applyAppAutomationOrganizationWall(opCtx, deps)).resolves.toBeUndefined();
            expect(opCtx.ast.where).toEqual({ a: 1 });
            expect(opCtx.tenantLayer0Verdict).toBeUndefined();
          }
          expect(deps.callerLayer0).not.toHaveBeenCalled();
          expect(deps.completeCaller).not.toHaveBeenCalled();
        }
      }
    });

    it('a decided segment of a run that began for no caller stays unjudged, though it names its decider', async () => {
      const deps = depsFor(DENY);
      const decided = markRunCaller(systemFlow({ userId: 'u_decider', accessible_org_ids: undefined }), null);
      expect(appAutomationWallCaller(decided)).toBeUndefined();
      await expect(applyAppAutomationOrganizationWall({ object: 'task', operation: 'update', context: decided, data: { id: 't' } }, deps)).resolves.toBeUndefined();
      expect(deps.callerLayer0).not.toHaveBeenCalled();
    });

    it('a decided segment is judged by the wall of the run’s caller', async () => {
      const decided = markRunCaller(
        systemFlow({ userId: 'u_decider', tenantId: 'org_a', accessible_org_ids: ['org_c'], posture: 'MEMBER' }),
        'u_alice',
      );
      const deps = depsFor(UNION, {
        completeCaller: vi.fn(async (c: Record<string, unknown>) => ({ ...c, permissions: [], accessible_org_ids: ['org_a', 'org_b'] })),
      });
      const opCtx: any = { object: 'task', operation: 'find', context: decided, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(deps.callerLayer0).toHaveBeenCalledOnce();
      expect(vi.mocked(deps.callerLayer0).mock.calls[0]?.[0]).toMatchObject({ userId: 'u_alice' });
      expect(opCtx.ast.where).toEqual({ organization_id: { $in: ['org_a', 'org_b'] } });
    });

    it('a decided segment of a run that began for a caller is judged as that caller, with none of the segment’s own facts', () => {
      const decided = markRunCaller(systemFlow({ userId: 'u_decider', posture: 'PLATFORM_ADMIN' }), 'u_alice');
      const caller = appAutomationWallCaller(decided);
      expect(caller?.callerContext.userId).toBe('u_alice');
      expect(caller?.callerContext.posture).toBeUndefined();
      expect(caller?.callerContext.accessible_org_ids).toBeUndefined();
    });

    it('a decided segment of a run a guest began is judged as the guest entry, with the guest’s facts and none of the decider’s', async () => {
      const decided = markRunCaller(
        systemFlow({ userId: 'u_decider', tenantId: 'org_a', accessible_org_ids: ['org_b'], posture: 'MEMBER', email: 'd@example.test' }),
        runCallerGuest({ tenantId: 'org_a', accessible_org_ids: [] }),
      );
      const caller = appAutomationWallCaller(decided);
      expect(caller?.decided).toBe(true);
      expect(caller?.callerContext).toMatchObject({ isSystem: false, principalKind: 'guest', tenantId: 'org_a', accessible_org_ids: [], positions: [], permissions: [] });
      for (const key of ['userId', 'posture', 'email']) expect(caller?.callerContext[key]).toBeUndefined();

      const deps = depsFor(ORG_A);
      const opCtx: any = { object: 'task', operation: 'find', context: decided, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(opCtx, deps);
      expect(deps.callerLayer0).toHaveBeenCalledOnce();
      expect(deps.completeCaller).not.toHaveBeenCalled();
      expect(opCtx.ast.where).toEqual({ organization_id: 'org_a' });
    });

    it('a decided segment of a run a guest with no organization began is denied, and its write naming an organization refused', async () => {
      const decided = markRunCaller(systemFlow({ userId: 'u_decider', tenantId: 'org_b', accessible_org_ids: ['org_b'] }), runCallerGuest());
      const caller = appAutomationWallCaller(decided);
      expect(caller?.callerContext.tenantId).toBeUndefined();
      expect(caller?.callerContext.accessible_org_ids).toBeUndefined();

      const read: any = { object: 'task', operation: 'find', context: decided, ast: { object: 'task' } };
      await applyAppAutomationOrganizationWall(read, depsFor(DENY));
      expect(read.ast.where).toEqual(RLS_DENY_FILTER);
      const refusal = await refusalOf(() =>
        applyAppAutomationOrganizationWall({ object: 'task', operation: 'insert', context: decided, data: { name: 'x', organization_id: 'org_b' } } as any, depsFor(DENY)),
      );
      expect({ code: refusal.code, status: refusal.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    });

    it("a user's own context is not an elevation and is the plain door's to judge", () => {
      expect(appAutomationWallCaller({ userId: 'u_alice', flowRunId: 'run_user' })).toBeUndefined();
      expect(appAutomationWallCaller(markAppAutomationElevation({ userId: 'u_alice' }, 'action'))).toBeUndefined();
    });

    it("the guest entry's envelope is a caller, and each elevation is named by its source", () => {
      expect(appAutomationWallCaller(markAppAutomationElevation({ isSystem: true, principalKind: 'guest' }, 'action'))?.source).toBe('action');
      expect(appAutomationWallCaller(actionBody())?.source).toBe('action');
      expect(appAutomationWallCaller(systemHook())?.source).toBe('hook');
      expect(appAutomationWallCaller(systemFlow())?.source).toBe('flow');
    });
  });
});
