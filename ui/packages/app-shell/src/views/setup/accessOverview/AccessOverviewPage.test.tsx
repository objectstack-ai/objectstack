// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41282 — Setup's access overview draws the SERVER's answer
 * (`security.describeAccessOverview`) and decides nothing:
 *
 *  1. one row per object, its chips the positions the server lists for it
 *     (each with its people count), 另有 N 人 from the server's exception
 *     count, and the declared record default in the served access words;
 *  2. an object no position reads says 仅管理员, and the pill filters to it;
 *  3. what every member reads of the platform folds under 另有 N 个系统对象;
 *  4. a chip and 按岗位查看 open the position's 能做什么 tab with a crumb back;
 *  5. loading, failed (with a retry) and unserved (501) each say so, and the
 *     read-only admin sees the same page with one line saying so;
 *  6. the search narrows by object or app;
 *  7. (#41687) the explain picker groups as the table classifies: the apps by
 *     name, then 平台 with the system objects the table shows, then
 *     其他系统对象（N） with exactly the ones it folds; nothing is dropped.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { loadSetupAccessCatalogue } from '@object-ui/i18n/namespaces/setup-access';
import { accessOverviewCopy } from './accessOverviewCopy.js';
import { installServedBundle, loadServedVocabulary, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';
import { visibilityPairOf } from '../../defaultVisibilityChoices.js';
import { ShellSidebarExpandSlotContext } from '../../../layout/shellPageActionsSlot.js';
import { explainPickerGroups, isShownSystemRow as isShownSystemRowOf, type AccessOverviewAnswer, type AccessOverviewRow } from './accessOverviewModel.js';

const held = vi.hoisted(() => {
  const describe = vi.fn();
  const adapter = { getClient: () => ({ security: { describeAccessOverview: describe } }) };
  // The default visibility door (#41795), answered by a fake in each test.
  type DoorReply = { ok: boolean; status: number; json: () => Promise<unknown> };
  const door = vi.fn(async (_url: string, _init?: RequestInit): Promise<DoorReply> => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { objects: [] } }),
  }));
  return { describe, adapter, door, success: vi.fn(), objects: [] as Array<Record<string, unknown>>, locale: 'zh-CN', canWrite: true, permissions: ['studio.access', 'setup.access'] as string[], extraPositions: [] as Array<Record<string, unknown>> };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.door,
}));

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
const OBJECT_ITEMS = vi.hoisted(() => [
  { name: 'crm_account', label: '客户', sharingModel: 'private', _packageId: 'com.hotcrm' },
  { name: 'crm_contact', label: '联系人', sharingModel: 'public_read', _packageId: 'com.hotcrm' },
  { name: 'crm_quote', label: '报价', sharingModel: 'controlled_by_parent', _packageId: 'com.hotcrm' },
  { name: 'crm_target', label: '销售目标', _packageId: 'com.hotcrm' },
  { name: 'sys_attachment', label: '附件' },
  { name: 'sys_notification', label: '通知' },
  // #41795 — the default visibility scenarios (ADR-0168 S3 to S7).
  { name: 'crm_opportunity', label: '商机', sharingModel: 'public_read_write', _packageId: 'com.hotcrm' },
  {
    name: 'crm_opportunity_line_item',
    label: '商机明细',
    sharingModel: 'controlled_by_parent',
    _packageId: 'com.hotcrm',
    fields: { opportunity: { type: 'master_detail', reference: 'crm_opportunity' } },
  },
  { name: 'crm_price_book', label: '价目表', sharingModel: 'public_read_write', _packageId: 'com.hotcrm' },
  { name: 'showcase_contact', label: '联系人（Showcase）', sharingModel: 'private', _packageId: 'com.hotcrm' },
]);
// objectstack#41804 — the upgrade notices read is its own door; this suite does not serve it.
vi.mock('../upgradeNotices/useUpgradeFindings.js', () => ({
  useUpgradeFindings: () => ({ read: { state: 'off' }, refresh: async () => undefined }),
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: held.objects.length > 0 ? held.objects : OBJECT_ITEMS }) }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => held.adapter,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ systemPermissions: held.permissions }),
}));
vi.mock('sonner', () => ({ toast: { success: held.success, error: vi.fn() } }));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => held.canWrite }));
vi.mock('./ExplainAccessDialog.js', () => ({
  ExplainAccessDialog: ({ open, objects }: { open: boolean; objects: Array<{ name: string; label: string; app: string }> }) =>
    open ? (
      <ul data-testid="explain-panel">
        {objects.map((o) => (
          <li key={o.name} data-testid="explain-object">{`${o.app}/${o.label}`}</li>
        ))}
      </ul>
    ) : null,
}));
vi.mock('../positions/useSetupPositions.js', () => ({
  useSetupPositions: () => ({
    loading: false,
    error: null,
    positions: [
      { name: 'everyone', label: '全体成员' },
      { name: 'sales_rep', label: '销售代表' },
      { name: 'sales_manager', label: '销售经理' },
      { name: 'guest', label: '访客' },
      ...held.extraPositions,
    ],
    sets: [],
    setsByName: new Map(),
    packages: new Map([['com.hotcrm', { id: 'com.hotcrm', name: 'HotCRM', writable: false }]]),
    suggestions: { state: 'idle' },
    refresh: async () => {},
  }),
}));

import { AccessOverviewPage } from './AccessOverviewPage';

const ZH = accessOverviewCopy('zh-CN');

function answer(over: Partial<AccessOverviewAnswer> = {}): AccessOverviewAnswer {
  return {
    organizationId: 'org_a',
    positions: [
      { position: 'everyone', holderCount: 49 },
      { position: 'sales_manager', holderCount: 3 },
      { position: 'sales_rep', holderCount: 12 },
    ],
    objects: [
      { object: 'crm_account', positions: ['sales_manager', 'sales_rep'], exceptionHolderCount: 1 },
      { object: 'crm_contact', positions: ['everyone', 'sales_rep'], exceptionHolderCount: 0 },
      { object: 'crm_quote', positions: ['sales_rep'], exceptionHolderCount: 0 },
      { object: 'crm_target', positions: [], exceptionHolderCount: 0 },
      { object: 'sys_attachment', positions: ['everyone', 'sales_rep'], exceptionHolderCount: 0 },
      { object: 'sys_notification', positions: ['everyone'], exceptionHolderCount: 0 },
    ],
    ...over,
  };
}

