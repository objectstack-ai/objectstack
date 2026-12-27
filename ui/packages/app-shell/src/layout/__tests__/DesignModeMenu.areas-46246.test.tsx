// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The menu of an app that has areas, under the design mode (objectstack#46246):
 * the sidebar draws the editor for it as for any app, one area at a time; the
 * app menu then lists the areas alone and only changes the menu being edited;
 * an entry goes to another area from its 「⋮」. And the way back to the
 * package's own menu, for an installed app customized here.
 *
 * The real sidebar, app menu, editor, mode and save; the metadata client and
 * the package doors are fakes that record what is written.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, type To } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import '../../specApiSchemas';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(options?.[name] ?? '')),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'ada', isPlatformAdmin: true }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ can: () => true, hasCapabilities: () => true }),
}));
const state = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  stored: {} as Record<string, unknown>,
  unread: false,
  refuse: false,
  written: [] as unknown[][],
  translations: [] as Array<Record<string, unknown>>,
}));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps: [state.app, OTHER], objects: [] }) }));

vi.mock('../../providers/ExpressionProvider', () => ({
  useExpressionContext: () => ({ evaluator: null }),
  // Mirrors the real evaluateVisibility's literal handling — enough for
  // fixtures gating with `visible: false`.
  evaluateVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));

vi.mock('../../utils', () => ({
  resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : ''),
  matchAppBySegment: (apps: Array<{ name?: string }>, segment?: string) =>
    apps.find((a) => a?.name === segment),
  appRouteSegment: (app: { name?: string }) => app?.name,
}));

// Lazy lucide DynamicIcon would suspend mid-test; a null icon is enough here.
vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));

vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [] }) }));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: [], removeFavorite: vi.fn() }),
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ togglePin: vi.fn(), applyPins: (items: unknown) => items }),
}));
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => () => {},
}));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'crm' }),
}));
// The sidebar also imports the per-selector scope-key derivation (#3500) to
// build Studio's home link; keep those exports on the mock or the module is
// missing them at import time.
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: () => null,
}));

// The app menu's own neighbours: none of them is this file's subject.
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLauncherApps: (apps: unknown[]) => ({ apps }) }));
vi.mock('../../hooks/useAddAppEntries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAddAppEntries: () => [],
  useMayAddApp: () => false,
}));
vi.mock('../../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioEntryGate: () => null,
}));
vi.mock('../ShellPageActions', () => ({ useAppStudioEntry: () => ({ entry: null }) }));
vi.mock('../InboxBell', () => ({ InboxBell: () => null }));
vi.mock('../AccountMenu', () => ({ AccountMenu: () => null }));

const client = vi.hoisted(() => ({
  list: async (type: string) => (type === 'translation' ? state.translations : []),
  listDrafts: async () => [],
  getDraft: async () => null,
  layered: async (type: string) => {
    if (type !== 'app' || state.unread) return { code: null, overlay: null, overlayScope: null, effective: null };
    return { code: state.stored, effective: state.stored };
  },
  get: async () => null,
  save: async (...args: unknown[]) => {
    if (state.refuse) throw new Error('refused');
    state.written.push(['save', ...args]);
  },
  publish: async (...args: unknown[]) => void state.written.push(['publish', ...args]),
  reset: async (...args: unknown[]) => void state.written.push(['reset', ...args]),
}));
vi.mock('../../views/metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('../../views/studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: async (base: string) => ({ basePackageId: base, packageId: `${base}.custom`, created: false, writable: true }),
}));
vi.mock('../../views/studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: async () =>
    new Map([['com.acme.erp', { id: 'com.acme.erp', name: 'ERP', writable: true, manifest: { version: '1.0.0' } }]]),
}));
vi.mock('../../views/studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => false,
}));

import { DesignModeBar } from '../DesignModeBar';
import { DesignModeProvider, useDesignModeController } from '../designMode';
import { designModeAddDashboardArrival } from '../designModeArrival';
import { useDesignModeArrival } from '../useDesignModeArrival';
import { __resetDefaultLocale, menuTranslationName } from '../designModeMenuSave';
import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';

