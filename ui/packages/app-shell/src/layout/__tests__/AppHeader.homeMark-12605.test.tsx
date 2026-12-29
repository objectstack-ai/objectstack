// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#12605 — inside an app the product mark stays in the bar as the way
 * home, and `⌘⇧H` / `Ctrl+Shift+H` goes home from any app page.
 *
 * What this file pins, through the real `AppHeader` under a real router:
 *   - the left group reads: sidebar trigger, the product mark, the `/` rule,
 *     the app pill, the PREVIEW chip;
 *   - the mark is named for where it goes: 「Back to app start page」 from
 *     768 px up, where the home page is retired (objectstack#37163), and
 *     「PRODUCT home」 (the product name from `getProductName`) on a phone,
 *     whose Home is its app list — the CONTROL in the last describe; a click
 *     on it lands home;
 *   - the home chord, with ⌘ and with Ctrl, lands on `/home` as a PUSH, and
 *     Back returns to the app page; typed into a text field it does nothing;
 *   - the chord is advertised to the keyboard-shortcuts dialog while an app
 *     page is mounted, with the chord the listener answers. Since
 *     objectstack#36112 the app layout installs it (`useGoHomeShortcut`, as
 *     `ConsoleLayout` calls it), not the bar, which a desktop app no longer
 *     draws: the app route here mounts the hook beside the bar, and a CONTROL
 *     pins that the bar alone installs nothing;
 *   - the pill is drawn at every width: no breakpoint class hides it.
 *
 * CONTROLS: the home page draws the same mark (one element, same test id),
 * named and linked the same way, and neither listens for nor advertises the
 * chord — Home is where it goes.
 *
 * Layout is not measured — jsdom applies no stylesheet — so, as in
 * `AppHeader.appBarLeftGroup-12461`, the order of the elements and the
 * responsive classes the header controls are what is asserted.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    language: 'en',
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? '')),
  }),
  useObjectLabel: () => {
    const label = (x: { name?: string; label?: string } | string) =>
      typeof x === 'string' ? x : String(x?.label ?? x?.name ?? '');
    return {
      objectLabel: label,
      objectPluralLabel: label,
      dashboardLabel: label,
      pageLabel: label,
      reportLabel: label,
      viewLabel: (_o: string, _v: string, fallback?: string) => fallback ?? '',
      appLabel: label,
    };
  },
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOffline: () => ({ isOnline: true }),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PresenceAvatars: () => null,
  useTenantPresence: () => [],
}));

vi.mock('../ModeToggle', () => ({ ModeToggle: () => null }));
vi.mock('../WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('../CurrentOrganizationIndicator', () => ({ CurrentOrganizationIndicator: () => null }));
vi.mock('../LocaleSwitcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('../ConnectionStatus', () => ({ ConnectionStatus: () => null }));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" data-testid="sidebar-trigger-stub" className={className} />
  ),
}));
vi.mock('../InboxPopover', () => ({ InboxPopover: () => null }));
vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }),
}));
// The pill is a recorder: its own rendering is `AppSwitcher.homeMenu-12605`'s.
// A bare stub, the shape the other `AppHeader` suites use: the header must
// not read anything else off this module (the chord lives in the registry).
vi.mock('../AppSwitcher', () => ({
  AppSwitcher: (p: { activeAppName: string }) => <div data-testid="app-switcher-stub" data-active={p.activeAppName} />,
}));
vi.mock('../../context/NavigationContext.js', () => ({
  useNavigationContext: () => ({ currentAppName: 'crm', recordTitle: undefined }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Lin Yue', email: 'linyue@example.com' },
    signOut: vi.fn(),
    isAuthEnabled: true,
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    getAuthConfig: undefined,
  }),
  getUserInitials: () => 'LY',
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

/** objectstack#36732 — the desktop's home for the one product app below. */
const DESKTOP_HOME = '/apps/com.example.crm';

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [{ name: 'crm', label: 'CRM', _packageId: 'com.example.crm' }],
    dashboards: [],
    pages: [],
    reports: [],
  }),
}));

vi.mock('../../providers/AdapterProvider', () => ({
  useAdapter: () => ({ find: () => Promise.resolve({ data: [] }), getClient: () => undefined }),
}));

