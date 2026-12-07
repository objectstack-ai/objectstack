/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#8096 — a user in exactly ONE organization had no UI path to the
 * workspace management pages (Members / Invitations / Organization settings).
 * Three individually-reasonable mechanisms closed every door at once:
 *
 *   1. `/organizations` auto-skips the picker at one org (UX P0-1, deliberate);
 *   2. `WorkspaceSwitcher` returns null at `orgList.length <= 1`, so the
 *      header-left switcher — and its "Manage members" item — never renders;
 *   3. the avatar menu kept only the `?create=1` entry, having dropped the
 *      `?manage=1` "My Organizations" one on the assumption that (2) covered it.
 *
 * The fix restores (3), which the code's own comments already documented as the
 * intended design. These cases pin the restored entry AND the reason it has to
 * be the avatar menu: they assert it with the switcher rendering nothing, which
 * is precisely the single-org configuration where the defect bit.
 *
 * The destination is load-bearing, not cosmetic: `?manage=1` is what
 * OrganizationsPage reads as "came here to manage", which for a single-org user
 * re-targets the auto-skip at `/organizations/:slug/members` instead of
 * bouncing them home. A bare `/organizations` link would dead-end in exactly
 * the auto-skip this card is about, so the query string is asserted verbatim.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const navigate = vi.fn();

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/home', search: '', hash: '', state: null, key: 'test' }),
  useParams: () => ({}),
  useNavigate: () => navigate,
  useSearchParams: () => [new URLSearchParams(), vi.fn()] as const,
  Link: ({ children, to, ...p }: any) => <a href={String(to)} {...p}>{children}</a>,
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    language: 'en',
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({
    objectLabel: (n: string) => n,
    dashboardLabel: (n: string) => n,
    pageLabel: (n: string) => n,
    reportLabel: (n: string) => n,
    viewLabel: (n: string) => n,
    appLabel: (n: string) => n,
  }),
}));

/**
 * Passthrough menu primitives — unlike the sibling inbox test, the avatar
 * dropdown's CONTENT is the subject here, so `DropdownMenuContent` must render
 * its children rather than the `() => null` that suffices when only the bell is
 * under test. Radix would otherwise keep the closed menu unmounted in jsdom.
 */
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const stripProps = (p: any) => {
    const { asChild, variant, size, align, sideOffset, ...rest } = p ?? {};
    return rest;
  };
  const Pass = ({ children, ...p }: any) => <div {...stripProps(p)}>{children}</div>;
  return {
    ...actual,
    Button: ({ children, asChild, variant, size, ...p }: any) => (
      <button type="button" {...p}>{children}</button>
    ),
    DropdownMenu: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuContent: Pass,
    // Menu items must be clickable — the assertion is where `onClick` navigates.
    DropdownMenuItem: ({ children, onClick, ...p }: any) => (
      <button type="button" onClick={onClick} {...stripProps(p)}>{children}</button>
    ),
    DropdownMenuLabel: Pass,
    DropdownMenuSeparator: () => null,
    DropdownMenuGroup: Pass,
    DropdownMenuSub: Pass,
    DropdownMenuSubTrigger: Pass,
    DropdownMenuSubContent: Pass,
    Avatar: Pass,
    AvatarImage: () => null,
    AvatarFallback: Pass,
    Popover: Pass,
    PopoverTrigger: Pass,
    PopoverContent: () => null,
    Tabs: Pass,
    TabsList: Pass,
    TabsTrigger: ({ children }: any) => <button type="button">{children}</button>,
    TabsContent: Pass,
    cn: (...c: any[]) => c.filter(Boolean).join(' '),
  };
});

vi.mock('lucide-react', () => {
  const Icon = () => <span />;
  return new Proxy({ __esModule: true } as Record<string | symbol, unknown>, {
    get: (target, prop) => {
      if (prop === 'then' || prop === '__esModule' || typeof prop === 'symbol') {
        return target[prop];
      }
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

vi.mock('../ModeToggle', () => ({ ModeToggle: () => null }));
vi.mock('../LocaleSwitcher', () => ({ LocaleSwitcher: () => null }));
vi.mock('../ConnectionStatus', () => ({ ConnectionStatus: () => null }));
vi.mock('../AppSwitcher', () => ({ AppSwitcher: () => null }));
vi.mock('../LocalizedSidebarTrigger', () => ({ LocalizedSidebarTrigger: () => null }));
vi.mock('../PreviewBadge', () => ({ PreviewBadge: () => null }));

/**
 * The REAL WorkspaceSwitcher and WorkspaceSwitcherMenu, deliberately — mocking
 * them away would erase the preconditions under test: the switcher's
 * one-membership early return is what leaves "My Organizations" as the only
 * door, and the top bar's switcher drawing nothing in a browser is what the
 * deployment-posture cases below assert.
 */
// objectstack#39901: the organization rows are the Account app's declared
// `grp_account_menu_organization`, served with the app list.
const served = vi.hoisted(() => ({ apps: [] as Array<Record<string, unknown>> }));
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: served.apps, dashboards: [], pages: [], reports: [] }),
}));

