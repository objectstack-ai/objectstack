// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41305 — on a host that serves its own organization pages, a
 * legacy member, invitation or settings address opens the page the host
 * declares for that kind (a group per kind in the Account app's organization
 * section), when the slug names the active organization and the page opens in
 * this session; every other case opens the one target of objectstack#40181,
 * and the console never switches organizations to follow a slug.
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
  hostOrganizationPageTargetFrom,
  hostOrganizationsTargetFrom,
  legacyOrganizationAddress,
  legacyOrganizationTargetFrom,
} from '../hostMenuTarget';
import { accountMenuSections } from '../../layout/accountMenuNav';

const ORGS_PAGE = '/apps/cloud_control/page/organization_switch';
const MEMBERS_PAGE = '/apps/cloud_control/page/organization_members';
const INVITATIONS_PAGE = '/apps/cloud_control/page/organization_invitations';
const SETTINGS_PAGE = '/apps/cloud_control/page/organization_general';
const ROOT = 'https://cloud.example.test/_console/';

const BUILT_IN_ROWS = [
  { id: 'nav_account_menu_organizations', type: 'url', label: 'My Organizations', url: '/organizations?manage=1' },
  { id: 'nav_account_menu_create_organization', type: 'url', label: 'Create Organization', url: '/organizations?create=1' },
];

function row(id: string, url: string) {
  return { id, type: 'url', label: id, url, target: '_self' };
}

function kindGroup(kind: 'members' | 'invitations' | 'settings', rows: Array<Record<string, unknown>>) {
  return { id: `grp_account_menu_organization_${kind}`, type: 'group', label: kind, children: rows };
}

function accountApp(rows: Array<Record<string, unknown>>) {
  return {
    name: 'account',
    navigation: [
      {
        id: 'grp_account_menu',
        type: 'group',
        label: 'Account Menu',
        children: [{ id: 'grp_account_menu_organization', type: 'group', label: 'Organization', children: rows }],
      },
    ],
  };
}

/** A host that declares its organizations page and a page per kind. */
const PER_KIND = [
  ...BUILT_IN_ROWS,
  row('nav_cloud_my_organizations', ORGS_PAGE),
  kindGroup('members', [row('nav_cloud_members', MEMBERS_PAGE)]),
  kindGroup('invitations', [row('nav_cloud_invitations', INVITATIONS_PAGE)]),
  kindGroup('settings', [row('nav_cloud_settings', SETTINGS_PAGE)]),
];

const GENERAL = { href: ORGS_PAGE, leaves: false };

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

describe('legacyOrganizationAddress', () => {
  it('reads the slug and the kind; the bare slug is members; other sub-paths name no kind', () => {
    expect(legacyOrganizationAddress('/organizations')).toBeNull();
    expect(legacyOrganizationAddress('/organizations/')).toBeNull();
    expect(legacyOrganizationAddress('/home')).toBeNull();
    expect(legacyOrganizationAddress('/organizations/acme')).toEqual({ slug: 'acme', kind: 'members' });
    expect(legacyOrganizationAddress('/organizations/acme/members')).toEqual({ slug: 'acme', kind: 'members' });
    expect(legacyOrganizationAddress('/Organizations/acme/INVITATIONS/')).toEqual({ slug: 'acme', kind: 'invitations' });
    expect(legacyOrganizationAddress('/organizations/acme/settings')).toEqual({ slug: 'acme', kind: 'settings' });
    expect(legacyOrganizationAddress('/organizations/acme/billing')).toEqual({ slug: 'acme', kind: undefined });
    expect(legacyOrganizationAddress('/organizations/acme/settings/extra')).toEqual({ slug: 'acme', kind: undefined });
    expect(legacyOrganizationAddress('/organizations/a%20b/members')).toEqual({ slug: 'a b', kind: 'members' });
    expect(legacyOrganizationAddress('/organizations/%E0%A4%A/members')).toBeNull();
  });
});

