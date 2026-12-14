// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35393 (ADR-0090 D6/D12) — a position outside a delegated
 * security administrator's scope offers no Add and no Remove: the server's
 * delegated-administration gate refuses both (`DELEGATION_SCOPE_VIOLATION`),
 * and the section reads that from the server's own `my-delegable-scope`
 * report — the position is not among its `assignablePositions`. Every other
 * report, and no report, keeps the controls as before. The rule
 * `AssignedUsersSection` gives a permission set (objectstack#34741).
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { DelegableScope } from '@object-ui/auth';

vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  RecordPickerDialog: () => null,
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

const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') {
      return { data: [{ id: 'up_1', user_id: 'u_1', position: query?.$filter?.position }] };
    }
    if (object === 'sys_user') return { data: [{ id: 'u_1', name: 'Ada Auditor', email: 'ada@example.com' }] };
    return { data: [] };
  }),
  create: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

import { PositionHoldersSection, outsideDelegatedPositionScope } from './PositionHoldersSection';

const scope = {
  setName: 'security_officer',
  businessUnit: 'hq',
  includeSubtree: true,
  manageAssignments: true,
  assignablePermissionSets: ['showcase_auditor'],
  businessUnitIds: ['bu_hq'],
};
/** A delegate who may assign `clerk` only. */
const outsideReport: DelegableScope = {
  isTenantAdmin: false,
  scopes: [scope],
  placeableBusinessUnitIds: ['bu_hq'],
  assignablePositions: ['clerk'],
};

/** Render the position under `report`, and settle both the holders read and the report read. */
let lastRerender: (ui: React.ReactElement) => void = () => {};
async function renderUnder(report: Promise<DelegableScope | null>, name = 'auditor') {
  delegableRead = () => report;
  lastRerender = render(<PositionHoldersSection name={name} />).rerender;
  await act(async () => {
    await report.catch(() => undefined);
  });
  await waitFor(() => expect(screen.getByText('Ada Auditor')).toBeTruthy());
}

afterEach(() => {
  delegableRead = async () => null;
  organizationFixture = null;
});

describe('PositionHoldersSection — a position outside a delegated scope offers no Add and no Remove (objectstack#35393)', () => {
  it('a delegate whose report does not list the position: holders listed, no Add, no Remove', async () => {
    await renderUnder(Promise.resolve(outsideReport));
    expect(screen.getByText('Ada Auditor')).toBeTruthy();
    expect(screen.queryByText('Add holder')).toBeNull();
    expect(screen.queryByLabelText('Remove')).toBeNull();
  });

  it('a report read in another organization narrows nothing once the active organization changes', async () => {
    organizationFixture = { id: 'org_a' };
    await renderUnder(Promise.resolve(outsideReport));
    expect(screen.queryByText('Add holder')).toBeNull();

    // Switched to org_b, whose report is still in flight: org_a's is not answered for it.
    let settleB: (report: DelegableScope | null) => void = () => {};
    delegableRead = () => new Promise((resolve) => (settleB = resolve));
    organizationFixture = { id: 'org_b' };
    lastRerender(<PositionHoldersSection name="auditor" />);
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);

    await act(async () => settleB(outsideReport));
    expect(screen.queryByText('Add holder')).toBeNull();
  });

  it('CONTROL: a delegate whose report lists the position keeps Add and Remove', async () => {
    await renderUnder(Promise.resolve({ ...outsideReport, assignablePositions: ['clerk', 'auditor'] }));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: a tenant-level administrator keeps Add and Remove', async () => {
    await renderUnder(Promise.resolve({ ...outsideReport, isTenantAdmin: true, scopes: [] }));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: an organization administrator (no delegated scope on the report) keeps Add and Remove', async () => {
    await renderUnder(Promise.resolve({ ...outsideReport, scopes: [] }));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: no report (no runtime serves it) keeps Add and Remove', async () => {
    await renderUnder(Promise.resolve(null));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });

  it('CONTROL: a failed report read keeps Add and Remove, and the server decides', async () => {
    await renderUnder(Promise.reject(new Error('my-delegable-scope unreachable')));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(screen.getAllByLabelText('Remove')).toHaveLength(1);
  });
});

describe('outsideDelegatedPositionScope (objectstack#35393)', () => {
  it('true only where the report names delegated scopes and does not list the position', () => {
    expect(outsideDelegatedPositionScope(outsideReport, 'auditor')).toBe(true);
    expect(outsideDelegatedPositionScope(outsideReport, 'clerk')).toBe(false);
    expect(outsideDelegatedPositionScope({ ...outsideReport, isTenantAdmin: true }, 'auditor')).toBe(false);
    expect(outsideDelegatedPositionScope({ ...outsideReport, scopes: [] }, 'auditor')).toBe(false);
    expect(outsideDelegatedPositionScope(null, 'auditor')).toBe(false);
  });
});
