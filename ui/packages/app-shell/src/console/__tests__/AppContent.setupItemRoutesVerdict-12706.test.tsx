// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A caller the Setup app refuses gets the app's access verdict on Setup's item
 * pages, not the pages under another app's chrome (objectui#12706).
 *
 * ## The measured defect
 *
 * A plain member (no `setup.access`) opened `/apps/setup` and landed on the CRM
 * app's dashboard, under the CRM app's chrome; `/apps/setup/metadata/permission`
 * drew the permission-set list, and `/apps/setup/metadata/permission/NAME` and
 * `/apps/setup/metadata/position/NAME` drew the editors. The server refused
 * every read that matters (403), so it was a wrong screen, not an access hole.
 *
 * The cause: `AppContent` asked the app's access verdict only on its
 * `requestedAppMissing` branch, and that branch excludes every pseudo-route
 * (`isSpecialRoute`: create-app, a `system` or `metadata` segment, and the
 * whole `/apps/setup` subtree). For an ordinary app every nested route already
 * waits on the verdict; for Setup, no route did. A pseudo-route falls back to
 * the default launcher app, so `/apps/setup` ran the CRM app's landing.
 *
 * ## What is pinned
 *
 * The metadata-admin routes and Setup's root wait on the verdict for the app
 * the URL names, and draw `app-access-denied` on `denied` with nothing of the
 * page mounted. Every other verdict, and an admitted caller, render as before.
 * The approvals inbox and the record pages it links to stay reachable. The
 * server's notification links are `/system/approvals?request=ID`, which forward
 * onto `/apps/setup/system/approvals`; that inbox moves on to the member's own
 * app (objectstack#35505), and an older record link under the Setup segment
 * stays outside this gate.
 *
 * ## Why the route is stubbed at the TRANSPORT
 *
 * As in `AppContent.deniedVsUnpublished.test.tsx`: a real `ObjectStackAdapter`
 * over a stubbed `fetch`, so the verdict comes from the real probe reading the
 * real envelope, not from a fixture of its own conclusion.
 *
 * NOTE ON SCOPE: this file measures WHICH SURFACE renders. `ConsoleLayout` and
 * the lazy pages are stubbed; each stub counts its mounts, so "nothing of the
 * page mounted" is a count, not the absence of a test id at one instant.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useParams } from 'react-router-dom';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';

// ---------------------------------------------------------------------------
// Mocks — everything that takes part in the DECISION stays real.
// ---------------------------------------------------------------------------

/** How many times each stubbed page mounted, by test id. */
const mounts: Record<string, number> = {};
const counted = (testId: string, text?: string) => {
  mounts[testId] = (mounts[testId] ?? 0) + 1;
  return <div data-testid={testId}>{text}</div>;
};

// AGENTS.md §测试纪律 — the lazy page modules are stubbed so no unbounded
// `import()` races a bounded `findBy` window.
vi.mock('../../views/metadata-admin', () => ({
  MetadataDirectoryPage: () => counted('metadata-directory-page'),
  MetadataResourceListPage: () => {
    const { type } = useParams<{ type?: string }>();
    return counted('metadata-resource-list-page', type);
  },
  MetadataResourceEditPage: () => {
    const { type, name } = useParams<{ type?: string; name?: string }>();
    return counted('metadata-resource-edit-page', `${type}/${name}`);
  },
  MetadataResourceHistoryPage: () => counted('metadata-resource-history-page'),
  MetadataDiagnosticsPage: () => counted('metadata-diagnostics-page'),
}));
vi.mock('../../views/RecordDetailView', () => ({
  RecordDetailView: () => {
    const { objectName, recordId } = useParams<{ objectName?: string; recordId?: string }>();
    return counted('record-detail-view', `${objectName}/${recordId}`);
  },
}));
vi.mock('../../views/ObjectView', () => ({
  ObjectView: () => {
    const { objectName } = useParams<{ objectName?: string }>();
    return counted('object-view', objectName);
  },
}));
vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => <div data-testid="create-app-page" />,
  EditAppPage: () => <div data-testid="edit-app-page" />,
  DashboardDesignPage: () => <div data-testid="dashboard-design-page" />,
}));

vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ activeAppName, children }: { activeAppName?: string; children?: React.ReactNode }) => (
    <div data-testid="console-layout" data-active-app={activeAppName}>
      <header>chrome</header>
      {children}
    </div>
  ),
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    objectPluralLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name,
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u_member', name: 'Member', email: 'member@example.com', role: 'member' },
    getAuthConfig: async () => ({ features: {} }),
    activeOrganization: { id: 'org_1', name: 'Org' },
  }),
  // The least-privileged value, so nothing here is an admin-only result.
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