function Where() {
  const loc = useLocation();
  return <div data-testid="where" data-path={loc.pathname} data-back={(loc.state as any)?.accessOverview?.label ?? ''} />;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/apps/setup/component/security/access-overview']}>
      <Routes>
        <Route path="/apps/setup/component/security/access-overview" element={<AccessOverviewPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

// The default-visibility words are the served catalog's (objectstack#44018), installed
// before each test: an instance installed once is not what later tests render with.
let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
  await Promise.all([loadSetupAccessCatalogue('zh-Hans'), loadSetupAccessCatalogue('en')]);
});

beforeEach(() => {
  installServedBundle(tables, 'zh-CN');
  held.door.mockReset();
  held.door.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { objects: [] } }) }));
  held.extraPositions = [];
  held.objects = [];
  held.describe.mockReset();
  held.canWrite = true;
  held.locale = 'zh-CN';
  held.permissions = ['studio.access', 'setup.access'];
});
afterEach(cleanup);

const row = (object: string) =>
  screen.getAllByTestId('access-overview-row').find((r) => r.getAttribute('data-object') === object)!;

describe('[#41282] 访问总览 draws the server answer', () => {
  it('rows: chips with counts, 另有 N 人, the declared default in the served words', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(screen.getByText(ZH.title)).toBeInTheDocument();
    const account = row('crm_account');
    expect(account).toHaveTextContent('客户');
    expect(account).toHaveTextContent('HotCRM');
    const chips = within(account).getAllByTestId('access-overview-chip');
    expect(chips.map((c) => c.textContent)).toEqual(['销售经理3', '销售代表12']);
    expect(within(account).getByTestId('access-overview-exceptions')).toHaveTextContent('另有 1 人（个人例外）');
    expect(within(account).getByTestId('access-overview-default')).toHaveTextContent('仅负责人');
    expect(within(row('crm_contact')).getByTestId('access-overview-default')).toHaveTextContent('所有人可查看');
    expect(within(row('crm_quote')).getByTestId('access-overview-default')).toHaveTextContent('跟随所属的主记录');
    // No exceptions: nothing said.
    expect(within(row('crm_contact')).queryByTestId('access-overview-exceptions')).toBeNull();
  });

  it('an object no position reads is 仅管理员, and the pill keeps only those', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(within(row('crm_target')).getByTestId('access-overview-admin-only')).toHaveTextContent(ZH['adminOnly.badge']);
    expect(screen.getByTestId('access-overview-filter-adminOnly')).toHaveTextContent('仅管理员 1');
    expect(screen.getByTestId('access-overview-filter-all')).toHaveTextContent('全部 5');
    fireEvent.click(screen.getByTestId('access-overview-filter-adminOnly'));
    expect(screen.getAllByTestId('access-overview-row').map((r) => r.getAttribute('data-object'))).toEqual(['crm_target']);
  });

  it('an unknown exception count asserts nothing: no 仅管理员, no fold claim, one line saying the counts are missing', async () => {
    held.describe.mockResolvedValue(answer({
      objects: [
        { object: 'crm_account', positions: ['sales_rep'], exceptionHolderCount: null },
        { object: 'crm_target', positions: [], exceptionHolderCount: null },
      ],
    }));
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(screen.getByTestId('access-overview-exceptions-unknown')).toHaveTextContent(ZH['exceptions.unknown']);
    expect(within(row('crm_target')).queryByTestId('access-overview-admin-only')).toBeNull();
    expect(within(row('crm_target')).getByTestId('access-overview-no-position-unknown')).toHaveTextContent(ZH['noPosition.unknown']);
    expect(screen.getByTestId('access-overview-filter-adminOnly')).toHaveTextContent('仅管理员 0');
    expect(within(row('crm_account')).queryByTestId('access-overview-exceptions')).toBeNull();
  });

  it('known counts draw no missing-counts line', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(screen.queryByTestId('access-overview-exceptions-unknown')).toBeNull();
  });

  it('what every member reads of the platform folds; a platform object another position reads is shown', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(row('sys_attachment')).toHaveTextContent(ZH['owd.platform']);
    expect(screen.getAllByTestId('access-overview-row').some((r) => r.getAttribute('data-object') === 'sys_notification')).toBe(false);
    const toggle = screen.getByTestId('access-overview-system-toggle');
    expect(toggle).toHaveTextContent('另有 1 个系统对象');
    fireEvent.click(toggle);
    expect(screen.getByTestId('access-overview-system-list')).toHaveTextContent('通知');
  });

  it('the search narrows by object or app, and finds a folded platform object', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    fireEvent.change(screen.getByTestId('access-overview-search'), { target: { value: '通知' } });
    expect(screen.getAllByTestId('access-overview-row').map((r) => r.getAttribute('data-object'))).toEqual(['sys_notification']);
    fireEvent.change(screen.getByTestId('access-overview-search'), { target: { value: 'hotcrm' } });
    expect(screen.getAllByTestId('access-overview-row')).toHaveLength(4);
    fireEvent.change(screen.getByTestId('access-overview-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('access-overview-no-match')).toHaveTextContent(ZH.noMatch);
  });

  it('a chip and 按岗位查看 open the position\'s 能做什么 tab, with a crumb back', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    const select = screen.getByTestId('access-overview-by-position') as HTMLSelectElement;
    // guest is not offered; counts are the server's.
    expect([...select.options].map((o) => o.textContent)).toEqual(['按岗位查看…', '全体成员 · 49 人', '销售代表 · 12 人', '销售经理 · 3 人']);
    fireEvent.click(within(row('crm_quote')).getByTestId('access-overview-chip'));
    const where = await screen.findByTestId('where');
    expect(where.getAttribute('data-path')).toBe('/apps/setup/component/security/access-directory/position/sales_rep/what');
    expect(where.getAttribute('data-back')).toBe(ZH.crumb);
  });

  it('loading, failed with a retry, unserved; explain opens the explain panel', async () => {
    let resolve!: (v: AccessOverviewAnswer) => void;
    held.describe.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    renderPage();
    expect(screen.getByTestId('access-overview-loading')).toBeInTheDocument();
    resolve(answer());
    await screen.findByTestId('access-overview-table');
    fireEvent.click(screen.getByTestId('access-overview-explain'));
    expect(screen.getByTestId('explain-panel')).toBeInTheDocument();
    cleanup();

    held.describe.mockRejectedValueOnce(new Error('store down')).mockResolvedValueOnce(answer());
    renderPage();
    const failed = await screen.findByTestId('access-overview-failed');
    expect(failed).toHaveTextContent('store down');
    fireEvent.click(within(failed).getByRole('button'));
    await screen.findByTestId('access-overview-table');
    cleanup();

    held.describe.mockRejectedValueOnce(Object.assign(new Error('nope'), { httpStatus: 501 }));
    renderPage();
    expect(await screen.findByTestId('access-overview-unserved')).toHaveTextContent(ZH.unserved);
  });

  it('the read-only admin sees the same page and one line saying so; no capability, no read', async () => {
    held.describe.mockResolvedValue(answer());
    held.canWrite = false;
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(screen.getByTestId('access-overview-read-only')).toHaveTextContent(ZH.readOnly);
    cleanup();

    held.permissions = ['setup.access'];
    held.describe.mockClear();
    renderPage();
    expect(screen.getByTestId('access-overview-not-allowed')).toBeInTheDocument();
    await waitFor(() => expect(held.describe).not.toHaveBeenCalled());
  });
});

