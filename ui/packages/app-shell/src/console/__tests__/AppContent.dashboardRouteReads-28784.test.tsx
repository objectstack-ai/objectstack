// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#28784 — a dashboard route reads its dashboard from the app
 * bundle, and the objects its widgets require by name, never the
 * `/meta/dashboard` list or the whole object registry.
 *
 * Measured on the card: every open of `/apps/APP/dashboard/NAME` read
 * `GET /api/v1/meta/dashboard`, the whole `GET /api/v1/meta/object` and
 * `GET /api/v1/meta/view`, and the widgets' dataset queries waited for all
 * three, though the app bundle already held the dashboard.
 *
 * The harness is the REAL `MetadataProvider` under the real `AppContent` and
 * the real `DashboardView`, with a client double that records each read as its
 * URL would read and an app bundle the test controls (`peekAppBundle`, entered
 * through `loadAppBundle` as the real adapter is). `DashboardRenderer` is a
 * stand-in that lists the widgets it was handed.
 *
 * Pins: (a) a bundled dashboard opens with no `dashboard` list, no whole
 * `object` list and no `view` list; (b) which objects its widgets require is
 * asked in one `?names=` read, a widget whose object the server answered
 * absent is left out, and that absent object is never asked by name (a 404 on
 * every open); (c) CONTROL: a dashboard the bundle does not hold is read from the
 * `dashboard` list, prefer-local, still without the whole object list.
 *
 * And objectstack#43577: the refresh pulse a write announces drops the bundle,
 * which is `pending` until its reload lands; the drawn dashboard is not
 * mounted again meanwhile (a remount closes the card its editor had open).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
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
/** How many times the route's dashboard was mounted. */
const drawn = vi.hoisted(() => ({ mounts: 0 }));
// The widgets the view hands the renderer, by id.
vi.mock('@object-ui/plugin-dashboard', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DashboardRenderer: function DashboardRendererStub({ schema }: { schema: { name: string; widgets?: Array<{ id: string }> } }) {
    React.useEffect(() => {
      drawn.mounts += 1;
    }, []);
    return (
      <div data-testid="dashboard-widgets" data-dashboard={schema.name}>
        {(schema.widgets ?? []).map((w) => w.id).join(',')}
      </div>
    );
  },
}));
vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="console-layout">
      <Served />
      {children}
    </div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
// `useStudioEntryGate`: the dashboard page's Edit button reads it (objectstack#36372);
// `useStudioEntryGateRead`: the dashboard's gate with its read (objectstack#39459).
vi.mock('../../hooks/useStudioDesignGate', () => ({
  useStudioDesignGate: () => null,
  useStudioEntryGate: () => null,
  useStudioEntryGateRead: () => null,
}));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({ objectLabel: ({ label }: { label?: string }) => label, objectPluralLabel: () => '' }),
}));

type Items = Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>;
interface Bundle {
  state: { status: 'none' } | { status: 'pending'; settled: Promise<unknown> } | { status: 'ready'; items: Items };
}
const bundle: Bundle = { state: { status: 'none' } };

// `AppContent` enters the app's bundle through the console's adapter; the
// provider reads it through its own (`peekAppBundle`), as the real adapter is one.
const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  loadAppBundle: () => {
    if (bundle.state.status !== 'none') return;
    let land: () => void = () => {};
    bundle.state = { status: 'pending', settled: new Promise<void>((r) => { land = r; }) };
    queueMicrotask(() => {
      bundle.state = { status: 'ready', items: server.bundleItems() };
      land();
    });
  },
};
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
    useGlobalUndo: () => {},
    useMutationInvalidationBridge: () => {},
  };
});

import { AppContent } from '../AppContent';
// The draft preview bar under `AppContent` loads `@objectstack/lint` on first
// use; paid here, at collection, never inside a clocked test window.
import '@objectstack/lint';
// The metadata editors' own dynamic loads, paid here for the same reason.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
// The route's lazy element, loaded at import so the first open does not race its chunk.
import '../../views/DashboardView';
import { MetadataProvider, useMetadata } from '../../providers/MetadataProvider';
import { useBundledItem } from '../../providers/bundledReads';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';

const CRM = 'app.crm';
const OBJECTS = [
  { name: 'crm_account', _packageId: CRM, fields: {} },
  { name: 'crm_case', _packageId: 'app.service', fields: {} },
];