const object = (id: string, label: string) => ({ id, type: 'object', objectName: id, label });
const AREAS = [
  { id: 'stock', label: 'Stock', navigation: [object('item', 'Items'), object('move', 'Moves')] },
  { id: 'sales', label: 'Sales', navigation: [{ id: 'daily', type: 'group', label: 'Daily', children: [object('order', 'Orders')] }] },
  { id: 'books', label: 'Books', navigation: [object('ledger', 'Ledger')] },
  { id: 'spare', label: 'Spare', navigation: [] },
];
const APP = { name: 'crm', label: 'ERP', active: true, _packageId: 'com.acme.erp' };
const OTHER = { name: 'hr', label: 'HR', active: true, navigation: [] };

const where = { path: '' };
function Shell() {
  const location = useLocation();
  React.useEffect(() => void (where.path = location.pathname));
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/com.acme.erp', enabled: true });
  useDesignModeArrival(mode, true);
  // As a metadata refresh does: the same address, the app as it is served now.
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  return (
    <DesignModeProvider value={mode}>
      <button onClick={redraw}>refresh</button>
      {mode.active ? <DesignModeBar mode={mode} /> : <button onClick={mode.enter}>enter</button>}
      <SidebarProvider>
        <UnifiedSidebar activeAppName="crm" railOverlay />
      </SidebarProvider>
    </DesignModeProvider>
  );
}

// eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask, waits for no time
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
/** The app as served (`served`, by default without what `books` holds) and as stored; in the design mode. */
async function design(path: To & string = '/apps/com.acme.erp', served: Record<string, unknown> = { areas: AREAS.slice(0, 2) }, stored: Record<string, unknown> = { areas: AREAS }) {
  state.app = { ...APP, ...served };
  state.stored = { name: 'crm', label: 'ERP', ...stored };
  render(
    <MemoryRouter initialEntries={[path]}>
      <Shell />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('enter'));
  await screen.findByTestId('design-mode-menu');
  await flush();
  await flush();
}
const head = () => screen.getByTestId('sidebar-app-menu-trigger');
const rows = () =>
  [...screen.getByTestId('design-mode-menu').querySelectorAll('[data-testid^="design-menu-entry-"]')].map((row) =>
    row.getAttribute('data-testid')!.slice('design-menu-entry-'.length),
  );
const tiles = () => {
  fireEvent.keyDown(head(), { key: 'Enter' });
  return within(screen.getByTestId('sidebar-app-menu')).getAllByRole('menuitem');
};
async function pickArea(name: string) {
  fireEvent.click(tiles().find((tile) => tile.textContent!.startsWith(name))!);
  await flush();
}
async function openActions(id: string) {
  fireEvent.pointerDown(within(screen.getByTestId(`design-menu-entry-${id}`)).getByTestId('design-menu-actions'), {
    button: 0,
    pointerType: 'mouse',
  });
  await flush();
}
async function moveToArea(id: string, area: string) {
  await openActions(id);
  fireEvent.keyDown(screen.getByTestId('design-menu-move-to-area'), { key: 'ArrowRight' });
  fireEvent.click(await screen.findByTestId(`design-menu-move-to-area-${area}`));
  await flush();
}
async function save() {
  fireEvent.click(screen.getByTestId('design-mode-save'));
  await waitFor(() => expect(state.written.at(-1)?.[0]).toBe('publish'));
  await flush();
}
const savedAreas = () =>
  Object.fromEntries(
    (state.written.find(([c]) => c === 'save')![3] as { areas: Array<{ id: string; navigation: Array<{ id: string }> }> }).areas.map((a) => [
      a.id,
      a.navigation.map((e) => e.id),
    ]),
  );

