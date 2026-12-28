// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41933: a shared Kanban view created from the view dropdown's
 * Add view card was refused 422 at `config.kanban.columns.N` ("expected
 * string, received object").
 *
 * ## The defect this pins
 *
 * The card's shared path (`useCreateViewInPlace`, scope `shared`) starts the
 * new view from the OPEN view's body (`buildInPlaceViewConfig`), whose
 * top-level `columns` may be column objects (`{ field: 'title' }`); the
 * top-level `columns` accepts either spelling. That body goes through
 * `buildAddViewSpec` → `buildNewViewSpec`, which mirrored the resolved column
 * list into `kanban.columns` (and, when the payload carried none, into
 * `gallery.visibleFields`) unchanged. Both of those lists are
 * `z.array(z.string())` in `@objectstack/spec`, so the objects were refused.
 *
 * ## Direction, written before the first run
 *
 * On the tree before the fix: the kanban rows and the gallery row whose block
 * carries no `visibleFields` go RED (objects in a string list, refused by the
 * installed `KanbanConfigSchema` / `GalleryConfigSchema`); the string-column
 * controls, the grid control and the card's shared Gallery row stay GREEN in
 * both worlds: on that path `buildInPlaceViewConfig` has already written
 * `gallery.visibleFields` as names, and the gallery mirror keeps a list the
 * payload carries. The kanban mirror overwrites, which is why only Kanban
 * failed from the card.
 */

import { describe, it, expect } from 'vitest';
import { GalleryConfigSchema, KanbanConfigSchema, ListViewSchema } from '@objectstack/spec/ui';
// Paid during collection: `buildAddViewSpec`'s module reaches a dynamic
// `import('@objectstack/spec/kernel')` (customizeOverride.ts), see check:test-source-alias.
import '@objectstack/spec/kernel';
import { buildNewViewSpec } from './newViewSpec';
import { buildAddViewSpec } from './objectViewTabs';
import { buildInPlaceViewConfig } from './personalViews';

/** The open view the dropdown card starts from: columns as objects. */
const COLUMN_OBJECTS = [{ field: 'title' }, { field: 'project' }, { field: 'status', width: 120 }];

const TASK = {
  name: 'showcase_task',
  label: 'Task',
  fields: {
    title: { type: 'text', label: 'Title' },
    project: { type: 'lookup', label: 'Project', reference: 'showcase_project' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
  },
};

function expectParses(schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, value: unknown) {
  const result = schema.safeParse(value);
  expect(result.success, JSON.stringify(result.error ?? null)).toBe(true);
}

describe('the type mirrors carry field names, whatever spelling `columns` has (objectstack#41933)', () => {
  it('mirrors column objects into `kanban.columns` as their field names, which the spec accepts', () => {
    const spec = buildNewViewSpec(
      { type: 'kanban', columns: COLUMN_OBJECTS, kanban: { groupByField: 'status' } },
      { fallbackColumns: ['name'] },
    );
    expect(spec.kanban).toEqual({ groupByField: 'status', columns: ['title', 'project', 'status'] });
    expectParses(KanbanConfigSchema, spec.kanban);
    // The top-level list keeps the payload's own spelling.
    expect(spec.columns).toEqual(COLUMN_OBJECTS);
  });

  it('mirrors column objects into `gallery.visibleFields` as their field names, when the payload carries none', () => {
    const spec = buildNewViewSpec(
      { type: 'gallery', columns: COLUMN_OBJECTS, gallery: { coverField: 'photo' } },
      { fallbackColumns: ['name'] },
    );
    expect(spec.gallery).toEqual({ coverField: 'photo', visibleFields: ['title', 'project', 'status'] });
    expectParses(GalleryConfigSchema, spec.gallery);
    expect(spec.columns).toEqual(COLUMN_OBJECTS);
  });

  it('drops entries that name no field, and falls back to the door\'s columns when none is left', () => {
    const mixed = buildNewViewSpec(
      { type: 'kanban', columns: ['title', { label: 'No field' }, { field: '' }, '', 42, { field: 'project' }], kanban: { groupByField: 'status' } },
      { fallbackColumns: ['name'] },
    );
    expect((mixed.kanban as Record<string, unknown>).columns).toEqual(['title', 'project']);

    const none = buildNewViewSpec(
      { type: 'kanban', columns: [{ label: 'No field' }], kanban: { groupByField: 'status' } },
      { fallbackColumns: ['name', 'amount'] },
    );
    expect((none.kanban as Record<string, unknown>).columns).toEqual(['name', 'amount']);
    expectParses(KanbanConfigSchema, none.kanban);
  });

  it('leaves a string-column payload byte-for-byte as before (control)', () => {
    const kanban = buildNewViewSpec({ type: 'kanban', columns: ['stage'], kanban: { groupByField: 'stage' } }, { fallbackColumns: ['name'] });
    expect(JSON.stringify(kanban)).toBe('{"type":"kanban","columns":["stage"],"kanban":{"groupByField":"stage","columns":["stage"]}}');
    const gallery = buildNewViewSpec({ type: 'gallery', gallery: { coverField: 'photo' } }, { fallbackColumns: ['name', 'amount'] });
    expect(JSON.stringify(gallery)).toBe('{"type":"gallery","gallery":{"coverField":"photo","visibleFields":["name","amount"]},"columns":["name","amount"]}');
  });

  it('leaves a grid\'s column objects where they are, with no block of its own (control)', () => {
    const spec = buildNewViewSpec({ type: 'grid', columns: COLUMN_OBJECTS }, { fallbackColumns: ['name'] });
    expect(spec).toEqual({ type: 'grid', columns: COLUMN_OBJECTS });
  });
});

describe('the dropdown card\'s shared Kanban body parses (objectstack#41933)', () => {
  it('leaves out a board block without card fields when the view made is no board, and keeps a whole one (objectstack#45521)', () => {
    const made = (kanban: object) => {
      const view = { id: 'v', type: 'kanban', columns: ['title'], kanban };
      const built = buildInPlaceViewConfig(TASK.name, view, { type: 'grid' }, { preference: undefined });
      if (!built.ok) throw new Error(built.reason);
      expect(ListViewSchema.safeParse(built.config).success).toBe(true);
      return built.config.kanban;
    };
    expect(made({ groupByField: 'status' })).toBeUndefined();
    expect(made({ groupByField: 'status', columns: ['title'] })).toEqual({ groupByField: 'status', columns: ['title'] });
  });

  it('builds the body the shared door persists, from an open view whose columns are objects', () => {
    // As `useCreateViewInPlace` does for scope `shared`.
    const activeView = { id: 'showcase_task.default', name: 'default', label: 'All tasks', type: 'grid', columns: COLUMN_OBJECTS };
    const built = buildInPlaceViewConfig(TASK.name, activeView, { type: 'kanban', block: { groupByField: 'status' } }, { preference: undefined });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const body: Record<string, unknown> = { ...built.config, type: 'kanban', label: 'QA Shared Repro', name: 'qa_shared_repro' };
    delete body.id;

    const spec = buildAddViewSpec(body, TASK);
    expect((spec.kanban as Record<string, unknown>).columns).toEqual(['title', 'project', 'status']);
    expectParses(KanbanConfigSchema, spec.kanban);
    expectParses(ListViewSchema, spec);
  });

  it('builds the shared Gallery body from the same open view (the mirror keeps the names the card already wrote)', () => {
    const activeView = { id: 'showcase_task.default', name: 'default', label: 'All tasks', type: 'grid', columns: COLUMN_OBJECTS };
    const built = buildInPlaceViewConfig(TASK.name, activeView, { type: 'gallery', block: { coverField: 'title' } }, { preference: undefined });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const body: Record<string, unknown> = { ...built.config, type: 'gallery', label: 'QA Shared Gallery', name: 'qa_shared_gallery' };
    delete body.id;

    const spec = buildAddViewSpec(body, TASK);
    expect((spec.gallery as Record<string, unknown>).visibleFields).toEqual(['title', 'project', 'status']);
    expectParses(GalleryConfigSchema, spec.gallery);
    expectParses(ListViewSchema, spec);
  });
});