/** Widgets bound to datasets only: they name no object. */
const SALES = {
  name: 'sales',
  label: 'Sales',
  _packageId: CRM,
  widgets: [
    { id: 'pipeline', type: 'bar', dataset: 'pipeline_by_stage' },
    { id: 'won', type: 'metric', dataset: 'won_this_month' },
  ],
};
/** A widget gated on an object outside the package, and one on an object this runtime lacks. */
const SERVICE = {
  name: 'service',
  label: 'Service',
  _packageId: CRM,
  widgets: [
    { id: 'cases', type: 'bar', dataset: 'cases_by_status', requiresObject: 'crm_case' },
    { id: 'cloud', type: 'metric', dataset: 'cloud_usage', requiresObject: 'cloud_only' },
    { id: 'plain', type: 'metric', dataset: 'won_this_month' },
  ],
};
/** Not in the bundle; two packages ship it, and the app's own wins. */
const SHARED = [
  { name: 'shared', label: 'Theirs', _packageId: 'app.other', widgets: [{ id: 'theirs', type: 'metric', dataset: 'x' }] },
  { name: 'shared', label: 'Ours', _packageId: CRM, widgets: [{ id: 'ours', type: 'metric', dataset: 'x' }] },
];

interface Server {
  calls: string[];
  apps: unknown[];
  dashboards: unknown[];
  bundleItems: () => Items;
  /** Lands the bundle reload a refresh pulse started; `null` when none did. */
  landReload: (() => void) | null;
}
const server: Server = { calls: [], apps: [], dashboards: [], bundleItems: () => new Map(), landReload: null };

function itemsOf(byType: Record<string, unknown[]>): Items {
  const items: Items = new Map();
  for (const [type, docs] of Object.entries(byType)) {
    const byName = new Map();
    for (const doc of docs as Array<{ name: string }>) {
      byName.set(doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } });
    }
    items.set(type, byName);
  }
  return items;
}

function makeAdapter() {
  return {
    // As `AppBundleStore.clear()` does: the bundle in hand is dropped, and
    // its reload stays on the wire until the case lands it.
    clearCache: () => {
      if (bundle.state.status !== 'ready') return;
      bundle.state = {
        status: 'pending',
        settled: new Promise<void>((land) => {
          server.landReload = () => {
            bundle.state = { status: 'ready', items: server.bundleItems() };
            land();
          };
        }),
      };
    },
    invalidateCache: vi.fn(),
    peekAppBundle: () => bundle.state,
    getObjectSchema(this: { getClient(): any }, name: string) {
      return this.getClient()
        .meta.getItem('object', name)
        .then((res: any) => (res && typeof res === 'object' && 'item' in res ? res.item : res));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          server.calls.push(
            options?.packageId
              ? `${type}?package=${options.packageId}`
              : options?.names
                ? `${type}?names=${options.names.join(',')}`
                : type,
          );
          const all = type === 'object' ? OBJECTS : type === 'app' ? server.apps : type === 'dashboard' ? server.dashboards : [];
          // The `?names=` door answers an absent name by leaving it out, never a 404.
          const items = options?.packageId
            ? all.filter((o: any) => o._packageId === options.packageId)
            : options?.names
              ? all.filter((o: any) => options.names!.includes(o.name))
              : all;
          return Promise.resolve({ type, items: structuredClone(items) });
        },
        getItem: (type: string, name: string) => {
          server.calls.push(`${type}/${name}`);
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          return item
            ? Promise.resolve({ type, name, item: structuredClone(item) })
            : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' }));
        },
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const USER = 'u_28784';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-28784', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

/**
 * What the provider serves, drawn in the layout around the route: a case waits
 * here for an answer that has landed. It mounts with the app in hand, so its
 * own read of the apps moves no read of the boot.
 */
function Served() {
  const app = useMetadata().apps?.[0] as { label?: string } | undefined;
  const sales = useBundledItem('dashboard', 'sales');
  return <output data-testid="served">{`${app?.label} / ${sales.state === 'hit' ? sales.value.label : sales.state}`}</output>;
}

function boot(url: string) {
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
}

const objectCalls = () => server.calls.filter((c) => c === 'object' || c.startsWith('object?') || c.startsWith('object/'));

beforeEach(() => {
  server.calls = [];
  server.landReload = null;
  drawn.mounts = 0;
  server.apps = [
    {
      name: 'crm',
      label: 'CRM',
      _packageId: CRM,
      navigation: [
        { id: 'n1', type: 'object', label: 'Accounts', objectName: 'crm_account' },
        { id: 'n2', type: 'dashboard', label: 'Sales', dashboardName: 'sales' },
        { id: 'n3', type: 'dashboard', label: 'Service', dashboardName: 'service' },
      ],
    },
  ];
  server.dashboards = [SALES, SERVICE, ...SHARED];
  server.bundleItems = () => itemsOf({ object: [OBJECTS[0]], dashboard: [SALES, SERVICE] });
  bundle.state = { status: 'none' };
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
});

describe('a dashboard route reads from the app bundle and asks its widgets\' objects by name (objectstack#28784)', () => {
  it('(a) a bundled dashboard opens with no dashboard list, no whole object list and no view list', async () => {
    boot(`/apps/${CRM}/dashboard/sales`);
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('pipeline,won'));

    expect(server.calls).not.toContain('dashboard');
    expect(server.calls).not.toContain('view');
    expect(objectCalls()).not.toContain('object');
    // Its widgets name no object: nothing is asked by name.
    expect(objectCalls().filter((c) => c.startsWith('object/'))).toEqual([]);
  });

  it('(b) asks which widget objects exist in one ?names= read and leaves out a widget whose object is absent, with no by-name read of it', async () => {
    boot(`/apps/${CRM}/dashboard/service`);
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('cases,plain'));

    expect(screen.getByTestId('dashboard-widgets')).not.toHaveTextContent('cloud');
    expect(objectCalls()).toContain('object?names=crm_case,cloud_only');
    // An object this runtime does not register is never asked by name: that
    // read answers 404 on every open (a cloud-only `requiresObject`).
    expect(objectCalls()).not.toContain('object/cloud_only');
    // A served widget object joins the route's scope from that read
    // (objectstack#35306): it is not asked again by name.
    expect(objectCalls()).not.toContain('object/crm_case');
    expect(objectCalls()).not.toContain('object');
    expect(server.calls).not.toContain('dashboard');
  });

  it('(c) CONTROL: a dashboard the bundle does not hold is read from the list, prefer-local, still without the whole object list', async () => {
    boot(`/apps/${CRM}/dashboard/shared`);
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('ours'));

    expect(server.calls).toContain('dashboard');
    expect(objectCalls()).not.toContain('object');
  });
});