describe('[#41583] the explain dialog, the position picker and the header', () => {
  it('the dialog is handed every object by its label under its app, never an API name', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    fireEvent.click(screen.getByTestId('access-overview-explain'));
    const offered = screen.getAllByTestId('explain-object').map((li) => li.textContent);
    expect(offered).toEqual(expect.arrayContaining(['HotCRM/客户', 'HotCRM/报价', '平台/附件', '其他系统对象（1）/通知']));
    expect(offered.join(' ')).not.toMatch(/crm_|sys_/);
  });

  it('two positions under one label say where each comes from in 按岗位查看', async () => {
    held.extraPositions = [
      { name: 'crm_sales_rep', label: '销售代表', _packageId: 'com.hotcrm' },
    ];
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    const select = screen.getByTestId('access-overview-by-position') as HTMLSelectElement;
    const texts = [...select.options].map((o) => o.textContent);
    expect(texts).toContain('销售代表（自建） · 12 人');
    expect(texts).toContain('销售代表（HotCRM 自带）');
    // A label only one position carries stays as it was.
    expect(texts).toContain('销售经理 · 3 人');
  });

  it('the sidebar-expand button sits on the title row, before the title', async () => {
    held.describe.mockResolvedValue(answer());
    render(
      <ShellSidebarExpandSlotContext.Provider value={() => <button type="button" data-testid="shell-sidebar-expand" />}>
        <MemoryRouter initialEntries={['/apps/setup/component/security/access-overview']}>
          <Routes>
            <Route path="/apps/setup/component/security/access-overview" element={<AccessOverviewPage />} />
          </Routes>
        </MemoryRouter>
      </ShellSidebarExpandSlotContext.Provider>,
    );
    await screen.findByTestId('access-overview-table');
    const expand = screen.getByTestId('shell-sidebar-expand');
    const title = screen.getByRole('heading', { name: ZH.title });
    const rowOfTitle = title.parentElement!.parentElement!;
    expect(rowOfTitle.contains(expand)).toBe(true);
    expect(expand.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('[#41687] the explain picker groups as the table classifies', () => {
  const r = (object: string, label: string, packageId: string | undefined, positions: string[], exceptions: number | null = 0): AccessOverviewRow => ({
    object,
    label,
    packageId,
    positions,
    exceptionHolderCount: exceptions,
    sharingModel: 'private',
    system: object.startsWith('sys_'),
    adminOnly: positions.length === 0 && exceptions === 0,
  });
  const ROWS = [
    r('sys_scim_user', 'SCIM User', undefined, ['everyone']),
    r('crm_quote', 'Quote', 'com.hotcrm', ['sales_rep']),
    r('sys_user', 'User', undefined, ['everyone', 'org_member']),
    r('todo_task', 'Task', 'com.alpha', ['everyone']),
    r('sys_audit_signing_key', 'Audit signing key', undefined, []),
    r('crm_account', 'Account', 'com.hotcrm', []),
    r('sys_grant', 'Grant', undefined, ['everyone'], 2),
    r('loose', 'Loose', undefined, ['everyone']),
    r('sys_jwks', 'JWKS', undefined, ['everyone'], null),
  ];
  const APPS: Record<string, string> = { 'com.hotcrm': 'HotCRM', 'com.alpha': 'Alpha' };
  const groups = explainPickerGroups(ROWS, (row) => APPS[row.packageId ?? ''] ?? '', '(none)');

  it('apps by name, each sorted by label; a row naming no app shares one group among them', () => {
    expect(groups.apps.map((g) => [g.app, g.rows.map((x) => x.object)])).toEqual([
      ['(none)', ['loose']],
      ['Alpha', ['todo_task']],
      ['HotCRM', ['crm_account', 'crm_quote']],
    ]);
  });

  it('平台 holds the system rows the table shows; the last group exactly the ones it folds', () => {
    expect(groups.platform.map((x) => x.object)).toEqual(['sys_grant', 'sys_user']);
    expect(groups.otherSystem.map((x) => x.object)).toEqual(['sys_audit_signing_key', 'sys_jwks', 'sys_scim_user']);
    const folded = ROWS.filter((x) => x.system && !isShownSystemRowOf(x)).map((x) => x.object).sort();
    expect(groups.otherSystem.map((x) => x.object).sort()).toEqual(folded);
  });

  it('every row lands in exactly one group: nothing is dropped', () => {
    const all = [...groups.apps.flatMap((g) => g.rows), ...groups.platform, ...groups.otherSystem].map((x) => x.object);
    expect(all.sort()).toEqual(ROWS.map((x) => x.object).sort());
  });

  it('the page hands the dialog the apps, then 平台, then 其他系统对象（N）, the last the table\'s folded list', async () => {
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    fireEvent.click(screen.getByTestId('access-overview-system-toggle'));
    const foldedText = screen.getByTestId('access-overview-system-list').textContent ?? '';
    fireEvent.click(screen.getByTestId('access-overview-explain'));
    const offered = screen.getAllByTestId('explain-object').map((li) => li.textContent ?? '');
    const groupOrder = offered.map((t) => t.split('/')[0]).filter((g, i, a) => a.indexOf(g) === i);
    expect(groupOrder).toEqual(['HotCRM', ZH['app.platform'], '其他系统对象（1）']);
    expect(offered.filter((t) => t.startsWith('其他系统对象'))).toEqual(['其他系统对象（1）/通知']);
    expect(foldedText).toContain('通知');
    expect(offered.filter((t) => t.startsWith(`${ZH['app.platform']}/`))).toEqual([`${ZH['app.platform']}/附件`]);
    expect(offered).toHaveLength(answer().objects.length);
  });

  it('zh-CN and en name the two platform groups', () => {
    expect(accessOverviewCopy('zh-CN')['app.otherSystem']).toBe('其他系统对象（{n}）');
    expect(accessOverviewCopy('en')['app.otherSystem']).toBe('Other system objects ({n})');
    expect(accessOverviewCopy('en')['app.platform']).toBe('Platform');
  });
});

describe('[#41795] who sees records by default, set through the default visibility door', () => {
  type Entry = {
    object: string;
    effective: string;
    appDefault: string;
    adjusted: boolean;
    adjustable: boolean;
    reason?: string;
  };
  const WIDTH = ['private', 'public_read', 'public_read_write'];
  const DOOR = '/api/v1/security/object-default-visibility';

  /** The door as #41794 answers it: the app's value judges a widening; `null` restores it with no confirmation. */
  const IMPACT = '/api/v1/security/access-impact';

  function fakeDoor(
    seed: Entry[],
    opts: { appDefaults?: Record<string, string>; failGet?: number; failPut?: number; impact?: unknown } = {},
  ) {
    const entries = new Map(seed.map((e) => [e.object, { ...e }]));
    const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
    held.door.mockImplementation(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      // objectstack#41802 — the access-impact read; unavailable unless a case serves an answer.
      if (url.startsWith(IMPACT)) {
        return opts.impact === undefined
          ? reply(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'no catalog' } })
          : reply(200, { success: true, data: opts.impact });
      }
      if (method === 'GET') {
        if (opts.failGet) {
          return reply(opts.failGet, {
            success: false,
            error: { code: 'PERMISSION_DENIED', message: 'Creating, changing or deleting an object extension requires the platform operator' },
          });
        }
        return reply(200, { success: true, data: { objects: [...entries.values()] } });
      }
      const object = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
      const body = JSON.parse(String(init?.body)) as { sharingModel: string | null; confirmWidening?: boolean };
      if (opts.failPut) return reply(opts.failPut, { success: false, error: { code: 'INTERNAL_ERROR', message: 'store down' } });
      const entry = entries.get(object)!;
      const app = opts.appDefaults?.[object] ?? entry.appDefault;
      const value = body.sharingModel === app ? null : body.sharingModel;
      if (value !== null && WIDTH.indexOf(value) > WIDTH.indexOf(app) && body.confirmWidening !== true) {
        return reply(400, {
          success: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: `Setting object '${object}' to '${value}' is wider than the app's default visibility. Send the request again with \`confirmWidening: true\`.`,
            details: { fields: [{ field: 'confirmWidening', code: 'required', message: 'a wider default visibility needs confirmation' }] },
          },
        });
      }
      const next = { ...entry, appDefault: app, effective: value ?? app, adjusted: value !== null };
      entries.set(object, next);
      return reply(200, { success: true, data: { ...next, reconciledRules: 0 } });
    });
  }

  const SEED: Entry[] = [
    { object: 'crm_opportunity', effective: 'public_read_write', appDefault: 'public_read_write', adjusted: false, adjustable: true },
    { object: 'crm_account', effective: 'public_read_write', appDefault: 'public_read_write', adjusted: false, adjustable: true },
    { object: 'showcase_contact', effective: 'private', appDefault: 'private', adjusted: false, adjustable: true },
    { object: 'crm_opportunity_line_item', effective: 'controlled_by_parent', appDefault: 'controlled_by_parent', adjusted: false, adjustable: false, reason: 'controlled_by_parent' },
    { object: 'crm_price_book', effective: 'public_read_write', appDefault: 'public_read_write', adjusted: false, adjustable: false, reason: 'no_owner_field' },
    { object: 'sys_attachment', effective: 'public_read_write', appDefault: 'public_read_write', adjusted: false, adjustable: false, reason: 'platform_object' },
  ];
  const phase2 = () => answer({
    objects: [
      { object: 'crm_opportunity', positions: ['sales_rep'], exceptionHolderCount: 0 },
      { object: 'crm_account', positions: ['sales_rep'], exceptionHolderCount: 0 },
      { object: 'showcase_contact', positions: ['everyone'], exceptionHolderCount: 0 },
      { object: 'crm_opportunity_line_item', positions: ['sales_rep'], exceptionHolderCount: 0 },
      { object: 'crm_price_book', positions: ['everyone'], exceptionHolderCount: 0 },
      { object: 'sys_attachment', positions: ['everyone', 'sales_rep'], exceptionHolderCount: 0 },
    ],
  });
  const cell = (object: string) => within(row(object)).getByTestId('access-overview-default');
  const puts = () =>
    held.door.mock.calls
      .filter(([, init]) => (init?.method ?? 'GET') === 'PUT')
      .map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) }));
  async function openPage() {
    held.describe.mockResolvedValue(phase2());
    renderPage();
    await screen.findByTestId('access-overview-table');
    await waitFor(() => expect(within(row('crm_opportunity')).getByTestId('access-overview-owd-edit')).toBeInTheDocument());
  }
  async function change(object: string, to: string) {
    fireEvent.click(within(row(object)).getByTestId('access-overview-owd-edit'));
    const dialog = await screen.findByTestId('owd-dialog');
    const { see, edit } = visibilityPairOf(to)!;
    for (const [side, audience] of [['owd-see-choice', see], ['owd-edit-choice', edit]] as const) {
      const choice = within(dialog).getAllByTestId(side).find((el) => el.getAttribute('data-value') === audience)!;
      fireEvent.click(within(choice).getByRole('radio'));
    }
    return dialog;
  }

  it('S3: 商机 → 仅负责人 is a tightening: no confirm, the detail tightens with it; marked 已调整 with the app default, no reload', async () => {
    fakeDoor(SEED);
    await openPage();
    const dialog = await change('crm_opportunity', 'private');
    const said = within(dialog).getByTestId('owd-consequence');
    expect(said.getAttribute('data-widening')).toBe('false');
    expect(said).toHaveTextContent('改成「仅负责人」后，成员只能看到自己负责的商机，以及共享给自己的。');
    expect(said).toHaveTextContent('商机明细跟随商机，一起收紧。');
    expect(said).not.toHaveTextContent(ZH['owd.change.external']);
    expect(within(dialog).queryByTestId('owd-confirm')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(screen.queryByTestId('owd-dialog')).toBeNull());
    expect(puts()).toEqual([{ url: `${DOOR}/crm_opportunity`, body: { sharingModel: 'private' } }]);
    expect(within(cell('crm_opportunity')).getByTestId('access-overview-owd-value')).toHaveTextContent('仅负责人');
    expect(within(cell('crm_opportunity')).getByTestId('access-overview-owd-adjusted')).toHaveTextContent('已调整');
    expect(within(cell('crm_opportunity')).getByTestId('access-overview-owd-app-default')).toHaveTextContent('应用默认：所有人可编辑');
    // The describe read was asked once: the mark came from the door's answer, not a reload.
    expect(held.describe).toHaveBeenCalledTimes(1);
  });

  it('S3 (g): restoring a tighter value widens, says so on its face, asks no confirm, and the mark goes away', async () => {
    fakeDoor([{ ...SEED[0]!, effective: 'private', adjusted: true }, ...SEED.slice(1)]);
    await openPage();
    const restore = within(cell('crm_opportunity')).getByTestId('access-overview-owd-restore');
    expect(restore.getAttribute('data-widens')).toBe('true');
    expect(restore).toHaveTextContent('恢复应用默认（成员会看到更多记录）');
    fireEvent.click(restore);
    await waitFor(() => expect(within(cell('crm_opportunity')).queryByTestId('access-overview-owd-adjusted')).toBeNull());
    expect(screen.queryByTestId('owd-dialog')).toBeNull();
    expect(puts()).toEqual([{ url: `${DOOR}/crm_opportunity`, body: { sharingModel: null } }]);
    expect(within(cell('crm_opportunity')).getByTestId('access-overview-owd-value')).toHaveTextContent('所有人可编辑');
    expect(within(cell('crm_opportunity')).queryByTestId('access-overview-owd-restore')).toBeNull();
  });

  it('[objectstack#42406] read → read/write names editing on the restore label and on the confirm, never seeing', async () => {
    fakeDoor([
      { ...SEED[0]!, effective: 'public_read', adjusted: true },
      { ...SEED[1]!, effective: 'public_read', adjusted: true },
      ...SEED.slice(2),
    ]);
    await openPage();
    const restore = within(cell('crm_opportunity')).getByTestId('access-overview-owd-restore');
    expect(restore.getAttribute('data-widens')).toBe('true');
    expect(restore).toHaveTextContent(/^恢复应用默认（更多成员能修改这些记录）$/);
    const dialog = await change('crm_account', 'public_read_write');
    const confirm = within(dialog).getByTestId('owd-confirm');
    expect(confirm).toHaveTextContent(/^我确认放宽：更多成员能修改这些记录$/);
    expect(dialog).not.toHaveTextContent('更多成员会看到这些记录');
  });

  it('[objectstack#42406] private → read/write still names seeing on the confirm', async () => {
    fakeDoor(SEED);
    await openPage();
    const dialog = await change('showcase_contact', 'public_read_write');
    expect(within(dialog).getByTestId('owd-confirm')).toHaveTextContent(/^我确认放宽：更多成员会看到这些记录$/);
  });

  it('S4: 客户 → 所有人可查看 is a tightening and saves without a confirm', async () => {
    fakeDoor(SEED);
    await openPage();
    const dialog = await change('crm_account', 'public_read');
    expect(within(dialog).getByTestId('owd-consequence')).toHaveTextContent(
      '改成「所有人可查看」后，成员仍能看到全部客户，但只能修改自己负责的，以及共享给自己可以修改的。',
    );
    expect(within(dialog).queryByTestId('owd-confirm')).toBeNull();
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(within(cell('crm_account')).getByTestId('access-overview-owd-adjusted')).toBeInTheDocument());
    expect(puts()).toEqual([{ url: `${DOOR}/crm_account`, body: { sharingModel: 'public_read' } }]);
  });

  it('S5: 联系人 → 所有人可查看 is a widening: the dialog says so, says external members and guests are unaffected, and saves only once confirmed', async () => {
    fakeDoor(SEED);
    await openPage();
    const dialog = await change('showcase_contact', 'public_read');
    const said = within(dialog).getByTestId('owd-consequence');
    expect(said.getAttribute('data-widening')).toBe('true');
    expect(said).toHaveTextContent('这是放宽。');
    expect(said).toHaveTextContent('放宽后，所有有「联系人（Showcase）」查看权限的成员都能看到全部记录，现在只有负责人和被共享的人能看到。');
    expect(said).toHaveTextContent('外部成员和访客不受这次放宽影响。');
    const save = within(dialog).getByTestId('owd-save');
    expect(save).toBeDisabled();
    expect(within(dialog).getByTestId('owd-confirm')).toHaveTextContent(/^我确认放宽：更多成员会看到这些记录$/);
    fireEvent.click(within(within(dialog).getByTestId('owd-confirm')).getByRole('checkbox'));
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByTestId('owd-dialog')).toBeNull());
    expect(puts()).toEqual([{
      url: `${DOOR}/showcase_contact`,
      body: {
        sharingModel: 'public_read', confirmWidening: true,
        changeNote: "Default visibility of 'showcase_contact' set to 'public_read' (wider than the app's 'private'), confirmed in Setup (Access overview).",
      },
    }]);
    // After S5, restoring tightens: no widening said on it.
    const restore = within(cell('showcase_contact')).getByTestId('access-overview-owd-restore');
    expect(restore.getAttribute('data-widens')).toBe('false');
    expect(restore).toHaveTextContent(/^恢复应用默认$/);
  });

  it.each([
    [
      'en',
      'This is a widening. After the widening, every member who can view "商机" sees all of its records, and those who can edit it edit all of them; today only their owners and the people they are shared with see them.',
      '商机明细 follow "商机" and widen with it.',
      'External members and guests are not affected by this widening.',
    ],
    [
      'zh-CN',
      '这是放宽。放宽后，所有有「商机」查看权限的成员都能看到全部记录，有修改权限的还能修改全部，现在只有负责人和被共享的人能看到。',
      '商机明细跟随商机，一起放宽。',
      '外部成员和访客不受这次放宽影响。',
    ],
  ])('[objectstack#43480] a widening in %s: its sentences stand apart as the language writes them', async (locale, ...paragraphs) => {
    installServedBundle(tables, locale);
    fakeDoor([{ ...SEED[0]!, effective: 'private', adjusted: true }, ...SEED.slice(1)]);
    await openPage();
    const dialog = await change('crm_opportunity', 'public_read_write');
    // `textContent`, not `toHaveTextContent`: the matcher folds white space.
    const said = [...within(dialog).getByTestId('owd-consequence').querySelectorAll('p')].map((p) => p.textContent);
    expect(said).toEqual(paragraphs);
  });

  it('the door\'s "confirmation required" answer becomes the confirm step; its sentence is never shown', async () => {
    // The app moved to private since the page read it: the door now judges public_read a widening.
    fakeDoor(SEED, { appDefaults: { crm_account: 'private' } });
    await openPage();
    const dialog = await change('crm_account', 'public_read');
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    const confirm = await within(dialog).findByTestId('owd-confirm');
    expect(within(dialog).getByTestId('owd-confirm-needed')).toHaveTextContent(ZH['owd.confirmNeeded']);
    expect(dialog).not.toHaveTextContent('confirmWidening');
    expect(dialog).not.toHaveTextContent('wider than the app');
    expect(within(dialog).queryByTestId('owd-failed')).toBeNull();
    fireEvent.click(within(confirm).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(screen.queryByTestId('owd-dialog')).toBeNull());
    expect(puts().map((p) => p.body)).toEqual([
      { sharingModel: 'public_read' },
      { sharingModel: 'public_read', confirmWidening: true, changeNote: "Default visibility of 'crm_account' set to 'public_read' (wider than the app's), confirmed in Setup (Access overview)." },
    ]);
  });

  it('a value wider than the app\'s but narrower than the current one: the note states the new value and the app\'s, never "widened"', async () => {
    // The app ships private; the customer opened it to everyone; now it goes back to read-only for everyone.
    fakeDoor([{ ...SEED[2]!, effective: 'public_read_write', adjusted: true }, ...SEED.filter((e) => e.object !== 'showcase_contact')]);
    await openPage();
    const dialog = await change('showcase_contact', 'public_read');
    // Wider than the app's `private` only: the confirm is judged against the app's value, and names seeing.
    expect(within(dialog).getByTestId('owd-confirm')).toHaveTextContent(/^我确认放宽：更多成员会看到这些记录$/);
    fireEvent.click(within(within(dialog).getByTestId('owd-confirm')).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(screen.queryByTestId('owd-dialog')).toBeNull());
    const [sent] = puts();
    expect(sent!.body).toEqual({
      sharingModel: 'public_read', confirmWidening: true,
      changeNote: "Default visibility of 'showcase_contact' set to 'public_read' (wider than the app's 'private'), confirmed in Setup (Access overview).",
    });
    expect(sent!.body.changeNote).not.toMatch(/widen/);
  });

  // [objectstack#43407] No layout in the test DOM: that Save is ON SCREEN was measured in Chromium, on the pull request.
  it('keeps its title, confirm step and buttons outside its one scrolling region, and opens on the first choice', async () => {
    fakeDoor(SEED, { appDefaults: { crm_account: 'private' } });
    await openPage();
    fireEvent.click(within(row('crm_account')).getByTestId('access-overview-owd-edit'));
    const dialog = await screen.findByTestId('owd-dialog');
    const body = within(dialog).getByTestId('owd-body');
    await waitFor(() => expect(within(dialog).getAllByRole('radio')[0]).toHaveFocus());
    expect(dialog).toHaveClass('flex', 'flex-col', 'max-h-[90vh]');
    expect(dialog).not.toHaveClass('overflow-y-auto');
    expect(body).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto');
    expect(within(dialog).getByRole('region', { name: dialog.querySelector('h2')!.textContent! })).toBe(body);
    act(() => body.focus());
    expect(body).toHaveFocus();

    fireEvent.click(within(within(dialog).getAllByTestId('owd-edit-choice')[0]!).getByRole('radio'));
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await within(dialog).findByTestId('owd-confirm');
    for (const id of ['owd-consequence', 'owd-impact']) {
      expect(body).toContainElement(within(dialog).getByTestId(id));
    }
    expect(body).not.toContainElement(within(dialog).getByRole('heading', { level: 2 }));
    for (const id of ['owd-confirm-needed', 'owd-confirm', 'owd-cancel', 'owd-save']) {
      expect(body).not.toContainElement(within(dialog).getByTestId(id));
    }
  });

  it('two questions, owner first; who can edit offers nothing wider than who can see, and comes down with it', async () => {
    fakeDoor(SEED);
    await openPage();
    const dialog = await change('crm_account', 'public_read_write');
    const choices = (side: 'see' | 'edit') => within(dialog).getAllByTestId(`owd-${side}-choice`).map((el) => {
      const radio = within(el).getByRole('radio') as HTMLInputElement;
      return `${el.getAttribute('data-value')}${radio.checked ? ' *' : ''}${radio.disabled ? ' off' : ''}`;
    });
    expect(within(dialog).getByRole('radiogroup', { name: '谁能看' })).toBe(within(dialog).getByTestId('owd-see'));
    expect(within(dialog).getByRole('radiogroup', { name: '谁能改' })).toBe(within(dialog).getByTestId('owd-edit'));
    expect(within(dialog).getByTestId('owd-edit')).toHaveAccessibleDescription('「谁能改」不会超过「谁能看」，因为看不到的记录不能改。');
    expect(within(dialog).getByTestId('owd-notes')).toHaveTextContent('只有一家公司的话，不用管「本公司」，它等于所有人。');
    expect(choices('edit')).toEqual(['owner', 'company', 'everyone *']);

    fireEvent.click(within(within(dialog).getAllByTestId('owd-see-choice')[1]!).getByRole('radio'));
    expect(choices('see')).toEqual(['owner', 'company *', 'everyone']);
    expect(choices('edit')).toEqual(['owner', 'company *', 'everyone off']);
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(puts()).toEqual([{ url: `${DOOR}/crm_account`, body: { sharingModel: 'company_read_write' } }]));
    expect(within(cell('crm_account')).getByTestId('access-overview-owd-value')).toHaveTextContent('本公司可编辑');
  });

  it('a change that widens one side and tightens the other says so, and is confirmed', async () => {
    fakeDoor([{ ...SEED[0]!, effective: 'company_read_write', adjusted: true }, ...SEED.slice(1)]);
    await openPage();
    const dialog = await change('crm_opportunity', 'public_read');
    const said = within(dialog).getByTestId('owd-consequence');
    expect(said).toHaveTextContent('这次修改一边放宽，一边收紧。');
    expect(said).not.toHaveTextContent('这是放宽。');
    expect(within(dialog).getByTestId('owd-confirm')).toBeInTheDocument();
  });

  it('S6, S7 and a platform object take no picker and say why; 跟随「商机」 moves to the 商机 row', async () => {
    fakeDoor(SEED);
    await openPage();
    const reasonOf = (object: string) => within(cell(object)).getByTestId('access-overview-owd-reason');
    expect(reasonOf('crm_opportunity_line_item')).toHaveTextContent('跟随「商机」');
    expect(reasonOf('crm_price_book')).toHaveTextContent('这个对象的记录不按负责人区分，用权限集控制谁能用它');
    expect(reasonOf('sys_attachment')).toHaveTextContent('平台对象，不能修改');
    for (const object of ['crm_opportunity_line_item', 'crm_price_book', 'sys_attachment']) {
      expect(within(row(object)).queryByTestId('access-overview-owd-edit')).toBeNull();
    }
    fireEvent.change(screen.getByTestId('access-overview-search'), { target: { value: '明细' } });
    fireEvent.click(within(cell('crm_opportunity_line_item')).getByTestId('access-overview-owd-reason'));
    await waitFor(() => expect(row('crm_opportunity').getAttribute('data-focused')).toBe('true'));
    expect((screen.getByTestId('access-overview-search') as HTMLInputElement).value).toBe('');
  });

  it('a caller without metadata management sees the values and no picker, and the door is not asked', async () => {
    fakeDoor(SEED);
    held.canWrite = false;
    held.describe.mockResolvedValue(phase2());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(screen.getByTestId('access-overview-read-only')).toBeInTheDocument();
    expect(within(cell('crm_opportunity')).getByTestId('access-overview-owd-value')).toHaveTextContent('所有人可编辑');
    expect(within(cell('showcase_contact')).getByTestId('access-overview-owd-value')).toHaveTextContent('仅负责人');
    expect(screen.queryAllByTestId('access-overview-owd-edit')).toHaveLength(0);
    expect(screen.queryAllByTestId('access-overview-owd-restore')).toHaveLength(0);
    expect(held.door).not.toHaveBeenCalled();
  });

  it('a walled catalog refuses the read: one plain sentence, no picker, no error', async () => {
    fakeDoor(SEED, { failGet: 403 });
    held.describe.mockResolvedValue(phase2());
    renderPage();
    await screen.findByTestId('access-overview-table');
    expect(await screen.findByTestId('access-overview-owd-walled')).toHaveTextContent(ZH['owd.walled']);
    expect(screen.queryAllByTestId('access-overview-owd-edit')).toHaveLength(0);
    expect(screen.getByTestId('access-overview-page')).not.toHaveTextContent('platform operator');
    expect(screen.queryByTestId('access-overview-failed')).toBeNull();
  });

  it('R10: the page writes only the one key through the door, and a failed save sends nothing else', async () => {
    fakeDoor(SEED, { failPut: 500 });
    await openPage();
    const dialog = await change('crm_opportunity', 'private');
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    const failed = await within(dialog).findByTestId('owd-failed');
    expect(failed).toHaveTextContent('保存没有成功：store down');
    expect(within(dialog).getByTestId('owd-body')).toContainElement(failed);
    for (const [url, init] of held.door.mock.calls) {
      // The impact panel's read (objectstack#41802) is a POST that writes nothing.
      if (url.startsWith(IMPACT)) {
        expect(init?.method).toBe('POST');
        continue;
      }
      expect(url.startsWith(DOOR)).toBe(true);
      expect(['GET', 'PUT']).toContain(init?.method ?? 'GET');
      if (init?.method === 'PUT') {
        expect(Object.keys(JSON.parse(String(init.body))).every((k) => k === 'sharingModel' || k === 'confirmWidening')).toBe(true);
      }
    }
    expect(puts()).toHaveLength(1);
    expect(within(cell('crm_opportunity')).queryByTestId('access-overview-owd-adjusted')).toBeNull();
  });

  it('[#41802] the dialog lists who the proposed value changes, from the impact door, and saves when that door is down', async () => {
    fakeDoor(SEED, {
      impact: {
        change: { kind: 'sharing_model', target: 'crm_opportunity' },
        total: 1,
        counts: { holders: 2, unchanged: 1, unchangedStillAllowed: 0, changedStillAllowed: 0 },
        people: [
          {
            userId: 'u1', name: '李娜', changed: true,
            lost: { objects: [], fields: [], apps: [], systemPermissions: [], records: [{ object: 'crm_opportunity', from: 'public', to: 'private' }] },
            gained: { objects: [], fields: [], apps: [], systemPermissions: [], records: [] },
            remaining: [],
          },
        ],
        limit: 50, offset: 0, truncated: false, holdersComplete: true, notices: [], rowLevelRules: { permissionSets: [] },
      },
    });
    await openPage();
    const dialog = await change('crm_opportunity', 'private');
    // The proposal is sent as the door takes it, unsaved.
    const asked = held.door.mock.calls.filter(([url]) => String(url).startsWith(IMPACT));
    expect(asked.length).toBeGreaterThan(0);
    expect(JSON.parse(String(asked.at(-1)![1]!.body))).toEqual({
      sharingModel: { object: 'crm_opportunity', sharingModel: 'private' }, limit: 50, offset: 0,
    });
    const person = await within(dialog).findByTestId('access-impact-person');
    expect(person).toHaveTextContent('李娜 —— 默认看到的商机从「全部可看可改」变为「自己负责的」。');
    expect(within(dialog).getByTestId('access-impact-unchanged')).toHaveTextContent('1 人没有变化。');

    // The impact door unavailable: the dialog says so and still saves.
    cleanup();
    held.door.mockReset();
    fakeDoor(SEED);
    await openPage();
    const again = await change('crm_opportunity', 'private');
    expect(await within(again).findByText('没能算出会影响到谁。仍可以保存，上面的说明照旧有效。')).toBeInTheDocument();
    fireEvent.click(within(again).getByTestId('owd-save'));
    await waitFor(() => expect(puts()).toEqual([{ url: `${DOOR}/crm_opportunity`, body: { sharingModel: 'private' } }]));
  });
});

