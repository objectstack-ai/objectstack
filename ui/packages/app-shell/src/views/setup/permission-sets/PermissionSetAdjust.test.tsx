// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41801 — adjusting an installed app's set on Setup's page and
 * list, over a served catalog (data hook stubbed, the door a spy): the saved
 * marks and header from the served cells (R1); who gets 「调整」 (S37); each
 * tab in 「调整」 mode (R12 scopes, 添加对象 and S17, read-only rules); the save
 * (dry run, S15 dialog, widening confirm S18/S39, a missed confirm, a refusal
 * at its cell); 全部恢复 and the change log (S42). objectstack#42274 — the
 * scope selects read discovery's `capabilities.hierarchyScopes` through the
 * shell's adapter (R12, fail-closed).
 *
 * objectstack#41802 — the save and 全部恢复 dialogs mount the shared impact
 * panel, fed with the set as the save would send it, unsaved (the access-impact
 * door a fetch double, down unless a case serves it): the save dialog asks about
 * the edited set, whole; S24 names the other set in both directions; S26 says
 * the sharing-rule sentence; R11 says the S39 sentence once, whichever door flags
 * an external-member holder; 全部恢复 asks about the app's own set; with the door
 * unavailable both dialogs still save.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/identity';
import '@objectstack/spec/security';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdapterCtx } from '@object-ui/react';
import { toast } from 'sonner';
import type { SetupPermissionSetsData } from './useSetupPermissionSets.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';
import type { PackageFacts, ServedPosition } from '../positions/positionsModel.js';
import { permissionSetsCopy } from './permissionSetsCopy.js';
import { installServedBundle, loadServedVocabulary, servedWords, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';
import type { AccessImpactAnswer, AccessImpactPerson } from '@objectstack/spec/security';

const held = vi.hoisted(() => ({ canWrite: true, locale: 'zh-CN', fetch: vi.fn() }));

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
            { name: 'crm_account', label: '客户', fields: { name: { label: '名称' }, region: { label: '区域' } } },
            { name: 'crm_lead', label: '线索', fields: { source: { label: '来源' } } },
            { name: 'showcase_project', label: '项目', fields: { budget: { label: '预算' } } },
            { name: 'sys_user', label: '用户' },
          ]
        : type === 'app'
          ? [{ name: 'crm', label: '客户管理' }]
          : [],
  }),
}));
const client = vi.hoisted(() => ({ history: vi.fn(), diff: vi.fn() }));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../item-tools/historyActors.js', () => ({
  useHistoryActorNames: () => new Map([['u1', { kind: 'resolved', name: '张伟' }], ['u2', { kind: 'resolved', name: '李娜' }]]),
}));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: vi.fn(), dialog: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
// objectstack#41802 — the save dialogs ask the access-impact door; serve it from a double, never a socket.
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
}));
vi.mock('../../metadata-admin/permission-set-clone.js', () => ({ clonePermissionSet: vi.fn() }));
const writes = vi.hoisted(() => ({ readSetForWrite: vi.fn(), writeSetLive: vi.fn(), deleteSet: vi.fn() }));
vi.mock('./permissionSetWrites.js', () => writes);
const door = vi.hoisted(() => ({ submitAdjustment: vi.fn() }));
vi.mock('./permissionSetAdjustmentWrites.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitAdjustment: door.submitAdjustment,
}));

const CRM = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const ORG = 'com.objectstack.organization-customization';
const PACKAGES = new Map<string, PackageFacts>([
  [CRM, { id: CRM, name: 'CRM', writable: false }],
  [ORG, { id: ORG, name: '组织定制', writable: true }],
]);

const APP_OBJECTS = {
  crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true, readScope: 'own' },
  crm_lead: { allowRead: true },
};
/** CRM's sales set after S15: `crm_account × 导出` turned off by the organization. */
const SALES: ServedPermissionSetUsage = {
  name: 'crm_sales_user', label: 'CRM 销售用户', _packageId: CRM,
  objects: APP_OBJECTS, systemPermissions: ['crm.forecast'], tabPermissions: { crm: 'visible' },
  rowLevelSecurity: [{ name: 'own_region', object: 'crm_account', operation: 'select', using: 'region == current_user.region' }],
  _usedByPositions: ['sales_rep', 'sales_mgr', 'finance_approver'], _holderCount: 18, _directHolderCount: 0,
  _adjustment: {
    status: 'adjusted', adjusted: true, packageId: PAIR,
    composed: {
      objects: { ...APP_OBJECTS, crm_account: { ...APP_OBJECTS.crm_account, allowExport: false } },
      systemPermissions: ['crm.forecast'], tabPermissions: { crm: 'visible' },
    },
    cells: [
      { kind: 'object', target: 'crm_account', cell: 'allowRead', source: 'app', value: true },
      { kind: 'object', target: 'crm_account', cell: 'allowExport', source: 'adjusted', value: false, appValue: true },
      { kind: 'systemPermission', target: 'crm.forecast', source: 'app', value: true },
      { kind: 'tab', target: 'crm', source: 'app', value: 'visible' },
    ],
  },
};
const SETS: ServedPermissionSetUsage[] = [
  SALES,
  { name: 'own_set', label: '自建', _packageId: ORG, objects: { crm_lead: { allowRead: true } }, _usedByPositions: [], _holderCount: 0 },
  { name: 'position_sales_rep_extra', label: '销售代表 · 补充权限', _packageId: ORG, objects: { crm_lead: { allowEdit: true } }, _usedByPositions: ['sales_rep'], _holderCount: 5 },
  { name: 'platform_admin', label: '平台管理', _packageId: 'com.objectstack.identity', systemPermissions: ['manage_users'], _usedByPositions: [], _holderCount: 1 },
];
const POSITIONS: ServedPosition[] = [
  { name: 'sales_rep', label: '销售代表', _packageId: CRM, _holderCount: 10, _adjustment: { status: 'adjusted', adjusted: true, addedSets: [{ name: 'position_sales_rep_extra', package: ORG }], removedSets: [], appPermissionSets: ['crm_sales_user'] } },
  { name: 'sales_mgr', label: '销售经理', _packageId: CRM, _holderCount: 5 },
  { name: 'finance_approver', label: '财务审批人', _packageId: CRM, _holderCount: 3 },
  { name: 'showcase_client_portal_user', label: '客户门户用户', _holderCount: 7 },
];

let data: SetupPermissionSetsData;
const refresh = vi.fn(async () => {});
vi.mock('./useSetupPermissionSets.js', () => ({ useSetupPermissionSets: () => data }));

function served(over: Partial<SetupPermissionSetsData> = {}): SetupPermissionSetsData {
  return {
    loading: false, error: null, sets: SETS, positions: POSITIONS, packages: PACKAGES, declaredCapabilities: [], refresh,
    positionsByName: new Map(POSITIONS.map((p) => [p.name, p])),
    capabilities: [{ name: 'crm.forecast', label: '销售预测', _packageId: CRM }, { name: 'crm.export_all', label: '全部导出', _packageId: CRM }],
    ...over,
  };
}