const ONE_ORG = { id: 'org_1', name: 'Acme', slug: 'acme' };

/** Orgs the mocked `useAuth` reports for the current case. */
let organizations: Array<Record<string, unknown>> = [ONE_ORG];
/** The served `features` the mocked auth config resolves with. */
let features: Record<string, unknown> = { multiOrgEnabled: true, cloudManaged: false, hostOrganizationMenu: false };

vi.mock('@object-ui/auth', async (importOriginal) => {
  /**
   * ONE stable function identity for the whole file — not a fresh arrow per
   * `useAuth()` call. Both AppHeader and WorkspaceSwitcher resolve this config
   * in a `useEffect(..., [getAuthConfig])` that ends in `setState`, so handing
   * back a new closure each render makes the dep array change every render:
   * effect → setState → render → effect, until the heap dies (the failure is a
   * V8 OOM during collection, not a test assertion). Reading the `let` at CALL
   * time keeps per-case control without touching identity.
   */
  const getAuthConfig = () => Promise.resolve({ features });
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useAuth: () => ({
      user: { id: 'u1', name: 'Zhang San', email: 'zs@example.com' },
      signOut: vi.fn(),
      isAuthEnabled: true,
      organizations,
      activeOrganization: organizations[0] ?? null,
      isOrganizationsLoading: false,
      switchOrganization: vi.fn(),
      getAuthConfig,
    }),
    getUserInitials: () => 'ZS',
    useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  };
});

/**
 * Stable adapter identity, for the same reason as `getAuthConfig` above — the
 * bell's pollers key their effects off the adapter, so a fresh object per call
 * would re-arm them on every render.
 */
const fakeAdapter = {
  find: () => Promise.resolve({ data: [] }),
  getClient: () => undefined,
};

vi.mock('../../providers/AdapterProvider', () => ({
  useAdapter: () => fakeAdapter,
}));

import { AppHeader } from '../AppHeader';
import { menuRow, servedAccountApp } from './accountMenu.harness';

const MY_ORGANIZATIONS = menuRow('nav_account_menu_organizations');
const CREATE_ORGANIZATION = menuRow('nav_account_menu_create_organization');

