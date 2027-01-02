/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * RecordDetailView's shared harness: the per-issue pins that render the real
 * `RecordDetailView` over the same chrome mocks, folded into one file
 * (objectstack#29469, the rollout of objectstack#25911's pilot).
 *
 * Each block below was its own file, named in its `describe`, with the same
 * eight mocks, declared once here: `@object-ui/auth` answering a signed-in
 * `Ada` with no active organization, `@object-ui/collaboration` with no
 * presence, `sonner`'s `toast` as spies, and the five pieces of orthogonal
 * chrome (`./ActionConfirmDialog`, `./ActionParamDialog`,
 * `./ActionResultDialog`, `./FlowRunner`, `./MetadataInspector`) drawing
 * nothing. Under the `dom` project's `isolate: true`, each of those files paid
 * the whole module graph's import again, and the import was nearly all of a
 * file's time. Here the graph loads once. Every block keeps its fixtures,
 * hooks and assertions as they were, and its issue number in its `describe`.
 *
 * Isolation between blocks:
 *  - React Testing Library's `cleanup()` runs after every test (the `dom`
 *    setup registers it).
 *  - Every fixture, data source and call log is declared inside its block,
 *    and a former file's module-level hooks are its block's own hooks, so the
 *    `fetch` stub a block installs is the one its tests see.
 *  - Every block's first line is `restoreAfterBlock()` (below). A former file
 *    got a fresh window, a fresh registry and fresh mocks; a block shares
 *    them with the blocks after it, so after its last test the helper puts
 *    back what the block left: registry entries, a swapped-in
 *    `localStorage`, the contents of both storages, the `lang` / `dir` that
 *    `I18nProvider` sets on `<html>`, the `innerWidth` / `innerHeight` a
 *    block pins, the address a block writes into `history`, and the call
 *    history of the mocks above.
 *  - react-i18next's global instance, which a mounted `I18nProvider`
 *    installs, is put back after every test by `vitest.setup.i18n-global.ts`,
 *    so a block that mounts no provider still renders with none.
 *
 * A new `RecordDetailView` pin that renders over these eight mocks joins this
 * file as its own top-level `describe` that opens with `restoreAfterBlock()`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll, onTestFinished } from 'vitest';
import { render, waitFor, cleanup, screen, act, fireEvent, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, BrowserRouter, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
// The view loads these lazily: the first load is paid while the file is
// collected, never inside a case's timeout (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';
// The enlarged related list draws its rows with `object-grid`, which registers
// on this load. Loaded inside one block, the block's restore would take the
// registration off for every block after it.
import '@object-ui/plugin-grid';
import { RelatedCountStore } from '@object-ui/components';
import { ComponentRegistry, SaveNotConfirmedError, announceActionWrite, setSeveralCompanies } from '@object-ui/core';
import { UploadProvider, type UploadAdapter } from '@object-ui/fields';
import { I18nProvider, LocalizationProvider, createI18n } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { PermissionProvider, MePermissionsProvider, type MePermissionsResponse, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { AdapterCtx, MetadataCtx, SchemaRendererProvider, notifyDataChanged, subscribeDataChanges, useMutationInvalidationBridge } from '@object-ui/react';
import type { BatchTransactionOptions, DataSourceMutationEvent } from '@object-ui/types';
import { PageSchema as SpecPageSchema } from '@objectstack/spec/ui';
import { appSegmentOf } from '../console/home/appLastOpened';
import { recentItemObject } from '../console/home/recentItemTypeLabel';
import { NavigationProvider, useNavigationContext } from '../context/NavigationContext';
import { RecentItemsProvider, useRecentItems, type RecentItem } from '../context/RecentItemsProvider';
import { RecordDetailView } from './RecordDetailView';
import { useDrawnActions, useTopRecordScope } from '../chrome/recordScopes';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { sendRepeatableSave } from '../../../data-objectstack/src/repeatableSave';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  // The wire is the global `fetch` this file stubs; the authenticated fetch hands its requests to it.
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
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

vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
/** The param dialog's live state, for a block that answers it (`paramDialog.state.run`). */
const paramDialog = vi.hoisted(() => ({ state: null as any }));
vi.mock('./ActionParamDialog', () => ({
  ActionParamDialog: ({ state }: { state: unknown }) => { paramDialog.state = state; return null; },
}));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

/**
 * Puts back, after the calling block's last test, what the block's hooks and
 * tests left behind, so the next block starts from the state its former file
 * started from: registry entries, a swapped-in `localStorage`, both storages'
 * contents, `<html lang>` / `dir`, `window.innerWidth` / `innerHeight`, the
 * address bar, and the call history of the module mocks above. Several former
 * files pin `innerWidth` to a desktop width in a `beforeAll` and never take it
 * back, which a fresh window used to hide; one writes the record's address
 * into the real `history` and leaves it there.
 *
 * Declared first in the block, so its `beforeAll` runs before the block's own
 * and its `afterAll` after them (Vitest runs after-hooks in reverse order).
 */
function restoreAfterBlock() {
  let registered = new Map<string, ReturnType<typeof ComponentRegistry.getConfig>>();
  let storage: PropertyDescriptor | undefined;
  let viewport: Record<'innerWidth' | 'innerHeight', PropertyDescriptor | undefined> = {
    innerWidth: undefined,
    innerHeight: undefined,
  };
  let href = '';
  beforeAll(() => {
    href = window.location.href;
    registered = new Map(ComponentRegistry.getAllTypes().map((type) => [type, ComponentRegistry.getConfig(type)]));
    storage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    viewport = {
      innerWidth: Object.getOwnPropertyDescriptor(window, 'innerWidth'),
      innerHeight: Object.getOwnPropertyDescriptor(window, 'innerHeight'),
    };
  });
  afterAll(() => {
    for (const type of ComponentRegistry.getAllTypes()) {
      if (!registered.has(type)) ComponentRegistry.unregister(type);
    }
    // Re-register each changed entry's own config; a bare key that falls back to
    // a namespaced one comes back with it.
    const restored = new Set<unknown>();
    for (const [type, config] of registered) {
      if (!config || ComponentRegistry.getConfig(type) === config || restored.has(config)) continue;
      restored.add(config);
      const { type: fullType, component, ...meta } = config;
      ComponentRegistry.register(meta.namespace ? fullType.slice(meta.namespace.length + 1) : fullType, component, meta);
    }
    if (storage) Object.defineProperty(window, 'localStorage', storage);
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const key of ['innerWidth', 'innerHeight'] as const) {
      const before = viewport[key];
      if (before) Object.defineProperty(window, key, before);
      else delete (window as unknown as Record<string, unknown>)[key];
    }
    window.history.replaceState(null, '', href);
    document.documentElement.removeAttribute('lang');
    document.documentElement.removeAttribute('dir');
    vi.clearAllMocks();
  });
}

// ── RecordDetailView.recordsRecentVisit-12604 ───────────────────────────────

/**
 * objectui#12604 — opening a record page records the visit in the recent-items
 * store Home's "Recently accessed" and the sidebar read: the record, under the
 * title it was opened with, at the address it was opened at — which names the
 * app it was opened in and its object, the two the Home row's trail prints
 * ("Invoice · HotCRM · 10 minutes ago"; that rendering is pinned in
 * `HomePage.recentlyAccessed-12604.test.tsx`).
 *
 * Harness: `RecordDetailView.printAction-11958.test.tsx`'s, on a real
 * `RecentItemsProvider` and an `/apps/APP/OBJECT/record/ID` route.
 */

describe('RecordDetailView.recordsRecentVisit-12604', () => {
  restoreAfterBlock();

  const APP = 'com.acme.crm';
  const OBJECT = 'invoice_12604';
  const REC = 'INV-1';

  const objectDef = {
    name: OBJECT,
    label: 'Invoice',
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Number', type: 'text' } },
  };

  function makeDataSource() {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ id: REC, name: 'INV-0001' })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    };
  }

  const metadata = {
    objects: [], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null,
    getItemsByType: () => [],
  } as never;

  /** What the store holds, read from inside the provider after each commit. */
  const held: { items: RecentItem[] } = { items: [] };
  function StoreProbe() {
    const { recentItems } = useRecentItems();
    React.useEffect(() => {
      held.items = recentItems;
    }, [recentItems]);
    return null;
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    localStorage.clear();
    held.items = [];
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('RecordDetailView — opening a record page records the visit (objectui#12604)', () => {
    it('records the record with its title, its object and the app it was opened in', async () => {
      const ds = makeDataSource();
      render(
        <MemoryRouter initialEntries={[`/apps/${APP}/${OBJECT}/record/${REC}`]}>
          <MetadataCtx.Provider value={metadata}>
            <NavigationProvider>
              <RecentItemsProvider>
                <StoreProbe />
                <Routes>
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId"
                    element={<RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}} />}
                  />
                </Routes>
              </RecentItemsProvider>
            </NavigationProvider>
          </MetadataCtx.Provider>
        </MemoryRouter>,
      );

      await waitFor(() => expect(held.items).toHaveLength(1));
      const [entry] = held.items;
      expect(entry).toMatchObject({
        id: `record:${OBJECT}:${REC}`,
        type: 'record',
        label: 'INV-0001',
        href: `/apps/${APP}/${OBJECT}/record/${REC}`,
      });
      // The two the Home trail prints, read back off the entry as Home reads them.
      expect(recentItemObject(entry)).toBe(OBJECT);
      expect(appSegmentOf(entry.href)).toBe(APP);
    });
  });
});

// ── RecordDetailView.appScopedPage-29592 ────────────────────────────────────

/**
 * The record view opens the record page scoped to the app it is opened in
 * (`PageSchema.apps`, maintainer ruling A on objectstack#28979).
 *
 * The route's `:appName` segment is NOT the app's name: `/apps/SEGMENT` carries
 * `appRouteSegment(app)`, the app's package id when it has one. So the view
 * resolves the segment to its app (`matchAppBySegment`, package id first, then
 * name) and hands the app's NAME to the assignment. Pins:
 *
 *   - the ruling's own: inside the Duly app, a user record opens `duly_member`
 *     (`apps: ['duly']`), under its package-id segment and under its name
 *     segment; under Setup (`/apps/com.objectstack.setup/...`) the platform's
 *     `sys_user_detail` still opens;
 *   - two apps in one package share the package-id segment, which resolves to
 *     the first app, so the second app's scoped page opens under its name
 *     segment only;
 *   - the record drawer inside an app list reads the host route's app;
 *   - CONTROL: with no `apps` on any page, every app opens the default page.
 */

describe('RecordDetailView.appScopedPage-29592', () => {
  restoreAfterBlock();

  const OBJECT = 'sys_user';
  const REC = 'u1';

  const objectDef = {
    name: OBJECT,
    label: 'User',
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } },
  };

  function makeDataSource() {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ id: REC, name: 'Ada' })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    };
  }

  /**
   * A full record page of the user object. Its accessible name (`aria.ariaLabel`,
   * stamped on the page root) names the page, so the drawn page is readable. It
   * places a component: one that places none is explained instead of drawn
   * (objectstack#32478's block below).
   */
  function userPage(name: string, extra: Record<string, unknown> = {}) {
    return {
      name,
      label: name,
      type: 'record',
      object: OBJECT,
      aria: { ariaLabel: name },
      ...extra,
      regions: [{ name: 'main', components: [{ type: 'text', properties: { content: name } }] }],
    };
  }

  const SYS_USER_DETAIL = userPage('sys_user_detail', { isDefault: true });
  const DULY_MEMBER = userPage('duly_member', { apps: ['duly'] });

  const SETUP_APP = { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' };
  const DULY_APP = { name: 'duly', label: 'Duly', _packageId: 'com.duly' };
  // One package, two apps: the package id resolves to the first.
  const ACME_SALES = { name: 'acme_sales', label: 'Sales', _packageId: 'com.acme' };
  const ACME_SERVICE = { name: 'acme_service', label: 'Service', _packageId: 'com.acme' };
  const APPS = [SETUP_APP, DULY_APP, ACME_SALES, ACME_SERVICE];

  function makeMetadata(pages: unknown[]) {
    return {
      apps: APPS, objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as never;
  }

  /** Mount the record route `url` (or, with `drawer`, the list route with the record drawer) and read the page drawn. */
  async function drawnPage(url: string, pages: unknown[], drawer = false): Promise<string | undefined> {
    const ds = makeDataSource();
    const view = drawer ? (
      <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}}
        objectNameOverride={OBJECT} recordIdOverride={REC} embedded />
    ) : (
      <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}} />
    );
    const utils = render(
      <MemoryRouter initialEntries={[url]}>
        <MetadataCtx.Provider value={makeMetadata(pages)}>
          <NavigationProvider>
            <Routes>
              <Route path={drawer ? '/apps/:appName/:objectName' : '/apps/:appName/:objectName/record/:recordId'} element={view} />
            </Routes>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(utils.container.querySelector('[data-page-type="record"][aria-label]')).not.toBeNull());
    const drawn = utils.container.querySelector('[data-page-type="record"][aria-label]')?.getAttribute('aria-label') ?? undefined;
    cleanup();
    return drawn;
  }

  const recordUrl = (segment: string) => `/apps/${segment}/${OBJECT}/record/${REC}`;

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    // Unrelated chrome reaches for the platform API; serve it from a double so
    // happy-dom never opens a socket (objectui#6640).
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('RecordDetailView — the record page scoped to the route\'s app opens (ruling A on objectstack#28979)', () => {
    it('inside the Duly app, under its package-id segment, a user record opens duly_member', async () => {
      expect(await drawnPage(recordUrl('com.duly'), [SYS_USER_DETAIL, DULY_MEMBER])).toBe('duly_member');
    });

    it('inside the Duly app, under its name segment, a user record opens duly_member', async () => {
      expect(await drawnPage(recordUrl('duly'), [SYS_USER_DETAIL, DULY_MEMBER])).toBe('duly_member');
    });

    it('Setup → Users under /apps/com.objectstack.setup still opens sys_user_detail', async () => {
      expect(await drawnPage(recordUrl('com.objectstack.setup'), [DULY_MEMBER, SYS_USER_DETAIL])).toBe('sys_user_detail');
    });

    it('two apps in one package: the package-id segment opens the first app, so the second app\'s page opens under its name only', async () => {
      const servicePage = userPage('acme_service_user', { apps: ['acme_service'] });
      const pages = [SYS_USER_DETAIL, servicePage];
      expect(await drawnPage(recordUrl('com.acme'), pages)).toBe('sys_user_detail');
      expect(await drawnPage(recordUrl('acme_service'), pages)).toBe('acme_service_user');
      // The first app's own scoped page is the one its package-id segment opens.
      const salesPage = userPage('acme_sales_user', { apps: ['acme_sales'] });
      expect(await drawnPage(recordUrl('com.acme'), [SYS_USER_DETAIL, salesPage, servicePage])).toBe('acme_sales_user');
    });

    it('the record drawer inside the Duly app\'s list opens duly_member; inside Setup\'s, sys_user_detail', async () => {
      expect(await drawnPage(`/apps/com.duly/${OBJECT}`, [SYS_USER_DETAIL, DULY_MEMBER], true)).toBe('duly_member');
      expect(await drawnPage(`/apps/com.objectstack.setup/${OBJECT}`, [SYS_USER_DETAIL, DULY_MEMBER], true)).toBe('sys_user_detail');
    });

    it('CONTROL: with no `apps` on any page, every app opens the default record page', async () => {
      const pages = [userPage('first_authored'), SYS_USER_DETAIL];
      for (const segment of ['com.duly', 'duly', 'com.objectstack.setup', 'com.acme', 'acme_service']) {
        expect(await drawnPage(recordUrl(segment), pages)).toBe('sys_user_detail');
      }
    });
  });
});

// ── RecordDetailView.namedPageOfApp-43107 ───────────────────────────────────

/**
 * objectstack#43107 — the named record page route draws the page of the app in
 * the route when two installed apps ship a record page of one name.
 *
 * A page name is unique within its package only. The order is the one the
 * print door judges the same request in (`requestedPage` in
 * `@objectstack/service-print`): the app's page, the page of the package that
 * ships the object, the first page of that name; each of the first two only
 * when it is a record page of the object. Every case with two packages runs in
 * both install orders, which is the order the pages are served in.
 */

describe('RecordDetailView.namedPageOfApp-43107', () => {
  restoreAfterBlock();

  const OBJECT = 'base_invoice';
  const OTHER_OBJECT = 'store_order';
  const REC = 'INV-1';
  const BASE = 'com.acme.base';
  const SALES = 'com.acme.sales';
  const STORE = 'com.acme.store';

  const objectNamed = (name: string, packageId?: string) => ({
    name,
    label: name,
    ...(packageId ? { _packageId: packageId } : {}),
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } },
  });

  /** A served page `document` of `packageId`; its accessible name says which one drew. */
  const documentOf = (packageId: string, extra: Record<string, unknown> = {}) => ({
    name: 'document',
    label: 'Document',
    type: 'record',
    object: OBJECT,
    print: { paperSize: 'A4' },
    _packageId: packageId,
    aria: { ariaLabel: `document of ${packageId}` },
    regions: [{ name: 'main', components: [{ type: 'text', properties: { content: packageId } }] }],
    ...extra,
  });

  const APPS = [
    { name: 'sales', label: 'Sales', _packageId: SALES },
    { name: 'store', label: 'Store', _packageId: STORE },
  ];

  type Served = Record<string, unknown>;

  /** Opens `document` for a record of `object` in the app `segment`: the drawn page's accessible name, or the refusal. */
  async function opens(
    segment: string,
    pages: Served[],
    { object = objectNamed(OBJECT, BASE), apps = APPS, narrowed = false }: { object?: Served; apps?: Served[]; narrowed?: boolean } = {},
  ): Promise<string> {
    const listReads = { count: 0 };
    const metadata = {
      apps, objects: [], loading: false, error: null,
      get pages() {
        listReads.count += 1;
        return pages;
      },
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
      ...(narrowed
        ? { readRecordPages: (name: string) => ({ pages: pages.filter((p) => p.object === name), settled: true }) }
        : {}),
    } as never;
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ id: REC, name: 'INV-0001' })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => object,
    };
    const { container } = render(
      <MemoryRouter initialEntries={[`/apps/${segment}/${String(object.name)}/record/${REC}/page/document`]}>
        <MetadataCtx.Provider value={metadata}>
          <NavigationProvider>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId/page/:pageName"
                element={<RecordDetailView dataSource={ds as never} objects={[object] as never} onEdit={() => {}} />}
              />
            </Routes>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    const answer = () =>
      container.querySelector('[data-page-type="record"][aria-label]')?.getAttribute('aria-label')
      ?? (screen.queryByText('store slot') ? 'slots of store' : null)
      ?? (screen.queryByTestId('record-page-not-found') ? 'not found' : null);
    await waitFor(() => expect(answer()).not.toBeNull());
    const drawn = answer()!;
    // A page the object's own pages hold is drawn without reading the whole page list.
    if (narrowed && drawn !== 'not found') expect(listReads.count).toBe(0);
    cleanup();
    return drawn;
  }

  /** `check` with the pages served in the order given, and in the reverse one. */
  function inBothInstallOrders(title: string, pages: Served[], check: (served: Served[]) => Promise<void>) {
    for (const order of [pages, [...pages].reverse()]) {
      it(`${title} [installed: ${order.map((p) => p._packageId).join(', ')}]`, () => check(order));
    }
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  inBothInstallOrders(
    'both apps\' pages on one object: each app draws its own, by package id and by app name',
    [documentOf(SALES), documentOf(STORE)],
    async (pages) => {
      for (const narrowed of [false, true]) {
        expect(await opens(STORE, pages, { narrowed })).toBe(`document of ${STORE}`);
        expect(await opens(SALES, pages, { narrowed })).toBe(`document of ${SALES}`);
        expect(await opens('store', pages, { narrowed })).toBe(`document of ${STORE}`);
        expect(await opens('sales', pages, { narrowed })).toBe(`document of ${SALES}`);
      }
    },
  );

  inBothInstallOrders(
    'the pages on different objects: each app draws its own record on its own page',
    [documentOf(SALES), documentOf(STORE, { object: OTHER_OBJECT })],
    async (pages) => {
      for (const narrowed of [false, true]) {
        expect(await opens(STORE, pages, { object: objectNamed(OTHER_OBJECT, STORE), narrowed })).toBe(`document of ${STORE}`);
        expect(await opens(SALES, pages, { narrowed })).toBe(`document of ${SALES}`);
      }
    },
  );

  inBothInstallOrders(
    'an app with no page of its own draws the one of the package that ships the object',
    [documentOf(SALES), documentOf(BASE), documentOf(STORE, { object: OTHER_OBJECT })],
    async (pages) => {
      expect(await opens(STORE, pages)).toBe(`document of ${BASE}`);
    },
  );

  inBothInstallOrders(
    'the app\'s page that is no record page of the object does not stand in the way',
    [documentOf(BASE), documentOf(STORE, { type: 'app' })],
    async (pages) => {
      expect(await opens(STORE, pages)).toBe(`document of ${BASE}`);
    },
  );

  inBothInstallOrders(
    'the app\'s page is slotted: the record draws with that app\'s slots',
    [
      documentOf(SALES),
      documentOf(STORE, {
        kind: 'slotted',
        regions: undefined,
        slots: { details: [{ type: 'text', properties: { content: 'store slot' } }] },
      }),
    ],
    async (pages) => {
      expect(await opens(STORE, pages)).toBe('slots of store');
      expect(await opens(SALES, pages)).toBe(`document of ${SALES}`);
    },
  );

  inBothInstallOrders(
    'no app\'s page is a record page of the object: refused, no other page drawn',
    [documentOf(SALES, { object: 'crm_lead' }), documentOf(STORE, { object: OTHER_OBJECT })],
    async (pages) => {
      for (const narrowed of [false, true]) {
        expect(await opens(STORE, pages, { narrowed })).toBe('not found');
      }
    },
  );

  it('one app alone draws its page as before, in its route, another app\'s and one that names no app', async () => {
    for (const segment of [STORE, 'store', SALES, 'nowhere']) {
      expect(await opens(segment, [documentOf(STORE)])).toBe(`document of ${STORE}`);
    }
  });

  it('with no package on the app, the object or the pages, the first page of the name draws, as before', async () => {
    const bare = (label: string) => documentOf('', { _packageId: undefined, aria: { ariaLabel: label } });
    expect(await opens('store', [bare('first'), bare('second')], {
      object: objectNamed(OBJECT),
      apps: [{ name: 'store', label: 'Store' }],
    })).toBe('first');
  });
});

// ── RecordDetailView.titleFls-10434 ─────────────────────────────────────────

/**
 * The record page's title, which the breadcrumb, the favourite and the
 * "Recently Accessed" rail carry, is built from the record as the viewer may
 * read it (objectui#10434).
 *
 * `RecordDetailView` resolves that title with `getRecordDisplayName` over the
 * loaded page record. It passed the raw served row, so on a backend that does
 * not strip denied fields, a `titleFormat` token or declared `nameField` the
 * policy denies printed in the breadcrumb while the field's row was hidden on
 * the page. The title is now resolved from the row with the denied fields
 * removed (`id` kept), so the resolver falls through to its next rung, the
 * title ObjectStack's `FieldMasker` row already yields.
 *
 * What is pinned, against the real `PermissionProvider` and the real
 * `NavigationProvider` the breadcrumb reads:
 *
 *  - a denied `titleFormat` token or declared `nameField` never reaches the
 *    published title, which falls through to the derived `name` field;
 *  - CONTROLS: a loaded policy denying a field the title does not read, and
 *    no provider at all (`isLoaded` false), publish the served row's title.
 */

describe('RecordDetailView.titleFls-10434', () => {
  restoreAfterBlock();

  const OBJECT = 'contact_10434';
  const REC = 'K1';

  const FIELDS = {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    email: { label: 'Email', type: 'text' },
    phone: { label: 'Phone', type: 'text' },
  };

  const RECORD = { id: REC, name: 'Ada Lovelace', email: 'ada@example.com', phone: '555-0100' };

  type Wrap = (node: React.ReactElement) => React.ReactElement;
  const bare: Wrap = (node) => node;

  /** The real role-based provider, denying the named fields of the object to `viewer`. */
  function denying(...fields: string[]): Wrap {
    const permissions = [
      {
        object: OBJECT,
        roles: {
          viewer: { actions: ['read'], fieldPermissions: fields.map((field) => ({ field, read: false })) },
        },
      },
    ];
    const userRoles = ['viewer'];
    return (node) => (
      <PermissionProvider roles={[]} userRoles={userRoles} permissions={permissions as never}>
        {node}
      </PermissionProvider>
    );
  }

  function makeDataSource(objectDef: Record<string, unknown>) {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ ...RECORD })),
      create: vi.fn(async (_o: string, row: any) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    } as Record<string, any>;
  }

  function makeMetadata() {
    const pages: any[] = [];
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as any;
  }

  /** Every record title the page published to the breadcrumb, in order. */
  function TitleProbe({ seen }: { seen: Array<string | undefined> }) {
    const { recordTitle } = useNavigationContext();
    if (seen[seen.length - 1] !== recordTitle) seen.push(recordTitle);
    return <span data-testid="crumb-title">{recordTitle ?? ''}</span>;
  }

  /**
   * Mount the standalone record page (not embedded: an embedded page leaves the
   * breadcrumb to its host) and wait for the title it publishes to settle on
   * `expected`. Returns every title it published on the way.
   */
  async function publishedTitles(
    objectSchema: Record<string, unknown>,
    wrap: Wrap,
    expected: string,
  ): Promise<Array<string | undefined>> {
    const objectDef = { name: OBJECT, label: 'Contact', managedBy: 'platform', fields: FIELDS, ...objectSchema };
    const ds = makeDataSource(objectDef);
    const seen: Array<string | undefined> = [];
    render(
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT}/${REC}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            {wrap(
              <RecordDetailView
                dataSource={ds as never}
                objects={[objectDef] as never}
                onEdit={() => {}}
                objectNameOverride={OBJECT}
                recordIdOverride={REC}
              />,
            )}
            <TitleProbe seen={seen} />
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('[data-testid="crumb-title"]')?.textContent).toBe(expected));
    return seen;
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    // Unrelated chrome (approvals, row-level verdicts) reaches for the platform
    // API; happy-dom would resolve those relative URLs to a real socket, which
    // the repo's network-escape guard fails the file for (objectui#6640). Serve
    // them from a double: none of it is what this file observes.
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('RecordDetailView — the published record title reads only the fields the viewer may read (#10434)', () => {
    it('a denied `titleFormat` token never reaches the breadcrumb; the title falls through to `name`', async () => {
      const seen = await publishedTitles({ titleFormat: '{email}' }, denying('email'), 'Ada Lovelace');
      expect(seen).not.toContain('ada@example.com');
    });

    it('a denied declared `nameField` never reaches the breadcrumb; the title falls through to `name`', async () => {
      const seen = await publishedTitles({ nameField: 'email' }, denying('email'), 'Ada Lovelace');
      expect(seen).not.toContain('ada@example.com');
    });

    it('CONTROL — a loaded policy denying a field the title does not read publishes the served row’s title', async () => {
      await publishedTitles({ titleFormat: '{email}' }, denying('phone'), 'ada@example.com');
    });

    it('CONTROL — with no provider nothing is filtered, and the served row’s title is published', async () => {
      await publishedTitles({ titleFormat: '{email}' }, bare, 'ada@example.com');
    });
  });
});

// ── RecordDetailView.auditDisplayLocale-10442 ───────────────────────────────

/**
 * `RecordDetailView`'s audit history formats its date diffs in the DISPLAY
 * locale, never the UI language (objectui#10442).
 *
 * The History effect built `fmtCtx = { t, locale: language, lookupLabels }`,
 * and `formatAuditValue` spends `locale` on `toLocaleDateString` /
 * `toLocaleString`. So a regional display locale (`de-CH` under an English UI)
 * never reached a `date` or `datetime` diff. The view now reads
 * `useDisplayLocale()` into `fmtCtx.locale`.
 *
 * The real `I18nProvider` runs with an ENGLISH UI in every case, and the
 * display locale is declared through `LocalizationProvider`, so the display
 * locale is the only thing that differs between the `de-CH` pin and the
 * `en-US` control. The page is the synthesized one, opened on its 动态 tab
 * through the `related` URL param; the diff line is read off the rendered
 * stream, the way a user sees it.
 */