import { SetupPermissionSetsPage } from './SetupPermissionSetsPage';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/permission';
const ZH = permissionSetsCopy('zh-CN');
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));

function mount(path = '') {
  return render(
    <MemoryRouter initialEntries={[`${BASE}${path}`]}>
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const rowOf = (object: string) =>
  screen.getAllByTestId('permission-set-object-row').find((r) => r.getAttribute('data-object') === object)!;
const flagOf = (object: string, flag: string) => within(rowOf(object)).getByTestId(`permission-set-flag-${flag}`);
const HOLDERS = { anchors: [], guestDoorRequested: false, externalMembers: { held: false, positions: [] }, delegatedAdmins: { assignable: false, scopes: [] } };
const savedAnswer = (over: Record<string, unknown> = {}) =>
  ({ kind: 'saved', outcome: 'saved', cells: [], widened: [], holders: HOLDERS, dryRun: true, ...over });

const empty = { objects: [], fields: [], apps: [], systemPermissions: [], records: [] };
const person = (over: Partial<AccessImpactPerson> & { userId: string; name: string }): AccessImpactPerson => ({
  changed: true, lost: empty, gained: empty, remaining: [], ...over,
});
const answer = (over: Partial<AccessImpactAnswer> = {}): AccessImpactAnswer => ({
  change: { kind: 'permission_set', target: 'crm_sales_user', package: CRM },
  total: 0, counts: { holders: 18, unchanged: 18, unchangedStillAllowed: 0, changedStillAllowed: 0 }, people: [],
  limit: 50, offset: 0, truncated: false, holdersComplete: true, notices: [], rowLevelRules: { permissionSets: [] },
  ...over,
});
const answering = (a: AccessImpactAnswer) =>
  held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: a }), { status: 200 }));
const doorDown = () => held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: false }), { status: 503 }));
const impactBodies = () =>
  held.fetch.mock.calls
    .filter(([url]) => String(url).endsWith('/security/access-impact'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
const lines = (dialog: HTMLElement) => within(dialog).getAllByTestId('access-impact-person').map((li) => li.textContent);

// The operation, scope and app words are the served catalog's (objectstack#42617).
let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
});

beforeEach(() => {
  held.canWrite = true;
  held.locale = 'zh-CN';
  installServedBundle(tables, 'zh-CN');
  data = served();
  held.fetch.mockReset();
  doorDown();
  door.submitAdjustment.mockReset();
  refresh.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.warning).mockClear();
  client.history.mockReset();
  client.diff.mockReset();
});
afterEach(cleanup);

describe('[#41801] the saved adjustment is shown from the served cells', () => {
  it('the list says 「已调整 1 项」 and 「仅此岗位使用」', () => {
    mount();
    const rows = screen.getAllByTestId('setup-permission-set-row');
    const sales = rows.find((r) => r.getAttribute('data-set') === 'crm_sales_user')!;
    expect(within(sales).getByTestId('permission-set-list-adjusted')).toHaveTextContent(fill(ZH['list.adjusted'], { n: 1 }));
    const extra = rows.find((r) => r.getAttribute('data-set') === 'position_sales_rep_extra')!;
    expect(within(extra).getByTestId('permission-set-list-position-only')).toHaveTextContent(ZH['list.positionOnly']);
    const own = rows.find((r) => r.getAttribute('data-set') === 'own_set')!;
    expect(within(own).queryByTestId('permission-set-list-position-only')).toBeNull();
    expect(within(own).queryByTestId('permission-set-list-adjusted')).toBeNull();
  });

  it('the page draws the set in force, marks the changed cell, and says 「已调整 1 处 · 对照应用默认 · 全部恢复」', () => {
    mount('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-adjusted-badge')).toHaveTextContent(fill(ZH['list.adjusted'], { n: 1 }));
    const header = screen.getByTestId('permission-set-adjusted-header');
    expect(header).toHaveTextContent(fill(ZH['adj.header'], { count: 1 }));
    expect(header).toHaveTextContent(ZH['adj.compare.open']);
    expect(header).toHaveTextContent(ZH['adj.restoreAll.open']);
    expect(screen.getByTestId('permission-set-page-intro')).toHaveTextContent(fill(ZH['adj.intro'], { app: 'CRM', n: 1 }));
    // R1: the cell in force, not the app's item.
    expect(flagOf('crm_account', 'allowExport')).not.toBeChecked();
    const marked = flagOf('crm_account', 'allowExport').closest('[data-testid="permission-set-marked-cell"]')!;
    expect(marked).toHaveAttribute('title', '应用默认：允许');
    expect(marked).toHaveAttribute('data-adjusted', 'adjusted');
    expect(within(rowOf('crm_account')).getByTestId('permission-set-row-mark')).toHaveTextContent(ZH['adj.row.adjusted']);
    // Read-only until 调整: no restore buttons.
    expect(screen.queryByTestId('permission-set-cell-restore')).toBeNull();
  });

  it('对照应用默认 lists only the differing cells, in force beside the app default', () => {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-compare-open'));
    const rows = within(screen.getByTestId('permission-set-compare')).getAllByTestId('permission-set-compare-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('客户 × 导出');
    expect(rows[0]).toHaveTextContent('不允许');
    expect(rows[0]).toHaveTextContent(/允许$/);
  });
});

describe('[#41801 · S37] who is offered 「调整」', () => {
  it('a metadata author on an app\'s set', () => {
    mount('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-adjust')).toBeInTheDocument();
  });

  it('not a caller who may not author (a delegated admin), not the platform\'s set, not an own set', () => {
    held.canWrite = false;
    mount('/crm_sales_user/objects');
    expect(screen.queryByTestId('permission-set-adjust')).toBeNull();
    expect(screen.queryByTestId('permission-set-restore-all-open')).toBeNull();
    cleanup();
    held.canWrite = true;
    mount('/platform_admin/objects');
    expect(screen.queryByTestId('permission-set-adjust')).toBeNull();
    cleanup();
    mount('/own_set/objects');
    expect(screen.queryByTestId('permission-set-adjust')).toBeNull();
    expect(screen.queryByTestId('permission-set-tab-link-history')).toBeNull();
  });
});

