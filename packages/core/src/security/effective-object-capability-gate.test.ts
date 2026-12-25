// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0066 D3/⑤] The capability half of the effective object-permission map:
// what an object's own `requiredPermissions` refuse a caller is withheld from
// that caller's map. plugin-security's `get-effective-object-permissions.test.ts`
// holds the judgement to the data door's; this file pins the pieces and the
// composition in `buildEffectiveObjectPermissions`.

import { describe, it, expect } from 'vitest';
import { objectPermissionGrants, type ObjectPermissionVerbTarget } from '@objectstack/spec/security';
import {
  capabilityRefusesOperation,
  refusedCapabilityClasses,
  withholdCapabilityRefusals,
  type CapabilityClass,
} from './effective-object-capability-gate.js';
import { buildEffectiveObjectPermissions } from './effective-object-permissions.js';

const held = (...capabilities: string[]) => new Set(capabilities);
const classes = (...names: CapabilityClass[]) => new Set(names);

describe('refusedCapabilityClasses', () => {
  it('a list gates every class, and every capability in it must be held', () => {
    expect(refusedCapabilityClasses(['a', 'b'], held('a'))).toEqual(classes('read', 'create', 'update', 'delete'));
    expect(refusedCapabilityClasses(['a', 'b'], held('a', 'b')).size).toBe(0);
  });

  it('a map gates only the classes it names', () => {
    expect(refusedCapabilityClasses({ create: ['a'] }, held())).toEqual(classes('create'));
    expect(refusedCapabilityClasses({ update: ['a'], delete: ['b'] }, held('b'))).toEqual(classes('update'));
  });

  it('a refused read also refuses update and delete, and leaves create to its own class', () => {
    expect(refusedCapabilityClasses({ read: ['a'] }, held())).toEqual(classes('read', 'update', 'delete'));
    expect(refusedCapabilityClasses({ read: ['a'], create: ['b'] }, held('b'))).toEqual(classes('read', 'update', 'delete'));
  });

  it('an object that declares nothing refuses nothing', () => {
    for (const none of [undefined, null, [], {}, { read: [] }, 'manage_users']) {
      expect(refusedCapabilityClasses(none, held()).size, JSON.stringify(none)).toBe(0);
    }
  });
});

describe('capabilityRefusesOperation', () => {
  it('composes the derived operations from the classes they write', () => {
    expect(capabilityRefusesOperation(classes('create'), 'upsert')).toBe(true);
    expect(capabilityRefusesOperation(classes('update'), 'upsert')).toBe(true);
    expect(capabilityRefusesOperation(classes('create'), 'import')).toBe(false);
    expect(capabilityRefusesOperation(classes('create', 'update'), 'import')).toBe(true);
    expect(capabilityRefusesOperation(classes('create', 'update'), 'bulk')).toBe(false);
    expect(capabilityRefusesOperation(classes('create', 'update', 'delete'), 'bulk')).toBe(true);
    expect(capabilityRefusesOperation(classes('update'), 'restore')).toBe(true);
    expect(capabilityRefusesOperation(classes('delete'), 'purge')).toBe(true);
  });

  it('refuses nothing when no class is refused', () => {
    expect(capabilityRefusesOperation(classes(), 'get')).toBe(false);
  });
});

describe('withholdCapabilityRefusals', () => {
  const grants = (entry: Record<string, unknown>, ...bits: ObjectPermissionVerbTarget[]) =>
    bits.map((bit) => objectPermissionGrants(entry as any, bit));

  it('lowers modifyAllRecords and keeps, as plain bits, the verbs it still grants', () => {
    const entry: Record<string, unknown> = { allowRead: true, modifyAllRecords: true, viewAllRecords: true };
    withholdCapabilityRefusals(entry, classes('update'));
    expect(entry).toMatchObject({ modifyAllRecords: false, viewAllRecords: true, allowDelete: true });
    expect(grants(entry, 'allowRead', 'allowDelete', 'allowEdit', 'allowTransfer')).toEqual([true, true, false, false]);
  });

  it('a refused read leaves neither bypass bit and no read, export, edit or delete', () => {
    const entry: Record<string, unknown> = {
      allowRead: true, allowExport: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    };
    withholdCapabilityRefusals(entry, classes('read', 'update', 'delete'));
    expect(entry).toMatchObject({ viewAllRecords: false, modifyAllRecords: false, allowCreate: true });
    expect(grants(entry, 'allowRead', 'allowExport', 'allowEdit', 'allowDelete', 'allowTransfer', 'allowRestoreOwnDeleted', 'manageRecycleBin'))
      .toEqual(Array(7).fill(false));
  });

  it('a refused create leaves modifyAllRecords, which grants no create', () => {
    const entry: Record<string, unknown> = { allowCreate: true, viewAllRecords: true, modifyAllRecords: true };
    withholdCapabilityRefusals(entry, classes('create'));
    expect(entry).toEqual({ allowCreate: false, viewAllRecords: true, modifyAllRecords: true });
  });

  it('a refused delete leaves manageRecycleBin and the own-restore it implies', () => {
    const entry: Record<string, unknown> = { allowRead: true, allowDelete: true, manageRecycleBin: true };
    withholdCapabilityRefusals(entry, classes('delete'));
    expect(entry).toEqual({ allowRead: true, allowDelete: false, manageRecycleBin: true });
    expect(grants(entry, 'manageRecycleBin', 'allowRestoreOwnDeleted')).toEqual([true, true]);
    // Modify All implied both: they are carried over when the bit is lowered.
    const all: Record<string, unknown> = { allowRead: true, modifyAllRecords: true };
    withholdCapabilityRefusals(all, classes('delete'));
    expect(grants(all, 'manageRecycleBin', 'allowRestoreOwnDeleted', 'allowEdit', 'allowDelete')).toEqual([true, true, true, false]);
  });

  it('adds no grant bit the entry does not state', () => {
    const entry: Record<string, unknown> = { allowRead: true };
    withholdCapabilityRefusals(entry, classes('read', 'update', 'delete'));
    expect(entry).toEqual({ allowRead: false });
  });
});

