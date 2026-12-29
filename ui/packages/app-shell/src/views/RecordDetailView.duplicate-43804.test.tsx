/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { act, render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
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

async function mount(opts: {
  object?: Record<string, unknown>;
  host?: boolean;
  read?: () => Promise<unknown>;
  /** Other objects of the app, and every record's stored row by `object/id`. */
  objects?: Array<Record<string, unknown>>;
  rows?: Record<string, unknown>;
} = {}) {
  const objects = [orderObject(opts.object), PART, ...(opts.objects ?? [])];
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
    findOne: vi.fn(async (object: string, id: string): Promise<unknown> => (opts.rows ? await opts.rows[`${object}/${id}`] : RECORD)),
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

/**
 * objectstack#45676: a copy of a line is one more line under the line's own
 * parent, so the object's `userActions.create` conditions read that parent, as
 * New and Add on the parent's page do.
 */
describe('Duplicate on a line reads its parent', () => {
  const PLAIN = "record.stage != 'closed'";
  const GUARDED = "!(has(record.stage) && record.stage == 'closed')";
  const parentObject = (name: string) => ({
    name,
    label: name,
    fields: { name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
  });
  const site = parentObject('site');
  const contract = parentObject('contract');
  const NAME = { name: { type: 'text', label: 'Name' } };
  const toSite = { site: { type: 'master_detail', label: 'Site', reference: 'site' } };
  const toContract = { contract: { type: 'lookup', label: 'Contract', reference: 'contract' } };
  const line = (create: Record<string, unknown> | undefined, fields: Record<string, unknown> = toSite) => ({
    fields: { ...NAME, ...fields },
    validations: [],
    ...(create ? { userActions: { create } } : {}),
  });
  const rows = (own: Record<string, unknown>, parents: Record<string, unknown> = {}) => ({
    'repair_order/r22': { id: 'r22', name: 'Light is stuck', ...own },
    ...parents,
  });
  const parent = (id: string, stage?: string) => ({ id, name: id, ...(stage ? { stage } : {}) });
  const parentReads = (dataSource: { findOne: ReturnType<typeof vi.fn> }) =>
    dataSource.findOne.mock.calls.filter(([object]) => object !== 'repair_order').map(([object, id]) => `${object}/${id}`);
  /** Whether the open menu holds Duplicate once every parent read has answered. */
  const offered = async (dataSource: { findOne: ReturnType<typeof vi.fn> }, reads: number) => {
    await waitFor(() => expect(parentReads(dataSource)).toHaveLength(reads));
    await act(async () => {});
    const items = await openMenu();
    expect(parentReads(dataSource)).toHaveLength(reads);
    return items.some((item) => item.startsWith('Duplicate')); // A greyed entry carries its reason too.
  };

  it.each([
    ['open', 'plain', PLAIN, true],
    ['closed', 'plain', PLAIN, false],
    ['open', 'guarded', GUARDED, true],
    ['closed', 'guarded', GUARDED, false],
  ])('an %s parent under a %s condition', async (stage, _kind, visibleWhen, expected) => {
    const { dataSource } = await mount({
      object: line({ visibleWhen }),
      objects: [site],
      rows: rows({ site: { id: 's1', name: 's1' } }, { 'site/s1': parent('s1', stage) }),
    });
    expect(await offered(dataSource, 1)).toBe(expected);
    expect(parentReads(dataSource)).toEqual(['site/s1']);
  });

  it('greys it when the parent answers `disabledWhen`', async () => {
    const { dataSource } = await mount({
      object: line({ disabledWhen: "record.stage == 'closed'" }),
      objects: [site],
      rows: rows({ site: 's1' }, { 'site/s1': parent('s1', 'closed') }),
    });
    expect(await offered(dataSource, 1)).toBe(true);
    expect(screen.getByRole('menuitem', { name: /^Duplicate/ })).toHaveAttribute('aria-disabled', 'true');
  });

  it('is not offered while the parent is read, then once', async () => {
    let answer!: (row: unknown) => void;
    const { dataSource } = await mount({
      object: line({ visibleWhen: GUARDED }),
      objects: [site],
      rows: rows({ site: 's1' }, { 'site/s1': new Promise((resolve) => { answer = resolve; }) }),
    });
    expect(await offered(dataSource, 1)).toBe(false);
    await act(async () => answer(parent('s1', 'open')));
    expect(await screen.findByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument();
  });

  it.each([
    ['no condition', undefined, { site: 's1' }, true],
    ['a plain `true`', { visibleWhen: true }, { site: 's1' }, true],
    ['no parent set, a plain condition', { visibleWhen: PLAIN }, {}, false],
    ['no parent set, a guarded condition', { visibleWhen: GUARDED }, {}, true],
  ])('reads no parent with %s', async (_why, create, own, expected) => {
    const { dataSource } = await mount({
      object: line(create),
      objects: [site],
      rows: rows(own, { 'site/s1': parent('s1', 'closed') }),
    });
    expect(await offered(dataSource, 0)).toBe(expected);
  });

  it('is judged with no record when the parent cannot be read', async () => {
    const { dataSource } = await mount({ object: line({ visibleWhen: PLAIN }), objects: [site], rows: rows({ site: 's1' }) });
    expect(await offered(dataSource, 1)).toBe(false);
  });

  it('an owning parent answers alone, whatever else the line points at', async () => {
    const { dataSource } = await mount({
      object: line({ visibleWhen: GUARDED }, { ...toContract, ...toSite }),
      objects: [site, contract],
      rows: rows({ site: 's1', contract: 'c1' }, { 'site/s1': parent('s1', 'closed'), 'contract/c1': parent('c1', 'open') }),
    });
    expect(await offered(dataSource, 1)).toBe(false);
    expect(parentReads(dataSource)).toEqual(['site/s1']);
  });

  // A parent without a `stage`: the plain condition cannot be read on it.
  it.each([
    ['one admits it and the other has no say', PLAIN, 'open', undefined, true],
    ['one refuses it and the other has no say', PLAIN, 'closed', undefined, false],
    ['one refuses it and the other admits it', PLAIN, 'closed', 'open', false],
    ['one refuses it and a guarded condition admits the other', GUARDED, 'closed', undefined, false],
    ['neither can say', PLAIN, undefined, undefined, false],
  ])('with two parents by lookup, when %s', async (_why, visibleWhen, siteStage, contractStage, expected) => {
    const { dataSource } = await mount({
      object: line({ visibleWhen }, { site: { ...toSite.site, type: 'lookup' }, ...toContract }),
      objects: [site, contract],
      rows: rows({ site: 's1', contract: 'c1' }, { 'site/s1': parent('s1', siteStage), 'contract/c1': parent('c1', contractStage) }),
    });
    expect(await offered(dataSource, 2)).toBe(expected);
  });
});
