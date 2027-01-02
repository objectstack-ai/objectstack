// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The administrator's first-run checklist (objectstack#30206), which replaces
 * the dialog that asked for the workspace timezone and currency, and since
 * objectstack#36739 carries one required form (the organization's basics), the
 * other platform rows optional, and a sidebar 「Initial setup n/m」 pill.
 *
 * The two rules the dialog's rulings set still hold, and are pinned here on the
 * wire: the browser's answers only PRE-FILL a row, and nothing is written until
 * the row's Confirm (objectui#11693 B2); an unset currency stays on the list
 * until it is set (objectstack#28872).
 *
 * Every pin drives the REAL settings client (`api.ts`) against a stubbed
 * `fetch`, so "exactly one write" counts `PUT /api/settings/localization`
 * requests rather than calls on a mock, and the capability answer comes from
 * the real `MePermissionsProvider`. The browser is stubbed at its readers:
 * `navigator.languages` / `navigator.language` and
 * `Intl.DateTimeFormat.prototype.resolvedOptions`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import {
  MePermissionsProvider,
  type MePermissionsAuthenticatedResponse,
  type MePermissionsResponse,
} from '@object-ui/permissions';

const { AUTH, toastError, toastSuccess, SHELL } = vi.hoisted(() => ({
  // What the Connect an AI Assistant row reads: the served apps (for the page's
  // path) and the adapter (for what this administrator has connected).
  // Also what the invite row reads: the served `sys_user` object (`getObjectSchema`).
  SHELL: { apps: [] as unknown[], adapter: null as unknown },
  AUTH: {
    user: { id: 'u_admin' },
    activeOrganization: { id: 'org_1', name: 'Default Organization' } as { id: string; name: string },
    // An owner: the role the invite row's questions go out for (objectstack#41600).
    activeMember: { id: 'm_1', organizationId: 'org_1', userId: 'u_admin', role: 'owner' },
    isMembershipResolved: true,
    getMembers: vi.fn(),
    listInvitations: vi.fn(),
    // The served auth config: its `features.cloudManaged` selects the host profile.
    getAuthConfig: vi.fn(),
    // The organization rename the basics form's Save sends with the settings write.
    updateOrganization: vi.fn(),
  },
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));
vi.mock('sonner', () => ({ toast: { error: toastError, success: toastSuccess } }));
// The checklist reads the apps (for the Setup app's path) from the metadata
// provider; the real surface is inherited and only that read is stubbed.
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: SHELL.apps, objects: [], loading: false, error: null, refresh: async () => {} }),
  resolveSetupAppPath: () => '/apps/setup',
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => SHELL.adapter,
}));

import { useHomeItemClaimed, type HomeItem } from '@object-ui/app-shell';
import { FirstRunChecklist, type FirstRunChecklistPlacement } from '../FirstRunChecklist';
import { FirstRunChecklistLookBack, FirstRunChecklistMenuItem, FirstRunChecklistPill } from '../FirstRunChecklistPill';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@object-ui/components';
import { FirstRunChecklistProvider } from '../firstRunChecklistState';
import { __resetBootPainted } from '../../../loadLocales';
import type { Specifier } from '../types';
import { builtInLocales } from '@object-ui/i18n/locales';

const LOCALE_SPEC: Specifier = {
  type: 'select',
  key: 'locale',
  label: 'Default locale',
  default: 'en-US',
  options: [
    { value: 'en-US', label: 'English (US)' },
    { value: 'zh-CN', label: '中文（简体）' },
  ],
};
const COUNTRY_SPEC: Specifier = {
  type: 'select',
  key: 'default_country',
  label: 'Default country',
  default: 'US',
  pattern: '^[A-Za-z]{2}$',
  valueDomain: 'iso_3166_alpha2',
  options: [
    { value: 'US', label: 'United States (US)' },
    { value: 'CN', label: 'China (CN)' },
  ],
};
const TIMEZONE_SPEC: Specifier = {
  type: 'select',
  key: 'timezone',
  label: 'Default timezone',
  default: 'UTC',
  valueDomain: 'iana_time_zone',
  options: [
    { value: 'UTC', label: 'UTC' },
    { value: 'Asia/Shanghai', label: '(UTC+08) Shanghai' },
  ],
};
const CURRENCY_SPEC: Specifier = {
  type: 'select',
  key: 'currency',
  label: 'Default currency',
  valueDomain: 'iso_4217_currency',
  options: [
    { value: 'USD', label: 'USD — US Dollar' },
    { value: 'CNY', label: 'CNY — Chinese Yuan' },
  ],
};

const LOCALIZATION_MANIFEST = {
  namespace: 'localization',
  version: 2,
  label: 'Localization',
  scope: 'tenant',
  readPermission: 'setup.access',
  writePermission: 'setup.write',
  specifiers: [{ type: 'group', id: 'region', label: 'Region' }, LOCALE_SPEC, COUNTRY_SPEC, TIMEZONE_SPEC, CURRENCY_SPEC],
};
const MAIL_MANIFEST = {
  namespace: 'mail',
  version: 1,
  label: 'Mail Delivery',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  specifiers: [
    { type: 'select', key: 'provider', label: 'Provider', default: 'smtp', options: [{ value: 'smtp', label: 'SMTP' }, { value: 'log', label: 'Log only' }] },
    { type: 'text', key: 'smtp_host', label: 'SMTP host' },
    { type: 'text', key: 'from_email', label: 'From address' },
  ],
};

type Source = 'env' | 'global' | 'tenant' | 'user' | 'default';
function resolved(value: unknown, source: Source = 'default') {
  return { value, source, locked: source === 'env', cascadeChain: [{ scope: source, value, effective: true }] };
}

function freshLocalization(): Record<string, ReturnType<typeof resolved>> {
  return {
    locale: resolved('en-US'),
    default_country: resolved('US'),
    timezone: resolved('UTC'),
    currency: resolved(null),
  };
}

/**
 * `sys_user` as the server serves it. A host that offers its own invitation
 * (plugin-auth's `offerInviteUserAction: false`) registers the object without
 * `invite_user`; its other actions stay.
 */
const SERVED_SYS_USER = {
  name: 'sys_user',
  label: 'User',
  actions: [
    { name: 'invite_user', label: 'Invite User', type: 'api', locations: ['list'] },
    { name: 'create_user', label: 'Create User', type: 'api', locations: ['list'] },
  ],
};
const SYS_USER_INVITE_WITHHELD = {
  ...SERVED_SYS_USER,
  actions: SERVED_SYS_USER.actions.filter((action) => action.name !== 'invite_user'),
};
const getObjectSchema = vi.fn<(objectName: string) => Promise<unknown>>();

let localizationValues = freshLocalization();
let mailValues: Record<string, ReturnType<typeof resolved>> = { provider: resolved('smtp') };
// The mail page's `live` statement, when the test serves one.
let mailLive: Record<string, unknown> | null = null;
let putRefusal: unknown = null;
// Manifests listed beside localization and mail (the `ai` one, for the built-in AI row), and the `ai` page.
let extraManifests: unknown[] = [];
let aiPayload: Record<string, unknown> | null = null;

function ok(data: unknown) {
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
}

const fetchMock = vi.fn();
function routeFetch() {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (url === '/api/settings' && method === 'GET') {
      return ok({ manifests: [LOCALIZATION_MANIFEST, MAIL_MANIFEST, ...extraManifests] });
    }
    if (url === '/api/settings/ai' && method === 'GET' && aiPayload) return ok(aiPayload);
    if (url === '/api/settings/localization' && method === 'GET') {
      return ok({ manifest: LOCALIZATION_MANIFEST, values: localizationValues });
    }
    if (url === '/api/settings/mail' && method === 'GET') {
      return ok({ manifest: MAIL_MANIFEST, values: mailValues, ...(mailLive ? { live: mailLive } : {}) });
    }
    if (url === '/api/settings/localization' && method === 'PUT') {
      if (putRefusal) {
        return { ok: false, status: 400, statusText: 'Bad Request', headers: new Headers(), json: async () => putRefusal } as unknown as Response;
      }
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const written = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, resolved(v, 'tenant')]));
      localizationValues = { ...localizationValues, ...written };
      return ok({ values: written });
    }
    return { ok: false, status: 404, statusText: 'Not Found', headers: new Headers(), json: async () => ({}) } as unknown as Response;
  });
}

const calls = (method: string, url: string) =>
  fetchMock.mock.calls.filter(([u, init]) => u === url && ((init as RequestInit | undefined)?.method ?? 'GET') === method);
const puts = () => calls('PUT', '/api/settings/localization');

function permissionsPayload(systemPermissions: string[] | undefined): MePermissionsResponse {
  const base: MePermissionsAuthenticatedResponse = {
    authenticated: true,
    userId: 'u_admin',
    tenantId: 'org_1',
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    objects: {},
    fields: {},
  };
  return systemPermissions === undefined ? base : { ...base, systemPermissions };
}

const ADMIN = ['setup.access', 'setup.write', 'manage_platform_settings', 'studio.access'];
const MEMBER = ['setup.access'];

