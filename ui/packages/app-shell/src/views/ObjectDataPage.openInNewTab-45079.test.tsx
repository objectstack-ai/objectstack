/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45079 — the data page opens a record in a new tab at the address
 * the console is served under. Its record name was no link, so a Ctrl or
 * middle click never reached a new tab, and the address it handed
 * `window.open` was the bare router path. Rendered through the real page,
 * `ListView`, grid and gallery under a real browser router with a basename;
 * the oracle for the address is react-router's own `Link`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Routes, Route, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider } from '@object-ui/permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// The record body: not what this file reads.
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

// The page reaches each of these by a dynamic `import()`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import '@object-ui/plugin-grid';
import { ObjectDataPage } from './ObjectDataPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';

const OBJECT = 'crm_visit';
const ROW = { id: 'v/1', name: 'Spring visit', photo: 'https://example.com/a.png' };
const PAGE = `/apps/com.example.crm/${OBJECT}/data`;
const RECORD = `/apps/com.example.crm/${OBJECT}/record/v%2F1`;
const OBJECTS = [{
  name: OBJECT,
  label: 'Visit',
  pluralLabel: 'Visits',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, photo: { type: 'image', label: 'Photo' } },
}];

function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
const location = () => screen.getByTestId('location').textContent;

function mount(basename: string, apiOperations?: string[]) {
  window.history.replaceState(null, '', `${basename}${PAGE}`);
  const dataSource = {
    find: vi.fn(async () => ({ data: [ROW], total: 1 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name) ?? null),
  } as never;
  const permissions = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [],
    permissionSets: ['admin'], systemPermissions: [], fields: {},
    objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, ...(apiOperations ? { apiOperations } : {}) } },
  };
  render(
    <MePermissionsProvider initialPermissions={permissions as never}>
      <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
        <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
          <BrowserRouter basename={basename || undefined}>
            <LocationProbe />
            <Link to={RECORD} data-testid="oracle">oracle</Link>
            <Routes>
              <Route path="/apps/:appName/:objectName/data" element={<ObjectDataPage dataSource={dataSource} objects={OBJECTS} />} />
              <Route path="*" element={null} />
            </Routes>
          </BrowserRouter>
        </ExpressionProvider>
      </I18nProvider>
    </MePermissionsProvider>,
  );
}

const WAIT = { timeout: 5000 };
const nameLink = () => screen.findByTestId('primary-field-link', undefined, WAIT);
/** The gallery, chosen in the page's own 「View settings」. */
async function galleryCard(): Promise<HTMLElement> {
  await nameLink();
  fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
  fireEvent.click(await screen.findByTestId('options-row-layout', undefined, WAIT));
  fireEvent.click(await screen.findByTestId('view-switcher-list-gallery', undefined, WAIT));
  return screen.findByRole('listitem', undefined, WAIT);
}

let open: ReturnType<typeof vi.fn>;
beforeEach(() => {
  open = vi.fn(() => null);
  vi.stubGlobal('open', open);
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe.each([['/_console'], ['']])('objectstack#45079 — the data page, console served at "%s"', (basename) => {
  it('the record name links to the address, and a click for a new tab is left to the browser', async () => {
    mount(basename);
    const link = await nameLink();
    expect(link.getAttribute('href')).toBe(`${basename}${RECORD}`);
    expect(link.getAttribute('href')).toBe(screen.getByTestId('oracle').getAttribute('href'));
    // `true`: nothing prevented the browser's own answer, a new tab.
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(true);
    expect(location()).toBe(PAGE);
    expect(open).not.toHaveBeenCalled();
  });

  it('a plain click on the name opens the record in this tab', async () => {
    mount(basename);
    fireEvent.click(await nameLink());
    await waitFor(() => expect(location()).toBe(RECORD));
    expect(open).not.toHaveBeenCalled();
  });

  it('the page drawn as a gallery: a Ctrl click and a middle click on a card open the same address', async () => {
    mount(basename);
    const card = await galleryCard();
    fireEvent.click(card, { ctrlKey: true });
    fireEvent(card, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([[`${basename}${RECORD}`, '_blank'], [`${basename}${RECORD}`, '_blank']]);
    expect(location()).toBe(PAGE);
  });
});

it('objectstack#45079 — CONTROL: a list-only object\'s name is no link', async () => {
  mount('/_console', ['list']);
  const name = await screen.findByText(ROW.name, undefined, WAIT);
  expect(name.closest('a')).toBeNull();
});
