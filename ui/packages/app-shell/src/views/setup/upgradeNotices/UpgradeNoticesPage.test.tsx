// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41804 — the upgrade notices page: the fail-open notices at the
 * top, then each app's; every notice class says its sentence with its own
 * buttons; adopting a wider app value asks first, a narrower one does not;
 * 迁到新名字 asks once; 「保持我的设置」 stands on a keepable row's block
 * and asks first; only a metadata manager sees the notices. The banner
 * and the access-overview line link to the page.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const CRM = 'com.example.crm';

const state = vi.hoisted(() => ({
  canWrite: true,
  locale: 'zh-CN',
  answer: null as unknown,
  /** The findings read when it is not `ready` (`failed`, `forbidden`). */
  read: null as unknown,
  suggestions: { state: 'read', rows: [] } as unknown,
  objects: [] as unknown[],
}));
const refreshPositions = vi.hoisted(() => vi.fn(async () => undefined));
const run = vi.hoisted(() => vi.fn());
const keep = vi.hoisted(() => vi.fn());

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => state.locale,
}));
vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => state.canWrite }));
vi.mock('../../../layout/shellPageActionsSlot.js', () => ({ useShellSidebarExpandSlot: () => null, useShellPageActionsSlot: () => null }));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({
    items: type === 'object' ? state.objects : [],
  }),
}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => ({ get: vi.fn(async () => null) }) }));
vi.mock('../permission-sets/useSetupPermissionSets.js', () => ({
  useSetupPermissionSets: () => ({
    sets: [{ name: 'crm_sales_user', label: '销售用户', _packageId: CRM }, { name: 'crm_quote_user', label: '报价用户', _packageId: CRM }],
    packages: new Map([[CRM, { id: CRM, name: 'CRM', writable: true }]]),
    refresh: async () => undefined,
  }),
}));
vi.mock('../positions/useSetupPositions.js', () => ({
  // As the real hook: the suggestions are read only for a caller who may decide them.
  useSetupPositions: (opts: { canWrite: boolean }) => ({
    positions: [{ name: 'crm_sales_rep', label: '销售代表' }, { name: 'crm_account_rep', label: '客户代表' }, { name: 'everyone', label: '全体成员' }],
    suggestions: opts.canWrite ? state.suggestions : { state: 'idle' },
    refresh: refreshPositions,
  }),
}));

