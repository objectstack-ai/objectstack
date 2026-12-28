// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Configure tabs」 on an installed object (objectstack#36499, card items 4
 * and 7): the draft opens on what the page draws (another package's list and
 * the built-in tabs in their places), every tab moves, a related one hides;
 * a save writes the paired `.custom` extension's `relatedLists` in the spec's
 * shape (the shown tabs in order, a built-in bare, every hidden related tab
 * written hidden) with the STORED names and columns; the preview draws the
 * draft; each tab names where it comes from.
 */

import { describe, expect, it } from 'vitest';
import { RECORD_PAGE_BUILTIN_TABS, relatedListEntryHidden, relatedListEntryName } from '@objectstack/spec/data';
import { buildDefaultPageColumns, buildDefaultPageSchema } from '@object-ui/plugin-detail';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import { editRecordTabsDraft, recordTabsCatalog } from '../recordTabsConfigModel';
import {
  initialInstalledTabsDraft,
  installedTabsEntries,
  previewInstalledTabsObject,
  recordTabSource,
} from '../recordTabsInstalled';

const BASE = 'app.hotcrm';
const PAIR = 'app.hotcrm.custom';
const toLead = { type: 'lookup', reference: 'lead' };

const lead = {
  name: 'lead',
  _packageId: BASE,
  enable: { files: true },
  // Served: the owner's declared list, its title translated for the reader.
  relatedLists: [{ list: 'contact', label: 'Kontakte', columns: ['name'] }, 'task'],
};
const OBJECTS = [
  lead,
  { name: 'contact', _packageId: BASE, fields: { lead: toLead } },
  { name: 'task', _packageId: BASE, fields: { lead: toLead } },
  { name: 'meeting', _packageId: BASE, fields: { lead__c: toLead } },
  { name: 'campaign_member', _packageId: 'com.marketing', fields: { lead: toLead } },
  { name: 'survey', _packageId: PAIR, fields: { lead: toLead } },
];
const OWNER_STORED = [{ list: 'contact', label: 'Contacts', columns: ['name'] }, 'task'];

const catalog = recordTabsCatalog(lead, OBJECTS);

describe('the draft an installed object opens on (objectstack#36499)', () => {
  it("what the page draws: the owner's tabs, another package's and the environment's after them, then 审批 and 动态; unlisted attachments hidden", () => {
    const draft = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    expect(draft.order).toEqual([
      'contact.lead',
      'task.lead',
      'campaign_member.lead',
      'survey.lead',
      'sys_approval_request',
      'sys_activity',
    ]);
    expect(draft.hidden).toEqual(['meeting.lead__c', 'sys_attachment']);
    expect(draft.labels).toEqual({ 'contact.lead': 'Kontakte' });
  });

  it("the environment's arrangement as served: its order, its hidden names hidden, a built-in at its place", () => {
    const arranged = {
      ...lead,
      relatedLists: ['sys_activity', 'campaign_member', { list: 'contact', label: 'People' }, 'sys_attachment'],
      _relatedListsArrangement: { packageId: PAIR, hidden: ['task'], unlisted: 'hidden' },
    };
    const draft = initialInstalledTabsDraft(arranged, OBJECTS, recordTabsCatalog(arranged, OBJECTS));
    expect(draft.order).toEqual([
      'sys_activity',
      'campaign_member.lead',
      'contact.lead',
      'sys_attachment',
      'survey.lead',
      'sys_approval_request',
    ]);
    expect(draft.hidden).toEqual(['task.lead', 'meeting.lead__c']);
  });
});

