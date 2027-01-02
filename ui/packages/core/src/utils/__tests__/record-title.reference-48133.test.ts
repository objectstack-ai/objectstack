/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { recordTitleResolver, titleReferenceObject } from '../record-title';

const ID = 'V1StGXR8_Z5jdHi6';
const visit = {
  nameField: 'subject',
  fields: {
    subject: { type: 'text' },
    customer: { type: 'lookup', reference: 'customer' },
    host: { type: 'user' },
    loose: { type: 'lookup' },
  },
};
const customer = { nameField: 'company_title', fields: { company_title: { type: 'text' } } };

describe('titleReferenceObject', () => {
  it.each<[unknown, string]>([
    ['customer', 'customer'],
    ['host', 'sys_user'],
    ['loose', ''],
    ['subject', ''],
    ['missing', ''],
    [undefined, ''],
  ])('%s points at "%s"', (field, object) => {
    expect(titleReferenceObject(visit, field)).toBe(object);
  });

  it('no definition points at nothing', () => {
    expect(titleReferenceObject(null, 'customer')).toBe('');
  });
});

describe('recordTitleResolver', () => {
  const titleOf = recordTitleResolver(visit, { titleField: 'customer', titleTargetDef: customer, fallback: 'Marker' });

  it('names the related record by its own name field', () => {
    expect(titleOf({ id: '1', subject: 'Visit', customer: { id: ID, company_title: 'Acme', name: 'acme-key' } })).toBe('Acme');
  });

  it('a bare id leaves the record its own name, then its floor', () => {
    expect(titleOf({ id: '1', subject: 'Visit', customer: ID })).toBe('Visit');
    expect(titleOf({ id: '1', customer: ID })).toBe('Record #1');
    expect(titleOf({ customer: ID })).toBe('Marker');
    expect(titleOf(undefined)).toBe('Marker');
  });

  it('leaves the record it is given as it was', () => {
    const record = { id: '1', subject: 'Visit', customer: ID };
    titleOf(record);
    expect(record.customer).toBe(ID);
  });

  it('a title field that is no reference is read as it is', () => {
    expect(recordTitleResolver(visit, { titleField: 'subject' })({ id: '1', subject: 'Visit', customer: ID })).toBe('Visit');
  });
});
