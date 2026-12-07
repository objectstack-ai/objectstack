// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39929 — an object's list route draws its object from the app
 * bundle, without waiting for the package object list, and keeps drawing the
 * same definition when that list lands.
 *
 * Measured on a production console before this card: the first data page of
 * an object list left 68 ms after `GET /meta/object?package=…` answered, while
 * the bundle, answered about 300 ms earlier, already held the route's object.
 *
 * What runs: the real `AuthProvider`, `MetadataProvider`, `AppContent` and
 * `ObjectView`, over the harness `AppContent.draftSaveKeepsList-35932` uses (an
 * adapter with an app bundle), with the package object list held on the wire.
 * `ListView` is a stand-in that records the `schema` it is handed and counts
 * its mounts: the list asks its first page again on a remount or on a schema
 * that differs in value, so either one is a second first-page read.
 *
 * Pinned:
 *  - the route draws its list while the package list is still on the wire;
 *  - when the list lands: one mount, and the list is handed an equal schema;
 *  - CONTROL: an adapter without a bundle still waits for the package list.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider, ActiveOrganizationStorage } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => null,
  EditAppPage: () => null,
  DashboardDesignPage: () => null,
}));
vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => <div data-testid="console-layout">{children}</div>,
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('../../views/MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('../../views/RecordDetailView', () => ({ RecordDetailView: () => null }));

/** The props the list was last handed, and how many times it mounted. */
const list = vi.hoisted(() => ({ props: null as Record<string, any> | null, mounts: 0 }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => {
  const { useEffect: useMountEffect } = await import('react');
  return {
    ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
    ListView: (props: any) => {
      list.props = props;
      useMountEffect(() => {
        list.mounts++;
      }, []);
      return null;
    },
  };
});
vi.mock('../../views/studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSessionPackages: vi.fn(async () => []),
}));

/** The metadata client's writes: the network half of the persistence seam. */
const saves = vi.hoisted(() => [] as Array<{ type: string; name: string; body: any; options: any }>);
const client = vi.hoisted(() => ({
  save: async (type: string, name: string, body: any, options: any) => {
    saves.push({ type, name, body: structuredClone(body), options });
    return {};
  },
  publish: async () => ({}),
  reset: async () => ({}),
  get: async () => null,
  layered: async () => ({}),
}));
vi.mock('../../views/metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

const OBJECT = 'crm_account';
const CRM = 'app.crm';
const VIEW = `${OBJECT}.team`;
/** The shared view as the server publishes it: no calculation on any column. */
const PUBLISHED_VIEW = { name: VIEW, object: OBJECT, label: 'Team', type: 'grid', columns: ['name', 'amount', 'closed_at'] };
const OBJECTS = [{
  name: OBJECT,
  label: 'Account',
  _packageId: CRM,
  fields: {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    closed_at: { type: 'date', label: 'Closed' },
  },
}];

/** The list's data source (`useAdapter()`): the saved views are served published. */
const dataSourceStub = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));
function resetDataSource() {
  Object.assign(dataSourceStub, {
    onConnectionStateChange: () => () => {},
    getConnectionState: () => 'connected',
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => OBJECTS[0]),
    listViews: vi.fn(async () => [structuredClone(PUBLISHED_VIEW)]),
    updateView: vi.fn(async () => ({})),
    invalidateViewKeys: vi.fn(),
    // `AppContent` enters the app's bundle through the list's data source, as the console does.
    ...(appBundle.on
      ? {
          loadAppBundle: () => {
            appBundle.entered = true;
            if (!appBundle.items) askBundle();
            return appBundle.settled ?? Promise.resolve();
          },
        }
      : {}),
  });
}

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

// `AppContent` and `ObjectView` reach a dynamic `import('@objectstack/lint')`:
// pay its load at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
// The route element `AppContent` loads lazily (`routeChunk.lazy`), loaded at
// collection so its factory resolves at once.
import '../../views/ObjectView.js';
import { AppContent } from '../AppContent';
import { MetadataProvider, useMetadata } from '../../providers/MetadataProvider';

/** The package object list (`GET /meta/object?package=…`): held on the wire while `hold` is set. */
const packageList = { hold: false, asked: 0, waiting: [] as Array<() => void> };
const releasePackageList = () => packageList.waiting.splice(0).forEach((go) => go());

interface Server {
  /** Hold every `/meta/view` list read until `releaseViews`, as a request on the wire. */
  holdViews: boolean;
  releaseViews: () => void;
}
const server: Server = { holdViews: false, releaseViews: () => {} };

type BundleItems = Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>;
/**
 * The adapter's app bundle, as `AppBundleStore` holds it: `items` is the
 * answer in hand (`null` before the first one and after `clearCache()`), and
 * a load while `hold` is set stays on the wire until `releaseBundle`.
 */
const appBundle = {
  /** Whether this boot's adapter has a bundle at all. */
  on: false,
  entered: false,
  hold: false,
  items: null as BundleItems | null,
  settled: null as Promise<unknown> | null,
  waiting: [] as Array<() => void>,
  loads: 0,
};
const APPS = [{ name: 'crm', label: 'CRM', _packageId: CRM, navigation: [{ id: 'n1', type: 'object', label: 'Accounts', objectName: OBJECT }] }];
function bundleItems(): BundleItems {
  const entry = (item: unknown) => ({ item: structuredClone(item), envelope: {} });
  return new Map([
    ['app', new Map([['crm', entry(APPS[0])]])],
    ['object', new Map(OBJECTS.map((o) => [o.name, entry(o)]))],
    ['view', new Map([[VIEW, entry(PUBLISHED_VIEW)]])],
  ]);
}
function askBundle() {
  if (appBundle.settled) return;
  appBundle.loads++;
  let land: () => void = () => {};
  appBundle.settled = new Promise<void>((resolve) => { land = resolve; });
  const go = () => {
    appBundle.items = bundleItems();
    appBundle.settled = null;
    land();
  };
  if (appBundle.hold) appBundle.waiting.push(go);
  else queueMicrotask(go);
}
const releaseBundle = () => appBundle.waiting.splice(0).forEach((go) => go());
function resetBundle(on: boolean) {
  Object.assign(appBundle, { on, entered: false, hold: false, items: null, settled: null, waiting: [], loads: 0 });
}

