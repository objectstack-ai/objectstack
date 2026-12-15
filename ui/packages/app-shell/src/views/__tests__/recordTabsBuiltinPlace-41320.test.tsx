// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41320 — a built-in tab (附件, 审批, 动态) an administrator moves
 * among the related tabs in 「Configure tabs」 on an installed object is drawn
 * there by the record page: the editor's saved order, served back, is the order of the
 * laid-out tab row (`RecordPageColumns`), read off the rendered row, and the
 * reopened editor lists the same order.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { relatedListEntryHidden, relatedListEntryName } from '@objectstack/spec/data';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: ({ schema }: { schema: any }) => <section data-node={schema?.type} />,
}));

import { RecordPageColumns, buildDefaultPageColumns, buildDefaultPageSchema } from '@object-ui/plugin-detail';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import {
  editRecordTabsDraft,
  initialRecordTabsDraft,
  recordTabsCatalog,
  recordTabsEntries,
  type RecordTabsDraft,
} from '../recordTabsConfigModel';
import { initialInstalledTabsDraft, installedTabsEntries } from '../recordTabsInstalled';
import { RecordTabsEditor } from '../RecordTabsConfig';

type Def = Record<string, unknown> & { name?: string };

const BASE = 'app.hotcrm';
const PAIR = 'app.hotcrm.custom';
const toLead = { type: 'lookup', reference: 'lead' };
const OWNER_STORED = ['contact', 'task', 'meeting'];
const lead: Def = { name: 'lead', _packageId: BASE, enable: { files: true }, relatedLists: OWNER_STORED };
const OBJECTS = [
  lead,
  { name: 'contact', _packageId: BASE, fields: { lead: toLead } },
  { name: 'task', _packageId: BASE, fields: { lead: toLead } },
  { name: 'meeting', _packageId: BASE, fields: { lead: toLead } },
];

/** The row's tab ids, as the editor names them. */
const ROW_TO_EDITOR: Record<string, string> = {
  attachments: 'sys_attachment',
  approvals: 'sys_approval_request',
  timeline: 'sys_activity',
};

/** The tabs after the overview the laid-out page draws for `def` (a record with approvals), read off the rendered row. */
function drawnRow(def: Def): string[] {
  const related = deriveRelatedLists(def as never, OBJECTS as never[]).map((l) => ({
    title: l.childLabel,
    objectName: l.childObject,
    relationshipField: l.referenceField,
  }));
  const page = buildDefaultPageSchema(def as never, { related, approvals: {} } as never);
  render(<RecordPageColumns tier="wide" columns={buildDefaultPageColumns(page)!} onEnlargeRelated={vi.fn()} />);
  return Array.from(document.querySelectorAll('[role="tab"][data-record-tab]'))
    .map((el) => el.getAttribute('data-record-tab')!)
    .filter((id) => id !== 'overview')
    .map((id) => ROW_TO_EDITOR[id] ?? id);
}

/** The object as served after a save of `entries` into the pair (the registry's overlay of a `.custom` tab list). */
const served = (entries: readonly unknown[]): Def => ({
  ...lead,
  relatedLists: entries.filter((entry) => !relatedListEntryHidden(entry)),
  _relatedListsArrangement: {
    packageId: PAIR,
    hidden: entries.filter((entry) => relatedListEntryHidden(entry)).map((entry) => relatedListEntryName(entry)),
    unlisted: 'hidden',
  },
});

const catalog = recordTabsCatalog(lead, OBJECTS);
const reopen = (def: Def) => initialInstalledTabsDraft(def, OBJECTS, recordTabsCatalog(def, OBJECTS));

afterEach(cleanup);

describe('the editor saves a built-in among the related tabs; the record page draws it there (objectstack#41320)', () => {
  it('附件 and 审批 moved between related tabs: the saved order is the drawn row and the reopened editor', () => {
    const initial = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    let draft = editRecordTabsDraft(initial, { kind: 'restore', id: 'sys_attachment' });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'sys_attachment', to: 1 });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'sys_approval_request', to: 0 });
    const expected = ['sys_approval_request', 'contact.lead', 'sys_attachment', 'task.lead', 'meeting.lead', 'sys_activity'];
    expect(draft.order).toEqual(expected);

    const def = served(installedTabsEntries(draft, catalog, { extension: undefined, owner: OWNER_STORED }, initial));
    expect(drawnRow(def)).toEqual(expected);
    expect(reopen(def).order).toEqual(expected);
  });

  it('动态 moved between related tabs: the saved order is the drawn row and the reopened editor', () => {
    const initial = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    const draft = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_activity', to: 1 });
    const expected = ['contact.lead', 'sys_activity', 'task.lead', 'meeting.lead', 'sys_approval_request'];
    expect(draft.order).toEqual(expected);

    const def = served(installedTabsEntries(draft, catalog, { extension: undefined, owner: OWNER_STORED }, initial));
    expect(drawnRow(def)).toEqual(expected);
    expect(reopen(def).order).toEqual(expected);
  });

  it('CONTROL: an unmoved draft saves an order the row draws as before — the related tabs, then 审批 and 动态', () => {
    const initial = initialInstalledTabsDraft(lead, OBJECTS, catalog);
    const expected = ['contact.lead', 'task.lead', 'meeting.lead', 'sys_approval_request', 'sys_activity'];
    expect(initial.order).toEqual(expected);
    expect(drawnRow(lead)).toEqual(expected);
    cleanup();
    const def = served(installedTabsEntries(initial, catalog, { extension: undefined, owner: OWNER_STORED }, initial));
    expect(drawnRow(def)).toEqual(expected);
  });
});

