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
/** The ordinary app menu, open. */
const appMenu = () => {
  fireEvent.keyDown(head(), { key: 'Enter' });
  return screen.getByTestId('sidebar-app-menu');
};
/** The panel of areas, open. */
async function panel() {
  if (!screen.queryByTestId('design-area-menu')) fireEvent.click(head());
  return screen.findByTestId('design-area-menu');
}
const tiles = async () =>
  [...(await panel()).querySelectorAll<HTMLElement>('[data-testid^="design-area-"]')].filter((el) => !/-actions-|-add$/.test(el.dataset.testid!));
async function pickArea(name: string) {
  fireEvent.click((await tiles()).find((tile) => tile.textContent!.startsWith(name))!);
  await flush();
}
/** An act of a tile's 「⋮」. */
async function areaAct(id: string, name: string) {
  await panel();
  fireEvent.pointerDown(screen.getByTestId(`design-area-actions-${id}`), { button: 0, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
  await flush();
}
async function nameArea(name: string, icon = '') {
  const dialog = await screen.findByTestId('design-area-name');
  fireEvent.change(within(dialog).getByLabelText(/^(Name|Name of the new area)$/), { target: { value: name } });
  if (icon) fireEvent.change(within(dialog).getByLabelText('Icon'), { target: { value: icon } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
  await flush();
}
const savedApp = () => state.written.find(([c, type]) => c === 'save' && type === 'app')![3] as Record<string, unknown> & { areas: Array<Record<string, unknown>> };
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
    expect(head()).toHaveAttribute('title', 'ERP / Sales');
    expect(rows()).toEqual(['order']);
    expect(screen.getByTestId('design-menu-add-top')).toBeInTheDocument();
  });

  it('on a page of an area the app does not store, edits the first one and names it', async () => {
    const other = { id: 'platform:other', label: 'Other', navigation: [object('extra', 'Extra')] };
    await design('/apps/com.acme.erp/extra', { areas: [...AREAS.slice(0, 2), other] });
    expect(head()).toHaveAttribute('title', 'ERP / Stock');
    expect(rows()).toEqual(['item', 'move']);
    await moveToArea('move', 'sales');
    await save();
    expect(savedAreas()).toEqual({ stock: ['item'], sales: ['daily', 'move'], books: ['ledger'], spare: [] });
  });

  it('the app menu lists every stored area and nothing else; a press changes the menu, not the page', async () => {
    await design('/apps/com.acme.erp/item');
    expect((await tiles()).map((tile) => tile.getAttribute('title'))).toEqual([
      'Stock',
      'Sales',
      'Books: This area holds only menu items you may not open. They are kept as they are.',
      'Spare: This area is empty. People do not see it until it holds a menu item.',
    ]);
    expect(screen.queryByText('HR')).toBeNull();
    fireEvent.click(screen.getByTestId('design-area-spare'));
    await flush();
    expect(head()).toHaveAttribute('title', 'ERP / Spare');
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
    expect(head()).toHaveAttribute('title', 'ERP / Stock');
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
    expect(within(appMenu()).getByText('HR')).toBeInTheDocument();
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
    expect(head()).toHaveAttribute('title', 'ERP / Sales');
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
    expect(within(appMenu()).getByText('HR')).toBeInTheDocument();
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

describe('the areas themselves under the design mode (objectstack#46246)', () => {
  const plain = { navigation: AREAS[0].navigation, landing: [{ item: 'item' }] };
  const names = async () => (await tiles()).map((tile) => tile.dataset.testid!.slice('design-area-'.length));

  it('adds one from the last tile, shows it, and gives the focus back to the first row', async () => {
    await design('/apps/com.acme.erp/item');
    fireEvent.click(within(await panel()).getByTestId('design-area-add'));
    const dialog = await screen.findByTestId('design-area-name');
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeDisabled();
    await nameArea('Quality', 'badge-check');
    expect(head()).toHaveAttribute('title', 'ERP / Quality');
    await waitFor(() => expect(head()).toHaveFocus());
    expect(where.path).toBe('/apps/com.acme.erp/item');
    await save();
    expect(savedApp().areas.slice(0, 4)).toEqual(AREAS);
    expect(savedApp().areas[4]).toEqual({ id: expect.stringMatching(/^area_[a-z0-9]{8,}$/), label: 'Quality', icon: 'badge-check', navigation: [] });
  });

  it('renames and moves one; the order saved is the order shown', async () => {
    await design('/apps/com.acme.erp/item');
    await areaAct('stock', 'Name and icon');
    await nameArea('Warehouse');
    expect(head()).toHaveAttribute('title', 'ERP / Warehouse');
    await areaAct('stock', 'Move later');
    expect(await names()).toEqual(['sales', 'stock', 'books', 'spare']);
    await save();
    expect(savedApp().areas).toEqual([AREAS[1], { ...AREAS[0], label: 'Warehouse' }, AREAS[2], AREAS[3]]);
  });

  it('a tile is moved from the keyboard; Escape puts it back and keeps the panel open', async () => {
    // No layout here: each tile's box is its place in the row.
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const at = this.tagName === 'LI' && this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
      return new DOMRect(at * 80, 0, 70, 60);
    });
    try {
      await design('/apps/com.acme.erp/item');
      await panel();
      // The drag listens on the document one macrotask after it starts.
      const key = async (code: string) => {
        fireEvent.keyDown(document.activeElement!, { code, key: code === 'Space' ? ' ' : code });
        await flush();
      };
      screen.getByTestId('design-area-stock').focus();
      await key('Space');
      await key('ArrowRight');
      await key('Escape');
      expect(await names()).toEqual(['stock', 'sales', 'books', 'spare']);
      expect(screen.getByTestId('design-area-menu')).toBeInTheDocument();
      await key('Space');
      await key('ArrowRight');
      await key('Space');
      expect(await names()).toEqual(['sales', 'stock', 'books', 'spare']);
    } finally {
      box.mockRestore();
    }
  });

  it('an area that got a group with an item this admin may not open is not taken off the menu', async () => {
    const areas = [AREAS[0], { ...AREAS[1], navigation: [{ id: 'daily', type: 'group', label: 'Daily', children: [object('order', 'Orders'), object('payroll', 'Payroll')] }] }, AREAS[3]];
    await design('/apps/com.acme.erp/order', { areas: AREAS.slice(0, 2) }, { areas });
    fireEvent.pointerDown(within(screen.getByTestId('design-menu-group-daily')).getByTestId('design-menu-group-actions'), { button: 0, pointerType: 'mouse' });
    await flush();
    fireEvent.keyDown(screen.getByTestId('design-menu-move-to-area'), { key: 'ArrowRight' });
    fireEvent.click(await screen.findByTestId('design-menu-move-to-area-spare'));
    await flush();
    // The area it left holds nothing now, so it goes without a question.
    await areaAct('spare', 'Delete area');
    expect(within(await screen.findByTestId('design-area-delete')).getByLabelText('Take them off the menu')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await flush();
    await areaAct('sales', 'Delete area');
    expect(screen.queryByTestId('design-area-delete')).toBeNull();
    expect(await names()).toEqual(['stock', 'spare']);
  });

  it('a new area that is still empty is there again after the save and a fresh start of the design mode', async () => {
    await design('/apps/com.acme.erp/item');
    fireEvent.click(within(await panel()).getByTestId('design-area-add'));
    await nameArea('Quality');
    await save();
    // Stored with nothing in it; people are served the areas they were.
    const { areas } = savedApp() as { areas: Array<{ id: string; navigation: unknown[] }> };
    expect(areas.at(-1)).toMatchObject({ label: 'Quality', navigation: [] });
    state.stored = { ...state.stored, areas };
    cleanup();
    await design('/apps/com.acme.erp/item', { areas: AREAS.slice(0, 2) }, { areas });
    expect(await names()).toEqual(areas.map((area) => area.id));
    expect(screen.getByTestId(`design-area-${areas.at(-1)!.id}`)).toHaveAttribute('title', expect.stringContaining('This area is empty.'));
  });

  it('「Cancel」 after a mix of these leaves the areas as they were', async () => {
    await design('/apps/com.acme.erp/item');
    await areaAct('stock', 'Move later');
    await areaAct('spare', 'Delete area');
    fireEvent.click(within(await panel()).getByTestId('design-area-add'));
    await nameArea('Quality');
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    await flush();
    const discard = screen.queryByRole('alertdialog');
    if (discard) fireEvent.click(within(discard).getAllByRole('button').at(-1)!);
    await flush();
    fireEvent.click(screen.getByText('enter'));
    await screen.findByTestId('design-mode-menu');
    await flush();
    await flush();
    expect(await names()).toEqual(['stock', 'sales', 'books', 'spare']);
    expect(state.written).toEqual([]);
  });

  it('deleting an empty area down to one gives the focus to the menu, once', async () => {
    await design('/apps/com.acme.erp/item', { areas: AREAS.slice(0, 1) }, { areas: [AREAS[0], AREAS[3]] });
    await areaAct('spare', 'Delete area');
    await waitFor(() => expect(screen.getByTestId('design-menu-add-top')).toHaveFocus());
    await openActions('item');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush();
    expect(screen.getByTestId('design-menu-add-top')).not.toHaveFocus();
  });

  it('deletes one into another: what this admin is not shown goes along, and taking it off the menu is refused', async () => {
    await design('/apps/com.acme.erp/item');
    await areaAct('books', 'Delete area');
    const dialog = await screen.findByTestId('design-area-delete');
    expect(within(dialog).getByLabelText('Take them off the menu')).toBeDisabled();
    expect(dialog).toHaveTextContent('may not open');
    fireEvent.click(within(dialog).getByTestId('design-area-delete-confirm'));
    await flush();
    expect(await names()).toEqual(['stock', 'sales', 'spare']);
    await save();
    expect(savedAreas()).toEqual({ stock: ['item', 'move', 'ledger'], sales: ['daily'], spare: [] });
  });

  it('deletes one with its items taken off the menu, and says when the app opens on one of them', async () => {
    const landing = [{ item: 'item' }];
    await design('/apps/com.acme.erp/order', { areas: AREAS.slice(0, 2), landing }, { areas: AREAS, landing });
    await areaAct('stock', 'Delete area');
    const dialog = await screen.findByTestId('design-area-delete');
    expect(screen.queryByTestId('design-area-delete-landing')).toBeNull();
    fireEvent.click(within(dialog).getByLabelText('Take them off the menu'));
    expect(screen.getByTestId('design-area-delete-landing')).toHaveTextContent('opens on one of these');
    fireEvent.click(within(dialog).getByTestId('design-area-delete-confirm'));
    await flush();
    expect(head()).toHaveAttribute('title', 'ERP / Sales');
    await save();
    expect(savedApp().areas).toEqual(AREAS.slice(1));
    expect(savedApp()).not.toHaveProperty('landing');
  });

  it('an empty one goes without a question', async () => {
    await design('/apps/com.acme.erp/item');
    await areaAct('spare', 'Delete area');
    expect(screen.queryByTestId('design-area-delete')).toBeNull();
    expect(await names()).toEqual(['stock', 'sales', 'books']);
  });

  it('an app of one menu ends with 「Add area」, which makes its menu the first of two areas', async () => {
    await design('/apps/com.acme.erp/item', plain, plain);
    fireEvent.click(screen.getByTestId('design-menu-add-area'));
    const dialog = await screen.findByTestId('design-area-name');
    expect(within(dialog).getByLabelText('Name for the current menu')).toHaveValue('ERP');
    await nameArea('Quality');
    // The menu there was stays on screen, under the app's name.
    expect(head()).toHaveAttribute('title', 'ERP / ERP');
    expect(rows()).toEqual(['item', 'move']);
    expect(screen.queryByTestId('design-menu-add-area')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('design-menu-add-top')).toHaveFocus());
    const [first, second] = await names();
    await moveToArea('move', second);
    await save();
    expect(savedApp()).toMatchObject({
      landing: plain.landing,
      areas: [
        { id: first, label: 'ERP', navigation: [plain.navigation[0]] },
        { id: second, label: 'Quality', navigation: [plain.navigation[1]] },
      ],
    });
    expect(savedApp()).not.toHaveProperty('navigation');
  });

  it('adding the first area and deleting it again leaves nothing to save', async () => {
    await design('/apps/com.acme.erp/item', plain, plain);
    fireEvent.click(screen.getByTestId('design-menu-add-area'));
    await nameArea('Quality');
    const [, second] = await names();
    await areaAct(second, 'Delete area');
    expect(head()).toHaveTextContent(/^ERP$/);
    expect(rows()).toEqual(['item', 'move']);
    expect(screen.getByTestId('design-menu-add-area')).toBeInTheDocument();
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
  });

  it('what is in no area is one more area at the end, shown and not changed', async () => {
    await design('/apps/com.acme.erp/extra', { areas: AREAS.slice(0, 2), navigation: [object('extra', 'Extra')] });
    // The page on screen is one of it (objectstack#46266).
    expect(head()).toHaveAttribute('title', 'ERP / Other');
    expect(rows()).toEqual(['extra']);
    expect(screen.getByTestId('design-menu-area-note')).toHaveTextContent('They cannot be changed here.');
    expect(within(screen.getByTestId('design-mode-menu')).queryByTestId('design-menu-actions')).toBeNull();
    expect(screen.queryByTestId('design-menu-add-top')).toBeNull();
    expect(await names()).toEqual(['stock', 'sales', 'books', 'spare', 'platform:other']);
    expect(screen.queryByTestId('design-area-actions-platform:other')).toBeNull();
    // The last area of the app's own has nowhere later to go.
    fireEvent.pointerDown(screen.getByTestId('design-area-actions-spare'), { button: 0, pointerType: 'mouse' });
    await flush();
    expect(screen.getByRole('menuitem', { name: 'Move later' })).toHaveAttribute('data-disabled');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await flush();
    fireEvent.click(screen.getByTestId('design-area-stock'));
    await flush();
    await openActions('item');
    fireEvent.keyDown(screen.getByTestId('design-menu-move-to-area'), { key: 'ArrowRight' });
    await screen.findByTestId('design-menu-move-to-area-sales');
    expect(screen.queryByTestId('design-menu-move-to-area-platform:other')).toBeNull();
    fireEvent.click(screen.getByTestId('design-menu-move-to-area-sales'));
    await flush();
    await save();
    expect(savedAreas()).toEqual({ stock: ['move'], sales: ['daily', 'item'], books: ['ledger'], spare: [] });
  });

  it('the first split undone with its items moved back is the app of one menu again, other packages’ items included', async () => {
    const served = { navigation: [...AREAS[0].navigation, object('extra', 'Extra')] };
    await design('/apps/com.acme.erp/item', served, plain);
    await openActions('item');
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }));
    await flush();
    expect(rows()).toEqual(['move', 'item', 'extra']);
    fireEvent.click(screen.getByTestId('design-menu-add-area'));
    await nameArea('Quality');
    // No area holds what another package adds to the app's menu; it is shown beside them.
    expect(rows()).toEqual(['move', 'item']);
    const [first, second, ...rest] = await names();
    expect(rest).toEqual(['platform:other']);
    fireEvent.click(screen.getByTestId('design-area-platform:other'));
    await flush();
    expect(rows()).toEqual(['extra']);
    fireEvent.click(within(await panel()).getByTestId(`design-area-${first}`));
    await flush();
    await moveToArea('item', second);
    await areaAct(second, 'Delete area');
    fireEvent.click(await screen.findByTestId('design-area-delete-confirm'));
    await flush();
    expect(rows()).toEqual(['move', 'item', 'extra']);
    expect(head()).toHaveTextContent(/^ERP$/);
    await save();
    expect(savedApp()).toMatchObject({ navigation: [plain.navigation[1], plain.navigation[0]] });
    expect(savedApp()).not.toHaveProperty('areas');
    expect(JSON.stringify(savedApp())).not.toContain(first);
  });

  it('offers none of it while the menu is read-only', async () => {
    state.unread = true;
    await design('/apps/com.acme.erp/item', plain, plain);
    expect(screen.queryByTestId('design-menu-add-area')).toBeNull();
  });
});