describe('RecordDetailView.auditDisplayLocale-10442', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'crm_deal';
  const RECORD_ID = 'rec-deal';

  /** Date-only values, read back in the viewer's zone (the suite pins `TZ=UTC`). */
  const FROM_DATE = '2020-03-03';
  const TO_DATE = '2020-03-04';

  const OBJECTS = [
    {
      name: OBJECT_NAME,
      label: 'Deal',
      managedBy: 'platform',
      // The History tab is opt-in per object; this and the registered audit
      // object below are what switch it on.
      enable: { trackHistory: true },
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        close_date: { type: 'date', label: 'Close date' },
        signed_at: { type: 'datetime', label: 'Signed at' },
      },
    },
    { name: 'sys_audit_log', label: 'Audit log', fields: { id: { type: 'text' } } },
  ];

  function makeDataSource() {
    const find = vi.fn((objectName: string) => {
      if (objectName === 'sys_audit_log') {
        return Promise.resolve({
          data: [
            {
              id: 'a-1',
              created_at: '2020-03-05T12:00:00.000Z',
              action: 'update',
              old_value: JSON.stringify({ close_date: FROM_DATE, signed_at: '2026-12-30T21:04:05.000Z' }),
              new_value: JSON.stringify({ close_date: TO_DATE, signed_at: '2026-12-31T21:04:05.000Z' }),
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
    return {
      find,
      findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Alpha', close_date: TO_DATE })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
  }

  function makeMetadata() {
    return {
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
  }

  // One of each, so drawing the page again changes the session and nothing else.
  const DATA_SOURCE = makeDataSource();
  const METADATA = makeMetadata();

  function historyPage(locale: string, timezone?: string) {
    return (
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocalizationProvider value={{ locale, timezone }}>
          <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
            <MetadataCtx.Provider value={METADATA}>
              <RecordDetailView
                dataSource={DATA_SOURCE}
                objects={OBJECTS}
                onEdit={() => {}}
                objectNameOverride={OBJECT_NAME}
                recordIdOverride={RECORD_ID}
                embedded
              />
            </MetadataCtx.Provider>
          </MemoryRouter>
        </LocalizationProvider>
      </I18nProvider>
    );
  }

  const renderHistory = (locale: string) => render(historyPage(locale));

  /**
   * The rendered diff line for `close_date`, under an ENGLISH UI with `locale` as
   * the display locale. Since objectstack#27055 the record page draws the audit
   * entries in the one 动态 stream; since objectstack#36290 each changed field
   * is its own line under the entry (`data-field-change`).
   */
  async function diffLine(locale: string): Promise<string> {
    renderHistory(locale);
    let text = '';
    await waitFor(() => {
      const line = Array.from(document.querySelectorAll('[data-field-change]')).find((el) =>
        (el.textContent ?? '').startsWith('Close date'),
      );
      expect(line).toBeTruthy();
      text = (line!.textContent ?? '').replace(/\s+/g, ' ').trim();
    });
    cleanup();
    return text;
  }

  const expected = (locale: string) =>
    `Close date: ${new Date(`${FROM_DATE}T00:00:00Z`).toLocaleDateString(locale)} → ${new Date(`${TO_DATE}T00:00:00Z`).toLocaleDateString(locale)}`;

  beforeEach(() => {
    // Unrelated chrome on this view reaches for the platform API; answering it
    // locally keeps the only asynchrony here the reads this file stubs.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('RecordDetailView — the audit history dates follow the display locale (objectui#10442)', () => {
    it('formats the date diff as de-CH under an English UI with a de-CH display locale', async () => {
      const text = await diffLine('de-CH');
      expect(text, `got: ${text}`).toBe('Close date: 3.3.2020 → 4.3.2020');
      expect(text).toBe(expected('de-CH'));
    });

    it('control: formats the date diff as en-US under an en-US display locale', async () => {
      const text = await diffLine('en-US');
      expect(text, `got: ${text}`).toBe('Close date: 3/3/2020 → 3/4/2020');
      expect(text).toBe(expected('en-US'));
    });

    /** ⭐ THE PIN: no runner locale can make both readings equal. */
    it('is a reading of the session, not of the machine', async () => {
      expect(await diffLine('de-CH')).not.toBe(await diffLine('en-US'));
    });

    // The browser is in UTC, the zone the suite runs in; the workspace is in Shanghai.
    it('asks for no download: a download changes nothing on the record (objectstack#46318)', async () => {
      await diffLine('en-US');
      const [, query] = DATA_SOURCE.find.mock.calls.find((call: unknown[]) => call[0] === 'sys_audit_log')!;
      expect(query.$filter).toMatchObject({ record_id: RECORD_ID, object_name: OBJECT_NAME, action: { $ne: 'download' } });
    });

    it('writes a time in the workspace zone, also when the zone arrives after the read (objectstack#43356)', async () => {
      const line = () =>
        Array.from(document.querySelectorAll('[data-field-change]'))
          .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
          .find((text) => text.startsWith('Signed at'));
      const view = renderHistory('en-US');
      await waitFor(() => expect(line()).toBe('Signed at: Dec 30, 2026, 9:04 PM → Dec 31, 2026, 9:04 PM'));
      view.rerender(historyPage('en-US', 'Asia/Shanghai'));
      await waitFor(() => expect(line()).toBe('Signed at: Dec 31, 2026, 5:04 AM → Jan 1, 2027, 5:04 AM'));
    });
  });
});

// ── RecordDetailView.auditTenantCurrency-27640 ──────────────────────────────

/**
 * `RecordDetailView`'s audit history formats a `dynamic`-mode currency diff in
 * the tenant's default currency (ADR-0053), the code the record page's cells
 * show for the same field (objectstack#27640).
 *
 * `formatAuditValue` resolves a currency code through `resolveFieldCurrency`,
 * whose last step is `AuditValueFormatContext.tenantCurrency`. The History
 * effect built `fmtCtx = { t, locale: displayLocale, lookupLabels }` with no
 * tenant currency, so a `dynamic` change read as a plain grouped number beside
 * the record's own currency face. The view now reads
 * `useLocalization().currency` into `fmtCtx.tenantCurrency`.
 *
 * The tenant currency is declared through `LocalizationProvider`, the channel
 * the record page's cells read. A `record`-mode field keeps its code in a
 * sibling field of the row, which the per-value call is not handed, so it
 * stays a plain number with the tenant currency set: the tenant default is
 * never its fallback. The page is the synthesized one, opened on its 动态 tab
 * through the `related` URL param; the diff line is read off the rendered
 * stream, the way a user sees it.
 */

describe('RecordDetailView.auditTenantCurrency-27640', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'crm_deal';
  const RECORD_ID = 'rec-deal';

  const OBJECTS = [
    {
      name: OBJECT_NAME,
      label: 'Deal',
      managedBy: 'platform',
      // The History tab is opt-in per object; this and the registered audit
      // object below are what switch it on.
      enable: { trackHistory: true },
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'dynamic' } },
        list_price: {
          type: 'currency',
          label: 'List price',
          currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' },
        },
        currency_code: { type: 'text', label: 'Currency code' },
      },
    },
    { name: 'sys_audit_log', label: 'Audit log', fields: { id: { type: 'text' } } },
  ];

  function makeDataSource() {
    const find = vi.fn((objectName: string) => {
      if (objectName === 'sys_audit_log') {
        return Promise.resolve({
          data: [
            {
              id: 'a-1',
              created_at: '2020-03-05T12:00:00.000Z',
              action: 'update',
              old_value: JSON.stringify({ amount: 1500, list_price: 1500 }),
              new_value: JSON.stringify({ amount: 2500, list_price: 2500 }),
            },
          ],
        });
      }
      return Promise.resolve({ data: [] });
    });
    return {
      find,
      findOne: vi.fn(async () => ({
        id: RECORD_ID,
        name: 'Alpha',
        amount: 2500,
        list_price: 2500,
        currency_code: 'JPY',
      })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
  }

  function makeMetadata() {
    return {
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
  }

  /**
   * The rendered diff parts, keyed by field label, with `currency` as the
   * tenant default (none when undefined) and `en-US` as the display locale.
   */
  async function diffLines(currency: string | undefined): Promise<Record<string, string>> {
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocalizationProvider value={{ locale: 'en-US', currency }}>
          <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
            <MetadataCtx.Provider value={makeMetadata()}>
              <RecordDetailView
                dataSource={makeDataSource()}
                objects={OBJECTS}
                onEdit={() => {}}
                objectNameOverride={OBJECT_NAME}
                recordIdOverride={RECORD_ID}
                embedded
              />
            </MetadataCtx.Provider>
          </MemoryRouter>
        </LocalizationProvider>
      </I18nProvider>,
    );
    // One audit entry draws each changed field as its own line under the entry
    // (`data-field-change`, objectstack#36290), keyed here by label.
    const lines: Record<string, string> = {};
    await waitFor(() => {
      const parts = Array.from(document.querySelectorAll('[data-field-change]')).map((el) =>
        (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
      );
      expect(parts.length, 'no History diff line').toBeGreaterThan(0);
      for (const label of ['Amount', 'List price']) {
        const part = parts.find((p) => p.startsWith(`${label}: `));
        expect(part, `no change for ${label} in: ${parts.join(' | ')}`).toBeTruthy();
        lines[label] = part!;
      }
    });
    cleanup();
    return lines;
  }

  beforeEach(() => {
    // Unrelated chrome on this view reaches for the platform API; answering it
    // locally keeps the only asynchrony here the reads this file stubs.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('RecordDetailView — a dynamic currency diff reads in the tenant currency (objectstack#27640)', () => {
    it('formats a dynamic-mode change from 1500 to 2500 with the EUR face under an EUR tenant', async () => {
      const lines = await diffLines('EUR');
      expect(lines['Amount'], `got: ${lines['Amount']}`).toBe('Amount: €1,500.00 → €2,500.00');
    });

    it('keeps a record-mode change a plain number: the tenant currency is not its fallback', async () => {
      const lines = await diffLines('EUR');
      expect(lines['List price'], `got: ${lines['List price']}`).toBe('List price: 1,500.00 → 2,500.00');
    });

    it('control: with no tenant currency, the dynamic change reads as a plain number', async () => {
      const lines = await diffLines(undefined);
      expect(lines['Amount'], `got: ${lines['Amount']}`).toBe('Amount: 1,500.00 → 2,500.00');
    });
  });
});

// ── RecordDetailView.setupManagedByChip-13385 ───────────────────────────────

/**
 * objectui#13385 — a Setup record page draws no floating `ManagedByBadge`;
 * the header's object-label chip carries the badge's note instead.
 *
 * The maintainer's ruling on objectui#13385 (option B) amends objectui#12194
 * option a for Setup record pages only: inside the Setup app the record page
 * leaves the badge out of its chrome and hands the badge's tooltip title
 * (`managedByBadge.<key>.title`, under the same `useCanAuthorMetadata` gate)
 * to the header chip as `RecordContext.objectLabelNote`. Setup is read off
 * the route's `:appName` (`isSetupAppSegment`: the package id or the name).
 * Every record page outside Setup — a `sys_*` object opened in another app
 * included — keeps the badge exactly as before.
 *
 * Measured through the real record page, the real `page:header` and the real
 * `MePermissionsProvider`. Each case waits for the record body and the H1 to
 * paint, so an absence cannot pass for a page that never rendered.
 *
 * Direction, written before the run: with the Setup condition removed from
 * `RecordDetailView` (badge always drawn, no note handed over), the two Setup
 * cases go RED and the controls stay GREEN.
 */

describe('RecordDetailView.setupManagedByChip-13385', () => {
  restoreAfterBlock();

  const OBJECT = 'sys_organization';
  const REC = 'O1';

  const FIELDS = {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    city: { label: 'City', type: 'text' },
  };

  const RECORD = { id: REC, name: 'Acme Workspace', city: 'London' };

  /** A `/me/permissions` answer; `systemPermissions` omitted when `held` is `undefined`. */
  function answer(held: string[] | undefined): MePermissionsAuthenticatedResponse {
    return {
      authenticated: true,
      userId: 'u1',
      tenantId: null,
      positions: [],
      hasAnyQueue: false,
      objectsUsingQueues: [],
      permissionSets: [],
      ...(held === undefined ? {} : { systemPermissions: held }),
      objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
      fields: {},
    };
  }

  /** An end user: the server reported the set, and it lacks `manage_metadata`. */
  const END_USER = answer(['setup.access']);
  /** An authoring caller. */
  const AUTHOR = answer(['manage_metadata']);

  function makeDataSource(objectDef: Record<string, unknown>) {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ ...RECORD })),
      create: vi.fn(async (_o: string, row: Record<string, unknown>) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    };
  }

  function makeMetadata() {
    const pages: unknown[] = [];
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as never;
  }

  const badges = () =>
    Array.from(document.querySelectorAll('[data-testid="managed-by-badge"]')).map((b) =>
      b.getAttribute('data-bucket'),
    );

  /** The header's object-label chip, when it carries a note: its text and its description. */
  function headerNote(): { label: string | null; note: string | null } | null {
    const trigger = document.querySelector('[data-object-label-note]');
    if (!trigger) return null;
    const id = trigger.getAttribute('aria-describedby');
    return { label: trigger.textContent, note: id ? document.getElementById(id)?.textContent ?? null : null };
  }

  /**
   * Mount the record page under `/apps/<app>/sys_organization/record/O1` — the
   * route the console mounts it on, so the page reads `:appName` the way it does
   * in the console — for an object declaring `managedBy`, under `perms`, and
   * wait for the record body and the header's object label to paint.
   */
  async function mountRecord(app: string, managedBy: string | undefined, perms: MePermissionsResponse) {
    const objectDef = {
      name: OBJECT,
      label: 'Organization',
      fields: FIELDS,
      ...(managedBy === undefined ? {} : { managedBy }),
    };
    const ds = makeDataSource(objectDef);
    render(
      <MemoryRouter initialEntries={[`/apps/${app}/${OBJECT}/record/${REC}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            <MePermissionsProvider initialPermissions={perms}>
              <Routes>
                <Route
                  path="/apps/:appName/:objectName/record/:recordId"
                  element={
                    <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}} />
                  }
                />
              </Routes>
            </MePermissionsProvider>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(document.body.textContent).toContain('London'));
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toContain('Acme Workspace'));
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    // Unrelated chrome (approvals, row-level verdicts) reaches for the platform
    // API; happy-dom would resolve those relative URLs to a real socket, which
    // the repo's network-escape guard fails the file for (objectui#6640).
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('RecordDetailView — Setup record pages carry the managed-by note on the header chip (objectui#13385)', () => {
    it('a Setup sys_organization record page draws no floating badge, and its header chip carries the note', async () => {
      await mountRecord('com.objectstack.setup', 'better-auth', AUTHOR);

      expect(badges()).toEqual([]);
      expect(headerNote()).toEqual({ label: 'Organization', note: 'Written through the built-in identity service' });
    });

    it('Setup addressed by its app name (`setup`) reads the same', async () => {
      await mountRecord('setup', 'better-auth', AUTHOR);

      expect(badges()).toEqual([]);
      expect(headerNote()).toEqual({ label: 'Organization', note: 'Written through the built-in identity service' });
    });

    it('CONTROL — a business-app record page still draws the floating badge for an author, and no chip note', async () => {
      await mountRecord('crm', 'better-auth', AUTHOR);

      expect(badges()).toEqual(['better-auth']);
      expect(headerNote()).toBeNull();
    });

    it('CONTROL — the gate is kept: an end user in Setup sees neither the badge nor the note', async () => {
      await mountRecord('com.objectstack.setup', 'better-auth', END_USER);

      expect(badges()).toEqual([]);
      expect(headerNote()).toBeNull();
    });

    it('CONTROL — a `platform` object in Setup draws no note, as the badge draws nothing for it', async () => {
      await mountRecord('com.objectstack.setup', 'platform', AUTHOR);

      expect(badges()).toEqual([]);
      expect(headerNote()).toBeNull();
    });
  });
});

// ── RecordDetailView.pageHeaderTitleFls-10499 ───────────────────────────────

/**
 * The record page's H1, drawn by `page:header`, reads the record as the viewer
 * may read it (objectui#10499).
 *
 * `PageHeaderRenderer` builds the H1 from `RecordContext.data`, and
 * `@object-ui/components` has no permission source. `RecordDetailView` handed
 * that context the raw served row, so on a backend that does not strip denied
 * fields a `titleFormat` token or declared `nameField` the policy denies
 * printed in the H1. The host now hands the page the row with the denied
 * fields removed (`id` kept), the row ObjectStack's `FieldMasker` already
 * serves, so every rung of the header's title ladder reads a denied field
 * exactly as an absent one. It is the same row the breadcrumb title reads
 * (objectui#10434).
 *
 * What is pinned, through the real record page (default composition:
 * `page:header` over `record:details`) and the real `PermissionProvider`:
 *
 *  - a denied `titleFormat` token, a denied declared `nameField` and a denied
 *    token inside a composite template never reach the H1, nor anywhere else
 *    on the page;
 *  - the interim cost objectui#10434 left open: under a denied single-field
 *    title, `record:details` hides the `name` row as the title's duplicate,
 *    and the readable name now IS the H1, so it is on screen;
 *  - CONTROLS: a loaded policy denying a field the title does not read, and no
 *    provider at all (`isLoaded` false, the objectui#10411 rule), render the
 *    served row's title.
 */

describe('RecordDetailView.pageHeaderTitleFls-10499', () => {
  restoreAfterBlock();

  const OBJECT = 'contact_10499';
  const REC = 'K1';
  const EMAIL = 'ada@example.com';

  const FIELDS = {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    email: { label: 'Email', type: 'text' },
    phone: { label: 'Phone', type: 'text' },
    city: { label: 'City', type: 'text' },
  };

  const RECORD = { id: REC, name: 'Ada Lovelace', email: EMAIL, phone: '555-0100', city: 'London' };

  type Wrap = (node: React.ReactElement) => React.ReactElement;
  const bare: Wrap = (node) => node;

  /** The real role-based provider, denying the named fields of the object to `viewer`. */
  function denying(...fields: string[]): Wrap {
    const permissions = [
      {
        object: OBJECT,
        roles: {
          viewer: { actions: ['read'], fieldPermissions: fields.map((field) => ({ field, read: false })) },
        },
      },
    ];
    return (node) => (
      <PermissionProvider roles={[]} userRoles={['viewer']} permissions={permissions as never}>
        {node}
      </PermissionProvider>
    );
  }

  function makeDataSource(objectDef: Record<string, unknown>) {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      // A backend that does NOT strip denied fields: the row arrives whole.
      findOne: vi.fn(async () => ({ ...RECORD })),
      create: vi.fn(async (_o: string, row: any) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    } as Record<string, any>;
  }

  function makeMetadata() {
    const pages: any[] = [];
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as any;
  }

  /** The text of every H1 on the page. */
  const h1Texts = () => Array.from(document.querySelectorAll('h1')).map((h) => h.textContent ?? '');

  /**
   * Mount the standalone record page and wait for its `page:header` H1 to read
   * `expected` and for `record:details` to have painted a body row (the `city`
   * value, which no case here denies or titles by).
   */
  async function renderRecordPage(objectSchema: Record<string, unknown>, wrap: Wrap, expected: string) {
    const objectDef = { name: OBJECT, label: 'Contact', managedBy: 'platform', fields: FIELDS, ...objectSchema };
    const ds = makeDataSource(objectDef);
    render(
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT}/${REC}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            {wrap(
              <RecordDetailView
                dataSource={ds as never}
                objects={[objectDef] as never}
                onEdit={() => {}}
                objectNameOverride={OBJECT}
                recordIdOverride={REC}
              />,
            )}
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(h1Texts()).toEqual([expected]));
    await waitFor(() => expect(document.body.textContent).toContain('London'));
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    // Unrelated chrome (approvals, row-level verdicts) reaches for the platform
    // API; happy-dom would resolve those relative URLs to a real socket, which
    // the repo's network-escape guard fails the file for (objectui#6640).
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('RecordDetailView — `page:header` builds the H1 from the fields the viewer may read (#10499)', () => {
    it('a denied `titleFormat` token never reaches the H1; the H1 falls through to `name`', async () => {
      await renderRecordPage({ titleFormat: '{email}' }, denying('email'), 'Ada Lovelace');
      expect(document.body.textContent).not.toContain(EMAIL);
    });

    it('a denied declared `nameField` never reaches the H1; the H1 falls through to `name`', async () => {
      // A withheld pointer reads as a blank one, so the resolver walks on to
      // its type-aware derivation, exactly as on a backend that strips `email`.
      await renderRecordPage({ nameField: 'email' }, denying('email'), 'Ada Lovelace');
      expect(document.body.textContent).not.toContain(EMAIL);
    });

    it('a denied token inside a composite `titleFormat` never reaches the H1', async () => {
      await renderRecordPage({ titleFormat: '{name} - {email}' }, denying('email'), 'Ada Lovelace');
      expect(document.body.textContent).not.toContain(EMAIL);
    });

    it('the interim cost of objectui#10434: the readable name is on screen under a denied single-field title', async () => {
      // `record:details` hides the row its dedupe reads as the H1's duplicate,
      // and that dedupe already read the gated row (objectui#10434). So under
      // `titleFormat: '{email}'` it hid `name` while the H1 printed the denied
      // email, and the readable name was on screen nowhere. The H1 now reads the
      // same row: it shows the name, and the hidden `name` row is its duplicate,
      // as on a backend that strips `email`. The name is in the record once, in
      // the H1; it does not come back as a body row. The H1 is the top bar's
      // record name (objectstack#35593: one header row, 「对象 / 记录名」), with
      // the same gated title, never the denied email.
      await renderRecordPage({ titleFormat: '{email}' }, denying('email'), 'Ada Lovelace');
      const bar = document.querySelector('[data-record-top-bar]');
      await waitFor(() => expect(bar?.querySelector('h1')?.textContent).toContain('Ada Lovelace'));
      expect(bar?.textContent).not.toContain(EMAIL);
      const text = document.body.textContent ?? '';
      expect(text.split('Ada Lovelace').length - 1).toBe(1);
      expect(text).toContain('555-0100');
    });

    it('BLAST RADIUS — every block reads the same row, so the default `record:highlights` strip stops printing a denied value too', async () => {
      // The host hands ONE row to the whole page. The default composition's
      // highlight strip gates by field only when a page opts into
      // `enforceFieldSecurity`, so on the served row it printed the denied
      // email even with no title reading it. It now reads the gated row, as it
      // reads a stripping backend's.
      await renderRecordPage({}, denying('email'), 'Ada Lovelace');
      expect(document.body.textContent).not.toContain(EMAIL);
    });

    it('CONTROL — a loaded policy denying a field the title does not read renders the served row’s title', async () => {
      await renderRecordPage({ titleFormat: '{email}' }, denying('phone'), EMAIL);
    });

    it('CONTROL — with no provider (policy not loaded) nothing is filtered, per the objectui#10411 rule', async () => {
      await renderRecordPage({ titleFormat: '{email}' }, bare, EMAIL);
    });
  });
});

// ── RecordDetailView.relatedListTitlePlural-11733 ───────────────────────────

/**
 * objectui#11733 — a related-list section on the record page is titled with
 * the child object's PLURAL label.
 *
 * The section lists the child's records — a project's tasks — but it was
 * titled with the singular: "Task". Two producers wrote that title, and both
 * are read here:
 *
 *  - the single-relationship title, which `RecordDetailView` resolves from the
 *    child object (`objectPluralLabel` now, `objectLabel` before);
 *  - the multi-relationship title `deriveRelatedLists` composes when a child
 *    points at the parent through more than one field ("Opportunities ·
 *    Primary Project"), whose list half now comes from the same resolver the
 *    page hands it, where it used to be the child's raw, untranslated label.
 *
 * Measured from a real `RecordDetailView` mount (the `relatedListFilter-4664`
 * harness, related tab open) inside a real i18next instance booted in the
 * language under test. The `zh-CN` plurals differ from the `zh-CN` labels on
 * purpose, so each assertion can tell which key was read; the no-plural child
 * is the control. The relationship field's own label is the disambiguating
 * half and is not under test here (it is drawn as authored).
 *
 * Direction, written before the run: with both producers put back to the
 * singular, every plural cell RED (`Task` / `任务`, `Opportunity · …`), the
 * control GREEN on both sides.
 */

describe('RecordDetailView.relatedListTitlePlural-11733', () => {
  restoreAfterBlock();

  type Lang = 'en' | 'zh-CN';

  const PARENT = 'showcase_project';
  const RECORD_ID = 'p-1';

  const BASE_FIELDS = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
  };

  const OBJECTS_EN = [
    { name: PARENT, label: 'Project', pluralLabel: 'Projects', managedBy: 'platform', fields: BASE_FIELDS },
    // One relationship to the parent: the page resolves the title.
    {
      name: 'showcase_task',
      label: 'Task',
      pluralLabel: 'Tasks',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'master_detail', reference: PARENT, label: 'Project' } },
    },
    // Two relationships to the parent: `deriveRelatedLists` composes the titles.
    {
      name: 'showcase_opportunity',
      label: 'Opportunity',
      pluralLabel: 'Opportunities',
      managedBy: 'platform',
      fields: {
        ...BASE_FIELDS,
        primary_project: { type: 'lookup', reference: PARENT, label: 'Primary Project' },
        partner_project: { type: 'lookup', reference: PARENT, label: 'Partner Project' },
      },
    },
    // The control: no plural declared.
    {
      name: 'showcase_note',
      label: 'Note',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'lookup', reference: PARENT, label: 'Project' } },
    },
  ];

  /** `zh-CN`'s served labels for `name`, as the server translates them (objectstack#30390). */
  const SERVED_ZH: Record<string, { label: string; pluralLabel: string }> = {
    showcase_task: { label: '任务', pluralLabel: '任务清单' },
    showcase_opportunity: { label: '商机', pluralLabel: '商机列表' },
  };

  /**
   * The object definitions as the server serves them in `lang`: a `zh-CN`
   * session holds the `zh-CN` answer, and `served` stands in for a rename.
   */
  function objectsFor(lang: Lang, served: Record<string, { label: string; pluralLabel: string }> = {}) {
    const labels = { ...(lang === 'zh-CN' ? SERVED_ZH : {}), ...served };
    return OBJECTS_EN.map((o) => ({ ...o, ...labels[o.name] }));
  }

  /** The catalog as the console loads it: `zh-CN` translates both scalars. */
  const BUNDLE: Record<Lang, Record<string, unknown>> = {
    en: {},
    'zh-CN': {
      showcase: {
        objects: {
          showcase_task: { label: '任务', pluralLabel: '任务清单' },
          showcase_opportunity: { label: '商机', pluralLabel: '商机列表' },
        },
      },
    },
  };

  function makeDataSource() {
    return {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, recordId: string) => ({ id: recordId, name: `Project ${recordId}` })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as never;
  }

  function renderPage(lang: Lang, objects: Array<Record<string, unknown>> = objectsFor(lang)) {
    const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
    // The instance really booted in the language under test.
    expect(i18n.language).toBe(lang);
    i18n.addResourceBundle(lang, 'translation', BUNDLE[lang], true, true);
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
    } as never;
    return render(
      <I18nProvider instance={i18n}>
        <MemoryRouter initialEntries={[`/app/demo/${PARENT}/${RECORD_ID}?tab=related`]}>
          <MetadataCtx.Provider value={metadata}>
            <RecordDetailView
              dataSource={makeDataSource()}
              objects={objects as never}
              onEdit={() => {}}
              objectNameOverride={PARENT}
              recordIdOverride={RECORD_ID}
              embedded
            />
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
  }

  /** Whether `text` is drawn as an element's whole text somewhere on the page. */
  async function drawn(text: string): Promise<boolean> {
    return (await screen.findAllByText(text, undefined, { timeout: 5000 })).length > 0;
  }
  const absent = (text: string) => screen.queryAllByText(text).length === 0;

  beforeEach(() => {
    cleanup();
    // The count store is module-scoped; a warm entry would badge this case.
    RelatedCountStore._reset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('RecordDetailView — related-list titles read the plural (objectui#11733)', () => {
    it('en: "Tasks", and "Opportunities · …" for a child with two relationships', async () => {
      renderPage('en');
      expect(await drawn('Tasks')).toBe(true);
      expect(await drawn('Opportunities · Primary Project')).toBe(true);
      expect(await drawn('Opportunities · Partner Project')).toBe(true);
      expect(absent('Task')).toBe(true);
      expect(absent('Opportunity · Primary Project')).toBe(true);
    });

    it('zh-CN: the translated plurals, in both producers', async () => {
      renderPage('zh-CN');
      expect(await drawn('任务清单')).toBe(true);
      expect(await drawn('商机列表 · Primary Project')).toBe(true);
      expect(await drawn('商机列表 · Partner Project')).toBe(true);
      expect(absent('任务')).toBe(true);
    });

    it('control: a child that declares no plural is titled with its label', async () => {
      renderPage('en');
      expect(await drawn('Note')).toBe(true);
    });
  });

  /**
   * objectstack#30390 — a renamed child object titles its related list with the
   * served plural, in both producers, never the packaged catalog string.
   * Directions, written before the run: RED before the change (`任务清单`,
   * `商机列表 · …`), GREEN after.
   */
  describe('RecordDetailView — a renamed child titles its related list as served (objectstack#30390)', () => {
    it('zh-CN: the served plurals win over the packaged translation', async () => {
      renderPage(
        'zh-CN',
        objectsFor('zh-CN', {
          showcase_task: { label: '工单', pluralLabel: '工单清单' },
          showcase_opportunity: { label: '线索', pluralLabel: '线索列表' },
        }),
      );
      expect(await drawn('工单清单')).toBe(true);
      expect(await drawn('线索列表 · Primary Project')).toBe(true);
      expect(absent('任务清单')).toBe(true);
      expect(absent('商机列表 · Primary Project')).toBe(true);
    });
  });
});

// ── RecordDetailView.feedRefusal-11195 ──────────────────────────────────────

/**
 * RecordDetailView: a REFUSED feed read is not an empty feed (objectui#11195).
 *
 * The record page owns the two reads behind its discussion panel,
 * `sys_activity` and `sys_comment`. Each used to end in `.catch(() => {})`, so
 * a 403 settled exactly like a 200 with zero rows: an invited member of a
 * hosted AI-built app opened a record, the server refused the activity read,
 * and the panel said "No comments yet" with nothing to tell a permission wall
 * from an empty record (objectstack-ai/cloud#2485).
 *
 * What is pinned, each on the rendered panel:
 *   1. a refused `sys_activity` read (403 envelope, and 401) shows the
 *      no-permission state, and the read is not retried;
 *   2. the control: a 200 with zero rows shows the empty state, unchanged;
 *   3. a 404 is not a refusal, so the empty state stays;
 *   4. a 500 is not a refusal either, so the panel never says "no permission"
 *      for it; since objectstack#29188 it shows the load-failure notice, not
 *      the empty state;
 *   5. a refused `sys_comment` read beside an answered `sys_activity` read
 *      keeps the activity rows and says the comments are withheld (since
 *      objectstack#36075 in the comment panel, which holds the comments).
 *
 * The harness is `RecordDetailView.feedLoading.test.tsx`'s: the synthesized
 * record page composes `record:discussion`, so the panel arrives through the
 * host's `DiscussionContextProvider` and the `record:chatter` renderer.
 */

describe('RecordDetailView.feedRefusal-11195', () => {
  restoreAfterBlock();

  // The record page's feed is the Timeline tab's one stream (objectstack#27055);
  // its empty copy is the stream's.
  const EMPTY_COMMENTS = 'No activity recorded';
  const ACTIVITY_DENIED = "You don't have permission to view activity on this record.";
  const COMMENTS_DENIED = "You don't have permission to view comments on this record.";
  const OBJECT_NAME = 'crm_account';
  const RECORD_ID = 'rec-alpha';

  const OBJECTS = [
    {
      name: OBJECT_NAME,
      label: 'Account',
      managedBy: 'platform',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
      },
    },
  ];

  /**
   * A rejected read in the shape the ObjectStack client throws it: the HTTP
   * status on `httpStatus` and the ADR-0112 code on `code`.
   */
  const rejection = (httpStatus: number, code: string) =>
    Object.assign(new Error(`${httpStatus} ${code}`), { httpStatus, code });

  interface FeedResponses {
    sys_comment: () => Promise<any>;
    sys_activity: () => Promise<any>;
  }

  function makeDataSource(feed: FeedResponses) {
    const find = vi.fn((objectName: string) => {
      if (objectName === 'sys_comment') return feed.sys_comment();
      if (objectName === 'sys_activity') return feed.sys_activity();
      return Promise.resolve({ data: [] });
    });
    return {
      find,
      findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Alpha' })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
  }

  function makeMetadata() {
    return {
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
  }

  function renderDetail(dataSource: any, { embedded = true }: { embedded?: boolean } = {}) {
    return render(
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <RecordDetailView
            dataSource={dataSource}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={OBJECT_NAME}
            recordIdOverride={RECORD_ID}
            embedded={embedded}
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
  }

  const readsOf = (dataSource: any, objectName: string) =>
    dataSource.find.mock.calls.filter((call: unknown[]) => call[0] === objectName).length;

  /** Let every settled read's follow-up render land before counting reads. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  beforeEach(() => {
    cleanup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('RecordDetailView: a refused sys_activity read shows the no-permission state (objectui#11195)', () => {
    it('a 403 PERMISSION_DENIED envelope shows the no-permission state, not the empty state', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.reject(rejection(403, 'PERMISSION_DENIED')),
      });

      renderDetail(dataSource);

      const notice = await screen.findByTestId('activity-access-denied');
      expect(notice.textContent).toContain(ACTIVITY_DENIED);
      expect(notice.querySelector('[data-denied-source="activity"]')).not.toBeNull();
      expect(notice.querySelector('[data-denied-source="comments"]')).toBeNull();
      // Visually distinct from the empty state, which is not rendered at all.
      expect(screen.queryByText(EMPTY_COMMENTS)).toBeNull();
      expect(screen.queryByTestId('activity-loading')).toBeNull();
      // The message never names the object's internal name, or the table.
      expect(notice.textContent).not.toContain(OBJECT_NAME);
      expect(notice.textContent).not.toContain('sys_activity');
    });

    it('does not retry a refused read', async () => {
      // The baseline is the SAME page answered with zero rows: the refusal may
      // issue the read no more often than an answered read is issued.
      const answered = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.resolve({ data: [] }),
      });
      renderDetail(answered);
      await screen.findByText(EMPTY_COMMENTS);
      await settle();
      const answeredReads = readsOf(answered, 'sys_activity');
      expect(answeredReads).toBeGreaterThan(0);
      cleanup();

      const refused = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.reject(rejection(403, 'PERMISSION_DENIED')),
      });
      renderDetail(refused);
      await screen.findByTestId('activity-access-denied');
      await settle();

      expect(readsOf(refused, 'sys_activity')).toBe(answeredReads);
    });

    it('a 401 is a refused read too', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.reject(rejection(401, 'UNAUTHORIZED')),
      });

      renderDetail(dataSource);

      const notice = await screen.findByTestId('activity-access-denied');
      expect(notice.textContent).toContain(ACTIVITY_DENIED);
      expect(screen.queryByText(EMPTY_COMMENTS)).toBeNull();
    });

    it('control: a 200 with zero rows shows the empty state, unchanged', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.resolve({ data: [] }),
      });

      renderDetail(dataSource);

      expect(await screen.findByText(EMPTY_COMMENTS)).toBeTruthy();
      expect(screen.queryByTestId('activity-access-denied')).toBeNull();
      expect(screen.queryByText(ACTIVITY_DENIED)).toBeNull();
    });

    it('a 404 is not a refusal: the empty state stays', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.reject(rejection(404, 'OBJECT_NOT_FOUND')),
      });

      renderDetail(dataSource);

      expect(await screen.findByText(EMPTY_COMMENTS)).toBeTruthy();
      expect(screen.queryByTestId('activity-access-denied')).toBeNull();
    });

    it('a 500 is not "no permission"', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.resolve({ data: [] }),
        sys_activity: () => Promise.reject(rejection(500, 'INTERNAL_ERROR')),
      });

      renderDetail(dataSource);

      // objectstack#29188: a failure that is not a refusal shows the panel's
      // load-failure notice, never the empty state and never "no permission".
      const notice = await screen.findByTestId('activity-load-failed');
      expect(notice.querySelector('[data-failed-source="activity"]')).not.toBeNull();
      expect(screen.queryByText(EMPTY_COMMENTS)).toBeNull();
      expect(screen.queryByTestId('activity-access-denied')).toBeNull();
      expect(screen.queryByText(ACTIVITY_DENIED)).toBeNull();
    });
  });

  describe('RecordDetailView: a refused sys_comment read beside an answered sys_activity read (objectui#11195)', () => {
    it('keeps the activity rows and says the comments are withheld', async () => {
      const dataSource = makeDataSource({
        sys_comment: () => Promise.reject(rejection(403, 'PERMISSION_DENIED')),
        sys_activity: () =>
          Promise.resolve({
            data: [
              {
                id: 'act-1',
                type: 'updated',
                summary: 'Stage moved to qualified',
                timestamp: '2026-01-02T00:00:00.000Z',
                actor_name: 'Grace',
              },
            ],
          }),
      });

      window.localStorage.clear();
      // objectstack#36225 — the comment panel is the full page's: a preview has none.
      renderDetail(dataSource, { embedded: false });

      expect(await screen.findByText('Stage moved to qualified')).toBeTruthy();
      // The 动态 stream holds no comments, so their refusal is not its to say.
      expect(screen.queryByTestId('activity-access-denied')).toBeNull();
      const button = await waitFor(() => {
        const el = document.querySelector('[data-comments-button]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      // The icon names no count for comments it may not read.
      expect(button.querySelector('[data-comments-count]')).toBeNull();
      fireEvent.click(button);
      const panel = document.querySelector('[data-comments-panel]') as HTMLElement;
      expect(panel.querySelector('[data-comments-note="denied"]')).not.toBeNull();
      expect(panel.textContent).toContain(COMMENTS_DENIED);
      expect(panel.textContent).not.toContain(ACTIVITY_DENIED);
      expect(panel.querySelector('[data-comments-composer]')).toBeNull();
    });
  });
});

// ── RecordDetailView.relatedListsOrder-27241 ────────────────────────────────

/**
 * objectstack#27069 / objectstack#27241 — the record page's default related
 * order reads the object's declared `relatedLists`: a reader who never
 * arranged the related panels sees the cards in that order, the rest after
 * them in the derived order (discovery order, objectstack#41409: the
 * children as the registry serves them, whatever the relationship's type).
 * Measured from a real `RecordDetailView` mount at 1440 px, details
 * beside the right column (the `recordPageTiers-26678` harness: the root's
 * measured width is the one input varied).
 */

describe('RecordDetailView.relatedListsOrder-27241', () => {
  restoreAfterBlock();

  const PARENT = 'showcase_project';
  const RECORD_ID = 'p-1';
  const BASE_FIELDS = { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } };

  const objectsWith = (relatedLists?: string[]) => [
    {
      name: PARENT,
      label: 'Project',
      pluralLabel: 'Projects',
      managedBy: 'platform',
      ...(relatedLists ? { relatedLists } : {}),
      fields: BASE_FIELDS,
    },
    // No group of the parent names the owned child, so it is a side card here
    // (objectstack#35889, objectstack#41413).
    {
      name: 'showcase_task',
      label: 'Task',
      pluralLabel: 'Tasks',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'master_detail', reference: PARENT, label: 'Project' } },
    },
    {
      name: 'showcase_note',
      label: 'Note',
      pluralLabel: 'Notes',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'lookup', reference: PARENT, label: 'Project' } },
    },
    {
      name: 'showcase_call',
      label: 'Call',
      pluralLabel: 'Calls',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'lookup', reference: PARENT, label: 'Project' } },
    },
  ];

  function renderPage(objects: ReturnType<typeof objectsWith>) {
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
    } as never;
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, recordId: string) => ({ id: recordId, name: `Project ${recordId}` })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    return render(
      <MemoryRouter initialEntries={[`/app/demo/${PARENT}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView
            dataSource={dataSource as never}
            objects={objects}
            onEdit={() => {}}
            objectNameOverride={PARENT}
            recordIdOverride={RECORD_ID}
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
  }

  // objectstack#35595 — every side list is a tab of its own, in this order.
  const cardOrder = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[role="tab"][data-record-tab]'))
      .map((el) => el.getAttribute('data-record-tab'))
      .filter((id): id is string => !!id && id.includes('.'));

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    RelatedCountStore._reset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 800, width: 1440, height: 800, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('RecordDetailView — the related lists\' tabs follow the object\'s relatedLists (objectstack#27069, objectstack#35595)', () => {
    it('without relatedLists: the derived order — the children in discovery order (objectstack#41409)', async () => {
      const { container } = renderPage(objectsWith());
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_task.project', 'showcase_note.project', 'showcase_call.project']);
    });

    it('with relatedLists: only the declared lists, in that order; an unlisted side list draws nothing (objectstack#35897)', async () => {
      const { container } = renderPage(objectsWith(['showcase_call', 'showcase_note.project']));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(2), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_call.project', 'showcase_note.project']);
    });

    it('with relatedLists listing every list: the declared order, nothing dropped (control)', async () => {
      const { container } = renderPage(objectsWith(['showcase_call', 'showcase_note.project', 'showcase_task']));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_call.project', 'showcase_note.project', 'showcase_task.project']);
    });
  });
});

// ── RecordDetailView.bodyTablePredicate-27478 ───────────────────────────────

/**
 * objectstack#27478 (ruling B on objectstack#27055) — which related lists the
 * record page draws as BODY TABLES is `@objectstack/spec`'s
 * `isBodyTableRelationship`, the predicate the spec's refusal of a field group
 * naming a hidden list reads too: a `lookup` or `master_detail` FK not
 * declaring `relatedList: false` that a field group of the parent names
 * (objectstack#35889, objectstack#41413: unnamed, it is a tab; `inlineEdit`
 * and the relation type play no part).
 *
 * objectstack#35889 item 4: a body table a group places keeps its tab, with
 * its count.
 *
 * Measured from a real `RecordDetailView` mount at 1440 px, details beside
 * the right column (the `relatedListsOrder-27241` harness).
 */

describe('RecordDetailView.bodyTablePredicate-27478', () => {
  restoreAfterBlock();

  const PARENT = 'showcase_quote';
  const RECORD_ID = 'q-1';
  const BASE_FIELDS = { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } };

  const objectsWith = (taskFk: Record<string, unknown>, { placeTask = false }: { placeTask?: boolean } = {}) => [
    {
      name: PARENT,
      label: 'Quote',
      pluralLabel: 'Quotes',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, name: { type: 'text', label: 'Name', group: 'basic' } },
      fieldGroups: [
        { key: 'basic', label: 'Basic' },
        { key: 'lines', label: 'Lines', relatedList: 'showcase_line' },
        ...(placeTask ? [{ key: 'tasks', label: 'Tasks', relatedList: 'showcase_task' }] : []),
      ],
    },
    {
      name: 'showcase_line',
      label: 'Line',
      pluralLabel: 'Lines',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, quote: { type: 'master_detail', reference: PARENT, label: 'Quote', inlineEdit: 'grid' } },
    },
    {
      name: 'showcase_task',
      label: 'Task',
      pluralLabel: 'Tasks',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, quote: { type: 'master_detail', reference: PARENT, label: 'Quote', inlineEdit: 'grid', ...taskFk } },
    },
    {
      name: 'showcase_note',
      label: 'Note',
      pluralLabel: 'Notes',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, quote: { type: 'lookup', reference: PARENT, label: 'Quote' } },
    },
  ];

  function renderPage(objects: ReturnType<typeof objectsWith>) {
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
    } as never;
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, recordId: string) => ({ id: recordId, name: `Quote ${recordId}` })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    return render(
      <MemoryRouter initialEntries={[`/app/demo/${PARENT}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView
            dataSource={dataSource as never}
            objects={objects}
            onEdit={() => {}}
            objectNameOverride={PARENT}
            recordIdOverride={RECORD_ID}
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
  }

  // objectstack#35595 — every side list is a tab of its own, in this order.
  const cardOrder = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[role="tab"][data-record-tab]'))
      .map((el) => el.getAttribute('data-record-tab'))
      .filter((id): id is string => !!id && id.includes('.'));

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    RelatedCountStore._reset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 800, width: 1440, height: 800, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const detailsText = (container: HTMLElement) =>
    container.querySelector('[data-record-column="details"]')?.textContent ?? '';

  describe('RecordDetailView — body tables are the spec predicate\'s verdict (objectstack#27478, objectstack#35889)', () => {
    it('a group-placed plain lookup is a body table that keeps its tab (objectstack#41413)', async () => {
      const { container } = renderPage(objectsWith({ type: 'lookup', inlineEdit: undefined }, { placeTask: true }));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_line.quote', 'showcase_task.quote', 'showcase_note.quote']);
      await waitFor(() => expect(detailsText(container)).toContain('Tasks'), { timeout: 5000 });
      expect(detailsText(container)).toContain('Lines');
    });

    it('control: the same FK with no relatedList, named by a group, is a body table and keeps its tab', async () => {
      const { container } = renderPage(objectsWith({}, { placeTask: true }));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_line.quote', 'showcase_task.quote', 'showcase_note.quote']);
      await waitFor(() => expect(detailsText(container)).toContain('Tasks'), { timeout: 5000 });
      expect(detailsText(container)).toContain('Lines');
    });
  });

  describe('RecordDetailView — the parent field group decides, not the relation type or inlineEdit (objectstack#35889)', () => {
    it('a master_detail no group names is a tab with its count, not a body table — inlineEdit or not', async () => {
      for (const taskFk of [{ inlineEdit: undefined }, {}]) {
        cleanup();
        RelatedCountStore._reset();
        const { container } = renderPage(objectsWith(taskFk));
        await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
        expect(cardOrder(container)).toEqual(['showcase_line.quote', 'showcase_task.quote', 'showcase_note.quote']);
        await waitFor(() => expect(detailsText(container)).toContain('Lines'), { timeout: 5000 });
        expect(detailsText(container)).not.toContain('Tasks');
      }
    });

    it('CONTROL — the same FK with NO inlineEdit, named by a group, is drawn in the details even with no rows', async () => {
      const { container } = renderPage(objectsWith({ inlineEdit: undefined }, { placeTask: true }));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      await waitFor(() => expect(detailsText(container)).toContain('Tasks'), { timeout: 5000 });
      expect(container.querySelectorAll('[data-record-column="details"] [data-body-table-empty]').length).toBe(2);
    });

    it('relatedList: false hides it: neither a body table nor a tab, even named by a group', async () => {
      const { container } = renderPage(objectsWith({ inlineEdit: undefined, relatedList: false }, { placeTask: true }));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(2), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_line.quote', 'showcase_note.quote']);
      await waitFor(() => expect(detailsText(container)).toContain('Lines'), { timeout: 5000 });
      expect(detailsText(container)).not.toContain('Tasks');
    });

    it('CONTROL — the same plain lookup no group names is a tab only (objectstack#41413)', async () => {
      const { container } = renderPage(objectsWith({ type: 'lookup', inlineEdit: undefined }));
      await waitFor(() => expect(cardOrder(container)).toHaveLength(3), { timeout: 5000 });
      expect(cardOrder(container)).toEqual(['showcase_line.quote', 'showcase_task.quote', 'showcase_note.quote']);
      expect(detailsText(container)).not.toContain('Tasks');
    });
  });
});

// ── RecordDetailView.relatedCountsFirst-27056 ───────────────────────────────

/**
 * objectstack#27056, as objectstack#35890 lays the page out — the related
 * lists load counts first and never block the details. Every list is a tab
 * (the right rail that previewed their first rows is retired). Measured:
 *
 *  - the details draw from the record read alone, while every related read is
 *    still out, with every list's tab drawn (no number yet) and no rail card;
 *  - the six counts go out as ONE request set, before any of them answers;
 *  - once they answer, no list's rows are read while its tab is closed.
 */

describe('RecordDetailView.relatedCountsFirst-27056', () => {
  restoreAfterBlock();

  const PARENT = 'os_27056_account';
  const RECORD_ID = 'acc-1';
  const CHILDREN = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((n) => `os_27056_${n}`);
  const [C1, C2, C3] = CHILDREN;
  /** What each child's count answers: the second is empty. */
  const TOTALS: Record<string, number> = Object.fromEntries(CHILDREN.map((c, i) => [c, [5, 0, 2, 4, 4, 4][i]]));
  /** The cards on screen at open: the first three; the rest are below the fold. */
  const IN_VIEW = new Set([C1, C2, C3].map((c) => `${c}.account`));

  const OBJECTS = [
    {
      name: PARENT,
      label: 'Account',
      pluralLabel: 'Accounts',
      managedBy: 'platform',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        industry: { type: 'text', label: 'Industry' },
      },
    },
    ...CHILDREN.map((name, i) => ({
      name,
      label: `Child ${i + 1}`,
      pluralLabel: `Children ${i + 1}`,
      managedBy: 'platform',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }] },
        account: { type: 'lookup', reference: PARENT, label: 'Account' },
      },
    })),
  ];

  interface HeldRead {
    object: string;
    query: Record<string, any>;
    answered: boolean;
    answer: () => void;
  }

  let reads: HeldRead[] = [];
  let dataSource: Record<string, any>;

  function makeDataSource() {
    return {
      find: vi.fn((object: string, query: Record<string, any> = {}) => {
        if (!CHILDREN.includes(object)) return Promise.resolve({ data: [], total: 0 });
        return new Promise((resolve) => {
          const read: HeldRead = {
            object,
            query,
            answered: false,
            answer: () => {
              read.answered = true;
              const total = TOTALS[object];
              const top = typeof query.$top === 'number' ? query.$top : total;
              const rows = Array.from({ length: Math.min(top, total) }, (_, i) => ({
                id: `${object}-${i}`,
                name: `${object} row ${i}`,
                status: 'open',
              }));
              resolve({ data: rows, total });
            },
          };
          reads.push(read);
        });
      }),
      findOne: vi.fn(async (_o: string, id: string) => ({ id, name: 'Acme', industry: 'Retail' })),
      getObjectSchema: vi.fn(async (name: string) => OBJECTS.find((o) => o.name === name) ?? null),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
  }

  /** The viewport: a card's root intersects when its relationship is on screen. */
  class ViewportObserver {
    constructor(private readonly cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe(el: Element) {
      const id = el.getAttribute('data-related-card-id');
      if (id && IN_VIEW.has(id)) queueMicrotask(() => this.cb([{ isIntersecting: true }]));
    }
    unobserve() {}
    disconnect() {}
  }

  function renderPage() {
    dataSource = makeDataSource();
    const metadata = {
      objects: OBJECTS,
      pages: [],
      loading: false,
      error: null,
      refresh: async () => {},
      invalidate: () => {},
      ensureType: async () => [],
      getItem: async () => null,
      getItemsByType: () => [],
    } as never;
    return render(
      <MemoryRouter initialEntries={[`/app/demo/${PARENT}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView
            dataSource={dataSource as never}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={PARENT}
            recordIdOverride={RECORD_ID}
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
  }

  async function idle() {
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
  }

  const isCount = (r: HeldRead) => r.query.$count === true && r.query.$skip === undefined;
  const column = (container: HTMLElement, name: string) =>
    container.querySelector(`[data-record-column="${name}"]`) as HTMLElement | null;

  beforeEach(() => {
    cleanup();
    reads = [];
    RelatedCountStore._reset();
    window.localStorage.clear();
    vi.stubGlobal('IntersectionObserver', ViewportObserver);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('RecordDetailView — the related lists load counts first (objectstack#27056, objectstack#35596)', () => {
    const tabIds = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('[role="tab"][data-record-tab]')).map((el) => el.getAttribute('data-record-tab'));
    const isRowRead = (r: HeldRead) => r.query.$count !== true;

    it('draws the details and every list\'s tab before any related read answers', async () => {
      const { container } = renderPage();
      await idle();
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.every((r) => !r.answered)).toBe(true);
      // The record's own values — its name, its highlight, its details — are on
      // screen from the record read alone.
      expect(container.textContent).toContain('Acme');
      expect(container.textContent).toContain('Retail');
      expect(column(container, 'details')?.textContent).toContain(RECORD_ID);
      // Every list has its tab already, with no number yet.
      expect(tabIds(container).filter((id) => id?.includes('.'))).toEqual(CHILDREN.map((c) => `${c}.account`));
      for (const c of CHILDREN) {
        expect(container.querySelector(`[data-record-tab="${c}.account"] [data-record-tab-count]`)).toBeNull();
      }
      // No rail card for a list before its count says it has records.
      expect(container.querySelector('[data-record-summary-other]')).toBeNull();
    });

    it('asks the six counts as one request set, and no list\'s rows while its tab is closed (objectstack#35890: no rail)', async () => {
      const { container } = renderPage();
      await idle();
      // One request set: every list's count, all out before any answered, and
      // nothing else of theirs.
      expect(reads.filter(isCount).map((r) => r.object).sort()).toEqual([...CHILDREN].sort());
      expect(reads.filter(isRowRead)).toEqual([]);
      expect(reads.filter(isCount).every((r) => r.query.$top === 1)).toBe(true);

      await act(async () => {
        for (const r of reads.filter((read) => !read.answered)) r.answer();
      });
      await idle();
      // objectstack#35890 — the rail that drew three rows of each list is
      // retired: on 「详情」 no list's rows are read, counted above 0 or not.
      expect(reads.filter(isRowRead)).toEqual([]);
      expect(column(container, 'right')).toBeNull();
      expect(container.querySelector('[data-record-summary-card]')).toBeNull();
      // CONTROL: the list counted at 0 keeps its tab, marked empty.
      expect(container.querySelector(`[data-record-tab="${C2}.account"]`)?.hasAttribute('data-record-tab-empty')).toBe(true);
      expect(container.querySelector(`[data-record-tab="${C1}.account"]`)?.hasAttribute('data-record-tab-empty')).toBe(false);
    });
  });
});

// ── RecordDetailView.recordTabRowUrl-27524 ──────────────────────────────────

/**
 * objectstack#27524, Targets 8 and 9 — the record's tab row drives the
 * address, through a real `RecordDetailView` mount and the browser's own
 * history:
 *
 *  - leaving 「概览」 for a tab PUSHES one entry, `?related=object.field`
 *    (`?related=timeline` for 动态);
 *  - moving from tab to tab REPLACES that entry, so the history grows by one
 *    however many tabs the reader visits;
 *  - 「概览」, Esc and the browser's Back each return to the page in one step,
 *    and the header with its tab row stays drawn on every face.
 */

describe('RecordDetailView.recordTabRowUrl-27524', () => {
  restoreAfterBlock();

  const PARENT = 'showcase_project';
  const RECORD_ID = 'p-1';

  const BASE_FIELDS = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
  };

  /**
   * The project's own text fields, each with a value: more than the header's
   * highlights take, so the details section holds enough of them (more than
   * five) for the wide tier's three-column grid.
   */
  const PROJECT_TEXT = ['code', 'region', 'sponsor', 'phase', 'cost_center', 'tier', 'site', 'channel', 'segment', 'program', 'quarter', 'team'];

  const OBJECTS = [
    {
      name: PARENT,
      label: 'Project',
      pluralLabel: 'Projects',
      managedBy: 'platform',
      // History is on for this object, so the synthesized page carries it.
      enable: { trackHistory: true },
      // A worked object — its status options declare lifecycle kinds. Since
      // objectstack#27524 that no longer changes the page: every object's page
      // has the same two columns.
      fields: {
        ...BASE_FIELDS,
        ...Object.fromEntries(PROJECT_TEXT.map((name) => [name, { type: 'text', label: name }])),
        status: {
          type: 'select',
          label: 'Status',
          options: [
            { value: 'active', label: 'Active', kind: 'open' },
            { value: 'done', label: 'Done', kind: 'won' },
          ],
        },
      },
    },
    {
      name: 'showcase_task',
      label: 'Task',
      pluralLabel: 'Tasks',
      managedBy: 'platform',
      // No group of the parent names it, so it is a side list with a tab
      // (objectstack#35889, objectstack#41413).
      fields: { ...BASE_FIELDS, project: { type: 'master_detail', reference: PARENT, label: 'Project' } },
    },
    {
      name: 'showcase_note',
      label: 'Note',
      pluralLabel: 'Notes',
      managedBy: 'platform',
      fields: { ...BASE_FIELDS, project: { type: 'lookup', reference: PARENT, label: 'Project' } },
    },
    { name: 'sys_audit_log', label: 'Audit log', managedBy: 'platform', fields: BASE_FIELDS },
  ];

  /** The width this view's root measures; every other element measures as the environment does. */
  let rootWidth = 0;
  let dataSource: { find: ReturnType<typeof vi.fn> } & Record<string, unknown>;

  /**
   * The related lists' totals: both have records, so their tabs sit on the tab
   * row, which keeps empty lists' tabs in its dropdown (objectstack#28469).
   */
  const RELATED_TOTALS: Record<string, number> = { showcase_task: 2, showcase_note: 1 };

  function makeDataSource() {
    return {
      find: vi.fn(async (objectName: string) => ({ data: [], total: RELATED_TOTALS[objectName] ?? 0 })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, recordId: string) => ({
        id: recordId,
        name: `Project ${recordId}`,
        ...Object.fromEntries(PROJECT_TEXT.map((name) => [name, `${name} value`])),
        status: 'active',
      })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
  }

  function renderPage({ width, embedded = false, search = '' }: { width: number; embedded?: boolean; search?: string }) {
    rootWidth = width;
    // The real browser history: the view reads the address bar it writes.
    window.history.replaceState(null, '', `/app/demo/${PARENT}/${RECORD_ID}${search}`);
    dataSource = makeDataSource();
    const metadata = {
      objects: OBJECTS,
      pages: [],
      loading: false,
      error: null,
      refresh: async () => {},
      invalidate: () => {},
      ensureType: async () => [],
      getItem: async () => null,
      getItemsByType: () => [],
    } as never;
    return render(
      <BrowserRouter>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView
            dataSource={dataSource as never}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={PARENT}
            recordIdOverride={RECORD_ID}
            embedded={embedded}
          />
        </MetadataCtx.Provider>
      </BrowserRouter>,
    );
  }

  const tierOf = (container: HTMLElement) =>
    container.querySelector('[data-record-page-tier]')?.getAttribute('data-record-page-tier') ?? null;
  const column = (container: HTMLElement, name: string) =>
    container.querySelector(`[data-record-column="${name}"]`) as HTMLElement | null;
  const auditReads = () => dataSource.find.mock.calls.filter((call) => call[0] === 'sys_audit_log').length;

  beforeEach(() => {
    cleanup();
    RelatedCountStore._reset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: rootWidth, bottom: 800, width: rootWidth, height: 800, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const search = () => new URLSearchParams(window.location.search).get('related');
  const tab = (id: string) => document.querySelector(`[role="tab"][data-record-tab="${id}"]`) as HTMLElement;
  /** A tab once it is on the row: the panels' tabs join it when their counts land (objectstack#28469). */
  const drawnTab = (id: string) =>
    waitFor(() => {
      const el = tab(id);
      expect(el).toBeTruthy();
      return el;
    });
  const activeTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-record-tab') ?? null;
  const face = () => document.querySelector('[data-related-enlarged]');

  describe('RecordDetailView — the tab row drives the address (objectstack#27524, Targets 8 and 9)', () => {
    it('a tab pushes one entry, the next tab replaces it, 「概览」 returns in one step', async () => {
      renderPage({ width: 1440 });
      await screen.findAllByText('Tasks', undefined, { timeout: 5000 });
      const start = window.history.length;
      expect(activeTab()).toBe('overview');

      fireEvent.click(await drawnTab('showcase_task.project'));
      await waitFor(() => expect(face()?.getAttribute('data-related-enlarged')).toBe('showcase_task.project'));
      expect(search()).toBe('showcase_task.project');
      expect(window.history.length).toBe(start + 1);
      expect(activeTab()).toBe('showcase_task.project');
      // The header is drawn once, above the row, on the enlarged face too.
      expect(document.querySelectorAll('h1')).toHaveLength(1);

      fireEvent.click(tab('timeline'));
      await waitFor(() => expect(face()?.getAttribute('data-related-enlarged')).toBe('timeline'));
      expect(search()).toBe('timeline');
      fireEvent.click(tab('showcase_note.project'));
      await waitFor(() => expect(face()?.getAttribute('data-related-enlarged')).toBe('showcase_note.project'));
      expect(search()).toBe('showcase_note.project');
      // Three tabs visited, one entry.
      expect(window.history.length).toBe(start + 1);

      fireEvent.click(tab('overview'));
      await waitFor(() => expect(face()).toBeNull());
      await waitFor(() => expect(search()).toBeNull());
      expect(activeTab()).toBe('overview');
      expect(document.querySelector('[data-record-columns]')).not.toBeNull();
    });

    it('Esc on a tab returns to 「概览」, and so does the browser\'s Back', async () => {
      renderPage({ width: 720 });
      await screen.findAllByText('Tasks', undefined, { timeout: 5000 });
      fireEvent.click(await drawnTab('showcase_task.project'));
      fireEvent.click(await waitFor(() => tab('showcase_note.project')));
      await waitFor(() => expect(search()).toBe('showcase_note.project'));
      fireEvent.keyDown(face()!, { key: 'Escape' });
      await waitFor(() => expect(search()).toBeNull());
      await waitFor(() => expect(face()).toBeNull());

      fireEvent.click(tab('timeline'));
      await waitFor(() => expect(search()).toBe('timeline'));
      act(() => window.history.back());
      await waitFor(() => expect(search()).toBeNull());
      await waitFor(() => expect(face()).toBeNull());
      expect(activeTab()).toBe('overview');
    });

    it('a link to a tab opens it as the active tab; 「概览」 then replaces the address, with nothing to pop', async () => {
      renderPage({ width: 1440, search: '?related=showcase_task.project' });
      await waitFor(() => expect(face()?.getAttribute('data-related-enlarged')).toBe('showcase_task.project'), { timeout: 5000 });
      expect(activeTab()).toBe('showcase_task.project');
      const start = window.history.length;
      fireEvent.click(tab('overview'));
      await waitFor(() => expect(search()).toBeNull());
      expect(window.history.length).toBe(start);
      expect(window.location.pathname).toBe(`/app/demo/${PARENT}/${RECORD_ID}`);
    });
  });
});

// ── RecordDetailView.recordPagePlacesNoComponent-32478 ──────────────────────

/**
 * A record page that places no component is explained where its body would
 * be: never drawn blank, and never swapped for the object's default record
 * page (objectstack#32478).
 *
 * The spec refuses a `full` record page whose regions place nothing at every
 * save door (`checkPageRecordPlacesComponent`, `@objectstack/spec/ui`), but a
 * row stored before that refusal, or a page a package registers flat, still
 * reaches the record view, which drew it as authored: the breadcrumb and an
 * empty panel, for every record of its object. Pins:
 *
 *   - the premise, re-read live: the spec refuses each such page at `regions`;
 *   - a `full` page whose region places nothing, and one with no `regions`,
 *     draw the explanation naming the page, and no page body at all;
 *   - the record drawer draws the standard page, with no explanation: an
 *     authored page applies on the desktop full page only (objectstack#36150);
 *   - CONTROLS: the same page placing a component draws that page; a `slotted`
 *     page with no slots, and no assigned page, draw the default record page.
 */

describe('RecordDetailView.recordPagePlacesNoComponent-32478', () => {
  restoreAfterBlock();

  const OBJECT = 'invoice_32478';
  const REC = 'inv1';
  const PAGE = 'invoice_blank_page';

  const objectDef = {
    name: OBJECT,
    label: 'Invoice',
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Number', type: 'text' } },
  };

  function makeDataSource() {
    return {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ id: REC, name: 'INV-0001' })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    };
  }

  function makeMetadata(pages: unknown[]) {
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as never;
  }

  /** The object's default record page, authored; its accessible name names it on the page root. */
  function invoicePage(extra: Record<string, unknown>) {
    return { name: PAGE, label: 'Invoice', type: 'record', object: OBJECT, isDefault: true, aria: { ariaLabel: PAGE }, ...extra };
  }
  const PLACES_NOTHING = invoicePage({ regions: [{ name: 'main', components: [] }] });
  const NO_REGIONS = invoicePage({});
  const PLACES_TEXT = invoicePage({ regions: [{ name: 'main', components: [{ type: 'text', properties: { content: 'INVOICE BODY' } }] }] });

  /** Mount the record route (or, with `drawer`, the list route with the record drawer) over `pages`. */
  async function mount(pages: unknown[], drawer = false) {
    const ds = makeDataSource();
    const view = drawer ? (
      <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}}
        objectNameOverride={OBJECT} recordIdOverride={REC} embedded />
    ) : (
      <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}} />
    );
    const utils = render(
      <MemoryRouter initialEntries={[drawer ? `/apps/crm/${OBJECT}` : `/apps/crm/${OBJECT}/record/${REC}`]}>
        <MetadataCtx.Provider value={makeMetadata(pages)}>
          <NavigationProvider>
            <Routes>
              <Route path={drawer ? '/apps/:appName/:objectName' : '/apps/:appName/:objectName/record/:recordId'} element={view} />
            </Routes>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    return utils;
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('the premise, re-read live: the spec refuses both pages at `regions`, and accepts the one placing a component', () => {
    for (const page of [PLACES_NOTHING, NO_REGIONS]) {
      const r = SpecPageSchema.safeParse(page);
      expect(r.success).toBe(false);
      expect(r.error!.issues.map((i) => ({ code: i.code, path: i.path.join('.') }))).toContainEqual({ code: 'custom', path: 'regions' });
    }
    const placed = SpecPageSchema.safeParse(PLACES_TEXT);
    expect(placed.success, JSON.stringify(placed.error?.issues)).toBe(true);
  });

  it.each([
    ['a `full` page whose region places nothing', PLACES_NOTHING],
    ['a `full` page with no `regions`', NO_REGIONS],
  ])('%s: the record view explains it, naming the page, and draws no page body', async (_label, page) => {
    const { container } = await mount([page]);
    const panel = await screen.findByTestId('record-page-places-no-component');
    expect(panel.textContent).toContain(PAGE);
    expect(container.querySelector('[data-page-type]')).toBeNull();
  });

  it('a `full` page that carries `children` and places no region component: the spec refuses it, and the record view explains it instead of drawing the children', async () => {
    // Off-spec: the spec's strict page declares no `children` (and without them
    // it is `NO_REGIONS`, refused at `regions` above). The page layout would draw
    // `children` when a page has no regions; the record view explains the page instead.
    const page = invoicePage({ children: [{ type: 'text', properties: { content: 'CHILD BODY' } }] });
    const spec = SpecPageSchema.safeParse(page);
    expect(spec.success).toBe(false);
    expect(spec.error!.issues.map((i) => ({ code: i.code, keys: (i as { keys?: string[] }).keys })))
      .toContainEqual({ code: 'unrecognized_keys', keys: ['children'] });

    const { container } = await mount([page]);
    expect((await screen.findByTestId('record-page-places-no-component')).textContent).toContain(PAGE);
    expect(screen.queryByText('CHILD BODY')).toBeNull();
    expect(container.querySelector('[data-page-type]')).toBeNull();
  });

  it('a page row with no `name`: the explanation does not quote an empty name', async () => {
    const { name: _name, ...nameless } = PLACES_NOTHING;
    await mount([nameless]);
    const panel = await screen.findByTestId('record-page-places-no-component');
    expect(panel.textContent).not.toContain('""');
    expect(panel.textContent).not.toContain('"{{name}}"');
  });

  it('the record drawer draws the standard page and no explanation: the authored page does not apply there (objectstack#36150)', async () => {
    const { container } = await mount([PLACES_NOTHING], true);
    await waitFor(() => expect(container.querySelector('[data-page-type="record"]')).not.toBeNull());
    expect(container.querySelector(`[aria-label="${PAGE}"]`)).toBeNull();
    expect(screen.queryByTestId('record-page-places-no-component')).toBeNull();
  });

  it('CONTROL: the same page placing a component draws that page, and no explanation', async () => {
    const { container } = await mount([PLACES_TEXT]);
    await waitFor(() => expect(container.querySelector(`[data-page-type="record"][aria-label="${PAGE}"]`)).not.toBeNull());
    expect(await screen.findByText('INVOICE BODY')).toBeTruthy();
    expect(screen.queryByTestId('record-page-places-no-component')).toBeNull();
  });

  it.each([
    ['a `slotted` page with no slots', [invoicePage({ kind: 'slotted', regions: [] })]],
    ['no assigned page', []],
  ])('CONTROL: %s draws the default record page, and no explanation', async (_label, pages) => {
    const { container } = await mount(pages);
    await waitFor(() => expect(container.querySelector('[data-page-type="record"]')).not.toBeNull());
    expect(container.querySelector(`[aria-label="${PAGE}"]`)).toBeNull();
    expect(screen.queryByTestId('record-page-places-no-component')).toBeNull();
  });
});

