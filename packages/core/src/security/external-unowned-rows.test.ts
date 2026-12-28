// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0090 D11] An external member reads and writes a record without an owner
// only by a row rule: which objects the rule covers, and who meets it.

import { describe, it, expect } from 'vitest';
import { EXTERNAL_READ_GRANT_KEY, EXTERNAL_WRITE_GRANT_KEY } from './external-owd-floor.js';
import { externalNeedsRowRule, isUnownedBusinessObject } from './external-unowned-rows.js';

const catalogue = (extra: Record<string, unknown> = {}) =>
  ({ name: 'crm_catalogue', sharingModel: 'public_read_write', fields: { name: {} }, ...extra });

describe('a business object without an owner', () => {
  it.each([
    ['ownership none', catalogue({ ownership: 'none' })],
    ['ownership user, synced, without the column', catalogue({ ownership: 'user', managedBy: 'synced' })],
    ['no fields at all', { name: 'crm_catalogue' }],
    ['a federated object without the column', catalogue({ external: { remoteName: 'rows' } })],
  ])('is one: %s', (_label, schema) => expect(isUnownedBusinessObject(schema)).toBe(true));

  it.each([
    ['the owner column, whatever the ownership word', catalogue({ ownership: 'none', fields: { owner_id: {} } })],
    ['a platform object by name', catalogue({ name: 'sys_widget' })],
    ['a platform object by flag', catalogue({ isSystem: true })],
    ['a detail that follows its master', catalogue({ sharingModel: 'controlled_by_parent' })],
    ['nothing', undefined],
    ['null', null],
  ])('is not one: %s', (_label, schema) => expect(isUnownedBusinessObject(schema)).toBe(false));
});

describe('who needs a row rule there', () => {
  const external = { userId: 'x', audience: 'external' };
  const asks = (context: unknown, opClass: 'read' | 'write' = 'read', schema: unknown = catalogue()) =>
    externalNeedsRowRule(schema, context, 'crm_catalogue', opClass);

  it('an external member, on every sharing model and for both classes', () => {
    for (const sharingModel of ['private', 'public_read', 'public_read_write', undefined]) {
      expect(asks(external, 'read', catalogue({ sharingModel }))).toBe(true);
      expect(asks(external, 'write', catalogue({ sharingModel }))).toBe(true);
    }
    expect(asks({ userId: 'x', posture: 'EXTERNAL' })).toBe(true);
  });

  it('nobody else, and nobody on an object with an owner', () => {
    for (const context of [{ userId: 'u', posture: 'MEMBER' }, { principalKind: 'guest' }, undefined]) {
      expect(asks(context)).toBe(false);
    }
    expect(asks(external, 'read', catalogue({ fields: { owner_id: {} } }))).toBe(false);
  });

  it('a row rule answers for the object and the class it was stamped for', () => {
    expect(asks({ ...external, [EXTERNAL_READ_GRANT_KEY]: 'crm_catalogue' })).toBe(false);
    expect(asks({ ...external, [EXTERNAL_READ_GRANT_KEY]: 'crm_other' })).toBe(true);
    expect(asks({ ...external, [EXTERNAL_READ_GRANT_KEY]: 'crm_catalogue' }, 'write')).toBe(true);
    expect(asks({ ...external, [EXTERNAL_WRITE_GRANT_KEY]: 'crm_catalogue' }, 'write')).toBe(false);
  });

  it('an access depth on the context answers nothing by itself, whatever its width', () => {
    for (const scope of ['own', 'own_and_reports', 'unit', 'unit_and_below', 'org']) {
      expect(asks({ ...external, __readScope: { scope } })).toBe(true);
      expect(asks({ ...external, __writeScope: { scope } }, 'write')).toBe(true);
    }
  });
});
