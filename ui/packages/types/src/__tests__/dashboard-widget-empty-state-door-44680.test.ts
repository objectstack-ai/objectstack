/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44680: a dashboard widget's `emptyState` at objectui's own doors.
 *
 * objectui builds its `DashboardWidgetSchema` from the spec's fields, which
 * drops the spec's object-level checks, so the check that refuses `emptyState`
 * on a widget that draws one number has to be attached again. Both faces
 * are asked, the widget mirror and the published component door, and each has to
 * answer with the spec's own issue.
 */
import { describe, it, expect } from 'vitest';
import { DashboardWidgetSchema as SpecDashboardWidgetSchema } from '@objectstack/spec/ui';
import { DashboardWidgetSchema } from '../zod/complex.zod';
import { safeValidateSchema } from '../zod/index.zod';

type Issue = { code: string; path: PropertyKey[]; message: string };
type Verdict = { success: boolean; error?: { issues: readonly unknown[] } };

const EMPTY_STATE = {
  title: 'Nothing has to be counted again',
  message: { en: 'Every count agrees.', de: 'Jede Zählung stimmt.' },
  icon: 'circle-check',
  link: { label: 'History', url: '/apps/erp/counts' },
};
const widget = (over: Record<string, unknown>) => ({
  id: 'count_again', dataset: 'counts', type: 'table', dimensions: ['item'], values: ['count'], emptyState: EMPTY_STATE, ...over,
});
const issues = (r: Verdict) =>
  ((r.error?.issues ?? []) as Issue[]).map((i) => ({ code: i.code, path: i.path.map(String).join('.'), message: i.message }));

describe('`emptyState` on a dashboard widget (objectstack#44680)', () => {
  it('is accepted on a widget that can be empty, whole', () => {
    const r = DashboardWidgetSchema.safeParse(widget({}));
    expect(r.success).toBe(true);
    expect((r.data as { emptyState?: unknown }).emptyState).toEqual(EMPTY_STATE);
    expect(safeValidateSchema({ type: 'dashboard', name: 'counting', widgets: [widget({})] }).success).toBe(true);
  });

  it.each([
    ['a single-number type', widget({ type: 'metric' })],
    ['no `dimensions`', widget({ dimensions: undefined })],
    ['an unknown key inside', widget({ emptyState: { titel: 'None' } })],
  ])('is refused as the spec refuses it: %s', (_what, doc) => {
    const spec = issues(SpecDashboardWidgetSchema.safeParse(doc) as Verdict);
    expect(spec.map((i) => i.path)).toEqual(['emptyState']);
    expect(issues(DashboardWidgetSchema.safeParse(doc) as Verdict)).toEqual(spec);
    expect(safeValidateSchema({ type: 'dashboard', name: 'counting', widgets: [doc] }).success).toBe(false);
  });

  it('is accepted with no `dimensions` where two measures are drawn as a table or a chart', () => {
    for (const type of ['table', 'bar']) {
      const doc = widget({ type, dimensions: undefined, values: ['count', 'difference'] });
      expect(issues(SpecDashboardWidgetSchema.safeParse(doc) as Verdict), type).toEqual([]);
      expect(issues(DashboardWidgetSchema.safeParse(doc) as Verdict), type).toEqual([]);
    }
  });

  it.each(['list', 'custom'])("objectui's own `%s` is one number with no dimension, and is judged alike", (type) => {
    const at = (doc: unknown) => issues(DashboardWidgetSchema.safeParse(doc) as Verdict).map((i) => i.path);
    expect(at(widget({ type, dimensions: undefined }))).toEqual(['emptyState']);
    expect(at(widget({ type, dimensions: undefined, values: ['count', 'difference'] }))).toEqual(['emptyState']);
    expect(at(widget({ type }))).toEqual([]);
  });
});
