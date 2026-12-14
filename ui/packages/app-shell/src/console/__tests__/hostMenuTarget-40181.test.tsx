// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40181 — on a host that serves its own organization entries
 * (`features.cloudManaged`, or `features.hostOrganizationMenu` on the cloud
 * control plane) the legacy `/organizations` routes send the person to the
 * page the host's row in the Account app's organization section names, and
 * draw none of the legacy layout; everywhere else they draw as before.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

import '@object-ui/components';

let auth: Record<string, unknown> = {};
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

let metadata: Record<string, unknown> = { apps: [], loading: false };
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => metadata,
}));

import {
  HostOrganizationsGate,
  hostOrganizationsHref,
  hostOrganizationsTargetFrom,
  hostServesOrganizations,
  isAtHostOrganizations,
} from '../hostMenuTarget';
import { RequireOrganization } from '../ConsoleShell';

const CONTROL_PLANE_PAGE = '/apps/cloud_control/page/organization_switch';
const CLOUD_PAGE = 'https://cloud.example.test/_console/apps/cloud_control/page/organization_switch';

/** The framework's own rows, as `account.app.ts` declares them. */
const BUILT_IN_ROWS = [
  { id: 'nav_account_menu_organizations', type: 'url', label: 'My Organizations', url: '/organizations?manage=1' },
  { id: 'nav_account_menu_create_organization', type: 'url', label: 'Create Organization', url: '/organizations?create=1' },
];

function accountApp(rows: Array<Record<string, unknown>>) {
  return {
    name: 'account',
    navigation: [
      {
        id: 'grp_account_menu',
        type: 'group',
        label: 'Account Menu',
        children: [
          { id: 'grp_account_menu_organization', type: 'group', label: 'Organization', children: rows },
          { id: 'nav_account_menu_settings', type: 'component', label: 'Account Settings', componentRef: 'account:profile_card' },
        ],
      },
    ],
  };
}

function hostRow(url: string, id = 'nav_cloud_organization_switch') {
  return { id, type: 'url', label: 'My Organizations', url, target: '_self' };
}

function withFeatures(features: Record<string, unknown> | null) {
  return { getAuthConfig: () => Promise.resolve(features === null ? {} : { features }) };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe('hostOrganizationsTargetFrom — the target is what the host declares', () => {
  it('takes the first non-built-in row of the organization section; an absolute address leaves', () => {
    expect(hostOrganizationsTargetFrom([accountApp([...BUILT_IN_ROWS, hostRow(CLOUD_PAGE)])])).toEqual({
      href: CLOUD_PAGE,
      leaves: true,
    });
  });

  it('a console path is a router hop', () => {
    expect(hostOrganizationsTargetFrom([accountApp([hostRow(CONTROL_PLANE_PAGE)])])).toEqual({
      href: CONTROL_PLANE_PAGE,
      leaves: false,
    });
  });

  it('a server path leaves by a document load', () => {
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('/api/v1/cloud/organizations/go')])])?.leaves).toBe(true);
  });

  it('names nothing when only the built-in rows are there, or a row points back at /organizations', () => {
    expect(hostOrganizationsTargetFrom([accountApp(BUILT_IN_ROWS)])).toBeNull();
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('/organizations/acme/members')])])).toBeNull();
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('/organizations?create=1')])])).toBeNull();
  });

  it('a same-origin absolute address back to the legacy pages is never taken (it would reload forever)', () => {
    const root = 'https://env.example.test/_console/';
    for (const url of [
      'https://env.example.test/_console/organizations',
      'https://env.example.test/_console/organizations?create=1',
      'https://env.example.test/_console/Organizations/acme/members',
    ]) {
      expect(hostOrganizationsTargetFrom([accountApp([hostRow(url)])], root)).toBeNull();
    }
    // Under the same origin but outside the console's mount, and on another origin, it is a target.
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('https://env.example.test/organizations')])], root)?.href).toBe(
      'https://env.example.test/organizations',
    );
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('https://cloud.example.test/_console/organizations')])], root)?.leaves).toBe(true);
    // Mounted at the origin root too.
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('https://env.example.test/organizations')])], 'https://env.example.test/')).toBeNull();
  });

  it('ignores case on the legacy path and skips relative ./ rows', () => {
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('/ORGANIZATIONS/acme')])])).toBeNull();
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('./my-organizations')])])).toBeNull();
  });

  it('refuses a target the navigation rule does not admit', () => {
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('javascript:alert(1)')])])).toBeNull();
    expect(hostOrganizationsTargetFrom([accountApp([hostRow('//evil.test/x')])])).toBeNull();
  });

  it('names nothing without a served Account app', () => {
    expect(hostOrganizationsTargetFrom([])).toBeNull();
    expect(hostOrganizationsTargetFrom([{ ...accountApp([hostRow(CLOUD_PAGE)]), active: false }])).toBeNull();
  });
});