// ── RecordDetailView.objectRouteAbsence-34740 ───────────────────────────────

/**
 * objectstack-ai/objectstack#34740 — the record route answers an object the
 * reader cannot open with the same neutral sentence as the list, data and create
 * routes (`objectRouteAbsence-34740.test.tsx`): `console.objectView.objectNotFoundDescription`,
 * which neither asserts nor reveals whether the object exists. The server leaves
 * a withheld object out of the served list exactly as it leaves out a missing
 * name (ruling 6787890900), so both reach this view as absence.
 */
describe('RecordDetailView.objectRouteAbsence-34740', () => {
  restoreAfterBlock();

  const READABLE = { name: 'crm_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
  const WITHHELD = 'crm_lead';
  const MISSING = 'no_such_object';
  type Lang = 'en' | 'zh-CN';
  const PACK: Record<Lang, 'en' | 'zh-Hans'> = { en: 'en', 'zh-CN': 'zh-Hans' };

  function sentence(lang: Lang, objectName: string): string {
    const pack = builtInLocales[PACK[lang]] as { console: { objectView: { objectNotFoundDescription: string } } };
    return pack.console.objectView.objectNotFoundDescription.replace('{{objectName}}', objectName);
  }

  const metadata = {
    objects: [READABLE], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;

  async function faceText(lang: Lang, objectName: string): Promise<string> {
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => null,
    };
    const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
    expect(i18n.language).toBe(lang);
    render(
      <I18nProvider instance={i18n} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/crm/${objectName}/record/r1`]}>
          <MetadataCtx.Provider value={metadata}>
            <NavigationProvider>
              <Routes>
                <Route
                  path="/apps/:appName/:objectName/record/:recordId"
                  element={<RecordDetailView dataSource={ds as never} objects={[READABLE] as never} onEdit={() => {}} />}
                />
              </Routes>
            </NavigationProvider>
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    const text = (await screen.findByTestId('object-not-found')).textContent ?? '';
    cleanup();
    return text;
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ data: [] }), text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['en', 'zh-CN'] as const)('%s: a withheld object and a missing name read the same sentence', async (lang) => {
    const withheld = await faceText(lang, WITHHELD);
    const missing = await faceText(lang, MISSING);
    expect(withheld).toContain(sentence(lang, WITHHELD));
    expect(missing).toContain(sentence(lang, MISSING));
    expect(withheld.replaceAll(WITHHELD, 'NAME')).toBe(missing.replaceAll(MISSING, 'NAME'));
  });
});

// ── RecordDetailView.recordEditState-35599 ──────────────────────────────────

/**
 * objectstack#35599 — the record page's EDIT STATE, on a page that draws
 * master-detail body tables: Edit turns the fields into inputs and the body
 * tables into editable lines, the header shows Cancel / Save, and ONE Save
 * writes the record and every table in one `batchTransaction` (one
 * `POST /api/v1/batch`). A refused batch keeps every edit and places the
 * reason on the line it is about; Cancel puts everything back.
 *
 * Also pinned: ruling B (「全部保留」, recorded on the card) — inline edit stays
 * on a page with body tables and saves the record alone through the save bar;
 * the two modes run one at a time (the edit state offers no inline edit, and
 * Edit over unsaved inline changes asks to discard them first, CONTROL: no
 * changes, no question); ruling A's client half — a record an approval locks
 * draws no New on its master-detail body table (CONTROL: the same page
 * unlocked does); item 5 — a child without `bulk` keeps its table read-only
 * in the edit state (and, objectstack#48062, nothing is said about it).
 *
 * Fixtures: the `bodyTablePredicate-27478` harness at 1440 px.
 */
describe('RecordDetailView.recordEditState-35599', () => {
  restoreAfterBlock();

  const PARENT = 'showcase_quote';
  const RECORD_ID = 'q-1';
  const fk = { type: 'master_detail', reference: PARENT, label: 'Quote' };

  /**
   * `closedStates`: the quote declares a `status` select and closes on the values listed (ADR-0162 D1).
   * `files`: the quote and its line each carry a file field.
   * `submit`: the quote declares an action of the app in its header.
   * `amount`: the quote, and each of its lines, has an amount in dollars.
   * `sentSection`: a section only a quote with the status Sent shows, with a required field, beside a field with that rule of its own.
   */
  const objectsWith = ({ lineEnable, closedStates, files, submit, sentSection, amount }: { amount?: boolean; sentSection?: boolean; lineEnable?: Record<string, unknown>; closedStates?: Record<string, string[]>; files?: boolean; submit?: boolean } = {}) => [
    {
      name: PARENT,
      label: 'Quote',
      ...(submit ? { actions: [{ name: 'submit_quote', label: 'Submit', type: 'api', target: '/api/v1/quotes/submit', locations: ['record_page'] }] } : {}),
      pluralLabel: 'Quotes',
      fields: {
        id: { type: 'text', label: 'Id', group: 'basic' },
        name: { type: 'text', label: 'Name', group: 'basic' },
        summary: { type: 'text', label: 'Summary', group: 'basic' },
        ...(amount ? { amount: { type: 'currency', label: 'Amount', group: 'basic', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } } } : {}),
        ...(files ? { signed_copy: { type: 'file', label: 'Signed copy', group: 'basic' } } : {}),
        ...(sentSection
          ? {
              sent_note: { type: 'text', label: 'Sent note', group: 'basic', visibleWhen: "record.status == 'sent'" },
              carrier: { type: 'text', label: 'Carrier', group: 'sending', required: true },
            }
          : {}),
        ...(closedStates
          ? {
              status: {
                type: 'select',
                label: 'Status',
                group: 'basic',
                options: [
                  { value: 'draft', label: 'Draft' },
                  { value: 'sent', label: 'Sent' },
                  { value: 'accepted', label: 'Accepted' },
                ],
              },
            }
          : {}),
      },
      ...(closedStates ? { closedStates } : {}),
      // objectstack#35889: a master-detail child is a body table only where a
      // field group of the parent names it.
      fieldGroups: [
        { key: 'basic', label: 'Basic' },
        ...(sentSection ? [{ key: 'sending', label: 'Sending', visibleWhen: "record.status == 'sent'" }] : []),
        { key: 'lines', label: 'Lines', relatedList: 'showcase_line' },
        { key: 'tasks', label: 'Tasks', relatedList: 'showcase_task' },
      ],
    },
    {
      name: 'showcase_line',
      label: 'Line',
      pluralLabel: 'Lines',
      ...(lineEnable ? { enable: lineEnable } : {}),
      fields: { id: { type: 'text', label: 'Id' }, product: { type: 'text', label: 'Product' }, quantity: { type: 'number', label: 'Quantity' }, ...(amount ? { price: { type: 'currency', label: 'Price', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } } } : {}), ...(files ? { receipt: { type: 'file', label: 'Receipt' } } : {}), quote: fk },
    },
    {
      name: 'showcase_task',
      label: 'Task',
      pluralLabel: 'Tasks',
      fields: { id: { type: 'text', label: 'Id' }, subject: { type: 'text', label: 'Subject' }, quote: fk },
    },
    {
      name: 'showcase_note',
      label: 'Note',
      pluralLabel: 'Notes',
      fields: { id: { type: 'text', label: 'Id' }, body: { type: 'text', label: 'Body' }, quote: { type: 'lookup', reference: PARENT, label: 'Quote' } },
    },
  ];

  const ROWS: Record<string, Array<Record<string, unknown>>> = {
    showcase_line: [
      { id: 'l1', product: 'Anvil', quantity: 1, quote: RECORD_ID },
      { id: 'l2', product: 'Bolt', quantity: 2, quote: RECORD_ID },
    ],
    showcase_task: [{ id: 't1', subject: 'Call', quote: RECORD_ID }],
  };

  /**
   * `i18n`: under the real provider, so a notice reads as the pack of `language` (English) writes it.
   * `record`: more values on the record as it is read. `upload`: the adapter a picked file goes through.
   * `versions`: the record and every line are served with this `updated_at`, read at each answer.
   */
  function renderPage(objects: ReturnType<typeof objectsWith>, opts: { emptyTables?: boolean; i18n?: boolean; language?: string; versions?: { record: string; line: string }; upload?: UploadAdapter; record?: Record<string, unknown> } = {}) {
    const lineVersion = () => (opts.versions ? { updated_at: opts.versions.line } : {});
    const recordVersion = () => (opts.versions ? { updated_at: opts.versions.record } : {});
    const metadata = {
      objects, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
    } as never;
    const dataSource = {
      find: vi.fn(async (o: string) => {
        const data = opts.emptyTables ? [] : (ROWS[o] ?? []).map((r) => ({ ...r, ...lineVersion() }));
        return { data, total: data.length };
      }),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, recordId: string) => ({ id: recordId, name: `Quote ${recordId}`, summary: 'First', status: 'draft', ...opts.record, ...recordVersion() })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: vi.fn(async (o: string) => objects.find((d) => d.name === o) ?? null),
      batchTransaction: vi.fn(async (ops: unknown[]) => ({ results: ops.map(() => ({})) })),
    };
    const onEdit = vi.fn();
    const page = (
      <MemoryRouter initialEntries={[`/apps/demo/${PARENT}/record/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={metadata}>
          <NavigationProvider>
            <Routes>
              {/* The app route: the related-record bridge offers New only under an app. */}
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={dataSource as never} objects={objects} onEdit={onEdit} />}
              />
            </Routes>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>
    );
    const view = render(
      opts.i18n
        ? <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }} persistLanguage={false}>{page}</I18nProvider>
        : opts.upload
          ? <UploadProvider adapter={opts.upload}>{page}</UploadProvider>
          : page,
    );
    return { ...view, dataSource, onEdit };
  }

  const jsonResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  /** `locked`: the approvals read answers a pending `lock_record` request (the `approvalLock-25934` shape). */
  function stubApi({ locked = false }: { locked?: boolean } = {}) {
    const request = {
      id: 'req-1', process_name: 'flow:quote_review', object_name: PARENT, record_id: RECORD_ID,
      status: 'pending', submitter_id: 'u_submitter', current_step: 'manager_review',
      pending_approvers: ['u_manager'], lock_record: true,
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (locked && u.includes('/approvals/requests?object=')) return jsonResponse(200, { data: [request] });
      if (locked && u.endsWith('/approvals/requests/req-1')) return jsonResponse(200, request);
      return jsonResponse(200, { data: [] });
    }));
  }

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    RelatedCountStore._reset();
    stubApi();
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 800, width: 1440, height: 800, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const headerButton = (label: string) =>
    (Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined) ?? null;
  // The field list's pencil is named for a click (objectstack#36147), every other face's for a double-click.
  const pencils = (container: HTMLElement) =>
    container.querySelectorAll('button[aria-label="Double-click to edit"], button[aria-label="Click to edit"]').length;
  const editor = (container: HTMLElement, id: string) => container.querySelector(`[data-body-table-editor="${id}"]`) as HTMLElement | null;
  const cells = (scope: HTMLElement, label: string) => Array.from(scope.querySelectorAll(`input[aria-label="${label}"]`)) as HTMLInputElement[];
  const summaryInput = (container: HTMLElement) =>
    (Array.from(container.querySelectorAll('[data-record-column="details"] input')) as HTMLInputElement[]).find((i) => i.value === 'First') ?? null;

  async function enterEditState(view: ReturnType<typeof renderPage>, edit = 'Edit') {
    await waitFor(() => expect(headerButton(edit)).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    fireEvent.click(headerButton(edit)!);
    await waitFor(() => expect(editor(view.container, 'showcase_line.quote')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(cells(editor(view.container, 'showcase_line.quote')!, 'Product').length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    await waitFor(() => expect(cells(editor(view.container, 'showcase_task.quote')!, 'Subject').length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
  }

  /** Edit the record and both tables: one changed line, one new line, one removed line, one changed task. */
  function editEverything(container: HTMLElement) {
    fireEvent.change(summaryInput(container)!, { target: { value: 'Second' } });
    const lines = editor(container, 'showcase_line.quote')!;
    fireEvent.change(cells(lines, 'Quantity')[0], { target: { value: '5' } });
    fireEvent.click(lines.querySelectorAll('button[aria-label="Remove row"]')[1] as HTMLElement);
    // The new line comes from Add: the grid draws no blank entry line beside it (objectstack#35507).
    fireEvent.click(lines.querySelector('[data-testid="line-items-add"]') as HTMLElement);
    const products = cells(lines, 'Product');
    fireEvent.change(products[products.length - 1], { target: { value: 'Crate' } });
    const tasks = editor(container, 'showcase_task.quote')!;
    fireEvent.change(cells(tasks, 'Subject')[0], { target: { value: 'Visit' } });
  }

  /**
   * The pencil of the Summary field (the inline-edit entry), on the details
   * column: the keyboard's way in on the field list, named for a click
   * (objectstack#36147).
   */
  const summaryPencil = (container: HTMLElement) =>
    (Array.from(container.querySelectorAll('[data-record-column="details"] button[aria-label="Click to edit"]')) as HTMLElement[])
      .find((b) => (b.closest('.group')?.textContent ?? '').includes('Summary')) ?? null;
  const saveBar = () => document.querySelector('[role="region"][aria-label="Edit fields"]') as HTMLElement | null;

  /** The Summary field's in-place editor (objectstack#36475): a layer over the value, outside the column. */
  const summaryInPlace = () =>
    document.querySelector('[data-field-in-place-editor="summary"] input') as HTMLInputElement | null;
  /** Press a header button as a pointer does: the press lands outside an open in-place editor first. */
  const pressHeader = (label: string) => {
    const button = headerButton(label)!;
    fireEvent.pointerDown(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
  };

  it('ruling B (「全部保留」): a page drawing body tables keeps editing a field in place, which saves the record alone; the edit state offers none', async () => {
    const view = renderPage(objectsWith());
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    await waitFor(() => expect(summaryPencil(view.container)).not.toBeNull(), { timeout: 5000 });
    fireEvent.click(summaryPencil(view.container)!);
    await waitFor(() => expect(summaryInPlace()).not.toBeNull(), { timeout: 5000 });
    // The field alone (objectstack#36475): no save bar, the body tables stay tables.
    expect(saveBar()).toBeNull();
    expect(editor(view.container, 'showcase_line.quote')).toBeNull();
    fireEvent.change(summaryInPlace()!, { target: { value: 'Inline' } });
    await act(async () => { fireEvent.keyDown(summaryInPlace()!, { key: 'Enter' }); });
    await waitFor(() => expect(view.dataSource.update).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(view.dataSource.update.mock.calls[0].slice(0, 3)).toEqual([PARENT, RECORD_ID, { summary: 'Inline' }]);
    expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
    // The edit state: Edit opens it (not the record form), and there inline edit is not offered.
    await waitFor(() => expect(summaryInPlace()).toBeNull(), { timeout: 5000 });
    fireEvent.click(headerButton('Edit')!);
    await waitFor(() => expect(editor(view.container, 'showcase_line.quote')).not.toBeNull(), { timeout: 5000 });
    expect(view.onEdit).not.toHaveBeenCalled();
    expect(pencils(view.container)).toBe(0);
    expect(saveBar()).toBeNull();
    expect(headerButton('Save')).not.toBeNull();
    expect(headerButton('Cancel')).not.toBeNull();
    expect(headerButton('Edit')).toBeNull();
  });

  it('a field edited in place is saved when Edit is pressed, and the edit state opens without asking (objectstack#36475)', async () => {
    const view = renderPage(objectsWith());
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    await waitFor(() => expect(summaryPencil(view.container)).not.toBeNull(), { timeout: 5000 });
    fireEvent.click(summaryPencil(view.container)!);
    await waitFor(() => expect(summaryInPlace()).not.toBeNull(), { timeout: 5000 });
    fireEvent.change(summaryInPlace()!, { target: { value: 'Inline' } });
    const nativeConfirm = vi.fn(() => true);
    vi.stubGlobal('confirm', nativeConfirm);
    await act(async () => { pressHeader('Edit'); });
    // The press outside the editor saved the field alone, through the plain update.
    await waitFor(() => expect(view.dataSource.update).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(view.dataSource.update.mock.calls[0].slice(0, 3)).toEqual([PARENT, RECORD_ID, { summary: 'Inline' }]);
    await waitFor(() => expect(editor(view.container, 'showcase_line.quote')).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector('[data-record-edit-discard-inline]')).toBeNull();
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(summaryInPlace()).toBeNull();
    expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
  });

  it('CONTROL — a field opened in place with no change writes nothing: Edit enters the edit state without asking', async () => {
    const view = renderPage(objectsWith());
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    await waitFor(() => expect(summaryPencil(view.container)).not.toBeNull(), { timeout: 5000 });
    fireEvent.click(summaryPencil(view.container)!);
    await waitFor(() => expect(summaryInPlace()).not.toBeNull(), { timeout: 5000 });
    await act(async () => { pressHeader('Edit'); });
    await waitFor(() => expect(editor(view.container, 'showcase_line.quote')).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector('[data-record-edit-discard-inline]')).toBeNull();
    expect(view.dataSource.update).not.toHaveBeenCalled();
  });

  it('one Save sends ONE batch carrying the record and both body tables', async () => {
    const view = renderPage(objectsWith());
    await enterEditState(view);
    editEverything(view.container);
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(view.dataSource.update).not.toHaveBeenCalled();
    expect(view.dataSource.create).not.toHaveBeenCalled();
    expect(view.dataSource.delete).not.toHaveBeenCalled();
    const ops = view.dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops[0]).toEqual({ object: PARENT, action: 'update', id: RECORD_ID, data: { summary: 'Second' } });
    const rest = ops.slice(1).map((o) => [o.object, o.action, o.id ?? null]);
    expect(rest).toEqual(expect.arrayContaining([
      ['showcase_line', 'create', null],
      ['showcase_line', 'update', 'l1'],
      ['showcase_line', 'delete', 'l2'],
      ['showcase_task', 'update', 't1'],
    ]));
    expect(rest).toHaveLength(4);
    expect(ops.find((o) => o.action === 'create')?.data).toMatchObject({ product: 'Crate', quote: RECORD_ID });
    expect(ops.find((o) => o.id === 'l1')?.data).toEqual({ quantity: 5 });
    expect(ops.find((o) => o.id === 't1')?.data).toEqual({ subject: 'Visit' });
    // Saved: the page leaves its edit state.
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    expect(editor(view.container, 'showcase_line.quote')).toBeNull();
  });

  it('an amount typed with too many decimal places is refused, never rounded; a stored one is left alone (objectstack#47742)', async () => {
    const view = renderPage(objectsWith({ amount: true }), { i18n: true, record: { amount: 10.999 } });
    await enterEditState(view);
    const amount = () => view.container.querySelector('[data-record-column="details"] input[type="number"][step="0.01"]') as HTMLInputElement;
    const TOO_MANY = 'Decimal places allowed in Amount: 2';
    editEverything(view.container);
    fireEvent.change(amount(), { target: { value: '12.999' } });
    fireEvent.blur(amount());
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(document.querySelector('[data-record-edit-error]')?.textContent).toBe(TOO_MANY), { timeout: 5000 });
    // Once under the field, beside the page's own line.
    expect(view.container.querySelector('[data-record-column="details"]')!.textContent!.split(TOO_MANY)).toHaveLength(2);
    expect(amount().value).toBe('12.999');
    expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
    expect(view.dataSource.update).not.toHaveBeenCalled();

    // The stored amount typed back is the record's own.
    fireEvent.change(amount(), { target: { value: '10.999' } });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
  });

  it('an amount typed in a line with too many decimal places holds up the whole Save (objectstack#48064)', async () => {
    const view = renderPage(objectsWith({ amount: true }), { i18n: true });
    await enterEditState(view);
    const price = () => cells(editor(view.container, 'showcase_line.quote')!, 'Price')[1];
    const TOO_MANY = 'Decimal places allowed in Price: 2';
    editEverything(view.container);
    fireEvent.change(price(), { target: { value: '12.999' } });
    fireEvent.blur(price());
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(document.querySelector('[data-record-edit-error]')?.textContent).toBe(`Row 2: ${TOO_MANY}`), { timeout: 5000 });
    // Once under its line, beside the page's own.
    expect(editor(view.container, 'showcase_line.quote')!.textContent!.split(TOO_MANY)).toHaveLength(2);
    expect(price().value).toBe('12.999');
    expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
    expect(view.dataSource.update).not.toHaveBeenCalled();

    fireEvent.change(price(), { target: { value: '12.99' } });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
  });

  /** Pick `label` on the record's Status select, in the details column (not a body table's). */
  async function pickStatus(container: HTMLElement, label: string) {
    const details = container.querySelector('[data-record-column="details"]') as HTMLElement;
    let trigger: HTMLElement | undefined;
    await waitFor(() => {
      trigger = (Array.from(details.querySelectorAll('[role="combobox"]')) as HTMLElement[])
        .find((el) => !el.closest('[data-body-table-editor]'));
      expect(trigger).toBeDefined();
    }, { timeout: 5000 });
    fireEvent.keyDown(trigger!, { key: 'ArrowDown' });
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: label }));
  }

  it('ADR-0162 D4 (objectstack#38997): a Save that sets a closing state writes every line first and the record last', async () => {
    const view = renderPage(objectsWith({ closedStates: { status: ['accepted'] } }));
    await enterEditState(view);
    editEverything(view.container);
    await pickStatus(view.container, 'Accepted');
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const ops = view.dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops).toHaveLength(5);
    expect(ops[ops.length - 1]).toEqual({ object: PARENT, action: 'update', id: RECORD_ID, data: { summary: 'Second', status: 'accepted' } });
    expect(ops.slice(0, -1).map((o) => [o.object, o.action, o.id ?? null])).toEqual(expect.arrayContaining([
      ['showcase_line', 'create', null],
      ['showcase_line', 'update', 'l1'],
      ['showcase_line', 'delete', 'l2'],
      ['showcase_task', 'update', 't1'],
    ]));
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
  });

  it('CONTROL — on the same object, a Save that sets a state it does not close on keeps the record first', async () => {
    const view = renderPage(objectsWith({ closedStates: { status: ['accepted'] } }));
    await enterEditState(view);
    editEverything(view.container);
    await pickStatus(view.container, 'Sent');
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const ops = view.dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops).toHaveLength(5);
    expect(ops[0]).toEqual({ object: PARENT, action: 'update', id: RECORD_ID, data: { summary: 'Second', status: 'sent' } });
  });

  it('the edited status shows its section at once, filled in and saved with it; changed back, nothing hidden is saved (objectstack#45513)', async () => {
    const view = renderPage(objectsWith({ closedStates: { status: ['accepted'] }, sentSection: true }));
    await enterEditState(view);
    const details = () => view.container.querySelector('[data-record-column="details"]') as HTMLElement;
    const input = (label: string) => within(details()).queryByRole('textbox', { name: label }) as HTMLInputElement | null;
    expect(details().textContent).not.toContain('Sending');
    await pickStatus(view.container, 'Sent');
    await waitFor(() => expect(details().textContent).toContain('Sending'), { timeout: 5000 });
    fireEvent.change(input('Carrier')!, { target: { value: 'Post' } });
    fireEvent.change(input('Sent note')!, { target: { value: 'By hand' } });

    // Changed back: the section and the field are gone, and what was typed is not a change to save.
    fireEvent.change(input('Carrier')!, { target: { value: '' } });
    await pickStatus(view.container, 'Draft');
    await waitFor(() => expect(details().textContent).not.toContain('Sending'), { timeout: 5000 });
    expect(input('Sent note')).toBeNull();
    fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
    view.dataSource.batchTransaction.mockRejectedValueOnce(new Error('Not now'));
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const dataOf = (call: number) => (view.dataSource.batchTransaction.mock.calls[call][0] as Array<Record<string, any>>).find((o) => o.object === PARENT)?.data;
    expect(dataOf(0)).toEqual({ status: 'draft', summary: 'Second' });

    // Sent again, and filled in: one save carries all of it.
    await waitFor(() => expect(headerButton('Save')).not.toBeNull(), { timeout: 5000 });
    await pickStatus(view.container, 'Sent');
    await waitFor(() => expect(input('Carrier')).not.toBeNull(), { timeout: 5000 });
    fireEvent.change(input('Carrier')!, { target: { value: 'Courier' } });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(dataOf(1)).toEqual({ status: 'sent', summary: 'Second', carrier: 'Courier', sent_note: 'By hand' });
  });

  it('a save the starting environment did not execute keeps every edit and says it was not submitted (#43218)', async () => {
    const view = renderPage(objectsWith());
    await enterEditState(view);
    const starting = { httpStatus: 503, retryable: true, retryAfterSeconds: 15 };
    view.dataSource.batchTransaction
      .mockRejectedValueOnce(Object.assign(new Error('The environment is starting.'), starting))
      .mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { httpStatus: 503 }));
    editEverything(view.container);
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    const line = () => view.container.querySelector('[data-record-edit-error]');
    await waitFor(() => expect(line()).not.toBeNull(), { timeout: 5000 });
    expect(line()!.textContent).toContain('this save was not submitted');
    expect(line()!.className).toContain('bg-warning-subtle');
    expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    const lines = editor(view.container, 'showcase_line.quote')!;
    expect(cells(lines, 'Quantity')[0].value).toBe('5');
    expect(cells(lines, 'Product').map((i) => i.value)).toContain('Crate');

    // CONTROL: the same Save met by a bare 503 is a failure, in its own words.
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(line()?.textContent).toBe('Service Unavailable'), { timeout: 5000 });
    expect(line()!.className).toContain('text-destructive');
  });

  it('more changes than one save takes: the edit bar says so and keeps every edit (#45358)', async () => {
    const view = renderPage(objectsWith());
    await enterEditState(view);
    const body = { error: 'Batch too large: 202 records (max 200)', code: 'BATCH_TOO_LARGE', count: 202, max: 200 };
    view.dataSource.batchTransaction.mockRejectedValueOnce(
      Object.assign(new Error(body.error), { httpStatus: 400, code: body.code, details: body }),
    );
    editEverything(view.container);
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    const line = () => view.container.querySelector('[data-record-edit-error]');
    await waitFor(() => expect(line()).not.toBeNull(), { timeout: 5000 });
    expect(line()!.textContent).toContain('This save holds 202 changes, and one save takes at most 200.');
    expect(line()!.textContent).not.toContain('Batch too large');
    expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    expect(cells(editor(view.container, 'showcase_line.quote')!, 'Quantity')[0].value).toBe('5');
  });

  it('a refused batch keeps every edit and places the reason on its line; Cancel then restores', async () => {
    const view = renderPage(objectsWith());
    await enterEditState(view);
    view.dataSource.batchTransaction.mockRejectedValueOnce(
      Object.assign(new Error('Validation failed'), {
        details: { error: 'Validation failed', fields: [{ field: 'product', message: 'Unknown product' }] },
      }),
    );
    editEverything(view.container);
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.container.querySelector('[data-body-table-row-error]')).not.toBeNull(), { timeout: 5000 });
    expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    const lines = editor(view.container, 'showcase_line.quote')!;
    const rowError = lines.querySelector('[data-body-table-row-error]')!;
    // The new line is the second line drawn (the removed one is gone).
    expect(rowError.getAttribute('data-body-table-row-error')).toBe('1');
    expect(rowError.textContent).toContain('Unknown product');
    expect(view.container.querySelector('[data-record-edit-error]')?.textContent).toBe('Validation failed');
    // Every edit is still there, still in the edit state.
    expect(summaryInput(view.container)).toBeNull();
    expect((Array.from(view.container.querySelectorAll('[data-record-column="details"] input')) as HTMLInputElement[]).some((i) => i.value === 'Second')).toBe(true);
    expect(cells(lines, 'Quantity')[0].value).toBe('5');
    expect(cells(lines, 'Product').map((i) => i.value)).toContain('Crate');
    expect(headerButton('Save')).not.toBeNull();

    fireEvent.click(headerButton('Cancel')!);
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    expect(editor(view.container, 'showcase_line.quote')).toBeNull();
    expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    // Back in: the lines and the record read as stored, not as edited.
    fireEvent.click(headerButton('Edit')!);
    await waitFor(() => expect(cells(editor(view.container, 'showcase_line.quote') ?? document.body, 'Product').length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    const again = editor(view.container, 'showcase_line.quote')!;
    expect(cells(again, 'Quantity')[0].value).toBe('1');
    expect(cells(again, 'Product').map((i) => i.value)).toEqual(expect.arrayContaining(['Anvil', 'Bolt']));
    expect(cells(again, 'Product').map((i) => i.value)).not.toContain('Crate');
    expect(summaryInput(view.container)).not.toBeNull();
  });

  it.each([
    ['with body tables, the batch', undefined, 'batchTransaction' as const],
    ['with none to edit, the plain update', { apiMethods: ['get', 'list', 'create', 'update', 'delete'] }, 'update' as const],
  ])('a refused save reads the sentence the server marked for the person, %s (objectstack#45163)', async (_name, lineEnable, door) => {
    const view = renderPage(objectsWith({ lineEnable }));
    if (door === 'batchTransaction') {
      await enterEditState(view);
    } else {
      await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
      await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
      fireEvent.click(headerButton('Edit')!);
    }
    await waitFor(() => expect(summaryInput(view.container)).not.toBeNull(), { timeout: 5000 });
    const developer = 'Field write denied: not permitted to edit [summary] on showcase_quote';
    const marked = '您无权编辑“摘要”，请撤销这些修改后重试，或联系管理员。';
    const denied = (carried: object) =>
      Object.assign(new Error(developer), { httpStatus: 403, code: 'PERMISSION_DENIED', details: { error: developer } }, carried);
    view.dataSource[door].mockRejectedValueOnce(denied({ userMessage: marked })).mockRejectedValueOnce(denied({}));
    fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
    const line = () => view.container.querySelector('[data-record-edit-error]')?.textContent;
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(line()).toBe(marked), { timeout: 5000 });
    expect(view.dataSource[door]).toHaveBeenCalledTimes(1);

    // CONTROL: the same refusal without the marking reads as before.
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(line()).toBe(developer), { timeout: 5000 });
  });

  it('objectstack#35940 (ruling 7056413638): a line Add started and nobody edited is not written, and the save says so', async () => {
    const view = renderPage(objectsWith(), { i18n: true });
    await enterEditState(view);
    vi.mocked(toast.info).mockClear();
    fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
    const lines = editor(view.container, 'showcase_line.quote')!;
    const before = cells(lines, 'Product').length;
    fireEvent.click(lines.querySelector('[data-testid="line-items-add"]') as HTMLElement);
    await waitFor(() => expect(cells(lines, 'Product').length).toBe(before + 1), { timeout: 5000 });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    // The record's update alone: the untouched line is not created.
    const ops = view.dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    expect(ops.map((o) => [o.object, o.action])).toEqual([[PARENT, 'update']]);
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith('1 blank line was not saved');
  });

  it('CONTROL — a save that skips no untouched line says nothing more', async () => {
    const view = renderPage(objectsWith());
    await enterEditState(view);
    vi.mocked(toast.info).mockClear();
    editEverything(view.container);
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("a group's `visibleWhen` hides the child table it places, in view and in the edit state; the record still saves (objectstack#48062)", async () => {
    const ruled = objectsWith().map((o) =>
      o.name === PARENT
        ? { ...o, fieldGroups: (o as { fieldGroups: Array<{ key: string }> }).fieldGroups.map((g) => (g.key === 'lines' ? { ...g, visibleWhen: "record.status == 'sent'" } : g)) }
        : o,
    ) as unknown as ReturnType<typeof objectsWith>;
    const details = (c: HTMLElement) => c.querySelector('[data-record-column="details"]')?.textContent ?? '';

    const view = renderPage(ruled);
    await waitFor(() => expect(details(view.container)).toContain('Call'), { timeout: 5000 });
    expect(details(view.container)).not.toContain('Anvil');
    fireEvent.click(headerButton('Edit')!);
    await waitFor(() => expect(editor(view.container, 'showcase_task.quote')).not.toBeNull(), { timeout: 5000 });
    expect(editor(view.container, 'showcase_line.quote')).toBeNull();
    fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    cleanup();

    // CONTROL: the same page where the rule holds draws the table.
    const shown = renderPage(ruled, { record: { status: 'sent' } });
    await waitFor(() => expect(details(shown.container)).toContain('Anvil'), { timeout: 5000 });
  });

  it.each([
    ["a lookup served opened, the rule holds", "record.owner == 'u1'", true],
    ["a lookup served opened, the rule does not hold", "record.owner != 'u1'", false],
    ["a declared field the reader is not served", "record.note == null && record.note != 'x'", true],
  ])('one rule, one answer for a group of fields and a group that places a table: %s (objectstack#48062)', async (_what, visibleWhen, shown) => {
    const objects = objectsWith().map((o) =>
      o.name === PARENT
        ? {
            ...o,
            fields: {
              ...o.fields,
              owner: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
              note: { type: 'text', label: 'Note' },
              plain: { type: 'text', label: 'Plain field', group: 'plain' },
            },
            fieldGroups: [
              ...(o as { fieldGroups: Array<{ key: string }> }).fieldGroups.map((g) => (g.key === 'lines' ? { ...g, visibleWhen } : g)),
              { key: 'plain', label: 'Plain group', visibleWhen },
            ],
          }
        : o,
    ) as unknown as ReturnType<typeof objectsWith>;
    const view = renderPage(objects, { record: { owner: { id: 'u1', name: 'Ada' }, plain: 'Plain value' } });
    const details = () => view.container.querySelector('[data-record-column="details"]')?.textContent ?? '';
    await waitFor(() => expect(details()).toContain('Call'), { timeout: 5000 });
    if (shown) await waitFor(() => expect(details()).toContain('Anvil'), { timeout: 5000 });
    expect({ table: details().includes('Anvil'), fields: details().includes('Plain value') }).toEqual({ table: shown, fields: shown });
  });

  it('item 5: a child without bulk keeps its table read-only in the edit state, and no sentence about the setup is drawn (objectstack#48062)', async () => {
    const view = renderPage(objectsWith({ lineEnable: { apiMethods: ['get', 'list', 'create', 'update', 'delete'] } }));
    await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    fireEvent.click(headerButton('Edit')!);
    // The record's own fields still edit and save, through the plain update.
    await waitFor(() => expect(summaryInput(view.container)).not.toBeNull(), { timeout: 5000 });
    expect(view.container.querySelector('[data-body-table-editor]')).toBeNull();
    expect(view.container.querySelector('[data-record-edit-state]')).toBeNull();
    expect(view.container.textContent).not.toContain('bodyTablesReadOnlyBulk');
    fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
    await act(async () => { fireEvent.click(headerButton('Save')!); });
    await waitFor(() => expect(view.dataSource.update).toHaveBeenCalledTimes(1), { timeout: 5000 });
    // The record was served without a version, so the update carries none.
    expect(view.dataSource.update.mock.calls[0]).toEqual([PARENT, RECORD_ID, { summary: 'Second' }, undefined]);
    expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
  });

  /**
   * objectstack#44729 — a file still uploading is in neither the draft nor the
   * table, so a Save then wrote without it, or found nothing to write and
   * closed the edit state. Only the upload transport is faked.
   */
  describe('a Save while a file is uploading (objectstack#44729)', () => {
    function deferredUpload() {
      let settle!: () => void;
      const gate = new Promise<void>((r) => { settle = r; });
      const adapter: UploadAdapter = {
        name: 'deferred',
        upload: async (f) => {
          await gate;
          return { url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: 'file_123' } };
        },
      };
      return { adapter, settle: () => act(async () => settle()) };
    }
    const pickInto = (input: Element) => act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'signed.pdf', { type: 'application/pdf' })] } });
    });
    const recordFile = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('[data-detail-field="signed_copy"] input[type="file"]'))[0] ?? null;
    const lineFile = (container: HTMLElement) =>
      editor(container, 'showcase_line.quote')?.querySelector('input[type="file"]') ?? null;
    const headerSaves = () => Array.from(document.querySelectorAll('button'))
      .filter((b) => ['Save', 'Uploading…'].includes((b.textContent ?? '').trim()));

    const uploadNotices = () => screen.queryAllByTestId('upload-in-flight-notice');

    async function heldThenSaved(view: ReturnType<typeof renderPage>, settle: () => Promise<void>) {
      const { batchTransaction, update } = view.dataSource;
      const held = headerSaves();
      expect(held).toHaveLength(1);
      fireEvent.click(held[0]);
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was written
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect(batchTransaction).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      // Still in the edit state, its Save off, and the reason readable on the page.
      expect(editor(view.container, 'showcase_line.quote')).not.toBeNull();
      expect(held[0]).toBeDisabled();
      expect(held[0]).toHaveTextContent('Uploading…');
      expect(held[0].querySelector('.animate-spin')).not.toBeNull();
      const notices = uploadNotices();
      expect(notices).toHaveLength(1);
      expect(notices[0]).toHaveTextContent('Wait for the upload to finish before saving.');
      // It reads beside that Save, before the group's buttons, and no panel covers the page.
      const group = held[0].closest('[role="toolbar"]')!;
      expect(group.firstElementChild).toContainElement(notices[0]);
      expect(document.querySelector('[data-record-edit-state]')).toBeNull();
      await settle();
      await waitFor(() => expect(headerButton('Save')).toBeEnabled());
      expect(uploadNotices()).toHaveLength(0);
      await act(async () => { fireEvent.click(headerButton('Save')!); });
      await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
      return batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    }

    it('waits for the record\'s file, then writes its id', async () => {
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter });
      await enterEditState(view);
      await waitFor(() => expect(recordFile(view.container)).not.toBeNull(), { timeout: 5000 });
      await pickInto(recordFile(view.container)!);
      const ops = await heldThenSaved(view, settle);
      expect(ops).toEqual([{ object: PARENT, action: 'update', id: RECORD_ID, data: { signed_copy: 'file_123' } }]);
    });

    it('waits for the file of a line, then writes its id on that line', async () => {
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter });
      await enterEditState(view);
      await pickInto(lineFile(view.container)!);
      const ops = await heldThenSaved(view, settle);
      expect(ops).toEqual([{ object: 'showcase_line', action: 'update', id: 'l1', data: { receipt: 'file_123' } }]);
    });

    it('on a phone, the reason is a line of the bottom bar, above its two buttons', async () => {
      vi.stubGlobal('innerWidth', 390);
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter });
      const more = () => document.querySelector('[data-record-phone-more] button[aria-label="More actions"]');
      await waitFor(() => expect(more()).not.toBeNull(), { timeout: 5000 });
      fireEvent.keyDown(more()!, { key: 'Enter' });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
      await waitFor(() => expect(recordFile(view.container)).not.toBeNull(), { timeout: 5000 });
      await pickInto(recordFile(view.container)!);
      const bar = document.querySelector('[data-record-action-bar]')!;
      const notices = uploadNotices();
      expect(notices).toHaveLength(1);
      const line = Array.from(bar.children).find((el) => el.contains(notices[0]))!;
      expect(line).toHaveClass('order-first');
      expect(within(bar.querySelector('[role="toolbar"]') as HTMLElement).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Uploading…']);
      expect(document.querySelector('[data-record-edit-state]')).toBeNull();
      await settle();
      await waitFor(() => expect(headerButton('Save')).toBeEnabled());
      expect(uploadNotices()).toHaveLength(0);
    });

    it('Edit pressed over a field whose file is uploading in place keeps that editor and its file', async () => {
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter, record: { signed_copy: 'file_old' } });
      const pencil = () => view.container.querySelector('[data-detail-field="signed_copy"] button[aria-label="Click to edit"]') as HTMLElement | null;
      await waitFor(() => expect(pencil()).not.toBeNull(), { timeout: 5000 });
      fireEvent.click(pencil()!);
      const inPlace = () => document.querySelector('[data-field-in-place-editor="signed_copy"]') as HTMLElement | null;
      await waitFor(() => expect(inPlace()?.querySelector('input[type="file"]')).toBeTruthy(), { timeout: 5000 });
      await pickInto(inPlace()!.querySelector('input[type="file"]')!);
      await act(async () => { pressHeader('Edit'); });
      expect(inPlace()).toHaveTextContent('Wait for the upload to finish before saving.');
      // That editor's notice is the only one; Edit gives its own reason on itself.
      expect(uploadNotices()).toHaveLength(1);
      expect(headerButton('Edit')).toBeDisabled();
      expect(headerButton('Edit')).toHaveAccessibleDescription('A file is still uploading. You can edit when it finishes.');
      expect(editor(view.container, 'showcase_line.quote')).toBeNull();
      await settle();
      await act(async () => { pressHeader('Edit'); });
      await waitFor(() => expect(view.dataSource.update).toHaveBeenCalledTimes(1), { timeout: 5000 });
      expect(view.dataSource.update.mock.calls[0].slice(0, 3)).toEqual([PARENT, RECORD_ID, { signed_copy: 'file_123' }]);
    });

    const EDIT_WAITS = 'A file is still uploading. You can edit when it finishes.';

    it('after Cancel, Edit is off and the header says why until that upload ends', async () => {
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter });
      await enterEditState(view);
      fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
      await waitFor(() => expect(recordFile(view.container)).not.toBeNull(), { timeout: 5000 });
      await pickInto(recordFile(view.container)!);
      await act(async () => { fireEvent.click(headerButton('Cancel')!); });

      const edit = headerButton('Edit')!;
      expect(edit).toBeDisabled();
      expect(edit).toHaveAccessibleDescription(EDIT_WAITS);
      const notices = uploadNotices();
      expect(notices).toHaveLength(1);
      expect(notices[0]).toHaveTextContent(EDIT_WAITS);
      expect(edit.closest('[role="toolbar"]')!.firstElementChild).toContainElement(notices[0]);
      await act(async () => { pressHeader('Edit'); });
      expect(editor(view.container, 'showcase_line.quote')).toBeNull();

      await settle();
      await waitFor(() => expect(headerButton('Edit')).toBeEnabled());
      expect(uploadNotices()).toHaveLength(0);
      await enterEditState(view);
      // What was typed before Cancel is gone: the input reads the stored value.
      expect(summaryInput(view.container)).not.toBeNull();
      expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
      expect(view.dataSource.update).not.toHaveBeenCalled();
    });

    it('after Cancel on a phone, Edit in the menu is off and carries the reason', async () => {
      vi.stubGlobal('innerWidth', 390);
      const { adapter, settle } = deferredUpload();
      const view = renderPage(objectsWith({ files: true }), { upload: adapter });
      const more = () => document.querySelector('[data-record-phone-more] button[aria-label="More actions"]');
      const openMenu = async () => {
        await waitFor(() => expect(more()).not.toBeNull(), { timeout: 5000 });
        fireEvent.keyDown(more()!, { key: 'Enter' });
        return screen.findByRole('menuitem', { name: 'Edit' });
      };
      fireEvent.click(await openMenu());
      await waitFor(() => expect(recordFile(view.container)).not.toBeNull(), { timeout: 5000 });
      await pickInto(recordFile(view.container)!);
      await act(async () => { fireEvent.click(headerButton('Cancel')!); });

      const held = await openMenu();
      expect(held).toHaveAttribute('aria-disabled', 'true');
      expect(within(held).getByText(EDIT_WAITS)).toBeVisible();
      fireEvent.click(held);
      expect(editor(view.container, 'showcase_line.quote')).toBeNull();

      await settle();
      await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Edit' })).not.toHaveAttribute('aria-disabled'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
      await waitFor(() => expect(editor(view.container, 'showcase_line.quote')).not.toBeNull(), { timeout: 5000 });
    });

    // The app's own actions wait for unsaved changes and for a save (objectstack#44855),
    // Save and Edit for the upload: each held button gives its own reason, and the page
    // says one sentence beside the group.
    describe('beside an action of the app (objectstack#44855)', () => {
      const SAVE_WAITS = 'Wait for the upload to finish before saving.';
      const submitted = () =>
        vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(`/actions/${PARENT}/submit_quote`)).length;

      /** In the edit state with one field changed and the record's file uploading. */
      async function changedAndUploading(view: ReturnType<typeof renderPage>) {
        await waitFor(() => expect(recordFile(view.container)).not.toBeNull(), { timeout: 5000 });
        fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
        await pickInto(recordFile(view.container)!);
      }

      it('changes and an upload hold the action and Save, each for its own reason; the save then holds both as saving', async () => {
        const { adapter, settle } = deferredUpload();
        const view = renderPage(objectsWith({ files: true, submit: true }), { upload: adapter });
        await enterEditState(view);
        await changedAndUploading(view);

        expect(headerButton('Uploading…')).toBeDisabled();
        expect(headerButton('Submit')).toBeDisabled();
        expect(headerButton('Submit')).toHaveAccessibleDescription('Unsaved changes');
        expect(uploadNotices().map((n) => n.textContent)).toEqual([SAVE_WAITS]);

        await settle();
        await waitFor(() => expect(headerButton('Save')).toBeEnabled());
        expect(headerButton('Submit')).toHaveAccessibleDescription('Unsaved changes');

        let land = () => {};
        view.dataSource.batchTransaction.mockImplementationOnce((ops: unknown[]) => new Promise((resolve) => {
          land = () => resolve({ results: ops.map(() => ({})) });
        }) as never);
        await act(async () => { fireEvent.click(headerButton('Save')!); });
        await waitFor(() => expect(headerButton('Submit')).toHaveAccessibleDescription('Saving…'));
        expect(headerButton('Saving…')).toBeDisabled();
        expect(uploadNotices()).toHaveLength(0);
        await act(async () => { land(); });
        await waitFor(() => expect(headerButton('Submit')).toBeEnabled(), { timeout: 5000 });
        expect(headerButton('Edit')).toBeEnabled();
      });

      it('after Cancel the action runs again while the upload still holds Edit', async () => {
        const { adapter } = deferredUpload();
        const view = renderPage(objectsWith({ files: true, submit: true }), { upload: adapter });
        await enterEditState(view);
        await changedAndUploading(view);
        await act(async () => { fireEvent.click(headerButton('Cancel')!); });

        expect(headerButton('Edit')).toBeDisabled();
        expect(uploadNotices().map((n) => n.textContent)).toEqual([EDIT_WAITS]);
        expect(headerButton('Submit')).toBeEnabled();
        await act(async () => { fireEvent.click(headerButton('Submit')!); });
        await waitFor(() => expect(submitted()).toBe(1));
      });

      it('on a phone, the menu gives the action its reason and the bar gives Save its own', async () => {
        vi.stubGlobal('innerWidth', 390);
        const { adapter } = deferredUpload();
        const view = renderPage(objectsWith({ files: true, submit: true }), { upload: adapter });
        const more = () => document.querySelector('[data-record-phone-more] button[aria-label="More actions"]');
        const bar = () => document.querySelector('[data-record-action-bar]') as HTMLElement;
        const openMenu = async (name: string) => {
          await waitFor(() => expect(more()).not.toBeNull(), { timeout: 5000 });
          fireEvent.keyDown(more()!, { key: 'Enter' });
          return screen.findByRole('menuitem', { name });
        };
        fireEvent.click(await openMenu('Edit'));
        await changedAndUploading(view);

        expect(uploadNotices().map((n) => n.textContent)).toEqual([SAVE_WAITS]);
        expect(bar()).toContainElement(uploadNotices()[0]);
        const submit = await openMenu('Submit');
        expect(submit).toHaveAttribute('aria-disabled', 'true');
        expect(submit).toHaveAccessibleDescription('Unsaved changes');
        fireEvent.keyDown(submit, { key: 'Escape' });

        await waitFor(() => expect(headerButton('Cancel')).not.toBeNull());
        await act(async () => { fireEvent.click(headerButton('Cancel')!); });
        // Out of the edit state the bar is the action's again, and Edit's reason stays in the menu.
        expect(within(bar()).getByRole('button', { name: 'Submit', hidden: true })).toBeEnabled();
        expect(uploadNotices()).toHaveLength(0);
      });
    });
  });

  // objectstack#43692 — the edit state's save carries the versions it read, and
  // a stale one opens the record form's "Save conflict" dialog (`useOccSave`).
  describe('a save over a version that moved (objectstack#43692)', () => {
    const READ = '2026-12-23T08:00:00.000Z';
    const NEWER = '2026-12-23T08:05:00.000Z';
    type Op = { object: string; action: string; id?: string; data?: Record<string, unknown>; expectedVersion?: string };
    /** The client's error for a refused batch: the 409 body, in `details`. */
    const staleBatch = (index: number) =>
      Object.assign(new Error('Record was modified by another user'), {
        code: 'CONCURRENT_UPDATE',
        status: 409,
        details: { code: 'CONCURRENT_UPDATE', currentVersion: NEWER, failedOperation: { index } },
      });
    const opsOf = (view: ReturnType<typeof renderPage>, call: number) =>
      view.dataSource.batchTransaction.mock.calls[call][0] as Op[];
    const versionsOf = (ops: Op[]) => Object.fromEntries(ops.map((o) => [`${o.object}:${o.action}:${o.id ?? 'new'}`, o.expectedVersion]));
    const conflict = () => screen.findByRole('alertdialog', { name: /Save conflict/ }, { timeout: 5000 });
    const save = () => act(async () => { fireEvent.click(headerButton('Save')!); });
    const answer = (dialog: HTMLElement, name: string) =>
      act(async () => { fireEvent.click(within(dialog).getByRole('button', { name })); });

    it('an unchanged version saves as before: the record and each changed or removed line carry the version read, a new line none', async () => {
      const view = renderPage(objectsWith(), { versions: { record: READ, line: READ } });
      await enterEditState(view);
      editEverything(view.container);
      await save();
      await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
      expect(versionsOf(opsOf(view, 0))).toEqual({
        [`${PARENT}:update:${RECORD_ID}`]: READ,
        'showcase_line:create:new': undefined,
        'showcase_line:update:l1': READ,
        'showcase_line:delete:l2': READ,
        'showcase_task:update:t1': READ,
      });
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('a stale record: the dialog opens, Keep editing writes nothing and keeps every edit, and Cancel then reads the record again', async () => {
      const versions = { record: READ, line: READ };
      const view = renderPage(objectsWith(), { versions });
      await enterEditState(view);
      view.dataSource.batchTransaction.mockRejectedValueOnce(staleBatch(0));
      editEverything(view.container);
      await save();
      await answer(await conflict(), 'Keep editing');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull(), { timeout: 5000 });
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
      expect(view.dataSource.update).not.toHaveBeenCalled();
      // Still in the edit state, with the edits and no refusal text.
      expect(headerButton('Save')).not.toBeNull();
      expect(headerButton('Save')!.disabled).toBe(false);
      expect(view.container.querySelector('[data-record-edit-error]')).toBeNull();
      const typed = (scope: string) => (Array.from(view.container.querySelectorAll(`${scope} input`)) as HTMLInputElement[]).map((i) => i.value);
      expect(typed('[data-record-column="details"]')).toContain('Second');
      expect(typed('[data-body-table-editor="showcase_line.quote"]')).toEqual(expect.arrayContaining(['5', 'Crate']));
      expect(typed('[data-body-table-editor="showcase_task.quote"]')).toContain('Visit');

      versions.record = NEWER;
      const reads = view.dataSource.findOne.mock.calls.length;
      await act(async () => { fireEvent.click(headerButton('Cancel')!); });
      await waitFor(() => expect(view.dataSource.findOne.mock.calls.length).toBeGreaterThan(reads), { timeout: 5000 });
      // The next edit starts from what is stored now, so it meets no conflict.
      await enterEditState(view);
      fireEvent.change(summaryInput(view.container)!, { target: { value: 'Third' } });
      await save();
      await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(2), { timeout: 5000 });
      expect(versionsOf(opsOf(view, 1))).toEqual({ [`${PARENT}:update:${RECORD_ID}`]: NEWER });
    });

    it('a stale line: Overwrite sends the batch again with that line on the version the refusal named', async () => {
      const view = renderPage(objectsWith(), { versions: { record: READ, line: READ } });
      await enterEditState(view);
      editEverything(view.container);
      view.dataSource.batchTransaction.mockImplementationOnce(async (ops: unknown[]) => {
        throw staleBatch((ops as Op[]).findIndex((o) => o.id === 'l1'));
      });
      await save();
      const dialog = await conflict();
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
      await answer(dialog, 'Overwrite');
      await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(2);
      expect(versionsOf(opsOf(view, 1))).toEqual({ ...versionsOf(opsOf(view, 0)), 'showcase_line:update:l1': NEWER });
    });

    it('two stale rows: Overwrite asks about the second in turn, and nothing is stored until a batch is accepted whole', async () => {
      const view = renderPage(objectsWith(), { versions: { record: READ, line: READ } });
      await enterEditState(view);
      editEverything(view.container);
      // A store that answers as `/api/v1/batch` does: every version is judged
      // before the first write, so a refused batch stores nothing.
      const stored: Record<string, string> = { [RECORD_ID]: READ, l1: NEWER, l2: READ, t1: NEWER };
      const written: Op[] = [];
      view.dataSource.batchTransaction.mockImplementation(async (sent: unknown[]) => {
        const ops = sent as Op[];
        const stale = ops.findIndex((o) => o.expectedVersion !== undefined && stored[o.id!] !== o.expectedVersion);
        if (stale >= 0) throw staleBatch(stale);
        written.push(...ops);
        return { results: ops.map(() => ({})) };
      });
      await save();
      await answer(await conflict(), 'Overwrite');
      await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(2), { timeout: 5000 });
      const second = await conflict();
      expect(written).toEqual([]);
      await answer(second, 'Overwrite');
      await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(3);
      // Every edit is written once, by the one accepted batch.
      expect(written).toHaveLength(5);
      expect(versionsOf(written)).toMatchObject({
        [`${PARENT}:update:${RECORD_ID}`]: READ,
        'showcase_line:update:l1': NEWER,
        'showcase_line:delete:l2': READ,
        'showcase_task:update:t1': NEWER,
      });
      expect(view.dataSource.update).not.toHaveBeenCalled();
      expect(view.dataSource.delete).not.toHaveBeenCalled();
    });

    it('the record alone (its tables cannot be saved with it): the update carries the version read, and a stale one asks', async () => {
      const view = renderPage(
        objectsWith({ lineEnable: { apiMethods: ['get', 'list', 'create', 'update', 'delete'] } }),
        { versions: { record: READ, line: READ } },
      );
      await waitFor(() => expect(headerButton('Edit')).not.toBeNull(), { timeout: 5000 });
      await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
      fireEvent.click(headerButton('Edit')!);
      await waitFor(() => expect(summaryInput(view.container)).not.toBeNull(), { timeout: 5000 });
      fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
      view.dataSource.update.mockRejectedValueOnce(
        Object.assign(new Error('Record was modified by another user'), { code: 'CONCURRENT_UPDATE', currentVersion: NEWER }),
      );
      await save();
      const dialog = await conflict();
      expect(view.dataSource.update.mock.calls).toEqual([[PARENT, RECORD_ID, { summary: 'Second' }, { ifMatch: READ }]]);
      await answer(dialog, 'Overwrite');
      await waitFor(() => expect(view.dataSource.update).toHaveBeenCalledTimes(2), { timeout: 5000 });
      expect(view.dataSource.update.mock.calls[1]).toEqual([PARENT, RECORD_ID, { summary: 'Second' }, { ifMatch: NEWER }]);
      expect(view.dataSource.batchTransaction).not.toHaveBeenCalled();
    });

    it('the page reading the record again after a field was changed does not move the version the save sends', async () => {
      const versions = { record: READ, line: READ };
      const view = renderPage(objectsWith(), { versions });
      await enterEditState(view);
      fireEvent.change(summaryInput(view.container)!, { target: { value: 'Second' } });
      versions.record = NEWER;
      const reads = view.dataSource.findOne.mock.calls.length;
      await act(async () => {
        window.dispatchEvent(new CustomEvent('objectui:record-changed', { detail: { objectName: PARENT, recordId: RECORD_ID } }));
      });
      await waitFor(() => expect(view.dataSource.findOne.mock.calls.length).toBeGreaterThan(reads), { timeout: 5000 });
      await save();
      await waitFor(() => expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
      expect(versionsOf(opsOf(view, 0))).toEqual({ [`${PARENT}:update:${RECORD_ID}`]: READ });
    });
  });

  // objectstack#45565 — one save per edit state until it is confirmed.
  describe('a save whose answer was lost (objectstack#45565)', () => {
    type Op = { object: string; action: string; id?: string; data?: Record<string, unknown> };
    type Send = (ops: Op[], options: BatchTransactionOptions) => Promise<{ results: unknown[] }>;
    const answers = (view: ReturnType<typeof renderPage>, send: Send) =>
      view.dataSource.batchTransaction.mockImplementation(send as never);
    /** As the adapter leaves it: nobody answered for these operations, twice. */
    const unanswered: Send = async (ops, { save }) => {
      save!.unconfirmed.push(ops as never);
      throw new SaveNotConfirmedError();
    };
    const inTurn = (...sends: Send[]): Send => {
      let call = 0;
      return (ops, options) => sends[call++](ops, options);
    };
    const accepted: Send = async (ops) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}` })) });
    const keysOf = (view: ReturnType<typeof renderPage>) => {
      const keys: string[] = [];
      const send = view.dataSource.batchTransaction.getMockImplementation() as unknown as Send;
      answers(view, (ops, options) => { keys.push(options.save!.key); return send(ops, options); });
      return keys;
    };
    const press = (label: string) => act(async () => { fireEvent.click(headerButton(label)!); });
    const bar = () => document.querySelector('[data-record-edit-state]');
    const line = () => document.querySelector('[data-record-edit-error]');
    const lines = (view: ReturnType<typeof renderPage>) => editor(view.container, 'showcase_line.quote')!;
    function addLine(view: ReturnType<typeof renderPage>, product: string) {
      fireEvent.click(lines(view).querySelector('[data-testid="line-items-add"]') as HTMLElement);
      const products = cells(lines(view), 'Product');
      fireEvent.change(products[products.length - 1], { target: { value: product } });
    }
    const until = (check: () => void) => waitFor(check, { timeout: 5000 });
    const readsOf = (view: ReturnType<typeof renderPage>, object: string) =>
      view.dataSource.find.mock.calls.filter(([o]) => o === object).length;

    /** The adapter's real repeat, over a server that stores one save per key and answers while `online`. */
    function keyedServer() {
      const server = { online: true, stored: new Map<string, { content: string; ops: Op[] }>() };
      const send: Send = (ops, { save, onConfirming }) => sendRepeatableSave(ops as never, save!, async (sent, key) => {
        const content = JSON.stringify(sent);
        const before = server.stored.get(key);
        if (before && before.content !== content) {
          throw Object.assign(new Error('Key reused'), { httpStatus: 422, code: 'ERR_IDEMPOTENCY_KEY_REUSED' });
        }
        if (!before) server.stored.set(key, { content, ops: sent as Op[] });
        if (!server.online) throw new TypeError('Failed to fetch');
        return { results: sent.map((op, i) => ({ id: op.id ?? `new${i}` })) };
      }, onConfirming);
      const created = () => [...server.stored.values()].flatMap((s) => s.ops).filter((op) => op.action === 'create').map((op) => op.data?.product);
      return { server, send, created };
    }

    it('an answer lost after the server stored the lines, and a second press, store each line once', async () => {
      const view = renderPage(objectsWith());
      const { server, send, created } = keyedServer();
      answers(view, send);
      await enterEditState(view);
      addLine(view, 'Crate');
      server.online = false;
      await press('Save');
      await until(() => expect(headerButton('Check again')).not.toBeNull());
      server.online = true;
      await press('Check again');
      await until(() => expect(headerButton('Edit')).not.toBeNull());
      expect(created()).toEqual(['Crate']);
    });

    it('edited in between: still each line once; the bar says what is stored, and "Open saved version" reads it without a save', async () => {
      const view = renderPage(objectsWith());
      const { server, send, created } = keyedServer();
      answers(view, send);
      await enterEditState(view);
      addLine(view, 'Crate');
      server.online = false;
      await press('Save');
      await until(() => expect(headerButton('Check again')).not.toBeNull());
      server.online = true;
      addLine(view, 'Drum');
      await press('Check again');
      await until(() => expect(headerButton('Open saved version')).not.toBeNull());
      expect(line()!.textContent).toContain('already saved, without your latest changes');
      expect(line()!.className).toContain('bg-warning-subtle');
      expect(cells(lines(view), 'Product').map((i) => i.value)).toContain('Drum');

      const { batchTransaction, findOne } = view.dataSource;
      const before = { saves: batchTransaction.mock.calls.length, record: findOne.mock.calls.length, lines: readsOf(view, 'showcase_line') };
      await press('Open saved version');
      await until(() => expect(headerButton('Edit')).not.toBeNull());
      await until(() => expect(findOne.mock.calls.length).toBeGreaterThan(before.record));
      await until(() => expect(readsOf(view, 'showcase_line')).toBeGreaterThan(before.lines));
      expect(batchTransaction.mock.calls.length).toBe(before.saves);
      expect(created()).toEqual(['Crate']);
    });

    it('asks, then says in a notice that it is not known yet; the next press is the same save', async () => {
      const view = renderPage(objectsWith());
      let giveUp!: () => void;
      answers(view, inTurn(
        (ops, options) => {
          options.onConfirming!();
          return new Promise((_, reject) => { giveUp = () => unanswered(ops, options).catch(reject); });
        },
        accepted,
      ));
      const keys = keysOf(view);
      await enterEditState(view);
      editEverything(view.container);
      expect(bar()).toBeNull();
      // A live region is read out only when it was there before its text.
      const region = document.querySelector('[data-testid="save-confirming"]');
      expect(region!.getAttribute('role')).toBe('status');
      expect(region!.textContent).toBe('');
      expect(region!.className).not.toMatch(/(^|[\s:])hidden(\s|$)/);
      await press('Save');
      expect(bar()!.textContent).toBe('Confirming whether it was saved');
      expect(region!.textContent).toBe('Confirming whether it was saved');
      expect(headerButton('Saving…')!.disabled).toBe(true);
      await act(async () => { giveUp(); });
      await until(() => expect(headerButton('Check again')).not.toBeNull());
      expect(headerButton('Save')).toBeNull();
      expect(line()!.textContent).toContain('Press "Check again": if it was not saved, it will be saved now');
      expect(line()!.className).toContain('bg-warning-subtle');
      expect(line()!.className).not.toContain('text-destructive');
      expect(cells(lines(view), 'Quantity')[0].value).toBe('5');
      await press('Check again');
      await until(() => expect(headerButton('Edit')).not.toBeNull());
      expect(new Set(keys).size).toBe(1);
      expect(keys).toHaveLength(2);
    });

    it('says it in the language of the page', async () => {
      const page = renderPage(objectsWith(), { i18n: true, language: 'zh' });
      answers(page, unanswered);
      await enterEditState(page, '编辑');
      addLine(page, 'Crate');
      await press('保存');
      await until(() => expect(headerButton('再确认一次')).not.toBeNull());
      expect(line()!.textContent).toContain('暂时无法确定是否已保存');
      expect(line()!.textContent).toContain('「再确认一次」');
    });

    it('a refusal after it keeps the note that the earlier attempt may be stored', async () => {
      const view = renderPage(objectsWith());
      answers(view, inTurn(unanswered, async () => { throw Object.assign(new Error('Validation failed'), { httpStatus: 400 }); }));
      await enterEditState(view);
      addLine(view, 'Crate');
      await press('Save');
      await until(() => expect(headerButton('Check again')).not.toBeNull());
      await press('Check again');
      await until(() => expect(line()!.textContent).toBe('Validation failed'));
      expect(line()!.className).toContain('text-destructive');
      expect(bar()!.textContent).toContain('An earlier attempt may already have been saved.');
      expect(headerButton('Check again')).not.toBeNull();
    });

    it.each([
      ['Cancel', 'Cancel', false],
      ['every edit taken back, then "Check again"', 'Check again', true],
    ])('%s reads the record and its lists again and saves nothing; the next edit is another save', async (_what, button, takeBack) => {
      const view = renderPage(objectsWith());
      answers(view, inTurn(unanswered, accepted));
      const keys = keysOf(view);
      await enterEditState(view);
      const quantity = () => cells(lines(view), 'Quantity')[0];
      fireEvent.change(quantity(), { target: { value: '5' } });
      await press('Save');
      await until(() => expect(headerButton('Check again')).not.toBeNull());
      if (takeBack) fireEvent.change(quantity(), { target: { value: '1' } });
      const reads = view.dataSource.findOne.mock.calls.length;
      // Not a table of the edit state: those read their lines whenever it closes.
      const readNotes = readsOf(view, 'showcase_note');
      await press(button);
      await until(() => expect(headerButton('Edit')).not.toBeNull());
      await until(() => expect(view.dataSource.findOne.mock.calls.length).toBeGreaterThan(reads));
      await until(() => expect(readsOf(view, 'showcase_note')).toBeGreaterThan(readNotes));
      expect(keys).toHaveLength(1);

      await enterEditState(view);
      expect(headerButton('Save')).not.toBeNull();
      expect(bar()).toBeNull();
      addLine(view, 'Drum');
      await press('Save');
      await until(() => expect(keys).toHaveLength(2));
      expect(keys[1]).not.toBe(keys[0]);
    });

    it('a save the server crashed on says what to do, not the fixed phrase (objectstack#46557)', async () => {
      const view = renderPage(objectsWith());
      answers(view, async () => {
        throw Object.assign(new Error('Internal server error'), { httpStatus: 500, code: 'INTERNAL_ERROR' });
      });
      await enterEditState(view);
      addLine(view, 'Crate');
      await press('Save');
      await until(() => expect(line()?.textContent).toBe(
        'The action did not finish because of an error on the server. Try again. If it keeps happening, contact your administrator.',
      ));
      expect(headerButton('Save')).not.toBeNull();
    });

    it('CONTROL — a server that does not store one save per key: nothing is asked again, and Save stays Save', async () => {
      const view = renderPage(objectsWith());
      answers(view, async () => { throw new TypeError('Failed to fetch'); });
      await enterEditState(view);
      addLine(view, 'Crate');
      await press('Save');
      // Never the browser's own "Failed to fetch" (objectstack#42846).
      await until(() => expect(line()?.textContent).toBe(
        'The connection was lost, so it is not known whether this was saved. Check the list before you try again.',
      ));
      expect(line()!.className).not.toContain('text-destructive');
      expect(headerButton('Save')).not.toBeNull();
      expect(view.dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    });
  });

  it('ruling A client half: a locked record\'s body table draws no New; the same page unlocked does (CONTROL)', async () => {
    const control = renderPage(objectsWith(), { emptyTables: true });
    await waitFor(() => expect(control.container.querySelectorAll('[data-record-column="details"] [data-body-table-empty-add]').length).toBe(2), { timeout: 5000 });
    cleanup();
    stubApi({ locked: true });
    const view = renderPage(objectsWith(), { emptyTables: true });
    await waitFor(() => expect(view.container.querySelectorAll('[data-record-column="details"] [data-body-table-empty-row]').length).toBe(2), { timeout: 5000 });
    // The lock has been read (no Edit is drawn on a locked record) before the absence is read.
    await waitFor(() => expect(view.container.querySelector('[data-record-column="details"]')?.textContent).toContain('Tasks'), { timeout: 5000 });
    await waitFor(() => expect(headerButton('Edit')).toBeNull(), { timeout: 5000 });
    expect(view.container.querySelectorAll('[data-record-column="details"] [data-body-table-empty-add]').length).toBe(0);
  });
});

// ── RecordDetailView.approvalSubjectTitle-35415 ─────────────────────────────

/**
 * objectstack#35415 — an approval request's page is named by the business
 * record the request asks a decision on, and the name opens that record.
 *
 * The request's own declared title is its flow's label (`process_label`, the
 * object's `nameField`), which lists and search keep. On the request's page
 * the H1 reads the subject's title the approvals get serves (`record_title`).
 * Where the get serves none, or serves the bare record id, the H1 keeps the
 * flow's label: the subject is never named by a raw id.
 *
 * The name links to the subject only once one of the page's own reads of it
 * returned the record (`recordReadReport.ts`). This synthesized page draws no
 * reader of the subject, so here the name is plain text; the link and its
 * click are pinned on the served page, where the record card reads it
 * (`approvalRequestsDataSource.servedPageRecordLink-12557.test.tsx`), and on
 * the title itself (`approvalSubjectTitle.test.tsx`).
 *
 * Measured on the real `RecordDetailView` and the real `page:header` of the
 * synthesized page, in the desktop top bar. Direction, written before the run:
 * with the host's title not handed to the header, the subject case REDs
 * (`Invoice Sign-off`), every other case GREEN.
 */
describe('RecordDetailView.approvalSubjectTitle-35415', () => {
  restoreAfterBlock();

  const REQUEST_OBJECT = 'sys_approval_request';
  const REQ = 'req_35415';
  const FLOW_LABEL = 'Invoice Sign-off';
  const SUBJECT = 'Acceptance T-002 (mail thread link)';

  const REQUEST_DEF = {
    name: REQUEST_OBJECT,
    label: 'Approval Request',
    nameField: 'process_label',
    fields: {
      id: { label: 'Id', type: 'text' },
      process_label: { label: 'Flow', type: 'text' },
      object_name: { label: 'Object', type: 'text' },
      record_id: { label: 'Record', type: 'text' },
      status: { label: 'Status', type: 'text' },
    },
  };

  const SERVED = {
    id: REQ,
    process_label: FLOW_LABEL,
    object_name: 'purchase_request',
    record_id: 'PR-2549',
    status: 'pending',
  };

  function makeMetadata() {
    const pages: any[] = [];
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as any;
  }

  const h1 = () => document.querySelector('h1');

  /** The subject's object, so the page's record route reaches it. */
  const SUBJECT_DEF = {
    name: 'purchase_request',
    label: 'Purchase Request',
    nameField: 'name',
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } },
  };

  function renderRequestPage(row: Record<string, unknown>, objectDef: Record<string, unknown> = REQUEST_DEF) {
    const objectName = objectDef.name as string;
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ ...row })),
      create: vi.fn(async (_o: string, r: any) => r),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    } as Record<string, any>;
    render(
      <MemoryRouter initialEntries={[`/apps/demo/${objectName}/record/${REQ}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={(
                  <RecordDetailView
                    dataSource={ds as never}
                    objects={[objectDef, SUBJECT_DEF] as never}
                    onEdit={() => {}}
                    objectNameOverride={objectName}
                    recordIdOverride={REQ}
                  />
                )}
              />
            </Routes>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    return { ds };
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('RecordDetailView — the approval request page is named by its record, which the name opens (objectstack#35415)', () => {
    it('the H1 reads the served subject title, not the flow label; unread by the page, it links nowhere', async () => {
      const { ds } = renderRequestPage({ ...SERVED, record_title: SUBJECT });
      await waitFor(() => expect(h1()?.textContent).toBe(SUBJECT));
      expect(h1()!.querySelector('a')).toBeNull();
      // The title reads nothing itself.
      expect(ds.findOne.mock.calls.some((call: unknown[]) => call[0] === 'purchase_request')).toBe(false);
    });

    it('no subject title served: the H1 keeps the flow label, with no link', async () => {
      renderRequestPage({ ...SERVED });
      await waitFor(() => expect(h1()?.textContent).toBe(FLOW_LABEL));
      expect(h1()!.querySelector('a')).toBeNull();
    });

    it('a subject title that is the bare record id: the H1 keeps the flow label and never prints the id', async () => {
      renderRequestPage({ ...SERVED, record_title: 'PR-2549' });
      await waitFor(() => expect(h1()?.textContent).toBe(FLOW_LABEL));
      expect(h1()!.textContent).not.toContain('PR-2549');
    });

    it('CONTROL — another object with the same fields keeps its own declared title', async () => {
      const other = { ...REQUEST_DEF, name: 'flow_ticket_35415', label: 'Ticket' };
      renderRequestPage({ ...SERVED, record_title: SUBJECT }, other);
      await waitFor(() => expect(h1()?.textContent).toBe(FLOW_LABEL));
    });
  });
});

