// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41280 — Setup's permission-set list and a set's page, rendered
 * over a served catalog (the data hook is stubbed with what the server
 * serves; writes and the clone door are spies):
 *  1. The list: the platform's sets, then the apps', then the organization's
 *     own; a source per row; the positions using each set ("未使用" when none);
 *     the server's people count ('—' when it served none) and its personal
 *     exceptions; the 高权限 tag; a search over sets, apps and positions.
 *  2. An app's set is read-only: one line saying who maintains it, 新建相似
 *     (the server's clone door, with the copy's own description), no 编辑.
 *  3. An own set edits one draft across tabs; the save bar says how many
 *     people a save reaches, discards, and saves the edited facets over the
 *     stored definition with its pin. A definition another writer changed is
 *     not written over.
 *  4. The high-privilege guard: a set 全体成员 holds cannot be saved with a
 *     forbidden bit; a set no anchor holds says it became high privilege.
 *  5. The read-only admin: the same pages, every write control absent.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/spec/security';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SidebarProvider } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx } from '@object-ui/react';
import { builtInLocales } from '@object-ui/i18n/locales';
import { toast } from 'sonner';
import type { SetupPermissionSetsData } from './useSetupPermissionSets.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';
import type { PackageFacts, ServedPosition } from '../positions/positionsModel.js';
import { permissionSetsCopy } from './permissionSetsCopy.js';
import { ACCESS_WORD_FALLBACK, scopeWordValues } from '../accessVocabularyWords.js';
import {
  i18nWithServedMessages,
  loadServedVocabulary,
  SCOPES_REWORDED,
  servedMessagesFor,
  type ServedVocabulary,
} from '../__tests__/accessVocabularyServed.js';
import { fill } from '../positions/positionsCopy.js';

const held = vi.hoisted(() => ({ canWrite: true, locale: 'zh-CN' }));

// objectstack#41804 — the upgrade notices read is its own door; this suite does not serve it.
vi.mock('../upgradeNotices/useUpgradeFindings.js', () => ({
  useUpgradeFindings: () => ({ read: { state: 'off' }, refresh: async () => undefined }),
}));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => held.canWrite }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({
    items:
      type === 'object'
        ? [
            { name: 'sys_user', label: '用户', isSystem: true },
            { name: 'usage_log', label: '用量日志', isSystem: true },
            { name: 'crm_account', label: '客户', fields: { name: { label: '名称' }, region: { label: '区域' } } },
            { name: 'crm_lead', label: '线索' },
            { name: 'hr_lead', label: '线索' },
          ]
        : type === 'app'
          ? [{ name: 'crm', label: '客户管理' }]
          : [],
  }),
}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => ({}) }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: vi.fn(), dialog: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const door = vi.hoisted(() => ({ clonePermissionSet: vi.fn(async () => ({ name: 'permset_x', package: null, notice: '' })) }));
vi.mock('../../metadata-admin/permission-set-clone.js', () => door);

const writes = vi.hoisted(() => ({
  readSetForWrite: vi.fn(),
  writeSetLive: vi.fn(async () => ({ kind: 'published' })),
  deleteSet: vi.fn(async () => ({ kind: 'published' })),
}));
vi.mock('./permissionSetWrites.js', () => writes);

const CRM = 'com.example.crm';
const ORG = 'com.objectstack.organization-customization';
const PACKAGES = new Map<string, PackageFacts>([
  [CRM, { id: CRM, name: 'CRM', writable: false }],
  [ORG, { id: ORG, name: '组织定制', writable: true }],
]);
const SETS: ServedPermissionSetUsage[] = [
  {
    name: 'south_export',
    label: '华南导出',
    _packageId: ORG,
    objects: { crm_account: { allowRead: true, allowExport: true } },
    _usedByPositions: ['region_mgr'],
    _holderCount: 3,
    _directHolderCount: 0,
  },
  {
    name: 'member_baseline',
    label: '成员基础',
    _packageId: ORG,
    objects: { crm_account: { allowRead: true } },
    _usedByPositions: ['everyone'],
    _holderCount: 9,
    _directHolderCount: 0,
  },
  {
    name: 'crm_sales_user',
    label: 'CRM 销售用户',
    description: '读写客户',
    _packageId: CRM,
    objects: { crm_account: { allowRead: true, allowEdit: true } },
    _usedByPositions: ['sales_rep', 'region_mgr'],
    _holderCount: 6,
    _directHolderCount: 2,
  },
  {
    name: 'draft_only',
    label: '草稿集',
    _packageId: ORG,
    objects: { crm_lead: { allowRead: true } },
    _usedByPositions: [],
    _holderCount: null,
    _directHolderCount: null,
  },
  { name: 'platform_admin', label: '平台管理', _packageId: 'com.objectstack.identity', systemPermissions: ['manage_users'], _usedByPositions: [], _holderCount: 1 },
];
const POSITIONS: ServedPosition[] = [
  { name: 'region_mgr', label: '华东区域经理', _packageId: ORG, _holderCount: 3 },
  { name: 'sales_rep', label: '销售代表', _packageId: CRM, _holderCount: 5 },
  { name: 'everyone', label: '全体成员', _holderCount: 9 },
];

let data: SetupPermissionSetsData;
const refresh = vi.fn(async () => {});
vi.mock('./useSetupPermissionSets.js', () => ({ useSetupPermissionSets: () => data }));

function served(over: Partial<SetupPermissionSetsData> = {}): SetupPermissionSetsData {
  return {
    loading: false,
    error: null,
    sets: SETS,
    positions: POSITIONS,
    positionsByName: new Map(POSITIONS.map((p) => [p.name, p])),
    packages: PACKAGES,
    capabilities: [],
    declaredCapabilities: [],
    refresh,
    ...over,
  };
}

import { SetupPermissionSetsPage } from './SetupPermissionSetsPage';
import { ShellPageActionsScope, ShellSidebarExpandFallback } from '../../../layout/ShellPageActions';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/permission';

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function pageAt(path: string) {
  return (
    <MemoryRouter initialEntries={[`${BASE}${path}`]}>
      <Where />
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
      </Routes>
    </MemoryRouter>
  );
}

function mount(path = '') {
  return render(pageAt(path));
}

