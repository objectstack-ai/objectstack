// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] The import template of a named mapping: its columns, their
 * instructions and the example rows. That a filled template is what the import
 * reads is `packages/qa/dogfood/test/import-documents-44963.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import '@objectstack/objectql'; // paid at collection, not in the first case that reaches it
import { applyMappingToRows } from '@objectstack/core';
import { buildImportTemplateWorkbook, describeTemplateColumns, readTemplateMode } from './import-template.js';
import { describeMappingTemplate, mappingTemplateColumns, resolveTemplateMapping, type TemplateObject } from './import-template-mapping.js';

const customer = {
  name: 'customer', label: 'Customer',
  fields: {
    code: { type: 'text', label: 'Code', required: true }, first: { type: 'text', label: 'First' }, last: { type: 'text', label: 'Last' },
    kind: { type: 'select', label: 'Kind', options: [{ label: 'Retail', value: 'r' }, { label: 'Trade', value: 't' }] },
    phone: { type: 'text', label: 'Phone' }, address: { type: 'address', label: 'Address' }, salary: { type: 'number', label: 'Salary' },
  },
};
const order = { name: 'order', label: 'Order', fields: { no: { type: 'text', label: 'No' }, day: { type: 'date', label: 'Day' } } };
const line = {
  name: 'line', label: 'Order Line', sharingModel: 'controlled_by_parent',
  fields: { order: { type: 'master_detail', reference: 'order', required: true }, product: { type: 'text', label: 'Product', required: true }, qty: { type: 'number', label: 'Qty' } },
};
const orders: any = {
  name: 'orders', targetObject: 'order', mode: 'upsert', upsertKey: ['no'],
  fieldMapping: [{ source: 'Order No.', target: 'no' }, { source: 'Date', target: 'day' }],
  children: [{ targetObject: 'line', absentLines: 'delete', fieldMapping: [{ source: 'Item', target: 'product' }, { source: 'Quantity', target: 'qty' }] }],
};

const columnsOf = (fieldMapping: any[], without: string[] = []) => mappingTemplateColumns(
  fieldMapping, describeTemplateColumns(customer, Object.keys(customer.fields).filter((f) => !without.includes(f))),
);
const describeObject = async (name: string, choose: (schema: any) => string[]): Promise<TemplateObject> => {
  const schema = [customer, order, line].find((o) => o.name === name) as any;
  return { schema, label: schema.label, projection: 'writable', columns: describeTemplateColumns(schema, choose(schema)) };
};

describe('[#44963] the columns of a mapping\'s template', () => {
  it('is headed by the columns the mapping reads, and says what a cell becomes', () => {
    const columns = columnsOf([
      { source: 'Client', target: 'code', transform: 'uppercase' },
      { source: 'Name', target: ['first', 'last'], transform: 'split' },
      { source: 'Type', target: 'kind', transform: 'map', params: { valueMap: { Shop: 'r', Dealer: 't' } } },
      { source: ['Area', 'Number'], target: 'phone', transform: 'join', params: { separator: '-' } },
      { source: 'City', target: 'address.city' },
      { source: 'none', target: 'last', transform: 'constant', params: { value: 'x' } },
    ]);
    expect(columns.map((c) => [c.header, c.field, c.example])).toEqual([
      ['Client *', 'code', 'SAMPLE'], ['Name', 'first, last', 'Sample Sample'], ['Type', 'kind', 'Shop'],
      ['Area', 'phone', 'Sample'], ['Number', 'phone', 'Sample'], ['City', 'address.city', 'Springfield'],
    ]);
    expect(columns[1]!.howToFill).toContain('first, last: write them in this order, separated by a space');
    expect(columns[2]).toMatchObject({ dropdown: ['Shop', 'Dealer'], type: 'text' });
    expect(columns[3]!.howToFill).toContain('Area, Number are joined in this order with "-"');
  });

  it('leaves out a column whose field the caller may not write', () => {
    expect(columnsOf([{ source: 'Client', target: 'code' }, { source: 'Pay', target: 'salary' }], ['salary']).map((c) => c.header)).toEqual(['Client *']);
  });

  it('marks no column whose marked spelling is another column of the mapping', () => {
    const headers = columnsOf([{ source: 'Client', target: 'code' }, { source: 'Client *', target: 'salary' }], []).map((c) => c.header);
    expect(headers).toEqual(['Client', 'Client *']);
  });

  it('puts the lines after their document, and shows one document with two lines', async () => {
    const described = await describeMappingTemplate(orders, describeObject, 'en');
    if (!described.ok) throw new Error(described.error);
    expect(described.options.document).toEqual({ label: 'Order', lineLabel: 'Order Line', firstLineColumn: 2 });
    const book = await buildImportTemplateWorkbook(described.columns, described.options);
    const [sheet, guide] = book.worksheets as [any, any];
    const row = (n: number) => (sheet.getRow(n).values as unknown[]).slice(1);
    // The key finds the document, so it is required although the field is not.
    expect(row(1)).toEqual(['Order No. *', 'Date', 'Item *', 'Quantity']);
    expect(row(2)).toEqual(['Sample', '2026-01-31', 'Sample', 1]);
    expect([1, 2, 3, 4].map((c) => sheet.getRow(3).getCell(c).value)).toEqual([null, null, 'Sample', 1]);
    expect(sheet.getRow(1).getCell(2).fill.fgColor).not.toEqual(sheet.getRow(1).getCell(3).fill.fgColor);
    expect([5, 6, 7, 8].map((n) => guide.getCell(n, 2).value)).toEqual(['order.no', 'order.day', 'line.product', 'line.qty']);
    expect(guide.getCell(1, 1).value).toContain('Rows 2 and 3 show one document with two lines');
    // The marked header is still the column the mapping reads.
    expect(applyMappingToRows([{ 'Order No. *': 'A' }], orders)).toMatchObject({ ok: true, rows: [{ no: 'A' }] });
  });

  it('refuses a mapping the import would refuse', async () => {
    const p = { getMetaItem: async ({ name }: any) => ({ item: { orders, broken: { ...orders, name: 'broken', upsertKey: undefined } }[name as 'orders'] }) } as any;
    expect(await resolveTemplateMapping(p, 'orders', 'order')).toMatchObject({ ok: true });
    expect(await resolveTemplateMapping(p, 'orders', 'customer')).toMatchObject({ status: 400, code: 'MAPPING_TARGET_MISMATCH' });
    expect(await resolveTemplateMapping(p, 'absent', 'order')).toMatchObject({ status: 404, code: 'MAPPING_NOT_FOUND' });
    expect(await resolveTemplateMapping(p, 'broken', 'order')).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    expect(await resolveTemplateMapping(p, ' ', 'order')).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    const wrong = { ...orders, children: [{ ...orders.children[0], targetObject: 'customer', fieldMapping: [{ source: 'Item', target: 'code' }] }] };
    expect(await describeMappingTemplate(wrong, describeObject, 'en')).toMatchObject({ status: 400, code: 'INVALID_REQUEST', error: expect.stringContaining('no `master_detail` field') });
    expect(await describeMappingTemplate({ ...orders, fieldMapping: [{ source: 'X', target: 'nope' }] }, describeObject, 'en')).toMatchObject({ status: 400 });
  });

  it('takes `mappingName` on a template only, and not beside `fields`', () => {
    expect(readTemplateMode({ template: 'true', mappingName: 'orders' })).toEqual({ kind: 'template' });
    expect(readTemplateMode({ mappingName: 'orders' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('template=true') });
    expect(readTemplateMode({ template: 'false', mappingName: 'orders' })).toMatchObject({ kind: 'refused' });
    expect(readTemplateMode({ template: 'true', mappingName: 'orders', fields: 'no' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('"fields"') });
  });
});
