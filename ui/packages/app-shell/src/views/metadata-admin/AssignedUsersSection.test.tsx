// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectui#2382 — the 已分配用户 section must count EFFECTIVE holders:
// direct grants ∪ holders of every position bound to the set. A
// direct-grants-only list told the admin "0 users" for any
// normally-administered set (positions are THE distribution channel in
// ADR-0090), right before they edit or delete it.
//
// objectui#7611 — by NAME, against the registry: grants are read by their
// `permission_set` name column, and the positions that distribute the set are
// the registry's position definitions whose `permissionSets` names it
// (ADR-0131 D4) — never `sys_position_permission_set` / `sys_position` rows.
// The fixture is a database with no `sys_permission_set` row at all
// (objectstack ADR-0131 D10, stage 6b-2-pre).
//
// objectstack#43085 — the section writes no new grant: a grant needs an end
// date and a reason, which Setup's Usage tab asks for, so the section offers
// no Add. The cases that pinned Add's request went with it; Remove's stay.

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DelegableScope } from '@object-ui/auth';
import { AssignedUsersSection } from './AssignedUsersSection';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => mockAdapter,
  useMetadata: () => mockMetadataStore,
}));
// The caller's delegable-scope report, as `useAuth().describeDelegableScope`
// answers it: none unless a case sets one, as outside a runtime that serves it.
let delegableRead: () => Promise<DelegableScope | null> = async () => null;
// The active organization, which the report is resolved in: none unless a case sets one.
let organizationFixture: { id: string } | null = null;
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      ...actual.useAuth(),
      activeOrganization: organizationFixture,
      describeDelegableScope: () => delegableRead(),
    }),
  };
});
// The section picks its copy by the console locale; English unless a case sets it.
let localeFixture: 'en-US' | 'zh-CN' = 'en-US';
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture,
}));

// The registry's position definitions — the binding is part of the definition.
const registryPositions = [
  { name: 'contributor', label: 'Contributor', permissionSets: ['showcase_contributor'] },
  { name: 'everyone', label: 'Everyone', permissionSets: ['member_default', 'showcase_contributor'] },
  { name: 'auditor', label: 'Auditor', permissionSets: ['showcase_auditor'] },
];
const mockMetadataStore = { ensureType: vi.fn(async () => registryPositions) };

const data: Record<string, any[]> = {
  sys_user_permission_set: [{ id: 'grant_1', permission_set: 'showcase_contributor', user_id: 'u_direct' }],
  sys_user_position: [
    { id: 'up_1', user_id: 'u_held', position: 'contributor' },
    // The direct grantee ALSO holds the position — must merge into one row.
    { id: 'up_2', user_id: 'u_direct', position: 'contributor' },
  ],
  sys_user: [
    { id: 'u_direct', name: 'Direct Dana', email: 'dana@example.com' },
    { id: 'u_held', name: 'Held Henry', email: 'henry@example.com' },
  ],
};

const mockAdapter = {
  find: vi.fn(async (object: string, query: any) => {
    const rows = data[object] ?? [];
    const filter = query?.$filter ?? {};
    return rows.filter((r) =>
      Object.entries(filter).every(([k, v]: [string, any]) => {
        if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.includes(r[k]);
        return r[k] === v;
      }),
    );
  }),
  create: vi.fn(),
  delete: vi.fn(),
};

