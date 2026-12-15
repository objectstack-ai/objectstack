// objectstack#41280 — the high-privilege verdict as a code a client words in its own language.
import { describe, expect, it } from 'vitest';
import {
  anchorForbiddenBitOf,
  describeAnchorBit,
  describeAnchorForbiddenBits,
  describeHighPrivilegeBits,
  highPrivilegeBitOf,
} from './high-privilege';

const cases: Array<[string, any]> = [
  ['system permission', { systemPermissions: ['manage_users'] }],
  ['view all records', { objects: { account: { allowRead: true, viewAllRecords: true } } }],
  ['modify all records', { objects: { account: { modifyAllRecords: true } } }],
  ['view all fields', { objects: { account: { allowRead: true, viewAllFields: true } } }],
  ['delete', { objects: { account: { allowRead: true, allowDelete: true } } }],
  ['transfer', { objects: { account: { allowRead: true, allowTransfer: true } } }],
  ['export', { objects: { account: { allowRead: true, allowExport: true } } }],
  ['row shape', { object_permissions: JSON.stringify({ account: { allowDelete: true } }) }],
  ['safe', { objects: { account: { allowRead: true, allowCreate: true, allowEdit: true } } }],
];

describe('highPrivilegeBitOf (objectstack#41280)', () => {
  it.each(cases)('agrees with the sentence predicate: %s', (_name, def) => {
    const bit = highPrivilegeBitOf(def);
    expect(bit ? describeAnchorBit(bit) : null).toBe(describeHighPrivilegeBits(def));
  });

  it('names the object and the kind', () => {
    expect(highPrivilegeBitOf({ objects: { account: { viewAllFields: true } } })).toEqual({ kind: 'view_all_fields', object: 'account' });
    expect(highPrivilegeBitOf({ objects: { deal: { allowExport: true } } })).toEqual({ kind: 'export', object: 'deal' });
  });

  it('lists the unexcused system permissions and excuses an app-declared one', () => {
    expect(highPrivilegeBitOf({ systemPermissions: ['manage_users', 'crm.discount'] })).toEqual({
      kind: 'system_permissions',
      tokens: ['manage_users', 'crm.discount'],
    });
    expect(highPrivilegeBitOf({ systemPermissions: ['crm.discount'] }, { declaredCapabilities: ['crm.discount'] })).toBeNull();
  });
});

describe('anchorForbiddenBitOf (objectstack#41280)', () => {
  const guestCases: Array<[string, any]> = [
    ...cases,
    ['wildcard', { objects: { '*': { allowRead: true } } }],
    ['edit', { objects: { article: { allowRead: true, allowEdit: true } } }],
  ];
  it.each(guestCases)('guest tier agrees with the sentence predicate: %s', (_name, def) => {
    const bit = anchorForbiddenBitOf(def, 'guest');
    expect(bit ? describeAnchorBit(bit) : null).toBe(describeAnchorForbiddenBits(def, 'guest'));
  });

  it('guest does not excuse an app-declared capability; everyone does', () => {
    const def = { systemPermissions: ['crm.discount'] };
    const context = { declaredCapabilities: ['crm.discount'] };
    expect(anchorForbiddenBitOf(def, 'everyone', context)).toBeNull();
    expect(anchorForbiddenBitOf(def, 'guest', context)).toEqual({ kind: 'system_permissions', tokens: ['crm.discount'] });
  });

  it('codes the guest-only bits', () => {
    expect(anchorForbiddenBitOf({ objects: { '*': { allowRead: true } } }, 'guest')).toEqual({ kind: 'guest_wildcard' });
    expect(anchorForbiddenBitOf({ objects: { article: { allowRead: true, allowEdit: true } } }, 'guest')).toEqual({ kind: 'guest_edit', object: 'article' });
    expect(anchorForbiddenBitOf({ objects: { article: { allowRead: true, allowEdit: true } } }, 'everyone')).toBeNull();
  });
});
