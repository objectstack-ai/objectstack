/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { columnRequestField, columnRequestFields, parseRelatedColumn, readRelatedCell, relatedColumnTargets } from '../related-column';
import type { FieldContainerLike } from '../predicate-record';

const RECORD = {
  name: { type: 'text' },
  customer: { type: 'lookup', reference: 'crm_account' },
  order: { type: 'master_detail', reference: 'sales_order' },
  contacts: { type: 'lookup', reference: 'crm_contact', multiple: true },
  owner: { type: 'user' },
  approver: { type: 'lookup', reference: 'sys_user' },
  parent: { type: 'tree', reference: 'crm_case' },
  address: { type: 'address' },
  untargeted: { type: 'lookup' },
  unreadable: { type: 'lookup', reference: { object: 'crm_account' } },
  'legacy.code': { type: 'text' },
  legacy: { type: 'lookup', reference: 'crm_legacy' },
};
const ARRAY = Object.entries(RECORD).map(([name, def]) => ({ name, ...def }));

describe.each([['the Record', RECORD], ['the array', ARRAY]])('related columns over %s of fields', (_label, shape) => {
  const fields = shape as unknown as FieldContainerLike;

  it.each([
    ['customer.industry', { lookup: 'customer', field: 'industry', target: 'crm_account' }],
    ['order.total', { lookup: 'order', field: 'total', target: 'sales_order' }],
  ])('reads %s as a related column', (name, expected) => {
    expect(parseRelatedColumn(name, fields)).toEqual(expected);
    expect(parseRelatedColumn({ field: name, label: 'x' }, fields)).toEqual(expected);
    expect(columnRequestField(name, fields)).toBe(expected.lookup);
  });

  it.each([
    ['a column of the object itself', 'name', 'name'],
    ['the lookup itself', 'customer', 'customer'],
    ['a declared field with a dot in its name', 'legacy.code', 'legacy.code'],
    ['a name a host joined, starting at nothing declared', 'joined.total', 'joined.total'],
    ['a list of records', 'contacts.email', undefined],
    ['a person', 'owner.name', undefined],
    ['a lookup at the user object', 'approver.name', undefined],
    ['the object itself, through a hierarchy', 'parent.name', undefined],
    ['part of a structured value', 'address.city', undefined],
    ['two hops', 'customer.owner.name', undefined],
    ['a lookup that names no target', 'untargeted.name', undefined],
    ['a lookup whose target cannot be read', 'unreadable.name', undefined],
    ['no second half', 'customer.', undefined],
  ])('does not read %s as one (%s), and requests %s', (_what, name, requested) => {
    expect(parseRelatedColumn(name, fields)).toBeNull();
    expect(columnRequestField(name, fields)).toBe(requested);
  });

  it('asks for the lookup once, where the first related column stands', () => {
    expect(columnRequestFields(['name', 'customer.industry', 'order.total', { field: 'customer.city' }], fields))
      .toEqual(['name', 'customer', 'order']);
  });

  it('adds nothing when the lookup is a column too, wherever it stands', () => {
    expect(columnRequestFields(['customer.industry', 'name', 'customer'], fields)).toEqual(['name', 'customer']);
  });

  it('keeps a list without a related column exactly as listed', () => {
    const listed = ['name', 'customer', 'joined.total', 'name', 'legacy.code'];
    expect(columnRequestFields(listed, fields)).toEqual(listed);
  });

  it('names each object the related columns read from once', () => {
    expect(relatedColumnTargets(['name', 'order.total', 'customer.industry', { field: 'customer.city' }, 'owner.name'], fields))
      .toEqual(['sales_order', 'crm_account']);
    expect(relatedColumnTargets(['name', 'customer'], fields)).toEqual([]);
  });

  it('drops an entry with no name and a dotted one no request can carry', () => {
    expect(columnRequestFields([{ label: 'x' }, null, 'owner.name', 'name'], fields)).toEqual(['name']);
  });
});

it('judges nothing while the fields are not known', () => {
  expect(parseRelatedColumn('customer.industry', undefined)).toBeNull();
  expect(columnRequestFields(['customer.industry', 'name'], undefined)).toEqual(['customer.industry', 'name']);
});

describe('what a row holds for a related column', () => {
  const column = { lookup: 'customer', field: 'industry' };

  it('reads the field off the record the server handed over', () => {
    const customer = { id: 'a1', name: 'Acme', industry: 'retail' };
    expect(readRelatedCell({ id: 'd1', customer }, column)).toEqual({ state: 'value', record: customer, value: 'retail' });
  });

  it('keeps an empty field of a readable record apart from no record', () => {
    const customer = { id: 'a1', name: 'Acme', industry: null };
    expect(readRelatedCell({ customer }, column)).toEqual({ state: 'value', record: customer, value: null });
  });

  it.each([
    ['null', { customer: null }],
    ['an empty string', { customer: '' }],
    ['nothing at all', { id: 'd1' }],
    ['no row', undefined],
  ])('reads %s as no related record', (_what, row) => {
    expect(readRelatedCell(row, column)).toEqual({ state: 'none' });
  });

  it.each([
    ['a bare id', { customer: 'a1' }],
    ['a numeric id', { customer: 7 }],
    ['the name alone, served with the refusal', { customer: { id: 'a1', name: 'Acme', readRefused: true } }],
  ])('reads %s as a record the reader is refused', (_what, row) => {
    expect(readRelatedCell(row, column)).toEqual({ state: 'refused' });
  });
});
