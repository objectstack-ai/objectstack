// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42699 — an unfinished checklist is drawn from the answers of an
 * earlier load.
 *
 * While a row was left undone, every full page load asked every row's question
 * again: settings, members, invitations, connected access and the first
 * record, about ten requests for a count that had not moved. The provider now
 * keeps each answer on the device and asks a question again only when the list
 * is opened, after a write to the row's source, or once the answer is ten
 * minutes old. Every case counts the reads of a SECOND load.
 */

import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

const { AUTH, SHELL } = vi.hoisted(() => ({
  SHELL: { apps: [] as unknown[], adapter: null as unknown },
  AUTH: {
    user: { id: 'u_admin' } as { id: string } | null,
    activeOrganization: { id: 'org_1', name: 'Default Organization' } as { id: string; name: string } | null,
    activeMember: { id: 'm_1', organizationId: 'org_1', userId: 'u_admin', role: 'owner' } as Record<string, string> | null,
    isMembershipResolved: true,
    getMembers: vi.fn(),
    listInvitations: vi.fn(),
    getAuthConfig: vi.fn(),
    refreshAuthConfig: vi.fn(),
    updateOrganization: vi.fn(),
    inviteMember: vi.fn(),
    cancelInvitation: vi.fn(),
    removeMember: vi.fn(),
    describeDelegableScope: vi.fn(),
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: SHELL.apps, objects: [], loading: false, error: null, refresh: async () => {} }),
  resolveSetupAppPath: () => '/apps/setup',
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => SHELL.adapter,
}));

import { DefaultInvitationsPage, DefaultMembersPage } from '@object-ui/app-shell';
import { notifyDataChanged } from '@object-ui/react';
import { __resetBootPainted } from '../../../loadLocales';
import { OAuthConsentPage } from '../../auth/OAuthConsentPage';
import { FirstRunChecklist, type FirstRunChecklistPlacement } from '../FirstRunChecklist';
import { FirstRunChecklistPill } from '../FirstRunChecklistPill';
import { FirstRunChecklistProvider, FirstRunChecklistSourceWatch } from '../firstRunChecklistState';
import { KEPT_ANSWER_TTL_MS, answersRecordKey } from '../firstRunChecklistLogic';
import { SettingsView } from '../SettingsView';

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
const BRANDING_MANIFEST = {
  namespace: 'branding',
  version: 1,
  label: 'Branding',
  scope: 'tenant',
  readPermission: 'setup.access',
  writePermission: 'setup.write',
  specifiers: [{ type: 'text', key: 'product_name', label: 'Product name' }],
};

function resolved(value: unknown, source = 'default') {
  return { value, source, locked: false, cascadeChain: [{ scope: source, value, effective: true }] };
}
function ok(data: unknown) {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
}
const refused = (status: number) =>
  ({ ok: false, status, statusText: 'No', headers: new Headers(), json: async () => ({}) }) as unknown as Response;

const UNSET = () => ({ locale: resolved('en-US'), default_country: resolved('US'), timezone: resolved('UTC'), currency: resolved(null) });
const SET = () => ({
  locale: resolved('en-US', 'tenant'),
  default_country: resolved('US', 'tenant'),
  timezone: resolved('UTC', 'tenant'),
  currency: resolved('USD', 'tenant'),
});

let localization: Record<string, unknown>;
let mail: Record<string, unknown>;
let mailFails: boolean;
/** While set, a mail read answers only once it resolves. */
let holdMail: Promise<void> | null;
const fetchMock = vi.fn();

const ACCOUNT_APP = {
  name: 'account',
  navigation: [{ type: 'group', id: 'grp', children: [{ type: 'page', id: 'nav_connect_agent', pageName: 'connect_agent' }] }],
};
const SETUP_APP = { name: 'setup', _packageId: 'com.objectstack.setup', navigation: [] };
const OWN_APP = { name: 'crm', _packageId: 'app.crm', navigation: [{ id: 'n_deal', type: 'object', objectName: 'deal' }] };