describe('[#46589] an adjustment that cannot be applied: the set grants nothing, and the page draws nothing', () => {
  /** Delete was ticked on an object the app's set no longer lists; the server composes nothing. */
  const BROKEN: ServedPermissionSetUsage = {
    ...SALES,
    systemPermissions: ['crm.forecast', 'manage_users'],
    fields: { 'crm_account.region': { readable: true, editable: true } },
    _adjustment: { status: 'unreadable', adjusted: true, packageId: PAIR, reason: 'objects.crm_quote: allowDelete needs allowRead', cells: [] },
  };
  const ticks = () =>
    [...document.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"], [role="switch"]')]
      .filter((el) => (el as HTMLInputElement).checked === true || el.getAttribute('aria-checked') === 'true');

  beforeEach(() => {
    data = served({ sets: [BROKEN, ...SETS.slice(1)], declaredCapabilities: [{ name: 'manage_users', scope: 'platform' }] as never });
  });

  it.each([['an administrator', true], ['a reader', false]])('being read by %s, no tab shows a tick that is not in force', (_who, canWrite) => {
    held.canWrite = canWrite;
    mount('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-adjustment-unreadable')).toBeInTheDocument();
    expect(ticks()).toEqual([]);
    expect(screen.queryAllByTestId('permission-set-object-row')).toEqual([]);
    for (const tab of ['system', 'apps']) {
      fireEvent.click(screen.getByTestId(`permission-set-tab-link-${tab}`));
      expect(ticks()).toEqual([]);
    }
  });

  it('「调整」 starts from the app\'s set, so an edit saved there repairs the set', async () => {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    expect(flagOf('crm_account', 'allowRead')).toBeChecked();
    expect(flagOf('crm_account', 'allowExport')).toBeChecked();
    // Entering the mode is no edit of its own.
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
    door.submitAdjustment.mockResolvedValue(savedAnswer());
    fireEvent.click(flagOf('crm_account', 'allowExport'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
    await screen.findByTestId('permission-set-adjust-save');
    const [, edited] = door.submitAdjustment.mock.calls[0];
    expect(edited.objects.crm_account).toMatchObject({ allowRead: true, allowExport: false });
    expect(edited.systemPermissions).toEqual(['crm.forecast', 'manage_users']);
  });

  it('leaving 「调整」 without an edit draws nothing again; CONTROL: an adjustment that applies draws the set in force', () => {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(screen.getByTestId('permission-set-adjust-done'));
    expect(ticks()).toEqual([]);
    cleanup();
    data = served();
    mount('/crm_sales_user/objects');
    expect(flagOf('crm_account', 'allowRead')).toBeChecked();
    expect(flagOf('crm_account', 'allowExport')).not.toBeChecked();
  });
});

describe('[#41801] each tab in 「调整」 mode', () => {
  function adjust(path: string) {
    mount(path);
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
  }

  it('objects: the banner, a cell edit marks and restores, a row restores', () => {
    adjust('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-adjust-banner')).toHaveTextContent(fill(ZH['adj.banner'], { app: 'CRM' }));
    expect(screen.queryByTestId('permission-set-read-only-line')).toBeNull();
    fireEvent.click(flagOf('crm_account', 'allowEdit'));
    expect(flagOf('crm_account', 'allowEdit').closest('[data-testid="permission-set-marked-cell"]')).toHaveAttribute('title', '应用默认：允许');
    expect(screen.getByTestId('permission-set-save-bar')).toHaveTextContent(fill(ZH['save.dirty'], { count: 18 }));
    // The per-cell restore puts the app's value back.
    const editCell = flagOf('crm_account', 'allowEdit').closest('[data-testid="permission-set-marked-cell"]')!;
    fireEvent.click(within(editCell as HTMLElement).getByTestId('permission-set-cell-restore'));
    expect(flagOf('crm_account', 'allowEdit')).toBeChecked();
    // The row restore puts back the saved export cell too: nothing differs from the app, which still differs from in force.
    fireEvent.click(within(rowOf('crm_account')).getByTestId('permission-set-row-restore'));
    expect(flagOf('crm_account', 'allowExport')).toBeChecked();
    expect(within(rowOf('crm_account')).queryByTestId('permission-set-row-mark')).toBeNull();
  });

  it('objects: a scope the app sets offers no 「按对象默认」, and only enforced depths (R12)', () => {
    adjust('/crm_sales_user/objects');
    const select = within(rowOf('crm_account')).getByTestId('permission-set-read-scope') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['own', 'company', 'org']);
  });

  it('objects: 添加对象 searches by label, offers no platform object, and says the S17 hint', () => {
    adjust('/crm_sales_user/objects');
    expect(screen.getByTestId('permission-set-object-add-hint')).toHaveTextContent(ZH['adj.addHint']);
    fireEvent.click(screen.getByRole('combobox', { name: ZH['obj.add'] }));
    const offered = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent).join(' ');
    expect(offered).toContain('showcase_project');
    expect(offered).not.toContain('sys_user');
    fireEvent.change(screen.getByPlaceholderText(ZH['adj.addSearch']), { target: { value: '项目' } });
    const options = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(options).toHaveLength(1);
    fireEvent.click(options[0]);
    expect(within(rowOf('showcase_project')).getByTestId('permission-set-row-mark')).toHaveTextContent(ZH['adj.row.added']);
    expect(within(rowOf('showcase_project')).getByTestId('permission-set-row-mark')).toHaveTextContent(ZH['adj.row.remove']);
  });

  it('objects: a tick on a cell the app never stated reads 「已调整 · 恢复」, on an object the app\'s set names (#45983)', () => {
    adjust('/crm_sales_user/objects');
    fireEvent.click(flagOf('crm_lead', 'allowDeleteOwn'));
    expect(flagOf('crm_lead', 'allowDeleteOwn')).toBeChecked();
    const mark = within(rowOf('crm_lead')).getByTestId('permission-set-row-mark');
    expect(mark).toHaveTextContent(`${ZH['adj.row.adjusted']} · ${ZH['adj.restore']}`);
    fireEvent.click(within(mark).getByTestId('permission-set-row-restore'));
    // The app's own grant stays; only the organization's tick goes.
    expect(flagOf('crm_lead', 'allowRead')).toBeChecked();
    expect(flagOf('crm_lead', 'allowDeleteOwn')).not.toBeChecked();
    expect(within(rowOf('crm_lead')).queryByTestId('permission-set-row-mark')).toBeNull();
  });

  it('fields: a field hidden (S16) is marked and can be taken out', () => {
    adjust('/crm_sales_user/objects');
    fireEvent.click(within(rowOf('crm_account')).getByTestId('permission-set-fields-toggle'));
    fireEvent.click(screen.getByText(ZH['obj.restrictField']));
    fireEvent.change(screen.getByTestId('permission-set-field-pick'), { target: { value: 'region' } });
    const rows = screen.getByTestId('permission-set-field-rows');
    fireEvent.click(within(rows).getByLabelText(`区域 ${servedWords(tables, 'zh-CN')['obj.fieldReadable']}`));
    expect(within(rows).getByTestId('permission-set-row-mark')).toHaveTextContent(ZH['adj.row.added']);
    expect(within(rows).getByText(ZH['obj.fieldRemove'])).toBeInTheDocument();
  });

  it.each([['zh-CN'], ['en']])('fields (%s): read-only on a field the app\'s set does not name, on an object it lets holders edit, is marked before save', (locale) => {
    held.locale = locale;
    installServedBundle(tables, locale);
    const copy = permissionSetsCopy(locale);
    adjust('/crm_sales_user/objects');
    fireEvent.click(within(rowOf('crm_account')).getByTestId('permission-set-fields-toggle'));
    fireEvent.click(screen.getByText(copy['obj.restrictField']));
    fireEvent.change(screen.getByTestId('permission-set-field-pick'), { target: { value: 'region' } });
    const rows = screen.getByTestId('permission-set-field-rows');
    expect(within(rows).getByLabelText(`区域 ${servedWords(tables, locale)['obj.fieldEditable']}`)).not.toBeChecked();
    const marked = rows.querySelector('[data-cell="field:crm_account.region:editable"]')!;
    expect(marked).toHaveAttribute('data-testid', 'permission-set-marked-cell');
    expect(marked).toHaveAttribute('data-adjusted', 'added');
    expect(marked).toHaveAttribute('title', copy['adj.mark.added']);
    expect(rows.querySelector('[data-cell="field:crm_account.region:readable"]')).toHaveAttribute('data-testid', 'permission-set-cell');
    expect(within(rows).getByTestId('permission-set-row-mark')).toHaveTextContent(copy['adj.row.added']);
    // 恢复 on the cell puts the object's access back: the entry goes, and its mark with it.
    fireEvent.click(within(marked as HTMLElement).getByTestId('permission-set-cell-restore'));
    expect(screen.getByTestId('permission-set-field-rows').querySelector('[data-testid="permission-set-marked-cell"]')).toBeNull();
    expect(screen.getByTestId('permission-set-field-rows').querySelector('[data-cell^="field:crm_account.region"]')).toBeNull();
    // Nothing differs from the set in force any more: no save bar.
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
  });

  it('fields: read-only on a field of an object the app\'s set only lets holders read marks nothing', () => {
    adjust('/crm_sales_user/objects');
    fireEvent.click(within(rowOf('crm_lead')).getByTestId('permission-set-fields-toggle'));
    fireEvent.click(screen.getByText(ZH['obj.restrictField']));
    fireEvent.change(screen.getByTestId('permission-set-field-pick'), { target: { value: 'source' } });
    const rows = screen.getByTestId('permission-set-field-rows');
    expect(within(rows).getByLabelText(`来源 ${servedWords(tables, 'zh-CN')['obj.fieldReadable']}`)).toBeChecked();
    expect(rows.querySelector('[data-testid="permission-set-marked-cell"]')).toBeNull();
    expect(within(rows).queryByTestId('permission-set-row-mark')).toBeNull();
  });

  it('system functions: turning off the app\'s function is marked and restores', () => {
    adjust('/crm_sales_user/system');
    const row = screen.getAllByTestId('permission-set-capability-switch').find((s) => s.closest('[data-capability="crm.forecast"]'))!;
    fireEvent.click(row);
    const marked = row.closest('[data-testid="permission-set-marked-cell"]')!;
    expect(marked).toHaveAttribute('title', '应用默认：允许');
    fireEvent.click(within(marked as HTMLElement).getByTestId('permission-set-cell-restore'));
    expect(screen.queryByTestId('permission-set-save-bar')).toBeNull();
  });

  it('app visibility: an app the app\'s set names can be changed, not unset', () => {
    adjust('/crm_sales_user/apps');
    const select = screen.getByTestId('permission-set-app-visibility') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).not.toContain('unset');
    fireEvent.change(select, { target: { value: 'hidden' } });
    expect(select.closest('[data-testid="permission-set-marked-cell"]')).toHaveAttribute('title', '应用默认：显示');
  });

  it('record access rules stay read-only, with one line saying so', () => {
    adjust('/crm_sales_user/rules');
    expect(screen.getByTestId('permission-set-rules-read-only')).toHaveTextContent(ZH['adj.rulesReadOnly']);
    expect(screen.queryByTestId('permission-set-rule-add')).toBeNull();
    expect(screen.queryByText(ZH['rules.remove'])).toBeNull();
  });
});

