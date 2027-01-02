// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48186 — Setup → Users shows each user's role in the active
 * organization, through the real `ObjectView` → `ListView` → `ObjectGrid`
 * chain. The data source answers as the data door does: `sys_user` declares no
 * `organization_role`, so a request naming it is refused.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Loaded before any case's clock (`check:test-source-alias`): `ObjectView` reaches them lazily.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';

const held = vi.hoisted(() => ({
  organization: null as { id: string; name: string } | null,
  objects: [] as Array<{ name: string }>,
}));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: held.organization }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));
vi.mock('@object-ui/react', async (importOriginal) => {
  const none: never[] = [];
  const store = {
    apps: none, dashboards: none, reports: none, pages: none,
    get objects() { return held.objects; },
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  };
  return { ...(await importOriginal<Record<string, unknown>>()), useMetadata: () => store };
});
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { organizationRoleDataSource, useOrganizationRoleColumn, withOrganizationRole } from './organizationRoleColumn';

const grid = (name: string, columns: string[]) => ({ name, label: name, type: 'grid', columns });
const SYS_USER = {
  name: 'sys_user', label: 'User', pluralLabel: 'Users', managedBy: 'better-auth',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    email: { type: 'email', label: 'Email' },
    created_at: { type: 'datetime', label: 'Created At' },
  },
  listViews: { all_users: grid('all_users', ['name', 'email', 'created_at']), banned: grid('banned', ['name', 'email']) },
};
const USERS = [
  { id: 'u_ada', name: 'Ada', email: 'ada@example.com' },
  { id: 'u_bob', name: 'Bob', email: 'bob@example.com' },
  { id: 'u_cy', name: 'Cy', email: 'cy@example.com' },
];
let members: Array<{ user_id: string; organization_id: string; role: string }>;
let membersRefused: boolean;

type Params = { $select?: string[]; $filter?: { organization_id?: string; user_id?: { $in: string[] } } } | undefined;
function source() {
  return {
    find: vi.fn(async (resource: string, params?: Params): Promise<{ data: object[]; total?: number }> => {
      if (resource === 'sys_member') {
        if (membersRefused) throw new Error('403');
        const { organization_id: org, user_id: ids } = params!.$filter!;
        return { data: members.filter((m) => m.organization_id === org && ids!.$in.includes(m.user_id)) };
      }
      if (resource !== 'sys_user') return { data: [], total: 0 };
      if (JSON.stringify(params ?? {}).includes('organization_role')) throw new Error('400 INVALID_FIELD');
      return { data: USERS, total: USERS.length };
    }),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => (name === 'sys_user' ? SYS_USER : null)),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
}
let ds: ReturnType<typeof source>;

beforeEach(() => {
  held.organization = { id: 'org1', name: 'Acme' };
  held.objects = [{ name: 'sys_user' }, { name: 'sys_member' }];
  members = [
    { user_id: 'u_ada', organization_id: 'org1', role: 'owner' },
    { user_id: 'u_bob', organization_id: 'org1', role: 'member' },
    { user_id: 'u_bob', organization_id: 'org2', role: 'admin' },
    { user_id: 'u_cy', organization_id: 'org2', role: 'admin' },
  ];
  membersRefused = false;
  ds = source();
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function tree(language: string, view: string, refreshKey = 0) {
  return (
    <I18nProvider instance={i18n[language]}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', isPlatformAdmin: true }} features={{}}>
        <MemoryRouter initialEntries={[`/apps/setup/sys_user/view/${view}`]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={ds as never} objects={[SYS_USER]} onEdit={() => {}} externalRefreshKey={refreshKey} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>
  );
}
const i18n = Object.fromEntries(['en', 'zh-Hans'].map((language) => [
  language,
  createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: { translation: builtInLocales[language as 'en'] as never } } }),
]));
const row = async (name: string) => (await screen.findByText(name, undefined, { timeout: 5000 })).closest('tr') as HTMLElement;
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent ?? '').filter(Boolean);