describe('what a save writes into the pair', () => {
  const initial = initialInstalledTabsDraft(lead, OBJECTS, catalog);

  it('every shown tab in order (a built-in bare), every hidden related tab written hidden; stored title and columns, not the served translation', () => {
    let draft = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_activity', to: 0 });
    draft = editRecordTabsDraft(draft, { kind: 'hide', id: 'task.lead' });
    draft = editRecordTabsDraft(draft, { kind: 'hide', id: 'campaign_member.lead' });
    expect(installedTabsEntries(draft, catalog, { extension: undefined, owner: OWNER_STORED }, initial)).toEqual([
      'sys_activity',
      { list: 'contact', label: 'Contacts', columns: ['name'] },
      'survey',
      'sys_approval_request',
      { list: 'meeting', hidden: true },
      { list: 'task', hidden: true },
      { list: 'campaign_member', hidden: true },
    ]);
  });

  it("a rename is written; the pair's own stored entry wins over the owner's; restoring the attachments tab names it", () => {
    let draft = editRecordTabsDraft(initial, { kind: 'rename', id: 'contact.lead', label: 'People' });
    draft = editRecordTabsDraft(draft, { kind: 'restore', id: 'sys_attachment' });
    const entries = installedTabsEntries(
      draft,
      catalog,
      { extension: [{ list: 'task', label: 'To-dos', columns: ['subject'] }], owner: OWNER_STORED },
      initial,
    );
    expect(entries.slice(0, 3)).toEqual([
      { list: 'contact', label: 'People', columns: ['name'] },
      { list: 'task', label: 'To-dos', columns: ['subject'] },
      'campaign_member',
    ]);
    expect(entries).toContain('sys_attachment');
  });

  it('a rename keeps where the stored entry\'s rows lead, the pair\'s own or the owner\'s (objectstack#46178)', () => {
    const recordLink = { recordId: 'company' };
    const draft = editRecordTabsDraft(initial, { kind: 'rename', id: 'contact.lead', label: 'People' });
    const stored = [{ list: 'contact', label: 'Contacts', recordLink }];
    const renamed = { list: 'contact', label: 'People', recordLink };
    expect(installedTabsEntries(draft, catalog, { extension: stored, owner: OWNER_STORED }, initial)).toContainEqual(renamed);
    expect(installedTabsEntries(draft, catalog, { extension: undefined, owner: stored }, initial)).toContainEqual(renamed);
  });

  it('a stored entry naming no list the editor offers is kept as it was', () => {
    const entries = installedTabsEntries(initial, catalog, { extension: ['ghost', { list: 'phantom', hidden: true }], owner: OWNER_STORED }, initial);
    expect(entries).toContain('ghost');
    expect(entries.at(-1)).toEqual({ list: 'phantom', hidden: true });
  });

  it('the preview draws the draft: the shown related tabs in its order, the hidden ones gone', () => {
    let draft = editRecordTabsDraft(initial, { kind: 'hide', id: 'task.lead' });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'survey.lead', to: 0 });
    const preview = previewInstalledTabsObject(lead, draft, catalog);
    const shown = deriveRelatedLists(preview as never, OBJECTS as never[]).map((l) => `${l.childObject}.${l.referenceField}`);
    expect(shown).toEqual(['survey.lead', 'contact.lead', 'campaign_member.lead']);
    expect((preview.relatedLists as unknown[]).filter((e) => (RECORD_PAGE_BUILTIN_TABS as readonly unknown[]).includes(e))).toEqual([
      'sys_approval_request',
      'sys_activity',
    ]);
  });
});

describe('where each tab comes from (card item 7)', () => {
  it('the original package, another package, or this environment (no package, the .custom package, a __c field)', () => {
    const source = (childObject: string, referenceField = 'lead') => recordTabSource({ childObject, referenceField }, lead, [
      ...OBJECTS,
      { name: 'note_env', _packageId: 'sys_metadata', fields: { lead: toLead } },
    ]);
    expect(source('contact')).toEqual({ kind: 'base' });
    expect(source('campaign_member')).toEqual({ kind: 'package', packageId: 'com.marketing' });
    expect(source('survey')).toEqual({ kind: 'environment' });
    expect(source('note_env')).toEqual({ kind: 'environment' });
    expect(source('meeting', 'lead__c')).toEqual({ kind: 'environment' });
  });
});

