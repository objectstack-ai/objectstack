// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The app bar's left slot holds the shell's one sidebar trigger at EVERY width
 * (objectui#12429, maintainer ruling of 2026-10-15).
 *
 * Before: the app bar's trigger was `lg:hidden` (the drawer button on narrow
 * screens) and the desktop collapse toggle sat in the sidebar's footer. Now
 * the app bar's trigger renders at every width as the bar's leftmost control
 * inside an app, before the workspace switcher and the app pill, and the
 * sidebar carries none (`UnifiedSidebar` side: the sibling test
 * `LocalizedSidebarTrigger.appBar-12429.test.tsx`).
 *
 * Below 768 px that slot changed with objectstack#34594, and again with
 * objectstack#35881: inside an app the menu is the app's home page, so on a
 * page below it the slot is 「‹」 back to that page, and on the app's home and
 * the two inbox pages the bottom bar opens it holds nothing: the app pill,
 * with the app's name, comes first (the last describe). The describes above
 * run at jsdom's 1024 px.
 *
 * Harness: `AppHeader.appIdentity-12201.test.tsx`'s, with the trigger and the
 * workspace switcher as recorders. Layout is not measured; the responsive
 * classes and the DOM order are what the header controls, so they are what is
 * asserted.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

const route = vi.hoisted(() => ({ pathname: '/apps/cloud_control/page/welcome' }));
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: route.pathname, search: '', hash: '', state: null, key: 't' }),
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()] as const,
  Link: ({ children, to, ...p }: Record<string, unknown> & { children?: React.ReactNode }) => (
    <a href={String(to)} {...p}>{children}</a>
  ),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    language: 'en',
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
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

vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  type Props = Record<string, unknown> & { children?: React.ReactNode };
  const Pass = ({ children, asChild: _a, variant: _v, size: _s, align: _al, sideOffset: _so, ...rest }: Props) => (
    <div {...rest}>{children}</div>
  );
  return {
    ...actual,
    Button: ({ children, asChild, variant, size, ...p }: Props) =>
      asChild ? (
        <span data-variant={variant} data-size={size} {...p}>{children}</span>
      ) : (
        <button type="button" data-variant={variant} {...p}>{children}</button>
      ),
    DropdownMenu: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuContent: () => null,
    DropdownMenuItem: Pass,
    DropdownMenuLabel: Pass,
    DropdownMenuSeparator: () => null,
    DropdownMenuGroup: Pass,
    Avatar: Pass,
    AvatarImage: () => null,
    AvatarFallback: Pass,
    Popover: Pass,
    PopoverTrigger: Pass,
    PopoverContent: () => null,
  };
});

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => <span className={className} />;
  return new Proxy({ __esModule: true } as Record<string | symbol, unknown>, {
    get: (target, prop) => {
      if (prop === 'then' || prop === '__esModule' || typeof prop === 'symbol') return target[prop];
      return Icon;
    },
    has: (_target, prop) => prop !== 'then',
  });
});

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useOffline: () => ({ isOnline: true }),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PresenceAvatars: () => null,
  useTenantPresence: () => [],
}));

// The way back to the home; how it is recorded is `phoneHomeReturn-46639`'s.
const homeReturn = vi.hoisted(() => ({ to: null as string | null }));
vi.mock('../phoneHomeReturn', () => ({ usePhoneHomeReturn: () => homeReturn.to }));
vi.mock('../ModeToggle', () => ({ ModeToggle: () => null }));
vi.mock('../WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => <span data-testid="workspace-switcher-stub" /> }));
vi.mock('../CurrentOrganizationIndicator', () => ({ CurrentOrganizationIndicator: () => null }));
vi.mock('../LocaleSwitcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('../ConnectionStatus', () => ({ ConnectionStatus: () => null }));
// Recorder: the header decides WHERE the trigger sits and which classes it
// gets; what one click does is `LocalizedSidebarTrigger.appBar-12429.test.tsx`'s.
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: ({ className }: { className?: string }) => (
    <button type="button" data-testid="sidebar-trigger-stub" className={className} />
  ),
}));
vi.mock('../InboxPopover', () => ({ InboxPopover: () => <span data-testid="inbox-stub" /> }));
vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }),
}));
// Recorders: what the header hands the pill and the stage chip.
vi.mock('../AppSwitcher', () => ({
  AppSwitcher: (p: { activeAppName: string; designInStudioPath?: string | null; showNameOnPhone?: boolean }) => (
    <div
      data-testid="app-switcher-stub"
      data-active={p.activeAppName}
      data-studio-path={p.designInStudioPath ?? ''}
      data-phone-name={p.showNameOnPhone ? 'on' : 'off'}
    />
  ),
}));
vi.mock('../PreviewBadge', () => ({
  PreviewBadge: ({ className }: { className?: string }) => <span data-testid="preview-badge-stub" className={className} />,
}));

