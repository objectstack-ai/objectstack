// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41600 — the first-run checklist asks who has been invited only
 * for a membership role the server answers.
 *
 * The checklist is shown on a platform capability, which a platform
 * administrator holds in every organization; `organization/list-invitations`
 * is judged on the membership role in the active one. A platform administrator
 * who is a plain member was therefore refused with a 403 on every console page.
 * The refusal was caught, so the row was already left out: what is pinned is
 * the request, and that the checklist still settles without its answer.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

const { AUTH, ADAPTER } = vi.hoisted(() => ({
  // The served `sys_user` object: the invite row is drawn only where it offers `invite_user` (objectstack#41755).
  ADAPTER: { getObjectSchema: async () => ({ name: 'sys_user', actions: [{ name: 'invite_user' }] }) },
  AUTH: {
    user: { id: 'u_admin' },
    activeOrganization: { id: 'org_1', name: 'Default Organization' },
    activeMember: null as { id: string; organizationId: string; userId: string; role: string } | null,
    isMembershipResolved: true,
    getMembers: vi.fn(),
    listInvitations: vi.fn(),
    getAuthConfig: vi.fn(),
    updateOrganization: vi.fn(),
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [], objects: [], loading: false, error: null, refresh: async () => {} }),
  resolveSetupAppPath: () => '/apps/setup',
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));

import { FirstRunChecklistPill } from '../FirstRunChecklistPill';
import { FirstRunChecklistProvider } from '../firstRunChecklistState';

const LOCALIZATION_MANIFEST = {
  namespace: 'localization',
  version: 2,
  label: 'Localization',
  scope: 'tenant',
  readPermission: 'setup.access',
  writePermission: 'setup.write',
  specifiers: [
    { type: 'select', key: 'locale', label: 'Default locale', default: 'en-US', options: [{ value: 'en-US', label: 'English (US)' }] },
    { type: 'select', key: 'default_country', label: 'Default country', default: 'US', options: [{ value: 'US', label: 'United States (US)' }] },
    { type: 'select', key: 'timezone', label: 'Default timezone', default: 'UTC', options: [{ value: 'UTC', label: 'UTC' }] },
    { type: 'select', key: 'currency', label: 'Default currency', options: [{ value: 'USD', label: 'USD — US Dollar' }] },
  ],
};
const MAIL_MANIFEST = {
  namespace: 'mail',
  version: 1,
  label: 'Mail Delivery',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  specifiers: [
    { type: 'select', key: 'provider', label: 'Provider', default: 'smtp', options: [{ value: 'smtp', label: 'SMTP' }] },
    { type: 'text', key: 'smtp_host', label: 'SMTP host' },
    { type: 'text', key: 'from_email', label: 'From address' },
  ],
};

function resolved(value: unknown, source = 'default') {
  return { value, source, locked: false, cascadeChain: [{ scope: source, value, effective: true }] };
}
function ok(data: unknown) {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
}

const fetchMock = vi.fn(async (url: string) => {
  if (url === '/api/settings') return ok({ manifests: [LOCALIZATION_MANIFEST, MAIL_MANIFEST] });
  if (url === '/api/settings/localization') {
    return ok({
      manifest: LOCALIZATION_MANIFEST,
      values: { locale: resolved('en-US'), default_country: resolved('US'), timezone: resolved('UTC'), currency: resolved(null) },
    });
  }
  if (url === '/api/settings/mail') return ok({ manifest: MAIL_MANIFEST, values: { provider: resolved('smtp') } });
  return { ok: false, status: 404, statusText: 'Not Found', headers: new Headers(), json: async () => ({}) } as unknown as Response;
});

const ADMIN: MePermissionsAuthenticatedResponse & { systemPermissions: string[] } = {
  authenticated: true,
  userId: 'u_admin',
  tenantId: 'org_1',
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: [],
  objects: {},
  fields: {},
  systemPermissions: ['setup.access', 'setup.write', 'manage_platform_settings', 'studio.access'],
};

function tree() {
  return (
    <MemoryRouter initialEntries={['/apps/sales']}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={ADMIN}>
          <FirstRunChecklistProvider>
            <FirstRunChecklistPill where="sidebar" />
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>
  );
}

const member = (role: string, organizationId = 'org_1') => ({ id: 'm_1', organizationId, userId: 'u_admin', role });

async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

const pillCount = () => screen.queryByTestId('first-run-checklist-pill-count')?.textContent ?? null;

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  AUTH.getMembers.mockReset().mockResolvedValue([{ id: 'm_1' }]);
  AUTH.listInvitations.mockReset().mockResolvedValue([]);
  AUTH.getAuthConfig.mockReset().mockResolvedValue({ features: { cloudManaged: false } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the invitation question goes out only for a role that may list them (objectstack#41600)', () => {
  it.each(['member', 'external'])('a platform administrator who is a plain %s sends none, and the checklist settles', async (role) => {
    AUTH.activeMember = member(role);
    AUTH.isMembershipResolved = true;
    render(tree());
    await flush();
    // Basics, mail and the first app: the invite row is left out, as an unreadable answer leaves it.
    expect(pillCount()).toBe('0/3');
    expect(AUTH.listInvitations).not.toHaveBeenCalled();
  });

  it.each(['owner', 'admin', 'delegated_admin'])('an %s is asked once', async (role) => {
    AUTH.activeMember = member(role);
    AUTH.isMembershipResolved = true;
    const view = render(tree());
    await flush();
    view.rerender(tree());
    await flush();
    expect(pillCount()).toBe('0/4');
    expect(AUTH.listInvitations).toHaveBeenCalledTimes(1);
    expect(AUTH.listInvitations).toHaveBeenCalledWith('org_1');
  });

  // The two shapes of "not known yet": no row read, and the row of the
  // organization a switch is leaving.
  describe.each([
    ['no member row yet', null],
    ["another organization's owner row", member('owner', 'org_0')],
  ])('while the role is being read (%s)', (_label, before) => {
    async function openUnresolved() {
      AUTH.activeMember = before;
      AUTH.isMembershipResolved = false;
      const view = render(tree());
      await flush();
      expect(fetchMock).toHaveBeenCalledWith('/api/settings/localization', expect.anything());
      expect(AUTH.listInvitations).not.toHaveBeenCalled();
      expect(pillCount()).toBeNull();
      return view;
    }

    it.each([
      ['owner', 1, '0/4'],
      ['member', 0, '0/3'],
    ])('nothing is asked until it answers %s', async (role, asked, count) => {
      const view = await openUnresolved();
      AUTH.activeMember = member(role);
      AUTH.isMembershipResolved = true;
      view.rerender(tree());
      await flush();
      expect(AUTH.listInvitations).toHaveBeenCalledTimes(asked);
      expect(pillCount()).toBe(count);
    });

    it('a role that could not be read settles the checklist without asking', async () => {
      const view = await openUnresolved();
      AUTH.activeMember = null;
      AUTH.isMembershipResolved = true;
      view.rerender(tree());
      await flush();
      expect(AUTH.listInvitations).not.toHaveBeenCalled();
      expect(pillCount()).toBe('0/3');
    });
  });

  it('an answer already drawn stays while a later read of the role fails', async () => {
    AUTH.activeMember = member('owner');
    AUTH.isMembershipResolved = true;
    const view = render(tree());
    await flush();
    AUTH.activeMember = null;
    view.rerender(tree());
    await flush();
    expect(pillCount()).toBe('0/4');
    expect(AUTH.listInvitations).toHaveBeenCalledTimes(1);
  });
});
