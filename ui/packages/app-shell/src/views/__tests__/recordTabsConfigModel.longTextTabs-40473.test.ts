// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40473 — a long-text field's own record-page tab in design mode:
 * the editor offers it among the tabs, opens on where the page draws it,
 * moves it but never hides it, and a save names it (`field:FIELD`) only when
 * it was moved from where the page draws it unlisted. The page drawn from the
 * written list puts it back where the editor showed it. Each fact sits beside
 * its control.
 */

import { describe, expect, it } from 'vitest';
import { buildDefaultPageSchema } from '@object-ui/plugin-detail';
import {
  editRecordTabsDraft,
  initialRecordTabsDraft,
  longTextTabsToWrite,
  previewRecordTabsObject,
  recordTabsCatalog,
  recordTabsEntries,
} from '../recordTabsConfigModel';
import { initialInstalledTabsDraft, installedTabsEntries } from '../recordTabsInstalled';
import { acceptTabListEntries } from '../studio-design/relatedListVocabulary';

const PKG = 'app.kb';

const article = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'article',
  label: 'Article',
  _packageId: PKG,
  fields: {
    title: { type: 'text', label: 'Title' },
    body: { type: 'markdown', label: 'Body' },
    notes: { type: 'richtext', label: 'Notes' },
    summary: { type: 'textarea', label: 'Summary' },
  },
  ...extra,
});

function setup(def: Record<string, unknown>) {
  const objects = [
    def,
    { name: 'task', label: 'Task', _packageId: PKG, fields: { article: { type: 'lookup', reference: 'article' } } },
  ];
  const catalog = recordTabsCatalog(def, objects);
  return { objects, catalog, draft: initialRecordTabsDraft(def, objects, catalog) };
}

const tabValues = (def: Record<string, unknown>): string[] =>
  (buildDefaultPageSchema(def as never, {
    related: [{ objectName: 'task', relationshipField: 'article', title: 'Tasks' }],
    hideDiscussion: true,
  }) as any).regions[0].components
    .find((n: any) => n.type === 'page:tabs')
    .properties.items.map((item: any) => item.value);

describe('design mode offers each long-text field\'s tab (objectstack#40473)', () => {
  it('offers the markdown and richtext fields, in field-definition order, not the textarea', () => {
    const { catalog } = setup(article());
    expect(catalog.longTextTabs).toEqual([
      { id: 'field:body', field: 'body', label: 'Body' },
      { id: 'field:notes', field: 'notes', label: 'Notes' },
    ]);
  });

  it('opens on where the page draws them: leading when unlisted, at their entry when listed', () => {
    expect(setup(article()).draft.order).toEqual(['field:body', 'field:notes', 'task.article']);
    expect(setup(article({ relatedLists: ['task', 'field:body'] })).draft.order).toEqual([
      'field:notes',
      'task.article',
      'field:body',
    ]);
  });

  it('moves one, never hides it; a related tab still hides (control)', () => {
    const { draft } = setup(article());
    expect(editRecordTabsDraft(draft, { kind: 'hide', id: 'field:body' })).toBe(draft);
    expect(editRecordTabsDraft(draft, { kind: 'hide', id: 'task.article' }).hidden).toEqual(['task.article']);
    expect(editRecordTabsDraft(draft, { kind: 'move', id: 'field:body', to: 2 }).order).toEqual([
      'field:notes',
      'task.article',
      'field:body',
    ]);
  });

  it('a save names only the tabs moved from where the page draws them unlisted', () => {
    const { catalog, draft } = setup(article());
    // CONTROL: unmoved, nothing is named for them.
    expect(recordTabsEntries(draft, undefined, catalog)).toEqual(['task']);
    const moved = editRecordTabsDraft(draft, { kind: 'move', id: 'field:body', to: 2 });
    expect(recordTabsEntries(moved, undefined, catalog)).toEqual(['task', 'field:body']);
    // Out of field-definition order at the front, the second one is named.
    const swapped = editRecordTabsDraft(draft, { kind: 'move', id: 'field:notes', to: 0 });
    expect([...longTextTabsToWrite(swapped.order, catalog)]).toEqual(['field:body']);
    expect(recordTabsEntries(swapped, undefined, catalog)).toEqual(['field:body', 'task']);
  });

  it('the page drawn from what the save writes shows the order the editor showed', () => {
    const def = article();
    const { catalog, draft } = setup(def);
    for (const order of [
      ['task.article', 'field:body', 'field:notes'],
      ['field:notes', 'task.article', 'field:body'],
      ['field:notes', 'field:body', 'task.article'],
    ]) {
      const next = { ...draft, order };
      const preview = previewRecordTabsObject(def, next, catalog);
      expect(tabValues(preview)).toEqual(['details', ...order.map((id) => (id === 'task.article' ? 'related:task.article' : id))]);
    }
  });

  it('a stored field:FIELD entry moved back to the front is taken off', () => {
    const def = article({ relatedLists: ['task', 'field:body'] });
    const { catalog, draft } = setup(def);
    const back = editRecordTabsDraft(draft, { kind: 'move', id: 'field:body', to: 0 });
    expect(back.order).toEqual(['field:body', 'field:notes', 'task.article']);
    expect(recordTabsEntries(back, def.relatedLists as unknown[], catalog)).toEqual(['task']);
  });

  it('an installed object\'s whole tab list carries them the same way', () => {
    const def = article();
    const { objects, catalog } = setup(def);
    const draft = initialInstalledTabsDraft(def, objects, catalog);
    expect(draft.order.slice(0, 3)).toEqual(['field:body', 'field:notes', 'task.article']);
    const moved = editRecordTabsDraft(draft, { kind: 'move', id: 'field:body', to: 2 });
    const entries = installedTabsEntries(moved, catalog, { extension: ['field:body'], owner: undefined });
    expect(entries.filter((e) => e === 'field:body')).toHaveLength(1);
    expect(entries.indexOf('field:body')).toBe(entries.indexOf('task') + 1);
  });

  it('Studio\'s tab-list check keeps a field:FIELD entry bare; an entry naming nothing is still dropped (control)', () => {
    expect(acceptTabListEntries(['field:body', 'nope', 'sys_activity'], [])).toEqual(['field:body', 'sys_activity']);
  });
});