describe('the Organization role column of Setup → Users', () => {
  it('⭐ shows what each user is in the active organization, after the email, and no request names it', async () => {
    render(tree('en', 'all_users'));
    await waitFor(async () => expect(await row('Ada')).toHaveTextContent('Owner'));
    expect(await row('Bob')).toHaveTextContent('Member');
    // Cy belongs to another organization only.
    expect(await row('Cy')).not.toHaveTextContent('Admin');
    const drawn = headers();
    expect(drawn.findIndex((h) => h.includes('Organization role'))).toBe(drawn.findIndex((h) => h.includes('Email')) + 1);
  });

  it('⭐ a role that changed is there on the next read of the list', async () => {
    const view = render(tree('en', 'all_users'));
    await waitFor(async () => expect(await row('Bob')).toHaveTextContent('Member'));
    members = members.map((m) => (m.organization_id === 'org1' && m.user_id === 'u_bob' ? { ...m, role: 'admin' } : m));
    await act(async () => { view.rerender(tree('en', 'all_users', 1)); });
    await waitFor(async () => expect(await row('Bob')).toHaveTextContent('Admin'));
  });

  it('speaks the console\'s language', async () => {
    render(tree('zh-Hans', 'all_users'));
    await waitFor(async () => expect(await row('Ada')).toHaveTextContent('所有者'));
    expect(headers().join()).toContain('组织角色');
  });

  it('every console language has its own heading', () => {
    const words = Object.entries(builtInLocales).map(([language, pack]) =>
      [language, (pack as unknown as { usersList: { organizationRole: string } }).usersList.organizationRole] as const);
    expect(words.length).toBeGreaterThan(10);
    for (const [language, word] of words) {
      if (language === 'en') expect(word).toBe('Organization role');
      else expect(word, language).not.toBe('Organization role');
    }
  });

  it('a refused membership read leaves the users listed', async () => {
    membersRefused = true;
    render(tree('en', 'all_users'));
    expect(await row('Cy')).toHaveTextContent('cy@example.com');
  });

  it('CONTROL: not drawn without an organization, where memberships are not registered, nor on the other lists', async () => {
    const cases: Array<[string, () => void]> = [
      ['all_users', () => { held.organization = null; }],
      ['all_users', () => { held.organization = { id: 'org1', name: 'Acme' }; held.objects = [{ name: 'sys_user' }]; }],
    ];
    for (const [view, arrange] of cases) {
      arrange();
      render(tree('en', view));
      await row('Ada');
      expect(headers().join()).not.toContain('Organization role');
      expect(ds.find.mock.calls.some(([resource]) => resource === 'sys_member')).toBe(false);
      cleanup();
    }
    held.objects = [{ name: 'sys_member' }];
    render(tree('en', 'banned'));
    await row('Ada');
    expect(headers().join()).not.toContain('Organization role');
  });
});

describe('organizationRoleDataSource', () => {
  const t = (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue);

  it('asks for at most fifty users at a time', async () => {
    const many = Array.from({ length: 120 }, (_, at) => ({ id: `u${at}` }));
    ds.find.mockImplementation(async (resource: string, params?: Params) => (resource === 'sys_user'
      ? { data: many, total: 120 }
      : { data: params!.$filter!.user_id!.$in.map((id) => ({ user_id: id, organization_id: 'org1', role: 'member' })) }));
    const answer = await organizationRoleDataSource(ds as never, { organizationId: 'org1', language: 'en', t }).find('sys_user');
    expect(answer.data.every((user) => (user as Record<string, unknown>).organization_role === 'Member')).toBe(true);
    expect(ds.find.mock.calls.filter(([resource]) => resource === 'sys_member').map(([, params]) => params!.$filter!.user_id!.$in.length)).toEqual([50, 50, 20]);
  });

  it('with no organization the field is there and nothing more is read', async () => {
    const reads = organizationRoleDataSource(ds as never, { organizationId: null, language: 'en', t });
    await reads.find('sys_user', { $select: ['name', 'organization_role'] });
    expect(ds.find.mock.calls).toEqual([['sys_user', { $select: ['name'] }]]);
    const schema = await reads.getObjectSchema('sys_user') as { fields: Record<string, { label: string }> };
    expect(schema.fields.organization_role.label).toBe('Organization role');
  });
});

describe('a copy the reader keeps of the Users list', () => {
  it('⭐ holds the column they saw, and not one they hid or never had', () => {
    const column = renderHook(() => useOrganizationRoleColumn('sys_user')).result.current!;
    const config = { type: 'grid', columns: ['name', 'email'] };
    expect(column.inOwnView('all_users', config, undefined).columns).toEqual(['name', 'email', 'organization_role']);
    expect(column.inOwnView('all_users', config, { columnState: { order: ['organization_role', 'name', 'email'] } }).columns)
      .toEqual(['organization_role', 'name', 'email']);
    expect(column.inOwnView('all_users', config, { hiddenFields: ['organization_role'] })).toBe(config);
    expect(column.inOwnView('banned', config, undefined)).toBe(config);
    // A shared view cannot name a field the object does not declare.
    expect(column.inSharedView({ columns: ['name', { field: 'organization_role' }] }).columns).toEqual(['name']);
    expect(renderHook(() => useOrganizationRoleColumn('sys_team')).result.current).toBeNull();
  });
});

describe('withOrganizationRole', () => {
  it('goes after the email, or last, in the spelling of the columns, and once', () => {
    expect(withOrganizationRole(['name', 'email', 'banned'])).toEqual(['name', 'email', 'organization_role', 'banned']);
    expect(withOrganizationRole(['name', 'email', 'banned'], ['name', 'email', 'phone', 'banned', 'organization_role'])).toEqual(['name', 'email', 'banned', 'organization_role']);
    expect(withOrganizationRole(['name', 'email'], ['email', 'name'])).toEqual(['name', 'email', 'organization_role']);
    expect(withOrganizationRole([{ field: 'name' }] as never)).toEqual([{ field: 'name' }, { field: 'organization_role' }]);
    const own = ['name', 'organization_role'];
    expect(withOrganizationRole(own)).toBe(own);
  });
});