const ADMIN = ['setup.access', 'setup.write', 'manage_platform_settings', 'studio.access'];
const MEMBER = ['setup.access'];
function permissions(systemPermissions: string[]): MePermissionsAuthenticatedResponse & { systemPermissions: string[] } {
  return {
    authenticated: true,
    userId: 'u_admin',
    tenantId: 'org_1',
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    objects: {},
    fields: {},
    systemPermissions,
  };
}

const getObjectSchema = vi.fn();
let assistants: unknown[];
let created: unknown[];
/** The people the server answers hold a position now; each is a plain member. */
let positionHolders: string[];
/** What the current mount's adapter was asked. */
let adapterReads: { list: ReturnType<typeof vi.fn>; find: ReturnType<typeof vi.fn> };

/** The checklist's reads since this load began, by question. */
function reads() {
  const { list, find } = adapterReads;
  const finds = (object: string) => find.mock.calls.filter(([name]) => name === object).length;
  return {
    settings: fetchMock.mock.calls.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET') === 'GET').length,
    colleagues: AUTH.getMembers.mock.calls.length + AUTH.listInvitations.mock.calls.length + getObjectSchema.mock.calls.length,
    positions: finds('sys_user_position'),
    assistant: list.mock.calls.length + finds('sys_api_key'),
    firstRecord: finds('sys_activity'),
  };
}
const NONE = { settings: 0, colleagues: 0, positions: 0, assistant: 0, firstRecord: 0 };
/** list + localization + mail; members + invitations + `sys_user`; the assignments; clients + keys; the activity feed. */
const EVERY = { settings: 3, colleagues: 3, positions: 1, assistant: 2, firstRecord: 1 };