/**
 * objectstack#41333 — the same round trip on an object of a self-built app
 * (its own writable package): the editor moves a built-in tab among the
 * related tabs, the save writes the object's own `relatedLists`, the record
 * page draws that order, and the reopened editor — its model and its drawn
 * row — lists the same order. Unlisted, 动态 stays last.
 */
describe('a self-built object: the editor saves a built-in among the related tabs; the page and the reopened editor agree (objectstack#41333)', () => {
  const OWN = 'app.crm';
  const own: Def = { name: 'lead', _packageId: OWN, enable: { files: true }, relatedLists: ['contact', 'task', 'meeting'] };
  const ownObjects = [own, ...OBJECTS.slice(1).map((o) => ({ ...o, _packageId: OWN }))];
  const rowOf = (def: Def): string[] => {
    const related = deriveRelatedLists(def as never, ownObjects as never[]).map((l) => ({
      title: l.childLabel,
      objectName: l.childObject,
      relationshipField: l.referenceField,
    }));
    const page = buildDefaultPageSchema(def as never, { related, approvals: {} } as never);
    render(<RecordPageColumns tier="wide" columns={buildDefaultPageColumns(page)!} onEnlargeRelated={vi.fn()} />);
    const row = Array.from(document.querySelectorAll('[role="tab"][data-record-tab]'))
      .map((el) => el.getAttribute('data-record-tab')!)
      .filter((id) => id !== 'overview')
      .map((id) => ROW_TO_EDITOR[id] ?? id);
    cleanup();
    return row;
  };
  /** The editor's row, as it draws the draft: the chips of the shown tabs, in order. */
  const editorRow = (def: Def, draft: RecordTabsDraft): string[] => {
    render(
      <RecordTabsEditor
        catalog={recordTabsCatalog(def, ownObjects)}
        draft={draft}
        initial={draft}
        titleOf={(list) => list.childObject}
        storedLists={null}
        sourceLanguage={false}
        onEdit={vi.fn()}
      />,
    );
    const row = Array.from(document.querySelectorAll('[data-testid="record-tabs-editor"] ul [data-record-tabs-tab]')).map(
      (el) => el.getAttribute('data-record-tabs-tab')!,
    );
    cleanup();
    return row;
  };
  const saved = (draft: RecordTabsDraft, initial: RecordTabsDraft): Def => ({
    ...own,
    relatedLists: recordTabsEntries(draft, own.relatedLists as unknown[], recordTabsCatalog(own, ownObjects), initial),
  });
  const reopen = (def: Def) => initialRecordTabsDraft(def, ownObjects, recordTabsCatalog(def, ownObjects));

  it('the editor opens with 审批 and 动态 movable at the end of the row the page draws, the copy no longer saying "last"', () => {
    const initial = reopen(own);
    const expected = ['contact.lead', 'task.lead', 'meeting.lead', 'sys_approval_request', 'sys_activity'];
    expect(initial.order).toEqual(expected);
    expect(rowOf(own)).toEqual(expected);
    render(
      <RecordTabsEditor
        catalog={recordTabsCatalog(own, ownObjects)}
        draft={initial}
        initial={initial}
        titleOf={(list) => list.childObject}
        storedLists={null}
        sourceLanguage={false}
        onEdit={vi.fn()}
      />,
    );
    for (const name of ['sys_approval_request', 'sys_activity']) {
      const chip = document.querySelector(`[data-record-tabs-tab="${name}"]`)!;
      expect(chip.querySelector('[data-record-tabs-handle]')).not.toBeNull();
    }
    expect(document.body.textContent).not.toMatch(/draws this tab last/);
  });

  it('附件 shown and moved, 动态 and 审批 moved between related tabs: saved, drawn, and reopened in the same order', () => {
    const initial = reopen(own);
    let draft = editRecordTabsDraft(initial, { kind: 'attachments', hidden: false });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'sys_attachment', to: 1 });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'sys_activity', to: 2 });
    draft = editRecordTabsDraft(draft, { kind: 'move', id: 'sys_approval_request', to: 0 });
    const expected = ['sys_approval_request', 'contact.lead', 'sys_attachment', 'sys_activity', 'task.lead', 'meeting.lead'];
    expect(draft.order).toEqual(expected);

    const def = saved(draft, initial);
    expect(def.relatedLists).toEqual(['sys_approval_request', 'contact', 'sys_attachment', 'sys_activity', 'task', 'meeting']);
    expect(rowOf(def)).toEqual(expected);
    const reopened = reopen(def);
    expect(reopened.order).toEqual(expected);
    expect(editorRow(def, reopened)).toEqual(expected);
  });

  it('审批 moved first, 动态 left last: 动态 is not named, the page still draws it last', () => {
    const initial = reopen(own);
    const draft = editRecordTabsDraft(initial, { kind: 'move', id: 'sys_approval_request', to: 0 });
    const expected = ['sys_approval_request', 'contact.lead', 'task.lead', 'meeting.lead', 'sys_activity'];
    const def = saved(draft, initial);
    expect(def.relatedLists).toEqual(['sys_approval_request', 'contact', 'task', 'meeting']);
    expect(rowOf(def)).toEqual(expected);
    expect(reopen(def).order).toEqual(expected);
  });

  it('CONTROL: an unmoved draft writes the stored list back as it was — the related tabs, then 审批 and 动态', () => {
    const initial = reopen(own);
    expect(saved(initial, initial).relatedLists).toEqual(['contact', 'task', 'meeting']);
  });
});
