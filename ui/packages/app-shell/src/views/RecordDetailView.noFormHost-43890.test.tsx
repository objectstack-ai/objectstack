/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43890 — a host that mounts no record form hands the record view
 * no `onEdit`, and no control that would open the form is drawn: neither the
 * header's Edit nor a row's "Edit in form". Before, the view drew them whatever
 * the host did with the click, so Studio's preview of a list page and the inbox
 * pane each held an Edit that did nothing.
 *
 * What edits in place needs no form and stays: a field's pencil, and the Edit
 * of a page drawing body tables, which enters the edit state.
 *
 * Harness: the `RecordDetailView.editInForm-40011` mount.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

vi.mock('../console/appObjectScope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useEmbeddedRecordObjects: () => ({ objects: OBJECTS, ready: true, failedNames: [], failedAnswer: null }),
}));

import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
// Reached through an `import()` in a function body: the first load is paid
// here, never inside a case (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { RecordDetailView } from './RecordDetailView';
import { InboxEmbeddedRecord } from './inbox/InboxPageDetail';
import { FavoritesProvider } from '../context/FavoritesProvider';

const ID = 'H-1';
const NAME = { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } };

const OBJECTS = [
  { name: 'crm_hook', label: 'Hook', managedBy: 'platform', fields: { ...NAME, city: { type: 'text', label: 'City' }, api_key: { type: 'password', label: 'API Key' } } },
  // A page drawing a body table: a field group places the child list.
  {
    name: 'crm_quote',
    label: 'Quote',
    managedBy: 'platform',
    fields: {
      ...NAME,
      name: { ...NAME.name, group: 'basic' },
      api_key: { type: 'password', label: 'API Key', group: 'basic' },
    },
    fieldGroups: [
      { key: 'basic', label: 'Basic' },
      { key: 'lines', label: 'Lines', relatedList: 'crm_line' },
    ],
  },
  {
    name: 'crm_line',
    label: 'Line',
    managedBy: 'platform',
    fields: { ...NAME, quote: { type: 'master_detail', reference: 'crm_quote', label: 'Quote', inlineEdit: 'grid' } },
  },
];

const METADATA = {
  objects: OBJECTS,
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as any;

const dataSource = {
  find: vi.fn(async () => ({ data: [], total: 0 })),
  findOne: vi.fn(async (_o: string, id: string) => ({ id, name: 'Hook one', city: 'London', api_key: '••••••' })),
  create: vi.fn(async () => ({})),
  update: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
} as any;

function mount(view: React.ReactElement) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={METADATA}>
        <FavoritesProvider>
          <MemoryRouter initialEntries={['/studio/pkg/page/hooks']}>
            <Routes>
              <Route path="*" element={view} />
            </Routes>
          </MemoryRouter>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

const record = (objectName: string, onEdit?: () => void) => (
  <RecordDetailView
    dataSource={dataSource}
    objects={OBJECTS}
    objectNameOverride={objectName}
    recordIdOverride={ID}
    embedded
    onEdit={onEdit}
  />
);

const WAIT = { timeout: 5000 };
const rowOf = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement | null;
const drawn = () => waitFor(() => expect(rowOf('api_key')).not.toBeNull(), WAIT);
const editButton = () => screen.queryByRole('button', { name: 'Edit' });
const editInForm = () => document.querySelector('[data-detail-edit-in-form]');

beforeEach(() => {
  cleanup();
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('objectstack#43890 — a record drawn where no form can open', () => {
  it('draws neither Edit nor "Edit in form"; a field still edits in place', async () => {
    mount(record('crm_hook'));
    await drawn();
    await screen.findByRole('toolbar', undefined, WAIT);
    expect(editButton()).toBeNull();
    expect(editInForm()).toBeNull();
    fireEvent.click(await within(rowOf('city')!).findByRole('button', { name: 'Click to edit' }, WAIT));
    expect(await screen.findByDisplayValue('London', undefined, WAIT)).toBeTruthy();
  });

  it('CONTROL — a host with a form gets both', async () => {
    const onEdit = vi.fn();
    mount(record('crm_hook', onEdit));
    await drawn();
    await waitFor(() => expect(editButton()).toBeEnabled(), WAIT);
    fireEvent.click(editButton()!);
    expect(onEdit).toHaveBeenCalledWith({ id: ID }, 'crm_hook');
    expect(editInForm()).not.toBeNull();
  });

  it('a page drawing body tables keeps its Edit, which edits in place, and no "Edit in form"', async () => {
    mount(record('crm_quote'));
    // Greyed until the reads that decide whether this record can be edited are in.
    await waitFor(() => expect(editButton()).toBeEnabled(), WAIT);
    expect(rowOf('api_key')).not.toBeNull();
    expect(editInForm()).toBeNull();
    fireEvent.click(editButton()!);
    expect(await screen.findByRole('button', { name: 'Save' }, WAIT)).toBeTruthy();
    expect(editButton()).toBeNull();
  });

  it('the inbox pane, which mounts no form, draws no Edit', async () => {
    mount(<InboxEmbeddedRecord objectName="crm_hook" recordId={ID} dataSource={dataSource} />);
    await drawn();
    await screen.findByRole('toolbar', undefined, WAIT);
    expect(editButton()).toBeNull();
    expect(editInForm()).toBeNull();
  });
});