describe('buildEffectiveObjectPermissions with heldCapabilities', () => {
  const SCHEMAS: Record<string, any> = {
    open: { name: 'open' },
    sys_gated: { name: 'sys_gated', requiredPermissions: ['manage_settings'] },
    write_gated: { name: 'write_gated', requiredPermissions: { create: ['author'], update: ['author'], delete: ['author'] } },
  };
  const source = { allSchemas: () => Object.values(SCHEMAS), schemaOf: (name: string) => SCHEMAS[name] };
  const SUPER = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
  const MEMBER = [{ objects: { open: { allowRead: true }, sys_gated: { allowRead: true }, write_gated: { allowRead: true, allowEdit: true } } }];
  const ADMIN = [{ objects: { '*': SUPER } }];

  it('withholds a read grant the object refuses, and keeps the entry so no wildcard fallback offers it again', () => {
    const map: any = buildEffectiveObjectPermissions(MEMBER, { ...source, heldCapabilities: held() });
    expect(map.sys_gated.allowRead).toBe(false);
    expect(map.sys_gated.apiOperations).toEqual([]);
    expect(map.open).toMatchObject({ allowRead: true });
    expect(map.write_gated).toMatchObject({ allowRead: true, allowEdit: false });
  });

  it('comes after the super-user folds: the wildcard does not bring a refused verb back', () => {
    const map: any = buildEffectiveObjectPermissions(ADMIN, { ...source, heldCapabilities: held() });
    for (const bit of ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowTransfer'] as const) {
      expect(objectPermissionGrants(map.sys_gated, bit), bit).toBe(false);
    }
    expect(map.write_gated).toMatchObject({ allowRead: true });
    for (const bit of ['allowCreate', 'allowEdit', 'allowDelete', 'allowTransfer'] as const) {
      expect(objectPermissionGrants(map.write_gated, bit), `write_gated ${bit}`).toBe(false);
    }
    expect(map.write_gated.apiOperations).toEqual(expect.arrayContaining(['get', 'list']));
    for (const op of ['create', 'update', 'delete', 'upsert', 'bulk', 'import', 'restore', 'purge']) {
      expect(map.write_gated.apiOperations, op).not.toContain(op);
    }
    // The wildcard itself names no object, so no object's gate moves it.
    expect(map['*']).toMatchObject(SUPER);
  });

  it('with only update refused, apiOperations withholds restore while the bits of manageRecycleBin are kept whole', () => {
    const gated = { name: 'update_gated', requiredPermissions: { update: ['author'] } };
    const one = { allSchemas: () => [gated], schemaOf: (name: string) => (name === gated.name ? gated : undefined), heldCapabilities: held() };
    for (const [who, entry] of Object.entries({
      'plain grants': { allowRead: true, allowEdit: true, allowDelete: true, allowRestoreOwnDeleted: true, manageRecycleBin: true },
      'Modify All': SUPER,
    })) {
      const { update_gated: served }: any = buildEffectiveObjectPermissions([{ objects: { update_gated: entry } }], one);
      expect(served.apiOperations, who).toEqual(expect.arrayContaining(['get', 'list', 'delete', 'purge']));
      for (const op of ['update', 'restore']) expect(served.apiOperations, `${who} ${op}`).not.toContain(op);
      expect(served, who).toMatchObject({ allowEdit: false, allowDelete: true, manageRecycleBin: true });
      expect(served.allowRestoreOwnDeleted === true, who).toBe(false);
      // The spec's fold reads the own-restore off manageRecycleBin.
      expect(objectPermissionGrants(served, 'allowRestoreOwnDeleted'), who).toBe(true);
    }
  });

  it('a caller holding every capability gets the map unchanged', () => {
    for (const sets of [MEMBER, ADMIN]) {
      expect(buildEffectiveObjectPermissions(sets, { ...source, heldCapabilities: held('manage_settings', 'author') }))
        .toEqual(buildEffectiveObjectPermissions(sets, source));
    }
  });

  it('without heldCapabilities the map states what the sets grant', () => {
    const map: any = buildEffectiveObjectPermissions(MEMBER, source);
    expect(map.sys_gated).toMatchObject({ allowRead: true });
    expect(map.write_gated).toMatchObject({ allowRead: true, allowEdit: true });
  });
});