describe('[#42274 · R12] the scope selects offer the hierarchy depths once discovery says they are enforced', () => {
  const ALL = ['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org'];
  const enforced = (enabled: boolean) => async () => ({ capabilities: { hierarchyScopes: { enabled } } });

  /** The page over an adapter whose discovery answers `discovery`; `adjust` enters 「调整」. */
  function mountWith(discovery: () => Promise<unknown>, adjust = true) {
    const getDiscovery = vi.fn(discovery);
    render(
      <AdapterCtx.Provider value={{ getDiscovery } as never}>
        <MemoryRouter initialEntries={[`${BASE}/crm_sales_user/objects`]}>
          <Routes>
            <Route path={`${BASE}/*`} element={<SetupPermissionSetsPage />} />
          </Routes>
        </MemoryRouter>
      </AdapterCtx.Provider>,
    );
    if (adjust) fireEvent.click(screen.getByTestId('permission-set-adjust'));
    return getDiscovery;
  }
  const choicesOf = (object: string, testId = 'permission-set-read-scope') =>
    [...(within(rowOf(object)).getByTestId(testId) as HTMLSelectElement).options].map((o) => o.value);
  /** Lets the discovery read's promise settle. */
  const settled = async (getDiscovery: ReturnType<typeof vi.fn>) => {
    await waitFor(() => expect(getDiscovery).toHaveBeenCalled());
    await getDiscovery.mock.results[0]?.value?.catch?.(() => {});
    await new Promise((r) => setTimeout(r, 0));
  };

  it('`{ enabled: true }`: every depth, on both scope selects; a cell the app leaves unset keeps 「按对象默认」', async () => {
    mountWith(enforced(true));
    await waitFor(() => expect(choicesOf('crm_account')).toEqual(ALL));
    expect(choicesOf('crm_account', 'permission-set-write-scope')).toEqual(['', ...ALL]);
    expect(choicesOf('crm_lead')).toEqual(['', ...ALL]);
  });

  it('`{ enabled: true }`: a hierarchy depth is sent to the door, confirmed as a widening', async () => {
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, opts: { dryRun?: boolean }) =>
      opts.dryRun
        ? savedAnswer({ widened: [{ kind: 'object', target: 'crm_account', cell: 'readScope', from: 'own', to: 'unit' }] })
        : savedAnswer({ dryRun: false }),
    );
    mountWith(enforced(true));
    await waitFor(() => expect(choicesOf('crm_account')).toEqual(ALL));
    fireEvent.change(within(rowOf('crm_account')).getByTestId('permission-set-read-scope'), { target: { value: 'unit' } });
    fireEvent.click(screen.getByTestId('permission-set-save'));
    const dialog = await screen.findByTestId('permission-set-adjust-save');
    expect(door.submitAdjustment.mock.calls[0][1].objects.crm_account).toMatchObject({ readScope: 'unit' });
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(2));
    const [, edited, opts] = door.submitAdjustment.mock.calls[1];
    expect(edited.objects.crm_account).toMatchObject({ readScope: 'unit', allowExport: false });
    expect(opts).toEqual({ note: '', confirmWidening: true });
  });

  it('`{ enabled: false }`, the key absent, an off-spec flat `true`, an unreadable discovery: today\'s two depths', async () => {
    const answers: Array<() => Promise<unknown>> = [
      enforced(false),
      async () => ({ capabilities: { ai: { enabled: true } } }),
      async () => ({ capabilities: { hierarchyScopes: true } }),
      async () => null,
      async () => {
        throw new Error('discovery unreachable');
      },
    ];
    for (const answer of answers) {
      const getDiscovery = mountWith(answer);
      await settled(getDiscovery);
      expect(choicesOf('crm_account')).toEqual(['own', 'company', 'org']);
      expect(choicesOf('crm_lead')).toEqual(['', 'own', 'company', 'org']);
      cleanup();
    }
  });

  it('not asked outside 「调整」: viewing the set reads no discovery', async () => {
    const getDiscovery = mountWith(enforced(true), false);
    await new Promise((r) => setTimeout(r, 0));
    expect(getDiscovery).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    await waitFor(() => expect(getDiscovery).toHaveBeenCalledTimes(1));
  });
});

