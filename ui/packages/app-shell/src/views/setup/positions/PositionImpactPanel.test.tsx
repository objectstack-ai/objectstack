// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41802 — the positions pages mount the shared impact panel in
 * their two save dialogs, fed with the change the save would make, unsaved:
 *
 *  1. S23: removing a set from an app's position asks the access-impact door
 *     about the row the save would leave, and lists the three holders with
 *     three different outcomes; an edit of an already-adjusted position asks
 *     about the whole row, the saved entries kept;
 *  2. S14: 「恢复为应用默认」 asks about the position with no adjustment;
 *  3. the door unavailable: each dialog says the list could not be computed,
 *     and the save still writes.
 *
 * The page's data hook and write module run for real over the stub metadata
 * client of the page suite (`draftPublishDoor-37440`); the door is a fetch
 * double behind `createAuthenticatedFetch`.
 */

import '@testing-library/jest-dom/vitest';
// The page's source reach loads these lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/spec/identity';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AccessImpactAnswer, AccessImpactPerson } from '@objectstack/spec/security';
import type { ServedPermissionSet, ServedPosition } from './positionsModel.js';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';

const held = vi.hoisted(() => ({ locale: 'zh-CN', fetch: vi.fn() }));

vi.mock('../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => true }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({ useMetadataType: () => ({ items: [] }) }));
vi.mock('./members/MembersTab.js', () => ({ MembersTab: () => <div data-testid="members-tab" /> }));
vi.mock('../../metadata-admin/previews/PermissionPreview.js', () => ({ PermissionPreview: () => <div /> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

const env = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => env.client }));
vi.mock('../../metadata-admin/PackageCreateAsk.js', () => ({ usePackageCreateAsk: () => ({ ask: vi.fn(), dialog: null }) }));
vi.mock('../../studio-design/packages-io.js', () => ({
  fetchPackages: async () => PACKAGES,
  ensureCustomizationPackage: async (base: string) => ({ packageId: `${base}.custom` }),
  fetchListedPackageManifests: async () => new Map(),
  listedPackageVersion: () => '4.0.0',
}));
vi.mock('../../../services/suggestedBindingsApi.js', () => ({
  confirmSuggestedBinding: vi.fn(),
  dismissSuggestedBinding: vi.fn(),
  reopenSuggestedBinding: vi.fn(),
  listSuggestedBindings: vi.fn(async () => []),
}));

const CRM = 'com.example.crm';
const PAIR = `${CRM}.custom`;
const PACKAGES = [
  { id: CRM, name: 'CRM', writable: false },
  { id: PAIR, name: 'CRM (custom)', writable: true },
];
const SETS: ServedPermissionSet[] = [
  { name: 'crm_sales_user', label: 'CRM 销售用户', _packageId: CRM, objects: { crm_account: { allowRead: true } } },
  { name: 'crm_readonly', label: 'CRM 只读', _packageId: CRM },
  { name: 'crm_export', label: '数据导出', _packageId: CRM },
];
const none = { status: 'none', adjusted: false, addedSets: [], removedSets: [], appPermissionSets: ['crm_sales_user'] };
const POSITIONS = (adjustment: unknown = none): ServedPosition[] => [
  { name: 'crm_finance_approver', label: '财务审批人', _packageId: CRM, _holderCount: 3, permissionSets: ['crm_sales_user'], _adjustment: adjustment },
  { name: 'crm_sales_manager', label: '销售经理', _packageId: CRM, _holderCount: 5, permissionSets: ['crm_sales_user'], _adjustment: none },
];
let positions: ServedPosition[] = POSITIONS();
let door: DraftPublishDoor;

function stubClient(): void {
  door = draftPublishDoor();
  door.client.get = async (_type, name) => positions.find((p) => p.name === name) ?? null;
  env.client = Object.assign(door.client, { list: vi.fn(async (type: string) => (type === 'position' ? positions : SETS)) });
}

const empty = { objects: [], fields: [], apps: [], systemPermissions: [], records: [] };
const SALES = ['crm_account', 'crm_lead', 'crm_opportunity'];
const person = (over: Partial<AccessImpactPerson> & { userId: string; name: string }): AccessImpactPerson => ({
  changed: true, lost: empty, gained: empty, remaining: [], ...over,
});
/** S23: the design's three holders of 财务审批人, as the door answers them. */
const S23: AccessImpactAnswer = {
  change: { kind: 'position_extension', target: 'crm_finance_approver', package: CRM, permissionSetsRemoved: ['crm_sales_user'] },
  total: 2,
  counts: { holders: 3, unchanged: 1, stillAllowedByAnotherSource: 2 },
  people: [
    person({ userId: 'u_li', name: '李娜', lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })) } }),
    person({
      userId: 'u_zhang', name: '张伟', changed: false,
      remaining: [{ permissionSet: 'crm_sales_user', source: { kind: 'position', position: 'crm_sales_manager' },
        objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })), fields: [], apps: [], systemPermissions: [] }],
    }),
    person({
      userId: 'u_chen', name: '陈静',
      lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit'] })) },
      remaining: [{ permissionSet: 'crm_readonly', source: { kind: 'baseline' },
        objects: SALES.map((object) => ({ object, cells: ['allowRead'] })), fields: [], apps: [], systemPermissions: [] }],
    }),
  ],
  limit: 50, offset: 0, truncated: false, holdersComplete: true, notices: [], rowLevelRules: { permissionSets: [] },
};

const answering = (answer: AccessImpactAnswer) =>
  held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: answer }), { status: 200 }));
