/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12700 — the navigation gate withholds an entry whose `visible`
 * predicate cannot be evaluated; the published `evaluateVisibility` keeps its
 * fail-open answer for the very same fault.
 *
 * The evaluators are built through the shell's own builder, so the bag is the
 * one `ExpressionProvider` publishes, with and without a permissions payload.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { toEvalPermissions } from '@objectstack/formula/eval-permissions';
import { __resetVisibilityPredicateWarnings } from '../../../../react/src/utils/visibilityDiagnostic';
import {
  createExpressionEvaluator,
  evaluateNavigationVisibility,
  evaluateVisibility,
} from '../ExpressionProvider';

const CAN_READ = { dialect: 'cel', source: "current_user.can('crm_opportunity', 'read')" };
const USER = { id: 'u1', name: 'Ada' };

const withPermissions = (allowRead: boolean) =>
  createExpressionEvaluator({
    user: USER,
    permissions: toEvalPermissions({ crm_opportunity: { allowRead } }),
  });
const unbound = () => createExpressionEvaluator({ user: USER });

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  __resetVisibilityPredicateWarnings();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

const appShellLines = () =>
  warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('app-shell:visible'));

describe('evaluateNavigationVisibility (objectui#12700)', () => {
  it('answers from the bound payload: granted shown, denied hidden, silently', () => {
    expect(evaluateNavigationVisibility(CAN_READ, withPermissions(true))).toBe(true);
    expect(evaluateNavigationVisibility(CAN_READ, withPermissions(false))).toBe(false);
    expect(appShellLines()).toHaveLength(0);
  });

  it('withholds the entry when no payload is bound, and reports once per predicate with the withholding consequence', () => {
    const evaluator = unbound();
    expect(evaluateNavigationVisibility(CAN_READ, evaluator)).toBe(false);
    expect(evaluateNavigationVisibility(CAN_READ, evaluator)).toBe(false);
    const lines = appShellLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/carries no permission data/);
    expect(lines[0]).toMatch(/WITHHELD/);
  });

  it('withholds on a fault of any other kind too (an unknown root)', () => {
    expect(evaluateNavigationVisibility({ dialect: 'cel', source: 'nosuchroot.flag == true' }, unbound())).toBe(false);
    expect(appShellLines()).toHaveLength(1);
  });

  it('CONTROL: literals and an absent gate keep their answers', () => {
    expect(evaluateNavigationVisibility(undefined, unbound())).toBe(true);
    expect(evaluateNavigationVisibility(true, unbound())).toBe(true);
    expect(evaluateNavigationVisibility(false, unbound())).toBe(false);
    expect(evaluateNavigationVisibility({ dialect: 'cel', source: "current_user.id == 'u1'" }, unbound())).toBe(true);
    expect(appShellLines()).toHaveLength(0);
  });

  it('CONTROL: a blank gate is "no gate" and is still drawn', () => {
    expect(evaluateNavigationVisibility({ dialect: 'cel', source: '  ' }, unbound())).toBe(true);
  });

  it('CONTROL: the published `evaluateVisibility` stays fail-open on the same fault', () => {
    // The object-field list no longer evaluates `visibleWhen` at all
    // (objectstack#35249): the form does, under its own fail-open posture.
    expect(evaluateVisibility(CAN_READ, unbound())).toBe(true);
  });
});