const ZH = permissionSetsCopy('zh-CN');
const where = () => screen.getByTestId('where').textContent;
const rowOf = (name: string) =>
  screen.getAllByTestId('setup-permission-set-row').find((r) => r.getAttribute('data-set') === name)!;

beforeEach(() => {
  held.canWrite = true;
  held.locale = 'zh-CN';
  data = served();
  writes.readSetForWrite.mockReset();
  writes.writeSetLive.mockClear();
  door.clonePermissionSet.mockClear();
  refresh.mockClear();
});
afterEach(cleanup);

describe('[#41280] the permission-set list', () => {
  it('orders platform, app, own; names the positions, people and personal exceptions; tags high privilege', () => {
    mount();
    const names = screen.getAllByTestId('setup-permission-set-row').map((r) => r.getAttribute('data-set'));
    expect(names).toEqual(['platform_admin', 'crm_sales_user', 'south_export', 'member_baseline', 'draft_only']);
    const crm = rowOf('crm_sales_user');
    expect(within(crm).getAllByText('销售代表').length).toBeGreaterThan(0);
    expect(within(crm).getAllByText(ZH['list.direct'].replace('{n}', '2')).length).toBeGreaterThan(0);
    expect(within(rowOf('draft_only')).getAllByText(ZH['list.unused']).length).toBeGreaterThan(0);
    // No count served is '—', never 0.
    expect(within(rowOf('draft_only')).getAllByTestId('permission-set-people')[0]).toHaveTextContent('—');
    // Export is high privilege; plain read is not.
    expect(within(rowOf('south_export')).getByTestId('permission-set-high')).toHaveTextContent(ZH['list.high']);
    expect(within(rowOf('member_baseline')).queryByTestId('permission-set-high')).toBeNull();
    expect(within(rowOf('platform_admin')).getByTestId('permission-set-high')).toBeInTheDocument();
  });

  it('searches sets, apps and the positions that use them', () => {
    mount();
    fireEvent.change(screen.getByTestId('setup-permission-sets-search'), { target: { value: '华东' } });
    expect(screen.getAllByTestId('setup-permission-set-row').map((r) => r.getAttribute('data-set'))).toEqual([
      'crm_sales_user',
      'south_export',
    ]);
    fireEvent.change(screen.getByTestId('setup-permission-sets-search'), { target: { value: 'nothing-matches' } });
    expect(screen.getByTestId('setup-permission-sets-no-match')).toHaveTextContent(ZH['list.noMatch']);
  });

  it('a row opens the set\'s page in Setup, on its first tab', async () => {
    mount();
    fireEvent.click(rowOf('south_export'));
    await waitFor(() => expect(where()).toBe(`${BASE}/south_export/objects`));
    expect(screen.getByTestId('permission-set-page-title')).toHaveTextContent('华南导出');
  });
});

describe('[#41588] a count only a platform grant makes is said to be one', () => {
  // The server counts a platform grant in `_holderCount` and never in `_directHolderCount`.
  const SYSTEM: ServedPermissionSetUsage[] = [
    { name: 'admin_full', label: '管理员 — 完全访问', _packageId: 'com.objectstack.identity', _usedByPositions: [], _holderCount: 1, _directHolderCount: 0 },
    { name: 'exception_only', label: '例外集', _packageId: ORG, _usedByPositions: [], _holderCount: 2, _directHolderCount: 2 },
  ];
  const people = (name: string) => within(rowOf(name)).getAllByTestId('permission-set-people')[0];

  it('a set no position uses, with no personal exception and a holder, reads 「N（系统授予）」', () => {
    data = served({ sets: [...SETS, ...SYSTEM] });
    mount();
    expect(people('admin_full')).toHaveTextContent(/^1（系统授予）$/);
    expect(within(rowOf('admin_full')).getAllByTestId('permission-set-system-grant')[0]).toHaveAttribute('title', ZH['people.systemGrantTitle']);
  });

  it('in English it reads "N (system grant)"', () => {
    held.locale = 'en';
    data = served({ sets: [...SETS, ...SYSTEM] });
    mount();
    expect(people('admin_full')).toHaveTextContent(/^1 \(system grant\)$/);
  });

  it('CONTROL — rows a position or an exception explains, or with no served exception count, are unchanged', () => {
    data = served({ sets: [...SETS, ...SYSTEM] });
    mount();
    expect(people('south_export')).toHaveTextContent(/^3$/);
    expect(people('crm_sales_user')).toHaveTextContent(/^6/);
    expect(people('exception_only')).toHaveTextContent(/^2/);
    expect(people('draft_only')).toHaveTextContent('—');
    // No exception count served: nothing says the platform granted it.
    expect(people('platform_admin')).toHaveTextContent(/^1$/);
    for (const name of ['south_export', 'crm_sales_user', 'exception_only', 'draft_only', 'platform_admin']) {
      expect(within(rowOf(name)).queryByTestId('permission-set-system-grant')).toBeNull();
    }
  });
});