beforeEach(() => {
  state.written.length = 0;
  state.translations = [];
  state.unread = false;
  state.refuse = false;
  where.path = '';
  localStorage.clear();
  // An entry chosen on a narrow window folds the sidebar, and the cookie keeps it folded for the next test.
  document.cookie = 'sidebar_state=; path=/; max-age=0';
  __resetDefaultLocale();
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: !query.includes('max-width'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  );
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data: { locales: [{ code: 'en', label: 'en', isDefault: true }] } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the menu of an app with areas under the design mode (objectstack#46246)', () => {
  it('edits the area of the page on screen, and names it', async () => {
    await design('/apps/com.acme.erp/order');
    expect(head()).toHaveTextContent('ERP/Sales');
    expect(rows()).toEqual(['order']);
    expect(screen.getByTestId('design-menu-add-top')).toBeInTheDocument();
  });

  it('on a page of an area the app does not store, edits the first one and names it', async () => {
    const other = { id: 'platform:other', label: 'Other', navigation: [object('extra', 'Extra')] };
    await design('/apps/com.acme.erp/extra', { areas: [...AREAS.slice(0, 2), other] });
    expect(head()).toHaveTextContent('ERP/Stock');
    expect(rows()).toEqual(['item', 'move']);
    await moveToArea('move', 'sales');
    await save();
    expect(savedAreas()).toEqual({ stock: ['item'], sales: ['daily', 'move'], books: ['ledger'], spare: [] });
  });

  it('the app menu lists every stored area and nothing else; a press changes the menu, not the page', async () => {
    await design('/apps/com.acme.erp/item');
    expect(tiles().map((tile) => tile.getAttribute('title'))).toEqual([
      'Stock',
      'Sales',
      'Books: This area holds only menu items you may not open. They are kept as they are.',
      'Spare: This area is empty. People do not see it until it holds a menu item.',
    ]);
    expect(within(screen.getByTestId('sidebar-app-menu')).queryByText('HR')).toBeNull();
    fireEvent.click(screen.getByTestId('design-app-menu-area-spare'));
    await flush();
    expect(head()).toHaveTextContent('ERP/Spare');
    expect(rows()).toEqual([]);
    expect(screen.getByTestId('design-menu-area-note')).toHaveTextContent('This area is empty.');
    expect(where.path).toBe('/apps/com.acme.erp/item');
  });

  it('「Move to area」 puts an entry at the end of the other area, and 「Save」 writes both', async () => {
    await design('/apps/com.acme.erp/item');
    await moveToArea('move', 'sales');
    expect(rows()).toEqual(['item']);
    await pickArea('Sales');
    expect(rows()).toEqual(['order', 'move']);
    expect(state.written).toEqual([]);
    await save();
    expect(savedAreas()).toEqual({ stock: ['item'], sales: ['daily', 'move'], books: ['ledger'], spare: [] });
  });

  it('「Top level」 and the group list are the area’s own', async () => {
    await design('/apps/com.acme.erp/order');
    await openActions('order');
    fireEvent.keyDown(screen.getByText('Move to group'), { key: 'ArrowRight' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Top level' }));
    await flush();
    await save();
    expect(savedAreas()).toMatchObject({ sales: ['daily', 'order'], stock: ['item', 'move'] });
  });

  it('a group goes to another area with all it holds', async () => {
    await design('/apps/com.acme.erp/order');
    fireEvent.pointerDown(within(screen.getByTestId('design-menu-group-daily')).getByTestId('design-menu-group-actions'), {
      button: 0,
      pointerType: 'mouse',
    });
    await flush();
    fireEvent.keyDown(screen.getByTestId('design-menu-move-to-area'), { key: 'ArrowRight' });
    fireEvent.click(await screen.findByTestId('design-menu-move-to-area-stock'));
    await flush();
    expect(rows()).toEqual([]);
    await waitFor(() => expect(screen.getByTestId('design-menu-add-top')).toHaveFocus());
    await save();
    expect(state.written.find(([c]) => c === 'save')![3]).toMatchObject({
      areas: [{ id: 'stock', navigation: [...AREAS[0].navigation, AREAS[1].navigation[0]] }, { id: 'sales', navigation: [] }, {}, {}],
    });
  });

  it('an entry somebody else added is kept when the save is tried again after a refusal', async () => {
    await design('/apps/com.acme.erp/item');
    await moveToArea('move', 'sales');
    state.refuse = true;
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    await flush();
    const theirs = [{ ...AREAS[0], navigation: [...AREAS[0].navigation, object('lot', 'Lots')] }, ...AREAS.slice(1)];
    state.app = { ...state.app, areas: theirs.slice(0, 2) };
    state.stored = { ...state.stored, areas: theirs };
    fireEvent.click(screen.getByText('refresh'));
    await flush();
    state.refuse = false;
    await save();
    expect(savedAreas()).toEqual({ stock: ['item', 'lot'], sales: ['daily', 'move'], books: ['ledger'], spare: [] });
  });

  it('an app none of whose areas is served is edited from its stored ones', async () => {
    await design('/apps/com.acme.erp', { areas: [] });
    expect(head()).toHaveTextContent('ERP/Stock');
    expect(rows()).toEqual([]);
    expect(screen.getByTestId('design-menu-area-note')).toHaveTextContent('may not open');
    await pickArea('Spare');
    expect(screen.getByTestId('design-menu-area-note')).toHaveTextContent('This area is empty.');
  });

  it('an app with one area is named as an app without any, and an area with an empty group is empty', async () => {
    const one = { areas: [{ id: 'main', label: 'Main', navigation: [{ id: 'g', type: 'group', label: 'G', children: [] }] }] };
    await design('/apps/com.acme.erp', { areas: [] }, one);
    expect(screen.getByTestId('design-menu-area-note')).toHaveTextContent('This area is empty.');
    expect(head()).toHaveTextContent(/^ERP$/);
    tiles();
    expect(within(screen.getByTestId('sidebar-app-menu')).getByText('HR')).toBeInTheDocument();
  });

  it('arriving from Studio to add a dashboard opens the picker in the area on screen', async () => {
    state.app = { ...APP, areas: AREAS.slice(0, 2) };
    state.stored = { name: 'crm', label: 'ERP', areas: AREAS };
    render(
      <MemoryRouter initialEntries={[{ pathname: '/apps/com.acme.erp/order', state: designModeAddDashboardArrival(null) }]}>
        <Shell />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('design-menu-placeholder')).toBeInTheDocument();
    expect(head()).toHaveTextContent('ERP/Sales');
  });

  it('is read-only, and says why, while the stored app cannot be read', async () => {
    state.unread = true;
    await design('/apps/com.acme.erp/item');
    expect(screen.getByTestId('design-mode-menu')).toHaveTextContent('could not be read');
    expect(screen.queryByTestId('design-menu-add-top')).toBeNull();
    expect(rows()).toEqual(['item', 'move']);
  });

  it('an app of one menu: no area is named or offered, and its app menu lists the apps', async () => {
    const plain = { navigation: AREAS[0].navigation };
    await design('/apps/com.acme.erp/item', plain, plain);
    expect(rows()).toEqual(['item', 'move']);
    await openActions('item');
    expect(screen.queryByTestId('design-menu-move-to-area')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush();
    tiles();
    expect(within(screen.getByTestId('sidebar-app-menu')).getByText('HR')).toBeInTheDocument();
  });
});

describe('back to the package’s own menu (objectstack#46246)', () => {
  const customized = { areas: AREAS, _packageId: 'com.acme.erp', overrides: { package: 'com.acme.erp', basedOn: '1.0.0' } };

  it('a customized installed app offers it, says the whole app goes back, and removes the menu’s translations with it', async () => {
    const own = { name: menuTranslationName('crm', 'zh-CN'), locale: 'zh-CN' };
    state.translations = [own, { name: 'crm_other', locale: 'zh-CN' }];
    await design('/apps/com.acme.erp/item', customized);
    fireEvent.click(screen.getByTestId('design-menu-restore'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('every other setting changed here');
    fireEvent.click(within(dialog).getAllByRole('button').at(-1)!);
    await waitFor(() => expect(state.written).toHaveLength(4));
    const pair = { packageId: 'com.acme.erp.custom' };
    expect(state.written).toEqual([
      ['reset', 'translation', own.name, { state: 'draft', ...pair }],
      ['reset', 'translation', own.name, pair],
      ['reset', 'app', 'crm', { state: 'draft', ...pair }],
      ['reset', 'app', 'crm', pair],
    ]);
  });

  it('an app nobody customized offers none', async () => {
    await design('/apps/com.acme.erp/item');
    expect(screen.queryByTestId('design-menu-restore')).toBeNull();
  });
});
