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
import { editRecordTabsDraft, recordTabsCatalog } from '../recordTabsConfigModel';
import { initialInstalledTabsDraft, installedTabsEntries } from '../recordTabsInstalled';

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