async function settle() {
  await act(async () => {
    for (let i = 0; i < 16; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

/** A full page load in the same browser: a new mount and a new adapter; the device's storage stays. */
async function load({
  held = ADMIN,
  card,
  settingsPage,
}: { held?: string[]; card?: FirstRunChecklistPlacement; settingsPage?: string } = {}) {
  cleanup();
  fetchMock.mockClear();
  for (const fn of [AUTH.getMembers, AUTH.listInvitations, getObjectSchema]) fn.mockClear();
  const list = vi.fn(async () => ({ clients: assistants, truncated: false }));
  const find = vi.fn(async (object: string) => {
    if (object === 'sys_activity') return { data: created };
    if (object === 'sys_user_position') return { data: positionHolders.map((user_id) => ({ user_id })) };
    if (object === 'sys_member') return { data: positionHolders.map((user_id) => ({ user_id, role: 'member' })) };
    return { data: [] };
  });
  adapterReads = { list, find };
  SHELL.adapter = { getClient: () => ({ oauth: { authorizedClients: { list } } }), find, getObjectSchema };
  const tree = () => (
    <MemoryRouter initialEntries={[settingsPage ? `/settings/${settingsPage}` : '/apps/sales']}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={permissions(held)}>
          <FirstRunChecklistProvider>
            <FirstRunChecklistPill where="sidebar" />
            {card ? <FirstRunChecklist placement={card} /> : null}
            <Routes>
              <Route path="/settings/:namespace" element={<SettingsView />} />
              <Route path="*" element={null} />
            </Routes>
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>
  );
  const view = render(tree());
  await settle();
  return { rerender: () => view.rerender(tree()) };
}

// Managed: basics, invite, positions, assistant, the first app (in from the start) and the first record; mail only once done.
const count = () => screen.queryByTestId('first-run-checklist-pill-count')?.textContent ?? null;
const openPill = async () => {
  fireEvent.click(screen.getByTestId('first-run-checklist-pill'));
  await settle();
};

/** Moves the device's clock on by `ms`, timers left real. */
function later(ms: number) {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now + ms);
}

beforeEach(() => {
  localStorage.clear();
  localization = UNSET();
  mail = { provider: resolved('smtp') };
  mailFails = false;
  holdMail = null;
  assistants = [];
  created = [];
  positionHolders = [];
  AUTH.user = { id: 'u_admin' };
  AUTH.activeOrganization = { id: 'org_1', name: 'Default Organization' };
  AUTH.activeMember = { id: 'm_1', organizationId: 'org_1', userId: 'u_admin', role: 'owner' };
  AUTH.getMembers.mockReset().mockResolvedValue([{ id: 'm_1' }]);
  AUTH.listInvitations.mockReset().mockResolvedValue([]);
  AUTH.getAuthConfig.mockReset().mockResolvedValue({ features: { cloudManaged: true } });
  for (const fn of [AUTH.inviteMember, AUTH.cancelInvitation, AUTH.removeMember, AUTH.describeDelegableScope, AUTH.updateOrganization]) fn.mockReset();
  AUTH.refreshAuthConfig.mockReset().mockResolvedValue(undefined);
  getObjectSchema.mockReset().mockResolvedValue({ name: 'sys_user', actions: [{ name: 'invite_user' }] });
  SHELL.apps = [SETUP_APP, OWN_APP, ACCOUNT_APP];
  fetchMock.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const written = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, resolved(v, 'global')]));
      if (url === '/api/settings/mail') mail = { ...mail, ...written };
      if (url === '/api/settings/localization') localization = { ...localization, ...written };
      return ok({ values: written });
    }
    if (url === '/api/settings') return ok({ manifests: [LOCALIZATION_MANIFEST, MAIL_MANIFEST, BRANDING_MANIFEST] });
    if (url === '/api/settings/localization') return ok({ manifest: LOCALIZATION_MANIFEST, values: localization });
    if (url === '/api/settings/mail' && holdMail) await holdMail;
    if (url === '/api/settings/mail') return mailFails ? refused(503) : ok({ manifest: MAIL_MANIFEST, values: mail });
    if (url === '/api/settings/branding') return ok({ manifest: BRANDING_MANIFEST, values: { product_name: resolved('Acme') } });
    return refused(404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a second load while the checklist is unfinished', () => {
  it('asks nothing, and draws the same count and the same list', async () => {
    await load({ card: 'top' });
    // CONTROL: the first load asks every question, so the counts below can see one.
    expect(reads()).toEqual(EVERY);
    const first = count();
    expect(first).toBe('1/6');
    const card = screen.getByTestId('first-run-checklist').textContent;

    await load({ card: 'top' });
    expect(reads()).toEqual(NONE);
    expect(count()).toBe(first);
    expect(screen.getByTestId('first-run-checklist').textContent).toBe(card);
  });

  it('one question unanswered, one request: a failed read is not kept, and only it goes out again', async () => {
    AUTH.getMembers.mockRejectedValue(new Error('down'));
    await load();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    await load();
    expect(reads()).toEqual({ ...NONE, colleagues: EVERY.colleagues });
    expect(count()).toBe('2/6');
  });

  it('a mail page that could not be read is not kept as "no mail row"', async () => {
    // Self-hosted, where the mail row is drawn before it is done; no first-record row there, and the first app is in.
    AUTH.getAuthConfig.mockResolvedValue({ features: { cloudManaged: false } });
    mailFails = true;
    await load();
    expect(count()).toBe('1/5');
    mailFails = false;
    await load();
    expect(reads()).toEqual({ ...NONE, settings: EVERY.settings });
    expect(count()).toBe('1/6');
  });

  it('storage that cannot be written costs the reads, never the checklist', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
      clear: () => {},
    });
    await load();
    await load();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('1/6');
  });
});