/** No default for `systemPermissions`: "not reported" must stay apart from the admin set. */
function renderChecklist(
  systemPermissions: string[] | undefined,
  language = 'en',
  placement?: FirstRunChecklistPlacement,
) {
  return render(
    <MemoryRouter>
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={permissionsPayload(systemPermissions)}>
          <FirstRunChecklistProvider>
            <FirstRunChecklist placement={placement} />
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

/** The browser's Back, as a button the test presses. */
function BackButton() {
  const navigate = useNavigate();
  return <button type="button" data-testid="test-history-back" onClick={() => navigate(-1)} />;
}

/** The sidebar's pill, as an app's sidebar draws it, under the one provider. */
function renderPill(systemPermissions: string[] | undefined, language = 'en') {
  return render(
    <MemoryRouter initialEntries={['/apps/sales']}>
      <BackButton />
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={permissionsPayload(systemPermissions)}>
          <FirstRunChecklistProvider>
            <FirstRunChecklistPill where="sidebar" />
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

/**
 * The pill and the account menu's 「Initial setup」 item, as the console draws
 * them, under the one provider and the look-back dialog's holder. The account
 * menu is a bare dropdown here: its place for the item is pinned in
 * app-shell's AccountMenu tests.
 */
function renderAccountMenu(systemPermissions: string[] | undefined, language = 'en') {
  return render(
    <MemoryRouter initialEntries={['/apps/sales']}>
      <BackButton />
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={permissionsPayload(systemPermissions)}>
          <FirstRunChecklistProvider>
            <FirstRunChecklistLookBack>
              <FirstRunChecklistPill where="sidebar" />
              <DropdownMenu>
                <DropdownMenuTrigger data-testid="test-account-menu">Account</DropdownMenuTrigger>
                <DropdownMenuContent>
                  <FirstRunChecklistMenuItem />
                </DropdownMenuContent>
              </DropdownMenu>
            </FirstRunChecklistLookBack>
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

function openAccountMenu() {
  fireEvent.keyDown(screen.getByTestId('test-account-menu'), { key: 'Enter' });
  return screen.getByRole('menu');
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

const row = (id: string) => screen.getByTestId(`first-run-checklist-row-${id}`);

/** Unfolds the rows that are done, which the checklist folds away (objectstack#32157). */
async function showDone() {
  fireEvent.click(await screen.findByTestId('first-run-checklist-toggle-done'));
}

let browserZone = 'Asia/Shanghai';
let browserLanguages = ['zh-CN'];
const realResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

beforeEach(() => {
  fetchMock.mockReset();
  toastError.mockReset();
  toastSuccess.mockReset();
  localStorage.clear();
  localizationValues = freshLocalization();
  mailValues = { provider: resolved('smtp') };
  mailLive = null;
  putRefusal = null;
  extraManifests = [];
  aiPayload = null;
  AUTH.activeOrganization = { id: 'org_1', name: 'Default Organization' };
  SHELL.apps = [];
  SHELL.adapter = { getObjectSchema };
  getObjectSchema.mockReset().mockResolvedValue(SERVED_SYS_USER);
  AUTH.getMembers.mockReset().mockResolvedValue([{ id: 'm_1' }]);
  AUTH.listInvitations.mockReset().mockResolvedValue([]);
  AUTH.getAuthConfig.mockReset().mockResolvedValue({ features: { cloudManaged: false } });
  AUTH.updateOrganization.mockReset().mockImplementation(async (id: string, data: { name: string }) => {
    AUTH.activeOrganization = { id, name: data.name };
    return AUTH.activeOrganization;
  });
  browserZone = 'Asia/Shanghai';
  browserLanguages = ['zh-CN'];
  vi.stubGlobal('fetch', fetchMock);
  routeFetch();
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...realResolvedOptions.call(this), timeZone: browserZone };
  });
  vi.spyOn(window.navigator, 'languages', 'get').mockImplementation(() => browserLanguages);
  vi.spyOn(window.navigator, 'language', 'get').mockImplementation(() => browserLanguages[0] ?? '');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ALL_KEYS_SET = () => ({
  locale: resolved('en-US', 'tenant'),
  default_country: resolved('US', 'tenant'),
  timezone: resolved('Asia/Shanghai', 'tenant'),
  currency: resolved('CNY', 'tenant'),
});
const DELIVERING_MAIL = () => ({
  provider: resolved('smtp', 'global'),
  smtp_host: resolved('mx', 'global'),
  from_email: resolved('a@b.co', 'global'),
});
/** An app of the organization's own on the launcher: the first-app row (objectstack#47491) is done. */
const ownAppIn = () => {
  SHELL.apps = [{ name: 'crm', _packageId: 'app.crm', navigation: [] }];
};
function drawnRowIds() {
  return within(screen.getByTestId('first-run-checklist'))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('data-testid')?.replace('first-run-checklist-row-', ''));
}
const progressText = () => screen.getByTestId('first-run-checklist-progress').textContent;
const putBody = (i = 0) => JSON.parse(String((puts()[i][1] as RequestInit).body)) as Record<string, unknown>;

describe('only an administrator sees it', () => {
  it('a member: the manifest list is read, no namespace, and nothing is drawn', async () => {
    renderChecklist(MEMBER);
    await settle();
    expect(calls('GET', '/api/settings')).toHaveLength(1);
    expect(calls('GET', '/api/settings/localization')).toHaveLength(0);
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
    expect(AUTH.getMembers).not.toHaveBeenCalled();
  });

  it('no capability answer, or one holding nothing: no request at all', async () => {
    renderChecklist(undefined);
    await settle();
    cleanup();
    renderChecklist([]);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });
});

describe('a session answered "not shown" asks nothing again on this device (objectstack#37182)', () => {
  const listCalls = () => calls('GET', '/api/settings');

  /** Opens the console again, as a new tab of the same browser does: the provider remounts, the device storage stays. */
  async function reopen(systemPermissions: string[]) {
    cleanup();
    renderChecklist(systemPermissions);
    await settle();
  }

  it('a member: the list is read on the first open and not on the next', async () => {
    renderChecklist(MEMBER);
    await settle();
    expect(listCalls()).toHaveLength(1);
    await reopen(MEMBER);
    expect(listCalls()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  it('an owner who holds setup.write where localization asks more (the cloud control plane): one read, then none', async () => {
    const OWNER = ['manage_org_users', 'setup.access', 'setup.write', 'studio.access'];
    const routed = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/settings' && (init?.method ?? 'GET') === 'GET'
        ? ok({ manifests: [{ ...LOCALIZATION_MANIFEST, writePermission: 'manage_platform_settings' }, MAIL_MANIFEST] })
        : routed(url, init),
    );
    renderChecklist(OWNER);
    await settle();
    expect(listCalls()).toHaveLength(1);
    expect(calls('GET', '/api/settings/localization')).toHaveLength(0);
    await reopen(OWNER);
    await reopen(OWNER);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  it("an administrator's answers are no \"not shown\" answer: the checklist is shown on every open, read or kept (objectstack#42699)", async () => {
    renderChecklist(ADMIN);
    expect(await screen.findByTestId('first-run-checklist')).toBeTruthy();
    await reopen(ADMIN);
    expect(await screen.findByTestId('first-run-checklist')).toBeTruthy();
    expect(localStorage.getItem('os:first-run-checklist-not-shown:org_1:u_admin')).toBeNull();
    // The second open draws the first one's answers (firstRunChecklistKeptAnswers-42699).
    expect(listCalls()).toHaveLength(1);
    expect(calls('GET', '/api/settings/localization')).toHaveLength(1);
  });

  it('a changed capability set reads again: a member made an administrator is shown it at once', async () => {
    renderChecklist(MEMBER);
    await settle();
    await reopen(ADMIN);
    expect(listCalls()).toHaveLength(2);
    expect(await screen.findByTestId('first-run-checklist')).toBeTruthy();
  });

  it('a list read that fails is no answer: the next open reads again', async () => {
    const routed = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/settings'
        ? ({ ok: false, status: 503, statusText: 'Service Unavailable', headers: new Headers(), json: async () => ({}) } as unknown as Response)
        : routed(url, init),
    );
    renderChecklist(MEMBER);
    await settle();
    fetchMock.mockImplementation(routed);
    await reopen(MEMBER);
    expect(listCalls()).toHaveLength(2);
  });

  it('another user in the same browser reads for themself', async () => {
    renderChecklist(MEMBER);
    await settle();
    AUTH.user = { id: 'u_other' };
    try {
      await reopen(MEMBER);
    } finally {
      AUTH.user = { id: 'u_admin' };
    }
    expect(listCalls()).toHaveLength(2);
  });
});

describe('one required row, the basics; every other platform row optional (objectstack#36739)', () => {
  it('a fresh workspace: the basics first and required, then mail and invite, optional, each with its way in', async () => {
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    for (const id of ['organization_basics', 'mail', 'invite', 'first_app']) expect(row(id).getAttribute('data-done')).toBe('false');
    expect(row('organization_basics').getAttribute('data-optional')).toBeNull();
    expect(screen.queryByTestId('first-run-checklist-optional-organization_basics')).toBeNull();
    for (const id of ['mail', 'invite', 'first_app']) {
      expect(row(id).getAttribute('data-optional')).toBe('true');
      expect(screen.getByTestId(`first-run-checklist-optional-${id}`).textContent).toBe('Optional');
    }
    // The progress counts every row drawn, the optional ones included.
    expect(progressText()).toBe('0 of 4 done');
    expect(within(row('organization_basics')).getByText('Organization basics')).toBeTruthy();
    expect(screen.getByTestId('first-run-checklist-set-organization_basics').textContent).toBe('Set');
    expect(screen.getByTestId('first-run-checklist-link-mail').getAttribute('href')).toBe('/apps/setup/system/settings/mail');
    expect(screen.getByTestId('first-run-checklist-link-invite').getAttribute('href')).toBe('/apps/setup/sys_user/view/all_users');
    // Reading is all it did.
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('every key set but the name the platform gave it: the basics are not done', async () => {
    localizationValues = ALL_KEYS_SET();
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(row('organization_basics').getAttribute('data-done')).toBe('false');
    expect(progressText()).toBe('0 of 4 done');
  });

  it('the basics done, with mail, invite and the AI left: finished, and Home draws nothing', async () => {
    localizationValues = ALL_KEYS_SET();
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    renderChecklist(ADMIN);
    await settle();
    await waitFor(() => expect(AUTH.getMembers).toHaveBeenCalled());
    await settle();
    // Mail was read and still answers "not set up"; nobody else is here.
    expect(calls('GET', '/api/settings/mail')).toHaveLength(1);
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  it('a mail setup that delivers still reads done, and moves the progress', async () => {
    mailValues = DELIVERING_MAIL();
    renderChecklist(ADMIN, 'en', 'popover');
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(progressText()).toBe('1 of 4 done');
    await showDone();
    expect(row('mail').getAttribute('data-done')).toBe('true');
    expect(screen.getByTestId('first-run-checklist-link-mail').textContent).toBe('Change');
  });

  it('zh: the rows and the optional mark read in the reader language', async () => {
    renderChecklist(ADMIN, 'zh');
    expect(await screen.findByText('完成初始设置')).toBeTruthy();
    expect(await screen.findByText('组织基本信息')).toBeTruthy();
    expect((await screen.findByTestId('first-run-checklist-optional-mail')).textContent).toBe('可选');
  });
});

describe("the invite row follows the platform's invitation, read from the served sys_user object (objectstack#41755)", () => {
  const usersLinks = () =>
    [...document.querySelectorAll('a[href]')].filter((a) => a.getAttribute('href')?.includes('/sys_user'));

  it('CONTROL: a host that leaves it offered draws the row as before, from one read', async () => {
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(usersLinks()).toHaveLength(1);
    expect(progressText()).toBe('0 of 4 done');
    expect(getObjectSchema.mock.calls).toEqual([['sys_user']]);
  });

  it('a host that withholds it: no row and no link to that page, and the progress counts the rows drawn', async () => {
    getObjectSchema.mockResolvedValue(SYS_USER_INVITE_WITHHELD);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist');
    await settle();
    expect(screen.queryByTestId('first-run-checklist-row-invite')).toBeNull();
    expect(screen.getByTestId('first-run-checklist-row-organization_basics')).toBeTruthy();
    expect(screen.getByTestId('first-run-checklist-row-mail')).toBeTruthy();
    expect(usersLinks()).toEqual([]);
    expect(progressText()).toBe('0 of 3 done');
  });

  it('withheld, with colleagues already here: the done row is left out too, and not counted', async () => {
    getObjectSchema.mockResolvedValue(SYS_USER_INVITE_WITHHELD);
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    renderPill(ADMIN);
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('0/3'));
  });

  it('withheld, every other row done: the checklist is finished and the pill stands aside', async () => {
    getObjectSchema.mockResolvedValue(SYS_USER_INVITE_WITHHELD);
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    mailValues = DELIVERING_MAIL();
    ownAppIn();
    renderAccountMenu(ADMIN);
    // The way back is offered only once the answers are in and nothing is left.
    await settle();
    expect(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item')).toBeTruthy();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
  });

  it.each([
    ['offered', SERVED_SYS_USER, '0/4'],
    ['withheld', SYS_USER_INVITE_WITHHELD, '0/3'],
  ])('while the answer is out nothing is drawn, then the whole count at once (%s)', async (_label, served, count) => {
    let answer: (object: unknown) => void = () => {};
    getObjectSchema.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderPill(ADMIN);
    await settle();
    // Every other reading has answered.
    expect(AUTH.listInvitations).toHaveBeenCalledTimes(1);
    expect(getObjectSchema).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    await act(async () => answer(served));
    expect((await screen.findByTestId('first-run-checklist-pill-count')).textContent).toBe(count);
  });

  it('a refused or failed read leaves the row out, as an unreadable member list does, and the rest is drawn', async () => {
    getObjectSchema.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
    renderPill(ADMIN);
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('0/3'));
  });
});

describe("the invite row leads to the action the Users page offers, judged by the action's own rules (objectstack#43334)", () => {
  // The two actions as the server serves them, their `visible` lowered at parse
  // (platform-objects' `sys-user.object.ts`).
  const cel = (source: string) => ({ dialect: 'cel', source });
  const INVITE = {
    name: 'invite_user',
    label: 'Invite User',
    type: 'api',
    locations: ['list'],
    visible: cel(
      "((features.cloudManaged != true) && features.organization == true) && ('org_owner' in current_user.positions || 'org_admin' in current_user.positions || 'delegated_admin' in current_user.positions)",
    ),
  };
  const ADD_USER = {
    name: 'add_sso_user',
    label: 'Add User',
    type: 'api',
    locations: ['list'],
    requiredPermissions: ['manage_platform_settings'],
    visible: cel('current_user.isPlatformAdmin == true && has(features.cloudManaged) && features.cloudManaged == true'),
  };
  const serve = (...actions: unknown[]) => getObjectSchema.mockResolvedValue({ name: 'sys_user', label: 'User', actions });
  const features = (cloudManaged: boolean) =>
    AUTH.getAuthConfig.mockResolvedValue({ features: { cloudManaged, organization: true, admin: true } });
  const link = () => screen.getByTestId('first-run-checklist-link-invite');
  const plainUser = AUTH.user;

  beforeEach(() => {
    AUTH.user = { id: 'u_admin', isPlatformAdmin: true, positions: ['org_owner'] } as typeof AUTH.user;
    serve(INVITE, ADD_USER);
  });
  afterEach(() => {
    AUTH.user = plainUser;
  });

  it('managed: the row stays, and its button is Add User, the one the Users page draws there', async () => {
    features(true);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(within(row('invite')).getByText('Invite colleagues')).toBeTruthy();
    expect(link().textContent).toBe('Add User');
    expect(link().getAttribute('href')).toBe('/apps/setup/sys_user/view/all_users');
  });

  it('CONTROL: not managed: the row and its Invite button, as before', async () => {
    features(false);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(link().textContent).toBe('Invite');
    expect(link().getAttribute('href')).toBe('/apps/setup/sys_user/view/all_users');
  });

  it('managed, a person already added: the row is done, and its button is View', async () => {
    features(true);
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist');
    await showDone();
    expect(row('invite').getAttribute('data-done')).toBe('true');
    expect(link().textContent).toBe('View');
  });

  it.each([
    ['is no platform administrator', () => (AUTH.user = { ...AUTH.user, isPlatformAdmin: false } as typeof AUTH.user), ADMIN],
    ['lacks the capability Add User asks for', () => {}, ['setup.access', 'setup.write', 'studio.access']],
    ['is served no Add User', () => serve(INVITE), ADMIN],
  ])('managed, and the reader %s: that page has neither button, so no row', async (_who, arrange, held) => {
    features(true);
    arrange();
    renderChecklist(held);
    await screen.findByTestId('first-run-checklist');
    await settle();
    expect(screen.queryByTestId('first-run-checklist-row-invite')).toBeNull();
    // CONTROL: the rest of the managed checklist is drawn.
    expect(row('first_app')).toBeTruthy();
  });

  it('not managed, a host that withholds the invitation: Add User is hidden there too, so no row', async () => {
    features(false);
    serve(ADD_USER);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist');
    await settle();
    expect(screen.queryByTestId('first-run-checklist-row-invite')).toBeNull();
    expect(progressText()).toBe('0 of 3 done');
  });
});

describe('objectstack#43333 — the popover keeps its title and close button on screen, and scrolls its rows', () => {
  // happy-dom lays nothing out, so this pins what decides the geometry: the
  // popover's limit is the space beside its pill, and of its parts only the
  // list scrolls. The 390x664 capture on the PR is the measurement.
  it('the list is the one part that scrolls; the title, the X and the line under the list are outside it', async () => {
    renderPill(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    const popover = await screen.findByTestId('first-run-checklist-popover');
    expect(popover.className).toContain('var(--radix-popover-content-available-height)');
    const scrollers = [popover, ...popover.querySelectorAll('*')].filter((el) =>
      /\boverflow-(y-)?(auto|scroll)\b/.test(el.getAttribute('class') ?? ''),
    );
    expect(scrollers.map((el) => el.id)).toEqual(['first-run-checklist-rows']);
    const list = scrollers[0];
    expect(list.contains(row('invite'))).toBe(true);
    for (const part of [
      within(popover).getByRole('heading', { name: 'Finish initial setup' }),
      within(popover).getByTestId('first-run-checklist-close'),
      within(popover).getByTestId('first-run-checklist-dismiss'),
    ]) {
      expect(list.contains(part)).toBe(false);
    }
  });

  it('CONTROL: outside the popover the list has no scroll of its own', async () => {
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(document.getElementById('first-run-checklist-rows')!.className).not.toContain('overflow');
  });
});

describe('the basics: one form, pre-filled from the browser, written by one Save (objectui#11693 B2, objectstack#36739)', () => {
  it('Set opens one form: the name, and the four keys pre-filled from the browser; nothing is written until Save', async () => {
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    const editor = screen.getByTestId('first-run-checklist-editor-organization_basics');
    // The name the platform gave the organization is not offered back.
    expect((within(editor).getByLabelText('Organization name') as HTMLInputElement).value).toBe('');
    const shown = within(editor)
      .getAllByRole('combobox')
      .map((box) => (box as HTMLInputElement).value || box.textContent);
    expect(shown).toEqual(expect.arrayContaining(['CNY — Chinese Yuan']));
    expect(shown).toHaveLength(4);
    await settle();
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('one Save writes the name and all four keys, once each, and the row is done', async () => {
    renderChecklist(ADMIN, 'en', 'popover');
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: '  Acme  ' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(AUTH.updateOrganization).toHaveBeenCalledTimes(1);
    expect(AUTH.updateOrganization).toHaveBeenCalledWith('org_1', { name: 'Acme' });
    expect(putBody()).toEqual({ locale: 'zh-CN', default_country: 'CN', timezone: 'Asia/Shanghai', currency: 'CNY' });
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    // Done: the row folds away with the done ones, and the progress says how far it is.
    await waitFor(() => expect(progressText()).toBe('1 of 4 done'));
    expect(screen.queryByTestId('first-run-checklist-row-organization_basics')).toBeNull();
    await showDone();
    expect(row('organization_basics').getAttribute('data-done')).toBe('true');
  });

  it('without a name of its own the form refuses to save, says why, and writes nothing', async () => {
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect(await screen.findByText('Enter a name for your organization.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Default Organization' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect(await screen.findByText('Enter a name for your organization.')).toBeTruthy();
    await settle();
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('a setting with no value and no suggestion is required like the name: no write, no 「saved」, the form stays open', async () => {
    // An es-419 browser names no country, so it offers neither a country nor a currency.
    browserLanguages = ['es-419'];
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect((await screen.findAllByText('This field is required')).length).toBeGreaterThanOrEqual(2);
    await settle();
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByTestId('first-run-checklist-editor-organization_basics')).toBeTruthy();
    expect(row('organization_basics').getAttribute('data-done')).toBe('false');
  });

  it('a name of its own and keys already set are not written again: Save sends only what changed', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = { ...ALL_KEYS_SET(), currency: resolved(null) };
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    expect((screen.getByLabelText('Organization name') as HTMLInputElement).value).toBe('Acme');
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    // The language is stored (en-US), so it decides the suggestion before the
    // browser's zh-CN does (objectstack#46460).
    expect(putBody()).toEqual({ currency: 'USD' });
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('Cancel writes nothing and closes the form', async () => {
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-cancel-organization_basics'));
    expect(screen.queryByTestId('first-run-checklist-editor-organization_basics')).toBeNull();
    await settle();
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('a refused settings write marks the field in the console words and leaves the row not done', async () => {
    putRefusal = {
      success: false,
      error: {
        code: 'SETTINGS_VALIDATION',
        message: "Settings for 'localization' are incomplete: default_country — …",
        details: {
          namespace: 'localization',
          fields: [
            {
              field: 'default_country',
              code: 'invalid_format',
              message: 'Default country does not match the expected format.',
              label: 'Default country',
            },
          ],
        },
      },
    };
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect(await screen.findByText('Choose a value for Default country from the list.')).toBeTruthy();
    expect(screen.queryByText(/does not match the expected format/)).toBeNull();
    expect(row('organization_basics').getAttribute('data-done')).toBe('false');
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('a refused rename says so on the name and writes no settings', async () => {
    AUTH.updateOrganization.mockRejectedValue(new Error('You are not allowed to update this organization'));
    renderChecklist(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect((await screen.findAllByText('You are not allowed to update this organization')).length).toBeGreaterThan(0);
    await settle();
    expect(puts()).toHaveLength(0);
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('zh: once done the row names the language and country in Chinese, not by their English labels (objectstack#32021)', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    renderChecklist(ADMIN, 'zh', 'popover');
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-organization_basics');
    expect(r.textContent).toContain('Acme');
    expect(r.textContent).toContain('美国');
    expect(r.textContent).toContain('英语');
    expect(r.textContent).not.toContain('United States');
  });

  it('zh: a region takes its short name, as in the country lists (objectstack#47108)', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = { ...ALL_KEYS_SET(), default_country: resolved('HK', 'tenant') };
    renderChecklist(ADMIN, 'zh', 'popover');
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-organization_basics');
    expect(r.textContent).toContain('香港');
    expect(r.textContent).not.toContain('特别行政区');
  });

  it('CONTROL en: the same row names them in English', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    renderChecklist(ADMIN, 'en', 'popover');
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-organization_basics');
    expect(r.textContent).toContain('United States');
    expect(r.textContent).toContain('English');
  });
});

describe('the name field while the organization carries the platform name: empty, with one line under it (objectstack#39043 B)', () => {
  /** The basics form's name input, and the line the form draws under it (or null). */
  async function openNameField(language?: 'en' | 'zh') {
    renderChecklist(ADMIN, language);
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    const editor = screen.getByTestId('first-run-checklist-editor-organization_basics');
    const input = within(editor).getAllByRole('textbox')[0] as HTMLInputElement;
    // The name's own row: the currency below carries a line of its own (objectstack#46460).
    const nameRow = editor.querySelector<HTMLElement>('[data-settings-key="organization_name"]')!;
    return { editor, input, note: () => within(nameRow).queryByTestId('settings-field-note') };
  }

  it('the platform name: the field starts empty and one line under it names the current name', async () => {
    const { input, note } = await openNameField();
    expect(input.value).toBe('');
    // A line under the field, not a placeholder inside it.
    expect(input.getAttribute('placeholder') ?? '').not.toContain('Default Organization');
    expect(note()?.textContent).toContain('Default Organization');
    // The line describes the input for a screen reader too.
    expect(input.getAttribute('aria-describedby')).toContain(note()?.id);
  });

  it('a name of its own: the field is prefilled and no line is drawn', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    const { input, note } = await openNameField();
    expect(input.value).toBe('Acme');
    expect(note()).toBeNull();
  });

  it('the Save rule is unchanged: the platform name is still refused, with the same sentence, and nothing is written', async () => {
    const { input, note } = await openNameField();
    fireEvent.change(input, { target: { value: 'Default Organization' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    expect(await screen.findByText('Enter a name for your organization.')).toBeTruthy();
    // The refusal does not take the line's place.
    expect(note()?.textContent).toContain('Default Organization');
    await settle();
    expect(puts()).toHaveLength(0);
    expect(AUTH.updateOrganization).not.toHaveBeenCalled();
  });

  it('zh: the line reads in the reader language and still names the current name', async () => {
    const { note } = await openNameField('zh');
    const text = note()?.textContent ?? '';
    expect(text).toContain('Default Organization');
    expect(text).toMatch(/[一-鿿]/);
  });
});

describe('the sidebar pill: 「Initial setup n/m」 for an administrator, in every app (objectstack#36739)', () => {
  it('an administrator sees it with the rows done of the rows drawn, and a press opens the list in place', async () => {
    renderPill(ADMIN);
    const pill = await screen.findByTestId('first-run-checklist-pill');
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('0/4'));
    expect(pill.textContent).toContain('Initial setup');
    expect(pill.getAttribute('aria-label')).toBe('Initial setup: 0 of 4 done');
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();

    fireEvent.click(pill);
    const card = await screen.findByTestId('first-run-checklist');
    expect(card.getAttribute('data-placement')).toBe('popover');
    expect(within(card).getByTestId('first-run-checklist-row-organization_basics')).toBeTruthy();
    expect(puts()).toHaveLength(0);
  });

  it('a member sees no pill', async () => {
    renderPill(MEMBER);
    await settle();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
  });

  it('the required rows done, the optional rows left: it stays, and opens on the rows left (objectstack#39042)', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    renderPill(ADMIN);
    const pill = await screen.findByTestId('first-run-checklist-pill');
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('1/4'));
    fireEvent.click(pill);
    const card = await screen.findByTestId('first-run-checklist');
    expect(drawnRowIds()).toEqual(['mail', 'invite', 'first_app']);
    expect(within(card).getByTestId('first-run-checklist-link-mail')).toBeTruthy();
  });

  it('saving the basics from the popover leaves it in place while optional rows are left (objectstack#39042)', async () => {
    renderPill(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    fireEvent.click(await screen.findByTestId('first-run-checklist-set-organization_basics'));
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByTestId('first-run-checklist-save-organization_basics'));
    await waitFor(() => expect(puts()).toHaveLength(1));
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('1/4'));
    expect(screen.getByTestId('first-run-checklist-pill')).toBeTruthy();
  });

  it('it stands aside once every row, optional ones included, is done (objectstack#39042)', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    mailValues = DELIVERING_MAIL();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
    renderPill(ADMIN);
    await waitFor(() => expect(AUTH.getMembers).toHaveBeenCalled());
    await settle();
    expect(calls('GET', '/api/settings/localization')).toHaveLength(1);
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
  });

  it('CONTROL: one optional row left keeps it, counting that row', async () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    mailValues = DELIVERING_MAIL();
    ownAppIn();
    renderPill(ADMIN);
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('3/4'));
  });

  it("the popover's X only closes it: the pill stays, and nothing is hidden on this device", async () => {
    renderPill(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    const card = await screen.findByTestId('first-run-checklist');
    // The X is a close, not the hide action.
    expect(within(card).getByTestId('first-run-checklist-close').getAttribute('aria-label')).toBe('Close');
    expect(within(card).getByTestId('first-run-checklist-dismiss').textContent).toBe('Hide on this device');
    fireEvent.click(within(card).getByTestId('first-run-checklist-close'));
    await waitFor(() => expect(screen.queryByTestId('first-run-checklist')).toBeNull());
    expect(screen.getByTestId('first-run-checklist-pill')).toBeTruthy();
    expect(localStorage.getItem('os:first-run-checklist:org_1:u_admin')).toBeNull();
    cleanup();
    renderPill(ADMIN);
    expect(await screen.findByTestId('first-run-checklist-pill')).toBeTruthy();
  });

  it("a row's link closes the popover, and going Back to the page it was opened on does not open it again", async () => {
    renderPill(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    const card = await screen.findByTestId('first-run-checklist');
    fireEvent.click(within(card).getByTestId('first-run-checklist-link-mail'));
    await waitFor(() => expect(screen.queryByTestId('first-run-checklist')).toBeNull());
    fireEvent.click(screen.getByTestId('test-history-back'));
    await settle();
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
    expect(screen.getByTestId('first-run-checklist-pill')).toBeTruthy();
  });

  it('hiding from the popover hides the pill on this device and writes nothing', async () => {
    renderPill(ADMIN);
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    fireEvent.click(await screen.findByTestId('first-run-checklist-dismiss'));
    await waitFor(() => expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull());
    expect(localStorage.getItem('os:first-run-checklist:org_1:u_admin')).not.toBeNull();
    expect(puts()).toHaveLength(0);
    cleanup();
    renderPill(ADMIN);
    await settle();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
  });

  it('zh: the pill reads in the reader language', async () => {
    renderPill(ADMIN, 'zh');
    const pill = await screen.findByTestId('first-run-checklist-pill');
    await waitFor(() => expect(screen.getByTestId('first-run-checklist-pill-count').textContent).toBe('0/4'));
    expect(pill.textContent).toContain('初始设置');
  });
});

describe('the way back: 「Initial setup」 in the account menu once the pill has stood aside (objectstack#39042)', () => {
  const allDone = () => {
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    mailValues = DELIVERING_MAIL();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
  };

  it('while the pill is shown the menu carries nothing: the pill is the way in', async () => {
    renderAccountMenu(ADMIN);
    expect(await screen.findByTestId('first-run-checklist-pill')).toBeTruthy();
    const menu = openAccountMenu();
    expect(within(menu).queryByTestId('first-run-checklist-menu-item')).toBeNull();
  });

  it('every row done: no pill, and the item reopens the full list, done rows shown, with no hide action', async () => {
    allDone();
    renderAccountMenu(ADMIN);
    await waitFor(() => expect(AUTH.getMembers).toHaveBeenCalled());
    await settle();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    const item = within(openAccountMenu()).getByTestId('first-run-checklist-menu-item');
    expect(item.textContent).toBe('Initial setup');
    fireEvent.click(item);
    const dialog = await screen.findByTestId('first-run-checklist-dialog');
    const card = within(dialog).getByTestId('first-run-checklist');
    expect(card.getAttribute('data-placement')).toBe('dialog');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(row('invite').getAttribute('data-done')).toBe('true');
    expect(progressText()).toBe('4 of 4 done');
    expect(within(dialog).queryByTestId('first-run-checklist-dismiss')).toBeNull();
    expect(puts()).toHaveLength(0);
  });

  it('hidden on this device with rows left: the item reopens the list, and nothing is written or un-hidden', async () => {
    localStorage.setItem('os:first-run-checklist:org_1:u_admin', '2026-12-01T00:00:00.000Z');
    renderAccountMenu(ADMIN);
    fireEvent.click(await within(openAccountMenu()).findByTestId('first-run-checklist-menu-item'));
    const dialog = await screen.findByTestId('first-run-checklist-dialog');
    expect(within(dialog).getByTestId('first-run-checklist-row-organization_basics').getAttribute('data-done')).toBe('false');
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    expect(localStorage.getItem('os:first-run-checklist:org_1:u_admin')).toBe('2026-12-01T00:00:00.000Z');
    expect(puts()).toHaveLength(0);
  });

  it("a row's link closes the dialog, and going Back does not open it again", async () => {
    localStorage.setItem('os:first-run-checklist:org_1:u_admin', '2026-12-01T00:00:00.000Z');
    renderAccountMenu(ADMIN);
    fireEvent.click(await within(openAccountMenu()).findByTestId('first-run-checklist-menu-item'));
    const dialog = await screen.findByTestId('first-run-checklist-dialog');
    fireEvent.click(within(dialog).getByTestId('first-run-checklist-link-mail'));
    await waitFor(() => expect(screen.queryByTestId('first-run-checklist-dialog')).toBeNull());
    fireEvent.click(screen.getByTestId('test-history-back'));
    await settle();
    expect(screen.queryByTestId('first-run-checklist-dialog')).toBeNull();
  });

  it('CONTROL: a member gets no item, whatever the device remembers', async () => {
    localStorage.setItem('os:first-run-checklist:org_1:u_admin', '2026-12-01T00:00:00.000Z');
    renderAccountMenu(MEMBER);
    await settle();
    expect(within(openAccountMenu()).queryByTestId('first-run-checklist-menu-item')).toBeNull();
  });

  it('zh: the item reads 初始设置', async () => {
    allDone();
    renderAccountMenu(ADMIN, 'zh');
    await waitFor(() => expect(AUTH.getMembers).toHaveBeenCalled());
    await settle();
    expect(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item').textContent).toBe('初始设置');
  });
});

describe('hiding Home\'s card', () => {
  it('the close button hides it on this device and writes nothing', async () => {
    const view = renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    fireEvent.click(screen.getByTestId('first-run-checklist-dismiss'));
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
    await settle();
    expect(puts()).toHaveLength(0);
    expect(localStorage.getItem('os:first-run-checklist:org_1:u_admin')).not.toBeNull();

    view.unmount();
    renderChecklist(ADMIN);
    await settle();
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });
});

describe('the reads wait for the first paint (objectui#12980)', () => {
  let splash: HTMLElement | null = null;

  beforeEach(() => {
    __resetBootPainted();
    splash = document.createElement('div');
    splash.setAttribute('data-boot-splash', '');
    document.body.appendChild(splash);
  });

  afterEach(() => {
    splash?.remove();
    splash = null;
  });

  it('reads nothing while the boot splash is up, and draws once it is gone', async () => {
    renderChecklist(ADMIN);
    await act(() => new Promise<void>((r) => setTimeout(r, 80)));
    expect(calls('GET', '/api/settings')).toHaveLength(0);

    act(() => {
      splash?.remove();
      splash = null;
    });
    expect(await screen.findByTestId('first-run-checklist')).toBeTruthy();
    expect(calls('GET', '/api/settings')).toHaveLength(1);
  });
});

describe('Connect an AI assistant: done from a real record, never from a click', () => {
  const ACCOUNT_APP = {
    name: 'account',
    _packageId: 'com.objectstack.account',
    navigation: [{ type: 'group', id: 'grp', children: [{ type: 'page', id: 'nav_connect_agent', pageName: 'connect_agent' }] }],
  };
  let granted: unknown[];
  let keys: Record<string, unknown>[];
  let list: ReturnType<typeof vi.fn>;
  let find: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    granted = [];
    keys = [];
    list = vi.fn(async () => ({ clients: granted, truncated: false }));
    find = vi.fn(async (object: string) => ({ data: object === 'sys_api_key' ? keys : [] }));
    SHELL.apps = [ACCOUNT_APP];
    SHELL.adapter = { getClient: () => ({ oauth: { authorizedClients: { list } } }), find, getObjectSchema };
  });

  it('nothing connected: the row is not done and links to the page', async () => {
    keys = [{ id: 'k_old', name: 'old', revoked: true, expires_at: null }];
    renderChecklist(ADMIN);
    const r = await screen.findByTestId('first-run-checklist-row-connect_assistant');
    expect(r.getAttribute('data-done')).toBe('false');
    // objectstack#32021 item 4 — said as an EXTERNAL assistant over MCP, apart from the built-in AI.
    expect(within(r).getByText('Connect an external AI assistant')).toBeTruthy();
    expect(
      within(r).getByText(
        'Work in this system as yourself from Claude, Doubao and similar assistants, over MCP. The built-in AI is set up separately, in Setup → Apps & AI → AI Model Service.',
      ),
    ).toBeTruthy();
    expect(screen.getByTestId('first-run-checklist-link-connect_assistant').getAttribute('href')).toBe(
      '/apps/com.objectstack.account/page/connect_agent',
    );
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 6 done');
    expect(find).toHaveBeenCalledWith('sys_api_key', expect.objectContaining({ $filter: { user_id: 'u_admin' } }));
  });

  it('an authorized assistant makes it done', async () => {
    granted = [{ id: 'c1', clientId: 'cl', name: 'Claude Desktop', scopes: [], organizationId: null, authorizedAt: null, lastUsedAt: null }];
    renderChecklist(ADMIN);
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-connect_assistant');
    expect(r.getAttribute('data-done')).toBe('true');
    expect(within(r).getByText('An AI assistant or API key of yours is connected.')).toBeTruthy();
  });

  it('an API key that still works makes it done', async () => {
    keys = [{ id: 'k_live', name: 'doubao key', revoked: false, expires_at: null }];
    renderChecklist(ADMIN);
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-connect_assistant');
    expect(r.getAttribute('data-done')).toBe('true');
  });

  it('opening the page through the row writes nothing and leaves it not done', async () => {
    renderChecklist(ADMIN);
    const link = await screen.findByTestId('first-run-checklist-link-connect_assistant');
    fireEvent.click(link);
    await settle();
    expect(row('connect_assistant').getAttribute('data-done')).toBe('false');
    expect(fetchMock.mock.calls.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? 'GET') !== 'GET')).toHaveLength(0);
  });

  it('a read that fails leaves the row out rather than not done', async () => {
    list.mockRejectedValue(new Error('down'));
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    expect(screen.queryByTestId('first-run-checklist-row-connect_assistant')).toBeNull();
  });

  it('MCP turned off (no page in the Account app): no row and no read', async () => {
    SHELL.apps = [{ name: 'account', navigation: [] }];
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    expect(screen.queryByTestId('first-run-checklist-row-connect_assistant')).toBeNull();
    expect(list).not.toHaveBeenCalled();
    expect(find.mock.calls.map(([object]) => object)).not.toContain('sys_api_key');
  });

  it('a member reads nothing of it', async () => {
    renderChecklist(MEMBER);
    await settle();
    expect(list).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });
});

/** What Home's other cards read: whether some card draws `item`. */
function Claimed({ item }: { item: HomeItem }) {
  return <span data-testid={`claimed-${item}`}>{String(useHomeItemClaimed(item))}</span>;
}

describe('one Home card per item (objectstack#32021 item 3)', () => {
  describe('the assistant row, while open, is what Home says about connecting one', () => {
    const ACCOUNT_APP = {
      name: 'account',
      navigation: [{ type: 'group', id: 'grp', children: [{ type: 'page', id: 'nav_connect_agent', pageName: 'connect_agent' }] }],
    };
    let granted: unknown[];

    beforeEach(() => {
      granted = [];
      SHELL.apps = [ACCOUNT_APP];
      SHELL.adapter = {
        getClient: () => ({ oauth: { authorizedClients: { list: async () => ({ clients: granted, truncated: false }) } } }),
        find: async () => ({ data: [] }),
        getObjectSchema,
      };
    });

    it('not done: the checklist claims it, so Home\'s Connect an AI Assistant card stands aside', async () => {
      render(<Claimed item="connect_assistant" />);
      renderChecklist(ADMIN);
      await screen.findByTestId('first-run-checklist-row-connect_assistant');
      await waitFor(() => expect(screen.getByTestId('claimed-connect_assistant').textContent).toBe('true'));

      // Hiding the checklist releases it.
      cleanup();
      render(<Claimed item="connect_assistant" />);
      expect(screen.getByTestId('claimed-connect_assistant').textContent).toBe('false');
    });

    it('CONTROL: once an assistant is connected the row is done, and the card is not held back', async () => {
      granted = [{ id: 'c1', clientId: 'cl', name: 'Claude Desktop', scopes: [], organizationId: null, authorizedAt: null, lastUsedAt: null }];
      render(<Claimed item="connect_assistant" />);
      renderChecklist(ADMIN);
      await showDone();
      const r = await screen.findByTestId('first-run-checklist-row-connect_assistant');
      expect(r.getAttribute('data-done')).toBe('true');
      await settle();
      expect(screen.getByTestId('claimed-connect_assistant').textContent).toBe('false');
    });

    it('CONTROL: a member draws no checklist and claims nothing', async () => {
      render(<Claimed item="connect_assistant" />);
      renderChecklist(MEMBER);
      await settle();
      expect(screen.getByTestId('claimed-connect_assistant').textContent).toBe('false');
    });
  });
});

describe('the built-in AI: the provider the server runs, from live.provider (objectstack#32021 item 4)', () => {
  const AI_MANIFEST = {
    namespace: 'ai',
    version: 1,
    label: 'AI & Embedder',
    scope: 'global',
    readPermission: 'manage_platform_settings',
    writePermission: 'manage_platform_settings',
    specifiers: [
      {
        type: 'select',
        key: 'provider',
        label: 'Provider',
        options: [
          { value: 'openai', label: 'OpenAI' },
          { value: 'deepseek', label: 'DeepSeek (OpenAI-compatible)' },
        ],
      },
    ],
  };
  type Live = { value: string | null; source: 'settings' | 'environment' | 'none' } | undefined;
  function serveAi(live: Live, stored: unknown = null) {
    extraManifests = [AI_MANIFEST];
    aiPayload = {
      manifest: AI_MANIFEST,
      values: { provider: resolved(stored, stored === null ? 'default' : 'global') },
      ...(live ? { live: { provider: live } } : {}),
    };
  }

  /** The checklist on `/`, beside the AI settings page the row links to. */
  function renderWithSettingsPage(systemPermissions: string[]) {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
          <MePermissionsProvider initialPermissions={permissionsPayload(systemPermissions)}>
            <FirstRunChecklistProvider>
              <Routes>
                <Route path="/" element={<FirstRunChecklist />} />
                <Route path="/apps/setup/system/settings/ai" element={<h1>AI settings page</h1>} />
              </Routes>
            </FirstRunChecklistProvider>
          </MePermissionsProvider>
        </I18nProvider>
      </MemoryRouter>,
    );
  }

  it('none in use: the row is not done, and its link opens Setup → AI & Embedder', async () => {
    serveAi({ value: null, source: 'none' });
    renderWithSettingsPage(ADMIN);
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(r.getAttribute('data-done')).toBe('false');
    expect(within(r).getByText('Set up the built-in AI')).toBeTruthy();
    expect(within(r).getByText('No AI provider is in use yet. Choose one and add its key.')).toBeTruthy();
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 5 done');

    fireEvent.click(within(r).getByRole('link', { name: 'Set up' }));
    expect(await screen.findByRole('heading', { name: 'AI settings page' })).toBeTruthy();
    expect(puts()).toHaveLength(0);
  });

  it('set in Setup: done, naming the provider by its option and saying where it came from', async () => {
    serveAi({ value: 'openai', source: 'settings' }, 'openai');
    renderChecklist(ADMIN);
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(r.getAttribute('data-done')).toBe('true');
    expect(within(r).getByText('OpenAI, set in Setup.')).toBeTruthy();
    expect(within(r).getByRole('link', { name: 'Change' }).getAttribute('href')).toBe('/apps/setup/system/settings/ai');
  });

  it('detected from the boot environment with nothing saved: done, and says so', async () => {
    serveAi({ value: 'deepseek', source: 'environment' }, null);
    renderChecklist(ADMIN);
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(r.getAttribute('data-done')).toBe('true');
    expect(within(r).getByText('DeepSeek (OpenAI-compatible), detected from the server environment.')).toBeTruthy();
  });

  it('handed over by the host and named by no option (environment, null): done, and says the platform manages it (objectstack#34749)', async () => {
    serveAi({ value: null, source: 'environment' }, null);
    renderChecklist(ADMIN);
    await showDone();
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(r.getAttribute('data-done')).toBe('true');
    expect(within(r).getByText('The AI provider, its model and credentials are managed by the platform.')).toBeTruthy();
    expect(within(r).queryByText(/detected from the server environment/)).toBeNull();
  });

  it('a saved provider the running system does not use is not done: live decides, not values', async () => {
    serveAi({ value: null, source: 'none' }, 'openai');
    renderChecklist(ADMIN);
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(r.getAttribute('data-done')).toBe('false');
  });

  it('a server that states no provider: no row, rather than "not set"', async () => {
    serveAi(undefined, 'openai');
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    expect(calls('GET', '/api/settings/ai')).toHaveLength(1);
    expect(screen.queryByTestId('first-run-checklist-row-ai_provider')).toBeNull();
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 4 done');
  });

  it('a session that may not write ai never reads it and draws no row', async () => {
    serveAi({ value: null, source: 'none' });
    renderChecklist(['setup.access', 'setup.write', 'studio.access']);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    expect(calls('GET', '/api/settings/ai')).toHaveLength(0);
    expect(screen.queryByTestId('first-run-checklist-row-ai_provider')).toBeNull();
  });

  it('zh: the row reads in the reader language', async () => {
    serveAi({ value: null, source: 'none' });
    renderChecklist(ADMIN, 'zh');
    const r = await screen.findByTestId('first-run-checklist-row-ai_provider');
    expect(within(r).getByText('设置内置 AI')).toBeTruthy();
  });

  describe('PRESERVATION: the external assistant row keeps its words and stays a different step', () => {
    const ACCOUNT_APP = {
      name: 'account',
      navigation: [{ type: 'group', id: 'grp', children: [{ type: 'page', id: 'nav_connect_agent', pageName: 'connect_agent' }] }],
    };

    beforeEach(() => {
      SHELL.apps = [ACCOUNT_APP];
      SHELL.adapter = {
        getClient: () => ({ oauth: { authorizedClients: { list: async () => ({ clients: [], truncated: false }) } } }),
        find: async () => ({ data: [] }),
        getObjectSchema,
      };
    });

    it('both rows are drawn, each with its own title, page and done state', async () => {
      serveAi({ value: 'openai', source: 'settings' }, 'openai');
      render(<Claimed item="connect_assistant" />);
      renderChecklist(ADMIN);
      await showDone();
      const builtIn = await screen.findByTestId('first-run-checklist-row-ai_provider');
      const external = await screen.findByTestId('first-run-checklist-row-connect_assistant');
      expect(builtIn.getAttribute('data-done')).toBe('true');
      expect(external.getAttribute('data-done')).toBe('false');
      expect(within(external).getByText('Connect an external AI assistant')).toBeTruthy();
      expect(within(external).getByRole('link', { name: 'Connect' }).getAttribute('href')).toBe('/apps/account/page/connect_agent');
      expect(within(builtIn).queryByText('Connect an external AI assistant')).toBeNull();
      // The built-in row being done does not release the external row's Home claim.
      await waitFor(() => expect(screen.getByTestId('claimed-connect_assistant').textContent).toBe('true'));
    });
  });
});

describe('the host profile: a managed environment adds the first-app and first-record rows (objectstack#34251)', () => {
  // An environment the cloud's control plane runs serves `features.cloudManaged: true`.
  const MANAGED = () => AUTH.getAuthConfig.mockResolvedValue({ features: { cloudManaged: true } });
  const SETUP_APP = { name: 'setup', _packageId: 'com.objectstack.setup', navigation: [] };
  const STUDIO_APP = { name: 'studio', _packageId: 'com.objectstack.studio', navigation: [] };
  const OWN_APP = {
    name: 'crm',
    _packageId: 'app.crm',
    navigation: [
      { id: 'g', type: 'group', label: 'Sales', children: [{ id: 'n_account', type: 'object', objectName: 'account' }] },
      { id: 'n_deal', type: 'object', objectName: 'deal' },
    ],
  };
  const DELIVERING = () => ({
    provider: resolved('smtp', 'global'),
    smtp_host: resolved('mx', 'global'),
    from_email: resolved('a@b.co', 'global'),
  });
  /** An adapter whose `sys_activity` read answers `rows`; every other read answers nothing. */
  function activityAdapter(rows: unknown[]) {
    const find = vi.fn(async (object: string) => ({ data: object === 'sys_activity' ? rows : [] }));
    SHELL.adapter = { find, getObjectSchema };
    return find;
  }
  const activityReads = (find: ReturnType<typeof vi.fn>) => find.mock.calls.filter(([object]) => object === 'sys_activity');

  it('self-hosted: the platform rows and the first app, optional (objectstack#47491), and no activity read', async () => {
    SHELL.apps = [SETUP_APP, OWN_APP];
    const find = activityAdapter([{ id: 'act_1' }]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'assign_positions']);
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('1 of 5 done');
    await showDone();
    expect(row('first_app').getAttribute('data-done')).toBe('true');
    expect(row('first_app').getAttribute('data-optional')).toBe('true');
    expect(activityReads(find)).toHaveLength(0);
  });

  it('an auth config that cannot be read is self-hosted', async () => {
    AUTH.getAuthConfig.mockRejectedValue(new Error('offline'));
    SHELL.apps = [SETUP_APP, OWN_APP];
    activityAdapter([{ id: 'act_1' }]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    // Mail is drawn before it is done there, and the first app is optional.
    expect(row('mail').getAttribute('data-done')).toBe('false');
    await showDone();
    expect(row('first_app').getAttribute('data-optional')).toBe('true');
    expect(screen.queryByTestId('first-run-checklist-row-first_record')).toBeNull();
  });

  it('managed, an app of its own and a record a person created: both rows draw and tick from the reads', async () => {
    MANAGED();
    SHELL.apps = [SETUP_APP, STUDIO_APP, OWN_APP];
    const find = activityAdapter([{ id: 'act_1' }]);
    renderChecklist(ADMIN, 'en', 'popover');
    await screen.findByTestId('first-run-checklist-row-invite');
    await settle();
    await showDone();
    expect(row('first_app').getAttribute('data-done')).toBe('true');
    expect(row('first_record').getAttribute('data-done')).toBe('true');
    // One read: a person's `created` row on an object the environment's own app lists.
    expect(activityReads(find)).toEqual([
      [
        'sys_activity',
        {
          $filter: { type: 'created', actor_id: { $ne: null }, object_name: { $in: ['account', 'deal'] } },
          $top: 1,
        },
      ],
    ]);
    expect(screen.getByTestId('first-run-checklist-link-first_record').getAttribute('href')).toBe('/apps/app.crm');
  });

  it('CONTROL: the activity read finds no created row, so the record row is drawn not done', async () => {
    MANAGED();
    SHELL.apps = [SETUP_APP, OWN_APP];
    const find = activityAdapter([]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-first_record');
    expect(row('first_record').getAttribute('data-done')).toBe('false');
    expect(activityReads(find)).toHaveLength(1);
  });

  it('CONTROL: only the platform built-ins on the launcher, so the app row is not done and no activity is read', async () => {
    MANAGED();
    SHELL.apps = [SETUP_APP, STUDIO_APP];
    const find = activityAdapter([{ id: 'act_1' }]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-first_record');
    expect(row('first_app').getAttribute('data-done')).toBe('false');
    expect(row('first_record').getAttribute('data-done')).toBe('false');
    expect(activityReads(find)).toHaveLength(0);
  });

  it('managed: the record row is optional, the app row is required, and the mail row that does not deliver is absent', async () => {
    MANAGED();
    SHELL.apps = [SETUP_APP];
    activityAdapter([]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-first_record');
    // The required rows first (the basics, then the app), the optional ones after.
    expect(drawnRowIds()).toEqual(['organization_basics', 'first_app', 'invite', 'assign_positions', 'first_record']);
    expect(row('first_record').getAttribute('data-optional')).toBe('true');
    expect(row('first_app').getAttribute('data-optional')).toBeNull();
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 5 done');
  });

  it('CONTROL: managed, mail that delivers is drawn, done', async () => {
    MANAGED();
    mailValues = DELIVERING();
    SHELL.apps = [SETUP_APP];
    activityAdapter([]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-first_record');
    await showDone();
    expect(row('mail').getAttribute('data-done')).toBe('true');
  });

  it("managed, the host's own transport (live provider environment, null) with nothing saved: mail is drawn, done (objectstack#34749)", async () => {
    MANAGED();
    mailLive = { provider: { value: null, source: 'environment' } };
    SHELL.apps = [SETUP_APP];
    activityAdapter([]);
    renderChecklist(ADMIN);
    await screen.findByTestId('first-run-checklist-row-first_record');
    await showDone();
    expect(row('mail').getAttribute('data-done')).toBe('true');
  });

  it('managed, every required row done and no record yet: the checklist draws nothing', async () => {
    MANAGED();
    localizationValues = {
      locale: resolved('zh-CN', 'tenant'),
      default_country: resolved('CN', 'tenant'),
      timezone: resolved('Asia/Shanghai', 'tenant'),
      currency: resolved('CNY', 'tenant'),
    };
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    SHELL.apps = [SETUP_APP, OWN_APP];
    const find = activityAdapter([]);
    renderChecklist(ADMIN);
    await settle();
    await waitFor(() => expect(activityReads(find)).toHaveLength(1));
    await settle();
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  it('zh: the two rows read in the reader language', async () => {
    MANAGED();
    SHELL.apps = [SETUP_APP];
    activityAdapter([]);
    renderChecklist(ADMIN, 'zh');
    expect(within(await screen.findByTestId('first-run-checklist-row-first_app')).getByText('装或建第一个应用')).toBeTruthy();
    expect(within(await screen.findByTestId('first-run-checklist-row-first_record')).getByText('添加第一条记录')).toBeTruthy();
  });
});

describe('on a phone, after the apps, the card starts folded to one line (objectstack#34596)', () => {
  const card = () => screen.getByTestId('first-run-checklist');
  const progress = () => screen.getByTestId('first-run-checklist-progress').textContent;

  it('one line: the title, the progress and Continue; no row is drawn and nothing is written', async () => {
    renderChecklist(ADMIN, 'en', 'afterApps');
    await waitFor(() => expect(progress()).toBe('0 of 4 done'));
    expect(card().getAttribute('data-folded')).toBe('true');
    expect(within(card()).getByText('Finish initial setup')).toBeTruthy();
    expect(within(card()).queryAllByRole('listitem')).toHaveLength(0);
    const go = screen.getByTestId('first-run-checklist-continue');
    expect(go.textContent).toBe('Continue');
    expect(go.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('first-run-checklist-dismiss')).toBeNull();
    expect(puts()).toHaveLength(0);
  });

  it('Continue opens the card in place with every row; the fold control closes it to one line again', async () => {
    renderChecklist(ADMIN, 'en', 'afterApps');
    fireEvent.click(await screen.findByTestId('first-run-checklist-continue'));
    expect(card().getAttribute('data-folded')).toBe('false');
    expect(await screen.findByTestId('first-run-checklist-row-invite')).toBeTruthy();
    const fold = screen.getByTestId('first-run-checklist-fold');
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(fold.getAttribute('aria-controls')).toBe(screen.getByRole('list').id);
    expect(screen.getByTestId('first-run-checklist-dismiss')).toBeTruthy();
    expect(progress()).toBe('0 of 4 done');

    fireEvent.click(fold);
    expect(card().getAttribute('data-folded')).toBe('true');
    expect(screen.queryByTestId('first-run-checklist-row-invite')).toBeNull();
    expect(progress()).toBe('0 of 4 done');
  });

  it('folding changes no completion rule: the folded line counts what the card counts, and a set workspace draws nothing', async () => {
    localizationValues = {
      locale: resolved('zh-CN', 'tenant'),
      default_country: resolved('CN', 'tenant'),
      timezone: resolved('Asia/Shanghai', 'tenant'),
      currency: resolved('CNY', 'tenant'),
    };
    renderChecklist(ADMIN, 'en', 'afterApps');
    await waitFor(() => expect(progress()).toBe('0 of 4 done'));
    cleanup();

    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    mailValues = { provider: resolved('smtp', 'global'), smtp_host: resolved('mx', 'global'), from_email: resolved('a@b.co', 'global') };
    renderChecklist(ADMIN, 'en', 'afterApps');
    await settle();
    await waitFor(() => expect(AUTH.getMembers).toHaveBeenCalled());
    await settle();
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  it('zh: Continue reads in the reader language', async () => {
    renderChecklist(ADMIN, 'zh', 'afterApps');
    expect((await screen.findByTestId('first-run-checklist-continue')).textContent).toBe('继续');
  });

  it('CONTROL: above the page the card is drawn whole, with no Continue and no fold control', async () => {
    renderChecklist(ADMIN, 'en', 'top');
    expect(await screen.findByTestId('first-run-checklist-row-invite')).toBeTruthy();
    expect(card().getAttribute('data-folded')).toBeNull();
    expect(screen.queryByTestId('first-run-checklist-continue')).toBeNull();
    expect(screen.queryByTestId('first-run-checklist-fold')).toBeNull();
  });
});

describe('rows that are done are folded away, so the card keeps the screen for the work left (objectstack#32157)', () => {
  function threeDone() {
    mailValues = DELIVERING_MAIL();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
  }

  it('done rows are not drawn; one control says how many and unfolds them in their place', async () => {
    threeDone();
    renderChecklist(ADMIN, 'en', 'popover');
    await waitFor(() => expect(progressText()).toBe('3 of 4 done'));
    expect(drawnRowIds()).toEqual(['organization_basics']);
    const toggle = screen.getByTestId('first-run-checklist-toggle-done');
    expect(toggle.textContent).toBe('Show completed (3)');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(screen.getByRole('list').id);

    fireEvent.click(toggle);
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(toggle.textContent).toBe('Hide completed');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(toggle);
    expect(drawnRowIds()).toEqual(['organization_basics']);
    expect(puts()).toHaveLength(0);
  });

  it('CONTROL: with nothing done every row is drawn and there is nothing to unfold', async () => {
    renderChecklist(ADMIN, 'en', 'popover');
    await screen.findByTestId('first-run-checklist-row-invite');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(screen.queryByTestId('first-run-checklist-toggle-done')).toBeNull();
  });

  it('zh: the control reads in the reader language', async () => {
    threeDone();
    renderChecklist(ADMIN, 'zh', 'popover');
    const toggle = await screen.findByTestId('first-run-checklist-toggle-done');
    await waitFor(() => expect(toggle.textContent).toBe('显示已完成的项（3）'));
    fireEvent.click(toggle);
    expect(toggle.textContent).toBe('收起已完成的项');
  });
});

describe('above Home\'s page, two rows left or fewer: the card folds to one line', () => {
  const card = () => screen.getByTestId('first-run-checklist');
  const DESCRIPTION = 'What to set up before your colleagues start. Every item except the default currency can be changed later in Setup.';
  /** Mail delivers, a colleague is in and so is an app: only the basics are left. */
  function onlyBasicsLeft() {
    mailValues = DELIVERING_MAIL();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
  }

  it('one row left: title, progress, the row with its Set, 「Show completed」 and the close button; no description, no done rows', async () => {
    onlyBasicsLeft();
    renderChecklist(ADMIN);
    await waitFor(() => expect(progressText()).toBe('3 of 4 done'));
    expect(card().getAttribute('data-one-line')).toBe('true');
    expect(within(card()).getByText('Finish initial setup')).toBeTruthy();
    expect(drawnRowIds()).toEqual(['organization_basics']);
    expect(within(row('organization_basics')).getByText('Organization basics')).toBeTruthy();
    expect(screen.getByTestId('first-run-checklist-set-organization_basics').textContent).toBe('Set');
    expect(screen.getByTestId('first-run-checklist-dismiss')).toBeTruthy();
    expect(screen.queryByText(DESCRIPTION)).toBeNull();
    expect(screen.getByTestId('first-run-checklist-toggle-done').textContent).toBe('Show completed (3)');
  });

  it('the progress counts rows the line does not draw, so the line opens them (objectstack#39869 item 4): the whole card, done rows drawn; hiding them folds it back', async () => {
    onlyBasicsLeft();
    renderChecklist(ADMIN);
    await waitFor(() => expect(card().getAttribute('data-one-line')).toBe('true'));
    fireEvent.click(screen.getByTestId('first-run-checklist-toggle-done'));
    expect(card().getAttribute('data-one-line')).toBeNull();
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail', 'invite', 'first_app']);
    expect(screen.getByTestId('first-run-checklist-toggle-done').textContent).toBe('Hide completed');
    expect(puts()).toHaveLength(0);

    fireEvent.click(screen.getByTestId('first-run-checklist-toggle-done'));
    expect(card().getAttribute('data-one-line')).toBe('true');
    expect(drawnRowIds()).toEqual(['organization_basics']);
  });


  it("the row's Set opens the full card with the form; Cancel folds it back to the line", async () => {
    onlyBasicsLeft();
    renderChecklist(ADMIN);
    await waitFor(() => expect(card().getAttribute('data-one-line')).toBe('true'));
    fireEvent.click(screen.getByTestId('first-run-checklist-set-organization_basics'));
    expect(card().getAttribute('data-one-line')).toBeNull();
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
    expect(screen.getByTestId('first-run-checklist-editor-organization_basics')).toBeTruthy();
    expect(puts()).toHaveLength(0);

    fireEvent.click(screen.getByTestId('first-run-checklist-cancel-organization_basics'));
    expect(card().getAttribute('data-one-line')).toBe('true');
    expect(screen.queryByTestId('first-run-checklist-editor-organization_basics')).toBeNull();
  });

  it('two rows left: an optional row that links opens its page from the line, and the close button hides it', async () => {
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
    renderChecklist(ADMIN);
    await waitFor(() => expect(progressText()).toBe('2 of 4 done'));
    expect(card().getAttribute('data-one-line')).toBe('true');
    expect(drawnRowIds()).toEqual(['organization_basics', 'mail']);
    expect(row('mail').getAttribute('data-optional')).toBe('true');
    const link = screen.getByTestId('first-run-checklist-link-mail');
    expect(link.getAttribute('href')).toBe('/apps/setup/system/settings/mail');
    expect(link.textContent).toBe('Set');
    fireEvent.click(screen.getByTestId('first-run-checklist-dismiss'));
    expect(screen.queryByTestId('first-run-checklist')).toBeNull();
  });

  // jsdom has no layout: these are the classes that carry it (objectstack#44400).
  it('a narrow bar gives each step a line of its own under the title; one line needs the room of the bar itself', async () => {
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
    renderChecklist(ADMIN);
    await waitFor(() => expect(card().getAttribute('data-one-line')).toBe('true'));
    const tokens = (el: Element | null) => [...(el?.classList ?? [])];
    // The breakpoint is the width of the bar's own box, not the window's.
    expect(tokens(card().parentElement)).toContain('@container');
    expect(tokens(card())).toEqual(expect.arrayContaining(['grid', 'grid-cols-[minmax(0,1fr)_auto]', '@5xl:flex']));
    expect(tokens(within(card()).getByRole('list'))).toEqual(
      expect.arrayContaining(['col-span-2', 'flex-col', '@5xl:flex-row', '@5xl:flex-wrap']),
    );
    for (const id of ['first-run-checklist-set-organization_basics', 'first-run-checklist-link-mail']) {
      // The end of the step's line, and a finger's height on a phone.
      expect(tokens(screen.getByTestId(id)), id).toEqual(expect.arrayContaining(['ms-auto', '@5xl:ms-0', 'h-11', 'sm:h-7']));
    }
    expect(tokens(screen.getByTestId('first-run-checklist-toggle-done'))).toEqual(expect.arrayContaining(['col-span-2', 'max-sm:min-h-11']));
    // The close button is drawn at the end of the title's line.
    expect(tokens(screen.getByTestId('first-run-checklist-dismiss').parentElement)).toEqual(
      expect.arrayContaining(['col-start-2', 'row-start-1']),
    );
  });

  it('the reading and Tab order is the steps, 「Show completed」, then the close button, at every width', async () => {
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
    ownAppIn();
    renderChecklist(ADMIN);
    await waitFor(() => expect(card().getAttribute('data-one-line')).toBe('true'));
    expect([...card().querySelectorAll('button, a')].map((el) => el.getAttribute('data-testid'))).toEqual([
      'first-run-checklist-set-organization_basics',
      'first-run-checklist-link-mail',
      'first-run-checklist-toggle-done',
      'first-run-checklist-dismiss',
    ]);
  });

  it('CONTROL: more rows left, the card is drawn whole', async () => {
    renderChecklist(ADMIN);
    await waitFor(() => expect(progressText()).toBe('0 of 4 done'));
    expect(card().getAttribute('data-one-line')).toBeNull();
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
  });

  it('CONTROL: on a phone the card keeps its own fold, with no one-line row list', async () => {
    onlyBasicsLeft();
    renderChecklist(ADMIN, 'en', 'afterApps');
    await waitFor(() => expect(progressText()).toBe('3 of 4 done'));
    expect(card().getAttribute('data-folded')).toBe('true');
    expect(card().getAttribute('data-one-line')).toBeNull();
    expect(screen.getByTestId('first-run-checklist-continue')).toBeTruthy();
  });

  it('zh: the line reads in the reader language', async () => {
    onlyBasicsLeft();
    renderChecklist(ADMIN, 'zh');
    await waitFor(() => expect(card().getAttribute('data-one-line')).toBe('true'));
    expect(screen.getByTestId('first-run-checklist-set-organization_basics').textContent).toBe('设置');
    expect(within(card()).getByText('完成初始设置')).toBeTruthy();
  });
});

describe("the checklist's copy names the Setup app by its own label in each language, never the English word", () => {
  // The Setup app's label per pack (platform-objects' app translations).
  const SETUP_LABEL: Record<string, string> = {
    ar: 'الإعداد',
    es: 'Configuración',
    fr: 'Configuration',
    ja: 'セットアップ',
    ko: '설정',
    'pt-BR': 'Configuração',
    ru: 'Настройка',
    'zh-Hans': '系统设置',
    'zh-Hant': '系統設定',
  };
  const KEYS = ['description', 'aiProvider.doneSettings', 'connectAssistant.todo'];
  const at = (pack: unknown, key: string) =>
    `console.firstRunChecklist.${key}`
      .split('.')
      .reduce<unknown>((node, k) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined), pack);

  it('every pack is covered: the ones whose label is Setup, and the rest', () => {
    expect(Object.keys(builtInLocales).sort()).toEqual([...Object.keys(SETUP_LABEL), 'de', 'en'].sort());
  });

  it.each(Object.keys(SETUP_LABEL))('%s: the three strings carry its label and no "Setup"', (code) => {
    const pack = builtInLocales[code as keyof typeof builtInLocales];
    for (const key of KEYS) {
      const value = at(pack, key);
      expect(typeof value).toBe('string');
      expect(value as string).toContain(SETUP_LABEL[code]);
      expect(value as string).not.toMatch(/Setup/);
    }
  });

  it('CONTROL: en and de keep "Setup", which is their label', () => {
    for (const code of ['en', 'de'] as const) {
      for (const key of KEYS) expect(at(builtInLocales[code], key) as string).toContain('Setup');
    }
  });
});

describe('objectstack#42130 — a checklist that stands aside reads nothing on a full load, until it is reopened', () => {
  // Every read the provider can send: settings (list, localization, mail),
  // members, invitations, whether the platform's invitation is offered (the
  // served `sys_user` object), connected access (authorized clients + API keys)
  // who holds a position (`sys_user_position`) and the first record
  // (`sys_activity`), on a managed environment with the
  // Connect an AI Assistant page served, so all seven paths are live.
  const ACCOUNT_APP = {
    name: 'account',
    navigation: [{ type: 'group', id: 'grp', children: [{ type: 'page', id: 'nav_connect_agent', pageName: 'connect_agent' }] }],
  };
  const SETUP_APP = { name: 'setup', _packageId: 'com.objectstack.setup', navigation: [] };
  const OWN_APP = {
    name: 'crm',
    _packageId: 'app.crm',
    navigation: [{ id: 'n_deal', type: 'object', objectName: 'deal' }],
  };
  const ASIDE_KEY = 'os:first-run-checklist-stood-aside:org_1:u_admin';
  const DISMISS_KEY = 'os:first-run-checklist:org_1:u_admin';
  let connected = false;

  /**
   * A fresh adapter per mount, as a full page load builds one: the connected
   * access answer is shared per adapter, so reusing one would hide its reads.
   */
  function mountAdapter() {
    const list = vi.fn(async () => ({
      clients: connected
        ? [{ id: 'c1', clientId: 'cl', name: 'Claude Desktop', scopes: [], organizationId: null, authorizedAt: null, lastUsedAt: null }]
        : [],
      truncated: false,
    }));
    const answers: Record<string, unknown[]> = {
      sys_activity: [{ id: 'act_1' }],
      sys_user_position: [{ user_id: 'u_2' }],
      sys_member: [{ user_id: 'u_2', role: 'member' }],
    };
    const find = vi.fn(async (object: string) => ({ data: (connected && answers[object]) || [] }));
    SHELL.adapter = { getClient: () => ({ oauth: { authorizedClients: { list } } }), find, getObjectSchema };
    return { list, find };
  }

  /** The checklist's reads since the last reset, by path. */
  function reads(adapter: ReturnType<typeof mountAdapter>) {
    return {
      settings: fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/settings')).length,
      members: AUTH.getMembers.mock.calls.length,
      invitations: AUTH.listInvitations.mock.calls.length,
      inviteOffered: getObjectSchema.mock.calls.length,
      connectedAccess:
        adapter.list.mock.calls.length + adapter.find.mock.calls.filter(([object]) => object === 'sys_api_key').length,
      positions: adapter.find.mock.calls.filter(([object]) => object === 'sys_user_position').length,
      firstRecord: adapter.find.mock.calls.filter(([object]) => object === 'sys_activity').length,
    };
  }
  const NONE = { settings: 0, members: 0, invitations: 0, inviteOffered: 0, connectedAccess: 0, positions: 0, firstRecord: 0 };

  /** A full page load: a new mount with a new adapter, every read counted from zero. */
  function reload(systemPermissions: string[] = ADMIN) {
    cleanup();
    fetchMock.mockClear();
    AUTH.getMembers.mockClear();
    AUTH.listInvitations.mockClear();
    getObjectSchema.mockClear();
    const adapter = mountAdapter();
    renderAccountMenu(systemPermissions);
    return adapter;
  }

  const allDone = () => {
    connected = true;
    AUTH.activeOrganization = { id: 'org_1', name: 'Acme' };
    localizationValues = ALL_KEYS_SET();
    mailValues = DELIVERING_MAIL();
    AUTH.getMembers.mockResolvedValue([{ id: 'm_1' }, { id: 'm_2' }]);
  };

  beforeEach(() => {
    connected = false;
    AUTH.getAuthConfig.mockResolvedValue({ features: { cloudManaged: true } });
    SHELL.apps = [SETUP_APP, OWN_APP, ACCOUNT_APP];
  });

  it('hidden on this device: the next full load sends none of the seven reads, and the menu item stays', async () => {
    let adapter = reload();
    fireEvent.click(await screen.findByTestId('first-run-checklist-pill'));
    // CONTROL: the first load read every path, so the counts below can see one.
    for (const [path, n] of Object.entries(reads(adapter))) expect(n, path).toBeGreaterThan(0);
    fireEvent.click(await screen.findByTestId('first-run-checklist-dismiss'));
    await waitFor(() => expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull());
    expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull();

    adapter = reload();
    await settle();
    await settle();
    expect(reads(adapter)).toEqual(NONE);
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    expect(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item')).toBeTruthy();
  });

  it('every row done: the next full load sends none of the seven reads, and the menu item stays', async () => {
    allDone();
    let adapter = reload();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull());
    for (const [path, n] of Object.entries(reads(adapter))) expect(n, path).toBeGreaterThan(0);
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    // Every row done is not a dismissal: nothing is hidden on this device.
    expect(localStorage.getItem(DISMISS_KEY)).toBeNull();

    adapter = reload();
    await settle();
    await settle();
    expect(reads(adapter)).toEqual(NONE);
    expect(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item')).toBeTruthy();
  });

  it('reopening from the menu item reads, and the dialog draws the list once the reading is in', async () => {
    allDone();
    reload();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull());
    const adapter = reload();
    await settle();
    expect(reads(adapter)).toEqual(NONE);

    fireEvent.click(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item'));
    const dialog = await screen.findByTestId('first-run-checklist-dialog');
    await waitFor(() => expect(within(dialog).getByTestId('first-run-checklist')).toBeTruthy());
    // A first record that was created stays created: the one answer not asked again (objectstack#42699).
    const { firstRecord, ...asked } = reads(adapter);
    for (const [path, n] of Object.entries(asked)) expect(n, path).toBeGreaterThan(0);
    expect(firstRecord).toBe(0);
    expect(within(dialog).getByTestId('first-run-checklist-row-connect_assistant').getAttribute('data-done')).toBe('true');
    expect(within(dialog).getByTestId('first-run-checklist-row-first_record').getAttribute('data-done')).toBe('true');
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();
    expect(puts()).toHaveLength(0);
  });

  it('reopened and a row is no longer done: the pill comes back and the device forgets it stood aside', async () => {
    allDone();
    reload();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull());
    // The assistant was disconnected since: the device cannot know until it reads.
    connected = false;
    reload();
    await settle();
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();

    fireEvent.click(within(openAccountMenu()).getByTestId('first-run-checklist-menu-item'));
    expect(await screen.findByTestId('first-run-checklist-pill')).toBeTruthy();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).toBeNull());
  });

  it('CONTROL: another capability set reads again, and a member gets no item from the record', async () => {
    allDone();
    reload();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull());

    const adapter = reload(MEMBER);
    await settle();
    expect(reads(adapter).settings).toBeGreaterThan(0);
    expect(within(openAccountMenu()).queryByTestId('first-run-checklist-menu-item')).toBeNull();
    // The server's "not shown" answer replaces the record.
    expect(localStorage.getItem(ASIDE_KEY)).toBeNull();
  });

  it('a device that only holds the dismiss record reads once, then remembers', async () => {
    localStorage.setItem(DISMISS_KEY, '2026-12-01T00:00:00.000Z');
    let adapter = reload();
    await waitFor(() => expect(localStorage.getItem(ASIDE_KEY)).not.toBeNull());
    expect(reads(adapter).settings).toBeGreaterThan(0);
    expect(screen.queryByTestId('first-run-checklist-pill')).toBeNull();

    adapter = reload();
    await settle();
    await settle();
    expect(reads(adapter)).toEqual(NONE);
  });
});

describe('objectstack#42194 — on a phone the dialog header keeps the progress clear of the close button', () => {
  // happy-dom lays nothing out, so the pin reads the two class lists that
  // decide the geometry: the dialog's own X below `sm` (its inset, its size
  // and its focus ring) and the header row's end padding inside the
  // section. The 390 px before/after capture on the PR is the measurement.
  const px = (n: string) => Number(n) * 4;
  const phoneToken = (classes: string[], name: string, prefix = 'max-sm:') => {
    const hit = classes.find((c) => c.startsWith(`${prefix}${name}-`));
    return hit ? hit.slice(prefix.length + name.length + 1) : undefined;
  };

  it('the row reserves more than the focused X reaches, so "N of M done" stays readable', async () => {
    localStorage.setItem('os:first-run-checklist:org_1:u_admin', '2026-12-01T00:00:00.000Z');
    renderAccountMenu(ADMIN);
    fireEvent.click(await within(openAccountMenu()).findByTestId('first-run-checklist-menu-item'));
    const dialog = await screen.findByTestId('first-run-checklist-dialog');
    const progress = within(dialog).getByTestId('first-run-checklist-progress');
    expect(progress.textContent).toMatch(/^\d+ of \d+ done$/);

    const close = within(dialog)
      .getAllByRole('button')
      .find((b) => b.parentElement === dialog && b.className.includes('absolute')) as HTMLElement;
    expect(close).toBeTruthy();
    const x = close.className.split(/\s+/);
    const inset = px(phoneToken(x, 'end')!);
    const size = px(phoneToken(x, 'size')!);
    const ring = Number(phoneToken(x, 'ring', 'focus:')) + Number(phoneToken(x, 'ring-offset', 'focus:'));
    const reach = inset + size + ring;

    const card = within(dialog).getByTestId('first-run-checklist');
    const header = card.firstElementChild as HTMLElement;
    expect(header.contains(progress)).toBe(true);
    const cardPad = px(card.className.split(/\s+/).find((c) => /^px-\d+$/.test(c))!.slice(3));
    const headerPad = px(phoneToken(header.className.split(/\s+/), 'pe')!);
    expect(cardPad + headerPad).toBeGreaterThan(reach);
  });
});
