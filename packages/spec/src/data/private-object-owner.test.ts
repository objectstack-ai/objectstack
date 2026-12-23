// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { isPrivateObjectWithoutReadableOwner } from './private-object-owner';

const unitOwned = (extra: Record<string, unknown> = {}) => ({ name: 'crm_asset', ownership: 'business_unit', ...extra });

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
    ['ownership org', { name: 'crm_asset', sharingModel: 'private', ownership: 'org' }],
    ['ownership none', { name: 'crm_asset', sharingModel: 'private', ownership: 'none' }],
    ['not an object', undefined],
    ['a list', [unitOwned({ sharingModel: 'private' })]],
  ])('false: %s', (_label, object) => {
    expect(isPrivateObjectWithoutReadableOwner(object)).toBe(false);
  });
});
