/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44045 — the object settings' related lists follow the record
 * page: a list a field group places comes before the others, and has its tab
 * in the preview wherever the record page draws one. The record page's own
 * 「Configure tabs」 editor opens on that order too, for an object of a writable
 * package and for an installed one.
 *
 * Each case draws the settings panel's preview and the real `RecordDetailView`
 * over the same object, and reads the page's tab row off the DOM. No order is
 * written down twice, so a change to one surface alone fails here.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../../hooks/useRecordApprovals';
import { RecordDetailView } from '../RecordDetailView';
import { editRecordTabsDraft, initialRecordTabsDraft, recordTabsCatalog, recordTabsEntries } from '../recordTabsConfigModel';
import { initialInstalledTabsDraft } from '../recordTabsInstalled';
import { _resetRecordPageShownTabs } from '../recordPagePayload';
import { ObjectSettingsPanel } from './ObjectSettingsPanel';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const BASE = 'http://test.local';
const OBJECT = 'os_44045_quote';
type Row = Record<string, unknown>;

const child = (name: string, label: string): Row => ({
  name: `os_44045_${name}`,
  label,
  fields: {
    name: { type: 'text', label: 'Name' },
    quote: { type: 'lookup', reference: OBJECT, label: 'Quote' },
  },
});
/** The children, in registration order; the field groups place `task` and `visit`. */
const CHILDREN = [child('line', 'Line'), child('task', 'Task'), child('contact', 'Contact'), child('visit', 'Visit')];
const LINE = 'os_44045_line';
const TASK = 'os_44045_task';
const CONTACT = 'os_44045_contact';
const VISIT = 'os_44045_visit';

const quote = (extra: Row = {}): Row => ({
  name: OBJECT,
  label: 'Quote',
  enable: { files: true },
  fields: { name: { type: 'text', label: 'Name' }, note: { type: 'text', label: 'Note' } },
  fieldGroups: [
    { key: 'basics', label: 'Basics', fields: ['name', 'note'] },
    { key: 'tasks', label: 'Tasks', relatedList: TASK },
    { key: 'visits', label: 'Visits', relatedList: VISIT },
  ],
  ...extra,
});

/** What the preview calls each tab of the record page's row. */
const LABEL_OF_TAB: Record<string, string> = {
  ...Object.fromEntries(CHILDREN.map((c) => [`${c.name as string}.quote`, c.label as string])),
  attachments: 'Attachments',
  timeline: 'Activity',
};

/** The tabs editor's id of a built-in tab of the page's row; a related tab has one id on both. */
const EDITOR_ID_OF_TAB: Record<string, string> = { attachments: 'sys_attachment', timeline: 'sys_activity' };

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** The parts of the page read's body the answer goes by. */
interface PageAsk { related?: Array<{ object: string; field: string }>; fieldAccess?: unknown; approvals?: unknown; dataLock?: unknown }

function answer(path: string, body: PageAsk | undefined, objects: readonly Row[]): unknown {
  const meta = /\/api\/v1\/meta\/object\/([^/?]+)/.exec(path);
  if (meta) return { success: true, data: objects.find((o) => o.name === meta[1]) ?? null };
  if (/\/page$/.test(path)) {
    return {
      success: true,
      data: {
        object: OBJECT,
        id: 'q1',
        record: { id: 'q1', name: 'Quote 1' },
        related: (body?.related ?? []).map((r) => ({ object: r.object, field: r.field, total: 0, records: [] })),
        ...(body?.fieldAccess ? { fieldAccess: { object: OBJECT, recordId: 'q1', readable: ['name'], editable: ['name'], writable: true } } : {}),
        ...(body?.approvals ? { approvals: { requests: [], lock: { locked: false } } } : {}),
        ...(body?.dataLock ? { dataLock: { locked: false } } : {}),
      },
    };
  }
  return { success: true, data: { records: [], total: 0 } };
}

function store(objects: readonly Row[]): MetadataContextValue {
  return {
    apps: [], objects, dashboards: [], reports: [], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  } as unknown as MetadataContextValue;
}

/** The labels the settings panel previews, its approvals tab (a record's own state) left out. */
function previewedTabs(def: Row): string[] {
  const view = render(
    <MetadataCtx.Provider value={store([def, ...CHILDREN])}>
      <ObjectSettingsPanel name={OBJECT} draft={def} onPatch={() => {}} locale="en-US" />
    </MetadataCtx.Provider>,
  );
  const text = screen.getByTestId('related-lists-preview-side').textContent!.replace(/^Tabs: /, '');
  view.unmount();
  return text.split(' · ').filter((label) => label !== 'Approvals');
}