function makeAdapter() {
  const heldViews: Array<() => void> = [];
  server.releaseViews = () => heldViews.splice(0).forEach((go) => go());
  const bundleHost = appBundle.on
    ? {
        peekAppBundle: () => {
          if (!appBundle.entered) return { status: 'none' };
          if (!appBundle.items) {
            askBundle();
            return { status: 'pending', settled: appBundle.settled! };
          }
          return { status: 'ready', items: appBundle.items };
        },
      }
    : {};
  return {
    ...bundleHost,
    // `AppBundleStore.clear()`: the bundle's answer is dropped, the app stays entered.
    clearCache: vi.fn(() => {
      appBundle.items = null;
    }),
    invalidateCache: vi.fn(),
    getObjectSchema(this: { getClient(): any }, name: string) {
      return this.getClient()
        .meta.getItem('object', name)
        .then((res: any) => (res && typeof res === 'object' && 'item' in res ? res.item : res));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          if (options?.names) {
            const named = type === 'object' ? OBJECTS.filter((o) => options.names!.includes(o.name)) : [];
            return Promise.resolve({ type, items: structuredClone(named) });
          }
          const all: any[] = type === 'object' ? OBJECTS : type === 'app' ? APPS : type === 'view' ? [PUBLISHED_VIEW] : [];
          const items = options?.packageId ? all.filter((o: any) => o._packageId === options.packageId) : all;
          const answer = { type, items: structuredClone(items) };
          if (type === 'object' && options?.packageId) {
            packageList.asked++;
            if (packageList.hold) return new Promise((resolve) => packageList.waiting.push(() => resolve(answer)));
          }
          if (type === 'view' && server.holdViews) return new Promise((resolve) => heldViews.push(() => resolve(answer)));
          return Promise.resolve(answer);
        },
        getItem: (type: string, name: string) => {
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          return item
            ? Promise.resolve({ type, name, item: structuredClone(item) })
            : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' }));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(admin: boolean): AuthClient {
  const user = admin
    ? { id: 'u_admin', name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] }
    : { id: 'u_reader', name: 'Rey', email: 'rey@test.com', role: 'user', positions: [] };
  return {
    getSession: vi.fn(async () => ({ user, session: { token: `tok-${user.id}`, activeOrganizationId: ORG.id } })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: `m_${user.id}`, organizationId: ORG.id, userId: user.id, role: admin ? 'owner' : 'member' })),
  } as unknown as AuthClient;
}

const metadata: { current: ReturnType<typeof useMetadata> | null } = { current: null };
function MetadataProbe() {
  const ctx = useMetadata();
  useEffect(() => {
    metadata.current = ctx;
  });
  return null;
}

function boot(admin: boolean, options: { bundle?: boolean; holdFirstLoad?: boolean } = {}) {
  if (options.bundle) {
    resetBundle(true);
    resetDataSource();
    appBundle.hold = options.holdFirstLoad === true;
  }
  render(
    <AuthProvider authUrl="/api/auth" client={authClient(admin)}>
      <MetadataProvider adapter={makeAdapter()}>
        <MetadataProbe />
        <MemoryRouter initialEntries={[`/apps/crm/${OBJECT}/view/${encodeURIComponent(VIEW)}`]}>
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
}

/** Forget what the list was handed (a function, so the read after it is not narrowed to `null`). */
function forgetList() {
  list.props = null;
}
const skeletonUp = () => screen.queryByTestId('route-metadata-skeleton') !== null;

beforeEach(() => {
  server.holdViews = false;
  saves.length = 0;
  forgetList();
  list.mounts = 0;
  metadata.current = null;
  resetBundle(false);
  resetDataSource();
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  server.releaseViews();
  appBundle.hold = false;
  releaseBundle();
  cleanup();
  ActiveOrganizationStorage.clear();
});

describe('objectstack#39929 — an object list route reads its object bundle-first', () => {
  beforeEach(() => {
    packageList.hold = true;
    packageList.asked = 0;
    packageList.waiting = [];
  });
  afterEach(() => {
    packageList.hold = false;
    releasePackageList();
  });

  it('draws the list while the package list is on the wire, and keeps it when the list lands', async () => {
    boot(true, { bundle: true });
    await waitFor(() => expect(list.mounts).toBe(1), { timeout: 5000 });
    expect(packageList.asked).toBe(1);
    expect(packageList.waiting).toHaveLength(1);
    expect(skeletonUp()).toBe(false);
    const drawn = JSON.stringify(list.props?.schema);

    act(() => releasePackageList());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(packageList.waiting).toHaveLength(0);
    expect(list.mounts).toBe(1);
    // The same definition: an equal schema, so the list's first-page read is not asked again.
    expect(JSON.stringify(list.props?.schema)).toBe(drawn);
    expect(skeletonUp()).toBe(false);
  });

  it('CONTROL: without an app bundle the route waits for the package list', async () => {
    boot(true);
    await waitFor(() => expect(packageList.asked).toBe(1), { timeout: 5000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(list.mounts).toBe(0);
    act(() => releasePackageList());
    await waitFor(() => expect(list.mounts).toBe(1), { timeout: 5000 });
  });
});