describe('[#41801] the save asks the door, then confirms', () => {
  function editAndSave() {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(flagOf('crm_account', 'allowDelete'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
  }

  it('a tightening (S15): a dry run, the dialog with who it reaches and the two-step tip, then the save with the note', async () => {
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) => savedAnswer({ dryRun: !!o.dryRun }));
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(flagOf('crm_account', 'allowEdit'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
    const dialog = await screen.findByTestId('permission-set-adjust-save');
    expect(door.submitAdjustment.mock.calls[0][2]).toEqual({ dryRun: true });
    expect(dialog).toHaveTextContent('这份权限集被 3 个岗位使用：销售代表、销售经理、财务审批人，共 18 人。');
    expect(dialog).toHaveTextContent(ZH['adj.save.split']);
    expect(within(dialog).getByTestId('permission-set-adjust-change')).toHaveTextContent('「客户 × 编辑」允许 → 不允许');
    expect(within(dialog).getByTestId('permission-set-adjust-change')).not.toHaveAttribute('data-widened');
    expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(ZH['save.save']);
    fireEvent.change(within(dialog).getByTestId('permission-set-adjust-note'), { target: { value: '合规要求' } });
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(2));
    const [target, edited, opts] = door.submitAdjustment.mock.calls[1];
    expect(target).toEqual({ name: 'crm_sales_user', packageId: CRM });
    expect(opts).toEqual({ note: '合规要求', confirmWidening: false });
    // The edited set, whole: the app's other cells and the saved adjustment ride along.
    expect(edited.objects.crm_account).toMatchObject({ allowEdit: false, allowExport: false, allowRead: true, readScope: 'own' });
    expect(edited.objects.crm_lead).toEqual({ allowRead: true });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('[#45294] a save that breaks an approval step says so in its one toast, in the server\'s words', async () => {
    const finding = {
      rule: 'flow-decider-write-ungranted', path: 'flows.f.nodes[2]', where: 'flow "f"', message: 'm', hint: 'h',
      severity: 'warning', userMessage: '「请求审批」的审批人没有编辑权限',
    };
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) =>
      savedAnswer(o.dryRun ? {} : { dryRun: false, advisories: [finding] }));
    editAndSave();
    fireEvent.click(within(await screen.findByTestId('permission-set-adjust-save')).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls[0][1]).toMatchObject({ description: finding.userMessage });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a widening (S18/S39): bold with 「放宽」, the external-member and delegated sentences, and the button confirms', async () => {
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, opts: { dryRun?: boolean }) =>
      opts.dryRun
        ? savedAnswer({
            widened: [{ kind: 'object', target: 'crm_account', cell: 'allowDelete', from: false, to: true }],
            holders: { ...HOLDERS, externalMembers: { held: true, positions: [{ position: 'showcase_client_portal_user', people: 7 }] },
              delegatedAdmins: { assignable: true, scopes: [{ permissionSet: 'crm_sales_user', package: null }] } },
          })
        : savedAnswer({ dryRun: false }),
    );
    editAndSave();
    const dialog = await screen.findByTestId('permission-set-adjust-save');
    const change = within(dialog).getByTestId('permission-set-adjust-change');
    expect(change).toHaveAttribute('data-widened', 'true');
    expect(change).toHaveTextContent(ZH['adj.save.widened']);
    expect(within(dialog).getByTestId('permission-set-adjust-external')).toHaveTextContent(
      '这份权限集由外部成员持有（岗位「客户门户用户」，7 人）。外部成员只能看到自己负责的或明确共享给他们的记录，默认可见范围对他们不放开。',
    );
    expect(within(dialog).getByTestId('permission-set-adjust-delegated')).toHaveTextContent(ZH['adj.save.delegated']);
    expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(ZH['adj.save.confirmWiden']);
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(2));
    expect(door.submitAdjustment.mock.calls[1][2]).toEqual({ note: '', confirmWidening: true });
  });

  it('"delete their own" (objectstack#40588): the confirmation names it and its restore, and one press puts both back', async () => {
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) => savedAnswer({ dryRun: !!o.dryRun }));
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(flagOf('crm_account', 'allowDeleteOwn'));
    const cell = document.querySelector('[data-cell="object:crm_account:allowDeleteOwn"], [data-cell*="crm_account"][data-cell*="allowDeleteOwn"]') as HTMLElement;
    fireEvent.click(within(cell).getByTestId('permission-set-cell-restore'));
    expect(flagOf('crm_account', 'allowDeleteOwn')).toHaveAttribute('data-state', 'unchecked');
    fireEvent.click(flagOf('crm_account', 'allowDeleteOwn'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
    const dialog = await screen.findByTestId('permission-set-adjust-save');
    const changes = within(dialog).getAllByTestId('permission-set-adjust-change').map((n) => n.textContent ?? '');
    expect(changes).toHaveLength(2);
    expect(changes.join('\n')).toContain('「客户 × 删除自己负责的记录」不允许 → 允许');
    expect(changes.join('\n')).toContain('「客户 × 恢复自己删除的记录（随上一项一起给）」不允许 → 允许');
  });

  describe('[#44584] the dialog names what widens, and only that', () => {
    /** The door's answer for a first entry of a field: it also records that the field can be read (`from` absent). */
    const RECORDS_READ = { kind: 'field', target: 'crm_account.region', cell: 'readable', to: true };
    const lineTexts = (dialog: HTMLElement, list: string) =>
      within(within(dialog).getByTestId(list)).getAllByTestId('permission-set-adjust-change').map((li) => li.textContent);

    function restrictRegion() {
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-adjust'));
      fireEvent.click(within(rowOf('crm_account')).getByTestId('permission-set-fields-toggle'));
      fireEvent.click(screen.getByText(permissionSetsCopy(held.locale)['obj.restrictField']));
      fireEvent.change(screen.getByTestId('permission-set-field-pick'), { target: { value: 'region' } });
    }

    it.each([
      ['zh-CN', '这次保存收紧：', '「客户 · 区域 × 可编辑」允许 → 不允许', '确认收紧并保存',
        '保存还会记下这份权限集允许读取「客户 · 区域」。如果有人的另一份权限集隐藏了它，保存后这个人能读到。'],
      ['en', 'This save takes away:', '“客户 · 区域 × Editable”: allowed → not allowed', 'Restrict and save',
        'Saving also records that this permission set lets its holders read “客户 · 区域”. Anyone whose other permission set hides it will be able to read it.'],
    ])('%s: a field made read-only is listed as a restriction, the button says so, and the door still gets its confirmation', async (locale, intro, line, button, reads) => {
      installServedBundle(tables, locale);
      held.locale = locale;
      door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) =>
        savedAnswer(o.dryRun ? { widened: [RECORDS_READ] } : { dryRun: false }));
      restrictRegion();
      fireEvent.click(screen.getByTestId('permission-set-save'));
      const dialog = await screen.findByTestId('permission-set-adjust-save');
      const copy = permissionSetsCopy(locale);
      expect(dialog).not.toHaveTextContent(copy['adj.save.widenIntro']);
      expect(within(dialog).queryByTestId('permission-set-adjust-widened')).toBeNull();
      expect(within(dialog).getByTestId('permission-set-adjust-changes')).toHaveTextContent(intro);
      expect(lineTexts(dialog, 'permission-set-adjust-changes')).toEqual([line]);
      expect(within(dialog).getByTestId('permission-set-adjust-records-read')).toHaveTextContent(reads);
      expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(button);
      fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
      await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(2));
      expect(door.submitAdjustment.mock.calls[1][2]).toEqual({ note: '', confirmWidening: true });
    });

    it('a save that widens one cell and restricts a field lists each under its own heading, and asks to confirm the widening', async () => {
      door.submitAdjustment.mockResolvedValue(
        savedAnswer({ widened: [{ kind: 'object', target: 'crm_account', cell: 'allowDelete', from: false, to: true }, RECORDS_READ] }),
      );
      restrictRegion();
      fireEvent.click(flagOf('crm_account', 'allowDelete'));
      fireEvent.click(screen.getByTestId('permission-set-save'));
      const dialog = await screen.findByTestId('permission-set-adjust-save');
      expect(within(dialog).getByTestId('permission-set-adjust-widened')).toHaveTextContent(ZH['adj.save.widenIntro']);
      expect(lineTexts(dialog, 'permission-set-adjust-widened')).toEqual([`「客户 × 删除」不允许 → 允许${ZH['adj.save.widened']}`]);
      expect(within(dialog).getByTestId('permission-set-adjust-changes')).toHaveTextContent('这次保存还改动：');
      expect(lineTexts(dialog, 'permission-set-adjust-changes')).toEqual(['「客户 · 区域 × 可编辑」允许 → 不允许']);
      expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(ZH['adj.save.confirmWiden']);
    });

    it('a field the door says was unreadable is a widening; a restriction taken out where this set gives nothing more is said, not listed', async () => {
      door.submitAdjustment.mockResolvedValue(
        savedAnswer({ widened: [
          { ...RECORDS_READ, from: false },
          { kind: 'field', target: 'crm_lead.source', cell: 'editable', from: false },
        ] }),
      );
      restrictRegion();
      fireEvent.click(screen.getByTestId('permission-set-save'));
      const dialog = await screen.findByTestId('permission-set-adjust-save');
      expect(lineTexts(dialog, 'permission-set-adjust-widened')).toEqual([
        `「客户 · 区域 × 可读」不允许 → 允许${ZH['adj.save.widened']}`,
      ]);
      expect(within(dialog).getByTestId('permission-set-adjust-lifts')).toHaveTextContent(
        '保存还会去掉对「线索 · 来源 × 可编辑」的限制。这份权限集在这里给的权限不变；如果有人的另一份权限集允许，保存后这个人就能做到。',
      );
      expect(within(dialog).queryByTestId('permission-set-adjust-records-read')).toBeNull();
      expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(ZH['adj.save.confirmWiden']);
    });
  });

  it('a widening the dry run did not see is asked in the same dialog, then resubmitted with the flag', async () => {
    door.submitAdjustment
      .mockResolvedValueOnce(savedAnswer())
      .mockResolvedValueOnce({ kind: 'confirm', message: 'This change gives the holders more than they have now.',
        widened: [{ kind: 'object', target: 'crm_account', cell: 'allowDelete', from: false, to: true }], holders: null })
      .mockResolvedValueOnce(savedAnswer({ dryRun: false }));
    editAndSave();
    const dialog = await screen.findByTestId('permission-set-adjust-save');
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    expect(await within(dialog).findByTestId('position-confirm-error')).toHaveTextContent('more than they have now');
    expect(within(dialog).getByTestId('position-confirm-ok')).toHaveTextContent(ZH['adj.save.confirmWiden']);
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(3));
    expect(door.submitAdjustment.mock.calls[2][2]).toMatchObject({ confirmWidening: true });
  });

  it('a refusal is shown beside the cell it names, and nothing opens', async () => {
    door.submitAdjustment.mockResolvedValue({ kind: 'refused', status: 400, code: 'VALIDATION_ERROR', reason: 'left_out',
      path: 'objects.crm_account.allowDelete', message: 'The server refused this cell.' });
    editAndSave();
    const refusal = await screen.findByTestId('permission-set-cell-refused');
    expect(refusal).toHaveTextContent('The server refused this cell.');
    expect(within(rowOf('crm_account')).getByTestId('permission-set-cell-refused')).toBe(refusal);
    expect(screen.getByTestId('permission-set-save-error')).toHaveTextContent('The server refused this cell.');
    expect(screen.queryByTestId('permission-set-adjust-save')).toBeNull();
  });
});

