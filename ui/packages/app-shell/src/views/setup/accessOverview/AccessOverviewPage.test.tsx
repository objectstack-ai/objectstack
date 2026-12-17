// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41282 — Setup's access overview draws the SERVER's answer
 * (`security.describeAccessOverview`) and decides nothing:
 *
 *  1. one row per object, its chips the positions the server lists for it
 *     (each with its people count), 另有 N 人 from the server's exception
 *     count, and the declared record default in the mockup's words;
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { accessOverviewCopy } from './accessOverviewCopy.js';
import { ShellSidebarExpandSlotContext } from '../../../layout/shellPageActionsSlot.js';
import { explainPickerGroups, isShownSystemRow as isShownSystemRowOf, type AccessOverviewAnswer, type AccessOverviewRow } from './accessOverviewModel.js';

const held = vi.hoisted(() => {
  const describe = vi.fn();
  const adapter = { getClient: () => ({ security: { describeAccessOverview: describe } }) };
  return { describe, adapter, canWrite: true, permissions: ['studio.access', 'setup.access'] as string[], extraPositions: [] as Array<Record<string, unknown>> };
});

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
const OBJECT_ITEMS = vi.hoisted(() => [
  { name: 'crm_account', label: '客户', sharingModel: 'private', _packageId: 'com.hotcrm' },
  { name: 'crm_contact', label: '联系人', sharingModel: 'public_read', _packageId: 'com.hotcrm' },
  { name: 'crm_quote', label: '报价', sharingModel: 'controlled_by_parent', _packageId: 'com.hotcrm' },
  { name: 'crm_target', label: '销售目标', _packageId: 'com.hotcrm' },
  { name: 'sys_attachment', label: '附件' },
  { name: 'sys_notification', label: '通知' },
]);
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: OBJECT_ITEMS }) }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => held.adapter,
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ systemPermissions: held.permissions }),
}));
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

beforeEach(() => {
  held.extraPositions = [];
  held.describe.mockReset();
  held.canWrite = true;
  held.permissions = ['studio.access', 'setup.access'];
});
afterEach(cleanup);

const row = (object: string) =>
  screen.getAllByTestId('access-overview-row').find((r) => r.getAttribute('data-object') === object)!;

describe('[#41282] 访问总览 draws the server answer', () => {
  it('rows: chips with counts, 另有 N 人, the declared default in the mockup words', async () => {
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
    expect(within(account).getByTestId('access-overview-default')).toHaveTextContent('只有负责人能看');
    expect(within(row('crm_contact')).getByTestId('access-overview-default')).toHaveTextContent('所有人能看');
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
