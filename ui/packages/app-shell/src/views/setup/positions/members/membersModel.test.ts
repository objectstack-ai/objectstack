// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41278 — the Members tab's rules, without a render: the validity
 * window read the way the resolver reads it, the organization-calendar end day
 * (inclusive, stored as the next day's 00:00), the filters and their counts,
 * and which picks re-use an ended row.
 *
 * objectstack#41805 — the three plans of phase 2 (an edit is one update of
 * the changed columns; a move and a re-add are one atomic batch) and the
 * mapping of a refused batch's `failedOperation` back to the step it names.
 */

import { describe, expect, it } from 'vitest';
import {
  calendarZone,
  daysLeft,
  endDayOf,
  filterCounts,
  inFilter,
  editsInPlace,
  failedStepOf,
  isPickableEndDay,
  isRowAlreadyGone,
  isRowAlreadyThere,
  matchesSearch,
  memberRowsOf,
  newRowPayload,
  outsideDelegatedPositionScope,
  planAdditions,
  planEdit,
  planMove,
  planReAdd,
  statusOf,
  validUntilForEndDay,
  type MemberRow,
  delegatePlaceableUnits,
  isAuthorityRefusal,
  rowInDelegateScope,
} from './membersModel';

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function row(over: Partial<MemberRow> & { id: string; userId: string }): MemberRow {
  return {
    position: 'sales_rep',
    organizationId: 'org_1',
    businessUnitId: null,
    validFrom: null,
    validUntil: null,
    reason: '',
    delegatedFrom: null,
    grantedBy: null,
    createdAt: null,
    ...over,
  };
}