// ---------------------------------------------------------------------------
// The transport. One stubbed `fetch` behind a real adapter + real client.
// ---------------------------------------------------------------------------

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** `GET /api/v1/meta/app/:name` for an app that exists and refuses this session. */
const deniedBody = (app: string) => ({
  success: false,
  error: { code: 'PERMISSION_DENIED', message: `You do not have permission to open the '${app}' app.` },
});
/** …and for a name with nothing behind it. */
const ABSENT_BODY = {
  error: { code: 'RESOURCE_NOT_FOUND', message: 'Metadata item not found or access denied.' },
};

/** URLs the by-name meta route was asked for, in order. */
let metaItemRequests: string[] = [];
/** How the by-name route answers, per app name; unlisted names are absent. */
let byName: Record<string, () => Response> = {};

function makeAdapter() {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      return json(200, { success: true, data: { version: 'v0', routes: {}, capabilities: {} } });
    }
    // objectstack#27627 — entering an app loads its metadata bundle; that is
    // not the by-name read this file asks about, and it answers as refused.
    if (/\/api\/v1\/meta\/app\/[^/?]+\/bundle$/.test(url)) return json(404, ABSENT_BODY);
    const item = /\/api\/v1\/meta\/app\/([^/?]+)/.exec(url);
    if (item) {
      metaItemRequests.push(url);
      const answer = byName[decodeURIComponent(item[1])];
      return answer ? answer() : json(404, ABSENT_BODY);
    }
    // Nothing else is part of this question; a loud 500 keeps an unexpected
    // call from passing as a silent success.
    return json(500, { error: { code: 'UNEXPECTED_REQUEST', message: url } });
  });
  return new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetchImpl });
}

let adapter: unknown = null;
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

/**
 * The list as the SERVER hands it to this session: an app the session may not
 * open is simply ABSENT (`filterAppForUser`). The member's one app is CRM, the
 * launcher's default, which a pseudo-route falls back to.
 */
const CRM_APP = {
  name: 'crm',
  label: 'CRM',
  isDefault: true,
  navigation: [{ id: 'nav_leads', type: 'object', objectName: 'crm_lead', label: 'Leads' }],
};
const SETUP_APP = { name: 'setup', label: 'Setup', navigation: [] };
let metadataApps: unknown[] = [];
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({
    apps: metadataApps,
    objects: [],
    loading: false,
    ensureType: undefined,
    error: null,
    refresh: vi.fn(async () => {}),
  }),
}));

// objectstack#35505 — the reader's current and last used app, which the inbox
// under the `setup` alias moves to; neither names an app unless a case says.
let currentAppNameFixture: string | undefined;
let lastAppFixture: string | null = null;
vi.mock('../../context/NavigationContext', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigationContext: () => ({ currentAppName: currentAppNameFixture, setCurrentAppName: () => {}, setContext: () => {} }),
}));
vi.mock('../../context/LastAppProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLastApp: () => ({ lastApp: lastAppFixture, settled: true, rememberApp: () => {} }),
}));

// The console's preview and authoring code loads `@objectstack/lint` lazily;
// warmed here so its first load is paid at import, not inside a test's clock.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { AppContent } from '../AppContent';

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <div data-testid="pathname">{location.pathname}</div>
      <div data-testid="search">{location.search}</div>
    </>
  );
}

/** The host's `system/approvals` route, as `apps/console`'s `systemRoutes` mounts it. */
function ApprovalsInboxStub() {
  return counted('approvals-inbox-page');
}
const hostSystemRoutes = <Route path="system/approvals" element={<ApprovalsInboxStub />} />;