/**
 * objectstack#41112 — the installed-tabs ranking reads an entry as the
 * derivation does: a record pointer's list of a child that also holds a lookup
 * here (`byFieldOnly`) sits at its `child.field` entry, not at the bare
 * child's. The catalog offers the pointer list (objectstack#41201).
 */
describe('a record pointer tab ranks at its child.field entry (objectstack#41112)', () => {
  const toProject = { type: 'lookup', reference: 'project' };
  const pointer = { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } };
  const rank = (childFields: Record<string, unknown>) => {
    const project = { name: 'project', _packageId: BASE, relatedLists: ['call', 'x', 'call.record_id'] };
    const objects = [
      project,
      { name: 'call', _packageId: BASE, fields: childFields },
      { name: 'x', _packageId: BASE, fields: { project: toProject } },
    ];
    // objectstack#41201 — the catalog offers the pointer list itself.
    const catalog = recordTabsCatalog(project, objects);
    const list = catalog.candidates.find((c) => c.id === 'call.record_id')!.list;
    return { list, order: initialInstalledTabsDraft(project, objects, catalog).order };
  };

  it("['call', 'x', 'call.record_id'] for a child with a lookup here: call.project, x, then the pointer", () => {
    const { list, order } = rank({ project: toProject, ...pointer });
    expect(list.byFieldOnly).toBe(true);
    expect(order).toEqual(['call.project', 'x.project', 'call.record_id', 'sys_approval_request', 'sys_activity']);
  });

  it('control: a child with no lookup here (as sys_task) ranks its pointer at the bare entry', () => {
    const { list, order } = rank(pointer);
    expect(list.byFieldOnly).toBeUndefined();
    expect(order).toEqual(['call.record_id', 'x.project', 'sys_approval_request', 'sys_activity']);
  });
});

/**
 * objectstack#41266 — a restored tab joins the shown tabs where the record
 * page draws it: after the related tabs, ahead of 审批 and 动态. Pinned over
 * the round trip: restore, save into the pair, serve, reopen the editor, and
 * read the page the served object draws, both its tab strip
 * (`arrangeDeclaredTabs`) and the laid-out tab row (`RecordPageColumns`:
 * the related lists in the strip's order, then 附件, 审批, 动态).
 */