describe('the validity window, read as the resolver reads it', () => {
  it('ends a row AT its valid_until (exclusive) and starts it AT its valid_from (inclusive)', () => {
    expect(statusOf({ validFrom: null, validUntil: NOW }, NOW)).toBe('ended');
    expect(statusOf({ validFrom: null, validUntil: NOW + 1 }, NOW)).toBe('current');
    expect(statusOf({ validFrom: NOW, validUntil: null }, NOW)).toBe('current');
    expect(statusOf({ validFrom: NOW + 1, validUntil: null }, NOW)).toBe('scheduled');
  });

  it('fails an unparseable bound closed', () => {
    expect(statusOf({ validFrom: null, validUntil: Number.NaN }, NOW)).toBe('ended');
    expect(statusOf({ validFrom: Number.NaN, validUntil: null }, NOW)).toBe('ended');
  });

  it('reads the served rows, dropping one with no id or no user', () => {
    const rows = memberRowsOf({
      data: [
        { id: 'a', user_id: 'u1', valid_until: '2027-01-01T00:00:00.000Z', reason: ' cover ', delegated_from: 'u9' },
        { id: 'b' },
        { user_id: 'u2' },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a', userId: 'u1', reason: 'cover', delegatedFrom: 'u9' });
    expect(rows[0].validUntil).toBe(Date.parse('2027-01-01T00:00:00.000Z'));
  });
});

describe("the end day, on the organization's calendar", () => {
  it('stores an inclusive end day as the next day 00:00 in the zone', () => {
    expect(validUntilForEndDay('2027-03-31', 'UTC')).toBe('2027-04-01T00:00:00.000Z');
    expect(validUntilForEndDay('2027-03-31', 'Asia/Shanghai')).toBe('2027-03-31T16:00:00.000Z');
    // The day before New York's spring-forward: its midnight is still EST.
    expect(validUntilForEndDay('2027-03-13', 'America/New_York')).toBe('2027-03-14T05:00:00.000Z');
    // The day of it: the next midnight is EDT.
    expect(validUntilForEndDay('2027-03-14', 'America/New_York')).toBe('2027-03-15T04:00:00.000Z');
    expect(validUntilForEndDay('2027-02-30', 'UTC')).toBeNull();
  });

  it('shows a stored bound as the end day it was picked as', () => {
    for (const zone of ['UTC', 'Asia/Shanghai', 'America/New_York', 'Europe/London']) {
      for (const day of ['2027-03-13', '2027-03-14', '2027-10-31', '2027-12-31']) {
        expect(endDayOf(Date.parse(validUntilForEndDay(day, zone)!), zone)).toBe(day);
      }
    }
  });

  it('counts days left on the calendar: 0 on the last day', () => {
    const zone = 'Asia/Shanghai';
    // NOW is 2026-12-14 11:00 in Shanghai.
    expect(daysLeft({ validUntil: Date.parse(validUntilForEndDay('2026-12-14', zone)!) }, NOW, zone)).toBe(0);
    expect(daysLeft({ validUntil: Date.parse(validUntilForEndDay('2026-12-20', zone)!) }, NOW, zone)).toBe(6);
    expect(daysLeft({ validUntil: null }, NOW, zone)).toBeNull();
  });

  it('lets today or a later day be picked, never an earlier one', () => {
    expect(isPickableEndDay('2026-12-14', NOW, 'UTC')).toBe(true);
    expect(isPickableEndDay('2026-12-13', NOW, 'UTC')).toBe(false);
    expect(isPickableEndDay('not a day', NOW, 'UTC')).toBe(false);
  });

  it('counts in UTC when the zone is unknown or not one the runtime knows', () => {
    expect(calendarZone(undefined)).toBe('UTC');
    expect(calendarZone('Mars/Olympus')).toBe('UTC');
    expect(calendarZone('Asia/Shanghai')).toBe('Asia/Shanghai');
  });
});

describe('the filters and their counts', () => {
  const zone = 'UTC';
  const rows = [
    row({ id: 'long', userId: 'u1' }),
    row({ id: 'soon', userId: 'u2', validUntil: NOW + 10 * DAY }),
    row({ id: 'edge', userId: 'u3', validUntil: Date.parse(validUntilForEndDay('2027-01-13', zone)!) }),
    row({ id: 'late', userId: 'u4', validUntil: Date.parse(validUntilForEndDay('2027-01-14', zone)!) }),
    row({ id: 'deleg', userId: 'u5', validUntil: NOW + 5 * DAY, delegatedFrom: 'u1' }),
    row({ id: 'ended', userId: 'u6', validUntil: NOW - DAY }),
    row({ id: 'ended-deleg', userId: 'u7', validUntil: NOW - DAY, delegatedFrom: 'u1' }),
  ];

  it('puts every row not ended under Current, and ended rows only under Ended', () => {
    expect(rows.filter((r) => inFilter(r, 'current', NOW, zone)).map((r) => r.id)).toEqual([
      'long',
      'soon',
      'edge',
      'late',
      'deleg',
    ]);
    expect(rows.filter((r) => inFilter(r, 'ended', NOW, zone)).map((r) => r.id)).toEqual(['ended', 'ended-deleg']);
  });

  it('calls a row ending soon when at most 30 days are left', () => {
    expect(rows.filter((r) => inFilter(r, 'endingSoon', NOW, zone)).map((r) => r.id)).toEqual(['soon', 'edge', 'deleg']);
  });

  it('counts each pill as its filter lists', () => {
    expect(filterCounts(rows, NOW, zone)).toEqual({ current: 5, endingSoon: 3, delegation: 1, ended: 2 });
  });

  it('searches case folded across what the row shows; empty matches all', () => {
    expect(matchesSearch('ADA', ['Ada Lovelace', null])).toBe(true);
    expect(matchesSearch('华东', ['王芳', '跟随本人（华东销售部）'])).toBe(true);
    expect(matchesSearch('x', ['Ada'])).toBe(false);
    expect(matchesSearch('  ', [])).toBe(true);
  });
});

describe('adding re-uses an ended row instead of tripping the unique index', () => {
  const rows = [
    row({ id: 'held', userId: 'u1' }),
    row({ id: 'scheduled', userId: 'u2', validFrom: NOW + DAY }),
    row({ id: 'over', userId: 'u3', validUntil: NOW - DAY }),
    row({ id: 'elsewhere', userId: 'u4', validUntil: NOW - DAY, organizationId: 'org_2' }),
  ];

  it('skips a holder, replaces an ended row of the organization, and writes a fresh row otherwise', () => {
    expect(planAdditions(['u1', 'u2', 'u3', 'u4', 'u5', 'u3'], rows, null, NOW, 'org_1')).toEqual([
      { userId: 'u3', replaces: 'over' },
      { userId: 'u4', replaces: null },
      { userId: 'u5', replaces: null },
    ]);
  });

  it('[#44073] judges the department the add is for: a row in another one, or without one, neither skips nor is replaced', () => {
    const inUnits = [
      row({ id: 'east', userId: 'u1', businessUnitId: 'bu_east' }),
      row({ id: 'east_over', userId: 'u2', businessUnitId: 'bu_east', validUntil: NOW - DAY }),
      row({ id: 'none', userId: 'u3' }),
    ];
    const people = ['u1', 'u2', 'u3'];
    expect(planAdditions(people, inUnits, 'bu_east', NOW, 'org_1')).toEqual([
      { userId: 'u2', replaces: 'east_over' },
      { userId: 'u3', replaces: null },
    ]);
    expect(planAdditions(people, inUnits, 'bu_south', NOW, 'org_1')).toEqual(people.map((userId) => ({ userId, replaces: null })));
    expect(planAdditions(people, inUnits, null, NOW, 'org_1')).toEqual([
      { userId: 'u1', replaces: null },
      { userId: 'u2', replaces: null },
    ]);
  });

  it('writes only the parts the admin gave', () => {
    expect(newRowPayload('sales_rep', 'u1', { validUntil: null, businessUnitId: null, reason: '  ' })).toEqual({
      user_id: 'u1',
      position: 'sales_rep',
    });
    expect(
      newRowPayload('sales_rep', 'u1', { validUntil: '2027-04-01T00:00:00.000Z', businessUnitId: 'bu_1', reason: ' new ' }),
    ).toEqual({ user_id: 'u1', position: 'sales_rep', valid_until: '2027-04-01T00:00:00.000Z', business_unit_id: 'bu_1', reason: 'new' });
  });
});

describe('refusals another writer caused are told by their code', () => {
  it('reads a duplicate on create and a missing row on delete, at either level of the error', () => {
    expect(isRowAlreadyThere({ code: 'UNIQUE_VIOLATION' })).toBe(true);
    expect(isRowAlreadyThere({ details: { code: 'DUPLICATE_RECORD' } })).toBe(true);
    expect(isRowAlreadyThere({ code: 'PERMISSION_DENIED', httpStatus: 409 })).toBe(false);
    expect(isRowAlreadyGone({ code: 'RECORD_NOT_FOUND' })).toBe(true);
    expect(isRowAlreadyGone({ httpStatus: 404 })).toBe(true);
    expect(isRowAlreadyGone({ code: 'DELEGATION_SCOPE_VIOLATION', httpStatus: 404 })).toBe(false);
    expect(isRowAlreadyGone(new Error('boom'))).toBe(false);
  });
});

describe('a position outside a delegated scope', () => {
  const scope = { setName: 's', businessUnit: 'b', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: [] };
  it('is outside only where the report names scopes and not the position', () => {
    expect(outsideDelegatedPositionScope(null, 'auditor')).toBe(false);
    expect(
      outsideDelegatedPositionScope({ isTenantAdmin: true, scopes: [scope], placeableBusinessUnitIds: [], assignablePositions: [] }, 'auditor'),
    ).toBe(false);
    expect(
      outsideDelegatedPositionScope({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] }, 'auditor'),
    ).toBe(false);
    expect(
      outsideDelegatedPositionScope(
        { isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: [], assignablePositions: ['sales_rep'] },
        'auditor',
      ),
    ).toBe(true);
  });
});

describe('objectstack#41805 — an edit in place is one update of the columns that changed', () => {
  const zone = 'Asia/Shanghai';
  // Shown as the end day 2027-03-31: stored as the next day's Shanghai midnight.
  const until = Date.parse('2027-03-31T16:00:00.000Z');
  const held = row({ id: 'r1', userId: 'u1', validUntil: until, businessUnitId: 'bu_east', reason: 'acting' });
  const same = { endDay: '2027-03-31', businessUnitId: 'bu_east', reason: 'acting' };

  it('changing only the end day writes only valid_until, the next day’s 00:00 in the zone', () => {
    expect(planEdit(held, { ...same, endDay: '2027-06-30' }, zone)).toEqual({ valid_until: '2027-06-30T16:00:00.000Z' });
  });

  it('a save that changed nothing writes nothing, and an untouched day never moves a stored instant', () => {
    expect(planEdit(held, same, zone)).toBeNull();
    const odd = row({ id: 'r2', userId: 'u1', validUntil: Date.parse('2027-03-31T09:30:00.000Z') });
    expect(planEdit(odd, { endDay: '2027-03-31', businessUnitId: null, reason: '' }, zone)).toBeNull();
  });

  it('long-term, following the person and a cleared note write nulls', () => {
    expect(planEdit(held, { endDay: null, businessUnitId: null, reason: '  ' }, zone)).toEqual({
      valid_until: null,
      business_unit_id: null,
      reason: null,
    });
  });
});

describe('objectstack#41805 — a move and a re-add are one atomic batch', () => {
  const zone = 'UTC';
  const choice = { endDay: null, businessUnitId: 'bu_east', reason: 'promoted' };
  const current = row({ id: 'r1', userId: 'u1', businessUnitId: 'bu_east' });

  it('a move removes the row it leaves, then writes the row of the new position', () => {
    const plan = planMove(current, 'sales_rep', 'sales_manager', [], choice, NOW, zone);
    expect(plan).toEqual({
      operations: [
        { object: 'sys_user_position', action: 'delete', id: 'r1' },
        {
          object: 'sys_user_position',
          action: 'create',
          data: { user_id: 'u1', position: 'sales_manager', business_unit_id: 'bu_east', reason: 'promoted' },
        },
      ],
      steps: ['removal', 'assignment'],
    });
  });

  it("a person's ended row of the new position is removed in the same batch, before the new row", () => {
    const ended = row({ id: 'old_mgr', userId: 'u1', position: 'sales_manager', businessUnitId: 'bu_east', validUntil: NOW - DAY });
    const plan = planMove(current, 'sales_rep', 'sales_manager', [ended], choice, NOW, zone);
    expect(plan).not.toBeTypeOf('string');
    if (typeof plan === 'string') return;
    expect(plan.operations.map((o) => [o.action, o.id ?? null])).toEqual([
      ['delete', 'r1'],
      ['delete', 'old_mgr'],
      ['create', null],
    ]);
    expect(plan.steps).toEqual(['removal', 'endedRemoval', 'assignment']);
  });

  it('a person who already holds the new position, or a move onto the same one, is refused before any write', () => {
    const holding = row({ id: 'mgr', userId: 'u1', position: 'sales_manager', businessUnitId: 'bu_east' });
    expect(planMove(current, 'sales_rep', 'sales_manager', [holding], choice, NOW, zone)).toBe('alreadyHolds');
    expect(planMove(current, 'sales_rep', 'sales_rep', [], choice, NOW, zone)).toBe('samePosition');
  });

  it('[#44073] a row of the new position in another department neither refuses the move nor is removed by it', () => {
    const south = row({ id: 'south', userId: 'u1', position: 'sales_manager', businessUnitId: 'bu_south' });
    const southEnded = { ...south, validUntil: NOW - DAY };
    for (const there of [south, southEnded]) {
      const plan = planMove(current, 'sales_rep', 'sales_manager', [there], choice, NOW, zone);
      expect(plan).toMatchObject({ steps: ['removal', 'assignment'] });
    }
  });

  it('re-adding a person whose row has ended removes that row and writes a fresh one, in one batch', () => {
    expect(planReAdd('sales_rep', 'u6', 'ended_row', { endDay: '2027-03-31', businessUnitId: null, reason: '' }, zone)).toEqual({
      operations: [
        { object: 'sys_user_position', action: 'delete', id: 'ended_row' },
        { object: 'sys_user_position', action: 'create', data: { user_id: 'u6', position: 'sales_rep', valid_until: '2027-04-01T00:00:00.000Z' } },
      ],
      steps: ['endedRemoval', 'assignment'],
    });
  });
});

describe("objectstack#41805 — a refused batch's failedOperation names the step", () => {
  const plan = {
    operations: [],
    steps: ['removal', 'endedRemoval', 'assignment'] as const,
  } as unknown as Parameters<typeof failedStepOf>[1];

  it('reads the index the client SDK carries on details, and the flat body', () => {
    expect(failedStepOf({ details: { failedOperation: { index: 0, object: 'sys_user_position' } } }, plan)).toBe('removal');
    expect(failedStepOf({ details: { failedOperation: { index: 2 } } }, plan)).toBe('assignment');
    expect(failedStepOf({ failedOperation: { index: 1 } }, plan)).toBe('endedRemoval');
  });

  it('a refusal of the request as a whole, or an index outside the plan, names no step', () => {
    expect(failedStepOf({ code: 'BATCH_NOT_ATOMIC' }, plan)).toBeNull();
    expect(failedStepOf({ details: { failedOperation: { index: 3 } } }, plan)).toBeNull();
    expect(failedStepOf(null, plan)).toBeNull();
  });
});

describe('objectstack#41805 — who may edit a row in place', () => {
  const scope = { setName: 's', businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: [] };
  it('a tenant-level administrator and a delegate who manages assignments; the server decides with no report', () => {
    expect(editsInPlace(null)).toBe(true);
    expect(editsInPlace({ isTenantAdmin: true, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] })).toBe(true);
    expect(editsInPlace({ isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: [], assignablePositions: [] })).toBe(true);
  });
  it('not an organization administrator, whose right creates and removes rows only', () => {
    expect(editsInPlace({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] })).toBe(false);
    expect(
      editsInPlace({ isTenantAdmin: false, scopes: [{ ...scope, manageAssignments: false }], placeableBusinessUnitIds: [], assignablePositions: [] }),
    ).toBe(false);
  });
});

