// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { exceptionHolderCount, exceptionRowsOf, isLegacyOpenEnded, isRowOfSet, missingForAdd, orderRows, planException, planReAdd } from './exceptionsModel';

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

const rows = exceptionRowsOf({
  data: [
    { id: 'a', user_id: 'u1', permission_set: 's', organization_id: 'o', granted_by: 'adm' },
    // The same person twice (two apps' sets of one name read as one set): counted once.
    { id: 'b', user_id: 'u1', permission_set: 's', organization_id: 'o', granted_by: 'adm', permission_set_package: 'p' },
    { id: 'c', user_id: 'u2', permission_set: 's', organization_id: 'o', granted_by: 'adm', valid_from: iso(NOW + DAY) },
    { id: 'd', user_id: 'u3', permission_set: 's', organization_id: 'o', granted_by: 'adm', valid_until: iso(NOW - DAY) },
    { id: 'e', user_id: 'u4', permission_set: 's', organization_id: 'o', granted_by: null },
    { id: 'f', user_id: 'u5', permission_set: 's', organization_id: 'o', granted_by: null, reason: 'Covering east (written before 18.0)' },
    { id: '', user_id: 'u6', permission_set: 's' },
  ],
});

describe('personal exceptions model (objectstack#41281)', () => {
  it('parses rows and reads the system-grant rule', () => {
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(rows.filter((r) => r.system).map((r) => r.id)).toEqual(['e', 'f']);
  });

  it('counts people holding an exception now: not scheduled, ended or system rows, each person once', () => {
    expect(exceptionHolderCount(rows, NOW)).toBe(1);
  });

  it('only a legacy row is missing an end: not one the account was created with, by the server’s record alone', () => {
    const open = { permission_set: 's', organization_id: 'o', granted_by: 'adm' };
    const kinds = exceptionRowsOf({
      data: [
        { ...open, id: 'created', user_id: 'u1', granted_at_account_creation: true },
        { ...open, id: 'dated', user_id: 'u2', valid_until: iso(NOW + DAY) },
        { ...open, id: 'legacy', user_id: 'u3' },
        { ...open, id: 'legacy-null', user_id: 'u4', granted_at_account_creation: null },
        { ...open, id: 'system', user_id: 'u5', granted_by: null },
      ],
    });
    expect(kinds.filter(isLegacyOpenEnded).map((r) => r.id)).toEqual(['legacy', 'legacy-null']);
    // Missing an end first, then the soonest end, then no end by design, then the system's.
    expect(orderRows(kinds).map((r) => r.id)).toEqual(['legacy', 'legacy-null', 'dated', 'created', 'system']);
    // Still an exception, as the served count reads it.
    expect(exceptionHolderCount(kinds, NOW)).toBe(4);
  });

  it('a row naming another package’s set of the same name is not this set’s', () => {
    expect(isRowOfSet({ permissionSet: 's', permissionSetPackage: null }, 's', 'p')).toBe(true);
    expect(isRowOfSet({ permissionSet: 's', permissionSetPackage: 'p' }, 's', 'p')).toBe(true);
    expect(isRowOfSet({ permissionSet: 's', permissionSetPackage: 'q' }, 's', 'p')).toBe(false);
    expect(isRowOfSet({ permissionSet: 's', permissionSetPackage: 'q' }, 's', null)).toBe(true);
    expect(isRowOfSet({ permissionSet: 't', permissionSetPackage: null }, 's', null)).toBe(false);
  });

  it('plans an add: nothing for a person already listed, a replacement for an ended row', () => {
    expect(planException('u1', rows, NOW, 'o')).toBeNull();
    expect(planException('u2', rows, NOW, 'o')).toBeNull();
    expect(planException('u4', rows, NOW, 'o')).toBeNull();
    expect(planException('u3', rows, NOW, 'o')).toEqual({ userId: 'u3', replaces: 'd' });
    expect(planException('u7', rows, NOW, 'o')).toEqual({ userId: 'u7', replaces: null });
  });

  it('never plans to replace an ended row the platform maintains: the add is refused instead', () => {
    const ended = exceptionRowsOf({
      data: [
        { id: 'g', user_id: 'u8', permission_set: 's', organization_id: 'o', granted_by: null, valid_until: iso(NOW - DAY) },
        { id: 'h', user_id: 'u9', permission_set: 's', organization_id: 'o', granted_by: '', reason: 'old', valid_until: iso(NOW - DAY) },
      ],
    });
    expect(planException('u8', ended, NOW, 'o')).toEqual({ userId: 'u8', replaces: null, refusedSystemRow: true });
    expect(planException('u9', ended, NOW, 'o')).toEqual({ userId: 'u9', replaces: null, refusedSystemRow: true });
  });

  it('an add needs a person, an end and a reason, asked in that order', () => {
    expect(missingForAdd({ userId: null, endDay: null, reason: '' })).toBe('person');
    expect(missingForAdd({ userId: 'u', endDay: null, reason: '' })).toBe('end');
    expect(missingForAdd({ userId: 'u', endDay: '2027-01-01', reason: '  ' })).toBe('reason');
    expect(missingForAdd({ userId: 'u', endDay: '2027-01-01', reason: 'why' })).toBeNull();
  });

  it('plans a re-add as one batch: remove the ended row, then write the new one (objectstack#42597)', () => {
    expect(planReAdd('s', 'u3', 'd', '2027-01-01T00:00:00.000Z', '  Back  ')).toEqual([
      { object: 'sys_user_permission_set', action: 'delete', id: 'd' },
      { object: 'sys_user_permission_set', action: 'create', data: { user_id: 'u3', permission_set: 's', valid_until: '2027-01-01T00:00:00.000Z', reason: 'Back' } },
    ]);
  });
});
