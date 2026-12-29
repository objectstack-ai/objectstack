/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Regression suite for the `useActionEngine` × `<ActionProvider>` contract.
 *
 * Two behaviours are locked down here:
 *
 *  1. When mounted under `<ActionProvider>`, `useActionEngine` MUST share
 *     the provider's `ActionRunner` instance. The provider is the only
 *     place that has the platform-level handlers (`onConfirm`, `onToast`,
 *     `onParamCollection`, …) wired up — a nested standalone runner would
 *     silently no-op on `params:` / `confirmText` actions.
 *
 *  2. When the hook layers per-render context onto a shared runner, it
 *     must MERGE into the existing `ctx` namespace rather than replace it.
 *     The provider seeds `ctx: { record, user, objectName }`; if the hook
 *     wrote `ctx: { record, recordId, objectName }` wholesale it would
 *     wipe `ctx.user`, and every `record.id == ctx.user.id`-style
 *     predicate would throw → fail closed → every action hidden.
 *     This is the bug that hid Change Password / Delete My Account on the
 *     sys_user Security tab.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { toPredicateInput } from '@object-ui/core';
import { ActionSchema } from '@objectstack/spec/ui';
import { useActionEngine } from '../useActionEngine';
import { PredicateScopeProvider } from '../useExpression';
import { ActionProvider, useAction } from '../../context/ActionContext';

const SELF_ID = 'user-self';

function withProvider(providerContext: any) {
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(ActionProvider, { context: providerContext, children });
}

describe('useActionEngine — shared ActionProvider runner', () => {
  it('reuses the provider runner instead of building a standalone one', () => {
    // Render the hook and `useAction()` under the same provider tree and
    // verify both observe the same in-memory `ActionRunner` instance.
    // (Two separate `renderHook` calls would each instantiate their own
    // provider, so identity comparison there is meaningless.)
    const wrapper = withProvider({
      record: { id: SELF_ID },
      user: { id: SELF_ID },
      objectName: 'sys_user',
    });

    const { result } = renderHook(
      () => ({
        hook: useActionEngine({ actions: [] }),
        provider: useAction(),
      }),
      { wrapper }
    );
    expect(result.current.hook.engine.getRunner()).toBe(result.current.provider.runner);
  });

  it('preserves provider `ctx.user` when hook layers per-render context (regression)', () => {
    // The bug: the hook used to call `updateContext({ ctx: {record, recordId, objectName} })`
    // which overwrote the provider's `ctx: {record, user, objectName}` wholesale,
    // dropping `ctx.user`. Predicates like `record.id == ctx.user.id` then
    // threw ReferenceError → fail-closed → every action hidden.
    const wrapper = withProvider({
      record: { id: SELF_ID },
      user: { id: SELF_ID, name: 'Self' },
      objectName: 'sys_user',
    });

    const { result } = renderHook(
      () =>
        useActionEngine({
          actions: [
            {
              name: 'change_password',
              type: 'script',
              target: 'true',
              visible: 'record.id == ctx.user.id',
              locations: ['record_section'],
            } as any,
          ],
          context: {
            // Per-render context that previously stomped the provider's ctx.
            record: { id: SELF_ID },
            recordId: SELF_ID,
            objectName: 'sys_user',
          },
        }),
      { wrapper }
    );

    const visible = result.current.getActionsForLocation('record_section').map(a => a.name);
    expect(visible).toContain('change_password');

    // And verify the runner's resolved ctx still has `user` after the merge.
    const ctxSnapshot = result.current.engine.getRunner().getEvaluator().getContext().toObject() as any;
    expect(ctxSnapshot.ctx).toBeDefined();
    expect(ctxSnapshot.ctx.user).toBeDefined();
    expect(ctxSnapshot.ctx.user.id).toBe(SELF_ID);
    // Per-render fields are also present.
    expect(ctxSnapshot.ctx.record.id).toBe(SELF_ID);
  });

  it('still works standalone (no provider) with both flat and ctx accessors', () => {
    const { result } = renderHook(() =>
      useActionEngine({
        actions: [
          {
            name: 'self_only_flat',
            type: 'script',
            target: 'true',
            visible: 'record.id == user.id',
            locations: ['record_section'],
          } as any,
          {
            name: 'self_only_ctx',
            type: 'script',
            target: 'true',
            visible: 'record.id == ctx.user.id',
            locations: ['record_section'],
          } as any,
        ],
        context: {
          record: { id: SELF_ID },
          user: { id: SELF_ID },
        },
      })
    );

    const visible = result.current.getActionsForLocation('record_section').map(a => a.name);
    expect(visible.sort()).toEqual(['self_only_ctx', 'self_only_flat']);
  });
});

