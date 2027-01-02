// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41283 — Studio → Access → one position, rendered over a stubbed
 * package (the reads, the draft writes and the server's preview are spies):
 *  1. 定义: name, description, 允许代理 and the default sets (labels, 高权限,
 *     links to the set pages); the pick dialog offers only sets not named yet.
 *  2. An edit saves as the position's DRAFT, with the pin it read.
 *  3. 能做什么 is the server's answer with the member baseline
 *     (`includeEveryone: true`); a never-published position asks nothing.
 *  4. Read-only: no write control, one line; no members anywhere.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// The page and its hooks load these lazily; pay that load during collection (check:test-source-alias).
import '@object-ui/plugin-editor';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/spec/kernel';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@objectstack/metadata-core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AskClash } from '../../metadata-admin/liveMerge.js';
import type { StudioAccessSetsData } from './useStudioAccessSets.js';
import type { PositionObjectAccessAnswer } from '../../setup/positions/positionWhat.js';

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
const served = vi.hoisted(() => ({
  object: [
    { name: 'crm_account', label: '客户', _packageId: 'com.acme.crm' },
    { name: 'hr_leave', label: '请假', _packageId: 'com.acme.hr' },
  ],
  app: [
    { name: 'crm', label: '客户管理', _packageId: 'com.acme.crm' },
    { name: 'hr', label: '人事', _packageId: 'com.acme.hr' },
  ],
  none: [] as unknown[],
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({
    items: type === 'object' ? served.object : type === 'app' ? served.app : served.none,
    loading: false,
    error: null,
    positionsError: null,
  }),
}));
const client = vi.hoisted(() => ({}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../metadata-admin/inspectors/objectPickerClosure.js', () => ({
  usePackageObjectClosure: () => ({ admittedNames: () => new Set(['crm_account']) }),
}));
vi.mock('../../../chrome/unsavedEdits.js', () => ({ registerUnsavedEdits: () => () => {} }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), message: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const writes = vi.hoisted(() => ({
  readSetForDraft: vi.fn(),
  saveSetDraft: vi.fn(),
  discardSetDraft: vi.fn(),
}));
vi.mock('./studioAccessWrites.js', () => writes);

const security = vi.hoisted(() => ({ describePositionObjectAccess: vi.fn<() => Promise<PositionObjectAccessAnswer>>() }));
const adapter = vi.hoisted(() => ({ getClient: () => ({ security }) }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

import { StudioAccessPositionPage } from './StudioAccessPositionPage.js';

const PKG = 'com.acme.crm';
const LEAD = { name: 'crm_lead', label: '销售主管', description: '管理销售团队', permissionSets: ['crm_rep'], delegatable: true };
const SETS = [
  { name: 'crm_rep', body: { name: 'crm_rep', label: '销售代表权限', description: '读写客户', objects: { crm_account: { allowRead: true } } }, draft: false, published: true },
  { name: 'crm_boss', body: { name: 'crm_boss', label: '主管权限', objects: { crm_account: { allowRead: true, viewAllRecords: true } } }, draft: false, published: true },
];

function data(over: Partial<StudioAccessSetsData> = {}): StudioAccessSetsData {
  return {
    loading: false,
    error: null,
    positionsError: null,
    sets: SETS,
    positions: [{ name: 'crm_lead', body: LEAD, draft: false, published: true }],
    capabilities: [],
    declaredCapabilities: [],
    refresh: vi.fn(async () => {}),
    ...over,
  };
}

function renderPage(props: Partial<React.ComponentProps<typeof StudioAccessPositionPage>> = {}, path = `/studio/${PKG}/access-positions?position=crm_lead`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/studio/:packageId/:tab"
          element={<StudioAccessPositionPage packageId={PKG} name="crm_lead" data={data()} readOnlyReason={null} customized={false} {...props} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: LEAD, pin: { ifMatch: 'v1' }, fromDraft: false });
  writes.saveSetDraft.mockImplementation(async (_client: unknown, target: { body: unknown }) => ({ kind: 'saved', pin: { ifMatch: 'v2' }, body: target.body }));
  writes.discardSetDraft.mockResolvedValue({ kind: 'saved', pin: null });
  security.describePositionObjectAccess.mockResolvedValue({
    position: 'crm_lead',
    includesEveryone: true,
    permissionSets: [{ name: 'crm_rep', via: 'position' }, { name: 'member_default', via: 'baseline' }],
    objects: [
      {
        object: 'crm_account',
        allowRead: true,
        allowCreate: false,
        allowEdit: true,
        allowDelete: false,
        allowDeleteOwn: false,
        allowExport: false,
        allowTransfer: false,
        readScope: null,
        writeScope: null,
        grantedBy: ['crm_rep'],
        fields: [],
      },
      {
        object: 'sys_note',
        allowRead: true,
        allowCreate: true,
        allowEdit: false,
        allowDelete: false,
        allowDeleteOwn: false,
        allowExport: false,
        allowTransfer: false,
        readScope: null,
        writeScope: null,
        grantedBy: ['member_default'],
        fields: [],
      },
    ],
    capabilities: [],
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the position page', () => {
  it('shows the definition: name, description, delegation and the default sets', async () => {
    renderPage();
    expect(await screen.findByTestId('studio-access-position-title')).toHaveTextContent('销售主管');
    expect(screen.getByTestId('studio-access-position-label')).toHaveValue('销售主管');
    expect(screen.getByTestId('studio-access-position-delegatable-switch')).toBeChecked();
    const set = screen.getByTestId('studio-access-position-set');
    expect(set).toHaveTextContent('销售代表权限');
    expect(set.querySelector('a')?.getAttribute('href')).toBe(`/studio/${PKG}/access-sets?set=crm_rep`);
    expect(screen.getByTestId('studio-access-position-no-members')).toBeInTheDocument();
  });

  it('adds a set from the pick dialog, which offers only sets not named yet, and saves a pinned draft', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('studio-access-position-add-set'));
    const pick = await screen.findByTestId('studio-access-position-pick');
    expect(pick).toHaveTextContent('主管权限');
    expect(pick).not.toHaveTextContent('销售代表权限');
    fireEvent.click(within(pick).getByRole('radio'));
    fireEvent.click(screen.getByTestId('studio-access-position-pick-add'));
    fireEvent.click(screen.getByTestId('studio-access-position-delegatable-switch'));
    fireEvent.click(await screen.findByTestId('studio-access-position-save'));
    await waitFor(() => expect(writes.saveSetDraft).toHaveBeenCalled());
    const [, target] = writes.saveSetDraft.mock.calls[0] as [unknown, { body: Record<string, unknown>; pin: unknown; type: string }];
    expect(target.type).toBe('position');
    expect(target.body.permissionSets).toEqual(['crm_rep', 'crm_boss']);
    expect('delegatable' in target.body).toBe(false);
    expect(target.pin).toEqual({ ifMatch: 'v1' });
  });

  it('puts what went live since into the draft: asks on the page about what both changed, and says what came in (ADR-0171 D5)', async () => {
    const live = { body: LEAD, pin: { ifMatch: 'p1' } };
    writes.readSetForDraft.mockResolvedValue({ kind: 'read', body: LEAD, pin: { ifNoneMatch: '*' }, fromDraft: false, live });
    writes.saveSetDraft.mockImplementation(async (_client: unknown, target: { body: Record<string, unknown>; live: unknown; askClash: AskClash }) => {
      expect(target.live).toBe(live);
      const ours = { ...target.body, description: '带团队' };
      const answer = await target.askClash({ type: 'position', name: 'crm_lead', ours, theirs: { ...ours, delegatable: true } });
      return answer === 'cancel' ? { kind: 'undecided' } : { kind: 'saved', pin: null, body: ours };
    });
    renderPage();
    fireEvent.click(await screen.findByTestId('studio-access-position-delegatable-switch'));
    fireEvent.click(await screen.findByTestId('studio-access-position-save'));
    fireEvent.click(await screen.findByTestId('live-clash-cancel'));
    await waitFor(() => expect(screen.getByTestId('studio-access-position-save')).toBeEnabled());
    expect(screen.getByTestId('studio-access-position-delegatable-switch')).not.toBeChecked();
    expect(writes.readSetForDraft).toHaveBeenCalledTimes(1);
    expect([toasts.success, toasts.info].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);

    fireEvent.click(screen.getByTestId('studio-access-position-save'));
    fireEvent.click(await screen.findByTestId('live-clash-ours'));
    await waitFor(() => expect(writes.readSetForDraft).toHaveBeenCalledTimes(2));
    expect(toasts.info).toHaveBeenCalledExactlyOnceWith(expect.any(String), { description: '描述' });
  });

  it('previews what the position can do from the server, with the member baseline', async () => {
    renderPage({}, `/studio/${PKG}/access-positions?position=crm_lead&tab=what`);
    expect(await screen.findByTestId('position-what-table')).toBeInTheDocument();
    expect(security.describePositionObjectAccess).toHaveBeenCalledWith('crm_lead', { includeEveryone: true });
    expect(screen.getByTestId('position-what-from')).toHaveTextContent('销售代表权限');
    // An object only the member baseline reaches is every member's, not this position's.
    expect(screen.queryByTestId('position-what-row-sys_note')).toBeNull();
  });

  it('asks nothing for a position never published', async () => {
    renderPage(
      { data: data({ positions: [{ name: 'crm_lead', body: LEAD, draft: true, published: false }] }) },
      `/studio/${PKG}/access-positions?position=crm_lead&tab=what`,
    );
    expect(await screen.findByTestId('studio-access-what-never-published')).toBeInTheDocument();
    expect(security.describePositionObjectAccess).not.toHaveBeenCalled();
  });

  it('is read-only for a non-author: no write control, one line', async () => {
    renderPage({ readOnlyReason: 'viewer' });
    await screen.findByTestId('studio-access-position-title');
    expect(screen.getByText('你可以查看这个软件包的访问定义，但不能修改。')).toBeInTheDocument();
    expect(screen.getByTestId('studio-access-position-label')).toBeDisabled();
    expect(screen.getByTestId('studio-access-position-delegatable-switch')).toBeDisabled();
    expect(screen.queryByTestId('studio-access-position-add-set')).toBeNull();
    expect(screen.queryByTestId('studio-access-position-remove-set')).toBeNull();
  });
});