describe('[#44018] two objects under one label', () => {
  const entry = { effective: 'private', appDefault: 'private', adjusted: false, adjustable: true };
  const opened = { effective: 'public_read', appDefault: 'private', adjusted: true, adjustable: true };
  const serve = (entries: Array<Record<string, unknown>>) => held.door.mockImplementation(async (_url: string, init?: RequestInit) => ({
    ok: true, status: 200,
    json: async () => ({
      success: true,
      data: (init?.method ?? 'GET') === 'GET' ? { objects: entries } : { object: 'crm_contact', ...((JSON.parse(String(init?.body)) as { sharingModel: unknown }).sharingModel === null ? entry : opened) },
    }),
  }));
  async function open() {
    held.objects = [
      { name: 'crm_contact', label: '联系人', _packageId: 'com.hotcrm' },
      { name: 'showcase_contact', label: '联系人', _packageId: 'com.showcase' },
      { name: 'crm_note', label: '备注', _packageId: 'com.hotcrm' },
      { name: 'crm_memo', label: '备注', _packageId: 'com.hotcrm' },
      { name: 'crm_account', label: '客户', _packageId: 'com.hotcrm' },
    ];
    held.describe.mockResolvedValue(answer({
      objects: held.objects.map((o) => ({ object: String(o.name), positions: ['sales_rep'], exceptionHolderCount: 0 })),
    }));
    renderPage();
    await screen.findByTestId('access-overview-table');
  }

  it('the picker adds the app\'s name, or the API name inside one app; a label of its own stays as it is', async () => {
    await open();
    fireEvent.click(screen.getByTestId('access-overview-explain'));
    expect(screen.getAllByTestId('explain-object').map((li) => li.textContent!.split('/')[1]).sort()).toEqual(
      ['备注（crm_memo）', '备注（crm_note）', '客户', '联系人（HotCRM）', '联系人（com.showcase）'].sort(),
    );
    // The table draws the app under the label, so the label stands alone there.
    expect(row('crm_contact').querySelector('td')!.textContent).toBe('联系人HotCRM');
  });

  it('the default visibility dialog, its saved message and the restored one name the app', async () => {
    serve([{ object: 'crm_contact', ...entry }]);
    await open();
    fireEvent.click(await within(row('crm_contact')).findByTestId('access-overview-owd-edit'));
    const dialog = await screen.findByTestId('owd-dialog');
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveTextContent('联系人（HotCRM） · 默认谁能看到记录');
    fireEvent.click(within(within(dialog).getAllByTestId('owd-see-choice').at(-1)!).getByRole('radio'));
    fireEvent.click(within(within(dialog).getByTestId('owd-confirm')).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByTestId('owd-save'));
    await waitFor(() => expect(held.success).toHaveBeenCalledWith('已保存，「联系人（HotCRM）」的默认可见范围是「所有人可查看」'));
    fireEvent.click(await within(row('crm_contact')).findByTestId('access-overview-owd-restore'));
    await waitFor(() => expect(held.success).toHaveBeenLastCalledWith('「联系人（HotCRM）」已恢复为应用默认：仅负责人'));
  });
});

describe('[#41802] a position the organization adjusted is marked where the overview names it', () => {
  it('the chip of a position whose served adjustment says so reads 已调整; the others do not', async () => {
    held.extraPositions = [
      { name: 'sales_rep', label: '销售代表', _adjustment: { status: 'adjusted', adjusted: true, addedSets: [], removedSets: ['crm_sales_user'], appPermissionSets: ['crm_sales_user'] } },
    ];
    held.describe.mockResolvedValue(answer());
    renderPage();
    await screen.findByTestId('access-overview-table');
    const chips = within(row('crm_account')).getAllByTestId('access-overview-chip');
    const rep = chips.find((c) => c.getAttribute('data-position') === 'sales_rep')!;
    const manager = chips.find((c) => c.getAttribute('data-position') === 'sales_manager')!;
    expect(within(rep).getByTestId('access-overview-chip-adjusted')).toHaveTextContent('已调整');
    expect(within(manager).queryByTestId('access-overview-chip-adjusted')).toBeNull();
  });
});