// ── RecordDetailView.embeddedStageReread-36309 ──────────────────────────────

/**
 * objectstack#36309 — the header's stage menu draws in a drawer too (the list
 * drawer, and the drawer a record page opens over itself, both mount this view
 * `embedded`). A 409 on a Move there re-reads the record, so the next Move
 * carries the version that is stored. The drawer still draws no Refresh entry:
 * showing the entry and re-reading the record are two context members.
 */
describe('RecordDetailView.embeddedStageReread-36309', () => {
  restoreAfterBlock();

  const OBJECT = 'crm_deal_36309';
  const ID = 'd1';
  const DEF = {
    name: OBJECT,
    label: 'Deal',
    nameField: 'name',
    fields: {
      id: { label: 'Id', type: 'text' },
      name: { label: 'Name', type: 'text' },
      stage: {
        label: 'Stage',
        type: 'select',
        options: [
          { value: 'prospecting', label: 'Prospecting' },
          { value: 'negotiation', label: 'Negotiation' },
        ],
      },
    },
  };
  const versionAt = (read: number) => `2026-11-22T0${read}:00:00.000Z`;

  function makeMetadata() {
    const pages: any[] = [];
    return {
      objects: [DEF], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as any;
  }

  /** Every read answers a newer version; the first Move is refused with a 409. */
  function renderDeal(embedded: boolean) {
    let reads = 0;
    const conflict = Object.assign(new Error('CONCURRENT_UPDATE'), { code: 'CONCURRENT_UPDATE', status: 409 });
    let writes = 0;
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => {
        reads += 1;
        return { id: ID, name: 'Wayne deal', stage: 'prospecting', updated_at: versionAt(reads) };
      }),
      create: vi.fn(async (_o: string, r: any) => r),
      update: vi.fn(async () => {
        writes += 1;
        if (writes === 1) throw conflict;
        return {};
      }),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => DEF,
    } as Record<string, any>;
    render(
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${ID}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            <RecordDetailView
              dataSource={ds as never}
              objects={[DEF] as never}
              onEdit={() => {}}
              objectNameOverride={OBJECT}
              recordIdOverride={ID}
              embedded={embedded}
            />
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    return { ds };
  }

  const stageMenu = () => document.querySelector('[data-record-stage-menu]') as HTMLElement | null;
  const moreTrigger = () =>
    document.querySelector('header [aria-label="More actions"], [data-record-top-bar-actions] [aria-label="More actions"]') as HTMLElement | null;

  async function pickNegotiation() {
    await waitFor(() => expect(stageMenu()).toBeTruthy());
    fireEvent.pointerDown(stageMenu()!, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const option = await waitFor(() => {
      const el = document.querySelector('[data-record-stage-menu-list] [data-stage-value="negotiation"]') as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.click(option);
    return screen.findByRole('dialog');
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('in a drawer, a 409 on Move re-reads the record and the second Move carries the new version', async () => {
    const { ds } = renderDeal(true);
    const dialog = await pickNegotiation();
    expect(ds.findOne).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update).toHaveBeenLastCalledWith(OBJECT, ID, { stage: 'negotiation' }, { ifMatch: versionAt(1) });
    // The refusal re-reads the record in place.
    await waitFor(() => expect(ds.findOne).toHaveBeenCalledTimes(2));

    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(2));
    expect(ds.update).toHaveBeenLastCalledWith(OBJECT, ID, { stage: 'negotiation' }, { ifMatch: versionAt(2) });
  });

  it('CONTROL — the drawer still draws no Refresh entry in the header', async () => {
    const { ds } = renderDeal(true);
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    await waitFor(() => expect(stageMenu()).toBeTruthy());
    // The drawer's header draws its More actions menu (measured), so the
    // Refresh check below reads an OPEN menu. Without the trigger there would
    // be nothing to reach, and the check would pass without testing the menu.
    const trigger = moreTrigger();
    expect(trigger).toBeTruthy();
    fireEvent.pointerDown(trigger!, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeTruthy());
    expect(document.querySelector('[data-page-refresh]')).toBeNull();
  });

  it('CONTROL — on the record page the same 409 re-reads too, and the page keeps its Refresh entry', async () => {
    const { ds } = renderDeal(false);
    const dialog = await pickNegotiation();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(ds.findOne).toHaveBeenCalledTimes(2));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(ds.update).toHaveBeenLastCalledWith(OBJECT, ID, { stage: 'negotiation' }, { ifMatch: versionAt(2) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await waitFor(() => expect(moreTrigger()).toBeTruthy());
    fireEvent.pointerDown(moreTrigger()!, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(document.querySelector('[data-page-refresh]')).toBeTruthy());
  });
});

describe('RecordDetailView.paletteEdit-36286', () => {
  restoreAfterBlock();

  const OBJECT = 'crm_deal_36286';
  const ID = 'd1';
  const defWith = (extra: Record<string, unknown> = {}) => ({
    name: OBJECT,
    label: 'Deal',
    nameField: 'name',
    fields: {
      id: { label: 'Id', type: 'text' },
      name: { label: 'Name', type: 'text' },
      status: { label: 'Status', type: 'text' },
    },
    ...extra,
  });

  /** What the ⌘K palette reads: the entries the page's header reports (objectstack#43809). */
  let published: ReturnType<typeof useDrawnActions> = [];
  function CommandsProbe() {
    const actions = useDrawnActions(useTopRecordScope(true)?.actions);
    React.useEffect(() => {
      published = actions;
    });
    return null;
  }

  function renderDeal({ embedded = false, def = defWith() }: { embedded?: boolean; def?: ReturnType<typeof defWith> } = {}) {
    const pages: any[] = [];
    const metadata = {
      objects: [def], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as any;
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => ({ id: ID, name: 'Wayne deal', status: 'new' })),
      create: vi.fn(async (_o: string, r: any) => r),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => def,
    } as Record<string, any>;
    const onEdit = vi.fn();
    render(
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${ID}`]}>
        <MetadataCtx.Provider value={metadata}>
          <NavigationProvider>
            <CommandsProbe />
            <RecordDetailView
              dataSource={ds as never}
              objects={[def] as never}
              onEdit={onEdit}
              objectNameOverride={OBJECT}
              recordIdOverride={ID}
              embedded={embedded}
            />
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    return { ds, onEdit };
  }

  /** The header row's Edit, as the page draws it. */
  async function headerEdit(): Promise<HTMLButtonElement> {
    return waitFor(
      () => {
        const header = document.querySelector('[data-record-top-bar-actions]') as HTMLElement | null;
        expect(header).toBeTruthy();
        const edit = within(header!).getAllByRole('button').find((b) => b.textContent?.trim() === 'Edit');
        expect(edit).toBeTruthy();
        return edit as HTMLButtonElement;
      },
      { timeout: 5000 },
    );
  }
  const editCommand = () => published.find((action) => action.key === 'sys_edit');

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  });

  beforeEach(() => {
    published = [];
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('the record page publishes the header\'s Edit, and running it runs what the button runs', async () => {
    const { onEdit } = renderDeal();
    const button = await headerEdit();
    await waitFor(() => expect(editCommand()).toBeTruthy());
    expect(editCommand()?.disabled).toBe(false);
    expect(button.disabled).toBe(false);

    act(() => editCommand()!.run());
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenLastCalledWith({ id: ID }, OBJECT);
    fireEvent.click(button);
    expect(onEdit).toHaveBeenCalledTimes(2);
    expect(onEdit.mock.calls[1]).toEqual(onEdit.mock.calls[0]);
  });

  it('off exactly when the header\'s Edit is off (edit.disabledWhen holds on the record)', async () => {
    renderDeal({ def: defWith({ userActions: { edit: { disabledWhen: "record.status == 'new'" } } }) });
    const button = await headerEdit();
    await waitFor(() => expect(button.disabled).toBe(true));
    await waitFor(() => expect(editCommand()?.disabled).toBe(true));
  });

  it('CONTROL: a disabledWhen that does not hold leaves both pressable', async () => {
    renderDeal({ def: defWith({ userActions: { edit: { disabledWhen: "record.status == 'closed'" } } }) });
    const button = await headerEdit();
    await waitFor(() => expect(editCommand()).toBeTruthy());
    expect(button.disabled).toBe(false);
    expect(editCommand()?.disabled).toBe(false);
  });

  it('E on the page runs the header\'s Edit', async () => {
    const { onEdit } = renderDeal();
    await headerEdit();
    await waitFor(() => expect(editCommand()).toBeTruthy());
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenLastCalledWith({ id: ID }, OBJECT);
  });

  it('a record in a drawer or pane publishes its own header\'s entries', async () => {
    renderDeal({ embedded: true });
    await waitFor(() => expect(editCommand()).toBeTruthy(), { timeout: 5000 });
  });
});

// ── RecordDetailView.approvalActivityLine-35723 ─────────────────────────────

/**
 * objectstack#35723 — plugin-approvals writes one `sys_activity` entry per
 * approval step about the record it governs (`type: 'system'`,
 * `metadata.kind: 'approval'`, the request as its source). The record page's
 * stream draws it as the one-line approval entry, and the page wires its
 * 「看审批」 to the record's approvals: the 审批 tab the header's approval tag
 * opens (objectstack#35595). With no approvals served to the reader the line
 * keeps no link.
 */
describe('RecordDetailView.approvalActivityLine-35723', () => {
  restoreAfterBlock();

  const OBJECT = 'os_35723_memo';
  const RECORD = 'm1';
  const REQUEST = 'req_35723';

  const MEMO_DEF = {
    name: OBJECT,
    label: 'Memo',
    fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } },
  };

  const ENTRY = {
    id: 'act_submit',
    type: 'system',
    summary: 'Submitted for approval',
    timestamp: '2026-11-20T09:00:00.000Z',
    actor_id: 'u_submitter',
    actor_name: 'Sam Submitter',
    object_name: OBJECT,
    record_id: RECORD,
    source_object: 'sys_approval_request',
    source_id: REQUEST,
    metadata: JSON.stringify({ kind: 'approval', action: 'submit' }),
  };

  const REQUEST_ROW = {
    id: REQUEST,
    process_name: 'flow:memo_review',
    object_name: OBJECT,
    record_id: RECORD,
    status: 'pending',
    submitter_id: 'u_submitter',
    current_step: 'review',
    pending_approvers: ['user:u_approver'],
    viewer: { can_act: false, is_submitter: false, can_override: false },
  };

  /** The approvals door: the record's requests, as this reader is served them. */
  function stubApprovals(requests: Record<string, unknown>[]) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      const body = u.includes('/approvals/requests?object=')
        ? { data: requests }
        : u.endsWith(`/approvals/requests/${REQUEST}`) ? (requests[0] ?? {}) : { data: [] };
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
    }) as never);
  }

  function renderMemo() {
    const pages: any[] = [];
    const metadata = {
      objects: [MEMO_DEF], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null, getItemsByType: () => pages,
    } as any;
    const ds = {
      find: vi.fn(async (object: string) => (object === 'sys_activity'
        ? { data: [ENTRY], total: 1 }
        : { data: [], total: 0 })),
      findOne: vi.fn(async () => ({ id: RECORD, name: 'Budget memo' })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => MEMO_DEF,
    } as Record<string, any>;
    return render(
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${RECORD}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView
            dataSource={ds as never}
            objects={[MEMO_DEF] as never}
            onEdit={() => {}}
            objectNameOverride={OBJECT}
            recordIdOverride={RECORD}
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
  }

  /** The stream is the page's 动态 tab: open it. */
  async function openStream(container: HTMLElement) {
    const tab = await waitFor(() => {
      const found = container.querySelector('[role="tab"][data-record-tab="timeline"]');
      expect(found).not.toBeNull();
      return found as HTMLButtonElement;
    }, { timeout: 5000 });
    await act(async () => { fireEvent.click(tab); });
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('draws the entry as the approval line, and 「看审批」 opens the 审批 tab', async () => {
    stubApprovals([REQUEST_ROW]);
    const { container } = renderMemo();
    // The page draws its 审批 tab once the reader is served the request.
    await waitFor(() => expect(container.querySelector('[role="tab"][data-record-tab="approvals"]')).not.toBeNull(), { timeout: 5000 });
    await openStream(container);
    const link = await waitFor(() => {
      const found = container.querySelector('[data-stream-approval-row] [data-stream-view-approval]');
      expect(found).not.toBeNull();
      return found as HTMLButtonElement;
    }, { timeout: 5000 });
    expect(container.querySelector('[data-related-enlarged="approvals"]')).toBeNull();
    await act(async () => { fireEvent.click(link); });
    await waitFor(() => expect(container.querySelector('[data-related-enlarged="approvals"]')).not.toBeNull());
  });

  it('CONTROL — no approvals served to the reader: the line, with no link', async () => {
    stubApprovals([]);
    const { container } = renderMemo();
    await openStream(container);
    await waitFor(() => expect(container.querySelector('[data-stream-approval-row]')).not.toBeNull(), { timeout: 5000 });
    await act(async () => {});
    expect(container.querySelector('[data-stream-view-approval]')).toBeNull();
  });
});

// ── RecordDetailView.deleteFollowsLockSource-37195 ──────────────────────────

/**
 * objectstack#37195 — the record page's Delete follows the lock's
 * `lockSource`, as the grid's row menu does (objectstack#37151): a
 * master-detail line held by its MASTER's approval (`'master'`) offers no
 * Delete, because the detail-row lock hook refuses that delete with
 * `RECORD_LOCKED`; a record held by its own approval (`'record'`) keeps it, as
 * the server deletes it and cancels the request; an unheld record keeps it,
 * and so does a locked answer that names no kind (only an answer says so).
 *
 * Since objectstack#37773 the page reads that answer off the data layer's one
 * lock read (`GET /data/:object/:id/lock`, ADR-0162 D9), under
 * `lockReason: 'approval'`; the closed reason is pinned in
 * `RecordDetailView.closedLock-37773` below.
 */
describe('RecordDetailView.deleteFollowsLockSource-37195', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'os_37195_line';
  const RECORD_ID = 'LINE-1';
  const OBJECTS = [{
    name: OBJECT_NAME,
    label: 'Order Line',
    managedBy: 'platform',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  }];
  const LOCK_PATH = `/data/${OBJECT_NAME}/${RECORD_ID}/lock`;
  let lockGets: string[] = [];

  function respond(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  function stubWire(lock: Record<string, unknown>) {
    lockGets = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(LOCK_PATH)) {
        lockGets.push(url);
        return respond({ success: true, data: lock });
      }
      if (url.endsWith('/security/explain')) {
        return respond({ allowed: true, record: { recordId: RECORD_ID, visible: true } });
      }
      return respond({ data: [] });
    }));
  }

  async function overflowAfterLockRead(lock: Record<string, unknown>): Promise<string[]> {
    stubWire(lock);
    const dataSource = {
      find: vi.fn(async () => ({ data: [] })),
      findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Line one' })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
    const metadata = {
      objects: OBJECTS, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
      getItem: async () => null, getItemsByType: () => [],
    } as any;
    const adapter = { getClient: () => ({ approvals: { getRecordLock: vi.fn() } }) } as any;
    render(
      <MemoryRouter initialEntries={[`/apps/crm/${OBJECT_NAME}/${RECORD_ID}`]}>
        <AdapterCtx.Provider value={adapter}>
          <MetadataCtx.Provider value={metadata}>
            <RecordDetailView
              dataSource={dataSource}
              objects={OBJECTS}
              onEdit={() => {}}
              objectNameOverride={OBJECT_NAME}
              recordIdOverride={RECORD_ID}
            />
          </MetadataCtx.Provider>
        </AdapterCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(lockGets.length).toBeGreaterThan(0));
    await waitFor(() => expect(document.querySelector('[role="toolbar"]')).toBeTruthy());
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
    const trigger = screen.getByRole('button', { name: /more actions/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    return screen.getAllByRole('menuitem').map((el) => (el.textContent ?? '').trim());
  }

  beforeEach(() => {
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    __resetRecordApprovalsStore();
  });

  it('a line held by its master (`lockSource: master`) offers no Delete', async () => {
    expect(await overflowAfterLockRead({ locked: true, lockSource: 'master', lockReason: 'approval' })).not.toContain('Delete');
  });

  it('CONTROL: a record held by its own approval (`lockSource: record`) keeps Delete', async () => {
    expect(await overflowAfterLockRead({ locked: true, lockSource: 'record', lockReason: 'approval' })).toContain('Delete');
  });

  it('CONTROL: an unheld record keeps Delete, and so does a locked answer that names no kind', async () => {
    expect(await overflowAfterLockRead({ locked: false })).toContain('Delete');
    cleanup();
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
    expect(await overflowAfterLockRead({ locked: true })).toContain('Delete');
  });
});

// ── RecordDetailView.closedLock-37773 ───────────────────────────────────────

/**
 * objectstack#37773 (ADR-0162 item 4) — the record page reads the data layer's
 * one lock read (`GET /data/:object/:id/lock`, ADR-0162 D9) and words the
 * reason from `lockReason`: "closed" is not "in approval".
 *
 * - A closed record (its own state, or its master's): Edit drawn greyed with
 *   the closed sentence, the 「Closed」 chip, no Delete — for either source.
 * - A record both closed and held reads as closed.
 * - A reader who may not see the state field: the served object here declares
 *   no state field at all, and the page still says closed, showing neither the
 *   field nor a value.
 * - CONTROL: a record held by its own approval keeps today's page: no Edit,
 *   Delete kept.
 * - The approvals-family lock door is not what the affordances read: here it
 *   answers unlocked throughout.
 */
describe('RecordDetailView.closedLock-37773', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'os_37773_invoice';
  const RECORD_ID = 'INV-1';
  const CLOSED_SENTENCE = "This record can't be changed or deleted in its current status.";
  // No `status` field: the reader may not see the state field.
  const OBJECTS = [{
    name: OBJECT_NAME,
    label: 'Invoice',
    managedBy: 'platform',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  }];
  const DATA_LOCK_PATH = `/data/${OBJECT_NAME}/${RECORD_ID}/lock`;
  const PENDING = {
    id: 'req_inv', process_name: 'flow:invoice_review', object_name: OBJECT_NAME, record_id: RECORD_ID,
    status: 'pending', submitter_id: 'u_other', pending_approvers: ['u_manager'], lock_record: true,
  };
  let dataLockGets: string[] = [];

  function respond(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  function stubWire(dataLock: Record<string, unknown>, requests: unknown[] = []) {
    dataLockGets = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(DATA_LOCK_PATH)) {
        dataLockGets.push(url);
        return respond({ success: true, data: dataLock });
      }
      // The approvals-family lock answers unlocked: it decides no affordance.
      if (url.includes('/approvals/records/')) return respond({ success: true, data: { locked: false } });
      if (url.includes('/approvals/requests?object=')) return respond({ data: requests });
      if (url.endsWith('/approvals/requests/req_inv')) return respond(requests[0] ?? PENDING);
      if (url.endsWith('/security/explain')) {
        return respond({ allowed: true, record: { recordId: RECORD_ID, visible: true }, queueClaim: true });
      }
      return respond({ data: [] });
    }));
  }

  function headerEdit(): HTMLButtonElement | null {
    const bar = document.querySelector('[role="toolbar"]');
    if (!bar) return null;
    return (Array.from(bar.querySelectorAll('button'))
      .find((b) => (b.textContent ?? '').trim().toLowerCase() === 'edit') as HTMLButtonElement | undefined) ?? null;
  }

  /** The reason a greyed header Edit gives: its accessible description, else its title. */
  function editReason(button: HTMLButtonElement): string {
    const describedBy = button.getAttribute('aria-describedby');
    const described = describedBy
      ? describedBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
      : '';
    return `${described} ${button.getAttribute('title') ?? ''} ${button.parentElement?.getAttribute('title') ?? ''}`;
  }

  async function mountPage(
    dataLock: Record<string, unknown>,
    requests: unknown[] = [],
    { objects = OBJECTS, values = {}, me = null }:
    { objects?: any[]; values?: Record<string, unknown>; me?: MePermissionsAuthenticatedResponse | null } = {},
  ) {
    stubWire(dataLock, requests);
    const dataSource = {
      find: vi.fn(async () => ({ data: [] })),
      findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Invoice one', ...values })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
    const metadata = {
      objects, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
      getItem: async () => null, getItemsByType: () => [],
    } as any;
    const adapter = { getClient: () => ({ approvals: { getRecordLock: vi.fn() } }) } as any;
    const page = (
      <RecordDetailView
        dataSource={dataSource}
        objects={objects}
        onEdit={() => {}}
        objectNameOverride={OBJECT_NAME}
        recordIdOverride={RECORD_ID}
      />
    );
    render(
      <MemoryRouter initialEntries={[`/apps/fin/${OBJECT_NAME}/${RECORD_ID}`]}>
        <AdapterCtx.Provider value={adapter}>
          <MetadataCtx.Provider value={metadata}>
            {me ? <MePermissionsProvider initialPermissions={me}>{page}</MePermissionsProvider> : page}
          </MetadataCtx.Provider>
        </AdapterCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(dataLockGets.length).toBeGreaterThan(0));
    await waitFor(() => expect(document.querySelector('[role="toolbar"]')).toBeTruthy());
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function overflowItems(): Promise<string[]> {
    const trigger = screen.getByRole('button', { name: /more actions/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    return screen.getAllByRole('menuitem').map((el) => (el.textContent ?? '').trim());
  }

  beforeEach(() => {
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    __resetRecordApprovalsStore();
  });

  it('a closed record: Edit greyed with the closed sentence, the Locked chip, no Delete — and no state field or value', async () => {
    await mountPage({ locked: true, lockSource: 'record', lockReason: 'closed_state' });
    await waitFor(() => expect(headerEdit()).toBeDisabled());
    expect(editReason(headerEdit()!)).toContain(CLOSED_SENTENCE);
    const chip = await screen.findByTestId('record-closed-lock');
    expect(chip).toHaveTextContent('Locked');
    expect(chip).toHaveAttribute('title', CLOSED_SENTENCE);
    // Not worded as an approval.
    expect(screen.queryByTestId('record-approval-tag')).toBeNull();
    expect(document.body.textContent).not.toMatch(/in approval/i);
    // The page shows neither the state field nor its value. The sentence itself
    // says "status", of any record, so it is read apart.
    expect(document.body.textContent?.replaceAll(CLOSED_SENTENCE, '')).not.toMatch(/\bstatus\b|\bpaid\b/i);
    expect(await overflowItems()).not.toContain('Delete');
  });

  it('a line of a closed master: no Delete either, and Edit greyed with the closed sentence', async () => {
    await mountPage({ locked: true, lockSource: 'master', lockReason: 'closed_state' });
    await waitFor(() => expect(headerEdit()).toBeDisabled());
    expect(editReason(headerEdit()!)).toContain(CLOSED_SENTENCE);
    expect(await overflowItems()).not.toContain('Delete');
  });

  it('a record both closed and held by an approval reads as closed', async () => {
    await mountPage({ locked: true, lockSource: 'record', lockReason: 'closed_state' }, [PENDING]);
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toBeTruthy());
    await waitFor(() => expect(headerEdit()).toBeDisabled());
    expect(editReason(headerEdit()!)).toContain(CLOSED_SENTENCE);
    // The approval's tag still names the approval, but not as the lock.
    expect(screen.getByTestId('record-approval-tag')).not.toHaveAttribute('data-record-approval-locked');
    expect(screen.getByTestId('record-closed-lock')).toBeTruthy();
    expect(await overflowItems()).not.toContain('Delete');
  });

  it('CONTROL: a record held by its own approval keeps today\'s page: no Edit, Delete kept, no Closed chip', async () => {
    await mountPage({ locked: true, lockSource: 'record', lockReason: 'approval' });
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
    expect(headerEdit()).toBeNull();
    expect(screen.queryByTestId('record-closed-lock')).toBeNull();
    expect(await overflowItems()).toContain('Delete');
  });

  it('CONTROL: an unlocked record keeps a live Edit and Delete', async () => {
    await mountPage({ locked: false });
    await waitFor(() => expect(headerEdit()).not.toBeNull());
    expect(headerEdit()).not.toBeDisabled();
    expect(screen.queryByTestId('record-closed-lock')).toBeNull();
    expect(await overflowItems()).toContain('Delete');
  });

  /**
   * objectstack#45520 — 「已驳回」 / 「已退回修改」 name how the latest request
   * ended, until the record itself ends another way. The rule's own cases are in
   * `endedApprovalOutcome.test.ts`; these pin that the page asks it of the
   * record and the object definition it holds.
   */
  it.each([
    ['rejected, then cancelled', 'rejected', 'cancelled', null],
    ['returned, then cancelled', 'returned', 'cancelled', null],
    ['rejected and still open', 'rejected', 'draft', 'Rejected'],
    ['closed because it was rejected', 'rejected', 'rejected', 'Rejected'],
  ])('the approval tag of a record %s', async (_label, requestStatus, status, tag) => {
    const objects = [{
      ...OBJECTS[0],
      fields: { ...OBJECTS[0]!.fields, status: { type: 'select', label: 'Status', options: ['draft', 'rejected', 'cancelled'] } },
      closedStates: { status: ['rejected', 'cancelled'] },
    }];
    const closed = status !== 'draft';
    await mountPage(
      closed ? { locked: true, lockSource: 'record', lockReason: 'closed_state' } : { locked: false },
      [{ ...PENDING, status: requestStatus, pending_approvers: [] }],
      { objects, values: { status } },
    );
    // The scene: the page has the request, which its approvals tab lists.
    await screen.findByRole('tab', { name: /approvals/i });
    if (tag) await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveTextContent(tag));
    else expect(screen.queryByTestId('record-approval-tag')).toBeNull();
  });

  /**
   * objectstack#47607 — a new owner, a claim and a new company are updates of
   * the record, so a lock refuses them as it refuses an edit. Each stays drawn,
   * off, with the lock's sentence: closed first, else the approval's.
   */
  describe('the owner and company actions of a locked record (objectstack#47607)', () => {
    const APPROVAL_SENTENCE = 'This record has a pending approval request; editing is locked';
    const CLOSED = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    const HELD = { locked: true, lockSource: 'record', lockReason: 'approval' };
    const transferable = (userActions?: Record<string, unknown>) => [{
      name: OBJECT_NAME,
      label: 'Invoice',
      fields: {
        ...OBJECTS[0]!.fields,
        owning_company_id: { type: 'lookup', reference: 'sys_business_unit', readonly: true, system: true },
      },
      ...(userActions ? { userActions } : {}),
    }];
    const ME: MePermissionsAuthenticatedResponse = {
      authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: true,
      objectsUsingQueues: [OBJECT_NAME], permissionSets: [],
      objects: { [OBJECT_NAME]: { allowRead: true, allowEdit: true, allowDelete: true, allowTransfer: true } },
      fields: {},
    };
    const OWNED = { owner_id: 'u2' };
    const QUEUED = { owner_id: null, queue: 'billing' };

    beforeEach(() => setSeveralCompanies(true));
    afterEach(() => setSeveralCompanies(false));

    async function menuEntry(label: string): Promise<HTMLElement> {
      if (!screen.queryByRole('menu')) await overflowItems();
      return screen.getAllByRole('menuitem').find((el) => (el.textContent ?? '').startsWith(label))!;
    }

    it.each([
      ['closed', CLOSED, [], CLOSED_SENTENCE],
      ['a line of a closed master', { ...CLOSED, lockSource: 'master' }, [], CLOSED_SENTENCE],
      ['held by an approval', HELD, [], APPROVAL_SENTENCE],
      ['closed and held', CLOSED, [PENDING], CLOSED_SENTENCE],
    ])('%s: Change Owner and Move to Another Company are off, with the reason', async (_label, lock, requests, sentence) => {
      await mountPage(lock, requests, { objects: transferable(), values: OWNED });
      for (const label of ['Change Owner', 'Move to Another Company']) {
        const entry = await menuEntry(label);
        expect(entry).toHaveAttribute('aria-disabled', 'true');
        expect(entry).toHaveTextContent(sentence);
      }
    });

    it('the lock speaks before the object\'s own `transfer.disabledWhen`', async () => {
      await mountPage(CLOSED, [], { objects: transferable({ transfer: { disabledWhen: 'true' } }), values: OWNED });
      const entry = await menuEntry('Change Owner');
      expect(entry).toHaveAttribute('aria-disabled', 'true');
      expect(entry).toHaveTextContent(CLOSED_SENTENCE);
    });

    it.each([
      ['not locked', { locked: false }, []],
      ['under an approval that does not lock', { locked: false }, [{ ...PENDING, lock_record: false }]],
      ['whose lock read says nothing', {}, []],
    ])('CONTROL: a record %s keeps both live', async (_label, lock, requests) => {
      await mountPage(lock, requests, { objects: transferable(), values: OWNED });
      for (const label of ['Change Owner', 'Move to Another Company']) {
        expect(await menuEntry(label)).not.toHaveAttribute('aria-disabled', 'true');
      }
    });

    it.each([
      ['closed', CLOSED, CLOSED_SENTENCE],
      ['held by an approval', HELD, APPROVAL_SENTENCE],
      ['not locked (CONTROL)', { locked: false }, null],
    ])('Claim on a queued record that is %s', async (_label, lock, sentence) => {
      await mountPage(lock, [], { objects: transferable(), values: QUEUED, me: ME });
      const claim = await screen.findByRole('button', { name: 'Claim' }) as HTMLButtonElement;
      if (sentence === null) {
        expect(claim).not.toBeDisabled();
        return;
      }
      expect(claim).toBeDisabled();
      expect(editReason(claim)).toContain(sentence);
    });
  });
});

// ── RecordDetailView.approverServedRow-39709 ────────────────────────────────

/**
 * objectstack#39709 — a pending approver with no object read opens the record
 * the request is about, and the record page draws the row the server served.
 *
 * The server admits that one read while the approver's step waits (the rulings
 * on objectstack#26180 and objectstack#39485): the data API answers the record,
 * stripped by the reader's own field rules. `/auth/me/permissions` describes
 * the data API's standing rule, so it names no read on the object, and the
 * page's two read mirrors (`check(object, 'read')`, `checkField(object, field,
 * 'read')`) failed closed: no title, no field, a blank page for a record the
 * server had just served.
 *
 * What is pinned, through the real record page and the real
 * `MePermissionsProvider`:
 *
 *  - the served row's title and fields are drawn when the answer grants no
 *    read on the object and the row was served;
 *  - writes stay gated: no Edit in the header for that reader;
 *  - CONTROLS: a reader whose answer names the object keeps today's field
 *    mirror (a field it denies stays off the page, even when served), and a
 *    record the server did not serve keeps the not-found state.
 *
 * Direction, written before the run: on `main` the approver case is RED (no
 * title, no field) and every control is GREEN.
 */

describe('RecordDetailView.approverServedRow-39709', () => {
  restoreAfterBlock();

  const OBJECT = 'os_39709_contract';
  const REC = 'CT-1';
  const objectDef = {
    name: OBJECT,
    label: 'Contract',
    managedBy: 'platform',
    fields: {
      id: { label: 'Id', type: 'text' },
      name: { label: 'Name', type: 'text' },
      terms: { label: 'Terms', type: 'text' },
      secret_note: { label: 'Secret note', type: 'text' },
    },
  };
  /** What the server serves the approver: its masker took `secret_note` out (that strip is the server's to pin). */
  const SERVED = { id: REC, name: 'Supply contract', terms: 'Net 30 days' };

  /** A `/me/permissions` answer naming `objects` and `fields`, as the server resolves it. */
  function answer(
    objects: MePermissionsAuthenticatedResponse['objects'],
    fields: MePermissionsAuthenticatedResponse['fields'] = {},
  ): MePermissionsAuthenticatedResponse {
    return {
      authenticated: true,
      userId: 'u1',
      tenantId: null,
      positions: [],
      hasAnyQueue: false,
      objectsUsingQueues: [],
      permissionSets: [],
      objects,
      fields,
    };
  }
  /** The approver: the answer names another object and grants nothing on this one. */
  const APPROVER = answer({ os_39709_other: { allowRead: true } });
  const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };

  function makeMetadata() {
    const pages: unknown[] = [];
    return {
      objects: [], pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => pages, getItem: async () => null,
      getItemsByType: () => pages,
    } as never;
  }

  function headerEdit(): HTMLButtonElement | null {
    const bar = document.querySelector('[role="toolbar"]');
    if (!bar) return null;
    return (Array.from(bar.querySelectorAll('button'))
      .find((b) => (b.textContent ?? '').trim().toLowerCase() === 'edit') as HTMLButtonElement | undefined) ?? null;
  }

  async function mountRecord(perms: MePermissionsResponse, served: Record<string, unknown> | null) {
    const ds = {
      find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
      findOne: vi.fn(async () => (served ? { ...served } : null)),
      create: vi.fn(async (_o: string, row: Record<string, unknown>) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async () => objectDef,
    };
    render(
      <MemoryRouter initialEntries={[`/apps/crm/${OBJECT}/record/${REC}`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <NavigationProvider>
            <MePermissionsProvider initialPermissions={perms}>
              <Routes>
                <Route
                  path="/apps/:appName/:objectName/record/:recordId"
                  element={
                    <RecordDetailView dataSource={ds as never} objects={[objectDef] as never} onEdit={() => {}} />
                  }
                />
              </Routes>
            </MePermissionsProvider>
          </NavigationProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
    return ds;
  }

  /** Let the page settle after the read, so an absence is read on a page that finished drawing. */
  async function settle() {
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  beforeEach(() => {
    // Unrelated chrome (approvals, row-level verdicts) reaches for the platform
    // API; happy-dom would resolve those relative URLs to a real socket, which
    // the repo's network-escape guard fails the file for (objectui#6640).
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ allowed: true, data: [] }),
      text: async () => '{}',
    })) as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('draws the served title and fields for a reader the answer grants no read on the object', async () => {
    await mountRecord(APPROVER, SERVED);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toContain('Supply contract'));
    await waitFor(() => expect(document.body.textContent).toContain('Net 30 days'));
  });

  it('keeps writes gated for that reader: no Edit in the header', async () => {
    await mountRecord(APPROVER, SERVED);
    await waitFor(() => expect(document.body.textContent).toContain('Net 30 days'));
    await settle();
    expect(headerEdit()).toBeNull();
  });

  it('CONTROL: a reader whose answer names the object keeps the field mirror, even for a served field', async () => {
    // A backend that does not strip: the denied field rides the row, and the
    // client mirror is what keeps it off the page for this reader.
    await mountRecord(
      answer({ [OBJECT]: FULL }, { [`${OBJECT}.secret_note`]: { readable: false, editable: false } }),
      { ...SERVED, secret_note: 'Merger planned' },
    );
    await waitFor(() => expect(document.body.textContent).toContain('Net 30 days'));
    await waitFor(() => expect(headerEdit()).not.toBeNull());
    await settle();
    expect(document.body.textContent).not.toContain('Merger planned');
  });

  it('CONTROL: a record the server did not serve keeps the not-found state', async () => {
    await mountRecord(APPROVER, null);
    await waitFor(() => expect(screen.getByTestId('record-not-found')).toBeTruthy());
    expect(document.body.textContent).not.toContain('Supply contract');
  });
});

// ── RecordDetailView.adminRescueTag-39801 ───────────────────────────────────

/**
 * objectstack#39801 — a request whose step named no one went to the
 * organization's administrators (`admin_rescue: true` on the served pending
 * request). The record header's approval tag says so: the submitter reads that
 * the request went to the administrators after the step it waits at, the
 * acting administrator reads that the step's approvers were not found. A
 * request the server did not flag keeps 「审批中 · 当前步骤」.
 */

describe('RecordDetailView.adminRescueTag-39801', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'os_39801_opportunity';
  const RECORD_ID = 'OPP-1';
  const OBJECTS = [{
    name: OBJECT_NAME,
    label: 'Opportunity',
    managedBy: 'platform',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  }];
  const DATA_LOCK_PATH = `/data/${OBJECT_NAME}/${RECORD_ID}/lock`;
  const RESCUED = {
    id: 'req_opp', process_name: 'flow:large_deal', object_name: OBJECT_NAME, record_id: RECORD_ID,
    status: 'pending', submitter_id: 'u_rep', pending_approvers: ['u_admin'], lock_record: true,
    current_step: 'manager_review', step_label: 'Sales Manager Review', admin_rescue: true,
    viewer: { can_act: false, is_submitter: true },
  };
  let dataLockGets: string[] = [];

  function respond(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  async function mountPage(request: Record<string, unknown>) {
    dataLockGets = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(DATA_LOCK_PATH)) {
        dataLockGets.push(url);
        return respond({ success: true, data: { locked: true, lockSource: 'record', lockReason: 'approval' } });
      }
      if (url.includes('/approvals/records/')) return respond({ success: true, data: { locked: true } });
      if (url.includes('/approvals/requests?object=')) return respond({ data: [request] });
      if (url.endsWith('/approvals/requests/req_opp')) return respond(request);
      if (url.endsWith('/security/explain')) {
        return respond({ allowed: true, record: { recordId: RECORD_ID, visible: true } });
      }
      return respond({ data: [] });
    }));
    const dataSource = {
      find: vi.fn(async () => ({ data: [] })),
      findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Large deal' })),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    } as any;
    const metadata = {
      objects: OBJECTS, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
      getItem: async () => null, getItemsByType: () => [],
    } as any;
    const adapter = { getClient: () => ({ approvals: { getRecordLock: vi.fn() } }) } as any;
    render(
      <MemoryRouter initialEntries={[`/apps/crm/${OBJECT_NAME}/${RECORD_ID}`]}>
        <AdapterCtx.Provider value={adapter}>
          <MetadataCtx.Provider value={metadata}>
            <RecordDetailView
              dataSource={dataSource}
              objects={OBJECTS}
              onEdit={() => {}}
              objectNameOverride={OBJECT_NAME}
              recordIdOverride={RECORD_ID}
            />
          </MetadataCtx.Provider>
        </AdapterCtx.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(dataLockGets.length).toBeGreaterThan(0));
  }

  beforeEach(() => {
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    __resetRecordApprovalsStore();
  });

  it('tells the submitter the request went to the administrators, after the step it waits at', async () => {
    await mountPage(RESCUED);
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveTextContent(
      'In approval · Sales Manager Review · passed to administrators',
    ));
  });

  it('keeps 「· passed to administrators」 out of the truncating step, so a narrow header cuts the step and not it', async () => {
    const LONG = 'Regional Sales Director and Finance Joint Review';
    await mountPage({ ...RESCUED, step_label: LONG });
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveTextContent(
      `In approval · ${LONG} · passed to administrators`,
    ));
    const tag = screen.getByTestId('record-approval-tag');
    // The tag may shrink to its row instead of overflowing it.
    expect(tag).toHaveClass('min-w-0', 'max-w-full');
    const step = screen.getByTestId('record-approval-tag-step');
    expect(step).toHaveTextContent(LONG);
    expect(step).toHaveClass('min-w-0', 'truncate');
    expect(step).toHaveAttribute('title', LONG);
    const rescue = screen.getByTestId('record-approval-tag-rescue');
    expect(rescue.textContent).toBe(' · passed to administrators');
    expect(rescue).toHaveClass('shrink-0');
    expect(rescue).not.toHaveClass('truncate');
    expect(step.contains(rescue)).toBe(false);
  });

  it('tells the acting administrator the step\'s approvers were not found', async () => {
    await mountPage({ ...RESCUED, viewer: { can_act: true, is_submitter: false } });
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveTextContent(
      'Awaiting your approval · approvers not found',
    ));
  });

  it('CONTROL: a request the server did not flag keeps the step tag', async () => {
    await mountPage({ ...RESCUED, admin_rescue: undefined });
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toHaveTextContent(
      'In approval · Sales Manager Review',
    ));
    expect(screen.getByTestId('record-approval-tag')).not.toHaveTextContent(/administrators/);
  });
});

// ── RecordDetailView.actionTargetWhileLoading-44417 ─────────────────────────

/**
 * A record page's link action pressed while the record's own read is in flight
 * (objectstack#44417). The header draws its buttons before that read answers,
 * so each case holds the read back and presses the real button.
 *
 *  - `${ctx.recordId}` is the page's own id, known from its address: the right
 *    page opens at once.
 *  - `${ctx.record.FIELD}` needs the loaded record: nothing opens and the
 *    toast says why. Stepping to another record keeps the record left behind
 *    in place until the new one answers, so there the hole would otherwise be
 *    filled from the WRONG record.
 *  - A related row's action reads its own row, so the page's read plays no
 *    part in it.
 *  - Once the record is loaded, both targets open; a field that is empty on
 *    the loaded record still becomes an empty text.
 */
describe('RecordDetailView.actionTargetWhileLoading-44417', () => {
  restoreAfterBlock();

  const OBJECT = 'delivery_44417';
  const CHILD = 'delivery_line_44417';
  const STILL_LOADING = 'This record is still loading. Try again in a moment.';

  const url = (name: string, label: string, target: string, extra: Record<string, unknown> = {}) => ({
    name, label, type: 'url', target, locations: ['record_page'], ...extra,
  });
  const OPEN_SLIP = url('open_slip', 'Open slip', '/apps/a/slip/${ctx.recordId}');
  const OPEN_CODE = url('open_code', 'Open by code', '/apps/a/code?c=${ctx.record.code}&n=${ctx.record.note}');
  const SLIP_TAB = url('slip_tab', 'Slip in a tab', '/apps/a/slip/${ctx.recordId}', { openIn: 'new-tab' });
  const CODE_TAB = url('code_tab', 'Code in a tab', '/apps/a/code?c=${ctx.record.code}', { openIn: 'new-tab' });
  const OPEN_LINE = url('open_line', 'Open line', '/apps/a/line/${ctx.recordId}?s=${ctx.record.sku}', { locations: ['record_row'] });

  const OBJECTS = (actions: unknown[]) => [
    {
      name: OBJECT,
      label: 'Delivery',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        code: { type: 'text', label: 'Code' },
        note: { type: 'text', label: 'Note' },
      },
      actions,
    },
    {
      name: CHILD,
      label: 'Line',
      pluralLabel: 'Lines',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        sku: { type: 'text', label: 'SKU' },
        delivery: { type: 'master_detail', reference: OBJECT, label: 'Delivery' },
      },
      actions: [OPEN_LINE],
    },
  ];

  let open: ReturnType<typeof vi.fn>;
  const at = { current: '' };
  const goTo: { current: (to: string) => void } = { current: () => {} };
  function AddressProbe() {
    const location = useLocation();
    const navigate = useNavigate();
    at.current = location.pathname + location.search;
    goTo.current = (to) => void navigate(to);
    return null;
  }

  /** Mounts `D-1`'s page; every record read waits until `answer(ID)` lets it go. */
  function mount(actions: unknown[]) {
    const waiting = new Map<string, Array<() => void>>();
    const answered = new Set<string>();
    const row = (id: string) => ({ id, name: `Delivery ${id}`, code: `C-${id}`, note: '' });
    const page = { name: 'delivery_help', type: 'utility', label: 'Delivery help', regions: [] };
    const dataSource = {
      find: vi.fn(async (object: string) =>
        object === CHILD ? { data: [{ id: 'L-7', name: 'Line seven', sku: 'S 7', delivery: 'D-1' }], total: 1 } : { data: [], total: 0 }),
      findOne: vi.fn((_object: string, id: string) => new Promise((resolve) => {
        if (answered.has(id)) resolve(row(id));
        else waiting.set(id, [...(waiting.get(id) ?? []), () => resolve(row(id))]);
      })),
      create: vi.fn(async (_o: string, saved: unknown) => saved),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    const objects = OBJECTS(actions);
    const metadata = {
      objects, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => [], getItemsByType: () => [],
      getItem: async (type: string, name: string) => (type === 'page' && name === page.name ? page : null),
    } as never;
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/a/${OBJECT}/record/D-1`]}>
          <AddressProbe />
          <MetadataCtx.Provider value={metadata}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={() => {}} />}
              />
              <Route path="*" element={null} />
            </Routes>
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    return {
      dataSource,
      async answer(id: string) {
        answered.add(id);
        await act(async () => { (waiting.get(id) ?? []).forEach((release) => release()); });
        // The title is the loaded record's, so the page now holds it.
        await waitFor(() => expect(screen.getAllByText(`Delivery ${id}`).length).toBeGreaterThan(0));
      },
    };
  }

  const press = async (name: string) => {
    const button = await screen.findByRole('button', { name });
    await act(async () => { fireEvent.click(button); });
  };
  const recordAddress = (id: string) => `/apps/a/${OBJECT}/record/${id}`;

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });
  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    RelatedCountStore._reset();
    open = vi.fn();
    vi.stubGlobal('open', open);
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('a `${ctx.recordId}` target opens this record before it has loaded, and the same address after', async () => {
    const page = mount([OPEN_SLIP, SLIP_TAB]);
    await press('Slip in a tab');
    expect(page.dataSource.findOne).toHaveBeenCalled();
    expect(open).toHaveBeenLastCalledWith('/apps/a/slip/D-1', '_blank', 'noopener,noreferrer');
    await page.answer('D-1');
    await press('Slip in a tab');
    expect(open).toHaveBeenLastCalledWith('/apps/a/slip/D-1', '_blank', 'noopener,noreferrer');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('the same target opens in place too', async () => {
    mount([OPEN_SLIP]);
    await press('Open slip');
    expect(at.current).toBe('/apps/a/slip/D-1');
  });

  it('a `${ctx.record.FIELD}` target opens nothing and says why until the record has loaded', async () => {
    const page = mount([OPEN_CODE, CODE_TAB]);
    await press('Open by code');
    await press('Code in a tab');
    expect(at.current).toBe(recordAddress('D-1'));
    expect(open).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error).mock.calls.map(([message]) => message)).toEqual([STILL_LOADING, STILL_LOADING]);

    await page.answer('D-1');
    await press('Code in a tab');
    expect(open).toHaveBeenLastCalledWith('/apps/a/code?c=C-D-1', '_blank', 'noopener,noreferrer');
    // `note` is empty on the loaded record: an empty text, as before.
    await press('Open by code');
    expect(at.current).toBe('/apps/a/code?c=C-D-1&n=');
    expect(toast.error).toHaveBeenCalledTimes(2);
  });

  it('a step to another record: its own id at once, never a field of the record left behind', async () => {
    const page = mount([SLIP_TAB, CODE_TAB]);
    await page.answer('D-1');
    await act(async () => { goTo.current(recordAddress('D-2')); });
    await press('Code in a tab');
    expect(open).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenLastCalledWith(STILL_LOADING, { duration: Infinity });
    await press('Slip in a tab');
    expect(open).toHaveBeenLastCalledWith('/apps/a/slip/D-2', '_blank', 'noopener,noreferrer');
    await page.answer('D-2');
    await press('Code in a tab');
    expect(open).toHaveBeenLastCalledWith('/apps/a/code?c=C-D-2', '_blank', 'noopener,noreferrer');
  });

  it("a related row's action opens the row's address while the page's record loads", async () => {
    mount([]);
    // Counted: the tab row has settled, so the press is on the tab that stays.
    fireEvent.click(await screen.findByRole('tab', { name: /^Lines\s*1/ }));
    const line = (await screen.findByText('Line seven')).closest('tr')!;
    fireEvent.pointerDown(within(line).getByRole('button', { name: 'Open menu' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: 'Open line' })); });
    expect(at.current).toBe('/apps/a/line/L-7?s=S%207');
    expect(toast.error).not.toHaveBeenCalled();
  });

  // objectstack#44494 — the same rule for every other kind of header action: it
  // reaches the record in the address, or nothing with that sentence.
  describe('every other kind of action (objectstack#44494)', () => {
    const HEADER = { locations: ['record_page'] };
    const APPROVE = { name: 'approve', label: 'Approve', type: 'api', target: '/api/v1/approve', ...HEADER };
    const SEND_OUT = { name: 'send_out', label: 'Send out', type: 'api', target: 'https://out.example/d/{id}', recordIdParam: 'ref', ...HEADER };
    const SET_NOTE = { name: 'set_note', label: 'Set note', type: 'api', target: 'set_note', bodyExtra: { note: 'x' }, ...HEADER };
    const EDIT_FORM = { name: 'edit_form', label: 'Edit form', type: 'form', target: `${OBJECT}.edit`, ...HEADER };
    const START = { name: 'start', label: 'Start', type: 'flow', target: 'start_flow', ...HEADER };
    const RUN = { name: 'run', label: 'Run', type: 'script', ...HEADER };
    const HELP = { name: 'help', label: 'Help', type: 'modal', target: 'delivery_help', ...HEADER };
    const CLOSE = { name: 'close_it', label: 'Close it', type: 'script', operation: 'update', patch: { note: 'closed' }, ...HEADER };
    const RENAME = { name: 'rename', label: 'Rename', type: 'script', params: [{ field: 'code', defaultFromRow: true }], ...HEADER };
    const ASK = { name: 'ask', label: 'Ask', type: 'script', confirmText: 'Release {{ record.code }}?', ...HEADER };
    const SEND_CODE = { name: 'send_code', label: 'Send code', type: 'api', target: 'https://out.example/c/{code}', ...HEADER };
    const IF_CODE = { name: 'if_code', label: 'If code', type: 'script', visible: "record.code == 'C-D-1'", ...HEADER };

    /** What the presses sent, each as `ADDRESS -> RECORD`. */
    const sent = (page: ReturnType<typeof mount>) => [
      ...vi.mocked(fetch).mock.calls
        .filter(([url, init]) => init?.method === 'POST' && /\/actions\/|\/automation\/|out\.example/.test(String(url)))
        .map(([url, init]) => {
          const body = JSON.parse(String(init!.body));
          return `${String(url).replace(/^.*\/api\/v1/, '')} -> ${body.recordId ?? body.ref ?? '-'}`;
        }),
      ...page.dataSource.update.mock.calls.map((call: unknown[]) => `update ${String(call[0])} -> ${String(call[1])}`),
    ];
    const door = (action: string, id: string) => `/actions/${OBJECT}/${action} -> ${id}`;

    /** `loading` = the first load of D-1; `step` = D-1 loaded, D-2 on its way; `loaded` = D-1 there. */
    async function open_(state: 'loading' | 'step' | 'loaded', actions: unknown[]) {
      const page = mount(actions);
      if (state !== 'loading') await page.answer('D-1');
      if (state === 'step') await act(async () => { goTo.current(recordAddress('D-2')); });
      return { page, id: state === 'step' ? 'D-2' : 'D-1' };
    }

    describe.each(['loading', 'step', 'loaded'] as const)('%s', (state) => {
      it.each([
        ['api', 'Approve', APPROVE, (id: string) => door('approve', id)],
        ['api, a request the browser sends', 'Send out', SEND_OUT, (id: string) => `https://out.example/d/${id} -> ${id}`],
        ['api, a plain update', 'Set note', SET_NOTE, (id: string) => `update ${OBJECT} -> ${id}`],
        ['flow', 'Start', START, (id: string) => door('start', id)],
        ['script', 'Run', RUN, (id: string) => door('run', id)],
      ] as const)('%s reaches the record in the address', async (_kind, label, action, expected) => {
        const { page, id } = await open_(state, [action]);
        await press(label);
        await waitFor(() => expect(sent(page)).toEqual([expected(id)]));
        expect(vi.mocked(toast.error).mock.calls.flat()).not.toContain(STILL_LOADING);
      });

      it('form opens the form of the record in the address', async () => {
        const { id } = await open_(state, [EDIT_FORM]);
        await press('Edit form');
        const [path, query] = at.current.split('?');
        expect(path).toBe(`/apps/a/forms/${OBJECT}.edit`);
        expect(new URLSearchParams(query).get('recordId')).toBe(id);
      });
    });

    it.each(['loading', 'step'] as const)('%s: an action that needs a value of the record sends nothing and says why', async (state) => {
      const actions = [HELP, CLOSE, RENAME, ASK, SEND_CODE];
      const { page } = await open_(state, actions);
      paramDialog.state = null;
      await screen.findByRole('button', { name: actions[0].label });
      for (const { label } of actions) {
        if (!screen.queryByRole('button', { name: label })) await openMore();
        await pressAny(label);
      }
      expect(sent(page)).toEqual([]);
      expect(paramDialog.state?.open ?? false).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(vi.mocked(toast.error).mock.calls.map(([message]) => message)).toEqual(actions.map(() => STILL_LOADING));
    });

    it('step: an action offered on a condition of the record left behind does nothing and says why', async () => {
      const { page } = await open_('step', [IF_CODE]);
      await press('If code');
      expect(sent(page)).toEqual([]);
      expect(toast.error).toHaveBeenLastCalledWith(STILL_LOADING, { duration: Infinity });
    });

    it('loaded: each of them runs as before', async () => {
      const { page } = await open_('loaded', [CLOSE, SEND_CODE, IF_CODE]);
      for (const label of ['Close it', 'Send code', 'If code']) await press(label);
      await waitFor(() => expect(sent(page)).toEqual([
        door('close_it', 'D-1'), 'https://out.example/c/C-D-1 -> -', door('if_code', 'D-1'),
      ]));
      cleanup();
      await open_('loaded', [HELP, RENAME]);
      await press('Rename');
      await waitFor(() => expect(paramDialog.state?.params?.[0]?.defaultValue).toBe('C-D-1'));
      await press('Help');
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('a dialog opened during a step submits to the record in the address, before that record lands and after', async () => {
      for (const landed of [false, true]) {
        const { page } = await open_('step', [{ ...APPROVE, params: [{ name: 'reason', label: 'Reason', type: 'text' }] }]);
        await press('Approve');
        await waitFor(() => expect(paramDialog.state?.open).toBe(true));
        if (landed) await page.answer('D-2');
        let result: any;
        await act(async () => { result = await paramDialog.state.run({ reason: 'ok' }); });
        expect(result).toMatchObject({ success: true });
        expect(sent(page)).toEqual([door('approve', 'D-2')]);
        cleanup();
        vi.mocked(fetch).mockClear();
      }
    });

    it('step: the built-in Delete asks nothing about the record left behind', async () => {
      const { page } = await open_('step', []);
      await openMore();
      const item = await screen.findByRole('menuitem', { name: 'Delete' });
      await waitFor(() => expect(item).not.toHaveAttribute('aria-disabled', 'true'));
      await act(async () => { fireEvent.click(item); });
      expect(toast.error).toHaveBeenLastCalledWith(STILL_LOADING);
      expect(page.dataSource.delete).not.toHaveBeenCalled();
    });

    async function openMore() {
      fireEvent.pointerDown(await screen.findByRole('button', { name: /more actions/i }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
      await screen.findByRole('menu');
    }
    /** Presses a header action wherever it is drawn: an inline button or the ⋯ menu. */
    async function pressAny(name: string) {
      const target = screen.queryByRole('button', { name }) ?? await screen.findByRole('menuitem', { name });
      await act(async () => { fireEvent.click(target); });
    }
  });
});

// ── RecordDetailView.unsavedActions-44855 ───────────────────────────────────

/**
 * objectstack#44855 — an app's action on the record waits while the page holds
 * unsaved changes or a save is under way: it would run on the record as it was.
 *
 * Pinned over the real page: the edit state's lines and fields (held once
 * changed, back after Cancel and after Save, still held after a refused save,
 * never held by a session with nothing changed), a `record:line_items` with
 * typed lines (held; leaving asks; Edit asks), and what the hold leaves alone
 * (an action that only opens an address, the host's own Edit).
 */
describe('RecordDetailView.unsavedActions-44855', () => {
  restoreAfterBlock();

  const PARENT = 'order_44855';
  const CHILD = 'order_line_44855';
  const RECORD_ID = 'o-1';
  const HELD = 'Unsaved changes';

  const objects = [
    {
      name: PARENT,
      label: 'Order',
      pluralLabel: 'Orders',
      fields: {
        id: { type: 'text', label: 'Id', group: 'basic' },
        name: { type: 'text', label: 'Name', group: 'basic' },
        summary: { type: 'text', label: 'Summary', group: 'basic' },
      },
      fieldGroups: [
        { key: 'basic', label: 'Basic' },
        { key: 'lines', label: 'Lines', relatedList: CHILD },
      ],
      actions: [
        { name: 'submit_order', label: 'Submit', type: 'api', target: '/api/v1/orders/submit', locations: ['record_page'] },
        { name: 'open_help', label: 'Help page', type: 'url', target: '/apps/demo/help', locations: ['record_page'] },
      ],
    },
    {
      name: CHILD,
      label: 'Line',
      pluralLabel: 'Lines',
      fields: {
        id: { type: 'text', label: 'Id' },
        product: { type: 'text', label: 'Product' },
        quantity: { type: 'number', label: 'Quantity' },
        order: { type: 'master_detail', reference: PARENT, label: 'Order' },
      },
    },
  ];

  /** An app's own page, with a line-items panel and no edit state of its own. */
  const LINE_ITEMS_PAGE = {
    name: 'order_page_44855',
    label: 'Order',
    type: 'record',
    object: PARENT,
    isDefault: true,
    regions: [
      { name: 'header', components: [{ type: 'page:header', properties: { title: '{name}', actions: ['submit_order', 'open_help'] } }] },
      {
        name: 'main',
        components: [{
          type: 'record:line_items',
          properties: {
            childObject: CHILD,
            relationshipField: 'order',
            columns: [{ name: 'product', label: 'Product', type: 'text' }, { name: 'quantity', label: 'Quantity', type: 'number' }],
          },
        }],
      },
    ],
  };

  /** An app's own page with a form in it (objectstack#48469). */
  const formPage = (block: Record<string, unknown>) => ({
    ...LINE_ITEMS_PAGE,
    name: 'order_form_page_44855',
    regions: [LINE_ITEMS_PAGE.regions[0], { name: 'main', components: [block] }],
  });
  const editForm = (properties: Record<string, unknown> = {}) => formPage({
    type: 'object-form',
    properties: { objectName: PARENT, mode: 'edit', recordId: RECORD_ID, fields: ['name', 'summary'], ...properties },
  });

  const at = { current: '' };
  function AddressProbe() {
    at.current = useLocation().pathname;
    return null;
  }
  /** What the ⌘K palette and the page's shortcuts read (objectstack#43809). */
  let published: ReturnType<typeof useDrawnActions> = [];
  function CommandsProbe() {
    const actions = useDrawnActions(useTopRecordScope(true)?.actions);
    React.useEffect(() => { published = actions; });
    return null;
  }

  function renderPage(pages: unknown[] = []) {
    const metadata = {
      objects, pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async (type: string) => (type === 'page' ? pages : []),
      // The authored header reads its actions' definitions here, by name.
      getItem: async (type: string, name: string) => (type === 'object' ? objects.find((o) => o.name === name) ?? null : null),
      getItemsByType: (type: string) => (type === 'page' ? pages : []),
    } as never;
    const dataSource = {
      find: vi.fn(async (o: string) => {
        const data = o === CHILD
          ? [{ id: 'l1', product: 'Anvil', quantity: 1, order: RECORD_ID }, { id: 'l2', product: 'Bolt', quantity: 2, order: RECORD_ID }]
          : [];
        return { data, total: data.length };
      }),
      create: vi.fn(async (_o: string, row: unknown) => row),
      findOne: vi.fn(async (_o: string, id: string) => ({ id, name: `Order ${id}`, summary: 'First' })),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      getObjectSchema: vi.fn(async (o: string) => objects.find((d) => d.name === o) ?? null),
      batchTransaction: vi.fn(async (ops: unknown[]) => ({ results: ops.map(() => ({})) })),
    };
    const onEdit = vi.fn();
    const view = render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/demo/${PARENT}/record/${RECORD_ID}`]}>
          <AddressProbe />
          <MetadataCtx.Provider value={metadata}>
            <SchemaRendererProvider dataSource={dataSource as never}>
              <NavigationProvider>
                <CommandsProbe />
                <Link to="/apps/demo/other">Other page</Link>
                <Routes>
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId"
                    element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={onEdit} />}
                  />
                  <Route path="*" element={null} />
                </Routes>
              </NavigationProvider>
            </SchemaRendererProvider>
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    return { ...view, dataSource, onEdit };
  }

  const button = (label: string) =>
    (Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined) ?? null;
  const lines = () => document.querySelector(`[data-body-table-editor="${CHILD}.order"]`) as HTMLElement | null;
  const cells = (label: string, scope: ParentNode = document) =>
    Array.from(scope.querySelectorAll(`input[aria-label="${label}"]`)) as HTMLInputElement[];
  const submitted = () =>
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(`/actions/${PARENT}/submit_order`)).length;

  async function openEditState() {
    await waitFor(() => expect(button('Submit')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(document.querySelector('[data-record-column="details"]')?.textContent).toContain('Lines'), { timeout: 5000 });
    fireEvent.click(button('Edit')!);
    await waitFor(() => expect(cells('Quantity', lines()!).length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
  }
  const changeLine = (value: string) => fireEvent.change(cells('Quantity', lines()!)[0], { target: { value } });

  async function openLineItems() {
    const view = renderPage([LINE_ITEMS_PAGE]);
    await waitFor(() => expect(cells('Quantity').length).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    await waitFor(() => expect(button('Submit')).not.toBeNull(), { timeout: 5000 });
    return view;
  }
  const typeLine = (value: string) => fireEvent.change(cells('Quantity')[0], { target: { value } });

  beforeEach(() => {
    cleanup();
    published = [];
    window.localStorage.clear();
    RelatedCountStore._reset();
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    vi.stubGlobal('confirm', vi.fn(() => false));
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
      return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 800, width: 1440, height: 800, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a changed line holds the header action and says why; Cancel gives it back', async () => {
    renderPage();
    await openEditState();
    // CONTROL: a session with nothing changed holds nothing.
    expect(button('Submit')!.disabled).toBe(false);

    changeLine('5');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    expect(button('Submit')).toHaveAccessibleDescription(HELD);
    fireEvent.click(button('Submit')!);
    expect(submitted()).toBe(0);
    // The palette and the shortcuts read the same verdict.
    await waitFor(() => expect(published.find((a) => a.label === 'Submit')).toMatchObject({ disabled: true, disabledReason: HELD }));
    // The host's own Save and Cancel, and an action that only opens a page, stay.
    expect(button('Save')!.disabled).toBe(false);
    expect(button('Help page')!.disabled).toBe(false);

    fireEvent.click(button('Cancel')!);
    await waitFor(() => expect(button('Edit')).not.toBeNull());
    expect(button('Submit')!.disabled).toBe(false);
    await act(async () => { fireEvent.click(button('Submit')!); });
    await waitFor(() => expect(submitted()).toBe(1));
  });

  it('a changed field holds it too; while the save is under way it says so, and it is back once saved', async () => {
    const { dataSource } = renderPage();
    await openEditState();
    const summary = (Array.from(document.querySelectorAll('[data-record-column="details"] input')) as HTMLInputElement[]).find((i) => i.value === 'First')!;
    fireEvent.change(summary, { target: { value: 'Second' } });
    await waitFor(() => expect(button('Submit')).toHaveAccessibleDescription(HELD));

    let land = () => {};
    dataSource.batchTransaction.mockImplementationOnce((ops: unknown[]) => new Promise((resolve) => {
      land = () => resolve({ results: ops.map(() => ({})) });
    }));
    changeLine('5');
    await act(async () => { fireEvent.click(button('Save')!); });
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    expect(button('Submit')!.disabled).toBe(true);
    expect(button('Submit')).toHaveAccessibleDescription('Saving…');
    await act(async () => { land(); });
    await waitFor(() => expect(button('Edit')).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
  });

  it('the edit state is one edit: the page is read after an assistant\'s turn only once it ends (objectstack#44608)', async () => {
    const { dataSource } = renderPage();
    await openEditState();
    changeLine('5');
    dataSource.findOne.mockImplementation(async (_o: string, id: string) => ({ id, name: `Order ${id}`, summary: 'From the assistant' }));
    const reads = dataSource.findOne.mock.calls.length;
    await act(async () => announceActionWrite({ reread: true }));
    expect(dataSource.findOne.mock.calls.length).toBe(reads);
    expect(cells('Quantity', lines()!)[0].value).toBe('5');
    fireEvent.click(button('Cancel')!);
    await waitFor(() => expect(document.querySelector('[data-record-column="details"]')?.textContent).toContain('From the assistant'));
  });

  it('typed lines of a `record:line_items` hold that read too, until they are saved (objectstack#44608)', async () => {
    const { dataSource } = await openLineItems();
    typeLine('5');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    dataSource.findOne.mockImplementation(async (_o: string, id: string) => ({ id, name: 'From the assistant', summary: 'First' }));
    const reads = dataSource.findOne.mock.calls.length;
    await act(async () => announceActionWrite({ reread: true }));
    expect(dataSource.findOne.mock.calls.length).toBe(reads);
    expect(cells('Quantity')[0].value).toBe('5');
    await act(async () => { fireEvent.click(button('Save')!); });
    await screen.findByText('From the assistant');
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
  });

  it('a refused save keeps it held', async () => {
    const { dataSource } = renderPage();
    await openEditState();
    dataSource.batchTransaction.mockRejectedValueOnce(new Error('No stock'));
    changeLine('5');
    await act(async () => { fireEvent.click(button('Save')!); });
    await waitFor(() => expect(document.querySelector('[data-record-edit-error]')?.textContent).toContain('No stock'));
    expect(button('Submit')!.disabled).toBe(true);
    expect(button('Submit')).toHaveAccessibleDescription(HELD);
  });

  it('typed lines of a `record:line_items` hold the header action until they are saved', async () => {
    const { dataSource } = await openLineItems();
    expect(button('Submit')!.disabled).toBe(false);
    typeLine('5');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    expect(button('Submit')).toHaveAccessibleDescription(HELD);
    expect(button('Edit')!.disabled).toBe(false);

    await act(async () => { fireEvent.click(button('Save')!); });
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false), { timeout: 5000 });
  });

  it('leaving a `record:line_items` with typed lines asks, by a link and by an action that opens a page', async () => {
    await openLineItems();
    typeLine('5');
    const here = at.current;
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.confirm).toHaveBeenLastCalledWith('You have unsaved changes. Are you sure you want to leave?');
    await act(async () => { fireEvent.click(button('Help page')!); });
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(at.current).toBe(here);
    expect(cells('Quantity')[0].value).toBe('5');

    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
    await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
  });

  it('CONTROL — a `record:line_items` nobody typed in leaves without asking', async () => {
    await openLineItems();
    fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
    await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('Edit over typed lines asks first: keep editing keeps them, Discard drops them and opens the form', async () => {
    const { onEdit } = await openLineItems();
    typeLine('5');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    fireEvent.click(button('Edit')!);
    await screen.findByRole('alertdialog');
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.click(button('Keep editing')!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(cells('Quantity')[0].value).toBe('5');
    expect(onEdit).not.toHaveBeenCalled();

    fireEvent.click(button('Edit')!);
    await screen.findByRole('alertdialog');
    fireEvent.click(button('Discard')!);
    await waitFor(() => expect(onEdit).toHaveBeenCalledTimes(1));
    expect(cells('Quantity')[0].value).toBe('1');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
  });

  // objectstack#48469 — a form block placed on the record page.
  const typed = () => document.querySelector('input[name="summary"]') as HTMLInputElement | null;
  async function openForm(page: unknown) {
    const view = renderPage([page]);
    await waitFor(() => expect(typed()).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(button('Submit')).not.toBeNull(), { timeout: 5000 });
    return view;
  }
  const typeSummary = (value: string) => fireEvent.change(typed()!, { target: { value } });
  const leave = () => fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
  const section = (name: string, field: string) => ({ name, label: name, fields: [field] });

  it.each([
    ['plain', editForm()],
    ['tabbed', editForm({ formType: 'tabbed', sections: [section('One', 'summary'), section('Two', 'name')] })],
    ['wizard', editForm({ formType: 'wizard', sections: [section('One', 'summary'), section('Two', 'name')] })],
    ['with lines', editForm({ subforms: [{ childObject: CHILD, relationshipField: 'order' }] })],
    ['object-master-detail-form', formPage({
      type: 'object-master-detail-form',
      properties: { objectName: PARENT, mode: 'edit', recordId: RECORD_ID, fields: ['name', 'summary'], details: [{ childObject: CHILD, relationshipField: 'order' }] },
    })],
  ])('a form on the page (%s): leaving asks once something is typed, and the header action waits', async (_kind, page) => {
    await openForm(page);
    await waitFor(() => expect(typed()!.value).toBe('First'));
    expect(button('Submit')!.disabled).toBe(false);
    const here = at.current;

    typeSummary('Second');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    expect(button('Submit')).toHaveAccessibleDescription(HELD);
    leave();
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.confirm).toHaveBeenLastCalledWith('You have unsaved changes. Are you sure you want to leave?');
    expect(at.current).toBe(here);
    expect(typed()!.value).toBe('Second');

    // What was typed is typed back: nothing is left to lose.
    typeSummary('First');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
    leave();
    await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  it('a form on the page: the action says "Saving…" during the save, and a refused save still asks', async () => {
    const { dataSource } = await openForm(editForm());
    typeSummary('Second');
    await waitFor(() => expect(button('Submit')).toHaveAccessibleDescription(HELD));
    let refuse = () => {};
    dataSource.update.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => reject(new Error('No')); }));
    await act(async () => { fireEvent.click(button('Update')!); });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(button('Submit')).toHaveAccessibleDescription('Saving…');
    await act(async () => { refuse(); });
    await waitFor(() => expect(button('Submit')).toHaveAccessibleDescription(HELD));
    leave();
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  it.each(['Update', 'Cancel'])('a form on the page: %s ends the question', async (press) => {
    const { dataSource } = await openForm(editForm());
    typeSummary('Second');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    await act(async () => { fireEvent.click(button(press)!); });
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
    expect(dataSource.update).toHaveBeenCalledTimes(press === 'Update' ? 1 : 0);
    leave();
    await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('Edit over a typed form on the page asks first, and Discard drops what was typed', async () => {
    const { onEdit } = await openForm(editForm());
    typeSummary('Second');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    fireEvent.click(button('Edit')!);
    await screen.findByRole('alertdialog');
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.click(button('Discard')!);
    await waitFor(() => expect(onEdit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(typed()?.value).toBe('First'));
    expect(button('Submit')!.disabled).toBe(false);
  });
});

// ── RecordDetailView.assistantTurn-44608 ────────────────────────────────────

/**
 * objectstack#44608 — the assistant beside the page changes the record: the
 * page shows the new value once the turn is over, a turn that changed nothing
 * moves nothing, and an edit open at that moment stays as typed and asks before
 * it is saved over the change.
 *
 * Over a source that stamps `updated_at` and checks `If-Match`, and the
 * console's own bridge from its writes to the bus.
 */
describe('RecordDetailView.assistantTurn-44608', () => {
  restoreAfterBlock();

  const LEAD = 'lead_44608';
  const NOTE = 'lead_note_44608';
  type Row = Record<string, string>;
  const objects = [
    {
      name: LEAD,
      label: 'Lead',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        company: { type: 'text', label: 'Company' },
        phone: { type: 'text', label: 'Phone' },
        updated_at: { type: 'datetime', label: 'Updated' },
      },
      relatedLists: [{ list: NOTE, columns: ['name'] }],
    },
    {
      name: NOTE,
      label: 'Note',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        [LEAD]: { type: 'master_detail', reference: LEAD, label: 'Lead' },
      },
    },
  ];
  const metadata = {
    objects, pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;

  function source() {
    let clock = 0;
    const stamp = () => `2026-12-01T00:00:${String(++clock).padStart(2, '0')}.000Z`;
    let stored: Row | null = { id: 'L-1', name: 'Marie', company: 'Old Company', phone: '555-0100', updated_at: stamp() };
    const saves: { changes: Row; status: number }[] = [];
    const listeners = new Set<(event: unknown) => void>();
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      findOne: vi.fn(async (object: string): Promise<Row | null> => (object === LEAD && stored ? { ...stored } : null)),
      create: vi.fn(async () => ({})),
      update: vi.fn(async (_object: string, id: string, changes: Row, options?: { ifMatch?: string }) => {
        const now = stored!;
        if (options?.ifMatch !== undefined && options.ifMatch !== now.updated_at) {
          saves.push({ changes, status: 409 });
          throw Object.assign(new Error('Record was modified by another user'), {
            name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', httpStatus: 409,
            currentVersion: now.updated_at, currentRecord: { ...now },
          });
        }
        stored = { ...now, ...changes, updated_at: stamp() };
        saves.push({ changes, status: 200 });
        for (const hear of [...listeners]) hear({ type: 'update', resource: LEAD, id, record: { ...stored } });
        return { ...stored };
      }),
      delete: vi.fn(async () => ({})),
      getObjectSchema: async (name: string) => objects.find((o) => o.name === name),
      onMutation: (hear: (event: unknown) => void) => {
        listeners.add(hear);
        return () => { listeners.delete(hear); };
      },
    };
    return {
      dataSource, saves,
      value: (field: string) => stored?.[field],
      /** What the assistant writes during its turn; `null` deletes the record. */
      assistant: (changes: Row | null) => { stored = changes && { ...stored!, ...changes, updated_at: stamp() }; },
      recordReads: () => dataSource.findOne.mock.calls.filter(([object]) => object === LEAD).length,
    };
  }
  type Source = ReturnType<typeof source>;

  function Host({ s }: { s: Source }) {
    useMutationInvalidationBridge(s.dataSource as never);
    return <RecordDetailView dataSource={s.dataSource} objects={objects} onEdit={vi.fn()} />;
  }
  const rowOf = (field: string) => document.querySelector<HTMLElement>(`[data-detail-field="${field}"]`)!;
  async function open(s: Source) {
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata}>
          <MemoryRouter initialEntries={[`/apps/crm/${LEAD}/record/L-1`]}>
            <Routes>
              <Route path="/apps/:appName/:objectName/record/:recordId" element={<Host s={s} />} />
            </Routes>
          </MemoryRouter>
        </MetadataCtx.Provider>
      </I18nProvider>,
    );
    await waitFor(() => expect(rowOf('company')).toHaveTextContent('Old Company'), { timeout: 5000 });
    await waitFor(() => expect(rowOf('company').querySelector('[title="Click to edit"]')).not.toBeNull());
  }
  const turnOver = () => act(async () => announceActionWrite({ reread: true }));
  const shows = (field: string, value: string) => waitFor(() => expect(rowOf(field)).toHaveTextContent(value));
  const layer = (field: string) => document.querySelector<HTMLElement>(`[data-field-in-place-editor="${field}"]`);
  const editor = (field: string) => layer(field)?.querySelector('input') ?? null;
  async function type(field: string, text: string) {
    fireEvent.click(rowOf(field).querySelector('[title="Click to edit"]')!);
    await waitFor(() => expect(editor(field)).not.toBeNull());
    fireEvent.change(editor(field)!, { target: { value: text } });
  }
  const enter = (field: string) => act(async () => { fireEvent.keyDown(editor(field)!, { key: 'Enter' }); });
  const asked = () => waitFor(() => expect(screen.getByRole('alertdialog')).toHaveTextContent('This record was modified by someone else'));

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });
  beforeEach(() => {
    __clearRecordEditableCache();
    __resetRecordApprovalsStore();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ allowed: true, data: [] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the new value once the turn is over, reading the record once and telling its list', async () => {
    const s = source();
    await open(s);
    const records = s.recordReads();
    const told: string[] = [];
    const stop = subscribeDataChanges((change) => told.push(change.objectName));
    s.assistant({ company: 'New Company' });
    await turnOver();
    await shows('company', 'New Company');
    await waitFor(() => expect(told).toEqual([LEAD, NOTE]));
    stop();
    expect(s.recordReads()).toBe(records + 1);
  });

  it('moves nothing after a turn that changed nothing, for one read', async () => {
    const s = source();
    await open(s);
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- what opening the page still draws must be over before silence is measured
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    const [records, lists, others] = [s.recordReads(), s.dataSource.find.mock.calls.length, vi.mocked(fetch).mock.calls.length];
    const moves: MutationRecord[] = [];
    const watch = new MutationObserver((seen) => moves.push(...seen));
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    await turnOver();
    await waitFor(() => expect(s.recordReads()).toBe(records + 1));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- nothing may happen after the read, and no condition says so
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    watch.disconnect();
    expect(moves).toEqual([]);
    expect(s.recordReads()).toBe(records + 1);
    expect(s.dataSource.find.mock.calls.length).toBe(lists);
    expect(vi.mocked(fetch).mock.calls.length).toBe(others);
  });

  it('reads nothing in a hidden tab, and once when the reader is back', async () => {
    const s = source();
    await open(s);
    const records = s.recordReads();
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    s.assistant({ company: 'New Company' });
    await turnOver();
    await turnOver();
    expect(s.recordReads()).toBe(records);
    seen.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await shows('company', 'New Company');
    expect(s.recordReads()).toBe(records + 1);
  });

  it('says so when the assistant deleted the record, and keeps the page when the read fails', async () => {
    const s = source();
    await open(s);
    const records = s.recordReads();
    s.dataSource.findOne.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await turnOver();
    await waitFor(() => expect(s.recordReads()).toBe(records + 1));
    await act(async () => {});
    expect(rowOf('company')).toHaveTextContent('Old Company');
    s.assistant(null);
    await turnOver();
    expect(await screen.findByText('Record not found')).toBeInTheDocument();
    expect(rowOf('company')).toBeNull();
  });

  it('keeps an open field edit as typed, asks before it is saved over the change, and shows what was saved', async () => {
    const s = source();
    await open(s);
    await type('company', 'My draft');
    const records = s.recordReads();
    s.assistant({ company: 'New Company' });
    await turnOver();
    expect(editor('company')).toHaveValue('My draft');
    expect(s.recordReads()).toBe(records);
    await enter('company');
    await asked();
    expect(s.saves).toEqual([{ changes: { company: 'My draft' }, status: 409 }]);
    expect(s.value('company')).toBe('New Company');
    expect(s.recordReads()).toBe(records);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Overwrite anyway' })); });
    await waitFor(() => expect(layer('company')).toBeNull());
    expect(s.value('company')).toBe('My draft');
    await shows('company', 'My draft');
  });

  it('asks as well when the assistant changed another field of the record', async () => {
    const s = source();
    await open(s);
    await type('company', 'My draft');
    s.assistant({ phone: '555-0199' });
    await turnOver();
    await enter('company');
    await asked();
    expect(s.value('company')).toBe('Old Company');
  });

  it('reads the change once the edit is given up', async () => {
    const s = source();
    await open(s);
    await type('company', 'My draft');
    s.assistant({ company: 'New Company' });
    await turnOver();
    await act(async () => { fireEvent.keyDown(editor('company')!, { key: 'Escape' }); });
    await waitFor(() => expect(layer('company')).toBeNull());
    await shows('company', 'New Company');
    expect(s.saves).toEqual([]);
  });

  it('leaves alone an edit that opened while the turn was being read', async () => {
    const s = source();
    await open(s);
    const records = s.recordReads();
    s.assistant({ company: 'New Company' });
    let answer = () => {};
    s.dataSource.findOne.mockImplementationOnce(() => new Promise((done) => {
      answer = () => done({ id: 'L-1', name: 'Marie', company: 'New Company', phone: '555-0100', updated_at: s.value('updated_at')! });
    }));
    await turnOver();
    await waitFor(() => expect(s.recordReads()).toBe(records + 1));
    await type('company', 'My draft');
    await act(async () => answer());
    expect(editor('company')).toHaveValue('My draft');
    await enter('company');
    await asked();
    expect(s.value('company')).toBe('New Company');
  });

  it('asks too when something else on the page made it read the record under the edit, as a list beside it does', async () => {
    const s = source();
    await open(s);
    await type('company', 'My draft');
    s.assistant({ company: 'New Company', phone: '555-0199' });
    await act(async () => notifyDataChanged({ objectName: LEAD, recordId: 'L-1' }));
    await shows('phone', '555-0199');
    expect(editor('company')).toHaveValue('My draft');
    await enter('company');
    await asked();
    expect(s.value('company')).toBe('New Company');
  });

  it('CONTROL: asks nothing about the reader\'s own save of the field before', async () => {
    const s = source();
    await open(s);
    await type('company', 'My company');
    let land = () => {};
    const save = s.dataSource.update.getMockImplementation()!;
    s.dataSource.update.mockImplementationOnce(async (...args) => {
      await new Promise<void>((done) => { land = done; });
      return save(...args);
    });
    await enter('company');
    // The next field opens while that save is on its way.
    await type('phone', '555-0111');
    const records = s.recordReads();
    await act(async () => land());
    await waitFor(() => expect(s.recordReads()).toBeGreaterThan(records));
    await shows('company', 'My company');
    await enter('phone');
    await waitFor(() => expect(s.saves).toHaveLength(2));
    await waitFor(() => expect(layer('phone')).toBeNull());
    expect(s.saves).toEqual([
      { changes: { company: 'My company' }, status: 200 },
      { changes: { phone: '555-0111' }, status: 200 },
    ]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await shows('company', 'My company');
    await shows('phone', '555-0111');
  });
});

// ── RecordDetailView.assistantTurnRelated-45359 ─────────────────────────────

/**
 * objectstack#45359 — the assistant's turn changes a related record and not the
 * one on screen: each part of the page that shows related records shows the
 * change, and nothing that did not change is read again.
 *
 * Over a source that answers the page's one request (`getRecordPage`) from the
 * same rows as `find`, and a page that draws one part of each kind: a related
 * list, the badge of a list in a closed tab, a reference rail and a line grid.
 */
describe('RecordDetailView.assistantTurnRelated-45359', () => {
  restoreAfterBlock();

  const ACCOUNT = 'account_45359';
  const CONTACT = 'contact_45359';
  const DEAL = 'deal_45359';
  const VISIT = 'visit_45359';
  const LINE = 'line_45359';
  type Row = Record<string, unknown> & { id: string };
  const child = (name: string, label: string) => ({
    name, label, pluralLabel: `${label}s`, nameField: 'name',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      email: { type: 'text', label: 'Email' },
      account: { type: 'lookup', reference: ACCOUNT, label: 'Account' },
    },
  });
  const objects = [
    { name: ACCOUNT, label: 'Account', fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } } },
    child(CONTACT, 'Contact'), child(DEAL, 'Deal'), child(VISIT, 'Visit'), child(LINE, 'Line'),
  ];
  const list = (objectName: string, more: Record<string, unknown> = {}) => ({
    type: 'record:related_list',
    properties: { objectName, relationshipField: 'account', columns: ['name', 'email'], ...more },
  });
  const pageWith = (closedList = list(DEAL)) => ({
    name: 'account_45359_page', type: 'record', object: ACCOUNT, kind: 'full', template: 'default', isDefault: true,
    regions: [{
      name: 'main', width: 'full',
      components: [
        { type: 'page:header' },
        list(CONTACT),
        { type: 'record:reference_rail', properties: { entries: [{ objectName: VISIT, relationshipField: 'account', limit: 2 }] } },
        { type: 'record:line_items', properties: { childObject: LINE, relationshipField: 'account', columns: [{ name: 'name', label: 'Line name', type: 'text' }] } },
        {
          type: 'page:tabs',
          properties: { items: [
            { value: 'notes', label: 'Notes', children: [] },
            { value: 'deals', label: 'Deals', children: [closedList] },
          ] },
        },
      ],
    }],
  });

  function source({ pageRequest = true } = {}) {
    const row = (id: string, name: string): Row => ({ id, name, email: `${id}@example.com`, account: 'A-1' });
    const account: Row = { id: 'A-1', name: 'Northwind' };
    const tables: Record<string, Row[]> = {
      [CONTACT]: [row('c1', 'Ada'), row('c2', 'Alan')],
      [DEAL]: [row('d1', 'Renewal')],
      [VISIT]: [row('v1', 'Kick-off'), row('v2', 'Review')],
      [LINE]: [row('l1', 'Anvil')],
    };
    const asked: string[] = [];
    const down = new Set<string>();
    const answer = (object: string, top?: number, skip = 0) => {
      const rows = tables[object] ?? [];
      return { rows: rows.slice(skip, top === undefined ? undefined : skip + top).map((r) => ({ ...r })), total: rows.length };
    };
    const dataSource = {
      find: vi.fn(async (object: string, params?: { $top?: number; $skip?: number; $select?: string[] }) => {
        asked.push(object);
        if (down.has(object)) throw Object.assign(new Error('Server error'), { status: 500 });
        const { rows, total } = answer(object, params?.$top, params?.$skip);
        const kept = params?.$select;
        return { data: kept ? rows.map((r) => Object.fromEntries(kept.map((k) => [k, r[k]]))) : rows, total };
      }),
      findOne: vi.fn(async (object: string) => { asked.push(object); return object === ACCOUNT ? { ...account } : null; }),
      create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})),
      getObjectSchema: async (name: string) => objects.find((o) => o.name === name),
      ...(pageRequest ? {
        getRecordPage: vi.fn(async (_object: string, _id: string, request: { related?: { object: string; top: number }[] }) => {
          asked.push('page');
          return {
            record: { ...account },
            related: (request.related ?? []).map((r) => {
              if (down.has(r.object)) return { object: r.object, error: { status: 500, code: 'INTERNAL', message: 'Server error' } };
              const { rows, total } = answer(r.object, r.top);
              return { object: r.object, records: rows, total };
            }),
          };
        }),
      } : {}),
    };
    return { dataSource, tables, account, asked, down, row };
  }
  type Source = ReturnType<typeof source>;

  async function mount(s: Source, page = pageWith()) {
    const metadata = {
      objects, pages: [page], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async (type: string) => (type === 'page' ? [page] : []), getItem: async () => null,
      getItemsByType: (type: string) => (type === 'page' ? [page] : []),
    } as never;
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata}>
          <SchemaRendererProvider dataSource={s.dataSource as never}>
            <MemoryRouter initialEntries={[`/apps/crm/${ACCOUNT}/record/A-1`]}>
              <Routes>
                <Route
                  path="/apps/:appName/:objectName/record/:recordId"
                  element={<RecordDetailView dataSource={s.dataSource as never} objects={objects as never} onEdit={vi.fn()} />}
                />
              </Routes>
            </MemoryRouter>
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
      </I18nProvider>,
    );
  }
  async function open(s: Source, page?: ReturnType<typeof pageWith>) {
    await mount(s, page);
    await screen.findByText('Ada', undefined, { timeout: 5000 });
    await screen.findByText('Kick-off');
    await waitFor(() => expect(lineNames()).toEqual(['Anvil']));
    await waitFor(() => expect(dealBadge()).toBe('Deals1'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- what opening the page still reads must be over before the turn's reads are counted
    await act(async () => { await new Promise((done) => setTimeout(done, 60)); });
    s.asked.length = 0;
  }
  const lineNames = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label="Line name"]'), (i) => i.value).filter(Boolean);
  const dealBadge = () => screen.getByRole('tab', { name: /Deals/ }).textContent;
  const turnOver = () => act(async () => announceActionWrite({ reread: true }));
  const quietTurnOver = async () => {
    await turnOver();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- nothing may happen after the turn, and no condition says so
    await act(async () => { await new Promise((done) => setTimeout(done, 60)); });
  };

  beforeEach(() => {
    RelatedCountStore._reset();
    __clearRecordEditableCache();
    __resetRecordApprovalsStore();
    // Every part counts as in view, so each has read before the turn.
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ allowed: true, data: [] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a related list shows the added, the changed and the removed record, and reads nothing of the other lists', async () => {
    const s = source();
    await open(s);
    s.tables[CONTACT] = [{ ...s.tables[CONTACT][1], email: 'alan.new@example.com' }, s.row('c3', 'Grace')];
    await turnOver();
    expect(await screen.findByText('Grace')).toBeInTheDocument();
    expect(screen.getByText('alan.new@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Ada')).toBeNull();
    expect(s.asked[0]).toBe('page');
    expect(s.asked).toContain(CONTACT);
    expect(s.asked).not.toContain(VISIT);
    expect(s.asked).not.toContain(DEAL);
  });

  it('the badge of a list in a closed tab shows the new number, from the page\'s one request', async () => {
    const s = source();
    await open(s);
    s.tables[DEAL].push(s.row('d2', 'Expansion'));
    await turnOver();
    await waitFor(() => expect(dealBadge()).toBe('Deals2'));
    await waitFor(() => expect(s.asked).toEqual(['page', LINE]));
  });

  it('a reference rail shows the changed record', async () => {
    const s = source();
    await open(s);
    s.tables[VISIT][0] = { ...s.tables[VISIT][0], name: 'Kick-off moved' };
    await turnOver();
    expect(await screen.findByText('Kick-off moved')).toBeInTheDocument();
    expect(s.asked).not.toContain(CONTACT);
  });

  it('a line grid shows the added line', async () => {
    const s = source();
    await open(s);
    s.tables[LINE].push(s.row('l2', 'Bolt'));
    await turnOver();
    await waitFor(() => expect(lineNames()).toEqual(['Anvil', 'Bolt']));
    expect(s.asked).not.toContain(CONTACT);
  });

  it('moves nothing after a turn that changed nothing, also once a list has read itself again', async () => {
    const s = source();
    await open(s);
    const moves: MutationRecord[] = [];
    const watch = new MutationObserver((seen) => moves.push(...seen));
    const quietTurn = async () => {
      s.asked.length = 0;
      watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      await quietTurnOver();
      watch.disconnect();
      expect(moves).toEqual([]);
      // The line grid alone asks for itself: the page's request holds no line grid.
      expect(s.asked).toEqual(['page', LINE]);
    };
    await quietTurn();
    // The list's own read asks only its columns, the page's request whole records.
    s.tables[CONTACT].push(s.row('c3', 'Grace'));
    s.tables[VISIT].push(s.row('v3', 'Third'));
    await quietTurnOver();
    expect(screen.getByText('Grace')).toBeInTheDocument();
    await quietTurn();
  });

  it('shows the change as well over a source without the page request, each part asking for itself', async () => {
    const s = source({ pageRequest: false });
    await open(s);
    s.tables[CONTACT].push(s.row('c3', 'Grace'));
    s.tables[VISIT][1] = { ...s.tables[VISIT][1], name: 'Review done' };
    await turnOver();
    expect(await screen.findByText('Grace')).toBeInTheDocument();
    expect(await screen.findByText('Review done')).toBeInTheDocument();
  });

  it('the badge of a closed list the page request cannot name is counted again, and no other list is (objectstack#45464)', async () => {
    const s = source();
    await open(s, pageWith(list(DEAL, { filter: [{ field: 'owner', operator: 'equals', value: '{current_user_id}' }] })));
    s.tables[DEAL].push(s.row('d2', 'Expansion'));
    await turnOver();
    await waitFor(() => expect(dealBadge()).toBe('Deals2'));
    expect(s.asked.slice().sort()).toEqual([DEAL, LINE, 'page'].sort());
    s.asked.length = 0;
    await quietTurnOver();
    expect(dealBadge()).toBe('Deals2');
    expect(s.asked.slice().sort()).toEqual([DEAL, LINE, 'page'].sort());
  });

  it.each([
    ['a related list', CONTACT, () => screen.findByText('Ada')],
    ['a reference rail', VISIT, () => screen.findByText('Kick-off')],
    ['a line grid', LINE, () => waitFor(() => expect(lineNames()).toEqual(['Anvil']))],
  ])('%s that failed to load is tried again, and the other parts are not (objectstack#45464)', async (_, object, shown) => {
    const s = source();
    s.down.add(object);
    await mount(s);
    await waitFor(() => expect(s.asked).toContain(object === LINE ? LINE : 'page'));
    if (object !== CONTACT) await screen.findByText('Ada', undefined, { timeout: 5000 });
    if (object !== VISIT) await screen.findByText('Kick-off', undefined, { timeout: 5000 });
    await quietTurnOver();
    await expect(shown()).rejects.toThrow();
    s.down.clear();
    s.asked.length = 0;
    await turnOver();
    await shown();
    // The record is read with a list that differs (objectui#12244), and the line grid asks for itself.
    expect(s.asked.filter((name) => ![object, 'page', LINE, ACCOUNT].includes(name))).toEqual([]);
  });

  it('keeps what it shows when the request fails', async () => {
    const s = source();
    await open(s);
    s.tables[CONTACT].push(s.row('c3', 'Grace'));
    s.dataSource.getRecordPage!.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await quietTurnOver();
    expect(screen.getByText('Ada')).toBeInTheDocument();
    expect(screen.queryByText('Grace')).toBeNull();
  });
});

// ── RecordDetailView.unsavedFourCases-45197 ─────────────────────────────────

/**
 * objectstack#45197 — the four places the unsaved-changes rule of
 * objectstack#44855 missed: moving the stage, a refused cell whose line is
 * then deleted, a link that asked twice, and a field edited in place.
 *
 * Pinned over a real authored page that carries all of them at once.
 */
describe('RecordDetailView.unsavedFourCases-45197', () => {
  restoreAfterBlock();

  const PARENT = 'order_45197';
  const CHILD = 'order_line_45197';
  const RECORD_ID = 'o-1';
  const HELD = 'Unsaved changes';

  const objects = [
    {
      name: PARENT,
      label: 'Order',
      pluralLabel: 'Orders',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        summary: { type: 'text', label: 'Summary' },
        stage: {
          type: 'select',
          label: 'Stage',
          options: [{ value: 'draft', label: 'Draft' }, { value: 'sent', label: 'Sent' }, { value: 'done', label: 'Done' }],
        },
      },
      actions: [
        { name: 'submit_order', label: 'Submit', type: 'api', target: '/api/v1/orders/submit', locations: ['record_page'] },
        { name: 'open_help', label: 'Help page', type: 'url', target: '/apps/demo/help', locations: ['record_page'] },
      ],
    },
    {
      name: CHILD,
      label: 'Line',
      pluralLabel: 'Lines',
      fields: {
        id: { type: 'text', label: 'Id' },
        product: { type: 'text', label: 'Product' },
        quantity: { type: 'number', label: 'Quantity' },
        order: { type: 'master_detail', reference: PARENT, label: 'Order' },
      },
    },
  ];

  const HEADER = { type: 'page:header', properties: { title: '{name}', actions: ['submit_order', 'open_help'] } };
  const DETAILS = { type: 'record:details', properties: { sections: [{ name: 'main', label: 'Main', fields: ['name', 'summary'] }] } };
  const PATH = { type: 'record:path', properties: { statusField: 'stage', allowStageChange: true } };
  const LINK = { type: 'a', href: '/apps/demo/help', children: [{ type: 'text', content: 'Read the help' }] };
  const LINE_ITEMS = {
    type: 'record:line_items',
    properties: {
      childObject: CHILD,
      relationshipField: 'order',
      columns: [{ name: 'product', label: 'Product', type: 'text' }, { name: 'quantity', label: 'Quantity', type: 'number' }],
    },
  };
  const GRID = {
    type: 'object-grid',
    objectName: CHILD,
    editable: true,
    columns: [{ field: 'product', label: 'Product', editable: false }, { field: 'quantity', label: 'Quantity', type: 'number' }],
    pagination: { pageSize: 50 },
  };
  const pageOf = (...components: unknown[]) => ({
    name: 'order_page_45197',
    label: 'Order',
    type: 'record',
    object: PARENT,
    isDefault: true,
    regions: [{ name: 'header', components: [HEADER] }, { name: 'main', components }],
  });

  const at = { current: '' };
  function AddressProbe() {
    at.current = useLocation().pathname;
    return null;
  }

  let lines: Array<Record<string, unknown> & { id: string }> = [];
  let hidden = new Set<string>();

  /** The authored page with these blocks, or with none of them the default record page. */
  async function openPage(...components: unknown[]) {
    const pages = components.length > 0 ? [pageOf(...components)] : [];
    const metadata = {
      objects, pages, loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async (type: string) => (type === 'page' ? pages : []),
      getItem: async (type: string, name: string) => (type === 'object' ? objects.find((o) => o.name === name) ?? null : null),
      getItemsByType: (type: string) => (type === 'page' ? pages : []),
    } as never;
    const stored: Record<string, unknown> = { id: RECORD_ID, name: 'Order o-1', summary: 'First', stage: 'draft' };
    const dataSource = {
      find: vi.fn(async (o: string) => {
        const data = o === CHILD ? lines.filter((l) => !hidden.has(l.id)).map((l) => ({ ...l })) : [];
        return { data, total: data.length, hasMore: false };
      }),
      findOne: vi.fn(async (o: string, id: string) => (o === CHILD ? lines.find((l) => l.id === id) ?? null : { ...stored })),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async (_o: string, _id: string, changes: Record<string, unknown>) => Object.assign(stored, changes)),
      delete: vi.fn(async () => ({})),
      getObjectSchema: vi.fn(async (o: string) => objects.find((d) => d.name === o) ?? null),
      batchTransaction: vi.fn(async (ops: unknown[]) => ({ results: ops.map(() => ({})) })),
    };
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/demo/${PARENT}/record/${RECORD_ID}`]}>
          <AddressProbe />
          <MetadataCtx.Provider value={metadata}>
            <SchemaRendererProvider dataSource={dataSource as never}>
              <NavigationProvider>
                <Link to="/apps/demo/other">Other page</Link>
                <Routes>
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId"
                    element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={vi.fn()} />}
                  />
                  <Route path="*" element={null} />
                </Routes>
              </NavigationProvider>
            </SchemaRendererProvider>
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    await waitFor(() => expect(button('Submit')).not.toBeNull(), { timeout: 5000 });
    return dataSource;
  }

  const button = (label: string) =>
    (Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined) ?? null;
  const otherPage = () => fireEvent.click(screen.getByRole('link', { name: 'Other page' }));

  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
    RelatedCountStore._reset();
    lines = [{ id: 'l1', product: 'Anvil', quantity: 1, order: RECORD_ID }, { id: 'l2', product: 'Bolt', quantity: 2, order: RECORD_ID }];
    hidden = new Set();
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    vi.stubGlobal('confirm', vi.fn(() => false));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Type in the first line of the `record:line_items`: an unsaved change of the page. */
  async function typeLine(value: string) {
    const quantity = () => document.querySelector<HTMLInputElement>('[data-testid="line-items"] input[aria-label="Quantity"]');
    await waitFor(() => expect(quantity()?.value).toBe('1'), { timeout: 5000 });
    fireEvent.change(quantity()!, { target: { value } });
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
  }
  const stage = (label: string) => screen.getAllByRole('button', { name: `Move to ${label}` })[0] as HTMLButtonElement;
  const stageTag = () => document.querySelector('[data-record-stage-menu]') as HTMLButtonElement;
  async function openStageMenu() {
    await act(async () => { fireEvent.keyDown(stageTag(), { key: 'Enter' }); });
    return screen.findByRole('menuitem', { name: /Sent/ });
  }
  const gridCell = (product: string) => {
    const row = Array.from(document.querySelectorAll('[data-object-grid-root] tbody tr')).find((r) => r.textContent?.includes(product));
    return row?.querySelector<HTMLElement>('td[data-cell-column="quantity"]') ?? null;
  };
  /** Commit a quantity in the grid's row of this product. */
  async function typeCell(product: string, value: string) {
    await waitFor(() => expect(gridCell(product)).not.toBeNull(), { timeout: 5000 });
    fireEvent.click(gridCell(product)!);
    fireEvent.doubleClick(gridCell(product)!);
    const input = await waitFor(() => {
      const found = gridCell(product)!.querySelector<HTMLInputElement>('[data-slot="cell-editor-overlay"] input');
      expect(found).toBeTruthy();
      return found!;
    });
    await act(async () => {});
    fireEvent.change(input, { target: { value } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
  }
  const readAgain = () => act(async () => { notifyDataChanged({ objectName: CHILD }); });
  /**
   * Open the Summary field: with `record:details` of an authored page it opens
   * the page's session, saved by its bar; on the default page it is edited in
   * place on its own, saved by Enter.
   */
  async function editSummary() {
    const value = () => document.querySelector<HTMLElement>('[data-detail-field="summary"]');
    await waitFor(() => expect(value()?.textContent).toContain('First'), { timeout: 5000 });
    const target = value()!.querySelector('[title="Double-click to edit"]');
    if (target) fireEvent.doubleClick(target);
    else fireEvent.click(within(value()!).getByText('First'));
    return waitFor(() => {
      const found = Array.from(document.querySelectorAll('input')).find((i) => i.value === 'First');
      expect(found).toBeTruthy();
      return found!;
    });
  }

  it('a stage waits for the unsaved lines and says why; saved, it moves again', async () => {
    const dataSource = await openPage(PATH, LINE_ITEMS);
    await waitFor(() => expect(stage('Sent').disabled).toBe(false));
    await typeLine('5');
    // The path: off, still drawn, with the reason the header's action gives.
    expect(stage('Sent').disabled).toBe(true);
    expect(stage('Sent')).toHaveAccessibleDescription(HELD);
    // Its compact form for a phone says it once, above the stages.
    const compact = document.querySelector('[data-record-path-compact]') as HTMLElement;
    fireEvent.click(compact.querySelector('[data-record-path-summary]')!);
    expect(within(compact).getByText(HELD)).toBeInTheDocument();
    expect(within(compact).getByRole('button', { name: 'Move to Sent' })).toHaveAccessibleDescription(HELD);
    // The header's tag: it opens, says why, and offers no stage.
    expect(stageTag()).toHaveAccessibleDescription(HELD);
    const item = await openStageMenu();
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(document.querySelector('[data-record-stage-menu-list] [data-stage-held-reason]')?.textContent).toBe(HELD);
    await act(async () => { fireEvent.click(item); });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(dataSource.update).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(button('Save')!); });
    await waitFor(() => expect(stage('Sent').disabled).toBe(false), { timeout: 5000 });
    expect(stage('Sent')).not.toHaveAccessibleDescription();
    fireEvent.click(stage('Sent'));
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual([PARENT, RECORD_ID, { stage: 'sent' }]);
  });

  it('a refused cell holds the page until its line is deleted, and goes on holding while the line is only filtered out', async () => {
    const dataSource = await openPage(GRID);
    dataSource.update.mockRejectedValueOnce(new Error('No stock'));
    await typeCell('Bolt', '5');
    await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
    await waitFor(() => expect(button('Submit')).toHaveAccessibleDescription(HELD));

    // CONTROL: a read that leaves the line out while it still exists.
    hidden.add('l2');
    await readAgain();
    await waitFor(() => expect(gridCell('Bolt')).toBeNull());
    await act(async () => {});
    expect(button('Submit')!.disabled).toBe(true);

    // The line is deleted, by whoever: the next read has it no longer.
    lines = lines.filter((l) => l.id !== 'l2');
    await readAgain();
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
    otherPage();
    await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
    expect(window.confirm).not.toHaveBeenCalled();
  });

  // Both spellings an authored page uses. The browser resolves the second one
  // against the page's own address, so the document stands on the record's.
  it.each(['/apps/demo/help', 'apps/demo/help'])('a link on the page (%s) asks once, and so does an action that opens an address', async (href) => {
    const address = window.location.href;
    window.history.replaceState(null, '', `/apps/demo/${PARENT}/record/${RECORD_ID}`);
    onTestFinished(() => window.history.replaceState(null, '', address));
    await openPage(LINE_ITEMS, { ...LINK, href });
    await typeLine('5');
    const here = at.current;
    await act(async () => { fireEvent.click(button('Help page')!); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Read the help' })); });
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(at.current).toBe(here);

    vi.mocked(window.confirm).mockReturnValue(true);
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Read the help' })); });
    await waitFor(() => expect(at.current).toBe('/apps/demo/help'));
    expect(window.confirm).toHaveBeenCalledTimes(3);
  });

  it('an action that opens an address asks once when it is agreed to', async () => {
    await openPage(LINE_ITEMS);
    await typeLine('5');
    vi.mocked(window.confirm).mockReturnValue(true);
    await act(async () => { fireEvent.click(button('Help page')!); });
    await waitFor(() => expect(at.current).toBe('/apps/demo/help'));
    expect(window.confirm).toHaveBeenCalledTimes(1);
  });

  describe.each([
    ['on the default page', [] as unknown[], { key: 'Enter' }],
    ['in the details of an authored page', [DETAILS], { key: 'Enter', ctrlKey: true }],
  ])('a field edited in place, %s', (_where, components, saveKey) => {
    it('counts: leaving asks and the actions wait, until Esc, the stored value or its save', async () => {
      const dataSource = await openPage(...components);
      const input = await editSummary();
      // CONTROL: an open editor nobody typed in holds nothing.
      expect(button('Submit')!.disabled).toBe(false);
      fireEvent.change(input, { target: { value: 'Second' } });
      await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
      const here = at.current;
      otherPage();
      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(window.confirm).toHaveBeenLastCalledWith('You have unsaved changes. Are you sure you want to leave?');
      expect(at.current).toBe(here);

      // Typed back to what is stored: no change.
      fireEvent.change(input, { target: { value: 'First' } });
      await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
      fireEvent.change(input, { target: { value: 'Second' } });
      await waitFor(() => expect(button('Submit')!.disabled).toBe(true));
      fireEvent.keyDown(input, { key: 'Escape' });
      await waitFor(() => expect(button('Submit')!.disabled).toBe(false));

      const again = await editSummary();
      fireEvent.change(again, { target: { value: 'Second' } });
      await act(async () => { fireEvent.keyDown(again, saveKey); });
      await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
      otherPage();
      await waitFor(() => expect(at.current).toBe('/apps/demo/other'));
      expect(window.confirm).toHaveBeenCalledTimes(1);
    });

    it('still asks after a refused save', async () => {
      const dataSource = await openPage(...components);
      const input = await editSummary();
      dataSource.update.mockRejectedValueOnce(new Error('No stock'));
      fireEvent.change(input, { target: { value: 'Second' } });
      await act(async () => { fireEvent.keyDown(input, saveKey); });
      await waitFor(() => expect(document.body.textContent).toContain('No stock'));
      const here = at.current;
      otherPage();
      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(at.current).toBe(here);
    });
  });
});

// ── RecordDetailView.borrowedFieldParam-45510 ───────────────────────────────

/**
 * objectstack#45510 — an action's param may borrow a field of an object the
 * page does not hold (`objectOverride`): the page's `objects` are the open
 * app's. The page asks the metadata store for that one object by name before
 * the dialog opens, so the param is the field's in every app. The store's whole
 * object list is never read for it.
 */
describe('RecordDetailView.borrowedFieldParam-45510', () => {
  restoreAfterBlock();

  const PLAN = 'plan_45510';
  const LINE = {
    name: 'line_45510',
    label: 'Line',
    fields: { tax_rate: { type: 'percent', label: 'Tax rate', min: 0, max: 100, scale: 2 } },
  };
  const REQUEST = {
    name: 'request_45510', label: 'Request', type: 'api', target: '/api/v1/request', locations: ['record_page'],
    params: [{ field: 'tax_rate', objectOverride: LINE.name }],
  };
  const PLAN_OBJECT = {
    name: PLAN, label: 'Plan',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
    actions: [REQUEST],
  };

  const askedByName = vi.fn();
  const readWholeList = vi.fn();

  async function openDialog({ held = [PLAN_OBJECT] as unknown[], stored }: { held?: unknown[]; stored: unknown }) {
    const metadata = {
      get objects() { readWholeList(); return []; },
      pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, getItemsByType: () => [],
      ensureType: async (type: string) => { if (type === 'object') readWholeList(); return []; },
      getItem: async (type: string, name: string) => {
        if (type !== 'object') return null;
        askedByName(name);
        return name === LINE.name ? stored : null;
      },
    } as never;
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MemoryRouter initialEntries={[`/apps/a/${PLAN}/record/P-1`]}>
          <MetadataCtx.Provider value={metadata}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={
                  <RecordDetailView
                    dataSource={{
                      find: vi.fn(async () => ({ data: [], total: 0 })),
                      findOne: vi.fn(async () => ({ id: 'P-1', name: 'Plan one' })),
                    } as never}
                    objects={held as never}
                    onEdit={() => {}}
                  />
                }
              />
            </Routes>
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getAllByText('Plan one').length).toBeGreaterThan(0));
    askedByName.mockClear();
    readWholeList.mockClear();
    const button = await screen.findByRole('button', { name: 'Request' });
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(paramDialog.state?.open).toBe(true));
    return paramDialog.state.params[0];
  }

  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });
  beforeEach(() => {
    paramDialog.state = null;
    RelatedCountStore._reset();
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('a field of an object the app does not list: the param is the field, its limits included', async () => {
    const param = await openDialog({ stored: LINE });
    expect(param).toMatchObject({ name: 'tax_rate', label: 'Tax rate', type: 'percent', min: 0, max: 100, scale: 2 });
    expect(param.unresolvedField).toBeUndefined();
    expect(askedByName.mock.calls).toEqual([[LINE.name]]);
    expect(readWholeList).not.toHaveBeenCalled();
  });

  it('an object the page holds is not asked for again', async () => {
    const param = await openDialog({ held: [PLAN_OBJECT, LINE], stored: null });
    expect(param).toMatchObject({ type: 'percent', max: 100 });
    expect(askedByName).not.toHaveBeenCalled();
  });

  it('CONTROL: an object the server does not serve is still refused by name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const param = await openDialog({ stored: null });
    expect(param.unresolvedField).toBe(`${LINE.name}.tax_rate`);
  });
});

