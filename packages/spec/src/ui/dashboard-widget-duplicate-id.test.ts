// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A dashboard declares each widget id once.
 *
 * Measured on `main` @ `5401e5cf` before the rule: `DashboardSchema` accepted
 * two metric widgets both under `id: 'aa'`, and the dashboard save and publish
 * door answered 200 for both steps. The refusal is located at the second
 * declaration's `id` and names every index.
 */
import { describe, expect, it } from 'vitest';
import { DashboardSchema } from './dashboard.zod';
import { duplicateWidgetIds } from './duplicate-widget-ids';

const widget = (id: string, x = 0) => ({
  id,
  type: 'metric',
  dataset: 'showcase_task_metrics',
  values: ['task_count'],
  layout: { x, y: 0, w: 3, h: 2 },
});

const board = (widgets: unknown[]) => ({ name: 'qa_probe_dup', label: 'QA probe', widgets });

const customIssues = (input: unknown) => {
  const result = DashboardSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.filter((i) => i.code === 'custom');
};

describe('DashboardSchema refuses two widgets under one id', () => {
  it('CONTROL: two widgets with distinct ids parse', () => {
    expect(DashboardSchema.safeParse(board([widget('aa'), widget('bb', 3)])).success).toBe(true);
  });

  it('CONTROL: an empty widget list parses', () => {
    expect(DashboardSchema.safeParse(board([])).success).toBe(true);
  });

  it('the card reproduction is refused at widgets[1].id, naming both indexes, the id and the fix', () => {
    const result = DashboardSchema.safeParse(board([widget('aa'), widget('aa', 3)]));
    expect(result.success).toBe(false);
    const issues = result.error!.issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'custom', path: ['widgets', 1, 'id'] });
    expect(issues[0]!.message.startsWith(
      "This dashboard declares the widget id 'aa' twice in widgets: widgets[0] and widgets[1].",
    )).toBe(true);
    // Runtime strings carry no tracker number (check:doc-authoring).
    expect(issues[0]!.message).not.toMatch(/#\d{3,}/);
  });

  it('three declarations of one id answer ONE issue at the second, listing every index', () => {
    const issues = customIssues(board([widget('aa'), widget('bb', 3), widget('aa', 6), widget('aa', 9)]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: ['widgets', 2, 'id'] });
    expect(issues[0]!.message.startsWith(
      "This dashboard declares the widget id 'aa' 3 times in widgets: widgets[0], widgets[2] and widgets[3].",
    )).toBe(true);
  });

  it('two repeated ids answer one issue each, in first-appearance order', () => {
    const issues = customIssues(board([widget('aa'), widget('bb', 3), widget('aa', 6), widget('bb', 9)]));
    expect(issues.map((i) => i.path)).toEqual([['widgets', 2, 'id'], ['widgets', 3, 'id']]);
  });

  it('two dashboards may each use the same widget id', () => {
    expect(DashboardSchema.safeParse(board([widget('aa')])).success).toBe(true);
    expect(DashboardSchema.safeParse({ ...board([widget('aa')]), name: 'qa_probe_other' }).success).toBe(true);
  });

  it('the rule travels with `DashboardSchema.shape.widgets` (a mirror taking the slot by reference keeps it)', () => {
    const slot = (DashboardSchema as unknown as { shape: Record<string, { safeParse(v: unknown): { success: boolean } }> })
      .shape.widgets!;
    expect(slot.safeParse([widget('aa'), widget('aa', 3)]).success).toBe(false);
    expect(slot.safeParse([widget('aa'), widget('bb', 3)]).success).toBe(true);
  });
});

describe('duplicateWidgetIds', () => {
  it('a non-array, a non-object entry and an entry without a string id are left to the schema', () => {
    expect(duplicateWidgetIds(undefined)).toEqual([]);
    expect(duplicateWidgetIds({ id: 'aa' })).toEqual([]);
    expect(duplicateWidgetIds([null, 'aa', 7, { title: 'x' }, { title: 'y' }, { id: '' }, { id: '' }])).toEqual([]);
  });
});
