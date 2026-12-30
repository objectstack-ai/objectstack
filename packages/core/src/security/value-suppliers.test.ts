// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { mergeValueSuppliers, readValueSuppliers, suppliedBy, valueSupplierOf, valueSuppliersOn } from './value-suppliers.js';

describe('valueSupplierOf: who is behind a context', () => {
  it.each([
    ['a user', { userId: 'u1', tenantId: 'o1' }, { kind: 'person', userId: 'u1', tenantId: 'o1' }],
    ['a user in an elevated context', { userId: 'u1', isSystem: true }, { kind: 'person', userId: 'u1' }],
    [
      'an agent, with its own limits',
      { userId: 'agent', onBehalfOf: { userId: 'u1' }, performedBy: { clientId: 'c1' }, permissions: ['read'], isSystem: true },
      { kind: 'agent', userId: 'u1', clientId: 'c1', permissions: ['read'] },
    ],
    ['an agent that names nobody', { userId: 'agent', onBehalfOf: {} }, { kind: 'unknown' }],
    [
      'a guest, with its organizations',
      { principalKind: 'guest', tenantId: 'o1', accessible_org_ids: ['o1'] },
      { kind: 'guest', tenantId: 'o1', accessible_org_ids: ['o1'] },
    ],
    ['a guest known by its position', { positions: ['guest'], isSystem: true }, { kind: 'guest' }],
    ['the system principal', { isSystem: true }, { kind: 'system' }],
    ['an elevated context that names a kind of principal and no user', { isSystem: true, principalKind: 'agent' }, { kind: 'unknown' }],
    ['a context that says nothing', {}, { kind: 'unknown' }],
    ['no context', undefined, { kind: 'unknown' }],
    ['a value that is not the mark', { isSystem: 'true' }, { kind: 'unknown' }],
  ])('%s', (_who, context, supplier) => {
    expect(valueSupplierOf(context)).toEqual(supplier);
  });
});

describe('a list of suppliers', () => {
  it('names each supplier once, in the order they came', () => {
    const a = { kind: 'person', userId: 'a' } as const;
    const b = { kind: 'person', userId: 'b' } as const;
    expect(mergeValueSuppliers([a, b], undefined, [b, { kind: 'guest' }, a])).toEqual([a, b, { kind: 'guest' }]);
  });

  it('keeps two agents of one person apart by their limits', () => {
    const narrow = { kind: 'agent', userId: 'a', permissions: ['read'] } as const;
    const wide = { kind: 'agent', userId: 'a', permissions: ['read', 'write'] } as const;
    expect(mergeValueSuppliers([narrow], [wide])).toEqual([narrow, wide]);
  });

  it('reads an entry it does not know as unknown, and no list as none', () => {
    expect(readValueSuppliers([{ kind: 'person' }, { kind: 'agent' }, { kind: 'other' }, null, 'system'])).toEqual(
      Array.from({ length: 5 }, () => ({ kind: 'unknown' })),
    );
    expect(readValueSuppliers({ kind: 'system' })).toBeUndefined();
  });
});

describe('suppliedBy: a door says who sent the values on a signal', () => {
  it('is read back, and leaves the signal it was given alone', () => {
    const signal = { output: { a: 1 } };
    const said = suppliedBy(signal, [{ kind: 'person', userId: 'a' }]);
    expect(valueSuppliersOn(said)).toEqual([{ kind: 'person', userId: 'a' }]);
    expect(valueSuppliersOn(signal)).toBeUndefined();
    expect(valueSuppliersOn(suppliedBy(signal, []))).toEqual([]);
  });

  it('is nothing a request body can spell', () => {
    const said = suppliedBy({ output: {} }, [{ kind: 'system' }]);
    expect(valueSuppliersOn(JSON.parse(JSON.stringify(said)))).toBeUndefined();
  });
});