const doorDown = () => held.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: false }), { status: 503 }));
/** The bodies sent to the access-impact door. */
const impactBodies = () =>
  held.fetch.mock.calls
    .filter(([url]) => String(url).endsWith('/security/access-impact'))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

import { SetupPositionsPage } from './SetupPositionsPage';

const BASE = '/apps/com.objectstack.setup/component/security/access-directory/position';

async function mount(path: string) {
  render(
    <MemoryRouter initialEntries={[`${BASE}${path}`]}>
      <Routes>
        <Route path={`${BASE}/*`} element={<SetupPositionsPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => {
    expect(screen.queryByTestId('setup-positions-loading')).toBeNull();
    expect(screen.queryByTestId('position-page-loading')).toBeNull();
  });
}

const lines = (dialog: HTMLElement) => within(dialog).getAllByTestId('access-impact-person').map((li) => li.textContent);

beforeEach(() => {
  held.locale = 'zh-CN';
  held.fetch.mockReset();
  positions = POSITIONS();
  stubClient();
});
afterEach(() => cleanup());

describe('[#41802] S23: the position save dialog lists who really loses what', () => {
  it('removing the app\'s set asks the door about the row the save would leave, and draws three outcomes', async () => {
    answering(S23);
    await mount('/crm_finance_approver/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    const dialog = await screen.findByTestId('position-save-confirm');
    await within(dialog).findByTestId('access-impact-total');
    expect(impactBodies()).toEqual([
      { positionExtension: { extend: 'crm_finance_approver', removeSets: ['crm_sales_user'] }, limit: 50, offset: 0 },
    ]);
    expect(lines(dialog)).toEqual([
      '李娜 —— 将不能查看、新建、编辑crm_account、crm_lead、crm_opportunity。',
      '张伟 —— 没有变化。还担任「销售经理」，那个岗位也带这份权限集。',
      '陈静 —— 将不能新建、编辑crm_account、crm_lead、crm_opportunity；仍能查看crm_account、crm_lead、crm_opportunity，来自全体成员的「CRM 只读」。',
    ]);
    // Nothing is written before the save.
    expect(door.calls.filter(([d]) => d === 'save')).toEqual([]);
  });

  it('an edit of an already-adjusted position asks about the whole row, the saved entries kept', async () => {
    positions = POSITIONS({ ...none, status: 'adjusted', adjusted: true, addedSets: [{ name: 'crm_export', package: CRM }] });
    answering({ ...S23, people: [] });
    await mount('/crm_finance_approver/sets');
    fireEvent.click(screen.getAllByTestId('position-set-remove').find((b) => b.closest('[data-set="crm_sales_user"]'))!);
    await within(await screen.findByTestId('position-save-confirm')).findByTestId('access-impact');
    await waitFor(() => expect(impactBodies()).toHaveLength(1));
    expect(impactBodies()[0].positionExtension).toEqual({
      extend: 'crm_finance_approver',
      addSets: [{ name: 'crm_export', package: CRM }],
      removeSets: ['crm_sales_user'],
    });
  });

  it('the door unavailable: the dialog says so, and the save still writes the pair row', async () => {
    doorDown();
    await mount('/crm_finance_approver/sets');
    fireEvent.click(screen.getByTestId('position-set-remove'));
    const dialog = await screen.findByTestId('position-save-confirm');
    await waitFor(() => expect(within(dialog).getByTestId('access-impact')).toHaveAttribute('data-state', 'failed'));
    expect(within(dialog).getByTestId('access-impact')).toHaveTextContent('没能算出会影响到谁。仍可以保存');
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.queryByTestId('position-save-confirm')).toBeNull());
    expect(door.liveOf('position_extension', 'crm_finance_approver', PAIR)).toMatchObject({
      extend: 'crm_finance_approver',
      removeSets: ['crm_sales_user'],
    });
  });
});

describe('[#41802] S14: 「恢复为应用默认」 lists who the restore reaches', () => {
  const adjusted = { ...none, status: 'adjusted', adjusted: true, removedSets: ['crm_sales_user'] };

  it('asks the door about the position with no adjustment', async () => {
    positions = POSITIONS(adjusted);
    answering({ ...S23, people: [] });
    await mount('/crm_finance_approver/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-restore'));
    const dialog = await screen.findByTestId('position-restore-confirm');
    await within(dialog).findByTestId('access-impact-total');
    expect(impactBodies()).toEqual([{ positionExtension: { extend: 'crm_finance_approver' }, limit: 50, offset: 0 }]);
  });

  it('the door unavailable: the restore still deletes the row', async () => {
    positions = POSITIONS(adjusted);
    door.seedLive('position_extension', 'crm_finance_approver', PAIR, { extend: 'crm_finance_approver', removeSets: ['crm_sales_user'] });
    doorDown();
    await mount('/crm_finance_approver/sets');
    fireEvent.keyDown(screen.getByTestId('position-more'), { key: 'Enter' });
    fireEvent.click(await screen.findByTestId('position-restore'));
    const dialog = await screen.findByTestId('position-restore-confirm');
    await waitFor(() => expect(within(dialog).getByTestId('access-impact')).toHaveAttribute('data-state', 'failed'));
    fireEvent.click(within(dialog).getByTestId('position-confirm-ok'));
    await waitFor(() => expect(screen.queryByTestId('position-restore-confirm')).toBeNull());
    expect(door.calls.some(([d, type]) => d === 'reset' && type === 'position_extension')).toBe(true);
  });
});
