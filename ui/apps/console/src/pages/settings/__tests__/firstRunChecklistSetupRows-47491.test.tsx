// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two rows objectstack#47491 adds to the first-run checklist, "Assign
 * positions to colleagues" and "Install or build your first app", and the line
 * that says what Setup and App Studio are each for.
 *
 * The read behind the first row is pinned as a pure function: which requests go
 * out, how large they can grow, and what counts as a colleague. The rendered
 * rows are pinned for the administrators who differ: one who can open the
 * Positions page and App Studio, and an organization administrator who cannot.
 */

import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFiltersToAST } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

const { AUTH, SHELL } = vi.hoisted(() => ({
  SHELL: { apps: [] as unknown[], adapter: null as unknown },
  AUTH: {
    user: { id: 'u_admin' },
    activeOrganization: { id: 'org_1', name: 'Default Organization' },
    activeMember: { id: 'm_1', organizationId: 'org_1', userId: 'u_admin', role: 'admin' },
    isMembershipResolved: true,
    getMembers: async () => [{ id: 'm_1' }],
    listInvitations: async () => [],
    getAuthConfig: async () => ({ features: { cloudManaged: false } }),
  },
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => AUTH,
}));
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: SHELL.apps, objects: [], loading: false, error: null, refresh: async () => {} }),
  resolveSetupAppPath: () => '/apps/setup',
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => SHELL.adapter,
}));

import { FirstRunChecklist } from '../FirstRunChecklist';
import { POSITION_ROWS_READ, readPositionsAssigned } from '../firstRunChecklistLogic';
import { FirstRunChecklistProvider } from '../firstRunChecklistState';

const NOW = new Date('2026-12-31T12:00:00.000Z');

describe('does a colleague hold a position (readPositionsAssigned)', () => {
  /** Answers the assignments' people, then their memberships. */
  const source = (holders: string[], members: Array<{ user_id: string; role: string }>) =>
    vi.fn(async (object: string, _query: Record<string, unknown>) => ({
      data: object === 'sys_user_position' ? holders.map((user_id) => ({ user_id })) : members,
    }));

  it('nobody holds one: "no", from one bounded request for the assignments in force now', async () => {
    const find = source([], []);
    expect(await readPositionsAssigned({ find }, 'org_1', 'u_admin', NOW)).toBe(false);
    expect(find.mock.calls).toEqual([
      [
        'sys_user_position',
        {
          $filter: {
            organization_id: 'org_1',
            user_id: { $ne: 'u_admin' },
            $and: [
              // `valid_from` starts a grant at that instant, `valid_until` ends it at that instant.
              { $or: [{ valid_from: { $null: true } }, { valid_from: { $lte: NOW.toISOString() } }] },
              { $or: [{ valid_until: { $null: true } }, { valid_until: { $gt: NOW.toISOString() } }] },
            ],
          },
          $select: ['user_id'],
          $top: POSITION_ROWS_READ,
        },
      ],
    ]);
  });

  it('the window reaches the server: nothing of the filter is dropped on the way', async () => {
    const find = source([], []);
    await readPositionsAssigned({ find }, 'org_1', 'u_admin', NOW);
    const sent = JSON.stringify(convertFiltersToAST(find.mock.calls[0][1].$filter as Record<string, unknown>));
    for (const field of ['organization_id', 'user_id', 'valid_from', 'valid_until']) expect(sent).toContain(`"${field}"`);
  });

  it('a plain member holds one: "yes", and the second request names each person once and is bounded too', async () => {
    const find = source(['u_2', 'u_2', 'u_3'], [{ user_id: 'u_2', role: 'admin' }, { user_id: 'u_3', role: 'member' }]);
    expect(await readPositionsAssigned({ find }, 'org_1', 'u_admin', NOW)).toBe(true);
    expect(find).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenLastCalledWith('sys_member', {
      $filter: { organization_id: 'org_1', user_id: { $in: ['u_2', 'u_3'] } },
      $select: ['user_id', 'role'],
      $top: POSITION_ROWS_READ,
    });
  });

  it.each([
    ['only owners and administrators hold one', [{ user_id: 'u_2', role: 'owner' }, { user_id: 'u_3', role: 'member,admin' }]],
    ['the only holders have left the organization', []],
  ])('%s: "no"', async (_label, members) => {
    expect(await readPositionsAssigned({ find: source(['u_2', 'u_3'], members) }, 'org_1', 'u_admin', NOW)).toBe(false);
  });

  it('a full page with no colleague on it leaves the question open: rejected, never "no"', async () => {
    const holders = Array.from({ length: POSITION_ROWS_READ }, (_, i) => `u_${i}`);
    const admins = holders.map((user_id) => ({ user_id, role: 'admin' }));
    await expect(readPositionsAssigned({ find: source(holders, admins) }, 'org_1', 'u_admin', NOW)).rejects.toThrow();
    // CONTROL: one colleague on the same full page answers it.
    admins[7].role = 'member';
    expect(await readPositionsAssigned({ find: source(holders, admins) }, 'org_1', 'u_admin', NOW)).toBe(true);
  });

  it.each(['sys_user_position', 'sys_member'])('a refused read of %s rejects', async (refused) => {
    const answers = source(['u_2'], [{ user_id: 'u_2', role: 'member' }]);
    const find = vi.fn(async (object: string, query: Record<string, unknown>) => {
      if (object === refused) throw new Error('403');
      return answers(object, query);
    });
    await expect(readPositionsAssigned({ find }, 'org_1', 'u_admin', NOW)).rejects.toThrow('403');
  });
});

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
    { type: 'select', key: 'currency', label: 'Default currency', options: [{ value: 'USD', label: 'USD' }] },
  ],
};
const unset = (value: unknown) => ({ value, source: 'default', locked: false, cascadeChain: [] });
const fetchMock = vi.fn(async (url: string) => {
  const data =
    url === '/api/settings'
      ? { manifests: [LOCALIZATION_MANIFEST] }
      : {
          manifest: LOCALIZATION_MANIFEST,
          values: { locale: unset('en-US'), default_country: unset('US'), timezone: unset('UTC'), currency: unset(null) },
        };
  return { ok: true, status: 200, statusText: 'OK', headers: new Headers(), json: async () => ({ success: true, data }) } as unknown as Response;
});

