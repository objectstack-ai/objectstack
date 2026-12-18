// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#36496 (contract review S2): `selection` joined the action
// locations, and the four page-component rows that reused the shared enum —
// `action:button` / `action:icon` `locations`, an `action:group` member's
// `locations`, and the group's own `location` filter — accepted it with it.
// A page component's action runs once, with no selection, so the word is
// refused there with a prescription that names the places these rows take.
import { describe, expect, it } from 'vitest';
import {
  ActionButtonPropsSchema,
  ActionGroupPropsSchema,
  ActionIconPropsSchema,
} from './component.zod';
import { ACTION_LOCATIONS, PageComponentActionLocationSchema } from './action.zod';

const PAGE_COMPONENT_PLACES = ['list', 'record', 'record_page', 'record_row', 'record_related', 'record_section'];

function issuesAt(result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; code: string; message: string }> } }, path: PropertyKey[]) {
  if (result.success) return [];
  return result.error!.issues.filter((i) => JSON.stringify(i.path) === JSON.stringify(path));
}


/** One row's parse — the four rows' results differ in type (a container member's `label` is an `I18nLabel`). */
type RowParse = ReturnType<typeof ActionButtonPropsSchema.safeParse> | ReturnType<typeof ActionGroupPropsSchema.safeParse>;
describe('page-component action locations — every action location but `selection` (#36496)', () => {
  // POSITIVE half: without it the refusal below passes on a schema that
  // refuses every location.
  it('accepts every action location except `selection`, and nothing else', () => {
    const expected = ACTION_LOCATIONS.filter((l) => l !== 'selection');
    expect([...PageComponentActionLocationSchema.options].sort()).toEqual([...expected].sort());
    expect([...expected].sort()).toEqual([...PAGE_COMPONENT_PLACES].sort());
    for (const location of expected) {
      expect(PageComponentActionLocationSchema.safeParse(location).success, location).toBe(true);
    }
  });

  it('refuses `selection` with a prescription that names the places and the object-side route', () => {
    const result = PageComponentActionLocationSchema.safeParse('selection');
    expect(result.success).toBe(false);
    const message = result.error!.issues[0]!.message;
    expect(message).toMatch(/^`selection` is not a location an action written on a page component takes\./);
    for (const place of PAGE_COMPONENT_PLACES) expect(message, place).toContain(`\`${place}\``);
    expect(message).toContain("locations: ['selection']");
  });

  it('refuses `selection` on all four rows, each on its own path', () => {
    const rows: Array<[string, RowParse, PropertyKey[]]> = [
      ['action:button locations', ActionButtonPropsSchema.safeParse({ label: 'Go', locations: ['selection'] }), ['locations', 0]],
      ['action:icon locations', ActionIconPropsSchema.safeParse({ icon: 'zap', locations: ['selection'] }), ['locations', 0]],
      ['action:group location', ActionGroupPropsSchema.safeParse({ actions: [], location: 'selection' }), ['location']],
      ['action:group member locations', ActionGroupPropsSchema.safeParse({ actions: [{ name: 'go', label: 'Go', locations: ['selection'] }] }), ['actions', 0, 'locations', 0]],
    ];
    for (const [label, result, path] of rows) {
      const at = issuesAt(result as never, path);
      expect(at, label).toHaveLength(1);
      expect(at[0], label).toMatchObject({ code: 'invalid_value' });
      expect(at[0]!.message, label).toMatch(/^`selection` is not a location an action written on a page component takes/);
    }
  });

  it('still takes `record` on the same four rows (the narrowing is `selection` alone)', () => {
    const rows: Array<[string, RowParse, PropertyKey[]]> = [
      ['action:button locations', ActionButtonPropsSchema.safeParse({ label: 'Go', locations: ['record'] }), ['locations', 0]],
      ['action:icon locations', ActionIconPropsSchema.safeParse({ icon: 'zap', locations: ['record'] }), ['locations', 0]],
      ['action:group location', ActionGroupPropsSchema.safeParse({ actions: [], location: 'record' }), ['location']],
      ['action:group member locations', ActionGroupPropsSchema.safeParse({ actions: [{ name: 'go', label: 'Go', locations: ['record'] }] }), ['actions', 0, 'locations', 0]],
    ];
    for (const [label, result, path] of rows) expect(issuesAt(result as never, path), label).toEqual([]);
  });

  it('leaves `selection` on the shared action-location enum untouched', () => {
    expect(ACTION_LOCATIONS as readonly string[]).toContain('selection');
  });
});