describe('[#41801] 全部恢复 and the change log', () => {
  it('全部恢复 lists the adjusted cells and sends the app\'s own set', async () => {
    door.submitAdjustment.mockResolvedValue(savedAnswer({ outcome: 'deleted', dryRun: false }));
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-restore-all-open'));
    const dialog = screen.getByTestId('permission-set-restore-all');
    expect(dialog).toHaveTextContent('你调整的 1 项改回应用的默认：「客户 × 导出」。使用它的 18 人立即按应用默认生效');
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(1));
    const [, edited, opts] = door.submitAdjustment.mock.calls[0];
    expect(edited.objects).toEqual(APP_OBJECTS);
    expect(opts).toEqual({ confirmWidening: true });
  });

  it('the change log reads the pair\'s versions: who, when, cell by cell, the note, widenings in bold (S42)', async () => {
    client.history.mockResolvedValue({
      events: [
        { seq: 1, op: 'create', version: 1, actor: 'u1', ts: '2026-12-20T11:12:00' },
        { seq: 2, op: 'publish', version: 2, actor: 'u1', message: '合规要求', ts: '2026-12-20T11:12:00' },
        { seq: 3, op: 'update', version: 3, actor: 'u2', ts: '2026-12-20T15:40:00' },
        { seq: 4, op: 'publish', version: 4, actor: 'u2', message: "Permission set 'crm_sales_user' adjusted: x.", ts: '2026-12-20T15:40:00' },
        { seq: 5, op: 'delete', version: 5, actor: 'u1', ts: '2026-12-21T09:00:00' },
      ],
    });
    client.diff.mockImplementation(async (_t: string, _n: string, _f: unknown, to: number) =>
      to === 2
        ? { added: [{ path: 'objects', value: { crm_account: { allowExport: false } } }], removed: [], changed: [] }
        : { added: [], removed: [], changed: [{ path: 'objects', from: { crm_account: { allowExport: false } },
            to: { crm_account: { allowExport: false }, crm_lead: { allowEdit: true } } }] },
    );
    mount('/crm_sales_user/history');
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    // The row's history is the name's alone (not stored per package): no `?package=`. The door's drafts are not listed.
    expect(client.history).toHaveBeenCalledWith('permission_extension', 'crm_sales_user', { limit: 100 });
    expect(client.diff).toHaveBeenCalledWith('permission_extension', 'crm_sales_user', undefined, 2);
    expect(client.diff).toHaveBeenCalledTimes(2);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toHaveTextContent('张伟：全部恢复为应用默认。');
    expect(entries[1]).toHaveTextContent('2026-12-20 15:40李娜：「线索 × 编辑」不允许 → 允许放宽。');
    expect(within(entries[1]).getByText('放宽').tagName).toBe('B');
    // The door's own note is not a person's note.
    expect(entries[1]).not.toHaveTextContent('说明');
    expect(entries[2]).toHaveTextContent('2026-12-20 11:12张伟：「客户 × 导出」允许 → 不允许。说明：合规要求');
  });

  it('a set never adjusted has an empty log', async () => {
    client.history.mockResolvedValue({ events: [] });
    data = served({ sets: [{ ...SALES, _adjustment: { status: 'none', adjusted: false, cells: [] } }] });
    mount('/crm_sales_user/history');
    expect(await screen.findByTestId('permission-set-log-empty')).toHaveTextContent(ZH['adj.history.empty']);
    expect(client.history).toHaveBeenCalledWith('permission_extension', 'crm_sales_user', { limit: 100 });
  });
});