// objectstack#36732 — on `/apps/*` the console's chrome sits under
// `LauncherAppsProvider`, whose `/me/apps` answer is held once the first read
// lands; this host mounts none, so the held answer is stated here. Without one
// a desktop's Home names `/home` (pinned in `useHomePath.servedAnswer-36732`).
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServedAppsSettled: () => true,
}));

import { AppHeader } from '../AppHeader';
import { CommandPaletteProvider } from '../../context/CommandPaletteProvider';
import {
  GO_HOME_SHORTCUT,
  useAdvertisedShortcuts,
  type ShortcutChord,
  type ShortcutLabelTranslate,
} from '../../chrome/advertisedShortcuts';
import { getProductName, initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
import { en } from '@object-ui/i18n';
import { useGoHomeShortcut } from '../../chrome/goHomeShortcut';
import { loadEvalPermissionsAdapter } from '../../providers/evalPermissionsLoader';
// The `import()` targets the source under test reaches, paid at collection
// (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

// This suite pins the header's behaviour under a LOADED permissions answer,
// not the lazy load of the adapter that binds it (objectstack#40029), so the
// adapter is loaded in the import phase. The window before it lands is
// pinned in `providers/evalPermissionsLoader.test.tsx`.
await loadEvalPermissionsAdapter();

const MEMBER: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u1',
  tenantId: 'org_1',
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: [],
  systemPermissions: [],
  objects: {},
  fields: {},
};

/** Where the router is, how it got there, and a Back button. */
function RouterProbe() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location" data-path={location.pathname} data-nav={navigationType} />
      <button type="button" data-testid="go-back" onClick={() => navigate(-1)} />
    </>
  );
}

/** The registry's own reading. */
function AdvertisedReading() {
  const advertised = useAdvertisedShortcuts();
  return (
    <output
      data-testid="advertised"
      data-reading={JSON.stringify(advertised.map(({ id, chord }) => ({ id, chord })))}
    />
  );
}

/** The home chord, installed as `ConsoleLayout` installs it on an app page. */
function GoHomeShortcut() {
  useGoHomeShortcut(true, '/home');
  return null;
}

function mount(initialPath: string, { layoutShortcut = true }: { layoutShortcut?: boolean } = {}) {
  return render(
    <MePermissionsProvider initialPermissions={MEMBER}>
      <MemoryRouter initialEntries={[initialPath]}>
        <CommandPaletteProvider>
          <Routes>
            <Route
              path="/apps/:appName/*"
              element={
                <>
                  {layoutShortcut && <GoHomeShortcut />}
                  <AppHeader variant="app" appName="CRM" activeAppName="crm" onAppChange={vi.fn()} objects={[]} />
                  <input data-testid="typing" />
                </>
              }
            />
            <Route path="/home" element={<AppHeader variant="home" />} />
          </Routes>
          <RouterProbe />
          <AdvertisedReading />
        </CommandPaletteProvider>
      </MemoryRouter>
    </MePermissionsProvider>,
  );
}

const location = () => screen.getByTestId('location');
const advertised = (): Array<{ id: string; chord: ShortcutChord }> =>
  JSON.parse(screen.getByTestId('advertised').dataset.reading ?? '[]');
const mark = () => screen.getByTestId('app-bar-product-home');
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The keydowns the advertised chord stands for: ⌘ and Ctrl both. */
function chordEvents(chord: ShortcutChord): KeyboardEventInit[] {
  const base = { key: chord.key.toUpperCase(), shiftKey: Boolean(chord.shift) };
  return [{ ...base, metaKey: true }, { ...base, ctrlKey: true }];
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })));
});

afterEach(() => {
  cleanup();
});