const viewer = vi.hoisted(() => ({ isAdmin: true }));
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
  useWorkspaceAdminStatus: () => ({ isAdmin: viewer.isAdmin, isResolved: true }),
}));

// An app owned by a package — so the bridge has a target.
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [
      { name: 'cloud_control', label: 'Cloud', _packageId: 'com.objectstack.cloud' },
      { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' },
    ],
    dashboards: [],
    pages: [{ name: 'welcome', label: 'Welcome' }],
    reports: [],
  }),
}));

vi.mock('../../providers/AdapterProvider', () => ({
  useAdapter: () => ({ find: () => Promise.resolve({ data: [] }), getClient: () => undefined }),
}));

import { AppHeader } from '../AppHeader';
import { CommandPaletteProvider } from '../../context/CommandPaletteProvider';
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

const AUTHOR: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u1',
  tenantId: 'org_1',
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: [],
  systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'],
  objects: {},
  fields: {},
};

function mountApp(activeAppName = 'cloud_control') {
  return render(
    <MePermissionsProvider initialPermissions={AUTHOR}>
      <CommandPaletteProvider>
        <AppHeader variant="app" appName="Cloud" activeAppName={activeAppName} onAppChange={vi.fn()} objects={[]} />
      </CommandPaletteProvider>
    </MePermissionsProvider>,
  );
}

function mountHome() {
  return render(
    <MePermissionsProvider initialPermissions={AUTHOR}>
      <AppHeader variant="home" />
    </MePermissionsProvider>,
  );
}

const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  viewer.isAdmin = true;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })));
});

describe('the app bar carries the one sidebar trigger at every width (objectui#12429)', () => {
  it('exactly one trigger, with no responsive class that hides it at any breakpoint', () => {
    mountApp();
    const triggers = screen.getAllByTestId('sidebar-trigger-stub');
    expect(triggers).toHaveLength(1);
    const classes = triggers[0].className.split(/\s+/);
    expect(classes.filter((c) => /(^|:)hidden$/.test(c))).toEqual([]);
  });

  it('it is the left slot\'s first control: before the workspace switcher and the app pill', () => {
    mountApp();
    const trigger = screen.getByTestId('sidebar-trigger-stub');
    expect(trigger.parentElement!.firstElementChild).toBe(trigger);
    expect(follows(trigger, screen.getByTestId('workspace-switcher-stub'))).toBe(true);
    expect(follows(trigger, screen.getByTestId('app-switcher-stub'))).toBe(true);
  });

  it('CONTROL — a platform surface (Home) has no sidebar and no trigger', () => {
    mountHome();
    expect(screen.queryByTestId('sidebar-trigger-stub')).not.toBeInTheDocument();
  });
});

