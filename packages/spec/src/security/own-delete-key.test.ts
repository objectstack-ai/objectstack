// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D5] The object key `allowDeleteOwn`: what a set may say with it,
 * what it implies and what implies it, and the bindings that may carry it. That
 * a delete honours it is the runtime's to show
 * (`own-record-delete.dogfood.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { PermissionExtensionSchema } from './permission-extension.zod';
import { PermissionSetSchema } from './permission.zod';
import { anchorForbiddenBitOf, describeHighPrivilegeBits } from './high-privilege';
import { objectPermissionGrants } from './object-permission-grants';
import { OBJECT_PERMISSION_VERBS } from './object-permission-verbs';

const own = { allowRead: true, allowDeleteOwn: true };
const setOf = (objects: Record<string, unknown>) => ({ name: 'crm_everyone', label: 'Everyone', objects });
const issuesOf = (result: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) =>
  (result.error?.issues ?? []).map((i) => ({ path: i.path.join('.'), message: i.message }));

describe('allowDeleteOwn: what a permission set may say', () => {
  it('is kept as written, and is absent when it is not written', () => {
    expect(PermissionSetSchema.parse(setOf({ note: own })).objects.note).toMatchObject({ allowDeleteOwn: true, allowDelete: false });
    expect(PermissionSetSchema.parse(setOf({ note: { allowRead: true } })).objects.note).not.toHaveProperty('allowDeleteOwn');
  });

  it('is refused without read on the same entry, at its own path', () => {
    const issues = issuesOf(PermissionSetSchema.safeParse(setOf({ note: { allowDeleteOwn: true } })));
    expect(issues.map((i) => i.path)).toEqual(['objects.note.allowDeleteOwn']);
    expect(issues[0].message).toMatch(/without read/);
  });

  it('is refused on the \'*\' entry, in a set and in an extension; `false` there is not', () => {
    for (const schema of [PermissionSetSchema, PermissionExtensionSchema]) {
      const base = schema === PermissionSetSchema ? setOf({}) : { extend: 'crm_everyone' };
      const refused = issuesOf(schema.safeParse({ ...base, objects: { '*': own } }));
      expect(refused.map((i) => i.path), schema.description).toContain('objects.*.allowDeleteOwn');
    }
    expect(PermissionSetSchema.safeParse(setOf({ '*': { allowRead: true, allowDeleteOwn: false } })).success).toBe(true);
  });
});

describe('allowDeleteOwn: the fold', () => {
  it('is granted by itself, by allowDelete and by Modify All, each with read', () => {
    const grants = (entry: Record<string, unknown>) => objectPermissionGrants(entry as never, 'allowDeleteOwn');
    expect(grants(own)).toBe(true);
    expect(grants({ allowRead: true, allowDelete: true })).toBe(true);
    expect(grants({ modifyAllRecords: true })).toBe(true);
    expect(grants({ allowDeleteOwn: true })).toBe(false);
    expect(grants({ allowRead: true, allowEdit: true })).toBe(false);
  });

  it('never grants allowDelete, and no operation maps to it', () => {
    expect(objectPermissionGrants(own as never, 'allowDelete')).toBe(false);
    expect(Object.values(OBJECT_PERMISSION_VERBS)).not.toContain('allowDeleteOwn');
  });
});

describe('allowDeleteOwn: the bindings that may carry it', () => {
  const everyone = { objects: { note: { ...own, allowEdit: true, allowRestoreOwnDeleted: true } } };
  it('a set bound to everyone may', () => {
    expect(describeHighPrivilegeBits(everyone)).toBeNull();
    expect(anchorForbiddenBitOf(everyone, 'everyone')).toBeNull();
  });

  it('a set bound to guest may not, and allowDelete stays refused on both', () => {
    expect(anchorForbiddenBitOf({ objects: { note: own } }, 'guest')).toEqual({ kind: 'guest_delete_own', object: 'note' });
    for (const anchor of ['everyone', 'guest'] as const) {
      expect(anchorForbiddenBitOf({ objects: { note: { allowRead: true, allowDelete: true } } }, anchor), anchor)
        .toMatchObject({ object: 'note' });
    }
  });
});
