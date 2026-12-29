/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { columnExportFields, columnsLeftOutText, relatedColumnRefused, type RelatedFieldKnown } from '../related-column';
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

  const ready = (type?: string): RelatedFieldKnown => ({ status: 'ready', declared: type !== undefined, def: { type: type ?? 'text' } });
  const KNOWN: Record<string, RelatedFieldKnown> = { 'customer.industry': ready('select'), 'customer.city': ready('text') };
  const ALLOWED = {
    effectiveObjects: { crm_account: { allowRead: true, allowExport: true } }, checkField: () => true, getObjectApiOperations: () => undefined,
  };
  const none = { notServed: [], notPermitted: [], switchedOff: [] };
  const split = (columns: unknown[], known: Record<string, RelatedFieldKnown> = KNOWN, listed = fields) =>
    columnExportFields(columns, listed, (name) => known[name] ?? null, ALLOWED);

  it('are the columns as listed, a related one under its own name', () => {
    const listed = ['name', 'customer.industry', 'customer', 'customer.city', 'legacy.code', 'name'];
    expect(split(listed)).toEqual({ fields: listed, leftOut: none });
    expect(split([{ field: 'customer.industry', label: 'Industry' }, { label: 'x' }, null]).fields).toEqual(['customer.industry']);
  });

  it('are left out where the door has nothing to write for them', () => {
    const notServed = ['customer.gone', 'customer.parent', 'customer.owner', 'joined.total', 'owner.name', 'contacts.email', 'customer.owner.name', 'name.length'];
    const known = { ...KNOWN, 'customer.gone': ready(), 'customer.parent': ready('lookup'), 'customer.owner': ready('user') };
    expect(split(['name', ...notServed, 'customer.city'], known)).toEqual({ fields: ['name', 'customer.city'], leftOut: { ...none, notServed } });
  });

  it('are sent where nothing in hand settles it', () => {
    for (const status of ['pending', 'unread'] as const) {
      const known = { 'customer.gone': { status, declared: false, def: { type: 'text' } } };
      expect(split(['customer.gone'], known)).toEqual({ fields: ['customer.gone'], leftOut: none });
    }
    for (const unknown of [null, Array.isArray(shape) ? [] : {}]) {
      expect(split(['joined.total', 'owner.name'], KNOWN, unknown as never)).toEqual({ fields: ['joined.total', 'owner.name'], leftOut: none });
    }
  });

  it('are left out where their object may be read but not exported, and only there', () => {
    const names = ['name', 'customer', 'customer.industry'];
    const leftOut = (account: Record<string, unknown> | undefined, readable = true, key = 'crm_account', operations?: string[]) => {
      const split = columnExportFields(names, fields, (name) => KNOWN[name] ?? null, {
        getObjectApiOperations: (object) => (object === 'crm_account' ? operations : undefined),
        effectiveObjects: account && { [key]: account },
        checkField: (object, field) => !(object === 'crm_account' && field === 'industry') || readable,
      });
      expect([...split.fields, ...Object.values(split.leftOut).flat()], 'every column goes one way').toEqual(names);
      return split.leftOut;
    };
    const notPermitted = { ...none, notPermitted: ['customer.industry'] };
    expect(leftOut({ allowRead: true })).toEqual(notPermitted);
    expect(leftOut({ viewAllRecords: true, allowExport: false }), 'a super-user bit is no export permission').toEqual(notPermitted);
    expect(leftOut({ allowRead: true, allowExport: true })).toEqual(none);
    expect(leftOut({ allowExport: true }), 'not readable').toEqual(none);
    expect(leftOut({ allowRead: true }, false), 'the field is not readable').toEqual(none);
    expect(leftOut(undefined), 'no table').toEqual(none);
    expect(leftOut({ allowRead: true }, true, 'crm_contact'), 'a table that does not name the object').toEqual(none);

    // The server's operation set goes without `export` when the object's own settings switch it off.
    const switchedOff = { ...none, switchedOff: ['customer.industry'] };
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
  const t = (key: string, options: Record<string, string>) => `${key}(${options.columns ?? options.reasons})`;
  const text = (notServed: string[], notPermitted: string[], switchedOff: string[], made: boolean) =>
    columnsLeftOutText({ notServed, notPermitted, switchedOff }, made, t, (names) => names.join('+'));

  it('is one sentence for each reason, and nothing without one', () => {
    for (const made of [true, false]) expect(text([], [], [], made)).toBe('');
    expect(text([], ['a.b', 'a.c'], [], true)).toBe('view.exportColumnsLeftOut(a.b+a.c)');
    expect(text(['m.n'], ['a.b'], ['x.y'], true))
      .toBe('view.exportColumnsNotServed(m.n) view.exportColumnsLeftOut(a.b) view.exportColumnsSwitchedOff(x.y)');
  });

  it('says once that no file was made, whatever the reasons', () => {
    expect(text([], [], ['x.y'], false)).toBe('view.exportNoFile(view.exportColumnsSwitchedOff(x.y))');
    expect(text(['m.n'], ['a.b'], ['x.y'], false))
      .toBe('view.exportNoFile(view.exportColumnsNothingToWrite(m.n) view.exportColumnsNotPermitted(a.b) view.exportColumnsSwitchedOff(x.y))');
  });

  it('reads the door\'s refusal by its code, and only one that names a column', () => {
    const column = 'a.b';
    const none = { notServed: [], notPermitted: [], switchedOff: [] };
    expect(relatedColumnRefused({ column, code: 'INVALID_FIELD' })).toEqual({ ...none, notServed: [column] });
    expect(relatedColumnRefused({ column, code: 'EXPORT_NOT_PERMITTED' })).toEqual({ ...none, notPermitted: [column] });
    for (const code of ['OBJECT_API_DISABLED', 'OBJECT_API_METHOD_NOT_ALLOWED']) {
      expect(relatedColumnRefused({ column, code })).toEqual({ ...none, switchedOff: [column] });
    }
    for (const err of [null, new Error('down'), { code: 'EXPORT_NOT_PERMITTED' }, { code: 'INVALID_FIELD' }, { column }, { column, code: 'VALIDATION_ERROR' }, { column, code: 'toString' }]) {
      expect(relatedColumnRefused(err)).toBeNull();
    }
  });
});