function renderConsoleAt(initialUrl: string) {
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <LocationProbe />
      <Routes>
        <Route
          path="/apps/:appName/*"
          element={<AppContent extraRoutes={hostSystemRoutes} extraRoutesNoApp={hostSystemRoutes} />}
        />
        <Route path="/home" element={<div data-testid="home-launcher">home</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const pathname = () => screen.getByTestId('pathname').textContent;

/** Every page stub this file counts; a refused caller mounts none of them. */
const PAGE_STUBS = [
  'metadata-directory-page',
  'metadata-resource-list-page',
  'metadata-resource-edit-page',
  'object-view',
  'record-detail-view',
];
const pagesMounted = () => PAGE_STUBS.filter((id) => (mounts[id] ?? 0) > 0);

describe('AppContent — Setup\'s item routes wait on the app\'s access verdict (objectui#12706)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of Object.keys(mounts)) delete mounts[k];
    currentAppNameFixture = undefined;
    lastAppFixture = null;
    metadataApps = [CRM_APP];
    metaItemRequests = [];
    byName = { setup: () => json(403, deniedBody('setup')) };
    adapter = makeAdapter();
  });

  it.each([
    ['the permission-set editor', '/apps/setup/metadata/permission/crm_sales_user'],
    ['the position editor', '/apps/setup/metadata/position/sales_rep'],
    ['a metadata list', '/apps/setup/metadata/permission'],
    ['the metadata directory', '/apps/setup/metadata'],
  ])('a refused caller gets app-access-denied on %s, with nothing of the page mounted', async (_label, url) => {
    renderConsoleAt(`${url}?scope=environment`);

    expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('console-layout')).not.toBeInTheDocument();
    expect(pagesMounted()).toEqual([]);
    // The verdict asked is Setup's, the app the URL names, never the fallback's.
    expect(metaItemRequests).toHaveLength(1);
    expect(metaItemRequests[0]).toContain('/api/v1/meta/app/setup');
    // The URL is left as the caller typed it.
    expect(pathname()).toBe(url);
  });

  it('a refused caller opening Setup\'s root gets app-access-denied, not the default app\'s landing', async () => {
    // Before this card the same URL ran the CRM app's landing and moved the URL
    // onto it (`/apps/setup/crm_lead`), under the CRM app's chrome.
    renderConsoleAt('/apps/setup');

    expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('console-layout')).not.toBeInTheDocument();
    expect(pagesMounted()).toEqual([]);
    expect(pathname()).toBe('/apps/setup');
    // The screen owns its way back (it renders above `ConsoleLayout`).
    expect(screen.getByTestId('app-access-denied-home')).toBeInTheDocument();
  });

  it('a legacy metadata spelling under the refused app gets the same verdict', async () => {
    renderConsoleAt('/apps/setup/component/metadata/resource/crm_sales_user?type=permission');

    expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
    expect(pagesMounted()).toEqual([]);
  });

  it('the verdict is the app\'s own, not a Setup rule: another refused app\'s metadata route is refused too', async () => {
    byName.finance = () => json(403, deniedBody('finance'));

    renderConsoleAt('/apps/finance/metadata/object');

    expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
    expect(pagesMounted()).toEqual([]);
    expect(metaItemRequests[0]).toContain('/api/v1/meta/app/finance');
  });

  it('CONTROL — an admitted caller gets the page, and nothing is probed', async () => {
    metadataApps = [CRM_APP, SETUP_APP];

    // A datasource item: since objectstack ADR-0146 D1 (N-28) the datasource's
    // are the item pages Setup still draws (every other one opens Studio).
    renderConsoleAt('/apps/setup/metadata/datasource/main');

    expect(await screen.findByTestId('metadata-resource-edit-page')).toHaveTextContent('datasource/main');
    expect(screen.getByTestId('console-layout')).toHaveAttribute('data-active-app', 'setup');
    expect(screen.queryByTestId('app-access-denied')).not.toBeInTheDocument();
    expect(metaItemRequests).toEqual([]);
  });

  it('CONTROL — a server that has no such app changes nothing: the page renders as before', async () => {
    // A 404 is not a refusal; the pseudo-route keeps its default-app fallback.
    byName = {};

    renderConsoleAt('/apps/setup/metadata/datasource');

    expect(await screen.findByTestId('metadata-resource-list-page')).toHaveTextContent('datasource');
    expect(screen.getByTestId('console-layout')).toHaveAttribute('data-active-app', 'crm');
    expect(screen.queryByTestId('app-access-denied')).not.toBeInTheDocument();
  });

  // objectstack#35505 (ruling option A) — flipped: this pinned the inbox
  // drawing under the Setup segment. It now moves to the member's own app.
  it('CONTROL — the approvals inbox stays reachable for a refused caller, in the caller\'s own app', async () => {
    renderConsoleAt('/apps/setup/system/approvals');

    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/crm/system/approvals');
    expect(screen.queryByTestId('app-access-denied')).not.toBeInTheDocument();
    expect(metaItemRequests).toEqual([]);
  });

  it('CONTROL — the record page the inbox links to stays reachable for a refused caller', async () => {
    // `ApprovalsInboxPage` opens a request's record at `/apps/setup/OBJECT/record/ID`.
    renderConsoleAt('/apps/setup/crm_opportunity/record/opp_000001');

    expect(await screen.findByTestId('record-detail-view')).toHaveTextContent('crm_opportunity/opp_000001');
    expect(screen.queryByTestId('app-access-denied')).not.toBeInTheDocument();
    expect(metaItemRequests).toEqual([]);
  });
});