beforeEach(() => {
  navigate.mockClear();
  organizations = [ONE_ORG];
  features = { multiOrgEnabled: true, cloudManaged: false, hostOrganizationMenu: false };
  served.apps = [servedAccountApp()];
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AppHeader avatar menu — the single-org door to workspace management (#8096)', () => {
  it('offers "My Organizations" to a user with exactly one organization', async () => {
    render(<AppHeader variant="home" />);
    await settle();

    expect(screen.getByTestId(MY_ORGANIZATIONS)).toBeInTheDocument();
  });

  it('navigates to /organizations?manage=1 — the query string the manage flow reads', async () => {
    render(<AppHeader variant="home" />);
    await settle();

    screen.getByTestId(MY_ORGANIZATIONS).click();

    expect(navigate).toHaveBeenCalledWith('/organizations?manage=1');
  });

  it('is the ONLY door: the workspace switcher renders nothing at one org', async () => {
    render(<AppHeader variant="home" />);
    await settle();

    // The precondition that made #8096 bite. If this ever starts rendering,
    // the switcher's single-org early return changed and the premise of this
    // whole file should be re-read — not the assertion silently relaxed.
    expect(screen.queryByTestId('workspace-switcher')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workspace-manage-members')).not.toBeInTheDocument();
    expect(screen.getByTestId(MY_ORGANIZATIONS)).toBeInTheDocument();
  });

  it('still offers it to a multi-org user (the switcher is a duplicate, not a replacement)', async () => {
    organizations = [ONE_ORG, { id: 'org_2', name: 'Globex', slug: 'globex' }];
    render(<AppHeader variant="home" />);
    await settle();

    expect(screen.getByTestId(MY_ORGANIZATIONS)).toBeInTheDocument();
  });
});

describe('AppHeader avatar menu trigger — an accessible name (objectui#13461)', () => {
  it('names the avatar button, which holds only the avatar', () => {
    render(<AppHeader variant="home" />);
    // The mocked `t` returns the call's `defaultValue`: the key is `user.accountMenu`.
    const trigger = screen.getByRole('button', { name: 'Account menu' });
    expect(trigger).toHaveTextContent('ZS');
  });
});

/** Lets the async config read resolve and React flush before reading an absence. */
async function settle() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

const TWO_ORGS = [ONE_ORG, { id: 'org_2', name: 'Globex', slug: 'globex' }];

/** Which of the avatar menu's organization entries render, and whether the top bar draws a switcher. */
function orgEntries() {
  return {
    myOrganizations: !!screen.queryByTestId(MY_ORGANIZATIONS),
    switchOrganization: !!screen.queryByTestId('header-switch-organization'),
    createOrganization: !!screen.queryByTestId(CREATE_ORGANIZATION),
    topBarSwitcher: !!screen.queryByTestId('workspace-switcher'),
  };
}

/*
 * objectstack-ai/objectstack#34591, ruling 6937513776: the avatar menu's
 * organization entries follow the served deployment signals
 * (`features.multiOrgEnabled`, `features.cloudManaged`,
 * `features.tenancyPosture`), with no Setup override; the web switcher moves
 * from the top bar into the avatar menu.
 */
describe('AppHeader avatar menu — organization entries follow the deployment posture (#34591)', () => {
  it('single-tenant: no organization entry and no top-bar switcher', async () => {
    features = { multiOrgEnabled: false, tenancyPosture: 'single', cloudManaged: false, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    render(<AppHeader variant="home" />);
    await settle();

    // Member management for the one organization is Setup → Organization
    // (ruling 6384629949), so the avatar menu closes no door here.
    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    // Counter-probe: the menu itself rendered.
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('multi-organization, one membership: My Organizations and Create, no Switch organization', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: false };
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: true,
      switchOrganization: false,
      createOrganization: true,
      topBarSwitcher: false,
    });
  });

  it('multi-organization, two memberships: Switch organization joins the menu; the top bar draws none', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: true,
      switchOrganization: true,
      createOrganization: true,
      topBarSwitcher: false,
    });
    expect(screen.getByTestId('workspace-switcher-org-org_2')).toHaveTextContent('Globex');
  });

  it('cloud-managed: every built-in organization entry yields, the switcher too (objectstack#39901)', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: true, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    // Counter-probe: the menu itself rendered, with the account rows.
    expect(screen.getByTestId(menuRow('nav_account_menu_settings'))).toBeInTheDocument();
  });

  it("cloud-managed: the cloud's row contributed into the organization group renders, first, and leaves the console", async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: true, hostOrganizationMenu: false };
    served.apps = [
      servedAccountApp({
        organization: [
          { id: 'nav_cloud_organizations', type: 'url', label: 'My Organizations', url: 'https://cloud.example.com/organizations', target: '_self', icon: 'building-2' },
        ],
      }),
    ];
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    render(<AppHeader variant="home" />);
    await settle();

    const row = screen.getByTestId(menuRow('nav_cloud_organizations'));
    expect(row).toHaveTextContent('My Organizations');
    const rows = screen.getAllByTestId(/^account-menu-item-/).map((el) => el.getAttribute('data-testid'));
    expect(rows[0]).toBe(menuRow('nav_cloud_organizations'));
    row.click();
    expect(assign).toHaveBeenCalledWith('https://cloud.example.com/organizations');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a host that serves its own organization entries (features.hostOrganizationMenu): only its row; the built-in rows and the switcher yield (objectstack#40089)', async () => {
    // The cloud control plane: multi-organization, never cloud-managed, two memberships.
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: true };
    organizations = TWO_ORGS;
    served.apps = [
      servedAccountApp({
        organization: [
          { id: 'nav_cloud_organizations', type: 'url', label: 'My Organizations', url: '/apps/cloud_control/page/organization_switch', icon: 'building-2' },
        ],
      }),
    ];
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    const row = screen.getByTestId(menuRow('nav_cloud_organizations'));
    const rows = screen.getAllByTestId(/^account-menu-item-/).map((el) => el.getAttribute('data-testid'));
    expect(rows[0]).toBe(menuRow('nav_cloud_organizations'));
    row.click();
    expect(navigate).toHaveBeenCalledWith('/apps/cloud_control/page/organization_switch');
  });

  it('the host flag with one membership: only the host row, and nothing built-in (objectstack#40089, review N4)', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: true };
    served.apps = [
      servedAccountApp({
        organization: [
          { id: 'nav_cloud_organizations', type: 'url', label: 'My Organizations', url: '/apps/cloud_control/page/organization_switch', icon: 'building-2' },
        ],
      }),
    ];
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    expect(screen.getByTestId(menuRow('nav_cloud_organizations'))).toBeInTheDocument();
  });

  it("a package's row in the organization group without the host flag is added beside the built-in rows, which stay with the switcher (objectstack#40089, review S1/S2)", async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    served.apps = [
      servedAccountApp({ organization: [{ id: 'nav_hr_org_chart', type: 'url', label: 'Org chart', url: '/org-chart' }] }),
    ];
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: true,
      switchOrganization: true,
      createOrganization: true,
      topBarSwitcher: false,
    });
    expect(screen.getByTestId(menuRow('nav_hr_org_chart'))).toBeInTheDocument();
  });

  it('the host flag with its row still pending its data read: the built-in rows are not drawn in that window either (objectstack#40089, review N2)', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: true };
    organizations = TWO_ORGS;
    // The host row reads an API binding that never answers in this case.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    served.apps = [
      servedAccountApp({
        organization: [
          {
            id: 'nav_cloud_organizations', type: 'url', label: 'My Organizations', url: 'https://cloud.example.com/o',
            dataSource: { provider: 'api', read: { url: '/api/v1/hosted/organization-switch' }, path: 'data' },
            visible: { dialect: 'cel', source: 'data.multiple == true || data.manager == true' },
          },
        ],
      }),
    ];
    render(<AppHeader variant="home" />);
    await settle();

    expect(screen.queryByTestId(menuRow('nav_cloud_organizations'))).not.toBeInTheDocument();
    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    // Counter-probe: the menu itself rendered, with the account rows.
    expect(screen.getByTestId(menuRow('nav_account_menu_settings'))).toBeInTheDocument();
  });

  it('cloud-managed single-tenant: nothing', async () => {
    features = { multiOrgEnabled: false, tenancyPosture: 'single', cloudManaged: true, hostOrganizationMenu: false };
    render(<AppHeader variant="home" />);
    await settle();

    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
  });

  it('a server that serves no flags draws no organization row: the predicates name flags the server always serves (objectstack#39901)', async () => {
    features = {};
    render(<AppHeader variant="home" />);
    await settle();

    // The row's `visible` names both flags; a flag the answer does not carry
    // withholds the row rather than drawing it for everyone.
    expect(orgEntries()).toEqual({
      myOrganizations: false,
      switchOrganization: false,
      createOrganization: false,
      topBarSwitcher: false,
    });
    expect(screen.getByTestId(menuRow('nav_account_menu_settings'))).toBeInTheDocument();
  });

  it('group posture: the switcher stays reachable as the write context (ADR-0105) and says so', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'group', cloudManaged: false, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    render(<AppHeader variant="home" />);
    await settle();

    expect(screen.getByTestId('header-switch-organization')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-switcher-group-hint')).toBeInTheDocument();
  });

  it('walled posture: the active organization is named in the organization section; not on a posture-less server', async () => {
    features = { multiOrgEnabled: true, tenancyPosture: 'isolated', cloudManaged: false, hostOrganizationMenu: false };
    organizations = TWO_ORGS;
    const walled = render(<AppHeader variant="home" />);
    await settle();
    expect(screen.getByTestId('account-menu-current-organization')).toHaveTextContent('Acme');
    walled.unmount();

    features = { multiOrgEnabled: true, cloudManaged: false, hostOrganizationMenu: false };
    render(<AppHeader variant="home" />);
    await settle();
    expect(screen.getByTestId(MY_ORGANIZATIONS)).toBeInTheDocument();
    expect(screen.queryByTestId('account-menu-current-organization')).not.toBeInTheDocument();
  });
});

/*
 * objectstack#39901: a package adds an account-menu row through the ordinary
 * `navigationContributions` path into the Account app's `grp_account_menu`;
 * Log out stays shell code, so no row can take it away.
 */
describe('AppHeader avatar menu — a contributed account-menu row (objectstack#39901)', () => {
  it("draws a package's row after Account Settings, and Log out stays", async () => {
    served.apps = [
      servedAccountApp({
        menu: [{ id: 'nav_vendor_billing', type: 'url', label: 'Billing', url: '/apps/vendor_billing', icon: 'credit-card' }],
      }),
    ];
    render(<AppHeader variant="home" />);
    await settle();

    const rows = screen.getAllByTestId(/^account-menu-item-/).map((el) => el.getAttribute('data-testid'));
    expect(rows.indexOf(menuRow('nav_vendor_billing'))).toBe(rows.indexOf(menuRow('nav_account_menu_settings')) + 1);
    screen.getByTestId(menuRow('nav_vendor_billing')).click();
    expect(navigate).toHaveBeenCalledWith('/apps/vendor_billing');
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });
});
