// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';
import { PermissionSetSchema, describeAnchorForbiddenBits } from '@objectstack/spec/security';
import { objectPermissionNote } from './scaffold-permission-note.js';

// What `os g object` says about the grant a new object lacks
// (`scaffold-permission-note.ts`). A project made by `npm create objectstack`
// grants its own objects to every member through one `isDefault` set; an
// object generated after that is in no set, so members cannot open it, and
// the command names the set and prints the entry to add.

const MEMBER_SET = {
  name: 'acme_member',
  label: 'Member',
  isDefault: true,
  objects: { acme_company: { allowRead: true, allowCreate: true, allowEdit: true } },
};
const STAFF_SET = {
  name: 'acme_staff',
  label: 'Staff',
  objects: { acme_company: { allowRead: true, allowExport: true } },
};

/** The entry the note prints, as the object literal it is. */
const entryGrant = (entry: string) => new Function(`return ({ ${entry} });`)() as Record<string, Record<string, unknown>>;

describe('os g object: the permission set the new object needs', () => {
  it('names the set every member holds, and prints the entry to add to it', () => {
    const note = objectPermissionNote('acme_project', { permissions: [MEMBER_SET, STAFF_SET] });
    expect(note?.headline).toBe('No permission set grants acme_project yet: only an administrator can open it');
    expect(note?.lines.join(' ')).toContain("set 'acme_member' (`isDefault: true`)");
    // Only the member set is named: the staff set is not every member's.
    expect(note?.lines.join(' ')).not.toContain('acme_staff');
    expect(note?.entry).toBe("acme_project: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'own' },");
  });

  it('the entry, added to the member set, is a set the platform binds to every member', () => {
    const note = objectPermissionNote('acme_project', { permissions: [MEMBER_SET] });
    const objects = { ...MEMBER_SET.objects, ...entryGrant(note!.entry!) };
    const set = PermissionSetSchema.parse({ ...MEMBER_SET, objects });
    expect(Object.keys(set.objects)).toEqual(['acme_company', 'acme_project']);
    expect(describeAnchorForbiddenBits(set, 'everyone')).toBeNull();
    // CONTROL: the check refuses what a member set may not carry.
    expect(describeAnchorForbiddenBits({ ...set, objects: { ...objects, ...STAFF_SET.objects } }, 'everyone')).toMatch(
      /export/,
    );
  });

  it('says nothing when a set already grants the object, by name or by wildcard', () => {
    const granted = { ...MEMBER_SET, objects: { ...MEMBER_SET.objects, acme_project: { allowRead: true } } };
    expect(objectPermissionNote('acme_project', { permissions: [granted] })).toBeUndefined();
    const wildcard = { name: 'acme_all', label: 'All', objects: { '*': { allowRead: true } } };
    expect(objectPermissionNote('acme_project', { permissions: [wildcard] })).toBeUndefined();
    // Control: the same stack without the grant gets the note.
    expect(objectPermissionNote('acme_project', { permissions: [MEMBER_SET] })).toBeDefined();
  });

  it('with no set every member holds, lists the sets to pick from', () => {
    const other = { ...STAFF_SET, name: 'acme_ops' };
    const note = objectPermissionNote('acme_project', { permissions: [STAFF_SET, other] });
    expect(note?.lines.join(' ')).toContain("one of 'acme_staff' and 'acme_ops'");
    expect(note?.entry).toBeDefined();
  });

  it('reads the sets of a multi-package `preserve` stack from its package bodies', () => {
    // The shape `composeStacks(…, { manifest: 'preserve' })` writes: each
    // package's sets live on its body, and the top level carries none.
    const module = {
      manifest: { id: 'com.acme.core', name: 'core', namespace: 'acme', version: '1.0.0', type: 'module' },
      objects: [{ name: 'acme_company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } }],
      permissions: [MEMBER_SET],
    };
    const app = {
      manifest: { id: 'com.acme.app', name: 'app', namespace: 'acme', version: '1.0.0', type: 'app' },
      objects: [{ name: 'acme_project', label: 'Project', fields: { name: { type: 'text', label: 'Name' } } }],
    };
    const composed = JSON.parse(JSON.stringify(composeStacks(
      [defineStack(module as never, { strict: false }), defineStack(app as never, { strict: false })],
      { manifest: 'preserve' },
    ))) as Record<string, unknown>;
    // Vacuity guard: the sets are on a package body, not the top level.
    expect(composed.permissions).toBeUndefined();
    expect(JSON.stringify(composed.packages)).toContain('acme_member');

    const note = objectPermissionNote('acme_project', composed);
    expect(note?.lines.join(' ')).toContain("set 'acme_member' (`isDefault: true`)");
    expect(note?.entry).toBeDefined();
  });

  it('with no set at all, or no loaded config, names the command that writes one', () => {
    for (const config of [{}, { permissions: [] }, undefined]) {
      const note = objectPermissionNote('acme_project', config);
      expect(note?.lines.join(' ')).toContain('g permission NAME --object acme_project');
      expect(note?.entry).toBeUndefined();
    }
  });
});