describe('[#41280] an app\'s set is read-only, with New similar', () => {
  it('says who maintains it, offers 新建相似 and no 编辑, and every control is disabled', () => {
    mount('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-read-only-line')).toHaveTextContent(
      ZH['page.readOnlyApp'].replace('{app}', 'CRM'),
    );
    expect(screen.getByTestId('permission-set-new-similar')).toBeInTheDocument();
    expect(screen.queryByTestId('permission-set-edit')).toBeNull();
    for (const box of screen.getAllByTestId(/permission-set-flag-/)) expect(box).toBeDisabled();
    expect(screen.getByTestId('permission-set-page-intro')).toHaveTextContent('读写客户 · 用于 2 个岗位、6 人，个人例外 2 人');
  });

  it('新建相似 copies through the clone door, into 组织定制, with the description written', async () => {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-new-similar'));
    expect(screen.getByTestId('permission-set-new-label')).toHaveValue('CRM 销售用户（新）');
    fireEvent.change(screen.getByTestId('permission-set-new-description'), { target: { value: '华南用' } });
    fireEvent.click(screen.getByTestId('permission-set-new-submit'));
    await waitFor(() => expect(door.clonePermissionSet).toHaveBeenCalledTimes(1));
    const [source, target, , sourcePackage, landing] = door.clonePermissionSet.mock.calls[0] as unknown as [
      string,
      { name: string; label: string; description: string },
      unknown,
      string,
      string,
    ];
    expect(source).toBe('crm_sales_user');
    expect(target.label).toBe('CRM 销售用户（新）');
    expect(target.description).toBe('华南用');
    expect(target.name).toMatch(/^permset_[a-z0-9_]+$/);
    expect(sourcePackage).toBe(CRM);
    expect(landing).toBe(ORG);
  });

  it('[objectstack#40333] with 组织定制 not there yet, 新建相似 asks its ensure door first, then copies into it', async () => {
    data = served({ packages: new Map([...PACKAGES].filter(([id]) => id !== ORG)) });
    const fetches: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        fetches.push({ url: String(input), method: (init?.method ?? 'GET').toUpperCase() });
        return new Response(
          JSON.stringify({ success: true, data: { packageId: ORG, namespace: 'org_customization', created: true, writable: true } }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );
    door.clonePermissionSet.mockResolvedValueOnce({ name: 'permset_x', package: ORG, notice: '' } as never);
    vi.mocked(toast.success).mockClear();
    try {
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-new-similar'));
      expect(screen.getByTestId('permission-set-new-where')).toHaveTextContent(ZH['new.where']);
      fireEvent.click(screen.getByTestId('permission-set-new-submit'));
      await waitFor(() => expect(door.clonePermissionSet).toHaveBeenCalledTimes(1));
      expect(fetches).toEqual([{ url: expect.stringMatching(/\/api\/v1\/packages\/ensure-organization-customization$/), method: 'POST' }]);
      expect((door.clonePermissionSet.mock.calls[0] as unknown[])[4]).toBe(ORG);
      // The clone door answers a copy of an app's set into 组织定制 with a 200 (objectstack#42363:
      // no closure question there), so the copy is made and said, with no error in the form.
      await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('permission-set-new-error')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('[objectstack#40333] a refused ensure is said in the form, and nothing is copied', async () => {
    data = served({ packages: new Map([...PACKAGES].filter(([id]) => id !== ORG)) });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ success: false, error: { code: 'PERMISSION_DENIED', message: 'Only the platform operator may create it.' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    try {
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-new-similar'));
      fireEvent.click(screen.getByTestId('permission-set-new-submit'));
      expect(await screen.findByTestId('permission-set-new-error')).toHaveTextContent('Only the platform operator may create it.');
      expect(screen.getByTestId('permission-set-new-error')).toHaveTextContent(ZH['new.whereRefused'].split('{reason}')[0]);
      expect(door.clonePermissionSet).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the usage tab lists the positions with their source and people', () => {
    mount('/crm_sales_user/usage');
    const usage = screen.getByTestId('permission-set-usage');
    expect(within(usage).getByText(ZH['usage.positions'].replace('{n}', '2'))).toBeInTheDocument();
    expect(within(usage).getByText('销售代表')).toBeInTheDocument();
    expect(within(usage).getByText('5')).toBeInTheDocument();
  });
});

describe('[#41281] the usage tab prints a count only where one is a fact', () => {
  it('a set whose served exception count is null names the tab with no number', () => {
    mount('/draft_only/objects');
    expect(screen.getByTestId('permission-set-tab-link-usage')).toHaveTextContent(new RegExp(`^${ZH['tab.usageBare']}$`));
  });

  it('a set with served counts prints positions plus exceptions', () => {
    mount('/south_export/objects');
    expect(screen.getByTestId('permission-set-tab-link-usage').textContent).toMatch(/（\d+）$/);
  });
});

describe('[#41280] an own set is edited in place', () => {
  it('an edit opens the save bar with the people it reaches; discard drops it', () => {
    mount('/south_export/objects');
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
    expect(screen.getByTestId('permission-set-save-bar')).toHaveTextContent(ZH['save.dirty'].replace('{count}', '3'));
    fireEvent.click(screen.getByTestId('permission-set-discard'));
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
  });

  // objectstack#46651: a server serves the Console under `/_console`; a link's address has that prefix, the router's path does not.
  it.each(['', '/_console'])('served at "%s/", its tabs ask nothing and keep the edit; leaving it asks', (prefix) => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const at = `${prefix}${BASE}/south_export/objects`;
    const before = window.location.pathname;
    window.history.replaceState(null, '', at);
    try {
      render(
        <MemoryRouter initialEntries={[at]} basename={prefix || undefined}>
          <Where />
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);

      fireEvent.click(screen.getByTestId('permission-set-tab-link-system'));
      expect(confirm).not.toHaveBeenCalled();
      expect(where()).toBe(`${BASE}/south_export/system`);
      expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('permission-set-page-crumb'));
      expect(confirm).toHaveBeenCalledExactlyOnceWith(ZH['save.leave']);
      expect(where()).toBe(`${BASE}/south_export/system`);
      expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
    } finally {
      window.history.replaceState(null, '', before);
      vi.unstubAllGlobals();
    }
  });

  it('the draft survives a move between tabs, and a save writes the facets over the stored definition, pinned', async () => {
    const pin = { ifMatch: 'v1' };
    writes.readSetForWrite.mockResolvedValue({
      body: { name: 'south_export', label: 'South export (stored)', objects: { crm_account: { allowRead: true, allowExport: true } } },
      pin,
      pendingDraft: false,
    });
    mount('/south_export/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
    fireEvent.click(screen.getByTestId('permission-set-tab-link-apps'));
    fireEvent.change(screen.getByTestId('permission-set-app-visibility'), { target: { value: 'visible' } });
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('permission-set-save'));
    await waitFor(() => expect(writes.writeSetLive).toHaveBeenCalledTimes(1));
    const [, target] = writes.writeSetLive.mock.calls[0] as unknown as [unknown, { name: string; packageId: string; body: any; pin: unknown }];
    expect(target.name).toBe('south_export');
    expect(target.packageId).toBe(ORG);
    expect(target.pin).toBe(pin);
    // The stored label is kept: the editor writes only its facets.
    expect(target.body.label).toBe('South export (stored)');
    expect(target.body.objects.crm_account).toEqual({ allowRead: true, allowExport: true, allowCreate: true });
    expect(target.body.tabPermissions).toEqual({ crm: 'visible' });
    expect(refresh).toHaveBeenCalled();
  });

  it('a definition another writer changed since the read is not written over', async () => {
    writes.readSetForWrite.mockResolvedValue({
      body: { name: 'south_export', objects: { crm_account: { allowRead: true } } },
      pin: null,
      pendingDraft: false,
    });
    mount('/south_export/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
    fireEvent.click(screen.getByTestId('permission-set-save'));
    await waitFor(() => expect(screen.getByTestId('permission-set-save-error')).toHaveTextContent(ZH['save.conflict']));
    expect(writes.writeSetLive).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });
});

describe('[#41280] a pending draft is never written over', () => {
  it('says so and writes nothing when the set has an unpublished change', async () => {
    writes.readSetForWrite.mockResolvedValue({
      body: { name: 'south_export', objects: { crm_account: { allowRead: true, allowExport: true } } },
      pin: null,
      pendingDraft: true,
    });
    mount('/south_export/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
    fireEvent.click(screen.getByTestId('permission-set-save'));
    await waitFor(() => expect(screen.getByTestId('permission-set-save-error')).toHaveTextContent(ZH['save.pendingDraft']));
    expect(writes.writeSetLive).not.toHaveBeenCalled();
  });
});

describe('[#41280] the high-privilege guard', () => {
  it('a set 全体成员 holds cannot be saved with delete on an object', () => {
    mount('/member_baseline/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowDelete')[0]);
    const bar = screen.getByTestId('permission-set-save-bar');
    expect(within(bar).getByTestId('permission-set-save-blocked')).toHaveTextContent('这个权限集在「全体成员」中，不能含「客户」的删除、管理回收站或转移');
    expect(within(bar).queryByTestId('permission-set-save')).toBeNull();
  });

  it('CONTROL — a set no anchor holds saves, and says the change made it high privilege', () => {
    mount('/draft_only/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowExport')[0]);
    expect(screen.getByTestId('permission-set-became-high')).toHaveTextContent('这次修改让它变成了高权限（含「线索」的导出）。');
    expect(screen.getByTestId('permission-set-save')).toBeInTheDocument();
    expect(screen.getByTestId('permission-set-save-bar')).toHaveTextContent(ZH['save.dirtyNoCount']);
  });
});

describe('[#41280] the read-only admin', () => {
  it('sees the same pages with every write control absent, and one line saying so', () => {
    held.canWrite = false;
    mount();
    expect(screen.getByTestId('setup-permission-sets-read-only')).toHaveTextContent(ZH['page.readOnly']);
    expect(screen.queryByTestId('setup-permission-sets-new')).toBeNull();
    cleanup();
    mount('/south_export/objects');
    expect(screen.queryByTestId('permission-set-edit')).toBeNull();
    for (const box of screen.getAllByTestId(/permission-set-flag-/)) expect(box).toBeDisabled();
  });
});

/**
 * objectstack#41585 — inside the shell with the sidebar collapsed, the
 * permission-set page's crumb row leads with the sidebar's expand button, so
 * the shell's corner fallback (which takes no room) stays away from the crumbs.
 */
describe('[#41585] the sidebar expand button in the permission-set page header', () => {
  function mountShelled(path: string, open: boolean) {
    return render(
      <SidebarProvider defaultOpen={open}>
        <ShellPageActionsScope on={false} sidebarExpand>
          <ShellSidebarExpandFallback />
          <MemoryRouter initialEntries={[`${BASE}${path}`]}>
            <Routes>
              <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
            </Routes>
          </MemoryRouter>
        </ShellPageActionsScope>
      </SidebarProvider>,
    );
  }

  it('collapsed: the crumb row draws the expand button first, and the corner fallback is absent', () => {
    mountShelled('/south_export/objects', false);
    const row = screen.getByTestId('permission-set-page-crumb-row');
    const button = within(row).getByTestId('shell-sidebar-expand');
    expect(row.firstElementChild).toBe(button);
    expect(screen.getAllByTestId('shell-sidebar-expand')).toHaveLength(1);
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
  });

  it('CONTROL — a route state with no header (the loading page) still gets the corner fallback', () => {
    data = served({ loading: true });
    mountShelled('/south_export/objects', false);
    expect(screen.queryByTestId('permission-set-page')).toBeNull();
    expect(screen.getByTestId('shell-sidebar-expand-fallback')).toBeInTheDocument();
  });

  it('open: no expand button and no fallback; the crumbs are unchanged', () => {
    mountShelled('/south_export/objects', true);
    const row = screen.getByTestId('permission-set-page-crumb-row');
    expect(screen.queryByTestId('shell-sidebar-expand')).toBeNull();
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
    expect(within(row).getByTestId('permission-set-page-crumb')).toHaveTextContent(ZH['page.crumb']);
  });
});

/**
 * objectstack#41608 — the system-functions tab names a platform capability in
 * the console's language (the locale pack's `capability.label`), not by the
 * registry's English label; the switch's accessible name follows. A capability
 * an app declares keeps its registry label, and a granted name the registry
 * does not serve reads as itself.
 */
describe('[#41608] the system-functions tab names a platform capability from the locale pack', () => {
  const packLabel = (pack: keyof typeof builtInLocales, key: string) =>
    ((builtInLocales[pack] as { capability: { label: Record<string, string> } }).capability.label)[key];
  const CAPABILITIES = [
    { name: 'manage_users', label: 'REGISTRY Manage Users', description: 'Create and edit users.' },
    { name: 'setup.access', label: 'REGISTRY Setup Access', description: 'Open Setup.' },
    { name: 'approve_discount', label: '审批折扣', description: '', _packageId: CRM },
  ];
  const labels = () =>
    Object.fromEntries(
      screen.getAllByTestId('permission-set-capability-switch').map((sw) => [
        sw.closest('[data-capability]')?.getAttribute('data-capability'),
        sw.getAttribute('aria-label'),
      ]),
    );

  beforeEach(() => {
    data = served({
      capabilities: CAPABILITIES,
      sets: SETS.map((s) => (s.name === 'south_export' ? { ...s, systemPermissions: ['legacy_cap'] } : s)),
    });
  });

  it('in a Chinese console, the zh pack names the platform capabilities', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <MemoryRouter initialEntries={[`${BASE}/south_export/system`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
    const tab = await screen.findByTestId('permission-set-system');
    expect(labels()).toEqual({
      manage_users: packLabel('zh-Hans', 'manage_users'),
      'setup.access': packLabel('zh-Hans', 'setup_access'),
      approve_discount: '审批折扣',
      legacy_cap: 'legacy_cap',
    });
    expect(tab).toHaveTextContent(packLabel('zh-Hans', 'manage_users'));
    expect(tab).not.toHaveTextContent('REGISTRY');
    // The second half: what each platform capability permits, from the same pack.
    const packDescription = (key: string) =>
      ((builtInLocales['zh-Hans'] as { capability: { description: Record<string, string> } }).capability.description)[key];
    const row = (name: string) => tab.querySelector(`[data-capability="${name}"]`) as HTMLElement;
    expect(row('manage_users')).toHaveTextContent(packDescription('manage_users'));
    expect(row('setup.access')).toHaveTextContent(packDescription('setup_access'));
    expect(tab).not.toHaveTextContent('Create and edit users.');
    expect(tab).not.toHaveTextContent('Open Setup.');
  });

  it('with no locale provider, the English pack text, not the registry label', async () => {
    mount('/south_export/system');
    const tab = await screen.findByTestId('permission-set-system');
    expect(labels().manage_users).toBe(packLabel('en', 'manage_users'));
    expect(tab).not.toHaveTextContent('REGISTRY');
  });
});

describe('[#42658] a refusal for a hierarchy record scope the deployment does not enforce', () => {
  const RULE = 'hierarchy-scope-capability-required';
  /** No bundle is loaded in these cases, so a scope reads as its English entry. */
  const SCOPES = scopeWordValues(ACCESS_WORD_FALLBACK);
  const SENTENCE = "[invalid_metadata] permission/south_export failed author-time validation: No hierarchy resolver is mounted on this runtime";
  const refusal = (...rules: string[]) => Object.assign(new Error(SENTENCE), { issues: rules.map((rule) => ({ rule, message: SENTENCE })) });

  async function editName(error: Error) {
    writes.readSetForWrite.mockResolvedValue({
      body: { name: 'south_export', label: '华南导出', objects: { crm_account: { allowRead: true, readScope: 'unit' } } },
      pin: { ifMatch: 'v1' },
      pendingDraft: false,
    });
    writes.writeSetLive.mockResolvedValueOnce({ kind: 'refused', error } as never);
    mount('/south_export/objects');
    fireEvent.click(screen.getByTestId('permission-set-edit'));
    fireEvent.click(screen.getByTestId('permission-set-edit-submit'));
    return within(screen.getByTestId('permission-set-edit-dialog')).findByRole('alert');
  }

  async function copyOf(error: Error) {
    door.clonePermissionSet.mockRejectedValueOnce(error);
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-new-similar'));
    fireEvent.click(screen.getByTestId('permission-set-new-submit'));
    return screen.findByTestId('permission-set-new-error');
  }

  it.each(['zh-CN', 'en-US'])('editing the name says it in the reader\'s words, and names the set (%s)', async (locale) => {
    held.locale = locale;
    const alert = await editName(refusal(RULE, RULE));
    expect(alert.textContent).toBe(fill(permissionSetsCopy(locale)['edit.scopeNotEnforced'], { ...SCOPES, set: '华南导出' }));
  });

  it.each(['zh-CN', 'en-US'])('a copy of the set says it in the reader\'s words, and names the source (%s)', async (locale) => {
    held.locale = locale;
    const alert = await copyOf(refusal(RULE));
    expect(alert.textContent).toBe(fill(permissionSetsCopy(locale)['new.scopeNotEnforced'], { ...SCOPES, set: 'CRM 销售用户' }));
  });

  async function saveGrants(error: Error) {
    writes.readSetForWrite.mockResolvedValue({ body: SETS[0], pin: { ifMatch: 'v1' }, pendingDraft: false });
    writes.writeSetLive.mockResolvedValueOnce({ kind: 'refused', error } as never);
    mount('/south_export/objects');
    fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
    fireEvent.click(screen.getByTestId('permission-set-save'));
    return screen.findByTestId('permission-set-save-error');
  }

  it.each(['zh-CN', 'en-US'])('saving the grants says it in the reader\'s words (%s)', async (locale) => {
    held.locale = locale;
    expect((await saveGrants(refusal(RULE))).textContent).toBe(fill(permissionSetsCopy(locale)['save.scopeNotEnforced'], SCOPES));
  });

  it.each(['zh-CN', 'en-US'])('[#43150] every sentence says a scope in the served word, whatever it is (%s)', async (locale) => {
    held.locale = locale;
    i18nWithServedMessages(locale, SCOPES_REWORDED);
    for (const act of [saveGrants, editName, copyOf]) {
      const text = (await act(refusal(RULE))).textContent ?? '';
      for (const word of ['S2', 'S3', 'S4']) expect(text).toContain(word);
      expect(text).not.toMatch(/\{|Own|epartment|organization”|本人|本部门|全组织/);
      if (act !== copyOf) expect(text).toMatch(/S1.*S5/);
      cleanup();
    }
  });

  it.each([
    ['saving the grants', saveGrants],
    ['editing', editName],
    ['copying', copyOf],
  ])('CONTROL — %s: a refusal that names another rule as well keeps the server\'s sentence', async (_name, act) => {
    expect(await act(refusal(RULE, 'some-other-rule'))).toHaveTextContent('failed author-time validation');
  });

  it('CONTROL — a refusal with no findings keeps the server\'s sentence', async () => {
    expect(await copyOf(new Error('the name is taken'))).toHaveTextContent('the name is taken');
  });
});

describe('[#42658] an own set offers only the record scopes the deployment enforces', () => {
  const ALL = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'];
  const enforced = (enabled: boolean) => async (): Promise<unknown> => ({ capabilities: { hierarchyScopes: { enabled } } });

  /** `south_export` with edit on (so both scope selects are drawn), over an adapter whose discovery answers `discovery`. */
  async function openSet(discovery: (() => Promise<unknown>) | null, scopes: Record<string, string> = {}) {
    data = served({ sets: [{ ...SETS[0], objects: { crm_account: { allowRead: true, allowEdit: true, ...scopes } } }, ...SETS.slice(1)] });
    const getDiscovery = discovery ? vi.fn(discovery) : null;
    render(
      <AdapterCtx.Provider value={(getDiscovery ? { getDiscovery } : null) as never}>
        <MemoryRouter initialEntries={[`${BASE}/south_export/objects`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>
      </AdapterCtx.Provider>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return getDiscovery;
  }
  const choices = (testId: string) => [...(screen.getByTestId(testId) as HTMLSelectElement).options].map((o) => o.value);

  it('enforced: every scope, on both selects', async () => {
    await openSet(enforced(true));
    expect(choices('permission-set-read-scope')).toEqual(['', ...ALL]);
    expect(choices('permission-set-write-scope')).toEqual(['', ...ALL]);
  });

  it.each<[string, (() => Promise<unknown>) | null]>([
    ['`{ enabled: false }`', enforced(false)],
    ['the key absent', async () => ({ capabilities: {} })],
    ['an unreadable discovery', async () => { throw new Error('discovery unreachable'); }],
    ['no adapter', null],
  ])('%s: the object default, own, the company and the whole organization, on both selects', async (_name, discovery) => {
    await openSet(discovery);
    expect(choices('permission-set-read-scope')).toEqual(['', 'own', 'company', 'org']);
    expect(choices('permission-set-write-scope')).toEqual(['', 'own', 'company', 'org']);
  });

  it('a scope the set already stores stays listed and selected, on its own select only', async () => {
    await openSet(enforced(false), { readScope: 'unit' });
    expect(choices('permission-set-read-scope')).toEqual(['', 'own', 'unit', 'company', 'org']);
    expect(screen.getByTestId('permission-set-read-scope')).toHaveValue('unit');
    expect(choices('permission-set-write-scope')).toEqual(['', 'own', 'company', 'org']);
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
  });

  it('a read-only admin sees the stored scope, and discovery is not asked', async () => {
    held.canWrite = false;
    const getDiscovery = await openSet(enforced(true), { readScope: 'unit' });
    expect(screen.getByTestId('permission-set-read-scope')).toHaveValue('unit');
    expect(getDiscovery).not.toHaveBeenCalled();
  });
});

describe('deleting a set people are given directly', () => {
  const HELD = Object.assign(new Error('仍有分配'), { status: 409, code: 'RESOURCE_CONFLICT' });
  const rows = { find: vi.fn(async () => [{ id: 'g1', permission_set: 'direct_too', user_id: 'u1' }]), delete: vi.fn(async () => ({})) };
  const direct = { ...SETS[0], name: 'direct_too', label: '直接授予', _directHolderCount: 1 };

  async function refusedDelete(set: ServedPermissionSetUsage, positions: ServedPosition[]) {
    rows.delete.mockClear();
    data = served({ sets: [set], positions, positionsByName: new Map(positions.map((p) => [p.name, p])) });
    writes.deleteSet.mockResolvedValue({ kind: 'refused', error: HELD } as never);
    render(
      <AdapterCtx.Provider value={rows as never}>
        <MemoryRouter initialEntries={[`${BASE}/direct_too`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>
      </AdapterCtx.Provider>,
    );
    fireEvent.keyDown(screen.getByTestId('permission-set-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('permission-set-delete'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent('仍有分配');
    return screen.getByTestId('position-confirm-ok');
  }

  it.each<[string, ServedPermissionSetUsage, ServedPosition[]]>([
    ['a position hands out', { ...direct, _usedByPositions: ['region_mgr'] }, POSITIONS],
    ['a switched-off position names', { ...direct, _usedByPositions: [] }, [{ name: 'off', active: false, permissionSets: ['direct_too'] }]],
    ['a position was given by the customer', { ...direct, _usedByPositions: [] },
      [{ name: 'off', active: false, _adjustment: { status: 'adjusted', addedSets: [{ name: 'direct_too' }] } }]],
    ['is served with no usage', { ...direct, _usedByPositions: undefined }, POSITIONS],
  ])('a set %s offers no removal: the refusal stands alone and nobody loses it', async (_title, set, positions) => {
    expect(await refusedDelete(set, positions)).toHaveTextContent(ZH['delete.confirm']);
    expect(rows.delete).not.toHaveBeenCalled();
  });

  it('a set only people hold offers the removal', async () => {
    expect(await refusedDelete({ ...direct, _usedByPositions: [] }, POSITIONS)).toHaveTextContent('移除这 1 条并删除');
  });
});

describe('[#42617] the set page says its cells in the served catalog\'s words', () => {
  let tables: ServedVocabulary;
  beforeAll(async () => {
    tables = await loadServedVocabulary();
  });

  /** The page in `locale`, the console's boot load having left `messages` (none = no bundle). */
  function mountServed(path: string, locale: string, messages?: Record<string, string>) {
    held.locale = locale;
    return render(
      <I18nProvider instance={i18nWithServedMessages(locale, messages)} persistLanguage={false}>
        <MemoryRouter initialEntries={[`${BASE}${path}`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );
  }
  const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
  const options = (testId: string) =>
    [...(screen.getAllByTestId(testId)[0] as HTMLSelectElement).options].map((o) => o.textContent);

  it('zh: the operation columns, the record scopes and the app visibility values are the served zh words', () => {
    const zh = servedMessagesFor(tables, 'zh-CN');
    mountServed('/crm_sales_user/objects', 'zh-CN', zh);
    expect(headers()).toEqual(expect.arrayContaining(['读取', '创建', '编辑', '删除', '记录范围（看）', '记录范围（改）', '导出', '转移', '查看全部', '修改全部']));
    // Hierarchy depths are offered only where enforced; this page offers own, the company and the whole organization.
    expect(options('permission-set-read-scope')).toEqual(expect.arrayContaining(['本人', '全组织']));
    cleanup();
    mountServed('/crm_sales_user/apps', 'zh-CN', zh);
    expect(options('permission-set-app-visibility')).toEqual(expect.arrayContaining(['隐藏', '显示', '显示，并在首次登录时打开', '显示，不默认打开']));
  });

  it('en: the served en words', () => {
    const en = servedMessagesFor(tables, 'en');
    mountServed('/crm_sales_user/objects', 'en', en);
    expect(headers()).toEqual(expect.arrayContaining(['Read', 'Create', 'Edit', 'Delete', 'Record scope (view)', 'View all', 'Modify all']));
    expect(options('permission-set-read-scope')).toEqual(expect.arrayContaining(['Own', 'Whole organization']));
    cleanup();
    mountServed('/crm_sales_user/apps', 'en', en);
    expect(options('permission-set-app-visibility')).toEqual(expect.arrayContaining(['Hidden', 'Shown, and opened at first sign-in']));
  });

  it('a word the served bundle says differently reads as served, not as a local copy', () => {
    const zh = { ...servedMessagesFor(tables, 'zh-CN'), securityAccessOperationAllowRead: '查阅' };
    mountServed('/crm_sales_user/objects', 'zh-CN', zh);
    expect(headers()).toContain('查阅');
    expect(headers()).not.toContain('读取');
  });

  it('no bundle loaded: a zh page reads the English words, never a key', () => {
    mountServed('/crm_sales_user/objects', 'zh-CN');
    expect(headers()).toEqual(expect.arrayContaining(['Read', 'Create', 'Record scope (view)']));
    expect(headers().join(' ')).not.toMatch(/obj\.|securityAccess/);
    expect(options('permission-set-read-scope')).toEqual(expect.arrayContaining(['Own', 'Whole organization']));
  });
});

describe('[objectstack#44757] Setup\'s 「添加对象」 is a list to search', () => {
  const ZH = permissionSetsCopy('zh-CN');
  const picker = () => screen.getByRole('combobox', { name: ZH['obj.add'] });
  /** The picker's own options, or null while it is closed; the page's scope selects have options too. */
  const offered = () => {
    const list = screen.queryByRole('listbox');
    return list && within(list).queryAllByRole('option').map((o) => o.textContent);
  };
  const rowNames = () => screen.getAllByTestId('permission-set-object-row').map((r) => r.getAttribute('data-object'));

  it('lists business objects first and the platform\'s last, under a heading, each with its API name; nothing the set already names', () => {
    mount('/south_export/objects');
    // Announced by the words it shows.
    expect(picker()).toHaveTextContent(ZH['obj.add']);
    fireEvent.click(picker());
    // Served first: the platform's `sys_user` and the app's `usage_log`, which carries the served mark and no prefix.
    expect(offered()).toEqual(['线索 crm_lead', '线索 hr_lead', '用户 sys_user', '用量日志 usage_log']);
    expect(screen.getByRole('group', { name: ZH['obj.groupPlatform'] })).toHaveTextContent('用户 sys_user用量日志 usage_log');
  });

  it.each([
    ['part of a label', '用', ['用户 sys_user', '用量日志 usage_log']],
    ['part of an API name', 'crm_l', ['线索 crm_lead']],
    ['nothing that matches', '不存在', []],
  ])('typing %s narrows the list', (_what, text, left) => {
    mount('/south_export/objects');
    fireEvent.click(picker());
    fireEvent.change(screen.getByPlaceholderText(ZH['adj.addSearch']), { target: { value: text } });
    expect(offered()).toEqual(left);
    if (!left.length) expect(screen.getByText(ZH['adj.addNone'])).toBeInTheDocument();
  });

  it('keyboard only: Enter opens, typing filters, arrow and Enter add the object, Escape closes; focus returns each time', async () => {
    mount('/south_export/objects');
    picker().focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('lead{ArrowDown}{Enter}');
    expect(rowNames()).toEqual(['crm_account', 'hr_lead']);
    await waitFor(() => expect(picker()).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    expect(offered()).toEqual(['线索 crm_lead', '用户 sys_user', '用量日志 usage_log']);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(offered()).toBeNull());
    await waitFor(() => expect(picker()).toHaveFocus());
    expect(rowNames()).toEqual(['crm_account', 'hr_lead']);
  });
});

describe('turning on the capability whose holder counts as an administrator', () => {
  const CAPS = [
    { name: 'manage_metadata', label: 'Manage Metadata' },
    { name: 'manage_users', label: 'Manage Users' },
  ] as SetupPermissionSetsData['capabilities'];
  const flip = (name: string) =>
    fireEvent.click(
      within(document.querySelector<HTMLElement>(`[data-capability="${name}"]`)!).getByTestId('permission-set-capability-switch'),
    );

  it('says so in the save bar, and the save stays offered', () => {
    data = served({ capabilities: CAPS });
    mount('/south_export/system');
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
    flip('manage_metadata');
    expect(within(screen.getByTestId('permission-set-save-bar')).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    expect(screen.getByTestId('permission-set-save')).toBeEnabled();
    flip('manage_metadata');
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
  });

  it('CONTROL: another system function says nothing, and neither does an edit of a set that already carries it', () => {
    data = served({ capabilities: CAPS });
    mount('/south_export/system');
    flip('manage_users');
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
    cleanup();
    data = served({ capabilities: CAPS, sets: [{ ...SETS[0], systemPermissions: ['manage_metadata'] }, ...SETS.slice(1)] });
    mount('/south_export/system');
    flip('manage_users');
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
  });
});

describe('[#42386] the delete confirmation', () => {
  async function confirmText(locale: string, over: Partial<ServedPermissionSetUsage> = {}) {
    held.locale = locale;
    data = served({ sets: SETS.map((s) => (s.name === 'south_export' ? { ...s, ...over } : s)) });
    mount('/south_export');
    fireEvent.keyDown(screen.getByTestId('permission-set-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('permission-set-delete'));
    return (await screen.findByTestId('permission-set-delete-confirm')).textContent;
  }

  it('en: a space between the sentences', async () => {
    expect(await confirmText('en')).toContain(
      'It is used by “华东区域经理”. Take it out of them first; it cannot be deleted while a position uses it. This cannot be undone.',
    );
    cleanup();
    expect(await confirmText('en', { _usedByPositions: [], _holderCount: 0 })).toContain(
      'No position or person uses it. This cannot be undone.',
    );
  });

  it('en: one position and one person read in the singular', async () => {
    expect(await confirmText('en', { _holderCount: 1 })).toContain('It is used by “华东区域经理”. Take it out of them first;');
    expect(screen.getByTestId('permission-set-page-intro')).toHaveTextContent('Used by 1 position, 1 person');
  });

  it('zh-CN: reads as before, nothing between the sentences', async () => {
    expect(await confirmText('zh-CN')).toContain(
      '正在被「华东区域经理」使用，要先从这些岗位中移出，才能删除。删除后无法恢复。',
    );
  });

  it.each([
    ['en', 1, 'No position uses it. 1 person holds it directly. After deleting they lose these permissions at once. This cannot be undone.'],
    ['en', 2, 'No position uses it. 2 people hold it directly. After deleting they lose these permissions at once. This cannot be undone.'],
    ['zh-CN', 2, '没有岗位使用。有 2 人直接持有。删除后他们立即失去这些权限。删除后无法恢复。'],
  ])('%s: a set %i hold directly and no position uses is never said to be unused', async (locale, n, sentence) => {
    const text = await confirmText(locale, { _usedByPositions: [], _holderCount: n, _directHolderCount: n });
    expect(text).toContain(sentence);
    expect(text).not.toContain(permissionSetsCopy(locale)['delete.unused']);
  });

  it.each([
    ['en', 'No position uses it. Whether anyone holds it could not be read. After deleting, anyone who does loses these permissions at once. This cannot be undone.'],
    ['zh-CN', '没有岗位使用。没能读取是否有人持有它。如果有，删除后他们立即失去这些权限。删除后无法恢复。'],
  ])('%s: holders the server did not count are said as unknown, not as nobody', async (locale, sentence) => {
    const text = await confirmText(locale, { _usedByPositions: [], _holderCount: null, _directHolderCount: null });
    expect(text).toContain(sentence);
    expect(text).not.toContain(permissionSetsCopy(locale)['delete.unused']);
  });

  it('a set served with no usage at all claims nothing about positions or people', async () => {
    const text = await confirmText('en', { _usedByPositions: undefined, _holderCount: undefined, _directHolderCount: undefined });
    expect(text).toContain('Whether anyone holds it could not be read.');
    expect(text).not.toContain('No position');
  });
});

describe('[objectstack#46994] a new set made from this one asks before it drops an unsaved edit', () => {
  const confirm = vi.fn<(message?: string) => boolean>();
  beforeEach(() => {
    confirm.mockReset();
    vi.stubGlobal('confirm', confirm);
  });
  afterEach(() => vi.unstubAllGlobals());

  const edit = () => fireEvent.click(screen.getAllByTestId('permission-set-flag-allowCreate')[0]);
  const doors: Array<[string, string, () => void, () => Promise<void>]> = [
    [
      '从模板新建, on an own set',
      'south_export',
      edit,
      async () => {
        fireEvent.keyDown(screen.getByTestId('permission-set-more'), { key: 'Enter' });
        fireEvent.click(await screen.findByTestId('permission-set-template'));
      },
    ],
    [
      '新建相似, on an app\'s set being adjusted',
      'crm_sales_user',
      () => {
        fireEvent.click(screen.getByTestId('permission-set-adjust'));
        edit();
      },
      async () => {
        fireEvent.click(screen.getByTestId('permission-set-new-similar'));
      },
    ],
  ];

  const ORG_SET = 'south_export';

  it('[objectstack#47734] 编辑, on an own set: staying opens nothing, writes nothing and keeps the edit', () => {
    confirm.mockReturnValue(false);
    mount(`/${ORG_SET}/objects`);
    edit();
    fireEvent.click(screen.getByTestId('permission-set-edit'));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(ZH['save.leave']);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes.writeSetLive).not.toHaveBeenCalled();
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
  });

  it('[objectstack#47734] 编辑: agreed, cancelling the form keeps the edit; saving a name ends it, asked once', async () => {
    confirm.mockReturnValue(true);
    const at = `/${ORG_SET}/objects`;
    const view = mount(at);
    edit();
    fireEvent.click(screen.getByTestId('permission-set-edit'));
    fireEvent.click(within(screen.getByRole('dialog')).getByText(ZH['new.cancel']));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();

    confirm.mockClear();
    writes.readSetForWrite.mockResolvedValue({ body: { name: ORG_SET, label: '华南导出', objects: {} }, pin: { ifMatch: 'v1' }, pendingDraft: false });
    // The re-read answers with new rows, as a server's does: that is what drops the draft.
    refresh.mockImplementationOnce(async () => {
      data = served({ sets: SETS.map((s) => (s.name === ORG_SET ? { ...s, label: '华南导出二' } : { ...s })) });
      act(() => view.rerender(pageAt(at)));
    });
    fireEvent.click(screen.getByTestId('permission-set-edit'));
    const form = screen.getByRole('dialog');
    fireEvent.change(within(form).getByDisplayValue('华南导出'), { target: { value: '华南导出二' } });
    fireEvent.submit(form.querySelector('form')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes.writeSetLive).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('华南导出二');
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('CONTROL — [objectstack#47734] 编辑: with nothing edited, the form opens and nothing is asked', () => {
    mount(`/${ORG_SET}/objects`);
    fireEvent.click(screen.getByTestId('permission-set-edit'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each(doors)('%s: staying makes nothing and keeps the edit', async (_door, set, change, open) => {
    confirm.mockReturnValue(false);
    mount(`/${set}/objects`);
    change();
    await open();
    expect(confirm).toHaveBeenCalledExactlyOnceWith(ZH['save.leave']);
    expect(screen.queryByTestId('permission-set-new-dialog')).toBeNull();
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();
  });

  it.each(doors)('%s: agreed, cancelling the form still keeps the edit; creating opens the new set, asked once', async (_door, set, change, open) => {
    confirm.mockReturnValue(true);
    mount(`/${set}/objects`);
    change();
    await open();
    fireEvent.click(within(screen.getByTestId('permission-set-new-dialog')).getByText(ZH['new.cancel']));
    expect(screen.queryByTestId('permission-set-new-dialog')).toBeNull();
    expect(screen.getByTestId('permission-set-save-bar')).toBeInTheDocument();

    confirm.mockClear();
    await open();
    fireEvent.click(screen.getByTestId('permission-set-new-submit'));
    await waitFor(() => expect(where()).toMatch(/\/permission\/permset_[a-z0-9_]+$/));
    expect(door.clonePermissionSet).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it.each(doors)('CONTROL — %s: with nothing edited, the form opens and nothing is asked', async (_door, set, _change, open) => {
    mount(`/${set}/objects`);
    await open();
    expect(screen.getByTestId('permission-set-new-dialog')).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });
});
