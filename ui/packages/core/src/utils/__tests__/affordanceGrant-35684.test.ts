/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** `resolveAffordanceGrant`, the grant half of a verdict (objectstack#35684). */
import { describe, it, expect } from 'vitest';
import { OWN_ROW_DELETE_DOORS, ownsOwnRowDoorRow, resolveAffordance, resolveAffordanceGrant, resolveOwnRowDelete } from '../affordanceGrants';

const principal = (mayUpdate: boolean) => ({
  can: (_object: string, grant: string) => grant !== 'update' || mayUpdate,
  // The server's API allows no update on this object.
  getObjectApiOperations: () => ['read'],
});

describe('resolveAffordanceGrant (objectstack#35684)', () => {
  it('answers the grant alone, where the verdict also reads what the object allows', () => {
    const source = { objectName: 'orders', perms: principal(true) };
    expect(resolveAffordance('listInlineEdit', source).allowed).toBe(false);
    expect(resolveAffordanceGrant('listInlineEdit', source)).toBe(true);
    expect(resolveAffordanceGrant('listInlineEdit', { objectName: 'orders', perms: principal(false) })).toBe(false);
  });

  it('reads open with no object or no principal, as the verdict does', () => {
    expect(resolveAffordanceGrant('listInlineEdit', { perms: principal(false) })).toBe(true);
    expect(resolveAffordanceGrant('listInlineEdit', { objectName: 'orders' })).toBe(true);
  });
});

/**
 * objectstack#40996 — the own-row Delete through an owner's delete door: asked
 * only where the object has a door and the caller holds no delete grant, of
 * the create grant; offered on the rows whose owner column is the caller.
 */
describe('resolveOwnRowDelete and ownsOwnRowDoorRow (objectstack#40996)', () => {
  const member = (grants: { create: boolean; delete: boolean }) => ({
    can: (_object: string, grant: string) => (grant === 'delete' ? grants.delete : grant === 'create' ? grants.create : true),
  });

  it('a member with create and no delete on a task or note deletes through the door', () => {
    for (const objectName of ['sys_task', 'sys_note']) {
      for (const row of ['recordDeleteOwn', 'rowDeleteOwn', 'listBulkDeleteOwn'] as const) {
        expect(resolveOwnRowDelete(row, { objectName, perms: member({ create: true, delete: false }), userId: 'u1' })).toBe(true);
      }
    }
  });

  it('not with the delete grant (the generic Delete stands), not without create, not with no caller, not on an object with no door', () => {
    const source = (perms: ReturnType<typeof member>, objectName = 'sys_task', userId: string | null = 'u1') => ({ objectName, perms, userId });
    expect(resolveOwnRowDelete('rowDeleteOwn', source(member({ create: true, delete: true })))).toBe(false);
    expect(resolveOwnRowDelete('rowDeleteOwn', source(member({ create: false, delete: false })))).toBe(false);
    expect(resolveOwnRowDelete('rowDeleteOwn', source(member({ create: true, delete: false }), 'sys_task', null))).toBe(false);
    expect(resolveOwnRowDelete('rowDeleteOwn', source(member({ create: true, delete: false }), 'crm_account'))).toBe(false);
    // No permission provider: every grant reads open, so the generic Delete stands.
    expect(resolveOwnRowDelete('rowDeleteOwn', { objectName: 'sys_task', userId: 'u1' })).toBe(false);
  });

  it('a row is the caller\'s own by its owner column, stored or expanded', () => {
    expect(OWN_ROW_DELETE_DOORS.sys_task.ownerField).toBe('owner_id');
    expect(ownsOwnRowDoorRow('sys_task', { id: 't1', owner_id: 'u1' }, 'u1')).toBe(true);
    expect(ownsOwnRowDoorRow('sys_note', { id: 'n1', owner_id: { id: 'u1', name: 'Ada' } }, 'u1')).toBe(true);
    expect(ownsOwnRowDoorRow('sys_task', { id: 't1', owner_id: 'u2' }, 'u1')).toBe(false);
    expect(ownsOwnRowDoorRow('sys_task', { id: 't1' }, 'u1')).toBe(false);
    expect(ownsOwnRowDoorRow('sys_task', { id: 't1', owner_id: 'u1' }, null)).toBe(false);
    expect(ownsOwnRowDoorRow('crm_account', { id: 'a1', owner_id: 'u1' }, 'u1')).toBe(false);
  });
});