describe('hostOrganizationsHref — a legacy create request (objectstack#40228)', () => {
  it('adds the create action address only for create=1, keeping the query and hash', () => {
    expect(hostOrganizationsHref(CONTROL_PLANE_PAGE, '?create=1')).toBe(`${CONTROL_PLANE_PAGE}?runAction=create_organization`);
    expect(hostOrganizationsHref('/apps/x/page/y?tab=a#top', '?create=1&manage=1')).toBe(
      '/apps/x/page/y?tab=a&runAction=create_organization#top',
    );
    expect(hostOrganizationsHref(CONTROL_PLANE_PAGE, '')).toBe(CONTROL_PLANE_PAGE);
    expect(hostOrganizationsHref(CONTROL_PLANE_PAGE, '?create=0')).toBe(CONTROL_PLANE_PAGE);
    expect(hostOrganizationsHref(CONTROL_PLANE_PAGE, '?manage=1')).toBe(CONTROL_PLANE_PAGE);
  });

  it('adds it only to a console page route: never to an object list, a server path or another address', () => {
    expect(hostOrganizationsHref(CLOUD_PAGE, '?create=1')).toBe(`${CLOUD_PAGE}?runAction=create_organization`);
    for (const href of [
      '/apps/cloud_control/sys_organization',
      '/apps/cloud_control/sys_organization?view=all',
      '/api/v1/cloud/organizations',
      'https://cloud.example.test/organizations',
      'https://cloud.example.test/_console/apps/cloud_control/sys_organization',
      '/apps/cloud_control/page/organization_switch/extra',
    ]) {
      expect(hostOrganizationsHref(href, '?create=1')).toBe(href);
    }
  });
});

describe('hostServesOrganizations — the reading the built-in rows yield on', () => {
  it('is on for cloudManaged or hostOrganizationMenu only', () => {
    expect(hostServesOrganizations({ cloudManaged: true })).toBe(true);
    expect(hostServesOrganizations({ hostOrganizationMenu: true })).toBe(true);
    expect(hostServesOrganizations({ multiOrgEnabled: true })).toBe(false);
    expect(hostServesOrganizations(null)).toBe(false);
    expect(hostServesOrganizations(undefined)).toBe(false);
  });
});

describe('isAtHostOrganizations', () => {
  it('matches the console path, ignoring the query and a trailing slash', () => {
    const target = { href: `${CONTROL_PLANE_PAGE}?x=1`, leaves: false };
    expect(isAtHostOrganizations(target, CONTROL_PLANE_PAGE)).toBe(true);
    expect(isAtHostOrganizations(target, `${CONTROL_PLANE_PAGE}/`)).toBe(true);
    expect(isAtHostOrganizations(target, '/apps/cloud_control')).toBe(false);
    expect(isAtHostOrganizations(target, '/APPS/cloud_control/page/organization_switch')).toBe(true);
    expect(isAtHostOrganizations({ href: CLOUD_PAGE, leaves: true }, '/_console/apps/cloud_control/page/organization_switch')).toBe(false);
    expect(isAtHostOrganizations(null, CONTROL_PLANE_PAGE)).toBe(false);
  });
});