const MARKETPLACE = {
  id: 'nav_marketplace_browse',
  type: 'url',
  url: '/apps/setup/system/marketplace',
  requiredPermissions: ['manage_metadata'],
};
const setupApp = (...children: unknown[]) => ({
  name: 'setup',
  _packageId: 'com.objectstack.setup',
  navigation: [{ type: 'group', id: 'group_apps_ai', children }],
});
const OWN_APP = { name: 'crm', _packageId: 'app.crm', navigation: [] };

/** The shipped organization administrator: writes the workspace's settings, opens neither App Studio nor the marketplace. */
const ORG_ADMIN = ['manage_org_users', 'setup.access', 'setup.write'];
const PLATFORM_ADMIN = [...ORG_ADMIN, 'manage_platform_settings', 'manage_metadata', 'studio.access'];

let holders: string[];
let refuse: string | null;

async function draw(systemPermissions: string[], language = 'en') {
  const permissions: MePermissionsAuthenticatedResponse & { systemPermissions: string[] } = {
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
  render(
    <MemoryRouter>
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MePermissionsProvider initialPermissions={permissions}>
          <FirstRunChecklistProvider>
            {/* The dialog draws the done rows too. */}
            <FirstRunChecklist placement="dialog" />
          </FirstRunChecklistProvider>
        </MePermissionsProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
  // The rows are drawn together, once every read behind them has answered.
  await screen.findByTestId('first-run-checklist-progress');
}

const row = (id: string) => screen.queryByTestId(`first-run-checklist-row-${id}`);
const link = (id: string) => screen.queryByTestId(`first-run-checklist-link-${id}`);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
  holders = [];
  refuse = null;
  SHELL.apps = [setupApp(MARKETPLACE)];
  SHELL.adapter = {
    getObjectSchema: async () => ({ name: 'sys_user', actions: [{ name: 'invite_user' }] }),
    find: async (object: string) => {
      if (object === refuse) throw new Error('403');
      if (object === 'sys_user_position') return { data: holders.map((user_id) => ({ user_id })) };
      if (object === 'sys_member') return { data: holders.map((user_id) => ({ user_id, role: 'member' })) };
      return { data: [] };
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the assign-positions row', () => {
  it('opens the Positions page for an administrator who can open it', async () => {
    await draw(PLATFORM_ADMIN);
    expect(row('assign_positions')?.getAttribute('data-done')).toBe('false');
    expect(row('assign_positions')?.getAttribute('data-optional')).toBe('true');
    expect(within(row('assign_positions')!).getByText('A position decides what a colleague can see and change.')).toBeTruthy();
    expect(link('assign_positions')?.getAttribute('href')).toBe(
      '/apps/setup/component/security/access-directory/position?scope=environment',
    );
  });

  it('opens Users, and says where to assign there, for an organization administrator the Positions page refuses', async () => {
    await draw(ORG_ADMIN);
    expect(link('assign_positions')?.getAttribute('href')).toBe('/apps/setup/sys_user/view/all_users');
    expect(row('assign_positions')?.textContent).toContain('on the Positions tab');
  });

  it('is done once a colleague holds a position, with View in place of Assign', async () => {
    holders = ['u_2'];
    await draw(PLATFORM_ADMIN);
    expect(row('assign_positions')?.getAttribute('data-done')).toBe('true');
    expect(link('assign_positions')?.textContent).toBe('View');
  });

  it.each(['sys_user_position', 'sys_member'])('is left out when %s cannot be read, and the rest is drawn', async (object) => {
    holders = ['u_2'];
    refuse = object;
    await draw(PLATFORM_ADMIN);
    expect(row('assign_positions')).toBeNull();
    // The basics, the invitation and the first app.
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 3 done');
  });
});

describe('the first-app row on a deployment that runs itself', () => {
  it('opens the marketplace, and is optional', async () => {
    await draw(PLATFORM_ADMIN);
    expect(row('first_app')?.getAttribute('data-done')).toBe('false');
    expect(row('first_app')?.getAttribute('data-optional')).toBe('true');
    expect(link('first_app')?.getAttribute('href')).toBe('/apps/setup/system/marketplace');
  });

  it('opens App Studio, by its name, where no marketplace is mounted', async () => {
    SHELL.apps = [setupApp()];
    await draw(PLATFORM_ADMIN);
    expect(link('first_app')?.getAttribute('href')).toBe('/studio');
    expect(link('first_app')?.textContent).toBe('App Studio');
  });

  it('opens the marketplace for an administrator without App Studio', async () => {
    await draw([...ORG_ADMIN, 'manage_metadata']);
    expect(link('first_app')?.getAttribute('href')).toBe('/apps/setup/system/marketplace');
  });

  it('is left out, and not counted, for an administrator who can open neither', async () => {
    await draw(ORG_ADMIN);
    expect(row('first_app')).toBeNull();
    // The basics, the invitation and the positions.
    expect(screen.getByTestId('first-run-checklist-progress').textContent).toBe('0 of 3 done');
  });

  it('is done once an app that is not the platform\'s own is on the launcher', async () => {
    SHELL.apps = [setupApp(MARKETPLACE), OWN_APP];
    await draw(PLATFORM_ADMIN);
    expect(row('first_app')?.getAttribute('data-done')).toBe('true');
  });
});

describe('what Setup and App Studio are each for', () => {
  it('is said to an administrator who can open both, and to nobody else', async () => {
    await draw(PLATFORM_ADMIN);
    expect(screen.getByTestId('first-run-checklist-purpose').textContent).toContain('App Studio is where apps are built');
    cleanup();
    await draw(ORG_ADMIN);
    expect(screen.queryByTestId('first-run-checklist-purpose')).toBeNull();
  });

  it('zh: names both as the menus do', async () => {
    await draw(PLATFORM_ADMIN, 'zh');
    expect(screen.getByTestId('first-run-checklist-purpose').textContent).toBe('系统设置用来管人、权限和全局配置；应用搭建用来做应用。');
    expect(within(row('assign_positions')!).getByText('给同事分配岗位')).toBeTruthy();
    expect(within(row('first_app')!).getByText('装或建第一个应用')).toBeTruthy();
  });

  it('every console language carries the new words in its own language', () => {
    type Pack = { console: { firstRunChecklist: Record<string, unknown> } };
    const words = (code: string) => {
      const list = (builtInLocales as unknown as Record<string, Pack>)[code].console.firstRunChecklist;
      const positions = list.assignPositions as Record<string, string>;
      const firstApp = list.firstApp as Record<string, string>;
      return [list.purpose as string, positions.title, positions.todo, positions.todoOnUser, positions.done, positions.action, firstApp.title, firstApp.todo];
    };
    const english = words('en');
    const others = Object.keys(builtInLocales).filter((code) => code !== 'en');
    expect(others).toHaveLength(10);
    for (const code of others) {
      words(code).forEach((text, i) => {
        expect(text, `${code} ${i}`).toBeTruthy();
        expect(text, `${code} ${i}`).not.toBe(english[i]);
      });
    }
  });
});
