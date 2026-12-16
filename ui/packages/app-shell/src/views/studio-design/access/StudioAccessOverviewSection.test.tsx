// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41283 — Studio → Access → 访问总览, rendered over a stubbed
 * package (the package reads and the server's overview are spies):
 *  1. One row per object of the package: 谁能用 is the server's positions
 *     narrowed to the package's own, each a link to its 能做什么 tab; the
 *     suggestion chip comes from the package's suggested sets; 仅管理员 when
 *     neither; 默认谁能看到记录 is the object's declared default, with 修改
 *     opening the package's record-sharing page on that object.
 *  2. An object the server does not list yet says it is not published.
 *  3. Read-only: one line, no 修改.
 *  4. A refused overview read says so; the rows stay.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/spec/security';
// The closure hook loads this lazily; pay that load during collection (check:test-source-alias).
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { StudioAccessItem, StudioAccessSetsData } from './useStudioAccessSets.js';

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
const served = vi.hoisted(() => ({
  object: [{ name: 'repair_order', label: '维修工单', _packageId: 'com.acme.repair' }],
  none: [] as unknown[],
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({ items: type === 'object' ? served.object : served.none, loading: false, error: null }),
}));
const client = vi.hoisted(() => ({}));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

const item = (name: string, body: Record<string, unknown>, draft = false): StudioAccessItem => ({
  name,
  body: { name, ...body },
  draft,
  published: true,
});
const pkg = vi.hoisted(() => ({
  objects: [] as unknown[],
  data: null as unknown,
}));
vi.mock('./useStudioAccessSets.js', () => ({
  readPackageItems: vi.fn(async () => pkg.objects),
  useStudioAccessSets: () => pkg.data,
}));
const posture = vi.hoisted(() => ({ reason: null as null | 'installed' | 'viewer' }));
vi.mock('./StudioAccessSetsSection.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioAccessReadOnly: () => posture.reason,
}));

const security = vi.hoisted(() => ({ describeAccessOverview: vi.fn() }));
const adapter = vi.hoisted(() => ({ getClient: () => ({ security }) }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

import { StudioAccessOverviewSection } from './StudioAccessOverviewSection.js';

const PKG = 'com.acme.repair';

beforeEach(() => {
  posture.reason = null;
  pkg.objects = [
    item('repair_order', { label: 'Work order', sharingModel: 'private' }),
    item('repair_device', { label: '设备', sharingModel: 'public_read' }, true),
    item('repair_note', { label: '备注' }),
    item('repair_draft', { label: '草稿对象' }),
  ];
  const data: StudioAccessSetsData = {
    loading: false,
    error: null,
    positionsError: null,
    sets: [
      item('repair_viewer', { label: '查看', isDefault: true, objects: { repair_device: { allowRead: true } } }),
      item('repair_tech_set', { label: '技师权限', objects: { repair_order: { allowRead: true } } }),
    ],
    positions: [
      item('repair_tech', { label: '维修技师', permissionSets: ['repair_tech_set'] }),
      item('repair_lead', { label: '维修主管', permissionSets: ['repair_tech_set'] }),
    ],
    capabilities: [],
    declaredCapabilities: [],
    refresh: vi.fn(async () => {}),
  };
  pkg.data = data;
  security.describeAccessOverview.mockResolvedValue({
    organizationId: 'org1',
    positions: [],
    objects: [
      { object: 'repair_order', positions: ['everyone', 'other_pkg_role', 'repair_lead', 'repair_tech'], exceptionHolderCount: 0 },
      { object: 'repair_device', positions: ['everyone'], exceptionHolderCount: null },
      { object: 'repair_note', positions: [], exceptionHolderCount: 0 },
    ],
  });
});
afterEach(cleanup);

function renderSection() {
  return render(
    <MemoryRouter initialEntries={[`/studio/${PKG}/access-overview`]}>
      <StudioAccessOverviewSection packageId={PKG} readOnly={false} />
    </MemoryRouter>,
  );
}
const row = async (object: string) =>
  (await screen.findAllByTestId('studio-access-overview-row')).find((r) => r.getAttribute('data-object') === object)!;

describe('Studio 访问总览 (objectstack#41283)', () => {
  it('谁能用 is the server answer narrowed to the package positions; suggestion; 仅管理员; the records default', async () => {
    renderSection();
    expect(await screen.findByText('访问总览')).toBeInTheDocument();
    const order = await row('repair_order');
    // The served label wins over the authored one.
    expect(within(order).getByText('维修工单')).toBeInTheDocument();
    const who = within(order).getByTestId('studio-access-overview-who');
    expect([...who.querySelectorAll('a[data-position]')].map((a) => a.getAttribute('data-position'))).toEqual([
      'repair_lead',
      'repair_tech',
    ]);
    expect(who.querySelector('a[data-position="repair_tech"]')).toHaveAttribute(
      'href',
      `/studio/${PKG}/access-positions?position=repair_tech&tab=what`,
    );
    expect(within(order).getByTestId('studio-access-overview-records')).toHaveTextContent('只有负责人能看');
    expect(within(order).getByTestId('studio-access-overview-edit')).toHaveAttribute('href', `/studio/${PKG}/owd?object=repair_order`);

    const device = await row('repair_device');
    expect(within(device).getByTestId('studio-access-overview-suggested')).toHaveTextContent('建议给全体成员');
    expect(within(device).queryByTestId('studio-access-overview-admin-only')).toBeNull();
    expect(within(device).getByTestId('studio-access-overview-records')).toHaveTextContent('所有人能看');
    expect(within(device).getByTestId('studio-access-draft-chip')).toBeInTheDocument();

    const note = await row('repair_note');
    expect(within(note).getByTestId('studio-access-overview-admin-only')).toHaveTextContent('仅管理员');
    // Unset reads as private.
    expect(within(note).getByTestId('studio-access-overview-records')).toHaveTextContent('只有负责人能看');

    expect(security.describeAccessOverview).toHaveBeenCalledTimes(1);
  });

  it('an object the server does not list is said to be unpublished', async () => {
    renderSection();
    const draft = await row('repair_draft');
    expect(within(draft).getByTestId('studio-access-overview-unpublished')).toBeInTheDocument();
    expect(within(draft).queryByTestId('studio-access-overview-admin-only')).toBeNull();
  });

  it('read-only: the line, no 修改', async () => {
    posture.reason = 'installed';
    renderSection();
    await row('repair_order');
    expect(screen.getByTestId('studio-access-read-only')).toHaveAttribute('data-reason', 'installed');
    expect(screen.queryByTestId('studio-access-overview-edit')).toBeNull();
  });

  it('a refused overview read is said; the rows and their records default stay', async () => {
    security.describeAccessOverview.mockRejectedValue(new Error('Forbidden'));
    renderSection();
    expect(await screen.findByTestId('studio-access-overview-refused')).toHaveTextContent('Forbidden');
    const order = await row('repair_order');
    expect(within(order).queryByTestId('studio-access-overview-admin-only')).toBeNull();
    expect(within(order).getByTestId('studio-access-overview-records')).toHaveTextContent('只有负责人能看');
  });
});