describe('HostOrganizationsGate', () => {
  const replace = vi.fn();
  const originalLocation = window.location;

  beforeEach(() => {
    replace.mockReset();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { origin: originalLocation.origin, href: originalLocation.href, pathname: originalLocation.pathname, replace },
    });
    metadata = { apps: [accountApp([...BUILT_IN_ROWS, hostRow(CLOUD_PAGE)])], loading: false, getTypeStatus: () => 'ready' };
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/organizations/*"
            element={
              <HostOrganizationsGate>
                <div data-testid="legacy">LEGACY</div>
              </HostOrganizationsGate>
            }
          />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('self-hosted: the legacy page draws as before', async () => {
    auth = withFeatures({ multiOrgEnabled: true });
    renderAt('/organizations');
    expect(await screen.findByTestId('legacy')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a host with no config read draws the legacy page', async () => {
    auth = {};
    renderAt('/organizations');
    expect(await screen.findByTestId('legacy')).toBeTruthy();
  });

  it.each(['/organizations', '/organizations/acme/members', '/organizations/acme/invitations', '/organizations/acme/settings'])(
    'cloud-managed: %s leaves for the host page and never draws the legacy layout',
    async (path) => {
      auth = withFeatures({ cloudManaged: true });
      renderAt(path);
      await waitFor(() => expect(replace).toHaveBeenCalledWith(CLOUD_PAGE));
      expect(screen.queryByTestId('legacy')).toBeNull();
    },
  );

  // objectstack#40228 — the legacy create request travels as the page address
  // of the host's create action, so the host's page opens its create dialog.
  it('cloud-managed: /organizations?create=1 leaves with the create action addressed', async () => {
    auth = withFeatures({ cloudManaged: true });
    renderAt('/organizations?create=1');
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`${CLOUD_PAGE}?runAction=create_organization`));
    expect(screen.queryByTestId('legacy')).toBeNull();
  });

  it('control plane: /organizations?create=1 hops to its own page with the create action addressed', async () => {
    auth = withFeatures({ hostOrganizationMenu: true });
    metadata = { ...metadata, apps: [accountApp([hostRow(CONTROL_PLANE_PAGE, 'nav_cloud_my_organizations')])] };
    renderAt('/organizations?create=1');
    expect((await screen.findByTestId('location')).textContent).toBe(
      `${CONTROL_PLANE_PAGE}?runAction=create_organization`,
    );
  });

  it('control plane (hostOrganizationMenu): a router hop to its own page', async () => {
    auth = withFeatures({ hostOrganizationMenu: true });
    metadata = { ...metadata, apps: [accountApp([hostRow(CONTROL_PLANE_PAGE, 'nav_cloud_my_organizations')])] };
    renderAt('/organizations/acme/settings');
    expect((await screen.findByTestId('location')).textContent).toBe(CONTROL_PLANE_PAGE);
    expect(replace).not.toHaveBeenCalled();
  });

  it('waits on the app list without drawing the legacy page', async () => {
    auth = withFeatures({ cloudManaged: true });
    metadata = { ...metadata, apps: [], getTypeStatus: () => 'loading' };
    renderAt('/organizations');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('legacy')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a host that declares no row keeps the legacy page (nowhere else to go)', async () => {
    auth = withFeatures({ cloudManaged: true });
    metadata = { ...metadata, apps: [accountApp(BUILT_IN_ROWS)] };
    renderAt('/organizations');
    expect(await screen.findByTestId('legacy')).toBeTruthy();
  });
});

describe('RequireOrganization — the host page is reachable with no organization', () => {
  beforeEach(() => {
    metadata = {
      apps: [accountApp([hostRow(CONTROL_PLANE_PAGE, 'nav_cloud_my_organizations')])],
      loading: false,
      getTypeStatus: () => 'ready',
    };
  });

  function renderGate(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/organizations" element={<LocationProbe />} />
          <Route
            path="*"
            element={
              <RequireOrganization>
                <div data-testid="page">PAGE</div>
              </RequireOrganization>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
  }

  it.each([
    ['no organization at all', { organizations: [], activeOrganization: null }],
    ['organizations but none active', { organizations: [{ id: 'org_1' }, { id: 'org_2' }], activeOrganization: null }],
  ])('control plane, %s: the host page draws, no loop', async (_label, orgs) => {
    auth = { ...withFeatures({ hostOrganizationMenu: true, multiOrgEnabled: true }), isOrganizationsLoading: false, ...orgs };
    renderGate(CONTROL_PLANE_PAGE);
    expect(await screen.findByTestId('page')).toBeTruthy();
  });

  it('control plane, no organization, any other page: still sent to /organizations', async () => {
    auth = {
      ...withFeatures({ hostOrganizationMenu: true, multiOrgEnabled: true }),
      isOrganizationsLoading: false,
      organizations: [],
      activeOrganization: null,
    };
    renderGate('/home');
    expect((await screen.findByTestId('location')).textContent).toBe('/organizations');
  });

  it('self-hosted, no organization at the same path: sent to /organizations as before', async () => {
    auth = {
      ...withFeatures({ multiOrgEnabled: true }),
      isOrganizationsLoading: false,
      organizations: [],
      activeOrganization: null,
    };
    renderGate(CONTROL_PLANE_PAGE);
    expect((await screen.findByTestId('location')).textContent).toBe('/organizations');
  });
});

/**
 * objectstack#40314 — the host's row names its app by name
 * (`/apps/cloud_control/…`) while the console rewrites the URL to the app's
 * package id (`canonicalAppPathname`, #26183). A literal comparison never
 * matched, so a new user with no organization looped between the host page
 * and `/organizations` after the sign-up verify link.
 */
const CONTROL_PLANE_PACKAGE = 'com.objectstack.cloud.control';
const CONTROL_PLANE_APP = { name: 'cloud_control', _packageId: CONTROL_PLANE_PACKAGE };
const CANONICAL_PAGE = `/apps/${CONTROL_PLANE_PACKAGE}/page/organization_switch`;

describe('isAtHostOrganizations — name alias and package id are one address (#40314)', () => {
  const apps = [accountApp([]), CONTROL_PLANE_APP];

  it('a target naming the app by name matches the package-id URL, and the reverse', () => {
    expect(isAtHostOrganizations({ href: CONTROL_PLANE_PAGE, leaves: false }, CANONICAL_PAGE, apps)).toBe(true);
    expect(isAtHostOrganizations({ href: `${CONTROL_PLANE_PAGE}?x=1`, leaves: false }, `${CANONICAL_PAGE}/`, apps)).toBe(true);
    expect(isAtHostOrganizations({ href: CANONICAL_PAGE, leaves: false }, CONTROL_PLANE_PAGE, apps)).toBe(true);
    expect(isAtHostOrganizations({ href: CONTROL_PLANE_PAGE, leaves: false }, CANONICAL_PAGE.toUpperCase(), apps)).toBe(true);
  });

  it('unrelated paths still do not match', () => {
    const target = { href: CONTROL_PLANE_PAGE, leaves: false };
    expect(isAtHostOrganizations(target, `/apps/${CONTROL_PLANE_PACKAGE}`, apps)).toBe(false);
    expect(isAtHostOrganizations(target, `/apps/${CONTROL_PLANE_PACKAGE}/page/other`, apps)).toBe(false);
    expect(isAtHostOrganizations(target, '/apps/com.other.pkg/page/organization_switch', apps)).toBe(false);
    expect(isAtHostOrganizations(target, '/home', apps)).toBe(false);
    // Without the served list the package id is unknown: no guess.
    expect(isAtHostOrganizations(target, CANONICAL_PAGE)).toBe(false);
  });

  it('two apps sharing a name keep their own addresses', () => {
    const twins = [
      { name: 'cloud_control', _packageId: 'com.a' },
      { name: 'cloud_control', _packageId: 'com.b' },
    ];
    expect(isAtHostOrganizations({ href: '/apps/com.a/page/x', leaves: false }, '/apps/com.b/page/x', twins)).toBe(false);
  });
});

describe('RequireOrganization — host row by name, URL rewritten to the package id (#40314)', () => {
  beforeEach(() => {
    metadata = {
      apps: [accountApp([hostRow(CONTROL_PLANE_PAGE, 'nav_cloud_my_organizations')]), CONTROL_PLANE_APP],
      loading: false,
      getTypeStatus: () => 'ready',
    };
  });

  it.each([
    ['no organization at all', { organizations: [], activeOrganization: null }],
    ['organizations but none active', { organizations: [{ id: 'org_1' }], activeOrganization: null }],
  ])('%s: the host page draws at its package-id address, no redirect', async (_label, orgs) => {
    auth = { ...withFeatures({ hostOrganizationMenu: true, multiOrgEnabled: true }), isOrganizationsLoading: false, ...orgs };
    render(
      <MemoryRouter initialEntries={[CANONICAL_PAGE]}>
        <Routes>
          <Route path="/organizations" element={<LocationProbe />} />
          <Route
            path="*"
            element={
              <RequireOrganization>
                <div data-testid="page">PAGE</div>
              </RequireOrganization>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('page')).toBeTruthy();
    expect(screen.queryByTestId('location')).toBeNull();
  });
});
