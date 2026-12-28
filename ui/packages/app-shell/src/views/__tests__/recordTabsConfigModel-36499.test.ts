// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record page's tab configuration as a model (objectstack#36499): which
 * tabs the editor offers, the draft it opens on, and the object's
 * `relatedLists` a save writes — an object's own list hides a tab by leaving
 * it out, keeps what the editor does not arrange, and the administrator's
 * order is the default a reader's own arrangement lays over.
 */

import { describe, expect, it } from 'vitest';
import {
  EMPTY_RELATED_ARRANGEMENT,
  buildDefaultPageColumns,
  buildDefaultPageSchema,
  resolveRelatedArrangement,
  type RelatedArrangement,
} from '@object-ui/plugin-detail';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import {
  editRecordTabsDraft,
  initialRecordTabsDraft,
  previewRecordTabsObject,
  recordTabsCatalog,
  recordTabsEntries,
  sameRecordTabsDraft,
  type RecordTabsDraft,
} from '../recordTabsConfigModel';

const PKG = 'app.crm';
const lookup = (reference: string, extra: Record<string, unknown> = {}) => ({ type: 'lookup', reference, ...extra });

function catalogOf(account: Record<string, unknown>) {
  const objects = [
    account,
    { name: 'contact', label: 'Contact', _packageId: PKG, fields: { account: lookup('account') } },
    { name: 'opportunity', label: 'Opportunity', _packageId: PKG, fields: { account: lookup('account'), partner: lookup('account') } },
    { name: 'note', label: 'Note', _packageId: PKG, fields: { account: lookup('account', { relatedList: false }) } },
    { name: 'ext_ticket', label: 'Ticket', _packageId: 'other.pkg', fields: { account: lookup('account') } },
  ];
  return { objects, catalog: recordTabsCatalog(account, objects) };
}

const account = (extra: Record<string, unknown> = {}): Record<string, unknown> & { relatedLists?: unknown[] } => ({
  name: 'account',
  label: 'Account',
  _packageId: PKG,
  enable: { files: true },
  fields: { name: { type: 'text' } },
  ...extra,
});

describe('what the editor offers (objectstack#36499)', () => {
  it('every list that can be a tab, by its relationship id; another package\'s fixed; a hidden FK not at all', () => {
    const { catalog } = catalogOf(account({ relatedLists: ['contact'] }));
    expect(catalog.candidates.map((c) => c.id)).toEqual([
      'contact.account',
      'opportunity.account',
      'opportunity.partner',
      'ext_ticket.account',
    ]);
    expect(catalog.candidates.find((c) => c.id === 'ext_ticket.account')?.fromPackage).toBe('other.pkg');
    expect(catalog.files).toBe(true);
  });

  it('opens on what the page shows: an undeclared object shows every list, nothing hidden', () => {
    const def = account();
    const { objects, catalog } = catalogOf(def);
    const draft = initialRecordTabsDraft(def, objects, catalog);
    // Another package's list is placed by that package: not in the draft. The
    // built-in tabs close the row, as the page draws them (objectstack#41333).
    expect(draft.order).toEqual([
      'contact.account',
      'opportunity.account',
      'opportunity.partner',
      'sys_attachment',
      'sys_approval_request',
      'sys_activity',
    ]);
    expect(draft.hidden).toEqual([]);
    expect(draft.attachmentsHidden).toBe(false);
  });

  it('a declared list: its order, the lists it leaves out hidden, its labels, attachments hidden when unnamed', () => {
    const def = account({ relatedLists: ['opportunity.partner', { list: 'contact', label: 'People' }] });
    const { objects, catalog } = catalogOf(def);
    const draft = initialRecordTabsDraft(def, objects, catalog);
    // Unlisted, 审批 and 动态 close the row; the unnamed attachments tab is not drawn.
    expect(draft.order).toEqual(['opportunity.partner', 'contact.account', 'sys_approval_request', 'sys_activity']);
    expect(draft.hidden).toEqual(['opportunity.account']);
    expect(draft.labels).toEqual({ 'contact.account': 'People' });
    expect(draft.attachmentsHidden).toBe(true);
  });
});