describe('hostOrganizationPageTargetFrom — a kind takes the first openable row of its group', () => {
  it('names each kind its own page; the one target skips the kind groups', () => {
    const apps = [accountApp(PER_KIND)];
    expect(hostOrganizationPageTargetFrom(apps, 'members', ROOT)).toEqual({ href: MEMBERS_PAGE, leaves: false });
    expect(hostOrganizationPageTargetFrom(apps, 'invitations', ROOT)?.href).toBe(INVITATIONS_PAGE);
    expect(hostOrganizationPageTargetFrom(apps, 'settings', ROOT)?.href).toBe(SETTINGS_PAGE);
    expect(hostOrganizationsTargetFrom(apps, ROOT)?.href).toBe(ORGS_PAGE);
  });

  it('the one target never takes a kind row, even one declared before the general row', () => {
    const apps = [accountApp([kindGroup('members', [row('nav_cloud_members', MEMBERS_PAGE)]), row('nav_cloud_my_organizations', ORGS_PAGE)])];
    expect(hostOrganizationsTargetFrom(apps, ROOT)?.href).toBe(ORGS_PAGE);
    expect(hostOrganizationsTargetFrom([accountApp([kindGroup('members', [row('nav_cloud_members', MEMBERS_PAGE)])])], ROOT)).toBeNull();
  });

  // The menu and the redirect agree on what a kind group is: a direct child of
  // the organization section, by the one predicate (`isOrganizationPageGroup`).
  it('a kind group nested below a direct child is an ordinary group: the one target reads it, as the menu draws it, and no kind reads it', () => {
    const nested = [accountApp([{ id: 'grp_other', type: 'group', label: 'other', children: [kindGroup('members', [row('nav_cloud_members', MEMBERS_PAGE)])] }])];
    expect(hostOrganizationsTargetFrom(nested, ROOT)?.href).toBe(MEMBERS_PAGE);
    expect(accountMenuSections(nested[0]!.navigation as never).organization.map((r) => r.id)).toEqual(['nav_cloud_members']);
    expect(hostOrganizationPageTargetFrom(nested, 'members', ROOT)).toBeNull();
  });

  it('a kind row that loops under /organizations falls to the next row of its group, else to none', () => {
    const looping = row('nav_loop', '/organizations/acme/members');
    expect(
      hostOrganizationPageTargetFrom([accountApp([kindGroup('members', [looping, row('nav_cloud_members', MEMBERS_PAGE)])])], 'members', ROOT)?.href,
    ).toBe(MEMBERS_PAGE);
    expect(hostOrganizationPageTargetFrom([accountApp([kindGroup('members', [looping])])], 'members', ROOT)).toBeNull();
    expect(hostOrganizationPageTargetFrom([accountApp([kindGroup('members', [row('x', `${ROOT}organizations/acme`)])])], 'members', ROOT)).toBeNull();
  });

  it('a page on another origin is never a kind target; one on this origin is', () => {
    const elsewhere = `https://env.example.test/_console${MEMBERS_PAGE}`;
    expect(hostOrganizationPageTargetFrom([accountApp([kindGroup('members', [row('x', elsewhere)])])], 'members', ROOT)).toBeNull();
    const here = `https://cloud.example.test/_console${MEMBERS_PAGE}`;
    expect(hostOrganizationPageTargetFrom([accountApp([kindGroup('members', [row('x', here)])])], 'members', ROOT)).toEqual({
      href: here,
      leaves: true,
    });
  });

  it('a kind the host declares nothing for names nothing', () => {
    expect(hostOrganizationPageTargetFrom([accountApp([...BUILT_IN_ROWS, row('nav_cloud_my_organizations', ORGS_PAGE)])], 'members', ROOT)).toBeNull();
  });
});

describe('legacyOrganizationTargetFrom — the slug must name the active organization', () => {
  const apps = [accountApp(PER_KIND)];
  const at = (pathname: string, activeSlug: string | null) =>
    legacyOrganizationTargetFrom({ general: GENERAL, apps, pathname, activeSlug, consoleRoot: ROOT });

  it('the active organization: each kind its own page', () => {
    expect(at('/organizations/acme/members', 'acme')).toEqual({ href: MEMBERS_PAGE, leaves: false, kindTarget: true });
    expect(at('/organizations/ACME/invitations', 'acme').href).toBe(INVITATIONS_PAGE);
    expect(at('/organizations/acme/settings', 'acme').href).toBe(SETTINGS_PAGE);
    expect(at('/organizations/acme', 'acme').href).toBe(MEMBERS_PAGE);
  });

  it('another organization, no active one, no kind, or /organizations itself: the one target', () => {
    for (const [path, slug] of [
      ['/organizations/other/members', 'acme'],
      ['/organizations/acme/members', null],
      ['/organizations/acme/billing', 'acme'],
      ['/organizations', 'acme'],
    ] as const) {
      expect(at(path, slug)).toEqual({ ...GENERAL, kindTarget: false });
    }
  });
});

