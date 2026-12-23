/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { columnExportFields, columnsNotExportable } from '../related-column';
import type { FieldContainerLike } from '../predicate-record';

const RECORD = {
  name: { type: 'text' },
  customer: { type: 'lookup', reference: 'crm_account' },
  contacts: { type: 'lookup', reference: 'crm_contact', multiple: true },
  owner: { type: 'user' },
  'legacy.code': { type: 'text' },
};
const ARRAY = Object.entries(RECORD).map(([name, def]) => ({ name, ...def }));

describe.each([['the Record', RECORD], ['the array', ARRAY]])('[#43831] the columns a list hands the export door, over %s of fields', (_label, shape) => {
  const fields = shape as unknown as FieldContainerLike;

  it('are the columns as listed, a related one under its own name', () => {
    const listed = ['name', 'customer.industry', 'customer', 'customer.city', 'joined.total', 'legacy.code', 'name'];
    expect(columnExportFields(listed, fields)).toEqual(listed);
    expect(columnExportFields([{ field: 'customer.industry', label: 'Industry' }], fields)).toEqual(['customer.industry']);
  });

  it('leave out an entry with no name and a dotted one no request can carry', () => {
    expect(columnExportFields([{ label: 'x' }, null, 'owner.name', 'contacts.email', 'customer.owner.name', 'name'], fields)).toEqual(['name']);
  });

  it('are left out where their object may be read but not exported, and only there', () => {
    const names = ['name', 'customer', 'customer.industry', 'joined.total'];
    const leftOut = (account: Record<string, unknown> | undefined, readable = true, key = 'crm_account') => columnsNotExportable(names, fields, {
      effectiveObjects: account && { [key]: account },
      checkField: (object, field) => !(object === 'crm_account' && field === 'industry') || readable,
    });
    expect(leftOut({ allowRead: true })).toEqual(['customer.industry']);
    expect(leftOut({ viewAllRecords: true, allowExport: false }), 'a super-user bit is no export permission').toEqual(['customer.industry']);
    expect(leftOut({ allowRead: true, allowExport: true })).toEqual([]);
    expect(leftOut({ allowExport: true }), 'not readable').toEqual([]);
    expect(leftOut({ allowRead: true }, false), 'the field is not readable').toEqual([]);
    expect(leftOut(undefined), 'no table').toEqual([]);
    expect(leftOut({ allowRead: true }, true, 'crm_contact'), 'a table that does not name the object').toEqual([]);
  });
});
