// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41201 — 「Configure tabs」 offers a record pointer's tab
 * (objectstack#40888: `sys_task.record_id`, `sys_note.record_id`). The page
 * derives one only where an entry names it, so the catalog, derived over the
 * object with no declared list, held none: the editor never showed the Tasks
 * tab the page draws, and could not show, move, rename or hide it.
 *
 * Read on `main` before the fix (unit reading, both save paths): neither
 * save dropped the entry (the own list keeps an entry the editor does not
 * arrange; the server carries an owner's entry the `.custom` list does not
 * name), but the installed object's preview drew the page without it.
 */

import { describe, expect, it } from 'vitest';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import {
  editRecordTabsDraft,
  initialRecordTabsDraft,
  previewRecordTabsObject,
  recordTabsCatalog,
  recordTabsEntries,
} from '../recordTabsConfigModel';
import { initialInstalledTabsDraft, installedTabsEntries, previewInstalledTabsObject } from '../recordTabsInstalled';
import { relationshipEntry } from '../studio-design/relatedListVocabulary';

const PKG = 'app.crm';
const WORK = 'com.objectstack.work';
const pointer = { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } };
const toAccount = { type: 'lookup', reference: 'account' };

const account = (relatedLists?: unknown[]): Record<string, unknown> & { relatedLists?: unknown[] } => ({
  name: 'account',
  _packageId: PKG,
  fields: { name: { type: 'text' } },
  ...(relatedLists ? { relatedLists } : {}),
});

function world(parent: Record<string, unknown>) {
  return [
    parent,
    { name: 'contact', _packageId: PKG, fields: { account: toAccount } },
    { name: 'sys_task', label: 'Task', _packageId: WORK, fields: { subject: { type: 'text' }, ...pointer } },
    { name: 'sys_note', label: 'Note', _packageId: WORK, fields: { body: { type: 'text' }, ...pointer } },
  ];
}

const ids = (lists: ReadonlyArray<{ childObject: string; referenceField: string }>) =>
  lists.map((l) => `${l.childObject}.${l.referenceField}`);

describe('the editor offers a record pointer tab (objectstack#41201)', () => {
  it('every pointer list is a candidate, after the others, arranged here (no other package\'s fixed tab)', () => {
    const parent = account(['sys_task', 'contact']);
    const catalog = recordTabsCatalog(parent, world(parent));
    expect(catalog.candidates.map((c) => c.id)).toEqual(['contact.account', 'sys_task.record_id', 'sys_note.record_id']);
    expect(catalog.candidates.every((c) => c.fromPackage === undefined)).toBe(true);
  });

  it('a pointer list the reader may not read is not offered, as the page draws none', () => {
    const parent = account(['sys_task']);
    const catalog = recordTabsCatalog(parent, world(parent), { canRead: (name) => name !== 'sys_task' });
    expect(catalog.candidates.map((c) => c.id)).toEqual(['contact.account', 'sys_note.record_id']);
  });

  it('control: a `text` field with no other field for its referenceVia gives no candidate', () => {
    const parent = account();
    const objects = [parent, { name: 'memo', _packageId: PKG, fields: { record_id: { type: 'text', referenceVia: 'object_name' } } }];
    expect(recordTabsCatalog(parent, objects).candidates).toEqual([]);
  });

  it('the draft opens on the page: a named pointer tab shown at its place, an unnamed one hidden', () => {
    const parent = account([{ list: 'sys_task', label: 'To do' }, 'contact']);
    const objects = world(parent);
    const catalog = recordTabsCatalog(parent, objects);
    const draft = initialRecordTabsDraft(parent, objects, catalog);
    expect(ids(deriveRelatedLists(parent as never, objects as never[]))).toEqual(['sys_task.record_id', 'contact.account']);
    expect(draft.order).toEqual(['sys_task.record_id', 'contact.account', 'sys_approval_request', 'sys_activity']);
    expect(draft.hidden).toEqual(['sys_note.record_id']);
    expect(draft.labels).toEqual({ 'sys_task.record_id': 'To do' });
  });
});