/** The tab ids the real record page draws after its overview and field tabs. */
async function recordPageTabs(def: Row): Promise<string[]> {
  const objects = [def, ...CHILDREN];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) return json({ success: true, data: { capabilities: {}, routes: {} } });
    return json(answer(path, typeof init?.body === 'string' ? JSON.parse(init.body) : undefined, objects));
  });
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const { container } = render(
    <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/q1`]}>
      <MetadataCtx.Provider value={store(objects)}>
        <RecordDetailView dataSource={ds as never} objects={objects as never} onEdit={() => {}} objectNameOverride={OBJECT} recordIdOverride="q1" />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  const ids = () => [...new Set([...container.querySelectorAll('[role="tab"][data-record-tab]')].map((tab) => tab.getAttribute('data-record-tab')!))];
  // The stream is drawn for every case's object, so the row is complete with it.
  await waitFor(() => expect(ids()).toContain('timeline'));
  return ids().filter((id) => id in LABEL_OF_TAB);
}

/** The greyed rows below the list, by child. */
function tailOrder(def: Row): string[] {
  const view = render(
    <MetadataCtx.Provider value={store([def, ...CHILDREN])}>
      <ObjectSettingsPanel name={OBJECT} draft={def} onPatch={() => {}} locale="en-US" />
    </MetadataCtx.Provider>,
  );
  const rows = screen.queryAllByTestId(/^related-lists-tail-row-/)
    .map((el) => LABEL_OF_TAB[el.getAttribute('data-testid')!.replace('related-lists-tail-row-', '')]);
  view.unmount();
  return rows;
}

beforeEach(() => {
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  _resetRecordPageShownTabs();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('RelatedListsEditor — the order and the preview are the record page\'s (objectstack#44045)', () => {
  it.each<[string, Row]>([
    ['no relatedLists', {}],
    ['an empty list', { relatedLists: [] }],
    ["'*' alone", { relatedLists: ['*'] }],
    ['a placed list named after another', { relatedLists: [LINE, TASK] }],
    ["a placed list named, the rest at '*'", { relatedLists: [VISIT, '*', LINE] }],
    ['no placed list named', { relatedLists: [CONTACT, 'sys_attachment'] }],
    ['built-in tabs between the lists', { relatedLists: ['sys_activity', TASK, 'sys_attachment', CONTACT] }],
    ['a placed list drawn in a field tab', { fieldTabs: [{ key: 'tasks', groups: ['tasks'] }] }],
    ['no field group places a list', { fieldGroups: [{ key: 'basics', label: 'Basics', fields: ['name', 'note'] }] }],
  ])('%s: the preview and the tabs editor hold the record page\'s tabs, in its order', async (_case, extra) => {
    const def = quote(extra);
    const previewed = previewedTabs(def);
    const page = await recordPageTabs(def);
    expect(page.length).toBeGreaterThan(1);
    expect(previewed).toEqual(page.map((id) => LABEL_OF_TAB[id]));

    // The page's own tabs editor opens on the row it is about to arrange.
    const objects = [def, ...CHILDREN];
    const catalog = recordTabsCatalog(def, objects);
    for (const open of [initialRecordTabsDraft, initialInstalledTabsDraft]) {
      expect(open(def, objects, catalog).order.filter((id) => id !== 'sys_approval_request'))
        .toEqual(page.map((id) => EDITOR_ID_OF_TAB[id] ?? id));
    }
  });

  it.each<[string, Row, string[]]>([
    ['no relatedLists', {}, ['Task', 'Visit', 'Line', 'Contact']],
    ["'*' alone", { relatedLists: ['*'] }, ['Task', 'Visit', 'Line', 'Contact']],
    ['a list named', { relatedLists: [VISIT, '*'] }, ['Task', 'Line', 'Contact']],
    ['nothing placed', { fieldGroups: [] }, ['Line', 'Task', 'Contact', 'Visit']],
  ])('%s: the lists below stand placed first, each part in registration order', (_case, extra, expected) => {
    expect(tailOrder(quote(extra))).toEqual(expected);
  });

  it('one renamed tab saves the list in the order the page had, not in registration order', () => {
    const def = quote();
    const objects = [def, ...CHILDREN];
    const catalog = recordTabsCatalog(def, objects);
    const opened = initialRecordTabsDraft(def, objects, catalog);
    const renamed = editRecordTabsDraft(opened, { kind: 'rename', id: `${CONTACT}.quote`, label: 'People' });
    expect(recordTabsEntries(renamed, undefined, catalog, opened)).toEqual([TASK, VISIT, LINE, { list: CONTACT, label: 'People' }, 'sys_attachment']);
  });

  it('a placed list drawn inside a field tab gets no tab of its own', () => {
    expect(previewedTabs(quote({ fieldTabs: [{ key: 'tasks', groups: ['tasks'] }] }))).toEqual(['Visit', 'Line', 'Contact', 'Attachments', 'Activity']);
  });

  it('a placed list keeps its named place and has its tab beside its table in the body', () => {
    const def = quote({ relatedLists: [LINE, TASK, 'sys_activity'] });
    render(
      <MetadataCtx.Provider value={store([def, ...CHILDREN])}>
        <ObjectSettingsPanel name={OBJECT} draft={def} onPatch={() => {}} locale="en-US" />
      </MetadataCtx.Provider>,
    );
    expect(screen.getByTestId('related-lists-preview-body')).toHaveTextContent('In the body: Task · Visit');
    expect(screen.getByTestId('related-lists-preview-side')).toHaveTextContent('Tabs: Line · Task · Activity · Approvals');
  });
});