describe('inside an app the product mark is the way home (objectui#12605)', () => {
  it('the left group: sidebar trigger, product mark, `/` rule, app pill, PREVIEW chip', () => {
    mount('/apps/crm/lead');
    const trigger = screen.getByTestId('sidebar-trigger-stub');
    const separator = screen.getByTestId('app-bar-home-separator');
    const pill = screen.getByTestId('app-switcher-stub');
    const badge = screen.getByTestId('platform-preview-badge');

    expect(follows(trigger, mark())).toBe(true);
    expect(mark().nextElementSibling).toBe(separator);
    expect(follows(separator, pill)).toBe(true);
    expect(follows(pill, badge)).toBe(true);
    // The rule is decorative and carries no text.
    expect(separator).toHaveAttribute('aria-hidden');
    expect(separator.textContent).toBe('');
  });

  // objectstack#36732 — from 768 px up home is where `/` lands: with no last
  // app and nothing declared, the first product app, not the retired page.
  it('the mark is named 「Back to app start page」 and links home', () => {
    mount('/apps/crm/lead');
    const link = screen.getByRole('link', { name: 'Back to app start page' });
    expect(link).toBe(mark());
    expect(link).toHaveAttribute('href', DESKTOP_HOME);
  });

  it('a click on the mark lands home', () => {
    mount('/apps/crm/lead');
    fireEvent.click(mark());
    expect(location()).toHaveAttribute('data-path', DESKTOP_HOME);
  });

  it('the app pill is drawn at every width — no breakpoint class hides it', () => {
    mount('/apps/crm/lead');
    const wrapper = screen.getByTestId('app-switcher-stub').parentElement!;
    expect(wrapper.className.split(/\s+/)).not.toContain('hidden');
  });
});

describe('`⌘⇧H` / `Ctrl+Shift+H` goes home from any app page (objectui#12605)', () => {
  it('is advertised while an app page is mounted, as ⌘⇧H', () => {
    mount('/apps/crm/lead');
    expect(advertised()).toContainEqual({ id: 'go-home', chord: { key: 'h', mod: true, shift: true } });
  });

  it('the advertised chord, with ⌘ and with Ctrl, pushes `/home`; Back returns to the app page', () => {
    mount('/apps/crm/lead');
    const chord = advertised().find((s) => s.id === GO_HOME_SHORTCUT.id)!.chord;
    for (const event of chordEvents(chord)) {
      cleanup();
      mount('/apps/crm/lead/view/open');
      expect(location()).toHaveAttribute('data-path', '/apps/crm/lead/view/open');
      fireEvent.keyDown(document.body, event);
      expect(location()).toHaveAttribute('data-path', '/home');
      expect(location()).toHaveAttribute('data-nav', 'PUSH');
      act(() => {
        fireEvent.click(screen.getByTestId('go-back'));
      });
      expect(location()).toHaveAttribute('data-path', '/apps/crm/lead/view/open');
    }
  });

  it('typed into a text field, the chord stays the field\'s', () => {
    mount('/apps/crm/lead');
    fireEvent.keyDown(screen.getByTestId('typing'), { key: 'H', shiftKey: true, metaKey: true });
    expect(location()).toHaveAttribute('data-path', '/apps/crm/lead');
  });

  it('CONTROL — the app bar alone installs no chord: the layout does (objectstack#36112)', () => {
    mount('/apps/crm/lead', { layoutShortcut: false });
    expect(advertised().map((s) => s.id)).not.toContain('go-home');
    fireEvent.keyDown(document.body, { key: 'H', shiftKey: true, metaKey: true });
    expect(location()).toHaveAttribute('data-path', '/apps/crm/lead');
  });

  it('CONTROL — Shift is part of the chord: ⌘H alone does nothing', () => {
    mount('/apps/crm/lead');
    fireEvent.keyDown(document.body, { key: 'h', metaKey: true });
    expect(location()).toHaveAttribute('data-path', '/apps/crm/lead');
  });
});

describe('CONTROL — the home page draws the same mark and leaves the chord alone (objectui#12605)', () => {
  it('one mark, named and linked the same way; no `/` rule and no advertisement', () => {
    mount('/home');
    expect(screen.getByRole('link', { name: 'Back to app start page' })).toBe(mark());
    expect(mark()).toHaveAttribute('href', DESKTOP_HOME);
    expect(mark()).toHaveAttribute('title', getProductName());
    expect(screen.queryByTestId('app-bar-home-separator')).not.toBeInTheDocument();
    expect(advertised().map((s) => s.id)).not.toContain('go-home');
  });

  it('the mark keeps its x: the home bar holds the sidebar trigger\'s 28 px slot empty before it', () => {
    mount('/home');
    const slot = screen.getByTestId('app-bar-trigger-slot');
    expect(slot).toHaveAttribute('aria-hidden');
    expect(slot.nextElementSibling).toBe(mark());
    // The trigger is `h-7 w-7` (LocalizedSidebarTrigger) and the bar gives it
    // `shrink-0 me-1`; the empty slot is the same box with the same gap.
    expect(slot.className.split(/\s+/)).toEqual(expect.arrayContaining(['h-7', 'w-7', 'shrink-0', 'me-1']));
    cleanup();
    mount('/apps/crm/lead');
    expect(screen.queryByTestId('app-bar-trigger-slot')).not.toBeInTheDocument();
    const trigger = screen.getByTestId('sidebar-trigger-stub');
    expect(trigger.className.split(/\s+/)).toEqual(expect.arrayContaining(['shrink-0', 'me-1']));
    expect(trigger.nextElementSibling).toBe(mark());
  });
});