describe('editing the draft', () => {
  const start: RecordTabsDraft = { order: ['a.x', 'b.x', 'c.x'], hidden: [], attachmentsHidden: false, labels: {} };
  it('moves, hides, restores and renames', () => {
    let d = editRecordTabsDraft(start, { kind: 'move', id: 'c.x', to: 0 });
    expect(d.order).toEqual(['c.x', 'a.x', 'b.x']);
    d = editRecordTabsDraft(d, { kind: 'hide', id: 'a.x' });
    expect(d).toMatchObject({ order: ['c.x', 'b.x'], hidden: ['a.x'] });
    d = editRecordTabsDraft(d, { kind: 'restore', id: 'a.x' });
    expect(d).toMatchObject({ order: ['c.x', 'b.x', 'a.x'], hidden: [] });
    d = editRecordTabsDraft(d, { kind: 'rename', id: 'b.x', label: '  Bees ' });
    expect(d.labels).toEqual({ 'b.x': 'Bees' });
    d = editRecordTabsDraft(d, { kind: 'rename', id: 'b.x', label: '' });
    expect(d.labels).toEqual({});
  });

  it('a draft moved and moved back is the same draft (nothing to save)', () => {
    const there = editRecordTabsDraft(start, { kind: 'move', id: 'a.x', to: 2 });
    expect(sameRecordTabsDraft(start, there)).toBe(false);
    expect(sameRecordTabsDraft(start, editRecordTabsDraft(there, { kind: 'move', id: 'a.x', to: 0 }))).toBe(true);
  });
});

describe('what a save writes', () => {
  it('from the automatic list: every shown tab in the new order, the attachments tab named so it still shows', () => {
    const def = account();
    const { objects, catalog } = catalogOf(def);
    const draft = editRecordTabsDraft(initialRecordTabsDraft(def, objects, catalog), { kind: 'move', id: 'contact.account', to: 2 });
    expect(recordTabsEntries(draft, undefined, catalog)).toEqual([
      'opportunity.account',
      'opportunity.partner',
      'contact',
      'sys_attachment',
    ]);
  });

  it('a hidden tab is left out; a rename is the entry\'s label; the stored entry\'s columns are kept', () => {
    const def = account({ relatedLists: [{ list: 'contact', columns: ['name'] }, 'opportunity'] });
    const { objects, catalog } = catalogOf(def);
    let draft = initialRecordTabsDraft(def, objects, catalog);
    draft = editRecordTabsDraft(draft, { kind: 'hide', id: 'opportunity.partner' });
    draft = editRecordTabsDraft(draft, { kind: 'rename', id: 'contact.account', label: 'People' });
    expect(recordTabsEntries(draft, def.relatedLists, catalog)).toEqual([
      { list: 'contact', label: 'People', columns: ['name'] },
      'opportunity.account',
    ]);
  });

  it('a rename keeps where the stored entry\'s rows lead (objectstack#46178)', () => {
    const recordLink = { recordId: 'company' };
    const def = account({ relatedLists: [{ list: 'contact', recordLink }] });
    const { objects, catalog } = catalogOf(def);
    const renamed = editRecordTabsDraft(initialRecordTabsDraft(def, objects, catalog), { kind: 'rename', id: 'contact.account', label: 'People' });
    expect(recordTabsEntries(renamed, def.relatedLists, catalog)).toContainEqual({ list: 'contact', label: 'People', recordLink });
  });

  it('keeps an entry naming a list not offered after the entry it followed; 审批 / 动态 where the list names them', () => {
    const def = account({ relatedLists: ['contact', 'note', 'sys_approval_request', 'opportunity', 'sys_activity', 'sys_attachment'] });
    const { objects, catalog } = catalogOf(def);
    const initial = initialRecordTabsDraft(def, objects, catalog);
    // objectstack#41333 — the editor opens with each built-in where the list names it.
    expect(initial.order).toEqual([
      'contact.account',
      'sys_approval_request',
      'opportunity.account',
      'opportunity.partner',
      'sys_activity',
      'sys_attachment',
    ]);
    const draft = editRecordTabsDraft(initial, { kind: 'move', id: 'contact.account', to: 3 });
    expect(recordTabsEntries(draft, def.relatedLists, catalog)).toEqual([
      'sys_approval_request',
      'opportunity.account',
      'opportunity.partner',
      'contact',
      'note',
      'sys_activity',
      'sys_attachment',
    ]);
  });

  it('every tab hidden still writes a declared list (an empty one reads as "none declared")', () => {
    const def = account({ enable: {}, relatedLists: ['contact'] });
    const { objects, catalog } = catalogOf(def);
    const draft = editRecordTabsDraft(initialRecordTabsDraft(def, objects, catalog), { kind: 'hide', id: 'contact.account' });
    const entries = recordTabsEntries(draft, def.relatedLists, catalog);
    expect(entries).toEqual(['sys_approval_request', 'sys_activity']);
    const preview = previewRecordTabsObject(def, draft, catalog);
    const shown = deriveRelatedLists(preview as never, objects as never[]).map((l) => `${l.childObject}.${l.referenceField}`);
    expect(shown).toEqual(['ext_ticket.account']);
  });

  it('the preview is what the page draws: the hidden tab gone, the order the draft\'s', () => {
    const def = account();
    const { objects, catalog } = catalogOf(def);
    let draft = initialRecordTabsDraft(def, objects, catalog);
    draft = editRecordTabsDraft(draft, { kind: 'hide', id: 'opportunity.account' });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'opportunity.partner', to: 0 });
    const preview = previewRecordTabsObject(def, draft, catalog);
    const shown = deriveRelatedLists(preview as never, objects as never[]).map((l) => `${l.childObject}.${l.referenceField}`);
    expect(shown).toEqual(['opportunity.partner', 'contact.account', 'ext_ticket.account']);
  });
});

