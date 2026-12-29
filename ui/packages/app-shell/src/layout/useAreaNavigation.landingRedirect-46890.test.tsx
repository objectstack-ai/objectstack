// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46890 — an area picked while the app's root moves to its landing
 * page opens. Only a page the person went to takes the pick back.
 *
 * The router is the console's own (`BrowserRouter`), which writes an address
 * first and draws it in a transition, and the redirect is the one the real
 * `AppContent` makes at the app's root. `Held` keeps one address from being
 * drawn, as a slow page does, so a pick lands between the two every time.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
// The page reaches these dynamic imports; their first load is paid
// here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Routes, Route, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

// ui/AGENTS.md, test discipline: the lazy page modules are stubbed, so no
// unbounded `import()` races a bounded wait.
vi.mock('../views/metadata-admin', () => ({
  MetadataDirectoryPage: () => null,
  MetadataResourceListPage: () => null,
  MetadataResourceEditPage: () => null,
  MetadataResourceHistoryPage: () => null,
  MetadataDiagnosticsPage: () => null,
}));
vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => null,
  EditAppPage: () => null,
  DashboardDesignPage: () => null,
}));
vi.mock('../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../views/ObjectView', () => ({ ObjectView: () => null }));
vi.mock('../views/RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('../views/DashboardView', () => ({ DashboardView: () => <DashboardStub /> }));
// The frame is not the subject: it holds the area menu's hook and the page.
vi.mock('./ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => (
    <>
      <AreaButtons />
      {children}
    </>
  ),
}));

const translation = vi.hoisted(() => ({
  t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
}));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => translation,
}));
const auth = vi.hoisted(() => ({
  user: { id: 'ada', name: 'Ada', email: 'ada@example.com', role: 'member', positions: [] },
  getAuthConfig: async () => ({ features: {} }),
  activeOrganization: null,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

const adapter = vi.hoisted(() => ({
  findOne: vi.fn(),
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
}));
vi.mock('../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));
const actions = vi.hoisted(() => ({ execute: () => {}, runner: { registerHandler: () => {}, getContext: () => ({}) } }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useActionRunner: () => actions,
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

const entry = (id: string, objectName: string) => ({ id, type: 'object', label: id, objectName });
const erp = {
  name: 'erp',
  label: 'ERP',
  areas: [
    { id: 'accounts', label: 'Accounts', navigation: [{ id: 'home', type: 'dashboard', dashboardName: 'accounts_home', label: 'Home' }] },
    { id: 'costs', label: 'Costs', navigation: [entry('cost_list', 'cost')] },
    { id: 'stock', label: 'Stock', navigation: [entry('movements', 'movement')] },
  ],
};
vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => metadata,
}));
const metadata = { apps: [erp], objects: [], loading: false, ensureType: undefined, error: null, refresh: async () => {} };

import { AppContent } from '../console/AppContent';
import type { AppAreasView } from './appAreas';
import { rememberArea } from './areaPages';
import { useAreaNavigation } from './useAreaNavigation';

const ROOT = '/apps/erp';
const LANDING = `${ROOT}/dashboard/accounts_home`;
const RECORD = `${ROOT}/cost/record/7`;

const view = {
  app: erp,
  appKey: 'erp',
  basePath: ROOT,
  areas: erp.areas,
  gates: { evaluateVisibility: () => true, checkPermission: () => true, can: () => true },
} as unknown as AppAreasView;

function AreaButtons() {
  const { openArea } = useAreaNavigation();
  return (
    <>
      <button type="button" onClick={() => openArea(view, 'costs')}>Costs</button>
      <button type="button" onClick={() => openArea(view, 'stock')}>Stock</button>
      <Link to={`${ROOT}/plan`}>Plans</Link>
      <Link to={LANDING}>Home page</Link>
    </>
  );
}

/** The landing page, which may keep something of its own in its address. */
function DashboardStub() {
  const [, setSearch] = useSearchParams();
  return (
    <button type="button" onClick={() => setSearch({ range: 'month' }, { replace: true })}>
      Landing page
    </button>
  );
}

/** An address written and not drawn yet: React keeps the page before it on screen until `draw`. */
const held: { path: string | null; wait: Promise<void>; draw: () => void } = { path: null, wait: Promise.resolve(), draw: () => {} };
function hold(path: string) {
  held.path = path;
  held.wait = new Promise((resolve) => {
    held.draw = () => {
      held.path = null;
      resolve();
    };
  });
}
function Held() {
  const { pathname } = useLocation();
  if (pathname === held.path) React.use(held.wait);
  return <output aria-label="drawn">{pathname}</output>;
}

const allReadable = {
  authenticated: true,
  userId: 'ada',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: [],
  objects: { '*': { allowRead: true } },
  fields: {},
} as MePermissionsAuthenticatedResponse;

async function openApp() {
  await act(async () => {
    render(
      <MePermissionsProvider initialPermissions={allReadable}>
        <BrowserRouter>
          <React.Suspense fallback="loading">
            <Held />
            <Routes>
              <Route path="/apps/:appName/*" element={<AppContent />} />
              <Route path="*" element={null} />
            </Routes>
          </React.Suspense>
        </BrowserRouter>
      </MePermissionsProvider>,
    );
  });
}

const drawn = () => screen.getByRole('status', { name: 'drawn' }).textContent;
const written = () => window.location.pathname;
const press = (role: 'button' | 'link', name: string) =>
  act(async () => void fireEvent.click(screen.getByRole(role, { name })));
const draw = () => act(async () => held.draw());

/** The check of the record left open in Costs, answered when the case says so. */
let answer: (record: { id: string } | null) => Promise<void>;

beforeEach(() => {
  localStorage.clear();
  held.path = null;
  rememberArea({ userId: 'ada', orgId: null }, 'erp', 'costs', '/cost/record/7');
  adapter.findOne.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = (record) => act(async () => resolve(record));
      }),
  );
  window.history.replaceState(null, '', '/elsewhere');
  window.history.pushState(null, '', ROOT);
});

