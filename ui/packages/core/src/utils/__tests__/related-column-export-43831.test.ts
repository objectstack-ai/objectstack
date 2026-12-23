/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { columnExportFields, columnsLeftOutText, columnsNotExportable, relatedColumnRefused } from '../related-column';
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
    const leftOut = (account: Record<string, unknown> | undefined, readable = true, key = 'crm_account', operations?: string[]) => columnsNotExportable(names, fields, {
      getObjectApiOperations: (object) => (object === 'crm_account' ? operations : undefined),
      effectiveObjects: account && { [key]: account },
      checkField: (object, field) => !(object === 'crm_account' && field === 'industry') || readable,
    });
    const notPermitted = { notPermitted: ['customer.industry'], switchedOff: [] };
    const none = { notPermitted: [], switchedOff: [] };
    expect(leftOut({ allowRead: true })).toEqual(notPermitted);
    expect(leftOut({ viewAllRecords: true, allowExport: false }), 'a super-user bit is no export permission').toEqual(notPermitted);
    expect(leftOut({ allowRead: true, allowExport: true })).toEqual(none);
    expect(leftOut({ allowExport: true }), 'not readable').toEqual(none);
    expect(leftOut({ allowRead: true }, false), 'the field is not readable').toEqual(none);
    expect(leftOut(undefined), 'no table').toEqual(none);
    expect(leftOut({ allowRead: true }, true, 'crm_contact'), 'a table that does not name the object').toEqual(none);

    // The server's operation set goes without `export` when the object's own settings switch it off.
    const switchedOff = { notPermitted: [], switchedOff: ['customer.industry'] };
    const both = { allowRead: true, allowExport: true };
    expect(leftOut(both, true, 'crm_account', [])).toEqual(switchedOff);
    expect(leftOut(both, true, 'crm_account', ['get'])).toEqual(switchedOff);
    expect(leftOut(both, true, 'crm_account', ['list', 'export'])).toEqual(none);
    expect(leftOut({ allowRead: true }, true, 'crm_account', ['get']), 'the missing permission is said first').toEqual(notPermitted);
    expect(leftOut({ allowExport: true }, true, 'crm_account', []), 'not readable').toEqual(none);
    expect(leftOut(both, false, 'crm_account', []), 'the field is not readable').toEqual(none);
  });
});

describe('[#43831] what a list says of the columns its export goes without', () => {
  const t = (key: string, { columns }: { columns: string }) => `${key}(${columns})`;
  const text = (notPermitted: string[], switchedOff: string[], made: boolean) =>
    columnsLeftOutText({ notPermitted, switchedOff }, made, t, (names) => names.join('+'));

  it('is one sentence for each reason, and nothing without one', () => {
    expect(text([], [], true)).toBe('');
    expect(text(['a.b', 'a.c'], [], true)).toBe('view.exportColumnsLeftOut(a.b+a.c)');
    expect(text(['a.b'], ['x.y'], true)).toBe('view.exportColumnsLeftOut(a.b) view.exportColumnsSwitchedOff(x.y)');
    expect(text(['a.b'], ['x.y'], false)).toBe('view.exportColumnsNotPermitted(a.b) view.exportColumnsSwitchedOff(x.y)');
  });

  it('reads the door\'s refusal by its code, and only one that names a column', () => {
    const column = 'a.b';
    expect(relatedColumnRefused({ column, code: 'EXPORT_NOT_PERMITTED' })).toEqual({ notPermitted: [column], switchedOff: [] });
    for (const code of ['OBJECT_API_DISABLED', 'OBJECT_API_METHOD_NOT_ALLOWED']) {
      expect(relatedColumnRefused({ column, code })).toEqual({ notPermitted: [], switchedOff: [column] });
    }
    for (const err of [null, new Error('down'), { code: 'EXPORT_NOT_PERMITTED' }]) expect(relatedColumnRefused(err)).toBeNull();
  });
});