describe('a restored tab: the editor and the page in one order, before and after the save (objectstack#41266)', () => {
  type Def = Record<string, unknown> & { name?: string };
  const BUILTIN_VALUES: Record<string, string> = {
    attachments: 'sys_attachment',
    approvals: 'sys_approval_request',
    timeline: 'sys_activity',
  };

  /**
   * The object as served after a save of `entries` into the pair, as the
   * registry lays a `.custom` tab list over an owner that declares one: the
   * shown entries in order, the hidden ones as the arrangement's names. Every
   * owner entry is named by the save, so none is carried.
   */
  const served = (entries: readonly unknown[]): Def => ({
    ...lead,
    relatedLists: entries.filter((entry) => !relatedListEntryHidden(entry)),
    _relatedListsArrangement: {
      packageId: PAIR,
      hidden: entries.filter((entry) => relatedListEntryHidden(entry)).map((entry) => relatedListEntryName(entry)),
      unlisted: 'hidden',
    },
  });

  /** The tabs after the overview the page draws for `def` (a record with approvals), as editor ids: its strip, and its laid-out row. */
  const pageOrder = (def: Def) => {
    const related = deriveRelatedLists(def as never, OBJECTS as never[]).map((l) => ({
      title: l.childLabel,
      objectName: l.childObject,
      relationshipField: l.referenceField,
    }));
    const page = buildDefaultPageSchema(def as never, { related, approvals: {} } as never);
    const tabs = (page.regions[0].components as any[]).find((node) => node?.type === 'page:tabs');
    const strip = (tabs.properties.items as Array<{ value: string }>)
      .slice(1)
      .map(({ value }) => BUILTIN_VALUES[value] ?? value.replace(/^related:/, ''));
    const columns = buildDefaultPageColumns(page)!;
    const nodes = columns.related.map((n: any) => ({ ...n, ...(n?.properties ?? {}) }));
    const row = [
      ...nodes.filter((p: any) => p.type === 'record:related_list').map((p: any) => `${p.objectName}.${p.relationshipField}`),
      ...(nodes.some((p: any) => p.type === 'record:attachments') ? ['sys_attachment'] : []),
      ...(nodes.some((p: any) => p.type === 'record:approvals') ? ['sys_approval_request'] : []),
      ...(columns.timeline.length > 0 ? ['sys_activity'] : []),
    ];
    return { strip, row };
  };

  /** Save `draft` (opened as `initial` on `def`) into the pair, and serve it. */
  const save = (def: Def, draft: ReturnType<typeof initialInstalledTabsDraft>, initial: ReturnType<typeof initialInstalledTabsDraft>, extension?: unknown[]) => {
    const entries = installedTabsEntries(draft, recordTabsCatalog(def, OBJECTS), { extension, owner: OWNER_STORED }, initial);
    return { entries, def: served(entries) };
  };
  const reopen = (def: Def) => initialInstalledTabsDraft(def, OBJECTS, recordTabsCatalog(def, OBJECTS));

  it('a related tab hidden, saved, then restored and saved: the editor lists it where the page draws it, ahead of 审批 and 动态', () => {
    const first = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    const hiddenSave = save(lead, editRecordTabsDraft(first, { kind: 'hide', id: 'task.lead' }), first);
    const opened = reopen(hiddenSave.def);
    expect(opened.hidden).toContain('task.lead');

    const restored = editRecordTabsDraft(opened, { kind: 'restore', id: 'task.lead' });
    const expected = ['contact.lead', 'campaign_member.lead', 'survey.lead', 'task.lead', 'sys_approval_request', 'sys_activity'];
    expect(restored.order).toEqual(expected);
    // Before the save: the page previews the draft in the editor's order.
    const preview = pageOrder(previewInstalledTabsObject(hiddenSave.def, restored, recordTabsCatalog(hiddenSave.def, OBJECTS)));
    expect(preview.strip).toEqual(expected);
    expect(preview.row).toEqual(expected);

    // After the save: the reopened editor and the page agree.
    const after = save(hiddenSave.def, restored, opened, hiddenSave.entries);
    const reopened = reopen(after.def);
    const page = pageOrder(after.def);
    expect(reopened.order).toEqual(expected);
    expect(page.strip).toEqual(expected);
    expect(page.row).toEqual(expected);
  });

  it('the attachments tab restored: after the related tabs, where the page draws it, before and after the save', () => {
    const first = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    const restored = editRecordTabsDraft(first, { kind: 'restore', id: 'sys_attachment' });
    const expected = [
      'contact.lead',
      'task.lead',
      'campaign_member.lead',
      'survey.lead',
      'sys_attachment',
      'sys_approval_request',
      'sys_activity',
    ];
    expect(restored.order).toEqual(expected);
    expect(pageOrder(previewInstalledTabsObject(lead, restored, catalog)).row).toEqual(expected);
    const after = save(lead, restored, first);
    expect(reopen(after.def).order).toEqual(expected);
    expect(pageOrder(after.def)).toEqual({ strip: expected, row: expected });
  });

  it('with no related tab shown, a restored related tab leads the built-in tabs', () => {
    const draft = { order: ['sys_approval_request', 'sys_activity'], hidden: ['task.lead'], attachmentsHidden: false, labels: {} };
    expect(editRecordTabsDraft(draft, { kind: 'restore', id: 'task.lead' }).order).toEqual(['task.lead', 'sys_approval_request', 'sys_activity']);
  });
});
