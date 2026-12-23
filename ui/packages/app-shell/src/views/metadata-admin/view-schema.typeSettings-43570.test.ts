// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43570 — the settings of a view type the view left never block its
 * save: half-filled ones are set aside in the editor, and everything else the
 * body held stays in it.
 */

import { describe, it, expect } from 'vitest';
import { ListViewSchema } from '@objectstack/spec/ui';
import { getListVariantSchema, getViewForm, viewTypeSettingsKey, writeViewBody } from './view-schema';

type Body = Record<string, unknown>;

const GRID: Body = { type: 'grid', data: { provider: 'object', object: 'job' }, columns: ['name'] };
const TIMELINE = { startDateField: 'start_date', titleField: 'name' };

/** The bytes a save sends. */
const sent = (body: Body) => JSON.parse(JSON.stringify(body)) as Body;
/** One inspector edit after another, as the panel applies them. */
const edit = (body: Body, ...patches: Body[]) =>
  patches.reduce<Body>((at, patch) => writeViewBody(at, { ...at, ...patch }), body);

const LIST_TYPES = getListVariantSchema()!.properties.type.enum as string[];
const TYPES_WITH_SETTINGS = LIST_TYPES.filter((type) => viewTypeSettingsKey(type));

describe('writeViewBody — settings of a type the view left (objectstack#43570)', () => {
  it('leaves half-filled settings out of the body and gives them back on return', () => {
    const left = edit(GRID, { type: 'timeline' }, { timeline: { titleField: 'name' } }, { type: 'grid' });
    expect(sent(left)).toEqual(GRID);

    const back = edit(left, { type: 'timeline' });
    expect(back.timeline).toEqual({ titleField: 'name' });

    // Given back once, they are set aside again on the next leave, and can be finished.
    expect(sent(edit(back, { type: 'grid' }))).toEqual(GRID);
    expect(sent(edit(back, { timeline: TIMELINE }, { type: 'grid' }))).toEqual({ ...GRID, timeline: TIMELINE });
  });

  it('keeps settings the author finished', () => {
    const left = edit(GRID, { type: 'timeline' }, { timeline: { titleField: 'name' } }, { timeline: TIMELINE }, { type: 'grid' });
    expect(sent(left)).toEqual({ ...GRID, timeline: TIMELINE });
  });

  it('keeps stored settings the author did not touch, finished or not', () => {
    for (const timeline of [TIMELINE, { titleField: 'name' }]) {
      const stored = { ...GRID, type: 'timeline', timeline, kanban: { groupByField: 'status' } };
      expect(sent(edit(stored, { type: 'grid' }))).toEqual({ ...stored, type: 'grid' });
    }
  });

  it('puts the stored settings back when the author left them half-edited', () => {
    const stored = { ...GRID, type: 'timeline', timeline: TIMELINE };
    const left = edit(stored, { timeline: { titleField: 'name' } }, { type: 'grid' });
    expect(sent(left)).toEqual({ ...stored, type: 'grid' });
    expect(edit(left, { type: 'timeline' }).timeline).toEqual({ titleField: 'name' });
  });

  it('keeps the half-filled settings of two types apart', () => {
    const left = edit(
      GRID,
      { type: 'timeline' },
      { timeline: { titleField: 'name' } },
      { type: 'calendar' },
      { calendar: { titleField: 'label' } },
      { type: 'grid' },
    );
    expect(sent(left)).toEqual(GRID);
    expect(edit(left, { type: 'timeline' }).timeline).toEqual({ titleField: 'name' });
    expect(edit(left, { type: 'calendar' }).calendar).toEqual({ titleField: 'label' });
  });

  it.each(TYPES_WITH_SETTINGS)('%s — a grid the spec takes is still one it takes after an unfinished try', (type) => {
    // `{ scale: 7 }` is refused by every type's own schema, so each one is unfinished here.
    const unfinished = { scale: 7 };
    expect(ListViewSchema.safeParse({ ...GRID, [type]: unfinished }).success).toBe(false);
    const left = edit(GRID, { type }, { [type]: unfinished }, { type: 'grid' });
    expect(ListViewSchema.safeParse(left).success).toBe(true);
    expect(sent(left)).toEqual(GRID);
  });

  it('every row the form shows for one type only is in that type’s own settings, or can be left empty', () => {
    const rows = (getViewForm()?.sections ?? [])
      .filter((s) => /data\.type ==/.test(JSON.stringify((s as { visibleWhen?: unknown }).visibleWhen ?? '')))
      .flatMap((s) => (s.fields ?? []).map((f) => (typeof f === 'string' ? f : (f as { field: string }).field)));
    expect(rows).toContain('timeline');
    const shape = ListViewSchema.shape as unknown as Record<string, { safeParse(v: unknown): { success: boolean } }>;
    const canBlock = rows.filter(
      (row) => viewTypeSettingsKey(row) === undefined && getListVariantSchema()!.properties[row]?.type === 'object' && !shape[row].safeParse({}).success,
    );
    expect(canBlock).toEqual([]);
  });
});
