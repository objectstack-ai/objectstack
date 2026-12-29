/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40011 item 5 — on the record page a credential or container row
 * the page cannot edit in place offers "Edit in form", and its click reaches
 * the host's `onEdit` (the same form the header's Edit opens) with the field to
 * open at: `onEdit({ id }, objectName, { focusField })`. Offered while the
 * header's Edit is: an object whose records are not editable from here draws
 * none.
 *
 * Harness: the `RecordDetailView.drawerLevelEdit-33111` mount.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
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

import { I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';
import { FavoritesProvider } from '../context/FavoritesProvider';

const HOOK = { objectName: 'crm_hook', recordId: 'H-1' };

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  name: { type: 'text', label: 'Name' },
  api_key: { type: 'password', label: 'API Key' },
};

const OBJECTS = [
  // The permissive bucket: edit opens.
  { name: 'crm_hook', label: 'Hook', managedBy: 'platform', fields: FIELDS },
  // An engine-owned system object: no Edit, so no way to its form.
  { name: 'sys_hook', label: 'System hook', isSystem: true, managedBy: 'engine-owned', fields: FIELDS },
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

function mountRecordPage(objectName: string) {
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async (_o: string, id: string) => ({ id, name: 'Hook one', api_key: '••••••' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
  const onEdit = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={METADATA}>
        <FavoritesProvider>
          <MemoryRouter initialEntries={[{ pathname: `/apps/crm/${objectName}/record/${HOOK.recordId}` }]}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={dataSource} objects={OBJECTS} onEdit={onEdit} />}
              />
            </Routes>
          </MemoryRouter>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  return { onEdit, dataSource };
}

const rowOf = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement | null;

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

describe('"Edit in form" opens the host record form at that field (objectstack#40011)', () => {
  it('a password row\'s button hands onEdit the record, its object and the field', async () => {
    const { onEdit } = mountRecordPage(HOOK.objectName);
    const button = await waitFor(
      () => {
        const el = rowOf('api_key')?.querySelector('[data-detail-edit-in-form]') as HTMLElement | null;
        expect(el).toBeTruthy();
        return el!;
      },
      { timeout: 5000 },
    );
    expect(button.getAttribute('aria-label')).toBe('Edit in form');
    fireEvent.click(button);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith({ id: HOOK.recordId }, HOOK.objectName, { focusField: 'api_key' });
    // CONTROL: the text rows edit in place; the password row is the one offer.
    expect(document.querySelectorAll('[data-detail-edit-in-form]')).toHaveLength(1);
  });

  it('an object whose records offer no Edit draws none', async () => {
    mountRecordPage('sys_hook');
    await waitFor(() => expect(rowOf('api_key')).not.toBeNull(), { timeout: 5000 });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(rowOf('api_key')!.querySelector('[data-detail-edit-in-form]')).toBeNull();
  });
});