describe('[#41802] the impact panel in the save and 全部恢复 dialogs', () => {
  beforeEach(() => {
    data = served({ sets: [...SETS, { name: 'showcase_project_finance', label: '项目财务', _packageId: CRM }, { name: 'showcase_client_liaison', label: 'Showcase Client Liaison', _packageId: CRM }] });
    door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) => savedAnswer({ dryRun: !!o.dryRun }));
  });

  /** Edit one cell of CRM's sales set in 「调整」 mode and press 保存: the dry run, then the dialog. */
  async function editAndSave(): Promise<HTMLElement> {
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(flagOf('crm_account', 'allowDelete'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
    return screen.findByTestId('permission-set-adjust-save');
  }

  describe('[#41802] the save dialog lists who the edited set really reaches', () => {
    it('asks the door about the set as edited, whole, at its package', async () => {
      answering(answer());
      const dialog = await editAndSave();
      await within(dialog).findByTestId('access-impact-total');
      const bodies = impactBodies();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toMatchObject({ permissionSet: { name: 'crm_sales_user', package: CRM }, limit: 50, offset: 0 });
      expect(Object.keys(bodies[0].permissionSet.content).sort()).toEqual(['objects', 'systemPermissions', 'tabPermissions']);
      expect(bodies[0].permissionSet.content.objects.crm_account).toMatchObject({ allowDelete: true, allowExport: false, allowRead: true });
      expect(bodies[0].permissionSet.content.objects.crm_lead).toEqual({ allowRead: true });
    });

    it('S24, both directions: the field dialog names the other set', async () => {
      answering(answer({
        total: 2,
        people: [
          person({
            userId: 'u3', name: '丙', changed: false,
            remaining: [{ permissionSet: 'showcase_project_finance', source: { kind: 'position', position: 'sales_mgr' },
              objects: [], fields: [{ field: 'showcase_project.budget', cells: ['readable'] }], apps: [], systemPermissions: [] }],
          }),
          person({
            userId: 'u2', name: '乙',
            gained: { ...empty, fields: [{ field: 'showcase_project.budget', cells: ['readable'], overriding: ['showcase_client_liaison'] }] },
          }),
        ],
      }));
      const dialog = await editAndSave();
      await within(dialog).findByTestId('access-impact-total');
      expect(lines(dialog)).toEqual([
        '丙 —— 没有变化。仍能看到字段「预算」，来自岗位「销售经理」的「项目财务」。',
        '乙 —— 将能看到字段「预算」，尽管「Showcase Client Liaison」隐藏了「预算」。',
      ]);
    });

    it('S26: taking contact read away says the sharing-rule sentence', async () => {
      answering(answer({
        notices: [{ code: 'sharing_rule_without_read', params: { rule: '关键客户合格联系人 → 经理', object: 'crm_lead', position: 'sales_mgr', people: 4 } }],
      }));
      const dialog = await editAndSave();
      expect(await within(dialog).findByTestId('access-impact-notice')).toHaveTextContent(
        '共享规则「关键客户合格联系人 → 经理」把线索共享给岗位「销售经理」，去掉查看权限后这条规则对其中 4 人不再起作用。',
      );
    });

    it('R11: an external-member holder the impact door flags is said, when the dry run said none', async () => {
      answering(answer({
        notices: [{ code: 'external_member_holders', params: { permissionSet: 'crm_sales_user', positions: [{ position: 'showcase_client_portal_user', people: 7 }] } }],
      }));
      const dialog = await editAndSave();
      expect(within(dialog).queryByTestId('permission-set-adjust-external')).toBeNull();
      expect(await within(dialog).findByTestId('access-impact-notice')).toHaveTextContent(
        '这份权限集由外部成员持有（岗位「客户门户用户」，7 人）。',
      );
    });

    it('R11: when the dry run flags them too, the sentence is said once, by the dialog', async () => {
      door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) =>
        savedAnswer({ dryRun: !!o.dryRun, holders: { ...HOLDERS, externalMembers: { held: true, positions: [{ position: 'showcase_client_portal_user', people: 7 }] } } }),
      );
      answering(answer({
        notices: [{ code: 'external_member_holders', params: { permissionSet: 'crm_sales_user', positions: [{ position: 'showcase_client_portal_user', people: 7 }] } }],
      }));
      const dialog = await editAndSave();
      await within(dialog).findByTestId('access-impact-total');
      expect(within(dialog).getByTestId('permission-set-adjust-external')).toHaveTextContent('这份权限集由外部成员持有');
      expect(within(dialog).queryAllByTestId('access-impact-notice')).toHaveLength(0);
    });

    it('the door unavailable: the dialog says so, and the save still runs', async () => {
      doorDown();
      const dialog = await editAndSave();
      await waitFor(() => expect(within(dialog).getByTestId('access-impact')).toHaveAttribute('data-state', 'failed'));
      fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
      await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(2));
      expect(door.submitAdjustment.mock.calls[1][2]).toEqual({ note: '', confirmWidening: false });
      await waitFor(() => expect(screen.queryByTestId('permission-set-adjust-save')).toBeNull());
    });
  });

  describe('[#41802] 全部恢复 lists who the app\'s own set reaches', () => {
    it('asks the door about the app\'s own set', async () => {
      answering(answer());
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-restore-all-open'));
      const dialog = screen.getByTestId('permission-set-restore-all');
      await within(dialog).findByTestId('access-impact-total');
      expect(impactBodies()).toHaveLength(1);
      expect(impactBodies()[0].permissionSet).toMatchObject({ name: 'crm_sales_user', package: CRM, content: { objects: APP_OBJECTS } });
    });

    it('the door unavailable: 全部恢复 still sends the app\'s set', async () => {
      doorDown();
      door.submitAdjustment.mockResolvedValue(savedAnswer({ outcome: 'deleted', dryRun: false }));
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-restore-all-open'));
      const dialog = screen.getByTestId('permission-set-restore-all');
      await waitFor(() => expect(within(dialog).getByTestId('access-impact')).toHaveAttribute('data-state', 'failed'));
      fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
      await waitFor(() => expect(door.submitAdjustment).toHaveBeenCalledTimes(1));
      expect(door.submitAdjustment.mock.calls[0][1].objects).toEqual(APP_OBJECTS);
    });
  });
});

