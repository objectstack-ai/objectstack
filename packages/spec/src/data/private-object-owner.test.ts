// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  isPrivateObjectWithoutReadableOwner,
  PRIVATE_OBJECT_OWNER_WAY_OUT,
  privateObjectOwnerWayOut,
} from './private-object-owner';

const unitOwned = (extra: Record<string, unknown> = {}) => ({ name: 'crm_asset', ownership: 'business_unit', ...extra });

/** Private, unless the override says otherwise. */
const own = (extra: Record<string, unknown> = {}) => ({ name: 'crm_asset', sharingModel: 'private', ...extra });
const OWNER_ID = { type: 'lookup', reference: 'sys_user' };

describe('[ADR-0117 D1] a private object needs an owner the platform can read', () => {
  it.each([
    ['declared private', unitOwned({ sharingModel: 'private' })],
    ['a custom object that declares no model, which resolves to private', unitOwned()],
    ['a value outside the four, which resolves to private', unitOwned({ sharingModel: 'nonsense' })],
    ['a system object that declares private', unitOwned({ name: 'sys_asset', isSystem: true, sharingModel: 'private' })],
    ['a declared owner_id field changes nothing: the owner named is the unit', unitOwned({ sharingModel: 'private', fields: { owner_id: { type: 'lookup' } } })],
  ])('true: %s', (_label, object) => {
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(true);
  });

  it.each([
    ['public_read', unitOwned({ sharingModel: 'public_read' })],
    ['public_read_write', unitOwned({ sharingModel: 'public_read_write' })],
    ['controlled_by_parent', unitOwned({ sharingModel: 'controlled_by_parent' })],
    ['a platform object that declares no model, which resolves to public', unitOwned({ name: 'sys_asset' })],
    ['owned by a user', { name: 'crm_asset', sharingModel: 'private', ownership: 'user' }],
    ['ownership not declared (user)', { name: 'crm_asset', sharingModel: 'private' }],
    ['not an object', undefined],
    ['a list', [unitOwned({ sharingModel: 'private' })]],
  ])('false: %s', (_label, object) => {
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(false);
  });
});

describe('a private object whose records carry no owner_id has no owner the platform can read', () => {
  it.each([
    ['ownership org', own({ ownership: 'org' })],
    ['ownership none', own({ ownership: 'none' })],
    ['ownership none, no model declared', { name: 'crm_asset', ownership: 'none' }],
    ['managedBy synced', own({ managedBy: 'synced' })],
    ['managedBy synced, ownership user', own({ managedBy: 'synced', ownership: 'user' })],
    ['managedBy config', own({ managedBy: 'config' })],
    ['systemFields false', own({ systemFields: false })],
    ['another field beside it', own({ ownership: 'none', fields: { name: { type: 'text' } } })],
  ])('true: %s', (_label, object) => {
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(true);
  });

  it.each([
    ['an owner_id field of its own', own({ ownership: 'none', fields: { owner_id: OWNER_ID } })],
    ['the same, as a field list', own({ ownership: 'none', fields: [{ name: 'owner_id', ...OWNER_ID }] })],
    ['a synced object with an owner_id field of its own', own({ managedBy: 'synced', fields: { owner_id: OWNER_ID } })],
    ['another model', own({ sharingModel: 'public_read', ownership: 'none' })],
    ['a platform object by name', own({ name: 'sys_asset', ownership: 'none' })],
    ['a platform object by flag', own({ isSystem: true, managedBy: 'config' })],
  ])('false: %s', (_label, object) => {
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(false);
  });

  it('each way out names what clears the object it is given for', () => {
    for (const ownership of ['business_unit', 'org', 'none']) {
      expect(privateObjectOwnerWayOut(own({ ownership }))).toBe(PRIVATE_OBJECT_OWNER_WAY_OUT);
      expect(isPrivateObjectWithoutReadableOwner(own({ ownership: 'user' }))).toBe(false);
    }
    for (const extra of [{ managedBy: 'synced' }, { managedBy: 'config' }, { systemFields: false }]) {
      const wayOut = privateObjectOwnerWayOut(own(extra));
      expect(wayOut).not.toContain("ownership: 'user'");
      expect(wayOut).toContain("'owner_id' field of its own");
      expect(isPrivateObjectWithoutReadableOwner(own({ ...extra, fields: { owner_id: OWNER_ID } }))).toBe(false);
      expect(isPrivateObjectWithoutReadableOwner(own({ ...extra, sharingModel: 'public_read' }))).toBe(false);
    }
  });
});