describe('on a phone the left slot goes back to the app\'s home (objectstack#35881)', () => {
  const setWidth = (width: number) =>
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  afterEach(() => {
    setWidth(1024);
    route.pathname = '/apps/cloud_control/page/welcome';
    homeReturn.to = null;
  });

  it('at 375 px on a page inside an app: a 44 px 「‹」 link to the app\'s home, first in the slot, and no trigger', () => {
    setWidth(375);
    mountApp();
    expect(screen.queryByTestId('sidebar-trigger-stub')).not.toBeInTheDocument();
    const back = screen.getByTestId('app-bar-phone-home');
    expect(back).toHaveAccessibleName('Back to the app menu');
    expect(back).toHaveAttribute('href', '/apps/cloud_control');
    expect(back.className.split(/\s+/)).toContain('size-11');
    expect(back.parentElement!.firstElementChild).toBe(back);
    // The arrow points the way the page came from in a right-to-left page too (objectstack#43900).
    expect(back.firstElementChild).toHaveClass('rtl:rotate-180');
    expect(screen.getByTestId('app-switcher-stub')).toHaveAttribute('data-phone-name', 'off');
  });

  it('at 375 px on the app\'s home and the two inbox pages: no 「‹」, the pill names the app, no search or bell up top', () => {
    setWidth(375);
    for (const path of ['/apps/cloud_control', '/apps/cloud_control/sys_inbox_message', '/apps/cloud_control/system/approvals']) {
      route.pathname = path;
      const { unmount } = mountApp();
      expect(screen.queryByTestId('app-bar-phone-home'), path).not.toBeInTheDocument();
      expect(screen.queryByTestId('sidebar-trigger-stub'), path).not.toBeInTheDocument();
      expect(screen.getByTestId('app-switcher-stub'), path).toHaveAttribute('data-phone-name', 'on');
      expect(screen.queryByTestId('action:command-palette:open-mobile'), path).not.toBeInTheDocument();
      expect(screen.queryByTestId('inbox-bell-intent'), path).not.toBeInTheDocument();
      unmount();
    }
  });

  it('at 375 px on the home: the product\'s name, no app pill, no 「‹」, search or bell; its other pages keep the 「‹」 alone (objectstack#46639)', () => {
    setWidth(375);
    route.pathname = '/apps/com.objectstack.workbench/component/workbench/home';
    const { unmount } = mountApp('workbench');
    expect(screen.getByTestId('app-bar-phone-product')).toBeInTheDocument();
    for (const absent of ['app-switcher-stub', 'app-bar-phone-home', 'action:command-palette:open-mobile', 'inbox-bell-intent']) {
      expect(screen.queryByTestId(absent), absent).not.toBeInTheDocument();
    }
    unmount();
    route.pathname = '/apps/com.objectstack.workbench/component/workbench/people';
    mountApp('workbench');
    expect(screen.getByTestId('app-bar-phone-home')).toBeInTheDocument();
    expect(screen.queryByTestId('app-switcher-stub')).not.toBeInTheDocument();
    expect(screen.queryByTestId('app-bar-phone-product')).not.toBeInTheDocument();
  });

  it('at 375 px on a page the home opened, in any app: the 「‹」 goes back to the home and says so (objectstack#46639)', () => {
    setWidth(375);
    homeReturn.to = '/apps/com.objectstack.workbench/component/workbench/home';
    mountApp();
    const back = screen.getByTestId('app-bar-phone-home');
    expect(back).toHaveAttribute('href', homeReturn.to);
    expect(back).toHaveAccessibleName('Back to home');
  });

  it('at 375 px on a workbench page opened by its address: the 「‹」 says home, and a page without a title reads the product (objectstack#46639)', () => {
    setWidth(375);
    route.pathname = '/apps/com.objectstack.workbench/component/workbench/people';
    mountApp('workbench');
    expect(screen.getByTestId('app-bar-phone-home')).toHaveAccessibleName('Back to home');
    expect(screen.getByText('ObjectOS')).toBeInTheDocument();
  });

  it('up to 767 px the home draws one logo: the product mark and its rule are hidden there (objectstack#46639)', () => {
    setWidth(667);
    route.pathname = '/apps/com.objectstack.workbench/component/workbench/home';
    const { unmount } = mountApp('workbench');
    expect(screen.getByTestId('app-bar-product-home')).toHaveClass('hidden');
    expect(screen.queryByTestId('app-bar-home-separator')).not.toBeInTheDocument();
    unmount();
    route.pathname = '/apps/cloud_control';
    mountApp();
    expect(screen.getByTestId('app-bar-product-home')).not.toHaveClass('hidden');
    // In an app it goes to the home, not to the landing, which may be this app.
    expect(screen.getByTestId('app-bar-product-home')).toHaveAttribute(
      'href',
      '/apps/com.objectstack.workbench/component/workbench/home',
    );
    expect(screen.getByTestId('app-bar-home-separator')).toBeInTheDocument();
  });

  it('CONTROL — at 768 px the app\'s home keeps the sidebar trigger, the search and the bell', () => {
    setWidth(768);
    route.pathname = '/apps/cloud_control';
    mountApp();
    expect(screen.getByTestId('sidebar-trigger-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('app-bar-phone-home')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-switcher-stub')).toHaveAttribute('data-phone-name', 'off');
    expect(screen.getByTestId('action:command-palette:open-mobile')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-bell-intent')).toBeInTheDocument();
  });

  it('CONTROL — at 375 px off an app (Home) neither is drawn', () => {
    setWidth(375);
    mountHome();
    expect(screen.queryByTestId('app-bar-phone-home')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-trigger-stub')).not.toBeInTheDocument();
  });
});