describe("the administrator's order is the default a reader's own arrangement lays over (item 6)", () => {
  /** The related tab ids the laid-out page draws by default for `def`, in order. */
  const defaultTabOrder = (def: Record<string, unknown>, objects: Record<string, unknown>[]) => {
    const related = deriveRelatedLists(def as never, objects as never[]).map((l) => ({
      title: l.childLabel,
      objectName: l.childObject,
      relationshipField: l.referenceField,
    }));
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(def as never, { related } as never));
    return (columns?.related ?? [])
      .map((n: any) => ({ ...n, ...(n?.properties ?? {}) }))
      .filter((p: any) => p.type === 'record:related_list')
      .map((p: any) => `${p.objectName}.${p.relationshipField}`);
  };

  it('a reader who dragged keeps their order; 「恢复默认顺序」 gives the administrator\'s', () => {
    const before = account();
    const { objects, catalog } = catalogOf(before);
    const defaultBefore = defaultTabOrder(before, objects);
    expect(defaultBefore).toEqual(['contact.account', 'opportunity.account', 'opportunity.partner', 'ext_ticket.account']);
    // The reader dragged the partner tab first (their stored diff: the order of their drag).
    const reader: RelatedArrangement = {
      order: ['opportunity.partner', 'contact.account', 'opportunity.account', 'ext_ticket.account'],
      hidden: [],
      basedOn: 'x',
    };
    // The administrator moves 联系人 last and saves.
    const draft = editRecordTabsDraft(initialRecordTabsDraft(before, objects, catalog), { kind: 'move', id: 'contact.account', to: 2 });
    const after = { ...before, relatedLists: recordTabsEntries(draft, undefined, catalog) };
    const defaultAfter = defaultTabOrder(after, objects);
    // Another package's list keeps its place at the end (objectstack#35901).
    expect(defaultAfter).toEqual(['opportunity.account', 'opportunity.partner', 'contact.account', 'ext_ticket.account']);
    // The reader still sees their own order.
    expect(resolveRelatedArrangement(defaultAfter, reader, 0).order).toEqual([
      'opportunity.partner',
      'contact.account',
      'opportunity.account',
      'ext_ticket.account',
    ]);
    expect(resolveRelatedArrangement(defaultAfter, reader, 0).rearranged).toBe(true);
    // 「恢复默认顺序」 writes the empty arrangement (relatedArrangement.ts, its own pins):
    // the administrator's order. A reader who never dragged sees it at once too.
    expect(resolveRelatedArrangement(defaultAfter, EMPTY_RELATED_ARRANGEMENT, 0).order).toEqual(defaultAfter);
    expect(resolveRelatedArrangement(defaultAfter, undefined, 0).order).toEqual(defaultAfter);
  });
});

/**
 * objectstack#41112 — the editor reads an entry as the derivation does: a
 * bare name of a child that also holds a lookup here names its FK list alone,
 * so its label never titles the pointer tab (`child.field` does). The catalog
 * offers the pointer list (objectstack#41201).
 */