describe('AssignedUsersSection — effective holders (objectui#2382)', () => {
  it('lists direct grantees AND position-held users, with via badges', async () => {
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);

    await waitFor(() => expect(screen.getByText('Direct Dana')).toBeTruthy());
    // Position-held user appears even with no direct grant.
    expect(screen.getByText('Held Henry')).toBeTruthy();
    // Count = deduped users (u_direct merged), not junction rows.
    expect(screen.getByText('2')).toBeTruthy();
    // Attribution badges.
    expect(screen.getAllByText('direct').length).toBeGreaterThan(0);
    // The chip reads the position's label from the registry (objectui#13477).
    expect(screen.getAllByText('via position Contributor').length).toBeGreaterThan(0);
  });

  it('a position held in two departments is one badge (objectstack#44073)', async () => {
    data.sys_user_position.push({ id: 'up_3', user_id: 'u_held', position: 'contributor', business_unit_id: 'bu_south' });
    try {
      render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
      const row = (await screen.findByText('Held Henry')).closest('li')!;
      expect(within(row).getAllByText('via position Contributor')).toHaveLength(1);
    } finally {
      data.sys_user_position.pop();
    }
  });

  it('surfaces the everyone-anchor binding as a note instead of enumerating members', async () => {
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() =>
      expect(screen.getByText(/every signed-in member holds this set/i)).toBeTruthy(),
    );
  });

  it('keeps the remove affordance only on direct grants', async () => {
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() => expect(screen.getByText('Held Henry')).toBeTruthy());
    // One removable (direct grant) row → exactly one Remove button.
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });
});

describe('AssignedUsersSection — by name, against the registry (objectui#7611)', () => {
  it('reads grants by the set NAME and the distributing positions from the registry', async () => {
    mockAdapter.find.mockClear();
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() => expect(screen.getByText('Held Henry')).toBeTruthy());

    const reads = mockAdapter.find.mock.calls.map(([object]) => object);
    // No catalog row is read to LIST holders.
    expect(reads).not.toContain('sys_position_permission_set');
    expect(reads).not.toContain('sys_position');
    expect(reads).not.toContain('sys_permission_set');
    const grantQuery = mockAdapter.find.mock.calls.find(([o]) => o === 'sys_user_permission_set')?.[1];
    expect(grantQuery?.$filter).toEqual({ permission_set: 'showcase_contributor' });
    expect(mockMetadataStore.ensureType).toHaveBeenCalledWith('position');
  });

  it('a position whose definition does not name the set contributes nobody', async () => {
    render(<AssignedUsersSection permissionSetName="showcase_auditor" />);
    // `auditor` names `showcase_auditor`, but nobody holds it in the fixture,
    // and the direct grant above is for another set: an empty list.
    await waitFor(() => expect(screen.getByText(/No users assigned yet/)).toBeTruthy());
  });
});

describe('AssignedUsersSection — a grant by name, on a database with no catalog row (objectui#7611)', () => {
  it('offers no Add, writes no grant and reads no sys_permission_set row (objectstack#43085)', async () => {
    mockAdapter.find.mockClear();
    mockAdapter.create.mockClear();
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() => expect(screen.getByText('Held Henry')).toBeTruthy());

    expect(screen.queryByText('Add user')).toBeNull();
    expect(mockAdapter.create).not.toHaveBeenCalled();
    const reads = mockAdapter.find.mock.calls.map(([object]) => object);
    expect(reads).not.toContain('sys_permission_set');
  });

  it('REMOVE deletes the direct grant by its row id', async () => {
    mockAdapter.delete.mockClear();
    render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() => expect(screen.getByText('Held Henry')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Remove'));
    // Remove confirms first (objectui#13408); the delete follows the confirm.
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));

    await waitFor(() => expect(mockAdapter.delete).toHaveBeenCalledTimes(1));
    expect(mockAdapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'grant_1');
  });
});