describe('when a kept answer is asked again: the list is opened', () => {
  it('opening the list asks every question once, and the count follows', async () => {
    await load();
    // Changed elsewhere since: another administrator, another browser.
    localization = SET();
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('1/6');

    await openPill();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('3/6');

    // Closed and opened again on the same load: already read.
    fireEvent.click(screen.getByTestId('first-run-checklist-pill'));
    await openPill();
    expect(reads()).toEqual(EVERY);
  });

  it('CONTROL: on the load that read it, opening the list asks nothing more', async () => {
    await load();
    await openPill();
    expect(reads()).toEqual(EVERY);
  });

  it('the list is drawn at once, before the reads answer', async () => {
    await load();
    await load();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    await openPill();
    expect(within(screen.getByTestId('first-run-checklist-popover')).getByTestId('first-run-checklist-row-invite')).toBeTruthy();
  });

  it("a Home card's form asks as it opens, and closes when somebody else has filled it", async () => {
    await load({ card: 'top' });
    localization = SET();
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    await load({ card: 'top' });
    expect(reads()).toEqual(NONE);
    fireEvent.click(screen.getByTestId('first-run-checklist-set-organization_basics'));
    expect(screen.getByTestId('first-run-checklist-save-organization_basics')).toBeTruthy();
    await settle();
    expect(reads().settings).toBe(EVERY.settings);
    expect(screen.queryByTestId('first-run-checklist-save-organization_basics')).toBeNull();
  });

  it("a phone's Home card asks as Continue opens its list", async () => {
    await load({ card: 'afterApps' });
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    await load({ card: 'afterApps' });
    expect(reads()).toEqual(NONE);
    fireEvent.click(screen.getByTestId('first-run-checklist-continue'));
    await settle();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('2/6');
  });

  it("the one line above Home's page asks as Show completed opens the card", async () => {
    // Two rows left: the basics and the assistant.
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    positionHolders = ['u_2'];
    created = [{ id: 'act_1' }];
    await load({ card: 'top' });
    await load({ card: 'top' });
    expect(reads()).toEqual(NONE);
    expect(screen.getByTestId('first-run-checklist').getAttribute('data-one-line')).toBe('true');
    fireEvent.click(screen.getByTestId('first-run-checklist-toggle-done'));
    await settle();
    expect(reads()).toEqual({ ...EVERY, firstRecord: 0 });
  });

  it('a save made while the read its form started is out is not undone by that read, here or on the next load', async () => {
    AUTH.updateOrganization.mockImplementation(async (id: string, { name }: { name: string }) => {
      AUTH.activeOrganization = { id, name };
      return AUTH.activeOrganization;
    });
    await load({ card: 'top' });
    await load({ card: 'top' });
    let answerMail = () => {};
    holdMail = new Promise((resolve) => (answerMail = resolve));
    fireEvent.click(screen.getByTestId('first-run-checklist-set-organization_basics'));
    await settle();
    // CONTROL: the read is out, with the values from before the save in hand.
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/settings/mail')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText(/Organization name/), { target: { value: 'Acme' } });
    fireEvent.change(screen.getByLabelText(/Default currency/), { target: { value: 'USD' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    await settle();
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toHaveLength(1);
    expect(count()).toBe('2/6');

    answerMail();
    holdMail = null;
    await settle();
    expect(count()).toBe('2/6');
    await load({ card: 'top' });
    expect(count()).toBe('2/6');
  });

  it('a read that finds the checklist is no longer this session\'s takes it away, and the next load asks nothing', async () => {
    await load();
    await load();
    const manifests = [{ ...LOCALIZATION_MANIFEST, writePermission: 'something_else' }];
    const routed = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/settings' ? ok({ manifests }) : routed(url, init),
    );
    await openPill();
    expect(count()).toBeNull();
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBeNull();
  });
});

describe("when a kept answer is asked again: a write to the row's source", () => {
  // A membership also decides who holds a position, so that one question goes out with it.
  it.each([
    ['sys_user', 0],
    ['sys_member', 1],
    ['sys_invitation', 0],
  ])('%s: the invite row is read again, and no row it does not decide', async (objectName, positions) => {
    await load();
    await load();
    AUTH.listInvitations.mockResolvedValue([{ id: 'i_1', status: 'pending' }]);
    act(() => notifyDataChanged({ objectName }));
    await settle();
    expect(reads()).toEqual({ ...NONE, colleagues: EVERY.colleagues, positions });
    expect(count()).toBe('2/6');
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('2/6');
  });

  it('sys_user_position: the assign-positions row is read again, and no other (objectstack#47491)', async () => {
    await load();
    await load();
    positionHolders = ['u_2'];
    act(() => notifyDataChanged({ objectName: 'sys_user_position' }));
    await waitFor(() => expect(count()).toBe('2/6'));
    expect(reads()).toEqual({ ...NONE, positions: 1 });
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('2/6');
  });

  it.each(['sys_api_key', 'sys_oauth_consent'])('%s: the assistant row is read again, and no other', async (objectName) => {
    await load();
    await load();
    assistants = [{ id: 'c1', name: 'Claude', authorizedAt: null, lastUsedAt: null }];
    act(() => notifyDataChanged({ objectName }));
    await settle();
    expect(reads()).toEqual({ ...NONE, assistant: EVERY.assistant });
    expect(count()).toBe('2/6');
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('2/6');
  });

  it("a record of the environment's own app: the first-record row is read again; done, it is never asked again", async () => {
    await load();
    await load();
    created = [{ id: 'act_1' }];
    act(() => notifyDataChanged({ objectName: 'deal', recordId: 'd1' }));
    await settle();
    expect(reads()).toEqual({ ...NONE, firstRecord: 1 });
    expect(count()).toBe('2/6');

    // Not by the next record, not by age, not by opening the list.
    act(() => notifyDataChanged({ objectName: 'deal', recordId: 'd2' }));
    await settle();
    expect(reads().firstRecord).toBe(1);
    later(30 * 24 * 60 * 60 * 1000);
    created = [];
    await load();
    await openPill();
    expect(reads()).toEqual({ ...EVERY, firstRecord: 0 });
    expect(count()).toBe('2/6');
  });

  it('CONTROL: a record of another object asks nothing', async () => {
    await load();
    await load();
    act(() => notifyDataChanged({ objectName: 'sys_comment', recordId: 'x' }));
    await settle();
    expect(reads()).toEqual(NONE);
  });

  it('a change that names no object asks nothing now, and everything on the next load', async () => {
    await load();
    await load();
    act(() => notifyDataChanged({ objectName: '*' }));
    await settle();
    expect(reads()).toEqual(NONE);
    await load();
    expect(reads()).toEqual(EVERY);
  });

  it('a save on Setup → Mail: the settings rows are read again, and no other', async () => {
    await load();
    await load({ settingsPage: 'mail' });
    mail = { provider: resolved('smtp'), from_email: resolved('a@b.co', 'global') };
    const field = (await screen.findByLabelText(/SMTP host/)) as HTMLInputElement;
    expect(count()).toBe('1/6');
    fireEvent.change(field, { target: { value: 'mx.acme.co' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(count()).toBe('2/7'));
    expect({ ...reads(), settings: 0 }).toEqual(NONE);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/settings')).toHaveLength(1);
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('2/7');
  });

  it('CONTROL: a save on a settings page no row reads asks nothing', async () => {
    await load();
    await load({ settingsPage: 'branding' });
    fireEvent.change(await screen.findByLabelText(/Product name/), { target: { value: 'Acme CRM' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await settle();
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/settings')).toHaveLength(0);
  });
});

describe('when a kept answer is asked again: a write on a page that mounts no checklist', () => {
  const ORG = { id: 'org_1', name: 'Default Organization', slug: 'default' };

  /** Another page of the console, in the same browser: the watch `App` mounts, and no provider. */
  async function visit(page: ReactElement) {
    cleanup();
    render(
      <MemoryRouter>
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
          <FirstRunChecklistSourceWatch />
          <Routes>
            <Route element={<Outlet context={{ org: ORG }} />}>
              <Route path="*" element={page} />
            </Route>
          </Routes>
        </I18nProvider>
      </MemoryRouter>,
    );
    await settle();
  }

  it("a colleague invited on the organization's members page: the next load reads the invite row, and no other", async () => {
    // Self-hosted: a managed environment's members page invites nobody. No first-record row there, and the first app is in.
    AUTH.getAuthConfig.mockResolvedValue({ features: { cloudManaged: false } });
    await load();
    expect(count()).toBe('1/6');
    AUTH.inviteMember.mockResolvedValue({ id: 'i_1', email: 'b@acme.co', status: 'pending' });
    AUTH.describeDelegableScope.mockResolvedValue(null);
    await visit(<DefaultMembersPage />);
    fireEvent.click(screen.getByTestId('invite-member-btn'));
    fireEvent.change(await screen.findByTestId('invite-email-input'), { target: { value: 'b@acme.co' } });
    fireEvent.click(screen.getByTestId('invite-submit'));
    await waitFor(() => expect(AUTH.inviteMember).toHaveBeenCalledTimes(1));
    await settle();

    AUTH.listInvitations.mockResolvedValue([{ id: 'i_1', status: 'pending' }]);
    await load();
    expect(reads()).toEqual({ ...NONE, colleagues: EVERY.colleagues });
    expect(count()).toBe('2/6');
  });

  it('the one invitation cancelled on the invitations page: the next load reads the row as not done', async () => {
    const pending = { id: 'i_1', email: 'b@acme.co', role: 'member', status: 'pending', expiresAt: '2099-01-01T00:00:00.000Z' };
    AUTH.listInvitations.mockResolvedValue([pending]);
    await load();
    expect(count()).toBe('2/6');
    AUTH.cancelInvitation.mockResolvedValue(undefined);
    await visit(<DefaultInvitationsPage />);
    fireEvent.click(within(screen.getByTestId('invitation-row-i_1')).getByRole('button', { name: /cancel/i }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /cancel invitation/i }));
    await waitFor(() => expect(AUTH.cancelInvitation).toHaveBeenCalledWith('i_1'));
    await settle();

    AUTH.listInvitations.mockResolvedValue([]);
    await load();
    expect(reads()).toEqual({ ...NONE, colleagues: EVERY.colleagues });
    expect(count()).toBe('1/6');
  });

  it.each([
    ['Authorize', '2/6', EVERY.assistant],
    ['Deny', '1/6', 0],
  ])('%s on the consent page: the next load draws %s', async (decision, expected, asked) => {
    await load();
    expect(count()).toBe('1/6');
    const routed = fetchMock.getMockImplementation()!;
    const plain = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/oauth2/public-client')) return plain({ client_name: 'Claude' });
      if (String(url).endsWith('/oauth-consent/request')) {
        return plain({ data: { redirectUri: 'https://claude.example/cb', registeredByAdministrator: true } });
      }
      if (String(url).endsWith('/oauth2/consent')) return plain({ redirect_uri: 'https://claude.example/cb?code=1' });
      return routed(url, init);
    });
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    window.history.pushState({}, '', '/oauth/consent?client_id=c1&scope=openid&sig=s1');
    await visit(<OAuthConsentPage />);
    fireEvent.click(await screen.findByRole('button', { name: decision }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    window.history.pushState({}, '', '/');

    if (decision === 'Authorize') assistants = [{ id: 'c1', name: 'Claude', authorizedAt: null, lastUsedAt: null }];
    await load();
    expect(reads()).toEqual({ ...NONE, assistant: asked });
    expect(count()).toBe(expected);
  });
});

describe('every read waits for the first paint (objectui#12980)', () => {
  it('with the settings kept and the others not, nothing goes out while the boot splash is up', async () => {
    await load();
    const key = answersRecordKey('org_1', 'u_admin');
    const record = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...record, parts: { settings: record.parts.settings } }));

    __resetBootPainted();
    const splash = document.createElement('div');
    splash.setAttribute('data-boot-splash', '');
    document.body.appendChild(splash);
    try {
      await load();
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 80)));
      expect(reads()).toEqual(NONE);
      // Not a count with rows missing either.
      expect(count()).toBeNull();
    } finally {
      splash.remove();
    }
    await waitFor(() => expect(count()).toBe('1/6'));
    expect(reads()).toEqual({ ...EVERY, settings: 0 });
  });
});