describe('a record pointer tab takes its label from its child.field entry (objectstack#41112)', () => {
  it("[{ list: 'call', label: 'Calls' }, 'x', { list: 'call.record_id', label: 'Linked' }]: each tab its own label", () => {
    const toProject = { type: 'lookup', reference: 'project' };
    const project = {
      name: 'project',
      _packageId: PKG,
      relatedLists: [{ list: 'call', label: 'Calls' }, 'x', { list: 'call.record_id', label: 'Linked' }],
    };
    const call = {
      name: 'call',
      _packageId: PKG,
      fields: { project: toProject, object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } },
    };
    const objects = [project, call, { name: 'x', _packageId: PKG, fields: { project: toProject } }];
    // objectstack#41201 — the catalog offers the pointer list itself.
    const catalog = recordTabsCatalog(project, objects);
    expect(catalog.candidates.map((c) => c.id)).toContain('call.record_id');
    const draft = initialRecordTabsDraft(project, objects, catalog);
    expect(draft.order).toEqual(['call.project', 'x.project', 'call.record_id', 'sys_approval_request', 'sys_activity']);
    expect(draft.labels).toEqual({ 'call.project': 'Calls', 'call.record_id': 'Linked' });
    // Control: written bare, the pointer tab takes no label from the bare `call` entry.
    const bare = { ...project, relatedLists: [{ list: 'call', label: 'Calls' }, 'x', 'call.record_id'] };
    expect(initialRecordTabsDraft(bare, [bare, ...objects.slice(1)], catalog).labels).toEqual({ 'call.project': 'Calls' });
  });
});

/**
 * objectstack#41333 — on an object of its own app the built-in tabs are in
 * the draft's order, where the page draws them, and move as a related tab
 * does; the attachments tab hides by leaving the order and comes back after
 * the related tabs.
 */
describe('the built-in tabs in the draft of an object of its own app (objectstack#41333)', () => {
  it('附件 hidden leaves the order; shown again, it sits after the related tabs, ahead of 审批 / 动态', () => {
    const def = account({ relatedLists: ['sys_activity', 'contact', 'opportunity'] });
    const { objects, catalog } = catalogOf(def);
    const initial = initialRecordTabsDraft(def, objects, catalog);
    expect(initial.order).toEqual(['sys_activity', 'contact.account', 'opportunity.account', 'opportunity.partner', 'sys_approval_request']);
    expect(initial.attachmentsHidden).toBe(true);
    const shown = editRecordTabsDraft(initial, { kind: 'attachments', hidden: false });
    expect(shown.order).toEqual([
      'sys_activity',
      'contact.account',
      'opportunity.account',
      'opportunity.partner',
      'sys_attachment',
      'sys_approval_request',
    ]);
    expect(recordTabsEntries(shown, def.relatedLists, catalog)).toEqual([
      'sys_activity',
      'contact',
      'opportunity.account',
      'opportunity.partner',
      'sys_attachment',
    ]);
    const hidden = editRecordTabsDraft(shown, { kind: 'attachments', hidden: true });
    expect(hidden.order).toEqual(initial.order);
    expect(sameRecordTabsDraft(hidden, initial)).toBe(true);
  });

  it('a named 动态 moved to the end stays named; an unnamed one there is left to close the row', () => {
    const def = account({ relatedLists: ['sys_activity', 'contact'] });
    const { objects, catalog } = catalogOf(def);
    const initial = initialRecordTabsDraft(def, objects, catalog);
    const last = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_activity', to: initial.order.length - 1 });
    expect(last.order).toEqual(['contact.account', 'sys_approval_request', 'sys_activity']);
    expect(recordTabsEntries(last, def.relatedLists, catalog)).toEqual(['contact', 'sys_approval_request', 'sys_activity']);
    const undeclared = account();
    const fromAuto = catalogOf(undeclared);
    const auto = initialRecordTabsDraft(undeclared, fromAuto.objects, fromAuto.catalog);
    const moved = editRecordTabsDraft(auto, { kind: 'move', id: 'contact.account', to: 2 });
    expect(recordTabsEntries(moved, undefined, fromAuto.catalog)).toEqual([
      'opportunity.account',
      'opportunity.partner',
      'contact',
      'sys_attachment',
    ]);
  });

  it('CONTROL: an object with no tab of its own to arrange still declares nothing while the built-ins stay put', () => {
    const def = account();
    const objects = [def];
    const catalog = recordTabsCatalog(def, objects);
    const initial = initialRecordTabsDraft(def, objects, catalog);
    expect(initial.order).toEqual(['sys_attachment', 'sys_approval_request', 'sys_activity']);
    expect(recordTabsEntries(initial, undefined, catalog)).toBeUndefined();
    const moved = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_activity', to: 0 });
    expect(recordTabsEntries(moved, undefined, catalog)).toEqual(['sys_activity', 'sys_attachment']);
  });
});