/**
 * objectstack#42594 — the audience floor in 「调整」 mode. A set bound to
 * 全体成员 is guarded on the page as the organization's own sets are: the save
 * bar says why and offers no save, and the door is not asked. A refusal the
 * page cannot foresee (a public page requesting the set for visitors) comes
 * back worded in the UI's language, never the door's English sentence.
 */
describe('[#42594] the audience floor in 「调整」 mode', () => {
  const DOOR_SENTENCE = "Permission set 'crm_sales_user' is bound to everyone, and adjusted it would carry delete. Nothing was saved.";

  for (const locale of ['zh-CN', 'en-US']) {
    const copy = permissionSetsCopy(locale);

    it(`a set bound to 全体成员 blocks the save on the page and asks the door nothing (${locale})`, () => {
      held.locale = locale;
      installServedBundle(tables, locale);
      data = served({ sets: [{ ...SALES, _usedByPositions: ['sales_rep', 'sales_mgr', 'finance_approver', 'everyone'] }, ...SETS.slice(1)] });
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-adjust'));
      fireEvent.click(flagOf('crm_account', 'allowDelete'));
      const blocked = screen.getByTestId('permission-set-save-blocked');
      expect(blocked.textContent).toContain(copy['save.blocked'].split('{reason}')[0]);
      expect(screen.queryByTestId('permission-set-save')).toBeNull();
      expect(door.submitAdjustment).not.toHaveBeenCalled();
    });

    it(`the door's audience_floor refusal reads in the UI's language, beside the cell and in the bar (${locale})`, async () => {
      held.locale = locale;
      installServedBundle(tables, locale);
      door.submitAdjustment.mockResolvedValue({ kind: 'refused', status: 400, code: 'VALIDATION_ERROR', reason: 'audience_floor',
        path: 'objects.crm_account.allowDelete', message: DOOR_SENTENCE });
      mount('/crm_sales_user/objects');
      fireEvent.click(screen.getByTestId('permission-set-adjust'));
      fireEvent.click(flagOf('crm_account', 'allowDelete'));
      fireEvent.click(screen.getByTestId('permission-set-save'));
      const refusal = await screen.findByTestId('permission-set-cell-refused');
      expect(refusal).toHaveTextContent(copy['adj.audienceFloor.publicPage']);
      expect(screen.getByTestId('permission-set-save-error')).toHaveTextContent(copy['adj.audienceFloor.publicPage']);
      expect(screen.getByTestId('permission-set-save-error').textContent).not.toContain('Nothing was saved');
    });
  }

  it('any other refusal keeps the door\'s own sentence', async () => {
    door.submitAdjustment.mockResolvedValue({ kind: 'refused', status: 400, code: 'VALIDATION_ERROR', reason: 'left_out',
      message: 'The server refused this cell.' });
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(flagOf('crm_account', 'allowDelete'));
    fireEvent.click(screen.getByTestId('permission-set-save'));
    expect(await screen.findByTestId('permission-set-save-error')).toHaveTextContent('The server refused this cell.');
  });
});

describe('an adjustment that turns on the capability whose holder counts as an administrator', () => {
  const withAdmin = (over: Partial<ServedPermissionSetUsage>) =>
    served({
      sets: [{ ...SALES, ...over }, ...SETS.slice(1)],
      capabilities: [{ name: 'manage_metadata', label: 'Manage Metadata' }, { name: 'manage_users', label: 'Manage Users' }] as SetupPermissionSetsData['capabilities'],
    });

  async function saveDialogAfter(capability: string): Promise<HTMLElement> {
    door.submitAdjustment.mockResolvedValue(savedAnswer());
    mount('/crm_sales_user/system');
    fireEvent.click(screen.getByTestId('permission-set-adjust'));
    fireEvent.click(
      within(document.querySelector<HTMLElement>(`[data-capability="${capability}"]`)!).getByTestId('permission-set-capability-switch'),
    );
    fireEvent.click(screen.getByTestId('permission-set-save'));
    return screen.findByTestId('permission-set-adjust-save');
  }

  it('the save dialog says so and still offers the save; CONTROL: another system function says nothing', async () => {
    data = withAdmin({});
    const dialog = await saveDialogAfter('manage_metadata');
    expect(within(dialog).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    expect(within(dialog).getByTestId('position-confirm-ok')).toBeEnabled();
    cleanup();
    expect(within(await saveDialogAfter('manage_users')).queryByTestId('administrator-capability-notice')).toBeNull();
  });

  it('restoring the app default says so when the app grants it and the set in force does not', () => {
    data = withAdmin({ systemPermissions: ['crm.forecast', 'manage_metadata'] });
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-restore-all-open'));
    expect(within(screen.getByTestId('permission-set-restore-all')).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    cleanup();
    data = withAdmin({});
    mount('/crm_sales_user/objects');
    fireEvent.click(screen.getByTestId('permission-set-restore-all-open'));
    expect(within(screen.getByTestId('permission-set-restore-all')).queryByTestId('administrator-capability-notice')).toBeNull();
  });
});