describe('AssignedUsersSection — reports each holders read to its host (objectui#13272)', () => {
  it('reports the listed count (direct grants and position holders, one per person) with the set it read', async () => {
    const onHoldersRead = vi.fn();
    render(<AssignedUsersSection permissionSetName="showcase_contributor" onHoldersRead={onHoldersRead} />);

    await waitFor(() => expect(onHoldersRead).toHaveBeenCalledWith(2, 'showcase_contributor'));
  });

  it('control: a set nobody holds reports 0', async () => {
    const onHoldersRead = vi.fn();
    render(<AssignedUsersSection permissionSetName="showcase_auditor" onHoldersRead={onHoldersRead} />);

    await waitFor(() => expect(onHoldersRead).toHaveBeenCalledWith(0, 'showcase_auditor'));
  });

  it('the read after a Remove reports again', async () => {
    const onHoldersRead = vi.fn();
    render(<AssignedUsersSection permissionSetName="showcase_contributor" onHoldersRead={onHoldersRead} />);
    await waitFor(() => expect(screen.getByText('Held Henry')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Remove'));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));

    await waitFor(() => expect(onHoldersRead).toHaveBeenCalledTimes(2));
  });

  it('a failed read reports nothing: it is not "held by nobody"', async () => {
    const onHoldersRead = vi.fn();
    mockAdapter.find.mockRejectedValueOnce(new Error('[Security] Access denied'));
    render(<AssignedUsersSection permissionSetName="showcase_contributor" onHoldersRead={onHoldersRead} />);

    await screen.findByTestId('assigned-users-read-failed');
    expect(onHoldersRead).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#30208 row 4 — a set the everyone position distributes said
 * 「已绑定到 everyone 锚点」: a position's machine name and an engine word, on a
 * page a business administrator reads. The note says who holds the set.
 */
describe('AssignedUsersSection — the everyone note says who holds the set (objectstack#30208)', () => {
  it('zh-CN: names every signed-in member, not the everyone anchor', async () => {
    localeFixture = 'zh-CN';
    try {
      const { container } = render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
      await waitFor(() => expect(screen.getByText('所有登录成员都持有此权限集。')).toBeTruthy());
      expect(container.textContent).not.toContain('锚点');
      expect(container.textContent).not.toContain('everyone');
    } finally {
      localeFixture = 'en-US';
    }
  });

  it('English: the same note, with no anchor word', async () => {
    const { container } = render(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    await waitFor(() => expect(screen.getByText('Every signed-in member holds this set.')).toBeTruthy());
    expect(container.textContent).not.toMatch(/anchor/i);
  });

  it('CONTROL: a set the everyone position does not distribute draws no note', async () => {
    localeFixture = 'zh-CN';
    try {
      render(<AssignedUsersSection permissionSetName="showcase_auditor" />);
      await waitFor(() => expect(screen.getByText(/还没有分配任何用户/)).toBeTruthy());
      expect(screen.queryByText('所有登录成员都持有此权限集。')).toBeNull();
    } finally {
      localeFixture = 'en-US';
    }
  });
});

describe('AssignedUsersSection — one holder of a name more than one package holds (objectstack#32537)', () => {
  const TWO = ['com.acme.crm', 'com.acme.sales'];
  const salesHolding = { packageId: 'com.acme.sales', holders: TWO };
  const grants = [
    { id: 'g_sales', permission_set: 'sales_rep', permission_set_package: 'com.acme.sales', user_id: 'u_sales' },
    { id: 'g_crm', permission_set: 'sales_rep', permission_set_package: 'com.acme.crm', user_id: 'u_crm' },
    // No column under two package holders: the resolver refuses it.
    { id: 'g_bare', permission_set: 'sales_rep', permission_set_package: null, user_id: 'u_bare' },
  ];
  const positions = [
    { name: 'sales_lead', label: 'Sales lead', _packageId: 'com.acme.sales', permissionSets: ['sales_rep'] },
    { name: 'crm_lead', label: 'CRM lead', _packageId: 'com.acme.crm', permissionSets: ['sales_rep'] },
  ];
  let restore: () => void = () => {};
  beforeEach(() => {
    const saved = { ...data };
    const savedPositions = [...registryPositions];
    data.sys_user_permission_set = [...saved.sys_user_permission_set, ...grants];
    data.sys_user_position = [
      ...saved.sys_user_position,
      { id: 'up_s', user_id: 'u_lead', position: 'sales_lead' },
      { id: 'up_c', user_id: 'u_crm_lead', position: 'crm_lead' },
    ];
    data.sys_user = [
      ...saved.sys_user,
      { id: 'u_sales', name: 'Sales Sam' },
      { id: 'u_crm', name: 'Crm Cora' },
      { id: 'u_bare', name: 'Bare Bo' },
      { id: 'u_lead', name: 'Lead Lee' },
      { id: 'u_crm_lead', name: 'Crm Lead Cy' },
    ];
    registryPositions.push(...positions);
    restore = () => {
      Object.assign(data, saved);
      registryPositions.splice(0, registryPositions.length, ...savedPositions);
    };
  });
  afterEach(() => restore());

  it("lists the grants and positions the resolver reads as this holder's, through the same by-name read", async () => {
    mockAdapter.find.mockClear();
    render(<AssignedUsersSection permissionSetName="sales_rep" holding={salesHolding} />);
    await waitFor(() => expect(screen.getByText('Sales Sam')).toBeTruthy());
    expect(screen.getByText('Lead Lee')).toBeTruthy();
    expect(screen.queryByText('Crm Cora')).toBeNull();
    expect(screen.queryByText('Crm Lead Cy')).toBeNull();
    // objectstack#32774 — the grant naming no package is no holder's: shown
    // apart as unresolved, never among this holder's rows.
    expect(within(screen.getByTestId('assigned-users-unresolved')).getByText('Bare Bo')).toBeTruthy();
    expect(screen.getAllByText('Bare Bo')).toHaveLength(1);
    const grantQuery = mockAdapter.find.mock.calls.find(([o]) => o === 'sys_user_permission_set')?.[1];
    expect(grantQuery?.$filter).toEqual({ permission_set: 'sales_rep' });
  });

  it("the environment's own set holds the grants that name no package", async () => {
    render(<AssignedUsersSection permissionSetName="sales_rep" holding={{ packageId: null, holders: [null, 'com.acme.crm'] }} />);
    await waitFor(() => expect(screen.getByText('Bare Bo')).toBeTruthy());
    expect(screen.queryByText('Crm Cora')).toBeNull();
    expect(screen.queryByTestId('assigned-users-unresolved')).toBeNull();
  });

  it('CONTROL: with no holding every grant of the name is listed', async () => {
    render(<AssignedUsersSection permissionSetName="sales_rep" />);
    await waitFor(() => expect(screen.getByText('Sales Sam')).toBeTruthy());
    expect(screen.getByText('Crm Cora')).toBeTruthy();
    expect(screen.getByText('Bare Bo')).toBeTruthy();
    expect(screen.queryByTestId('assigned-users-unresolved')).toBeNull();
  });
});

/**
 * objectstack#34741 (ADR-0090 D6/D12) — a set outside a delegated security
 * administrator's scope offers no Remove: the server's
 * delegated-administration gate refuses it (`DELEGATION_SCOPE_VIOLATION`),
 * and the section reads that from the server's own `my-delegable-scope`
 * report — the set is in no held scope's `assignablePermissionSets`. Every
 * other report, and no report, keeps Remove as before. (The section has
 * offered no Add under any report since objectstack#43085.)
 */
describe('AssignedUsersSection — a set outside a delegated scope offers no Remove (objectstack#34741)', () => {
  const scope = (assignablePermissionSets: string[]) => ({
    setName: 'security_officer',
    businessUnit: 'hq',
    includeSubtree: true,
    manageAssignments: true,
    assignablePermissionSets,
    businessUnitIds: ['bu_hq'],
  });
  /** A delegate whose two scopes allowlist other sets than the one shown. */
  const outsideReport: DelegableScope = {
    isTenantAdmin: false,
    scopes: [scope(['showcase_auditor']), scope(['member_default'])],
    placeableBusinessUnitIds: ['bu_hq'],
    assignablePositions: ['auditor'],
  };

  /** Render the set under `report`, and settle both the holders read and the report read. */
  let lastRerender: (ui: React.ReactElement) => void = () => {};
  async function renderUnder(report: Promise<DelegableScope | null>, permissionSetName = 'showcase_contributor') {
    delegableRead = () => report;
    lastRerender = render(<AssignedUsersSection permissionSetName={permissionSetName} />).rerender;
    await act(async () => {
      await report.catch(() => undefined);
    });
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  }

  afterEach(() => {
    delegableRead = async () => null;
    organizationFixture = null;
  });

  it('a delegate whose scopes allowlist the set elsewhere: no Remove on the direct grant', async () => {
    await renderUnder(Promise.resolve(outsideReport));
    // The holders are still listed: the read asks only to read.
    expect(screen.getByText('Direct Dana')).toBeTruthy();
    expect(screen.getByText('Held Henry')).toBeTruthy();
    expect(screen.queryByText('Add user')).toBeNull();
    expect(screen.queryByLabelText('Remove')).toBeNull();
  });

  it('a delegate, a set nobody holds: the empty state does not say to click Add', async () => {
    await renderUnder(Promise.resolve({ ...outsideReport, scopes: [scope(['member_default'])] }), 'showcase_auditor');
    expect(screen.getByText('No users assigned yet.')).toBeTruthy();
    expect(screen.queryByText(/Click "Add user"/)).toBeNull();
    expect(screen.queryByText('Add user')).toBeNull();
  });

  it('a delegate: an unresolved grant of the set offers no Remove either', async () => {
    const saved = data.sys_user_permission_set;
    const savedUsers = data.sys_user;
    data.sys_user_permission_set = [
      { id: 'g_bare', permission_set: 'sales_rep', permission_set_package: null, user_id: 'u_bare' },
    ];
    data.sys_user = [...savedUsers, { id: 'u_bare', name: 'Bare Bo' }];
    try {
      const holding = { packageId: 'com.acme.sales', holders: ['com.acme.crm', 'com.acme.sales'] };
      delegableRead = () => Promise.resolve(outsideReport);
      render(<AssignedUsersSection permissionSetName="sales_rep" holding={holding} />);
      const unresolved = await screen.findByTestId('assigned-users-unresolved');
      expect(within(unresolved).getByText('Bare Bo')).toBeTruthy();
      await waitFor(() => expect(screen.queryByTestId('assigned-users-unresolved-remove-u_bare')).toBeNull());
      expect(screen.queryByText('Add user')).toBeNull();
    } finally {
      data.sys_user_permission_set = saved;
      data.sys_user = savedUsers;
    }
  });

  it('a report read in another organization narrows nothing once the active organization changes', async () => {
    organizationFixture = { id: 'org_a' };
    await renderUnder(Promise.resolve(outsideReport));
    expect(screen.queryByLabelText('Remove')).toBeNull();

    // Switched to org_b, whose report is still in flight: org_a's is not answered for it.
    let settleB: (report: DelegableScope | null) => void = () => {};
    delegableRead = () => new Promise((resolve) => (settleB = resolve));
    organizationFixture = { id: 'org_b' };
    lastRerender(<AssignedUsersSection permissionSetName="showcase_contributor" />);
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);

    await act(async () => settleB(outsideReport));
    expect(screen.queryByLabelText('Remove')).toBeNull();
  });

  it('CONTROL: a delegate one of whose scopes allowlists the set keeps Remove', async () => {
    await renderUnder(
      Promise.resolve({ ...outsideReport, scopes: [scope(['showcase_auditor']), scope(['showcase_contributor'])] }),
    );
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: a tenant-level administrator keeps Remove', async () => {
    await renderUnder(
      Promise.resolve({ isTenantAdmin: true, scopes: [], placeableBusinessUnitIds: ['bu_hq'], assignablePositions: ['auditor'] }),
    );
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: an organization administrator (no delegated scope on the report) keeps Remove', async () => {
    await renderUnder(
      Promise.resolve({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: ['bu_hq'], assignablePositions: ['auditor'] }),
    );
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: no report (no runtime serves it) keeps Remove', async () => {
    await renderUnder(Promise.resolve(null));
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: a failed report read keeps Remove, and the server decides', async () => {
    await renderUnder(Promise.reject(new Error('my-delegable-scope unreachable')));
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });
});
