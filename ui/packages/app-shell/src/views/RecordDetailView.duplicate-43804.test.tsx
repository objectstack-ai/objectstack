/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43804: the record page's Duplicate. When the `⋯` offers it, and
 * what pressing it hands the console host: the copy's values and the facts the
 * form states. Pressing it writes nothing.
 *
 * Harness: `RecordDetailView.favoritesEntry-12427`'s mount, with the host's
 * context in place of the console.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

const grants = vi.hoisted(() => ({ denied: new Set<string>() }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => {
      const open = actual.usePermissions();
      return React.useMemo(
        () => ({ ...open, can: (object: string, action: string) => !grants.denied.has(action) && open.can(object, action as never) }),
        [open],
      );
    },
  };
});

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: toasts.error,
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
import { RecordDuplicateContext } from './recordDuplicateHost';
import { FavoritesProvider } from '../context/FavoritesProvider';

const RECORD = { id: 'r22', name: 'Light is stuck', code: 'A-1', status: 'assigned' };

const orderObject = (over: Record<string, unknown> = {}) => ({
  name: 'repair_order',
  label: 'Repair order',
  fields: {
    name: { type: 'text', label: 'Name' },
    code: { type: 'text', label: 'Code', unique: true },
    status: {
      type: 'select',
      label: 'Status',
      options: [{ value: 'pending', label: 'Pending', default: true }, { value: 'assigned', label: 'Assigned' }],
    },
  },
  validations: [{ type: 'state_machine', field: 'status', transitions: {}, initialStates: ['pending'] }],
  ...over,
});
const PART = {
  name: 'repair_part',
  label: 'Part',
  pluralLabel: 'Parts',
  fields: {
    name: { type: 'text', label: 'Name' },
    order: { type: 'lookup', label: 'Order', reference: 'repair_order' },
  },
};

async function mount(opts: { object?: Record<string, unknown>; host?: boolean; read?: () => Promise<unknown> } = {}) {
  const objects = [orderObject(opts.object), PART];
  const metadata = {
    objects,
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
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async (): Promise<unknown> => RECORD),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  const openForm = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata}>
        <FavoritesProvider>
          <RecordDuplicateContext.Provider value={opts.host === false ? null : openForm}>
            <MemoryRouter initialEntries={['/apps/ops/repair_order/record/r22']}>
              <Routes>
                <Route
                  path="/apps/:appName/:objectName/record/:recordId"
                  element={<RecordDetailView dataSource={dataSource as any} objects={objects} onEdit={() => {}} />}
                />
              </Routes>
            </MemoryRouter>
          </RecordDuplicateContext.Provider>
        </FavoritesProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Light is stuck' });
  if (opts.read) dataSource.findOne.mockImplementation(opts.read);
  return { dataSource, openForm };
}

async function openMenu(): Promise<string[]> {
  const trigger = (await screen.findAllByRole('button', { name: 'More actions' }))[0];
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await screen.findByRole('menu');
  return screen.getAllByRole('menuitem').map((el) => (el.textContent ?? '').trim());
}

beforeEach(() => {
  localStorage.clear();
  grants.denied.clear();
  toasts.error.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Duplicate in the record page\'s ⋯', () => {
  it('sits just ahead of Share', async () => {
    await mount();
    const items = await openMenu();
    expect(items[items.indexOf('Share') - 1]).toBe('Duplicate');
  });

  it.each([
    ['the object turns `enable.clone` off', { object: { enable: { clone: false } } }, []],
    ['the caller may not create', {}, ['create']],
    ['the object offers no New', { object: { userActions: { create: false } } }, []],
    ['no console host opens the form', { host: false }, []],
  ])('is not offered when %s', async (_why, opts, denied) => {
    denied.forEach((grant) => grants.denied.add(grant));
    await mount(opts);
    const items = await openMenu();
    expect(items).toContain('Share');
    expect(items).not.toContain('Duplicate');
  });

  it('hands the host the copy and what it says, and writes nothing', async () => {
    const { dataSource, openForm } = await mount({ object: { enable: { files: true } } });
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(openForm).toHaveBeenCalledTimes(1));
    expect(openForm).toHaveBeenCalledWith('repair_order', { name: 'Light is stuck' }, {
      source: 'Light is stuck',
      restarted: [{ field: 'status', value: 'pending' }],
      notCopied: ['Parts', 'Attachments'],
    });
    // Read without `$expand`: a form saves ids, not the records they name.
    expect(dataSource.findOne).toHaveBeenLastCalledWith('repair_order', 'r22');
    // The menu is gone before the form comes up.
    expect(screen.queryByRole('menu')).toBeNull();
    expect(dataSource.create).not.toHaveBeenCalled();
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it.each([
    ['refused', async () => { throw new Error('No access'); }],
    ['empty', async () => null],
  ])('a read that comes back %s says so and opens no form', async (_how, read) => {
    const { openForm } = await mount({ read });
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledTimes(1));
    expect(toasts.error.mock.calls[0][0]).toBe('This record could not be read, so it was not duplicated');
    expect(openForm).not.toHaveBeenCalled();
  });
});
