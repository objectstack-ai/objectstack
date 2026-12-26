// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35393 (ADR-0090 D6/D12) — a position outside a delegated
 * security administrator's scope offers no Add: the server's
 * delegated-administration gate refuses it (`DELEGATION_SCOPE_VIOLATION`),
 * and the section reads that from the server's own `my-delegable-scope`
 * report — the position is not among its `assignablePositions`. Remove follows
 * the report's `removableAssignments`, which names switched-off units too, and
 * goes with Add on a server that does not serve that list. Every other
 * report, and no report, keeps the controls as before. The rule
 * `AssignedUsersSection` gives a permission set (objectstack#34741).
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

/** The unit each holder's assignment names: one holder whose assignment names none unless a case sets more. */
let unitsFixture: Array<string | null> = [null];
const PEOPLE = ['Ada Auditor', 'Ben Broker', 'Cleo Clerk'];
const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') {
      return {
        data: unitsFixture.map((unit, i) => ({
          id: `up_${i + 1}`, user_id: `u_${i + 1}`, position: query?.$filter?.position, ...(unit ? { business_unit_id: unit } : {}),
        })),
      };
    }
    if (object === 'sys_user') {
      return { data: PEOPLE.map((name, i) => ({ id: `u_${i + 1}`, name, email: `${name[0].toLowerCase()}@example.com` })) };
    }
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
  unitsFixture = [null];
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

describe('PositionHoldersSection — Remove follows what the report says may be taken away, row by row', () => {
  const removableFor = () =>
    PEOPLE.filter((who) => screen.queryByText(who)?.closest('li')?.querySelector('[aria-label="Remove"]'));
  /** The scope's own unit is off: nothing may be given, and its assignments may still be taken away. */
  const switchedOff: DelegableScope = {
    isTenantAdmin: false,
    scopes: [{ ...scope, businessUnitIds: [] }],
    placeableBusinessUnitIds: [],
    assignablePositions: [],
    removableAssignments: [{ businessUnitIds: ['bu_hq', 'bu_closed'], positions: ['auditor'] }],
  };

  it('a scope that gives nowhere: Remove in its switched-off units only, and no Add', async () => {
    unitsFixture = ['bu_closed', 'bu_other', null];
    await renderUnder(Promise.resolve(switchedOff));
    expect(removableFor()).toEqual(['Ada Auditor']);
    expect(screen.queryByText('Add holder')).toBeNull();
  });

  it('Remove there deletes that assignment', async () => {
    unitsFixture = ['bu_other', 'bu_closed'];
    await renderUnder(Promise.resolve(switchedOff));
    fireEvent.click(screen.getByLabelText('Remove'));
    fireEvent.click(await screen.findByTestId('position-holder-remove-confirm'));
    await waitFor(() => expect(adapter.delete).toHaveBeenCalledWith('sys_user_position', 'up_2'));
  });

  it('a position the caller may assign: Add, and Remove only where one entry names both unit and position', async () => {
    unitsFixture = ['bu_hq', 'bu_west'];
    await renderUnder(Promise.resolve({
      ...outsideReport,
      assignablePositions: ['auditor', 'clerk'],
      placeableBusinessUnitIds: ['bu_hq', 'bu_west'],
      removableAssignments: [
        { businessUnitIds: ['bu_hq'], positions: ['auditor'] },
        { businessUnitIds: ['bu_west'], positions: ['clerk'] },
      ],
    }));
    expect(screen.getByText('Add holder')).toBeTruthy();
    expect(removableFor()).toEqual(['Ada Auditor']);
  });

  it('an entry that names no unit reaches every assignment, one without a unit too', async () => {
    unitsFixture = ['bu_hq', null];
    await renderUnder(Promise.resolve({ ...switchedOff, removableAssignments: [{ businessUnitIds: null, positions: ['auditor'] }] }));
    expect(removableFor()).toEqual(['Ada Auditor', 'Ben Broker']);
  });

  it('an empty list offers no Remove; a server that serves no list leaves Remove where Add is', async () => {
    unitsFixture = ['bu_hq'];
    const assigns = { ...outsideReport, assignablePositions: ['auditor'] };
    await renderUnder(Promise.resolve({ ...assigns, removableAssignments: [] }));
    expect(removableFor()).toEqual([]);
    cleanup();
    await renderUnder(Promise.resolve(assigns));
    expect(removableFor()).toEqual(['Ada Auditor']);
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