describe('HostOrganizationsGate — per-kind hops', () => {
  const replace = vi.fn();
  const switchOrganization = vi.fn();
  const originalLocation = window.location;

  beforeEach(() => {
    replace.mockReset();
    switchOrganization.mockReset();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { origin: originalLocation.origin, href: originalLocation.href, pathname: originalLocation.pathname, replace },
    });
    metadata = { apps: [accountApp(PER_KIND)], loading: false, getTypeStatus: () => 'ready' };
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  });

  function controlPlane(activeSlug: string | null, extra: Record<string, unknown> = {}) {
    auth = {
      getAuthConfig: () => Promise.resolve({ features: { hostOrganizationMenu: true } }),
      isOrganizationsLoading: false,
      isMembershipResolved: true,
      organizations: [{ id: 'org_acme', slug: 'acme' }, { id: 'org_other', slug: 'other' }],
      activeOrganization: activeSlug ? { id: `org_${activeSlug}`, slug: activeSlug } : null,
      switchOrganization,
      ...extra,
    };
  }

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

  it.each([
    ['/organizations/acme/members', MEMBERS_PAGE],
    ['/organizations/acme/invitations', INVITATIONS_PAGE],
    ['/organizations/acme/settings', SETTINGS_PAGE],
    ['/organizations/acme', MEMBERS_PAGE],
  ])('active organization: %s opens its own page', async (path, page) => {
    controlPlane('acme');
    renderAt(path);
    expect((await screen.findByTestId('location')).textContent).toBe(page);
    expect(screen.queryByTestId('legacy')).toBeNull();
    expect(switchOrganization).not.toHaveBeenCalled();
  });

  it('another organization: the organizations page, and no switch', async () => {
    controlPlane('acme');
    renderAt('/organizations/other/settings');
    expect((await screen.findByTestId('location')).textContent).toBe(ORGS_PAGE);
    expect(switchOrganization).not.toHaveBeenCalled();
  });

  it('waits for the organization list before deciding, drawing no legacy page', async () => {
    controlPlane(null, { isOrganizationsLoading: true });
    const view = renderAt('/organizations/acme/members');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('location')).toBeNull();
    expect(screen.queryByTestId('legacy')).toBeNull();
    controlPlane('acme');
    view.rerender(
      <MemoryRouter initialEntries={['/organizations/acme/members']}>
        <Routes>
          <Route path="/organizations/*" element={<HostOrganizationsGate><div data-testid="legacy">LEGACY</div></HostOrganizationsGate>} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect((await screen.findByTestId('location')).textContent).toBe(MEMBERS_PAGE);
  });

  it('the create request rides on the organizations page only, never on a kind page', async () => {
    controlPlane('acme');
    renderAt('/organizations/acme/members?create=1');
    expect((await screen.findByTestId('location')).textContent).toBe(MEMBERS_PAGE);
  });

  it('a host with one row: every legacy address opens it, without waiting on the organization list', async () => {
    controlPlane(null, { isOrganizationsLoading: true });
    metadata = { ...metadata, apps: [accountApp([...BUILT_IN_ROWS, row('nav_cloud_my_organizations', ORGS_PAGE)])] };
    renderAt('/organizations/acme/members');
    expect((await screen.findByTestId('location')).textContent).toBe(ORGS_PAGE);
  });

  it('hosted environment: a kind page on the cloud origin is not taken; the organizations page is', async () => {
    const cloud = 'https://cloud.example.test/_console';
    auth = {
      getAuthConfig: () => Promise.resolve({ features: { cloudManaged: true } }),
      isOrganizationsLoading: false,
      isMembershipResolved: true,
      activeOrganization: { id: 'org_acme', slug: 'acme' },
    };
    metadata = {
      ...metadata,
      apps: [accountApp([row('nav_cloud_my_organizations', `${cloud}${ORGS_PAGE}`), kindGroup('members', [row('nav_cloud_members', `${cloud}${MEMBERS_PAGE}`)])])],
    };
    renderAt('/organizations/acme/members');
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`${cloud}${ORGS_PAGE}`));
    expect(replace).toHaveBeenCalledTimes(1);
  });
});