const ANSWER = {
  apps: [{ package: CRM, customizationPackage: `${CRM}.custom`, version: '4.1.0' }],
  planOnlyVendorAddedSets: [],
  findings: [
    { class: 'orphan_tightening_lost', type: 'position_extension', name: 'crm_sales_rep', package: CRM, renamedTo: 'crm_account_rep', requiresAcknowledgement: true },
    { class: 'in_force_wider_than_app', type: 'object_extension', name: 'crm_account', package: CRM, cell: 'sharingModel', value: 'public_read', appValue: 'private', requiresAcknowledgement: true },
    { class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user', package: CRM, reason: 'bad json', requiresAcknowledgement: false },
    { class: 'in_force_narrower_than_app', type: 'permission_extension', name: 'crm_sales_user', package: CRM, cell: 'objects.crm_lead.allowRead', value: false, appValue: true, requiresAcknowledgement: false },
    { class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', package: CRM, cell: 'objects.crm_account.allowExport', value: false, appValue: false, requiresAcknowledgement: false },
    { class: 'orphan_harmless', type: 'permission_extension', name: 'crm_old_set', package: CRM, requiresAcknowledgement: false },
    { class: 'vendor_added_set', type: 'position_extension', name: 'crm_sales_rep', package: CRM, set: 'crm_quote_user', requiresAcknowledgement: false },
  ],
};

vi.mock('./useUpgradeFindings.js', () => ({
  useUpgradeFindings: (enabled = true) => ({
    read: !enabled ? { state: 'off' } : state.read ?? { state: 'ready', answer: state.answer ?? ANSWER },
    refresh: async () => undefined,
  }),
}));
vi.mock('./upgradeNoticesWrites.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runNoticeAction: run,
  keepRow: keep,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { UpgradeNoticesPage } from './UpgradeNoticesPage.js';
import { UpgradeNoticeBanner, UpgradeNoticeLink } from './UpgradeNoticeBanner.js';
import { readFindingsAnswer } from './upgradeNoticesModel.js';
import { loadSetupAccessCatalogue } from '@object-ui/i18n/namespaces/setup-access';
import { i18nWithServedMessages, installServedBundle, loadServedVocabulary, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';

// The cell and value words are the served catalog's (objectstack#42617), installed
// before each test: an instance installed once is not what later tests render with.
let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
  // The page's words, resident before the first draw (objectstack#44832).
  await Promise.all([loadSetupAccessCatalogue('zh-Hans'), loadSetupAccessCatalogue('en')]);
});
beforeEach(() => {
  installServedBundle(tables, 'zh-CN');
});

const draw = () => render(<MemoryRouter><UpgradeNoticesPage /></MemoryRouter>);

beforeEach(() => {
  state.canWrite = true;
  state.locale = 'zh-CN';
  state.answer = null;
  state.read = null;
  state.suggestions = { state: 'read', rows: [] };
  state.objects = [{ name: 'crm_account', label: '客户', fields: { name: { label: '名称' } } }, { name: 'crm_lead', label: '线索' }];
  run.mockResolvedValue({ kind: 'done' });
  keep.mockResolvedValue({ kind: 'done' });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('[#41804] the notices page', () => {
  it('lists the fail-open notices first, then the app\'s, each class with its sentence and buttons', () => {
    draw();
    const attention = screen.getByTestId('upgrade-notices-attention');
    expect(within(attention).getByText('需要处理')).toBeInTheDocument();
    const top = within(attention).getAllByTestId('upgrade-notice');
    expect(top.map((n) => n.dataset.class)).toEqual(['orphan_tightening_lost', 'in_force_wider_than_app', 'unreadable']);
    // S34: lost tightening on a renamed position — move, or clean up.
    expect(top[0]).toHaveTextContent('这处收紧在新版本里不再生效，请重新设置');
    expect(within(top[0]!).getByTestId('upgrade-notice-moveToNewName')).toHaveTextContent('迁到新名字');
    expect(within(top[0]!).getByTestId('upgrade-notice-cleanup')).toBeInTheDocument();
    // S8.
    expect(top[1]).toHaveTextContent('「客户」的默认可见范围：应用 4.1.0 的默认是「仅负责人」。你的设置是「所有人可查看」，仍在生效，比应用默认更宽。');
    expect(within(top[1]!).getByTestId('upgrade-notice-adopt')).toHaveTextContent('采用应用默认');

    const app = screen.getByTestId('upgrade-notices-app');
    expect(app).toHaveTextContent('CRM 4.1.0');
    const rest = within(app).getAllByTestId('upgrade-notice');
    expect(rest.map((n) => n.dataset.class)).toEqual(['in_force_narrower_than_app', 'equal_to_app', 'orphan_harmless', 'vendor_added_set']);
    // An unreadable adjustment closes its whole set: it needs attention, and says so.
    expect(within(top[2]!).getByTestId('upgrade-notice-deleteAdjustment')).toHaveTextContent('删除这份调整');
    expect(top[2]).toHaveTextContent('不授予任何权限');
    expect(rest[1]).toHaveTextContent('与应用默认相同，可以清理');
    expect(rest[2]).toHaveTextContent('这处调整不再起作用');
    // S32 is information: no button.
    expect(rest[3]).toHaveTextContent('应用给「销售代表」新增了权限集「报价用户」，已生效。');
    expect(within(rest[3]!).queryByRole('button')).toBeNull();
  });

  it('「保持我的设置」 stands on a row whose every notice is about a value in force; it asks first, naming the version', async () => {
    draw();
    const rows = screen.getAllByTestId('upgrade-notice-row');
    expect(rows.map((r) => `${r.dataset.type}:${r.dataset.name}`)).toEqual([
      'position_extension:crm_sales_rep',
      'object_extension:crm_account',
      'permission_extension:crm_sales_user',
      // The same set's other notices, under its app.
      'permission_extension:crm_sales_user',
      'permission_extension:crm_old_set',
      'position_extension:crm_sales_rep',
    ]);
    // Only the object: the set has an unreadable notice, the position a lost tightening, the old set is gone.
    const keeps = screen.getAllByTestId('upgrade-notices-keep');
    expect(keeps).toHaveLength(1);
    expect(rows[1]).toContainElement(keeps[0]!);
    expect(keeps[0]).toHaveTextContent('保持我的设置');
    fireEvent.click(keeps[0]!);
    const dialog = await screen.findByTestId('upgrade-notices-confirm');
    expect(dialog).toHaveTextContent('保持「客户」的默认可见范围的设置？');
    expect(dialog).toHaveTextContent('1 处调整都按现在的样子保留，记为已对照应用 4.1.0 确认过');
    expect(dialog).toHaveTextContent('启动报告和下次升级计划照常列出');
    expect(keep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('upgrade-notices-confirm-ok'));
    await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
    expect(keep.mock.calls[0]![0]).toEqual({ type: 'object_extension', name: 'crm_account', package: CRM });
    expect(run).not.toHaveBeenCalled();
  });

  it('adopting a narrower app value writes at once; a wider one asks to confirm first', async () => {
    draw();
    fireEvent.click(within(screen.getAllByTestId('upgrade-notice')[1]!).getByTestId('upgrade-notice-adopt'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![1]).toBe('adopt');
    expect(run.mock.calls[0]![3]).toBe(false);

    const narrower = screen.getAllByTestId('upgrade-notice').find((n) => n.dataset.class === 'in_force_narrower_than_app')!;
    fireEvent.click(within(narrower).getByTestId('upgrade-notice-adopt'));
    const dialog = await screen.findByTestId('upgrade-notices-confirm');
    expect(dialog).toHaveTextContent('应用的值「允许」比你的设置「不允许」更宽');
    expect(run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('upgrade-notices-confirm-ok'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]![3]).toBe(true);
  });

  it('迁到新名字 asks once, naming the new name', async () => {
    draw();
    fireEvent.click(within(screen.getAllByTestId('upgrade-notice')[0]!).getByTestId('upgrade-notice-moveToNewName'));
    const dialog = await screen.findByTestId('upgrade-notices-confirm');
    expect(dialog).toHaveTextContent('把调整迁到「客户代表」？');
    fireEvent.click(screen.getByTestId('upgrade-notices-confirm-ok'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![1]).toBe('moveToNewName');
  });

  // objectstack#44321 — saving another cell stamps the whole row with the installed version.
  it('a tightening lost to a renamed field is listed on a row saved since, with 清理 and no 保持; cleaned, the notice is gone', async () => {
    const saved = { type: 'permission_extension', name: 'crm_sales_user', package: CRM, basedOn: '4.1.0' };
    const other = { ...saved, class: 'in_force_narrower_than_app', cell: 'objects.crm_lead.allowCreate', value: false, appValue: true, requiresAcknowledgement: false };
    state.answer = {
      ...ANSWER,
      findings: [{ ...saved, class: 'orphan_tightening_lost', cell: 'fields.crm_account.phone.editable', value: false, missing: 'crm_account.phone', requiresAcknowledgement: true }, other],
    };
    const page = draw();
    const notices = screen.getAllByTestId('upgrade-notice');
    expect(notices.map((n) => n.dataset.class)).toEqual(['orphan_tightening_lost']);
    expect(screen.getByTestId('upgrade-notices-attention')).toContainElement(notices[0]!);
    expect(notices[0]).toHaveTextContent('「客户.phone × 可编辑」：这处收紧在新版本里不再生效，请重新设置。');
    expect(screen.queryByTestId('upgrade-notices-keep')).toBeNull();
    fireEvent.click(within(notices[0]!).getByTestId('upgrade-notice-cleanup'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![1]).toBe('cleanup');
    state.answer = { ...ANSWER, findings: [other] };
    page.rerender(<MemoryRouter><UpgradeNoticesPage /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice')).toBeNull();
    expect(screen.getByTestId('upgrade-notices-empty')).toBeInTheDocument();
  });

  it('only a metadata manager sees the notices and their actions', () => {
    state.canWrite = false;
    draw();
    expect(screen.getByTestId('upgrade-notices-not-allowed')).toBeInTheDocument();
    expect(screen.queryByTestId('upgrade-notice')).toBeNull();
  });
});

describe('[#44584] what the page asks when the set door asks to confirm', () => {
  const FIELD = 'fields.crm_account.website.editable';
  const LOST = { class: 'orphan_tightening_lost', type: 'permission_extension', name: 'crm_sales_user', package: CRM, cell: FIELD, value: false, renamedTo: 'crm_account.web_site', requiresAcknowledgement: true };
  const DROPPED = { kind: 'field', target: 'crm_account.website', cell: 'editable', from: false };
  const asking = async (finding: Record<string, unknown>, action: string, widened: unknown[]) => {
    state.answer = { ...ANSWER, findings: [finding] };
    run.mockResolvedValueOnce({ kind: 'confirm', widened });
    draw();
    fireEvent.click(screen.getByTestId(`upgrade-notice-${action}`));
    return screen.findByTestId('upgrade-notices-confirm');
  };

  it.each([
    ['zh-CN', '清理这处调整？', '「销售用户」·「客户.website × 可编辑」：应用的新版本里已经没有它，这处调整不起作用。清理只删掉这条记录，没有人的权限会变化。'],
    ['en', 'Clean up this adjustment?', '“销售用户” · “客户.website × Editable”: the app’s new version no longer has it, so this adjustment does nothing. Cleaning up only deletes the entry, and nobody’s access changes.'],
  ])('%s: cleaning up a lost restriction says what is removed, never that people gain access, and runs the clean-up', async (locale, title, body) => {
    installServedBundle(tables, locale);
    state.locale = locale;
    const dialog = await asking(LOST, 'cleanup', [DROPPED]);
    expect(dialog).toHaveTextContent(title);
    expect(dialog).toHaveTextContent(body);
    expect(within(dialog).queryByTestId('upgrade-notices-confirm-widened')).toBeNull();
    fireEvent.click(screen.getByTestId('upgrade-notices-confirm-ok'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]![1]).toBe('cleanup');
    expect(run.mock.calls[1]![3]).toBe(true);
  });

  const account = (over: Record<string, unknown>) => [{ name: 'crm_account', label: '客户', ...over }];
  it.each([
    ['the served object has the field', account({ fields: { website: { label: '官网' } } })],
    ['the served object lists its fields as an array with it', account({ fields: [{ name: 'website' }] })],
    ['a disabled package holds the field', account({ fields: { name: {} }, _withheldFields: { website: { packageId: 'x' } } })],
    ['the object is served without its fields', account({})],
    ['the objects are not loaded', []],
  ])('cleaning up an orphan notice lists the cells the server names when %s', async (_name, objects) => {
    state.objects = objects;
    for (const cls of ['orphan_tightening_lost', 'orphan_harmless']) {
      const dialog = await asking({ ...LOST, class: cls }, 'cleanup', [DROPPED]);
      expect(dialog).toHaveTextContent('清理这处调整？');
      expect(dialog).toHaveTextContent('确认之后，持有人会比现在多出：');
      expect(dialog).not.toHaveTextContent('没有人的权限会变化');
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
      cleanup();
    }
  });

  it('a notice about a whole set says nobody\'s access changes only when the set is no longer served', async () => {
    const whole = { class: 'orphan_harmless', type: 'permission_extension', package: CRM, requiresAcknowledgement: false };
    expect(await asking({ ...whole, name: 'crm_old_set' }, 'cleanup', [DROPPED])).toHaveTextContent('没有人的权限会变化');
    cleanup();
    expect(await asking({ ...whole, name: 'crm_sales_user' }, 'cleanup', [DROPPED])).toHaveTextContent('确认之后，持有人会比现在多出：');
  });

  it.each([
    ['cleaning up an entry on a field the app still has', { ...LOST, class: 'equal_to_app', renamedTo: undefined, appValue: false }, 'cleanup', '清理这处调整？', '这份权限集给的权限不变。如果有人的另一份权限集允许下面这些，确认之后这个人就能做到：'],
    ['deleting an adjustment that cannot be read', { class: 'unreadable', type: 'permission_extension', name: 'crm_sales_user', package: CRM, reason: 'bad json', requiresAcknowledgement: false }, 'deleteAdjustment', '删除这份调整？', '确认之后，持有人会比现在多出：'],
    ['adopting a value the page did not know gives more', { ...LOST, class: 'in_force_wider_than_app', renamedTo: undefined, value: true, appValue: false }, 'adopt', '采用应用默认？', '确认之后，持有人会比现在多出：'],
  ])('%s still asks, and lists the cells that widen', async (_name, finding, action, title, body) => {
    const dialog = await asking(finding, action, [DROPPED, { kind: 'object', target: 'crm_lead', cell: 'allowDelete', from: false, to: true }]);
    expect(dialog).toHaveTextContent(title);
    expect(dialog).toHaveTextContent(body);
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['客户.website × 可编辑', '线索 × 删除']);
    fireEvent.click(screen.getByTestId('upgrade-notices-confirm-ok'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1]![1]).toBe(action);
  });
});

describe('[#41804] where the administrator already is', () => {
  it('a set\'s banner counts its notices and links to the page; nothing when the findings are not read', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="permission_extension" name="crm_sales_user" enabled /></MemoryRouter>);
    expect(screen.getByTestId('upgrade-notice-banner')).toHaveTextContent('3 条提示');
    expect(screen.getByTestId('upgrade-notice-banner-link')).toHaveAttribute('href', '/apps/setup/component/security/upgrade-notices');
    cleanup();
    render(<MemoryRouter><UpgradeNoticeBanner type="permission_extension" name="crm_sales_user" enabled={false} /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-banner')).toBeNull();
  });

  it('an object\'s row in the access overview says how many notices it has', () => {
    const answer = readFindingsAnswer(ANSWER);
    render(<MemoryRouter><UpgradeNoticeLink answer={answer} type="object_extension" name="crm_account" /></MemoryRouter>);
    expect(screen.getByTestId('upgrade-notice-link')).toHaveTextContent('1 条升级提示');
    cleanup();
    render(<MemoryRouter><UpgradeNoticeLink answer={answer} type="object_extension" name="crm_lead" /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-link')).toBeNull();
  });
});

describe('[#41804] the position page banner', () => {
  it('a position with an open notice shows the position sentence, counted, and links to the page', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="crm_sales_rep" enabled /></MemoryRouter>);
    const banner = screen.getByTestId('upgrade-notice-banner');
    expect(banner).toHaveAttribute('data-name', 'crm_sales_rep');
    expect(banner).toHaveTextContent('应用升级碰到了这个岗位的调整：2 条提示。');
    expect(banner).not.toHaveTextContent('权限集');
    expect(screen.getByTestId('upgrade-notice-banner-link')).toHaveAttribute('href', '/apps/setup/component/security/upgrade-notices');
  });

  it('a position with no notice draws nothing', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="everyone" enabled /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-banner')).toBeNull();
  });

  // objectstack#44018 — the page of the old name is gone, so the new name's page says it.
  it.each([
    ['zh-CN', '应用升级时给这个岗位改了名，你在旧名字下做的收紧在这里没有生效。 查看升级提示'],
    ['en', 'The app’s upgrade renamed this position. The tightening you set under its old name is not in force here. Open upgrade notices'],
  ])('the page of the name a position was renamed to says its tightening is not in force there (%s)', (locale, text) => {
    state.locale = locale;
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="crm_account_rep" enabled /></MemoryRouter>);
    expect(screen.getByTestId('upgrade-notice-banner').textContent).toBe(text);
    expect(screen.getByTestId('upgrade-notice-banner-link')).toHaveAttribute('href', '/apps/setup/component/security/upgrade-notices');
  });

  it('a renamed position with a notice of its own says both', () => {
    state.answer = { ...ANSWER, findings: [...ANSWER.findings, { class: 'vendor_added_set', type: 'position_extension', name: 'crm_account_rep', package: CRM, set: 'crm_quote_user', requiresAcknowledgement: false }] };
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="crm_account_rep" enabled /></MemoryRouter>);
    expect(screen.getByTestId('upgrade-notice-banner').textContent).toBe(
      '应用升级时给这个岗位改了名，你在旧名字下做的收紧在这里没有生效。 应用升级碰到了这个岗位的调整：1 条提示。 查看升级提示',
    );
  });

  it('a renamed adjustment that took nothing away draws nothing on the new name\'s page, and a set of that name neither', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="permission_extension" name="crm_account_rep" enabled /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-banner')).toBeNull();
    cleanup();
    state.answer = { ...ANSWER, findings: [{ ...ANSWER.findings[0], class: 'orphan_harmless', requiresAcknowledgement: false }] };
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="crm_account_rep" enabled /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-banner')).toBeNull();
  });

  it('control: a permission set\'s banner still says the set sentence', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="permission_extension" name="crm_sales_user" enabled /></MemoryRouter>);
    expect(screen.getByTestId('upgrade-notice-banner')).toHaveTextContent('应用升级碰到了这个权限集的调整：3 条提示。');
  });

  it('a caller who cannot write draws nothing, even with notices on the position', () => {
    render(<MemoryRouter><UpgradeNoticeBanner type="position_extension" name="crm_sales_rep" enabled={false} /></MemoryRouter>);
    expect(screen.queryByTestId('upgrade-notice-banner')).toBeNull();
  });
});

