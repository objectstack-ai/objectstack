// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47492 — a page in Setup that lists what the system keeps
 * (`system-data`, `engine-owned`) says what it is for: the object's description
 * stands in the page header, and on a phone under the page's top row, instead
 * of waiting in ⋮ More. Every other list keeps objectstack#35878's shape: the
 * description is in ⋮ More and nowhere else.
 *
 * The Search Terms page also offers Preview Terms in its empty state: the
 * toolbar's own action, with the toolbar's own gates and dialog.
 *
 * The real `ObjectView` and `ListView`, in a real i18next instance in `en`; the
 * permission answer and the phone verdict are stand-ins.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

const reader = vi.hoisted(() => ({ capable: true, phone: false }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    // What the capability gate reads, through the page's action runtime.
    get systemPermissions() {
      return reader.capable ? ['manage_platform_settings'] : [];
    },
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('../hooks/usePhoneViewport.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePhoneViewport: () => reader.phone,
  isPhoneViewportNow: () => reader.phone,
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

import { ObjectView } from './ObjectView';
import { PhonePageBarEnd, PhonePageBarProvider } from '../layout/PhonePageBar';
import { ExpressionProvider } from '../providers/ExpressionProvider';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

const DESCRIPTION = 'What this page is for.';

const PREVIEW_TERMS = {
  name: 'preview_terms',
  label: 'Preview Terms',
  variant: 'secondary',
  locations: ['list'],
  type: 'script',
  target: 'preview_terms',
  requiredPermissions: ['manage_platform_settings'],
  params: [{ name: 'question', type: 'textarea', label: 'Question', required: true }],
};

function object(name: string, managedBy: string | undefined, actions: unknown[] = []) {
  return {
    name,
    label: 'Thing',
    pluralLabel: 'Things',
    description: DESCRIPTION,
    ...(managedBy ? { managedBy } : {}),
    fields: { id: { type: 'text', label: 'Id' }, term: { type: 'text', label: 'Term' } },
    actions,
    listViews: { all: { name: 'all', label: 'All', type: 'grid', columns: ['term'] } },
  };
}

beforeEach(() => {
  reader.capable = true;
  reader.phone = false;
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Mount an object's list with zero rows and hand back its empty state. */
async function open(app: string, def: ReturnType<typeof object>, search = '') {
  const dataSource = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as never;
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <MemoryRouter initialEntries={[`/apps/${app}/${def.name}${search}`]}>
          <PhonePageBarProvider>
            <PhonePageBarEnd />
            <Routes>
              <Route
                path="/apps/:appName/:objectName"
                element={<ObjectView dataSource={dataSource} objects={[def]} onEdit={() => {}} />}
              />
            </Routes>
          </PhonePageBarProvider>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  return screen.findByTestId('empty-state', undefined, { timeout: 5000 });
}

/** The description lines of the page: the header's, and the phone's. */
function lines() {
  const phone = screen.queryByTestId('object-view-phone-description');
  const header = within(screen.getByTestId('page-header')).queryByTestId('page-header-description');
  return { header: header?.textContent ?? null, phone: phone?.textContent ?? null };
}

/** Whether a ⋮ / ⋯ menu within `root` holds the description. */
async function menuHoldsDescription(root: HTMLElement): Promise<boolean> {
  const trigger = root.querySelector<HTMLElement>('[data-testid="object-view-more-actions"], [aria-haspopup="menu"][aria-label="More actions"]');
  if (!trigger) return false;
  fireEvent.keyDown(trigger, { key: 'Enter' });
  await screen.findByRole('menu');
  return screen.queryByTestId('object-view-description') !== null;
}

describe('a system-kept page in Setup shows its description (objectstack#47492)', () => {
  it.each(['system-data', 'engine-owned'])('%s: in the page header, and not again in ⋮ More', async (bucket) => {
    await open('setup', object('sys_thing', bucket));
    expect(lines()).toEqual({ header: DESCRIPTION, phone: DESCRIPTION });
    // The two are elements of the page column, with no loose text beside them.
    const column = screen.getByTestId('object-view-phone-description').parentElement!;
    expect([...column.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)).toEqual([]);
    // The phone's line is drawn only where the header is not: never both.
    expect(screen.getByTestId('object-view-phone-description').className).toMatch(/\bmd:hidden\b/);
    expect(screen.getByTestId('page-header').parentElement!.className).toMatch(/\bhidden md:block\b/);
    expect(await menuHoldsDescription(document.body)).toBe(false);
  });

  it('on a phone it is not repeated in the top row’s menu either', async () => {
    reader.phone = true;
    await open('setup', object('sys_thing', 'system-data'));
    expect(lines().phone).toBe(DESCRIPTION);
    expect(await menuHoldsDescription(await screen.findByTestId('phone-page-bar-end'))).toBe(false);
  });
});

describe('every other list keeps its header and its ⋮ More (objectstack#35878)', () => {
  it.each([
    ['a business object in its own app', 'crm', undefined],
    ['a business object opened inside Setup', 'setup', undefined],
    ['an identity object in Setup', 'setup', 'better-auth'],
    ['a system-kept object outside Setup', 'account', 'system-data'],
  ])('%s: the description is in ⋮ More alone', async (_case, app, bucket) => {
    await open(app, object('thing', bucket));
    // Outside Setup the bar has no description line; in Setup it is empty.
    expect(lines()).toEqual({ header: app === 'setup' ? '' : null, phone: null });
    expect(await menuHoldsDescription(document.body)).toBe(true);
  });

  it('and on a phone in the top row’s menu', async () => {
    reader.phone = true;
    await open('crm', object('thing', undefined));
    expect(lines().phone).toBeNull();
    expect(await menuHoldsDescription(await screen.findByTestId('phone-page-bar-end'))).toBe(true);
  });
});

describe('the Search Terms empty state offers Preview Terms (objectstack#47492)', () => {
  it('beside the add-record action, and it opens its dialog from inside the page', async () => {
    const empty = await open('setup', object('sys_search_term', 'system-data', [PREVIEW_TERMS]));
    fireEvent.click(within(empty).getByRole('button', { name: 'Preview Terms' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Question')).toBeTruthy();
  });

  it('is not drawn for a reader who may not run it', async () => {
    reader.capable = false;
    const empty = await open('setup', object('sys_search_term', 'system-data', [PREVIEW_TERMS]));
    expect(within(empty).queryByRole('button', { name: 'Preview Terms' })).toBeNull();
    expect(within(empty).getByTestId('empty-state-add-record')).toBeTruthy();
  });

  it('is not drawn once the reader’s own search emptied the list', async () => {
    const empty = await open('setup', object('sys_search_term', 'system-data', [PREVIEW_TERMS]), '?uf__search=nothing');
    await waitFor(() => expect(within(empty).getByTestId('empty-state-clear-search')).toBeTruthy());
    expect(within(empty).queryByRole('button', { name: 'Preview Terms' })).toBeNull();
  });

  it('CONTROL — another object’s toolbar action stays in the toolbar', async () => {
    const empty = await open('setup', object('sys_thing', 'system-data', [PREVIEW_TERMS]));
    expect(screen.getByRole('button', { name: 'Preview Terms' })).toBeTruthy();
    expect(within(empty).queryByRole('button', { name: 'Preview Terms' })).toBeNull();
  });
});
