// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41277 — Setup's positions list and a position's page, rendered
 * over a served catalog (the data hook is stubbed with what the server
 * serves; writes and the suggestion record are spies):
 *  1. The list: built-in anchors first, a source per row, the server's people
 *     count ('—' when it served none), the sets each row uses, the everyone
 *     row's pending suggestions, a search, and loading / failed / empty /
 *     no-match states.
 *  2. The page is a tab frame: 权限集, 成员 (not on the anchors), 能做什么,
 *     each at its own absolute address.
 *  3. An app's position offers no 移除 / 添加权限集, no 编辑, no 删除; an own
 *     position offers them, and adding a set writes the position's definition.
 *     A concurrent edit and a refused save are said, the definition re-read.
 *  4. 全体成员: an app's suggestion is accepted or declined on the suggestion
 *     record, and the page re-reads; an accepted one may be removed.
 *  5. The read-only admin: the same pages, every write control absent, one
 *     line saying they can view but not change.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { SetupPositionsData } from './useSetupPositions.js';
import type { PackageFacts, ServedPermissionSet, ServedPosition } from './positionsModel.js';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import { positionsCopy } from './positionsCopy.js';

const held = vi.hoisted(() => ({ canWrite: true, locale: 'zh-CN' }));

vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => held.canWrite }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => ({}) }));
vi.mock('../../metadata-admin/PositionHoldersSection.js', () => ({
  PositionHoldersSection: ({ name }: { name: string }) => <div data-testid="holders-section" data-name={name} />,
}));
vi.mock('../../metadata-admin/previews/PermissionPreview.js', () => ({ PermissionPreview: () => <div /> }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: vi.fn(), element: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const api = vi.hoisted(() => ({
  confirmSuggestedBinding: vi.fn(async () => ({ bindingCreated: true })),
  dismissSuggestedBinding: vi.fn(async () => ({})),
  reopenSuggestedBinding: vi.fn(async () => ({})),
  listSuggestedBindings: vi.fn(async () => []),
}));
vi.mock('../../../services/suggestedBindingsApi.js', () => api);

const writes = vi.hoisted(() => ({
  readPositionForWrite: vi.fn(),
  writePositionLive: vi.fn(),
  deletePosition: vi.fn(),
  conflict: false,
}));
vi.mock('./positionWrites.js', () => ({
  readPositionForWrite: writes.readPositionForWrite,
  writePositionLive: writes.writePositionLive,
  deletePosition: writes.deletePosition,
  isWriteConflict: () => writes.conflict,
  refusalSentence: (err: unknown) => (err instanceof Error ? err.message : String(err)),
}));

const CRM = 'com.example.crm';
const CUSTOM = 'com.example.crm.custom';
const PACKAGES = new Map<string, PackageFacts>([
  [CRM, { id: CRM, name: 'CRM', writable: false }],
  [CUSTOM, { id: CUSTOM, name: 'CRM (custom)', writable: true }],
]);
const SETS: ServedPermissionSet[] = [
  { name: 'member_default', label: '成员 — 标准访问', _packageId: 'com.objectstack.identity' },
  { name: 'crm_sales_user', label: 'CRM 销售用户', _packageId: CRM, objects: { crm_account: { allowRead: true } } },
  { name: 'crm_export', label: '数据导出', _packageId: CRM, description: '导出报表' },
];
const POSITIONS: ServedPosition[] = [
  { name: 'org_admin', label: '组织管理员', _packageId: 'com.objectstack.identity', _holderCount: 1 },
  { name: 'region_mgr', label: '华东区域经理', _packageId: CUSTOM, _holderCount: 3, permissionSets: ['crm_sales_user'] },
  { name: 'guest', label: '访客', _holderCount: null },
  { name: 'sales_rep', label: '销售代表', _packageId: CRM, _holderCount: 5, permissionSets: ['crm_sales_user'] },
  { name: 'everyone', label: '全体成员', _holderCount: 9, permissionSets: ['member_default'] },
];
const suggestion = (over: Partial<SuggestedBinding>): SuggestedBinding =>
  ({ id: 's1', anchor: 'everyone', package_id: CRM, permission_set_name: 'crm_export', status: 'pending', ...over }) as SuggestedBinding;

let data: SetupPositionsData;
const refresh = vi.fn(async () => {});
vi.mock('./useSetupPositions.js', () => ({ useSetupPositions: () => data }));

function served(over: Partial<SetupPositionsData> = {}): SetupPositionsData {
  return {
    loading: false,
    error: null,
    positions: POSITIONS,
    sets: SETS,
    setsByName: new Map(SETS.map((s) => [s.name, s])),
    packages: PACKAGES,
    suggestions: { state: 'read', rows: [suggestion({})] },
    refresh,
    ...over,
  };
}

import { SetupPositionsPage } from './SetupPositionsPage';
import { positionPaths } from './PositionPage';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/position';

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function mount(path = '') {
  return render(
    <MemoryRouter initialEntries={[`${BASE}${path}`]}>
      <Where />
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const ZH = positionsCopy('zh-CN');
const where = () => screen.getByTestId('where').textContent;
const rows = () => screen.getAllByTestId('setup-position-row');

beforeEach(() => {
  held.canWrite = true;
  held.locale = 'zh-CN';
  writes.conflict = false;
  data = served();
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe('the positions list', () => {
  it('lists the anchors first, then app, own and platform positions, each with its source, count and sets', () => {
    mount();
    expect(rows().map((r) => r.getAttribute('data-position'))).toEqual([
      'everyone',
      'guest',
      'sales_rep',
      'region_mgr',
      'org_admin',
    ]);
    const sources = rows().map((r) => within(r).getByTestId('position-source').getAttribute('data-source'));
    expect(sources).toEqual(['builtin', 'builtin', 'app', 'own', 'platform']);
    const people = rows().map((r) => within(r).getByTestId('position-people').textContent);
    expect(people).toEqual(['9', '—', '5', '3', '1']);
    expect(within(rows()[2]).getByTestId('setup-position-sets')).toHaveTextContent('CRM 销售用户');
    expect(within(rows()[0]).getByTestId('setup-position-pending')).toBeInTheDocument();
    expect(screen.getByTestId('setup-positions-new')).toBeInTheDocument();
  });

  it('searches label, app name and the sets a row uses; CONTROL — no match says so', () => {
    mount();
    const search = screen.getByTestId('setup-positions-search');
    fireEvent.change(search, { target: { value: '销售用户' } });
    expect(rows().map((r) => r.getAttribute('data-position'))).toEqual(['sales_rep', 'region_mgr']);
    fireEvent.change(search, { target: { value: 'CRM' } });
    expect(rows().map((r) => r.getAttribute('data-position'))).toContain('sales_rep');
    fireEvent.change(search, { target: { value: '不存在的岗位' } });
    expect(screen.queryAllByTestId('setup-position-row')).toHaveLength(0);
    expect(screen.getByTestId('setup-positions-no-match')).toBeInTheDocument();
  });

  it('opens a position at its own absolute address', () => {
    mount();
    fireEvent.click(rows()[2]);
    expect(where()).toBe(`${BASE}/sales_rep/sets`);
  });

  it.each<[string, Partial<SetupPositionsData>, string]>([
    ['loading', { loading: true, positions: [] }, 'setup-positions-loading'],
    ['a failed read', { error: 'boom', positions: [] }, 'setup-positions-load-failed'],
    ['no positions', { positions: [] }, 'setup-positions-empty'],
  ])('%s has its own state', (_label, over, testId) => {
    data = served(over);
    mount();
    expect(screen.getByTestId(testId)).toBeInTheDocument();
  });

  it('the create address opens the new-position form over the list', async () => {
    mount('/new');
    expect(await screen.findByTestId('position-form-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('setup-positions-list')).toBeInTheDocument();
  });
});

describe('a position\'s page is a tab frame', () => {
  it('an own position shows 权限集 / 成员（n） / 能做什么, each at its absolute address', () => {
    mount('/region_mgr');
    expect(where()).toBe(`${BASE}/region_mgr/sets`);
    const tabs = within(screen.getByTestId('position-tabs')).getAllByRole('link');
    expect(tabs.map((t) => t.textContent)).toEqual([ZH['tab.sets'], '成员（3）', ZH['tab.what']]);
    expect(tabs.map((t) => t.getAttribute('href'))).toEqual([
      `${BASE}/region_mgr/sets`,
      `${BASE}/region_mgr/members`,
      `${BASE}/region_mgr/what`,
    ]);
    expect(tabs[0]).toHaveAttribute('aria-current', 'page');
    fireEvent.click(tabs[1]);
    expect(screen.getByTestId('holders-section')).toHaveAttribute('data-name', 'region_mgr');
  });

  it('the anchors have no members tab', () => {
    mount('/everyone/sets');
    const ids = within(screen.getByTestId('position-tabs'))
      .getAllByRole('link')
      .map((t) => t.getAttribute('data-testid'));
    expect(ids).toEqual(['position-tab-link-sets', 'position-tab-link-what']);
  });

  it('an unknown position says so, with a way back to the list', () => {
    mount('/no_such/sets');
    expect(screen.getByTestId('position-page-not-found')).toBeInTheDocument();
  });

  it('positionPaths reads the absolute addresses off the location', () => {
    expect(positionPaths(`${BASE}/a/sets`, 'sets')).toEqual({ position: `${BASE}/a`, list: BASE });
    expect(positionPaths(`${BASE}/a/`, '')).toEqual({ position: `${BASE}/a`, list: BASE });
  });
});

describe('the permission-sets tab', () => {
  it('an app\'s position offers no 移除, no 添加权限集, no 编辑 and no 删除', () => {
    mount('/sales_rep/sets');
    const cards = screen.getAllByTestId('position-set-card');
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByTestId('position-source')).toHaveAttribute('data-source', 'app');
    for (const id of ['position-set-remove', 'position-set-add', 'position-edit', 'position-more']) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('an own position offers them; adding a set writes the stored definition with it', async () => {
    writes.readPositionForWrite.mockResolvedValue({ body: { name: 'region_mgr', permissionSets: ['crm_sales_user'] }, pin: null });
    writes.writePositionLive.mockResolvedValue({ kind: 'published' });
    mount('/region_mgr/sets');
    expect(screen.getByTestId('position-set-remove')).toBeInTheDocument();
    expect(screen.getByTestId('position-edit')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('position-set-add'));
    const options = await screen.findAllByTestId('position-add-set-option');
    // Platform sets and the sets already used are not offered.
    expect(options.map((o) => o.getAttribute('data-set'))).toEqual(['crm_export']);
    fireEvent.click(within(options[0]).getByRole('radio'));
    fireEvent.click(screen.getByTestId('position-add-set-confirm'));
    await waitFor(() => expect(writes.writePositionLive).toHaveBeenCalledTimes(1));
    expect(writes.writePositionLive.mock.calls[0][1]).toMatchObject({
      name: 'region_mgr',
      packageId: CUSTOM,
      body: { permissionSets: ['crm_sales_user', 'crm_export'] },
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('a concurrent edit is said and the page re-reads; a refused save says the server\'s reason', async () => {
    writes.readPositionForWrite.mockResolvedValue({ body: { name: 'region_mgr', permissionSets: ['crm_sales_user'] }, pin: null });
    writes.writePositionLive.mockResolvedValue({ kind: 'refused', error: new Error('stale') });
    writes.conflict = true;
    mount('/region_mgr/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    expect(await screen.findByTestId('position-confirm-error')).toHaveTextContent(ZH['write.conflict']);
    expect(refresh).toHaveBeenCalled();

    writes.conflict = false;
    writes.writePositionLive.mockResolvedValue({ kind: 'refused', error: new Error('包已锁定') });
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.getByTestId('position-confirm-error')).toHaveTextContent('包已锁定'));
  });
});

describe('全体成员 and the app suggestions', () => {
  it('accept writes the suggestion record and re-reads', async () => {
    mount('/everyone/sets');
    const pending = screen.getByTestId('position-suggestions-pending');
    fireEvent.click(within(pending).getByTestId('position-suggestion-accept'));
    await waitFor(() => expect(api.confirmSuggestedBinding).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('decline writes the suggestion record and re-reads', async () => {
    mount('/everyone/sets');
    fireEvent.click(screen.getByTestId('position-suggestion-decline'));
    await waitFor(() => expect(api.dismissSuggestedBinding).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('an accepted suggestion is listed and may be removed; a declined one may be reconsidered', async () => {
    data = served({
      positions: POSITIONS.map((p) => (p.name === 'everyone' ? { ...p, permissionSets: ['member_default', 'crm_export'] } : p)),
      suggestions: {
        state: 'read',
        rows: [
          suggestion({ id: 'a1', status: 'confirmed', deployment_decision: true }),
          suggestion({ id: 'd1', permission_set_name: 'crm_sales_user', status: 'dismissed' }),
        ],
      },
    });
    mount('/everyone/sets');
    // The platform baseline set offers no 移除; the accepted one does.
    expect(screen.getAllByTestId('position-set-remove')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('position-set-remove'));
    fireEvent.click(await screen.findByTestId('position-confirm-ok'));
    await waitFor(() => expect(api.dismissSuggestedBinding).toHaveBeenCalledWith('a1'));

    fireEvent.click(screen.getByTestId('position-suggestions-declined-toggle'));
    fireEvent.click(screen.getByTestId('position-suggestion-reconsider'));
    await waitFor(() => expect(api.reopenSuggestedBinding).toHaveBeenCalledWith('d1'));
  });
});

describe('the read-only admin', () => {
  beforeEach(() => {
    held.canWrite = false;
    data = served({ suggestions: { state: 'idle' } });
  });

  it('sees the list with one line saying they can view but not change, and no 新建岗位', () => {
    mount();
    expect(screen.getByTestId('setup-positions-read-only')).toHaveTextContent(ZH['page.readOnly']);
    expect(rows()).toHaveLength(5);
    expect(screen.queryByTestId('setup-positions-new')).toBeNull();
  });

  it.each(['/region_mgr/sets', '/everyone/sets'])('sees %s with every write control absent', (path) => {
    mount(path);
    expect(screen.getByTestId('setup-positions-read-only')).toBeInTheDocument();
    expect(screen.getByTestId('position-page')).toBeInTheDocument();
    for (const id of [
      'position-set-remove',
      'position-set-add',
      'position-edit',
      'position-more',
      'position-suggestion-accept',
      'position-suggestion-decline',
    ]) {
      expect(screen.queryByTestId(id), id).toBeNull();
    }
  });

  it('on 全体成员 an app set is never called declared in project code: no suggestion read was made', () => {
    // An accepted app suggestion, as the writer would read it; the reader's hook made no read.
    data = served({
      positions: POSITIONS.map((p) => (p.name === 'everyone' ? { ...p, permissionSets: ['member_default', 'crm_export'] } : p)),
      suggestions: { state: 'idle' },
    });
    mount('/everyone/sets');
    const card = screen.getAllByTestId('position-set-card').find((el) => el.getAttribute('data-set') === 'crm_export')!;
    expect(card).toBeDefined();
    expect(card).not.toHaveTextContent(ZH['sets.state.declared']);
    expect(within(card).queryByTestId('position-set-state')).toBeNull();
    // The platform baseline set keeps its own line.
    const baseline = screen.getAllByTestId('position-set-card').find((el) => el.getAttribute('data-set') === 'member_default')!;
    expect(within(baseline).getByTestId('position-set-state')).toHaveTextContent(ZH['sets.state.platformEveryone']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN')],
    ['en', positionsCopy('en')],
  ])('an own position is not said to be changeable (%s)', (locale, copy) => {
    held.locale = locale;
    mount('/region_mgr/sets');
    const intro = screen.getByTestId('position-page-intro');
    expect(intro).toHaveTextContent(copy['page.intro.ownReadOnly']);
    expect(intro).not.toHaveTextContent(copy['page.intro.own']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN'), '谁担任由你决定'],
    ['en', positionsCopy('en'), 'you decide who holds it'],
  ])('an app or platform position does not say they decide who holds it (%s)', (locale, copy, clause) => {
    held.locale = locale;
    mount('/sales_rep/sets');
    const appIntro = screen.getByTestId('position-page-intro');
    expect(appIntro).not.toHaveTextContent(clause);
    for (const part of copy['page.intro.appReadOnly'].split('{app}')) expect(appIntro).toHaveTextContent(part.trim());
    cleanup();
    mount('/org_admin/sets');
    const platformIntro = screen.getByTestId('position-page-intro');
    expect(platformIntro).not.toHaveTextContent(clause);
    expect(platformIntro).toHaveTextContent(copy['page.intro.platformReadOnly']);
  });

  it.each([
    ['zh-CN', positionsCopy('zh-CN'), '管理成员'],
    ['en', positionsCopy('en'), 'managing members'],
  ])('the read-only line speaks of positions and permission sets, not members (%s)', (locale, copy, members) => {
    held.locale = locale;
    mount();
    const line = screen.getByTestId('setup-positions-read-only');
    expect(line).toHaveTextContent(copy['page.readOnly']);
    expect(line).not.toHaveTextContent(members);
  });

  it('the create address shows the list, no form', () => {
    mount('/new');
    expect(screen.getByTestId('setup-positions-list')).toBeInTheDocument();
    expect(screen.queryByTestId('position-form-dialog')).toBeNull();
  });
});

describe('the writer\'s intro (the control for the read-only cases above)', () => {
  it.each([
    ['/sales_rep/sets', '谁担任由你决定'],
    ['/org_admin/sets', '谁担任由你决定'],
  ])('%s says they decide who holds it', (path, clause) => {
    mount(path);
    expect(screen.getByTestId('position-page-intro')).toHaveTextContent(clause);
  });
});

describe('the copy', () => {
  it('every key has en and zh words', () => {
    const en = positionsCopy('en-US');
    const zh = positionsCopy('zh-CN');
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(value.trim(), `en ${key}`).not.toBe('');
      expect(zh[key as keyof typeof zh].trim(), `zh ${key}`).not.toBe('');
    }
  });

  it('an English session reads the English words', () => {
    held.locale = 'en-US';
    mount();
    expect(screen.getByTestId('setup-positions-search')).toHaveAttribute('placeholder', positionsCopy('en-US')['list.search']);
  });
});