describe('[#42617] a notice says its cell and values in the served catalog\'s words', () => {
  const cellNotice = (cell: string, extra: Record<string, unknown> = {}) => ({
    class: 'equal_to_app', type: 'permission_extension', name: 'crm_sales_user', package: CRM, cell, value: false, appValue: false, requiresAcknowledgement: false, ...extra,
  });
  const CELLS = {
    ...ANSWER,
    findings: [
      // The three operations the set page does not show: said by their raw names before.
      cellNotice('objects.crm_lead.allowRestoreOwnDeleted'),
      cellNotice('objects.crm_lead.manageRecycleBin'),
      cellNotice('objects.crm_lead.viewAllFields'),
      cellNotice('objects.crm_lead.allowRead', { class: 'in_force_narrower_than_app', appValue: true }),
      cellNotice('objects.crm_lead.readScope', { class: 'in_force_narrower_than_app', value: 'own', appValue: 'unit_and_below' }),
    ],
  };
  const text = () => screen.getByTestId('upgrade-notices-app').textContent ?? '';

  it('zh: every cell, operation and value in the served zh words; no raw key', () => {
    state.answer = CELLS;
    draw();
    expect(text()).toContain('「销售用户」·「线索 × 恢复自己删除的记录」');
    expect(text()).toContain('「线索 × 管理回收站」');
    expect(text()).toContain('「线索 × 查看全部字段」');
    expect(text()).toContain('「线索 × 读取」：应用的默认是「允许」。你的设置是「不允许」，仍在生效。');
    expect(text()).toContain('「线索 × 记录范围（看）」：应用的默认是「本部门及下级」。你的设置是「本人」');
    expect(text()).not.toMatch(/allowRestoreOwnDeleted|manageRecycleBin|viewAllFields|securityAccess/);
  });

  it('en: the served en words', async () => {
    installServedBundle(await loadServedVocabulary(), 'en');
    state.locale = 'en';
    state.answer = CELLS;
    draw();
    expect(text()).toContain('“销售用户” · “线索 × Restore own deleted”');
    expect(text()).toContain('线索 × Manage recycle bin');
    expect(text()).toContain('线索 × View all fields');
    expect(text()).toContain('“线索 × Read”: the app’s default is “Allowed”. Your setting is “Not allowed”, still in force.');
    expect(text()).toContain('the app’s default is “Department and below”. Your setting is “Own”');
  });

  it('no bundle loaded: a zh page says the English words, never a key', () => {
    i18nWithServedMessages('zh-CN');
    state.answer = CELLS;
    draw();
    expect(text()).toContain('「线索 × Restore own deleted」');
    expect(text()).toContain('「线索 × Read」：应用的默认是「Allowed」。你的设置是「Not allowed」');
    expect(text()).not.toMatch(/allowRestoreOwnDeleted|manageRecycleBin|viewAllFields|securityAccess/);
  });
});

