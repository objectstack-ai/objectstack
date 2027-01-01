// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47862 — `isSeedRecordAsCreated`: was a row, of which only the values at its
 * creation are known, written from this seed record? The sample-data purge asks
 * it before it deletes a row no load recorded the id of, so a yes needs a value
 * that says something, and a field that cannot be compared never gives one.
 */

import { describe, expect, it } from 'vitest';
import { SECRET_MASK } from '@objectstack/spec/data';
import { isSeedRecordAsCreated } from './seed-loader.js';

const DEFINITION = {
  name: 'sm_product',
  fields: {
    name: { type: 'text' },
    price: { type: 'currency' },
    active: { type: 'boolean', defaultValue: true },
    sold: { type: 'boolean' },
    status: { type: 'select', options: [{ value: 'new', default: true }, { value: 'used' }] },
    seen: { type: 'datetime' },
    opens: { type: 'time' },
    tags: { type: 'multiselect' },
    due: { type: 'date', defaultValue: { dialect: 'cel', source: 'today()' } },
    total: { type: 'summary' },
    pin: { type: 'password' },
    owner: { type: 'lookup', reference: 'sm_person' },
  },
};

const ask = (record: Record<string, unknown>, created: Record<string, unknown>) => isSeedRecordAsCreated({
  record: { name: 'Repair', ...record },
  created: { id: 'r1', name: 'Repair', ...created },
  definition: DEFINITION,
  keyFields: ['name'],
  references: new Set(['owner']),
  referencedId: (_field, naturalKey) => (naturalKey === 'Ann' ? 'p1' : undefined),
});

describe('isSeedRecordAsCreated', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['a number', { price: 80 }, { price: 80 }],
    ['a number a driver answers as text', { price: 80 }, { price: '80' }],
    ['an instant in its stored form', { seen: '2026-03-04T10:00:00Z' }, { seen: '2026-03-04T10:00:00.000Z' }],
    ['a time in its stored form', { opens: '09:15' }, { opens: '09:15:00' }],
    ['a list', { tags: ['a', 'b'] }, { tags: ['a', 'b'] }],
    ['a boolean that is not the default', { active: false, price: 1 }, { active: 0, price: 1 }],
    ['an option that is not the default', { status: 'used' }, { status: 'used' }],
    ['a reference, by its target\'s id', { owner: 'Ann' }, { owner: 'p1' }],
    ['a value beside fields that cannot be compared', { price: 80, due: { dialect: 'cel', source: 'today()' }, pin: 'x', total: 5, owner: 'Bob' },
      { price: 80, due: '2026-01-01', pin: SECRET_MASK, total: 0, owner: 'p9' }],
    ['a reference a later pass of the load fills', { price: 80, owner: 'Ann' }, { price: 80, owner: null }],
  ])('yes: %s', (_what, record, created) => {
    expect(ask(record, created)).toBe(true);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['another value', { price: 80 }, { price: 1 }],
    ['one of two values is another', { price: 80, status: 'used' }, { price: 80, status: 'new' }],
    ['a value that was left empty', { price: 80 }, { price: null }],
    ['a reference to another record', { price: 80, owner: 'Ann' }, { price: 80, owner: 'p9' }],
    ['the key alone', {}, {}],
    ['a default alone: anybody\'s record holds it', { active: true, status: 'new' }, { active: true, status: 'new' }],
    ['`false` alone', { sold: false }, { sold: false }],
    ['an empty value alone', { price: null }, { price: null }],
    ['a computed value alone', { price: { dialect: 'cel', source: '1 + 1' } }, { price: 2 }],
    ['a field with a computed default alone', { due: '2026-01-01' }, { due: '2026-01-01' }],
    ['a masked value alone', { pin: 'x' }, { pin: SECRET_MASK }],
    ['a field the log did not keep alone', { price: 80 }, {}],
    ['a reference to a record nobody can name alone', { owner: 'Bob' }, { owner: 'p9' }],
  ])('no: %s', (_what, record, created) => {
    expect(ask(record, created)).toBe(false);
  });
});