describe('a save of the object\'s own list arranges the pointer tab (objectstack#41201)', () => {
  const parent = account(['sys_task', 'contact']);
  const objects = world(parent);
  const catalog = recordTabsCatalog(parent, objects);
  const initial = initialRecordTabsDraft(parent, objects, catalog);
  const page = (draft: typeof initial) =>
    ids(deriveRelatedLists(previewRecordTabsObject(parent, draft, catalog) as never, objects as never[]));

  it('unchanged: the stored list again', () => {
    expect(recordTabsEntries(initial, parent.relatedLists, catalog, initial)).toEqual(['sys_task', 'contact']);
  });

  it('moved after Contacts: written there, and the page draws it there', () => {
    const moved = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_task.record_id', to: 1 });
    expect(recordTabsEntries(moved, parent.relatedLists, catalog, initial)).toEqual(['contact', 'sys_task']);
    expect(page(moved)).toEqual(['contact.account', 'sys_task.record_id']);
  });

  it('hidden: left out, so the page draws no Tasks tab', () => {
    const hidden = editRecordTabsDraft(initial, { kind: 'hide', id: 'sys_task.record_id' });
    expect(recordTabsEntries(hidden, parent.relatedLists, catalog, initial)).toEqual(['contact']);
    expect(page(hidden)).toEqual(['contact.account']);
  });

  it('Notes restored: named, so the page draws a Notes tab', () => {
    const restored = editRecordTabsDraft(initial, { kind: 'restore', id: 'sys_note.record_id' });
    expect(recordTabsEntries(restored, parent.relatedLists, catalog, initial)).toEqual(['sys_task', 'contact', 'sys_note']);
    expect(page(restored)).toEqual(['sys_task.record_id', 'contact.account', 'sys_note.record_id']);
  });

  it('renamed: written with its label', () => {
    const renamed = editRecordTabsDraft(initial, { kind: 'rename', id: 'sys_task.record_id', label: 'Follow-ups' });
    expect(recordTabsEntries(renamed, parent.relatedLists, catalog, initial)).toEqual([{ list: 'sys_task', label: 'Follow-ups' }, 'contact']);
  });

  it('an object with no list and no other tab: a pointer hidden by default declares nothing', () => {
    const bare = account();
    const lone = [bare, ...world(bare).slice(2)];
    const loneCatalog = recordTabsCatalog(bare, lone);
    const draft = initialRecordTabsDraft(bare, lone, loneCatalog);
    expect(draft).toMatchObject({ order: ['sys_approval_request', 'sys_activity'], hidden: ['sys_task.record_id', 'sys_note.record_id'] });
    expect(recordTabsEntries(draft, undefined, loneCatalog, draft)).toBeUndefined();
  });
});

describe('a save of an installed object\'s tabs arranges the pointer tab (objectstack#41201)', () => {
  const parent = account(['contact', 'sys_task']);
  const objects = world(parent);
  const catalog = recordTabsCatalog(parent, objects);
  const initial = initialInstalledTabsDraft(parent, objects, catalog);
  const stored = { extension: undefined, owner: parent.relatedLists };

  it('the draft holds the Tasks tab where the page draws it; Notes hidden', () => {
    expect(initial.order).toEqual(['contact.account', 'sys_task.record_id', 'sys_approval_request', 'sys_activity']);
    expect(initial.hidden).toEqual(['sys_note.record_id']);
  });

  it('unchanged: Tasks written where it is; Notes, which no stored entry names, not written at all', () => {
    expect(installedTabsEntries(initial, catalog, stored, initial)).toEqual(['contact', 'sys_task', 'sys_approval_request', 'sys_activity']);
  });

  it('the preview draws the Tasks tab the page draws', () => {
    const preview = previewInstalledTabsObject(parent, initial, catalog);
    expect(ids(deriveRelatedLists(preview as never, objects as never[]))).toEqual(['contact.account', 'sys_task.record_id']);
  });

  it('Tasks hidden, which the owner names: written hidden, so the carried owner entry does not show it', () => {
    const hidden = editRecordTabsDraft(initial, { kind: 'hide', id: 'sys_task.record_id' });
    expect(installedTabsEntries(hidden, catalog, stored, initial)).toEqual([
      'contact',
      'sys_approval_request',
      'sys_activity',
      { list: 'sys_task', hidden: true },
    ]);
  });

  it('Notes restored: written shown', () => {
    const restored = editRecordTabsDraft(initial, { kind: 'restore', id: 'sys_note.record_id' });
    expect(installedTabsEntries(restored, catalog, stored, initial)).toContain('sys_note');
  });
});

describe('relationshipEntry spells a pointer list by what a bare name names (objectstack#41201)', () => {
  const parent = account();
  const objects = [
    parent,
    { name: 'call', _packageId: PKG, fields: { account: toAccount, ...pointer } },
    { name: 'deal', _packageId: PKG, fields: { account: toAccount, partner: toAccount } },
    ...world(parent).slice(2),
  ];
  const all = recordTabsCatalog(parent, objects).relationships;
  const spell = (id: string) => relationshipEntry(all.find((l) => `${l.childObject}.${l.referenceField}` === id)!, all);

  it('a child with a lookup here and a pointer: the lookup bare, the pointer child.field', () => {
    expect(spell('call.account')).toBe('call');
    expect(spell('call.record_id')).toBe('call.record_id');
  });

  it('a child with no lookup here: the pointer bare; two lookups of one child: each child.field', () => {
    expect(spell('sys_task.record_id')).toBe('sys_task');
    expect(spell('deal.account')).toBe('deal.account');
    expect(spell('deal.partner')).toBe('deal.partner');
  });
});
