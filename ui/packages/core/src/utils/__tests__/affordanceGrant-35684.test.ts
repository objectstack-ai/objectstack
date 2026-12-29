/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** `resolveAffordanceGrant`, the grant half of a verdict (objectstack#35684). */
import { describe, it, expect } from 'vitest';
import { deletesOwnRowsOnly, OWN_ROW_DELETE_DOORS, ownRowDeleteField, ownRowDeleteOf, ownsOwnRowDoorRow, resolveAffordance, resolveAffordanceGrant, resolveOwnRowDelete } from '../affordanceGrants';
import type { SchemaLike } from '../managedBy';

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

/**
 * ADR-0148 D2 — `allowDeleteOwn`: a caller with no `delete` grant is offered
 * Delete on the records they own, through the data door, exactly where the
 * server's own admission reads the grant (`own-delete-admission.ts`).
 */
describe('ownRowDeleteOf on the allowDeleteOwn grant (ADR-0148 D2)', () => {
  const OBJECT = 'crm_expense';
  const schema = { name: OBJECT, fields: { name: { type: 'text' }, owner_id: { type: 'lookup' } } } as SchemaLike;
  const holder = (over: { delete?: boolean; objects?: Record<string, unknown>; operations?: string[] } = {}) => ({
    can: (_object: string, grant: string) => (grant === 'delete' ? over.delete === true : true),
    effectiveObjects: over.objects ?? { [OBJECT]: { allowRead: true, allowDeleteOwn: true } },
    getObjectApiOperations: () => over.operations,
  });
  const source = (over: Record<string, unknown> = {}) => ({ objectSchema: schema, objectName: OBJECT, perms: holder(), userId: 'u1', ...over });
  const SURFACES = ['recordDeleteOwn', 'rowDeleteOwn', 'listBulkDeleteOwn', 'relatedRowDelete'] as const;

  it.each(SURFACES)('%s: offered through the data door, on the caller\'s own rows alone', (surface) => {
    const own = ownRowDeleteOf(surface, source());
    expect(own?.through).toBe('data');
    expect(own?.verdict).toEqual({ allowed: true });
    expect(own?.owns({ id: 'r1', owner_id: 'u1' })).toBe(true);
    expect(own?.owns({ id: 'r2', owner_id: { id: 'u1', name: 'Ada' } })).toBe(true);
    expect(own?.owns({ id: 'r3', owner_id: 'u2' })).toBe(false);
    expect(own?.owns({ id: 'r4', owner_id: null })).toBe(false);
    expect(own?.owns({ id: 'r5' })).toBe(false);
    expect(own?.owns(null)).toBe(false);
  });

  it('a holder of the delete grant is left to the generic Delete', () => {
    const perms = holder({ delete: true, objects: { [OBJECT]: { allowDelete: true, allowDeleteOwn: true } } });
    for (const surface of SURFACES) expect(ownRowDeleteOf(surface, source({ perms }))).toBeNull();
    expect(ownRowDeleteField(source({ perms }))).toBeUndefined();
  });

  it('the grant counts only where the object states it: not from "*", not when absent, not without a known caller or a provider', () => {
    const none = (over: Record<string, unknown>) => expect(ownRowDeleteOf('rowDeleteOwn', source(over))).toBeNull();
    none({ perms: holder({ objects: { '*': { allowDeleteOwn: true } } }) });
    none({ perms: holder({ objects: { [OBJECT]: { allowRead: true } } }) });
    none({ perms: { can: () => true } });
    none({ perms: undefined });
    none({ userId: null });
  });

  it('not where records have no owner of their own, nor on a platform object, nor before the definition is known', () => {
    const none = (objectSchema: unknown, over: Record<string, unknown> = {}) =>
      expect(ownRowDeleteOf('rowDeleteOwn', source({ objectSchema, ...over }))).toBeNull();
    none({ name: OBJECT, fields: { name: { type: 'text' } } });
    none({ ...schema, sharingModel: 'controlled_by_parent' });
    none({ ...schema, security: { sharingModel: 'controlled_by_parent' } });
    none(null);
    none({ ...schema, name: 'sys_team' }, { objectName: 'sys_team', perms: holder({ objects: { sys_team: { allowDeleteOwn: true } } }) });
    expect(ownRowDeleteOf('rowDeleteOwn', source({ objectSchema: { name: OBJECT, fields: [{ name: 'owner_id' }] } }))).not.toBeNull();
  });

  it('the object\'s policy and API operations close it, and its row predicates ride along', () => {
    const visibleWhen = 'record.status == "draft"';
    expect(ownRowDeleteOf('rowDeleteOwn', source({ objectSchema: { ...schema, userActions: { delete: false } } }))).toBeNull();
    expect(ownRowDeleteOf('rowDeleteOwn', source({ perms: holder({ operations: ['list', 'get', 'update'] }) }))).toBeNull();
    expect(ownRowDeleteOf('rowDeleteOwn', source({ objectSchema: { ...schema, userActions: { delete: { visibleWhen } } } }))?.verdict.predicates)
      .toEqual({ visibleWhen });
  });

  it('a task or note keeps its own door, whatever the grant says', () => {
    const own = ownRowDeleteOf('rowDeleteOwn', source({ objectName: 'sys_task', objectSchema: { ...schema, name: 'sys_task' } }));
    expect(own?.through).toBe('door');
    expect(own?.owns({ owner_id: 'u1' })).toBe(true);
    expect(ownRowDeleteOf('relatedRowDelete', source({ objectName: 'sys_task', objectSchema: { ...schema, name: 'sys_task' } }))).toBeNull();
  });

  it('a list asks for the owner only where its Delete turns on it and the column is known to be stored', () => {
    expect(ownRowDeleteField(source())).toBe('owner_id');
    expect(ownRowDeleteField(source({ objectSchema: { name: OBJECT, fields: {} } }))).toBeUndefined();
    expect(ownRowDeleteField(source({ objectSchema: { ...schema, external: { object: 'expenses' } } }))).toBeUndefined();
    expect(ownRowDeleteField(source({ objectSchema: { ...schema, external: { columnMap: { rep_id: 'owner_id' } } } }))).toBe('owner_id');
  });

  it('the caller\'s whole say is told without the definition, for a surface whose definition is still loading', () => {
    expect(deletesOwnRowsOnly(source())).toBe(true);
    expect(deletesOwnRowsOnly(source({ perms: holder({ delete: true }) }))).toBe(false);
  });
});