describe('the refresh pulse a write announces keeps the drawn dashboard mounted (objectstack#43577)', () => {
  it('a bundled dashboard stays drawn, one mount, while the bundle reloads, and takes the reloaded document', async () => {
    boot(`/apps/${CRM}/dashboard/sales`);
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('pipeline,won'));
    const node = screen.getByTestId('dashboard-widgets');

    server.apps = [{ ...(server.apps[0] as object), label: 'CRM renamed' }];
    act(() => emitMetadataRefresh());
    // The pulse's re-read of the apps is drawn; the bundle is still on the wire.
    await waitFor(() => expect(screen.getByTestId('served')).toHaveTextContent('CRM renamed'));
    expect(bundle.state.status).toBe('pending');
    expect(screen.queryByTestId('route-metadata-skeleton')).toBeNull();
    expect(screen.getByTestId('dashboard-widgets')).toBe(node);

    server.bundleItems = () => itemsOf({ object: [OBJECTS[0]], dashboard: [{ ...SALES, widgets: [SALES.widgets[0]] }, SERVICE] });
    await act(async () => server.landReload!());
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent(/^pipeline$/));
    expect(screen.getByTestId('dashboard-widgets')).toBe(node);
    expect(drawn.mounts).toBe(1);
    // It was never read from the list meanwhile.
    expect(server.calls).not.toContain('dashboard');
  });

  it('so does one the bundle does not hold, read from the list, which refetches in place', async () => {
    boot(`/apps/${CRM}/dashboard/shared`);
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('ours'));
    const node = screen.getByTestId('dashboard-widgets');

    server.dashboards = [{ ...SHARED[1], widgets: [...SHARED[1].widgets, { id: 'added', type: 'metric', dataset: 'x' }] }];
    act(() => emitMetadataRefresh());
    // The list's refetch is drawn in place; the bundle is still on the wire.
    await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toHaveTextContent('ours,added'));
    expect(bundle.state.status).toBe('pending');
    expect(screen.getByTestId('dashboard-widgets')).toBe(node);

    server.bundleItems = () => itemsOf({ object: [OBJECTS[0]], dashboard: [{ ...SALES, label: 'Sales reloaded' }, SERVICE] });
    await act(async () => server.landReload!());
    // The reloaded bundle is drawn.
    await waitFor(() => expect(screen.getByTestId('served')).toHaveTextContent('Sales reloaded'));
    expect(screen.getByTestId('dashboard-widgets')).toBe(node);
    expect(drawn.mounts).toBe(1);
  });
});