// ── RecordDetailView.moreActionsWhileLoading-45476 ──────────────────────────

/**
 * The record header's `⋯` pressed before the page has all its answers
 * (objectstack#45476). The header draws before the record, the check of what
 * the reader may do with it, the pending approval and the object's own page
 * arrive, and each of them changes what the `⋯` holds. A menu opened in that window is the one the reader keeps:
 * the same menu stays open, gains the entries as they come, keeps the
 * keyboard, and Escape closes it and returns to the `⋯`.
 */
describe('RecordDetailView.moreActionsWhileLoading-45476', () => {
  restoreAfterBlock();

  const OBJECT = 'os_45476_order';
  const REC = 'SO-1';
  const REQUEST = 'req-45476';

  const entry = (name: string, label: string, extra: Record<string, unknown> = {}) => ({
    name, label, type: 'url', target: `/apps/a/${name}`, locations: ['record_page'], component: 'action:menu', ...extra,
  });
  const objectDef = {
    name: OBJECT,
    label: 'Order',
    managedBy: 'platform',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
    actions: [entry('check_in', 'Check in', { visible: 'record.status == "open"' })],
  };
  const lever = (name: string, label: string, verb: string, extra: Record<string, unknown> = {}) => ({
    name, label, type: 'api', method: 'POST', target: `/api/v1/approvals/requests/{id}/${verb}`,
    visible: 'record.viewer.can_act', locations: ['record_section'], ...extra,
  });
  const REQUEST_DEF = {
    name: 'sys_approval_request',
    label: 'Approval Request',
    fields: { id: { type: 'text', label: 'Id' }, status: { type: 'text', label: 'Status' } },
    actions: [
      lever('approval_approve', 'Approve', 'approve', { variant: 'primary' }),
      lever('approval_reject', 'Reject', 'reject', { variant: 'danger' }),
      lever('approval_send_back', 'Send back', 'revise'),
    ],
  };
  const requestRow = (viewer: Record<string, unknown>) => ({
    id: REQUEST, process_name: 'flow:order_review', object_name: OBJECT, record_id: REC, status: 'pending',
    submitter_id: 'u2', current_step: 'review', pending_approvers: ['u1'], lock_record: false, viewer,
  });
  const ME: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [], permissionSets: [],
    objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } }, fields: {},
  };

  /** An answer held back until the test lets it go. */
  function held<T>(value: T) {
    let release = () => {};
    const answer = new Promise<T>((resolve) => { release = () => resolve(value); });
    return { answer, release: () => act(async () => { release(); await answer; }) };
  }

  function mount({ request = null as Record<string, unknown> | null, requestDef = Promise.resolve(REQUEST_DEF) as Promise<unknown>, ownPage = null as Record<string, unknown> | null, more = [] as unknown[], requestAfterRun = null as Record<string, unknown> | null } = {}) {
    const record = held({ id: REC, name: 'Order one', status: 'open' });
    const verdict = held({ allowed: true, record: { visible: true } });
    let pending = request;
    const approvals = held(null);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/actions/${OBJECT}/`)) {
        pending = requestAfterRun;
        return json({ success: true });
      }
      if (url.includes('/security/explain')) return json(await verdict.answer);
      if (url.includes(`/approvals/requests/${REQUEST}/actions`)) return json({ data: [] });
      if (url.includes(`/approvals/requests/${REQUEST}`)) {
        await approvals.answer;
        return json(pending);
      }
      if (url.includes('/approvals/requests')) {
        await approvals.answer;
        return json({ data: pending ? [pending] : [] });
      }
      return json({ allowed: true, data: [] });
    }));
    const dataSource = {
      find: vi.fn(async () => ({ data: [], total: 0 })),
      findOne: vi.fn(() => record.answer),
      create: vi.fn(async (_o: string, row: unknown) => row),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    const objects = [{ ...objectDef, actions: [...objectDef.actions, ...more] }];
    const metadata = {
      apps: [], objects, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async () => [], getItemsByType: () => [],
      getItem: async (type: string, name: string) => (type === 'object' && name === REQUEST_DEF.name ? requestDef : null),
    };
    // The object's own page is read apart from the record when the app bundle does not hold the object.
    const pages = ownPage ? held([ownPage]) : null;
    function Metadata({ children }: { children: React.ReactNode }) {
      const [read, setRead] = React.useState<unknown[] | null>(pages ? null : []);
      React.useEffect(() => { void pages?.answer.then(setRead); }, []);
      const value = React.useMemo(() => ({ ...metadata, readRecordPages: () => ({ pages: read ?? [], settled: !!read }) }) as never, [read]);
      return <MetadataCtx.Provider value={value}>{children}</MetadataCtx.Provider>;
    }
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <AdapterCtx.Provider value={dataSource as never}>
          <MemoryRouter initialEntries={[`/apps/a/${OBJECT}/record/${REC}`]}>
            <BrowserBack />
            <Metadata>
              <MePermissionsProvider initialPermissions={ME}>
                <Routes>
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId"
                    element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={() => {}} />}
                  />
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId/page/:pageName"
                    element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={() => {}} />}
                  />
                </Routes>
              </MePermissionsProvider>
            </Metadata>
          </MemoryRouter>
        </AdapterCtx.Provider>
      </I18nProvider>,
    );
    return { record, verdict, approvals, pages: pages!, dataSource };
  }

  function BrowserBack() {
    const navigate = useNavigate();
    return <button type="button" onClick={() => navigate(-1)}>Browser back</button>;
  }

  const width = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
  const more = () => screen.findByRole('button', { name: 'More actions' });
  const items = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map((el) => el.textContent?.trim());

  /** Opens the `⋯` from the keyboard, so the menu holds the focus on its first entry. */
  async function openMenu(): Promise<HTMLElement> {
    const trigger = await more();
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    return menu;
  }
  async function escapeReturnsToMore() {
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // A menu open on a modal layer hides the page from roles; closed, the `⋯` is back.
    const trigger = await more();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  }

  beforeEach(() => {
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
    RelatedCountStore._reset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([['desktop', 1280], ['a phone', 390]])('on %s the open menu stays and gains the entries of the record', async (_where, w) => {
    width(w);
    const page = mount();
    await page.verdict.release();
    await page.approvals.release();
    const menu = await openMenu();
    expect(items()).not.toContain('Check in');
    await page.record.release();
    await waitFor(() => expect(items()).toContain('Check in'));
    expect(screen.getByRole('menu')).toBe(menu);
    expect(menu.contains(document.activeElement)).toBe(true);
    await escapeReturnsToMore();
  });

  it.each([['desktop', 1280], ['a phone', 390]])('on %s the open menu stays and keeps its entries when the permission check answers', async (_where, w) => {
    width(w);
    const page = mount();
    await page.record.release();
    await page.approvals.release();
    const menu = await openMenu();
    await page.verdict.release();
    await waitFor(() => expect(items()).toEqual(expect.arrayContaining(['Check in', 'Delete'])));
    expect(screen.getByRole('menu')).toBe(menu);
    expect(menu.contains(document.activeElement)).toBe(true);
    await escapeReturnsToMore();
  });

  it.each([
    ['an approver', { can_act: true }, true],
    ['a reader', { can_act: false }, false],
  ])('for %s the menu stays open when the pending approval arrives', async (_who, viewer, acts) => {
    width(1280);
    const requestDef = held(REQUEST_DEF);
    const page = mount({ request: requestRow(viewer), requestDef: requestDef.answer });
    await page.record.release();
    await page.verdict.release();
    await openMenu();
    await page.approvals.release();
    await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toBeTruthy());
    expect(items()).toEqual(expect.arrayContaining(['Check in', 'Delete']));
    await requestDef.release();
    if (acts) await waitFor(() => expect(items()).toContain('Send back'));
    expect(items()).toEqual(expect.arrayContaining(['Check in', 'Delete']));
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true);
    await escapeReturnsToMore();
  });

  it('the menu stays open when the page of the object replaces the default one', async () => {
    width(1280);
    const page = mount({
      ownPage: {
        name: 'order_page', label: 'Order page', type: 'record', object: OBJECT, isDefault: true, aria: { ariaLabel: 'order_page' },
        regions: [{ name: 'main', components: [{ type: 'page:header', properties: {} }, { type: 'text', properties: { content: 'Own page' } }] }],
      },
    });
    await page.record.release();
    await page.verdict.release();
    await page.approvals.release();
    await openMenu();
    expect(screen.queryByText('Own page')).toBeNull();
    await page.pages.release();
    await waitFor(() => expect(screen.getByText('Own page')).toBeTruthy());
    expect(items()).toEqual(expect.arrayContaining(['Refresh', 'Delete']));
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true);
    await escapeReturnsToMore();
  });

  /**
   * An entry chosen from that menu ends it (objectstack#45785): while the entry
   * runs, its menu stays with the row busy, and the header drawn after it
   * starts closed, whatever the entry led to.
   */
  describe('an entry chosen from the menu, objectstack#45785', () => {
    const PRINT_PAGE = {
      name: 'order_print', label: 'Order print', type: 'record', object: OBJECT, kind: 'full', isDefault: false, print: { paperSize: 'A4' },
      regions: [{ name: 'main', components: [{ type: 'text', properties: { content: 'Printed order' } }] }],
    };
    const PRINT = entry('print_order', 'Print Order', { target: `/apps/a/${OBJECT}/record/${REC}/page/order_print` });
    const NEXT = entry('next_order', 'Next order', { target: `/apps/a/${OBJECT}/record/SO-2` });
    const SUBMIT = entry('submit_order', 'Submit', { type: 'api', method: 'POST', target: '/api/v1/orders/submit', refreshAfter: true });

    async function atRest(options: Parameters<typeof mount>[0]) {
      const page = mount(options);
      await page.pages?.release();
      await page.record.release();
      await page.verdict.release();
      await page.approvals.release();
      return page;
    }
    async function choose(label: string, by: 'mouse' | 'keyboard' = 'mouse') {
      await openMenu();
      const item = await within(screen.getByRole('menu')).findByRole('menuitem', { name: label });
      if (by === 'mouse') fireEvent.click(item);
      else {
        item.focus();
        fireEvent.keyDown(item, { key: 'Enter' });
      }
    }

    it.each([
      ['desktop, by mouse', 1280, 'mouse'],
      ['desktop, by keyboard', 1280, 'keyboard'],
      ['a phone, by mouse', 390, 'mouse'],
      ['a phone, by keyboard', 390, 'keyboard'],
    ] as const)('on %s: it opens a page of the record, and no menu stands over that page', async (_where, w, by) => {
      width(w);
      await atRest({ ownPage: PRINT_PAGE, more: [PRINT] });
      expect(screen.queryByText('Printed order')).toBeNull();
      await choose('Print Order', by);
      expect(await screen.findByText('Printed order')).toBeTruthy();
      expect(screen.queryByRole('menu')).toBeNull();
      // The page is back in reach, and its own `⋯` opens as before.
      await openMenu();
      await escapeReturnsToMore();
    });

    it.each([['desktop', 1280], ['a phone', 390]])('on %s: it opens another record, and no menu stands there, nor on the way back', async (_where, w) => {
      width(w);
      const page = await atRest({ more: [NEXT] });
      await choose('Next order');
      await waitFor(() => expect(page.dataSource.findOne.mock.calls.some((call: unknown[]) => call[1] === 'SO-2')).toBe(true));
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      fireEvent.click(await screen.findByRole('button', { name: 'Browser back' }));
      await more();
      expect(screen.queryByRole('menu')).toBeNull();
    });

    it.each([
      ['an approver, whose levers take the row', { can_act: true }],
      ['a reader, whose row stays', { can_act: false }],
    ])('it reloads the record, now waiting for an approval: for %s no menu stands over it', async (_who, viewer) => {
      width(1280);
      await atRest({ more: [SUBMIT], requestAfterRun: requestRow(viewer) });
      await choose('Submit');
      await waitFor(() => expect(screen.getByTestId('record-approval-tag')).toBeTruthy());
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      await openMenu();
      expect(items()).toContain('Submit');
      await escapeReturnsToMore();
    });
  });
});

// ── RecordDetailView.childWriteApproval-46859 ───────────────────────────────

/**
 * objectstack#46859 — a write to a LINE that starts an approval on the record
 * locks the open record page, with no reload.
 *
 * An amount rolled up from the lines can start an approval on their parent. The
 * record itself is read again after a line write (objectui#12244), but the
 * approval state was read again only for a write to the record itself, so the
 * new amount stood beside an Edit, a New and row menus the server refuses.
 *
 * What this block pins, through the real page and the real MutationEvent bridge,
 * over a backend that rolls the amount up and opens the request before the line
 * write answers, as the server does:
 *
 *   1. A line insert, edit or delete that starts a locking approval draws the
 *      pending tag and withdraws the header's Edit, the list's New and the row
 *      menus.
 *   2. A line write that starts none leaves them, and costs exactly one
 *      approvals read.
 *   3. A change that names the record and its lines at once (`'*'`) costs one
 *      approvals read too, and the page's own record being deleted costs none,
 *      also where the object is a child of itself.
 */

describe('RecordDetailView.childWriteApproval-46859', () => {
  restoreAfterBlock();

  /** Desktop, pinned: a phone draws the lines as cards with no row menu. */
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  const PARENT = 'os_46859_deal';
  const LINE = 'os_46859_deal_line';
  const RECORD_ID = 'd-1';
  const REQUEST_ID = 'req-1';

  const OBJECTS = [
    {
      name: PARENT,
      label: 'Deal',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        amount: { type: 'number', label: 'Amount' },
        // Makes a change to a deal a change to a CHILD of a deal too.
        parent_deal: { type: 'lookup', reference: PARENT, label: 'Parent Deal' },
      },
      highlightFields: ['amount'],
      relatedLists: [{ list: LINE, columns: ['name', 'amount'] }, '*'],
    },
    {
      name: LINE,
      label: 'Deal Line',
      fields: {
        id: { type: 'text', label: 'Id' },
        name: { type: 'text', label: 'Name' },
        amount: { type: 'number', label: 'Amount' },
        deal: { type: 'master_detail', reference: PARENT, label: 'Deal' },
      },
    },
  ];

  /**
   * A server that rolls the deal's amount up from its lines and, when the new
   * amount satisfies `needsApproval`, opens a locking approval request on the
   * deal, all before the line write answers.
   */
  function makeBackend(needsApproval: (amount: number) => boolean) {
    const lines = [
      { id: 'l-1', name: 'Seat licence', amount: 40000, deal: RECORD_ID },
      { id: 'l-2', name: 'Onboarding', amount: 30000, deal: RECORD_ID },
    ];
    const amount = () => lines.reduce((sum, line) => sum + line.amount, 0);
    let request: Record<string, unknown> | null = null;
    const listeners = new Set<(e: DataSourceMutationEvent) => void>();
    const wrote = (event: DataSourceMutationEvent) => {
      if (event.resource === LINE && !request && needsApproval(amount())) {
        request = {
          id: REQUEST_ID,
          process_name: 'flow:large_deal',
          object_name: PARENT,
          record_id: RECORD_ID,
          status: 'pending',
          submitter_id: 'u1',
          pending_approvers: ['u_manager'],
          lock_record: true,
        };
      }
      for (const listener of Array.from(listeners)) listener(event);
    };
    const ds = {
      find: vi.fn(async (objectName: string) =>
        objectName === LINE
          ? { data: lines.map((line) => ({ ...line })), total: lines.length }
          : { data: [], total: 0 }),
      findOne: vi.fn(async (objectName: string, id: string) =>
        objectName === PARENT && id === RECORD_ID ? { id, name: 'Northwind renewal', amount: amount() } : null),
      create: vi.fn(async (objectName: string, row: { id: string; name: string; amount: number }) => {
        lines.push({ ...row, deal: RECORD_ID });
        wrote({ type: 'create', resource: objectName, id: row.id });
        return row;
      }),
      update: vi.fn(async (objectName: string, id: string, patch: { amount: number }) => {
        Object.assign(lines.find((line) => line.id === id)!, patch);
        wrote({ type: 'update', resource: objectName, id });
        return { id, ...patch };
      }),
      delete: vi.fn(async (objectName: string, id: string) => {
        if (objectName === LINE) lines.splice(lines.findIndex((line) => line.id === id), 1);
        wrote({ type: 'delete', resource: objectName, id });
        return true;
      }),
      onMutation: (cb: (e: DataSourceMutationEvent) => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
    const approvalsReads: string[] = [];
    const answer = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/approvals/requests?object=')) {
        approvalsReads.push(url);
        return answer({ data: request ? [request] : [] });
      }
      if (url.endsWith(`/approvals/requests/${REQUEST_ID}`)) return answer(request);
      return answer({ data: [] });
    }));
    return { ds, approvalsReads };
  }

  type FakeDataSource = ReturnType<typeof makeBackend>['ds'];

  /** The console mounts the MutationEvent bridge once, in `AppContent`. */
  function ConsoleHost({ dataSource, children }: { dataSource: unknown; children: React.ReactNode }) {
    useMutationInvalidationBridge(dataSource);
    return <>{children}</>;
  }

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
  } as unknown as React.ContextType<typeof MetadataCtx>;

  const parentReads = (ds: FakeDataSource) => ds.findOne.mock.calls.filter(([name]) => name === PARENT).length;

  const approvalTag = () => screen.queryByTestId('record-approval-tag');
  /** Every door to a write the page draws: the header's Edit, the list's New, the row menus. */
  const writeDoors = () => ({
    edit: screen.queryAllByRole('button', { name: /^Edit$/ }).length > 0,
    create: screen.queryAllByRole('button', { name: /^New/ }).length > 0,
    rows: screen.queryAllByTestId('row-action-trigger').length > 0,
  });
  const OPEN = { edit: true, create: true, rows: true };
  const WITHDRAWN = { edit: false, create: false, rows: false };

  /** The deal's page on its line list, opened with no approval running. */
  async function openDeal(needsApproval: (amount: number) => boolean) {
    const backend = makeBackend(needsApproval);
    render(
      <MemoryRouter initialEntries={[`/apps/crm/${PARENT}/record/${RECORD_ID}?related=${LINE}.deal`]}>
        <MetadataCtx.Provider value={METADATA}>
          <ConsoleHost dataSource={backend.ds}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={backend.ds} objects={OBJECTS} onEdit={() => {}} />}
              />
            </Routes>
          </ConsoleHost>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    await screen.findByText('Seat licence');
    await waitFor(() => expect(writeDoors()).toEqual(OPEN));
    expect(approvalTag()).toBeNull();
    expect(backend.approvalsReads).toHaveLength(1);
    expect(parentReads(backend.ds)).toBe(1);
    return backend;
  }

  beforeEach(() => {
    __resetRecordApprovalsStore();
    RelatedCountStore._reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const LINE_WRITES: Array<[string, (amount: number) => boolean, (ds: FakeDataSource) => Promise<unknown>]> = [
    ['insert', (amount) => amount > 100000, (ds) => ds.create(LINE, { id: 'l-3', name: 'Support plan', amount: 50000 })],
    ['edit', (amount) => amount > 100000, (ds) => ds.update(LINE, 'l-2', { amount: 90000 })],
    ['delete', (amount) => amount < 50000, (ds) => ds.delete(LINE, 'l-2')],
  ];

  describe('RecordDetailView — a line write that starts an approval on the record (objectstack#46859)', () => {
    it.each(LINE_WRITES)('a line %s that starts one locks the open page', async (_what, needsApproval, write) => {
      const { ds, approvalsReads } = await openDeal(needsApproval);

      await act(async () => { await write(ds); });

      await waitFor(() => expect(approvalTag()).toHaveAttribute('data-record-approval-locked'));
      await waitFor(() => expect(writeDoors()).toEqual(WITHDRAWN));
      expect(parentReads(ds)).toBe(2);
      expect(approvalsReads).toHaveLength(2);
    });

    it('a line insert, edit and delete that start none leave the page as it is, for one approvals read each', async () => {
      const { ds, approvalsReads } = await openDeal(() => false);

      let writes = 0;
      for (const [, , write] of LINE_WRITES) {
        await act(async () => { await write(ds); });
        writes += 1;
        await waitFor(() => expect(parentReads(ds)).toBe(1 + writes));
        await waitFor(() => expect(approvalsReads.length).toBeGreaterThanOrEqual(1 + writes));
        expect(approvalsReads).toHaveLength(1 + writes);
      }

      await waitFor(() => expect(writeDoors()).toEqual(OPEN));
      expect(approvalTag()).toBeNull();
    });

    it('a change that names the record and its lines at once is one approvals read', async () => {
      const { ds, approvalsReads } = await openDeal(() => false);

      await act(async () => { notifyDataChanged({ objectName: '*' }); });

      await waitFor(() => expect(parentReads(ds)).toBe(2));
      await waitFor(() => expect(approvalsReads.length).toBeGreaterThanOrEqual(2));
      expect(approvalsReads).toHaveLength(2);
    });

    it('the record deleted from its own page is not asked about, though its object is a child of itself', async () => {
      const { ds, approvalsReads } = await openDeal(() => false);

      await act(async () => { await ds.delete(PARENT, RECORD_ID); });

      await waitFor(() => expect(screen.queryByText('Seat licence')).toBeNull());
      expect(approvalsReads).toHaveLength(1);
    });
  });
});

// ── RecordDetailView.claimVersion-47606 ─────────────────────────────────────

/**
 * objectstack#47606 — Claim takes a record only while nobody has it, also for
 * a user who may change its owner. The page sends the claim at the version it
 * shows, and says it where somebody was faster.
 */
describe('RecordDetailView.claimVersion-47606', () => {
  restoreAfterBlock();

  const OBJECT_NAME = 'os_47606_case';
  const RECORD_ID = 'CASE-1';
  const OBJECTS = [{
    name: OBJECT_NAME, label: 'Case',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  }];
  const LEAD: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: true,
    objectsUsingQueues: [OBJECT_NAME], permissionSets: [],
    objects: { [OBJECT_NAME]: { allowRead: true, allowEdit: true, allowTransfer: true } },
    fields: {},
  };
  const PARKED = { id: RECORD_ID, name: 'Broken printer', owner_id: null, queue: 'intake', updated_at: '2027-01-01T05:00:00.000Z' };

  beforeEach(() => {
    __resetRecordApprovalsStore();
    __clearRecordEditableCache();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = url.endsWith('/security/explain')
        ? { allowed: true, record: { recordId: RECORD_ID, visible: true }, queueClaim: true }
        : { data: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  async function pressClaim(update: ReturnType<typeof vi.fn>) {
    const dataSource = {
      find: vi.fn(async () => ({ data: [] })),
      findOne: vi.fn(async () => PARKED),
      create: vi.fn(async () => ({})), update, delete: vi.fn(async () => ({})),
    } as any;
    const metadata = {
      objects: OBJECTS, pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
      getItem: async () => null, getItemsByType: () => [],
    } as any;
    render(
      <MemoryRouter initialEntries={[`/apps/desk/${OBJECT_NAME}/${RECORD_ID}`]}>
        <AdapterCtx.Provider value={{ getClient: () => ({ approvals: { getRecordLock: vi.fn() } }) } as any}>
          <MetadataCtx.Provider value={metadata}>
            <MePermissionsProvider initialPermissions={LEAD}>
              <RecordDetailView
                dataSource={dataSource} objects={OBJECTS as any} onEdit={() => {}}
                objectNameOverride={OBJECT_NAME} recordIdOverride={RECORD_ID}
              />
            </MePermissionsProvider>
          </MetadataCtx.Provider>
        </AdapterCtx.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Claim' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
  }

  it('sends the claim at the version the page shows', async () => {
    const update = vi.fn(async () => ({}));
    await pressClaim(update);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('You own this record now.'));
    expect(update.mock.calls).toEqual([[OBJECT_NAME, RECORD_ID, { owner_id: 'u1' }, { ifMatch: PARKED.updated_at }]]);
  });

  it('says that somebody else was first, and does not try again', async () => {
    const update = vi.fn(async () => {
      throw Object.assign(new Error('changed'), {
        code: 'CONCURRENT_UPDATE', httpStatus: 409,
        currentVersion: '2027-01-01T05:00:01.000Z', currentRecord: { ...PARKED, owner_id: 'u_agent' },
      });
    });
    await pressClaim(update);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Someone else claimed this record first.'));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['keeps changing', { ...PARKED }, 5],
    ['has an owner the user may not see', { id: RECORD_ID, queue: 'intake' }, 1],
  ])('says in the language of the page that the claim was not accepted, of a record that %s', async (_what, currentRecord, presses) => {
    vi.mocked(toast.error).mockClear();
    const update = vi.fn(async () => {
      throw Object.assign(new Error(`Record ${RECORD_ID} was modified by another user (version 2027-01-01T05:00:01.000Z)`), {
        code: 'CONCURRENT_UPDATE', httpStatus: 409, currentVersion: '2027-01-01T05:00:01.000Z', currentRecord,
      });
    });
    await pressClaim(update);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The claim was not accepted.'));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(presses);
  });
});

/**
 * RecordDetailView.lineGridSave-48468 — a save of one `record:line_items` may
 * change rows of another object on the server, through a hook. Everything the
 * page shows of the record is then read again, as after an action, and lines
 * typed and not saved stay.
 */
describe('RecordDetailView.lineGridSave-48468', () => {
  restoreAfterBlock();

  const ORDER = 'order_48468';
  const LINE = 'line_48468';
  const CHARGE = 'charge_48468';
  const NOTE = 'note_48468';
  const child = (name: string, label: string) => ({
    name, label, pluralLabel: `${label}s`, nameField: 'name',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      order: { type: 'master_detail', reference: ORDER, label: 'Order' },
    },
  });
  const objects = [
    { name: ORDER, label: 'Order', fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } } },
    child(LINE, 'Line'), child(CHARGE, 'Charge'), child(NOTE, 'Note'),
  ];
  const grid = (childObject: string, label: string) => ({
    type: 'record:line_items',
    properties: { childObject, relationshipField: 'order', columns: [{ name: 'name', label, type: 'text' }] },
  });
  const page = {
    name: 'order_48468_page', type: 'record', object: ORDER, kind: 'full', template: 'default', isDefault: true,
    regions: [{
      name: 'main', width: 'full',
      components: [
        { type: 'page:header' },
        grid(LINE, 'Line name'),
        grid(CHARGE, 'Charge name'),
        { type: 'record:related_list', properties: { objectName: NOTE, relationshipField: 'order', columns: ['name'] } },
      ],
    }],
  };

  async function mount() {
    const row = (id: string, name: string) => ({ id, name, order: 'O-1' });
    const tables: Record<string, Array<{ id: string; name: string }>> = {
      [LINE]: [row('l1', 'Anvil')],
      [CHARGE]: [row('c1', 'Freight'), row('c2', 'Customs')],
      [NOTE]: [row('n1', 'First note')],
    };
    const listeners = new Set<(e: DataSourceMutationEvent) => void>();
    const dataSource = {
      find: vi.fn(async (object: string) => {
        const rows = tables[object] ?? [];
        return { data: rows.map((r) => ({ ...r })), total: rows.length };
      }),
      findOne: vi.fn(async () => ({ id: 'O-1', name: 'SO-1' })),
      create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})),
      getObjectSchema: async (name: string) => objects.find((o) => o.name === name),
      onMutation: (cb: (e: DataSourceMutationEvent) => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      // The save of a line; the line's hook rewrites the charges and the notes.
      batchTransaction: vi.fn(async (ops: Array<{ object: string; id: string; data: { name: string } }>) => {
        tables[LINE] = [row('l1', ops[0].data.name)];
        tables[CHARGE] = [row('c1', 'Freight, by the hook'), row('c3', 'Insurance, by the hook')];
        tables[NOTE] = [row('n1', 'First note'), row('n2', 'Note of the hook')];
        for (const cb of listeners) cb({ type: 'update', resource: ops[0].object, id: ops[0].id } as DataSourceMutationEvent);
        return { results: ops.map(() => ({})) };
      }),
    };
    const metadata = {
      objects, pages: [page], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {},
      ensureType: async (type: string) => (type === 'page' ? [page] : []), getItem: async () => null,
      getItemsByType: (type: string) => (type === 'page' ? [page] : []),
    } as never;
    function Shell({ children }: { children: React.ReactNode }) {
      useMutationInvalidationBridge(dataSource);
      return <>{children}</>;
    }
    render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <Shell>
              <MemoryRouter initialEntries={[`/apps/crm/${ORDER}/record/O-1`]}>
                <Routes>
                  <Route
                    path="/apps/:appName/:objectName/record/:recordId"
                    element={<RecordDetailView dataSource={dataSource as never} objects={objects as never} onEdit={vi.fn()} />}
                  />
                </Routes>
              </MemoryRouter>
            </Shell>
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
      </I18nProvider>,
    );
    await waitFor(() => expect([names('Line name'), names('Charge name')]).toEqual([['Anvil'], ['Freight', 'Customs']]), { timeout: 5000 });
    await waitFor(() => expect(document.body.textContent).toContain('First note'), { timeout: 5000 });
  }
  const inputs = (label: string) => Array.from(document.querySelectorAll(`input[aria-label="${label}"]`)) as HTMLInputElement[];
  const names = (label: string) => inputs(label).map((input) => input.value).filter(Boolean);
  const type = (label: string, value: string) => fireEvent.change(inputs(label)[0], { target: { value } });
  const saveFirstGrid = () =>
    fireEvent.click(Array.from(document.querySelectorAll('button')).filter((b) => b.textContent === 'Save')[0]);

  beforeEach(() => {
    cleanup();
    RelatedCountStore._reset();
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('the other grid and a related list show the rows the hook made, changed and deleted', async () => {
    await mount();
    type('Line name', 'Anvil, heavy');
    saveFirstGrid();
    await waitFor(() => expect(names('Charge name')).toEqual(['Freight, by the hook', 'Insurance, by the hook']), { timeout: 5000 });
    await waitFor(() => expect(names('Line name')).toEqual(['Anvil, heavy']), { timeout: 5000 });
    await waitFor(() => expect(document.body.textContent).toContain('Note of the hook'), { timeout: 5000 });
  });

  it('lines typed and not saved in the other grid stay', async () => {
    await mount();
    type('Charge name', 'Typed, not saved');
    type('Line name', 'Anvil, heavy');
    saveFirstGrid();
    await waitFor(() => expect(document.body.textContent).toContain('Note of the hook'), { timeout: 5000 });
    expect(names('Charge name')).toEqual(['Typed, not saved', 'Customs']);
  });
});