/**
 * objectstack#35505 (ruling option A, item 1) — `/apps/setup/system/approvals`,
 * where the server's `/system/approvals?request=ID` links forward, names no
 * source app: it moves to the current app, then the last used app, then the
 * first, keeping the request; Setup only when it is the current or last app.
 */
describe('AppContent — the approvals inbox under the setup alias opens in the reader\'s app (objectstack#35505)', () => {
  const HR_APP = { name: 'hr', label: 'HR', navigation: [{ id: 'nav_people', type: 'object', objectName: 'hr_person', label: 'People' }] };
  const SETUP_BY_PACKAGE = { ...SETUP_APP, _packageId: 'com.objectstack.setup' };

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of Object.keys(mounts)) delete mounts[k];
    currentAppNameFixture = undefined;
    lastAppFixture = null;
    metadataApps = [CRM_APP, HR_APP, SETUP_BY_PACKAGE];
    metaItemRequests = [];
    byName = {};
    adapter = makeAdapter();
  });

  it('tier 4 — nothing current or last: the first app, the request kept', async () => {
    renderConsoleAt('/apps/setup/system/approvals?request=req_1');
    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/crm/system/approvals');
    expect(screen.getByTestId('search').textContent).toBe('?request=req_1');
  });

  it('tier 3 — the last used app, ahead of the first', async () => {
    lastAppFixture = 'hr';
    renderConsoleAt('/apps/setup/system/approvals?request=req_1');
    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/hr/system/approvals');
  });

  it('tier 2 — the current app, ahead of the last used app', async () => {
    currentAppNameFixture = 'crm';
    lastAppFixture = 'hr';
    renderConsoleAt('/apps/setup/system/approvals');
    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/crm/system/approvals');
  });

  it('Setup as the current app keeps the inbox in Setup, at its own address (ruling item 3)', async () => {
    currentAppNameFixture = 'setup';
    renderConsoleAt('/apps/setup/system/approvals');
    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/com.objectstack.setup/system/approvals');
  });

  it('CONTROL — Setup\'s own address is a reader in Setup and is not moved', async () => {
    lastAppFixture = 'hr';
    renderConsoleAt('/apps/com.objectstack.setup/system/approvals');
    expect(await screen.findByTestId('approvals-inbox-page')).toBeInTheDocument();
    expect(pathname()).toBe('/apps/com.objectstack.setup/system/approvals');
  });
});

/**
 * objectstack#47411 — Setup's own dashboards, pages, reports and component
 * pages are menu entries of the Setup app: a member the app refuses gets the
 * refusal there too, never the page in another app's frame.
 */
describe("AppContent — Setup's menu pages wait on the app's access verdict (objectstack#47411)", () => {
  const MENU_PAGES = [
    ['a dashboard', '/apps/setup/dashboard/system_overview'],
    ['a page', '/apps/setup/page/cloud_connection_settings'],
    ['a report', '/apps/setup/report/login_history'],
    ['a component page', '/apps/setup/component/security/access-overview'],
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of Object.keys(mounts)) delete mounts[k];
    currentAppNameFixture = undefined;
    lastAppFixture = null;
    metadataApps = [CRM_APP];
    metaItemRequests = [];
    byName = { setup: () => json(403, deniedBody('setup')) };
    adapter = makeAdapter();
  });

  it.each(MENU_PAGES)('a refused caller gets app-access-denied on %s, at the address as typed', async (_label, url) => {
    renderConsoleAt(url);
    expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
    expect(screen.queryByTestId('console-layout')).not.toBeInTheDocument();
    expect(metaItemRequests[0]).toContain('/api/v1/meta/app/setup');
    expect(pathname()).toBe(url);
  });

  it.each(MENU_PAGES)('until the verdict is back no app frame is drawn on %s', async (_label, url) => {
    const gate: { open?: () => void } = {};
    const verdict = new Promise<void>((resolve) => { gate.open = resolve; });
    const real = adapter as { probeMetaItemAccess: (type: string, name: string) => Promise<unknown> };
    const probe = real.probeMetaItemAccess.bind(real);
    const asked = vi.fn();
    real.probeMetaItemAccess = async (type, name) => {
      asked(type, name);
      await verdict;
      return probe(type, name);
    };
    // Every frame drawn while the verdict is out is watched, not one instant.
    let framed = false;
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-testid="console-layout"]')) framed = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      renderConsoleAt(url);
      await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('app', 'setup'));
      expect(screen.queryByTestId('console-layout')).not.toBeInTheDocument();
      expect(screen.queryByTestId('app-access-denied')).not.toBeInTheDocument();
      gate.open?.();
      expect(await screen.findByTestId('app-access-denied')).toBeInTheDocument();
      expect(framed).toBe(false);
    } finally {
      watch.disconnect();
    }
  });
});
