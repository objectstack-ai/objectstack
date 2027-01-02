// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40303 — the 「Initial setup n/m」 count is one count.
 *
 * A row is drawn only once its reading has answered, so a provider that
 * handed the checklist out before every reading was in drew a count that grew
 * in place after each full page load (measured live: 0/2, then 1/4) and read
 * differently from page to page. `FirstRunChecklistProvider` now hands the
 * checklist out once every reading it will draw has settled — answered, or
 * failed (a failed reading leaves its row out, as before).
 *
 * The reading held back here is the invite row's (members + invitations): it
 * is asked only after the settings answer, so it is always the last of the
 * self-hosted profile's readings to arrive.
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
    // An owner: the role the invite row's questions go out for (objectstack#41600).
    activeMember: { id: 'm_1', organizationId: 'org_1', userId: 'u_admin', role: 'owner' },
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

function renderPill() {
  return render(
    <MemoryRouter initialEntries={['/apps/sales']}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={ADMIN}>
          <FirstRunChecklistProvider>
            <FirstRunChecklistPill where="sidebar" />
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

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
  AUTH.listInvitations.mockReset().mockResolvedValue([]);
  AUTH.getAuthConfig.mockReset().mockResolvedValue({ features: { cloudManaged: false } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the 「Initial setup」 count is drawn once every reading has settled (objectstack#40303)', () => {
  it('draws nothing while the invite reading is out, then the whole count, never a partial one', async () => {
    let answerMembers: (members: unknown[]) => void = () => {};
    AUTH.getMembers.mockReset().mockReturnValue(new Promise((resolve) => (answerMembers = resolve)));
    renderPill();
    await flush();
    // Settings, mail and the profile have answered: before #40303 the pill
    // drew a count here without the invite row, and one more once the members answered.
    expect(AUTH.getMembers).toHaveBeenCalled();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();

    await act(async () => answerMembers([{ id: 'm_1' }]));
    await flush();
    expect(pillCount()).toBe('0/4');
  });

  it('a failed invite reading settles too: the pill draws without that row', async () => {
    AUTH.getMembers.mockReset().mockRejectedValue(new Error('members unreadable'));
    renderPill();
    await flush();
    expect(pillCount()).toBe('0/3');
  });
});