describe('objectstack#42593 — what a delegated administrator may change', () => {
  const scope = { setName: 's', businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: ['bu_east'] };

  it('a delegate places people in their own departments; anyone else is not narrowed here', () => {
    expect(delegatePlaceableUnits({ isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: ['bu_east'], assignablePositions: [] })).toEqual(['bu_east']);
    expect(delegatePlaceableUnits({ isTenantAdmin: true, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] })).toBeNull();
    expect(delegatePlaceableUnits({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] })).toBeNull();
    expect(delegatePlaceableUnits(null)).toBeNull();
  });

  it('a delegate changes only a row anchored in their departments', () => {
    expect(rowInDelegateScope({ businessUnitId: 'bu_east' }, ['bu_east'])).toBe(true);
    expect(rowInDelegateScope({ businessUnitId: 'bu_south' }, ['bu_east'])).toBe(false);
    expect(rowInDelegateScope({ businessUnitId: null }, ['bu_east'])).toBe(false);
    expect(rowInDelegateScope({ businessUnitId: null }, null)).toBe(true);
  });

  it('a refusal for the caller\'s authority: a 403 or a code that says so', () => {
    expect(isAuthorityRefusal({ code: 'PERMISSION_DENIED' })).toBe(true);
    expect(isAuthorityRefusal({ code: 'DELEGATION_SCOPE_VIOLATION', httpStatus: 403 })).toBe(true);
    expect(isAuthorityRefusal({ httpStatus: 403 })).toBe(true);
    expect(isAuthorityRefusal({ code: 'UNIQUE_VIOLATION', httpStatus: 409 })).toBe(false);
    expect(isAuthorityRefusal(new Error('boom'))).toBe(false);
  });
});
