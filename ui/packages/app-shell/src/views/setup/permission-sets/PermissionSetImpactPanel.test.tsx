// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41802 — an app set's save and 全部恢复 dialogs mount the shared
 * impact panel, fed with the set as the save would send it, unsaved, over the
 * served catalog of the adjustment suite (data hook stubbed, the adjustment
 * door a spy, the access-impact door a fetch double):
 *
 *  1. the save dialog asks about the edited set, whole; S24 names the other
 *     set in both directions; S26 says the sharing-rule sentence;
 *  2. R11: the S39 sentence is said whenever either door flags an
 *     external-member holder, once;
 *  3. 全部恢复 asks about the app's own set;
 *  4. the door unavailable: both dialogs still save.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/identity';
import '@objectstack/spec/security';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { SetupPermissionSetsData } from './useSetupPermissionSets.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';
import type { PackageFacts, ServedPosition } from '../positions/positionsModel.js';
import type { AccessImpactAnswer, AccessImpactPerson } from '@objectstack/spec/security';

const held = vi.hoisted(() => ({ canWrite: true, locale: 'zh-CN', fetch: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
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
            { name: 'crm_account', label: '客户', fields: { name: { label: '名称' }, region: { label: '区域' } } },
            { name: 'crm_lead', label: '线索' },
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
  total: 0, counts: { holders: 18, unchanged: 18, stillAllowedByAnotherSource: 0 }, people: [],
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

beforeEach(() => {
  held.canWrite = true;
  held.locale = 'zh-CN';
  held.fetch.mockReset();
  data = served({ sets: [...SETS, { name: 'showcase_project_finance', label: '项目财务', _packageId: CRM }, { name: 'showcase_client_liaison', label: 'Showcase Client Liaison', _packageId: CRM }] });
  door.submitAdjustment.mockReset();
  door.submitAdjustment.mockImplementation(async (_t: unknown, _d: unknown, o: { dryRun?: boolean }) => savedAnswer({ dryRun: !!o.dryRun }));
});
afterEach(cleanup);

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