describe('the advertised ⌘⇧H row names where the chord goes (objectstack#37149)', () => {
  /** The English catalogue the shipped console reads, looked up by dotted key. */
  const english: ShortcutLabelTranslate = (key) =>
    String(key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) ?? key);

  /** The row the keyboard-shortcuts dialog draws for the chord, in English. */
  function LabelReading() {
    const row = useAdvertisedShortcuts().find((s) => s.id === GO_HOME_SHORTCUT.id);
    return <output data-testid="go-home-row" data-label={row ? row.label(english) : ''} />;
  }

  const realWidth = window.innerWidth;
  function mountAt(width: number) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    render(
      <MemoryRouter initialEntries={['/apps/crm/lead']}>
        <GoHomeShortcut />
        <LabelReading />
      </MemoryRouter>,
    );
    return screen.getByTestId('go-home-row').dataset.label;
  }
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: realWidth });
  });

  // From 768 px up the platform home page is retired: the chord opens where
  // `/` lands, the last-used app's start page, and the row says so in the
  // app pill's own words, so the dialog and the pill name one destination.
  it('on a desktop the row names the app start page, in the app pill\'s words, not a home page', () => {
    const label = mountAt(1280);
    expect(label).toBe(english('layout.appSwitcher.backToHome'));
    expect(label).toBe('Back to app start page');
    expect(label).not.toMatch(/home/i);
  });

  it('CONTROL — on a phone, whose Home is still its app list, the row keeps 「Back to home」', () => {
    expect(mountAt(375)).toBe(english('console.shortcuts.goHome'));
    expect(english('console.shortcuts.goHome')).toBe('Back to home');
  });
});

describe('what the mark draws (objectstack#46787)', () => {
  afterEach(() => resetRuntimeConfigForTesting());

  it('the product’s own mark on no tile, and the deployment’s logo alone where it set one', async () => {
    mount('/apps/crm/lead');
    expect(mark().querySelector('[data-objectos-mark="small"]')).toHaveClass('size-6');
    expect(mark().innerHTML).not.toContain('bg-primary');
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ branding: { logoUrl: '/acme.svg' } }) })));
    await initRuntimeConfig();
    mount('/apps/crm/lead');
    expect(mark().querySelector('img')).toHaveAttribute('src', '/acme.svg');
    expect(mark().querySelector('[data-objectos-mark]')).toBeNull();
  });
});

describe('the product mark is named for where it goes, by viewport (objectstack#37163)', () => {
  const realWidth = window.innerWidth;
  const setWidth = (value: number) =>
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
  afterEach(() => setWidth(realWidth));

  // From 768 px up the platform home page is retired: the mark opens an app's
  // start page, and its accessible name says so in the app pill's words; the
  // product's name stays its tooltip.
  it('on a desktop it names the app start page it opens, not a home page', () => {
    setWidth(1280);
    mount('/apps/crm/lead');
    expect(mark()).toHaveAccessibleName('Back to app start page');
    expect(mark().getAttribute('aria-label')).not.toMatch(/home/i);
    expect(mark()).toHaveAttribute('title', getProductName());
    expect(mark()).toHaveAttribute('href', DESKTOP_HOME);
  });

  it('CONTROL — on a phone, whose Home is still its app list at `/home`, it keeps 「PRODUCT home」', () => {
    setWidth(375);
    mount('/home');
    expect(mark()).toHaveAccessibleName(`${getProductName()} home`);
    expect(mark()).toHaveAttribute('href', '/home');
  });
});