describe('when a kept answer is asked again: its age', () => {
  it('ten minutes on, the next load asks every question; just before, none', async () => {
    await load();
    later(KEPT_ANSWER_TTL_MS - 60_000);
    await load();
    expect(reads()).toEqual(NONE);
    vi.mocked(Date.now).mockRestore();
    later(KEPT_ANSWER_TTL_MS + 60_000);
    await load();
    expect(reads()).toEqual(EVERY);
  });

  it('an answer dated in the future is asked again', async () => {
    later(60 * 60 * 1000);
    await load();
    vi.mocked(Date.now).mockRestore();
    await load();
    expect(reads()).toEqual(EVERY);
  });
});

describe('whose answers they are', () => {
  const asOther = (userId: string, orgId: string) => {
    AUTH.user = { id: userId };
    AUTH.activeOrganization = { id: orgId, name: 'Default Organization' };
    AUTH.activeMember = { id: 'm_x', organizationId: orgId, userId, role: 'owner' };
  };
  /** The first administrator's: done where the second's is not. */
  const firstHasAColleague = async () => {
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    await load();
    expect(count()).toBe('2/6');
    AUTH.getMembers.mockResolvedValue([{ id: 'm_x' }]);
  };

  it('another user in the same browser reads for themself', async () => {
    await firstHasAColleague();
    asOther('u_two', 'org_1');
    await load();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('1/6');
  });

  it('another organization of the same user reads for itself, and the first one keeps its own', async () => {
    await firstHasAColleague();
    asOther('u_admin', 'org_2');
    await load();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('1/6');
    asOther('u_admin', 'org_1');
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBe('2/6');
  });

  it('signing out draws nothing, and the next user signed in on the same page never sees the first count', async () => {
    await firstHasAColleague();
    const page = await load();
    expect(count()).toBe('2/6');

    AUTH.user = null;
    AUTH.activeOrganization = null;
    AUTH.activeMember = null;
    page.rerender();
    expect(count()).toBeNull();
    await settle();
    expect(count()).toBeNull();

    asOther('u_two', 'org_1');
    page.rerender();
    expect(count()).toBeNull();
    await settle();
    expect(reads()).toEqual(EVERY);
    expect(count()).toBe('1/6');
  });

  it('a changed capability set reads again, and a former administrator is drawn nothing from the record', async () => {
    await load();
    expect(localStorage.getItem(answersRecordKey('org_1', 'u_admin'))).not.toBeNull();
    await load({ held: MEMBER });
    expect(reads()).toEqual({ ...NONE, settings: 1 });
    expect(count()).toBeNull();
    // The server's "not shown" answer leaves nothing of the administrator's behind.
    expect(JSON.parse(localStorage.getItem(answersRecordKey('org_1', 'u_admin'))!).parts).toEqual({});
  });

  it('hiding the checklist forgets the answers it was drawn from', async () => {
    await load();
    await openPill();
    fireEvent.click(await screen.findByTestId('first-run-checklist-dismiss'));
    await settle();
    expect(Object.keys(JSON.parse(localStorage.getItem(answersRecordKey('org_1', 'u_admin'))!).parts)).toEqual(['firstRecord']);
    await load();
    expect(reads()).toEqual(NONE);
    expect(count()).toBeNull();
  });
});