describe('[#42698] the sets apps suggest for every member, waiting for an administrator', () => {
  const NONE = { apps: ANSWER.apps, planOnlyVendorAddedSets: [], findings: [] };
  const suggestion = (id: string, set: string, extra: Record<string, unknown> = {}) => ({
    id, package_id: CRM, permission_set_name: set, anchor: 'everyone', status: 'pending', ...extra,
  });
  const read = (...rows: unknown[]) => ({ state: 'read', rows });
  const rows = () => screen.queryAllByTestId('upgrade-notices-suggestion').map((r) => r.dataset.set);

  it('none waiting: the page is as it was, with and without upgrade notices', () => {
    // Decided ones, and one for guests, are not waiting here.
    state.suggestions = read(
      suggestion('a', 'crm_sales_user', { status: 'confirmed', deployment_decision: true }),
      suggestion('b', 'crm_quote_user', { status: 'dismissed' }),
      suggestion('c', 'crm_guest', { anchor: 'guest' }),
    );
    draw();
    expect(screen.queryByTestId('upgrade-notices-suggestions')).toBeNull();
    expect(screen.getAllByTestId('upgrade-notice').length).toBeGreaterThan(0);
    cleanup();
    state.answer = NONE;
    draw();
    expect(screen.queryByTestId('upgrade-notices-suggestions')).toBeNull();
    expect(screen.getByTestId('upgrade-notices-empty')).toHaveTextContent('没有升级提示');
  });

  it('one waiting: names the app and the set, leads to where it is decided, and the page never says there is nothing', () => {
    state.answer = NONE;
    state.suggestions = read(suggestion('a', 'crm_sales_user'));
    draw();
    const section = screen.getByTestId('upgrade-notices-suggestions');
    expect(rows()).toEqual(['crm_sales_user']);
    expect(section).toHaveTextContent('岗位「全体成员」');
    expect(section).toHaveTextContent('销售用户');
    expect(section).toHaveTextContent('CRM 建议把它给所有成员。接受前不会生效。');
    expect(within(section).getByRole('link', { name: '去处理' })).toHaveAttribute(
      'href',
      '/apps/setup/component/security/access-directory/position/everyone/sets',
    );
    expect(screen.queryByTestId('upgrade-notices-empty')).toBeNull();
  });

  it('several waiting stand below the fail-open notices and above each app\'s, with one way in', () => {
    state.suggestions = read(suggestion('a', 'crm_sales_user'), suggestion('b', 'hr_self_service', { package_id: 'com.example.hr' }));
    draw();
    expect(rows()).toEqual(['crm_sales_user', 'hr_self_service']);
    // A set or an app with no label served is said by its name.
    expect(screen.getAllByTestId('upgrade-notices-suggestion')[1]).toHaveTextContent('hr_self_servicecom.example.hr 建议');
    expect(screen.getAllByTestId('upgrade-notices-suggestions-open')).toHaveLength(1);
    const order = [...document.querySelectorAll('section')].map((s) => s.dataset.testid);
    expect(order).toEqual(['upgrade-notices-attention', 'upgrade-notices-suggestions', 'upgrade-notices-app']);
  });

  it('a refused read says so with the server\'s sentence, offers another try, and keeps the upgrade notices', () => {
    state.suggestions = { state: 'refused', sentence: 'platform operator only' };
    draw();
    const refused = screen.getByTestId('upgrade-notices-suggestions-refused');
    expect(refused).toHaveTextContent('无法读取应用建议：platform operator only');
    expect(screen.getByTestId('upgrade-notices-attention')).toBeInTheDocument();
    expect(screen.getByTestId('upgrade-notices-app')).toBeInTheDocument();
    fireEvent.click(within(refused).getByRole('button', { name: '重试' }));
    expect(refreshPositions).toHaveBeenCalledTimes(1);
  });

  it('not read yet: the page waits instead of saying there is nothing', () => {
    state.answer = NONE;
    state.suggestions = { state: 'idle' };
    draw();
    expect(screen.queryByTestId('upgrade-notices-empty')).toBeNull();
    expect(screen.getByTestId('upgrade-notices-loading')).toBeInTheDocument();
  });

  it('findings that could not be read do not hide the suggestions', () => {
    state.read = { state: 'failed', message: 'boom' };
    state.suggestions = read(suggestion('a', 'crm_sales_user'));
    draw();
    expect(screen.getByTestId('upgrade-notices-failed')).toHaveTextContent('boom');
    expect(rows()).toEqual(['crm_sales_user']);
  });

  it('a caller who may not decide sees none of it', () => {
    state.suggestions = read(suggestion('a', 'crm_sales_user'));
    state.canWrite = false;
    draw();
    expect(screen.getByTestId('upgrade-notices-not-allowed')).toBeInTheDocument();
    expect(rows()).toEqual([]);
  });

  it('en', () => {
    installServedBundle(tables, 'en');
    state.locale = 'en';
    state.suggestions = read(suggestion('a', 'crm_sales_user'));
    draw();
    expect(within(screen.getByTestId('upgrade-notices-suggestions')).getByRole('link', { name: 'Review' })).toBeInTheDocument();
  });
});