/** Opens the app at its root and picks Costs after the redirect is written, before it is drawn. */
async function pickBeforeTheRedirectIsDrawn() {
  hold(LANDING);
  await openApp();
  await waitFor(() => expect(written()).toBe(LANDING));
  expect(drawn()).toBe(ROOT);
  await press('button', 'Costs');
  expect(adapter.findOne).toHaveBeenCalledWith('cost', '7');
  await draw();
  await waitFor(() => expect(drawn()).toBe(LANDING));
}

/** Opens the app, lets it land, and picks Costs on the landing page. */
async function pickOnTheLandingPage() {
  await openApp();
  await waitFor(() => expect(drawn()).toBe(LANDING));
  await press('button', 'Costs');
}

describe("a pick outlives the app's own redirect to its landing page", () => {
  it('opens the record left open there', async () => {
    await pickBeforeTheRedirectIsDrawn();
    await answer({ id: '7' });
    await waitFor(() => expect(drawn()).toBe(RECORD));
  });

  it("opens the area's first page when the record is gone", async () => {
    await pickBeforeTheRedirectIsDrawn();
    await answer(null);
    await waitFor(() => expect(drawn()).toBe(`${ROOT}/cost`));
  });

  it('opens it also when the redirect is written only after the pick, and written twice', async () => {
    // `Navigate` can write its redirect again before the first one is drawn; here the second is drawn on its own.
    function Root() {
      const navigate = useNavigate();
      return <button type="button" onClick={() => navigate(LANDING, { replace: true })}>Land</button>;
    }
    function Landing() {
      const navigate = useNavigate();
      React.useLayoutEffect(() => void navigate(LANDING, { replace: true }), [navigate]);
      return null;
    }
    render(
      <BrowserRouter>
        <Held />
        <AreaButtons />
        <Routes>
          <Route path={ROOT} element={<Root />} />
          <Route path={LANDING} element={<Landing />} />
          <Route path="*" element={null} />
        </Routes>
      </BrowserRouter>,
    );
    await press('button', 'Costs');
    const replace = vi.spyOn(window.history, 'replaceState');
    await press('button', 'Land');
    expect(replace.mock.calls.map(([, , url]) => url)).toEqual([LANDING, LANDING]);
    replace.mockRestore();
    await answer({ id: '7' });
    await waitFor(() => expect(drawn()).toBe(RECORD));
  });

  it('opens it also when the landing page then writes something into its own address', async () => {
    await pickOnTheLandingPage();
    await press('button', 'Landing page');
    await waitFor(() => expect(window.location.search).toBe('?range=month'));
    await answer({ id: '7' });
    await waitFor(() => expect(drawn()).toBe(RECORD));
  });
});

describe('a page the person went to takes the pick back', () => {
  it('a link, pressed after the redirect was drawn', async () => {
    await pickBeforeTheRedirectIsDrawn();
    await press('link', 'Plans');
    await waitFor(() => expect(drawn()).toBe(`${ROOT}/plan`));
    await answer({ id: '7' });
    expect(written()).toBe(`${ROOT}/plan`);
  });

  it('a link to the page that is open already', async () => {
    await pickOnTheLandingPage();
    await press('link', 'Home page');
    await answer({ id: '7' });
    expect(written()).toBe(LANDING);
  });

  it('a link whose page is not drawn yet', async () => {
    await pickOnTheLandingPage();
    hold(`${ROOT}/plan`);
    await press('link', 'Plans');
    expect(drawn()).toBe(LANDING);
    await answer({ id: '7' });
    await draw();
    await waitFor(() => expect(drawn()).toBe(`${ROOT}/plan`));
    expect(written()).toBe(`${ROOT}/plan`);
  });

  it('Back, then Forward', async () => {
    await pickOnTheLandingPage();
    await press('link', 'Plans');
    await waitFor(() => expect(drawn()).toBe(`${ROOT}/plan`));
    await press('button', 'Costs');
    act(() => window.history.back());
    await waitFor(() => expect(drawn()).toBe(LANDING));
    await answer({ id: '7' });
    expect(written()).toBe(LANDING);
    await press('button', 'Costs');
    act(() => window.history.forward());
    await waitFor(() => expect(drawn()).toBe(`${ROOT}/plan`));
    await answer({ id: '7' });
    expect(written()).toBe(`${ROOT}/plan`);
  });
});

it('a second pick wins over the first, whatever the redirect does between them', async () => {
  await pickBeforeTheRedirectIsDrawn();
  await press('button', 'Stock');
  await waitFor(() => expect(drawn()).toBe(`${ROOT}/movement`));
  await answer({ id: '7' });
  expect(written()).toBe(`${ROOT}/movement`);
});