/**
 * A `requiresFeature` gate evaluates on the runner's bag.
 *
 * The spec lowers `requiresFeature: '<flag>'` at parse time into a `visible`
 * conjunct on the `features` root (`… && features.twoFactor == true`), and the
 * console publishes `features` (the deployment's `/auth/config` flags) on the
 * predicate scope. The engine filters `visible` against the RUNNER's bag, which
 * bound `current_user` from that scope and not `features`, so every such gate
 * faulted and the action hid fail-closed: with two-factor on, "Enable
 * Two-Factor Auth" never showed on the user's own record.
 *
 * The actions are lowered by the spec's own `ActionSchema` (the shapes
 * `sys_user.enable_two_factor` and `sys_team.create_team` declare), not
 * hand-spelled, so a change to the lowering is read here too. Each state is
 * pinned in the console's arrangement (the shared provider ABOVE the scope),
 * with the provider INSIDE the scope, and standalone.
 */
describe('useActionEngine — features.* gates bind from the predicate scope', () => {
  const SELF = { id: SELF_ID };
  const enableTwoFactor = ActionSchema.parse({
    name: 'enable_two_factor',
    label: 'Enable Two-Factor Auth',
    locations: ['record_section'],
    type: 'api',
    target: '/api/v1/auth/two-factor/enable',
    visible: 'has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled != true',
    requiresFeature: 'twoFactor',
  }) as any;
  const createTeam = ActionSchema.parse({
    name: 'create_team',
    label: 'Create Team',
    locations: ['record_section'],
    type: 'api',
    target: '/api/v1/auth/organization/create-team',
    requiresFeature: 'organization',
  }) as any;
  const ACTIONS = [enableTwoFactor, createTeam];
  const RECORD = { id: SELF_ID, two_factor_enabled: false };

  afterEach(() => vi.restoreAllMocks());

  function scopeOf(features: Record<string, unknown>) {
    return { current_user: SELF, user: SELF, ctx: { user: SELF }, os: { user: SELF }, features };
  }

  type Arrangement = 'provider-above-scope' | 'provider-inside-scope' | 'standalone';
  function visibleUnder(arrangement: Arrangement, features: Record<string, unknown>) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scope = scopeOf(features);
    const hostContext = { record: { id: SELF_ID }, user: SELF, objectName: 'sys_user' };
    const wrapper = ({ children }: { children: React.ReactNode }) => {
      const scoped = (inner: React.ReactNode) =>
        React.createElement(PredicateScopeProvider, { scope, children: inner });
      const provided = (inner: React.ReactNode) =>
        React.createElement(ActionProvider, { context: hostContext, children: inner });
      if (arrangement === 'provider-above-scope') return provided(scoped(children));
      if (arrangement === 'provider-inside-scope') return scoped(provided(children));
      return scoped(children);
    };
    const { result } = renderHook(
      () =>
        useActionEngine({
          actions: ACTIONS,
          context: arrangement === 'standalone'
            ? { record: RECORD, recordId: SELF_ID, user: SELF, objectName: 'sys_user' }
            : { record: RECORD, recordId: SELF_ID, objectName: 'sys_user' },
        }),
      { wrapper },
    );
    const names = result.current.getActionsForLocation('record_section').map(a => a.name).sort();
    // The engine warns once per predicate per module, so the warning alone
    // cannot tell a later hide-by-fault from a hide-by-verdict. Each gate is
    // therefore also evaluated on the same bag the engine filtered against,
    // fail-closed: a fault throws here instead of reading as `false`.
    const evaluator = result.current.engine.getRunner().getEvaluator();
    const verdicts = Object.fromEntries(
      ACTIONS.map(a => [a.name, evaluator.evaluateCondition(toPredicateInput(a.visible), { throwOnError: true })]),
    );
    const faults = warn.mock.calls.map(c => String(c[0])).filter(m => m.includes('[ActionEngine]'));
    return { names, faults, verdicts };
  }

  it('the spec lowers both gates onto the features root', () => {
    expect(enableTwoFactor.visible.source).toContain('features.twoFactor == true');
    expect(createTeam.visible.source).toContain('features.organization != false');
  });

  for (const arrangement of ['provider-above-scope', 'provider-inside-scope', 'standalone'] as const) {
    it(`${arrangement}: both feature-gated actions show while their flags are on, with no fault`, () => {
      const { names, faults, verdicts } = visibleUnder(arrangement, { twoFactor: true, organization: true });
      expect(names).toEqual(['create_team', 'enable_two_factor']);
      expect(verdicts).toEqual({ enable_two_factor: true, create_team: true });
      expect(faults).toEqual([]);
    });

    it(`${arrangement}: both stay hidden while their flags are off, by verdict and not by fault`, () => {
      const { names, faults, verdicts } = visibleUnder(arrangement, { twoFactor: false, organization: false });
      expect(names).toEqual([]);
      expect(verdicts).toEqual({ enable_two_factor: false, create_team: false });
      expect(faults).toEqual([]);
    });
  }

  it("the provider's own runner binds features from a scope above it", () => {
    const features = { twoFactor: true };
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(PredicateScopeProvider, {
        scope: scopeOf(features),
        children: React.createElement(ActionProvider, { context: { user: SELF }, children }),
      });
    const { result } = renderHook(() => useAction(), { wrapper });
    const bag = result.current.runner.getEvaluator().getContext().toObject() as Record<string, any>;
    expect(bag.features).toEqual(features);
    expect(bag.current_user).toEqual(SELF);
  });
});
