// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] The import template of a named mapping: its columns, their
 * instructions and the example rows. That a filled template is what the import
 * reads is `packages/qa/dogfood/test/import-documents-44963.dogfood.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { applyMappingToRows } from '@objectstack/core';
import { buildImportTemplateWorkbook, describeTemplateColumns, readTemplateMode } from './import-template.js';
import { describeMappingTemplate, mappingTemplateColumns, resolveTemplateMapping, type TemplateObject } from './import-template-mapping.js';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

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
  fieldMapping, describeTemplateColumns(customer, Object.keys(customer.fields).filter((f) => !without.includes(f))), { schema: customer },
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

  it('says what the app says about the field a column lands in, and names each field of a split column', () => {
    const schema = { fields: {
      first: { type: 'text', description: 'Given name' }, last: { type: 'text', description: 'Family name' }, code: { type: 'text' },
      price: { type: 'number', description: 'Excluding tax' },
    } };
    const columns = mappingTemplateColumns([
      { source: 'Name', target: ['first', 'last'], transform: 'split' },
      { source: 'Pair', target: ['code', 'last'], transform: 'split' },
      { source: 'Price', target: 'price' }, { source: 'Code', target: 'code' },
    ], describeTemplateColumns(schema, Object.keys(schema.fields)), { schema });
    expect(columns.map((c) => c.description)).toEqual(['first: Given name\nlast: Family name', 'last: Family name', 'Excluding tax', undefined]);
  });

  it('[#47115] shows the app\'s example where the column holds the whole value of one field', () => {
    const schema = { fields: {
      first: { type: 'text', placeholder: 'Mary Ann' }, last: { type: 'text', placeholder: 'Lovelace' }, code: { type: 'text', placeholder: 'ab-12' },
      phone: { type: 'phone', placeholder: '010-5555 0100' },
    } };
    const columns = mappingTemplateColumns([
      { source: 'Code', target: 'code' }, { source: 'Upper', target: 'code', transform: 'uppercase' },
      { source: 'Shop', target: 'code', transform: 'map', params: { valueMap: { East: 'e' } } },
      // "Mary Ann" holds the separator, so the import would cut it in two.
      { source: 'Name', target: ['first', 'last'], transform: 'split' },
      { source: 'Pair', target: ['first', 'last'], transform: 'split', params: { separator: ';' } },
      { source: ['Area', 'Number'], target: 'phone', transform: 'join', params: { separator: '-' } },
    ], describeTemplateColumns(schema, Object.keys(schema.fields)), { schema });
    expect(columns.map((c) => [c.header, c.example])).toEqual([
      ['Code', 'ab-12'], ['Upper', 'AB-12'], ['Shop', 'East'], ['Name', 'Sample Lovelace'], ['Pair', 'Mary Ann;Lovelace'],
      ['Area', '+1 202 555 0100'], ['Number', '+1 202 555 0100'],
    ]);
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

/**
 * An address filled part by part: a column has its mark exactly when the import
 * refuses the row that leaves it blank, whatever the other columns hold. Each
 * mapping here is asked twice, by the template and through the real import door
 * (real route, real engine, sqlite in memory).
 */
describe('the mark of a column that fills a part of an address', () => {
  const OBJECT = 'shipment';
  const PARTS = ['street', 'city'];
  const ADDRESSES: Record<string, Record<string, unknown>> = {
    must: { required: true, requiredParts: PARTS },
    may: { requiredParts: PARTS },
    plain: { required: true },
    full: { required: true, requiredParts: PARTS, defaultValue: { street: '1 Main St', city: 'Oslo' } },
    short: { requiredParts: PARTS, defaultValue: { street: '1 Main St' } },
  };
  const to = (source: string, target: string) => ({ source, target });
  const CASES: Array<{ label: string; fieldMapping: any[]; marked: string[] }> = [
    {
      label: 'a required address: the parts it must carry, and no other',
      fieldMapping: [to('Street', 'must.street'), to('City', 'must.city'), to('State', 'must.state')], marked: ['Street', 'City'],
    },
    {
      label: 'an address that may stay empty: none, though half of it is refused',
      fieldMapping: [to('Street', 'may.street'), to('City', 'may.city')], marked: [],
    },
    {
      label: 'one that may stay empty, and never is: a constant fills a part of it',
      fieldMapping: [to('Street', 'may.street'), to('City', 'may.city'), { source: 'none', target: 'may.country', transform: 'constant', params: { value: 'NO' } }],
      marked: ['Street', 'City'],
    },
    {
      label: 'a required part a constant fills: the other one alone',
      fieldMapping: [to('City', 'must.city'), { source: 'none', target: 'must.street', transform: 'constant', params: { value: '1 Main St' } }], marked: ['City'],
    },
    { label: 'a required address with no parts named, filled by one column: that column', fieldMapping: [to('City', 'plain.city')], marked: ['City'] },
    { label: 'the same, filled by two: neither, for the other one is enough', fieldMapping: [to('City', 'plain.city'), to('State', 'plain.state')], marked: [] },
    { label: 'a default that fills an empty address: none', fieldMapping: [to('Street', 'full.street'), to('City', 'full.city')], marked: [] },
    { label: 'a default that leaves a part out: both', fieldMapping: [to('Street', 'short.street'), to('City', 'short.city')], marked: ['Street', 'City'] },
    {
      label: 'one column split over both parts: it',
      fieldMapping: [{ source: 'Place', target: ['must.street', 'must.city'], transform: 'split', params: { separator: ';' } }], marked: ['Place'],
    },
    {
      label: 'columns joined into a part: neither, for one of them is enough',
      fieldMapping: [to('Street', 'must.street'), { source: ['Town', 'District'], target: 'must.city', transform: 'join' }], marked: ['Street'],
    },
    {
      label: 'one column that fills a part of two addresses, and only one of them needs it',
      fieldMapping: [to('City', 'plain.city'), to('State', 'plain.state'), to('Street', 'must.street'), to('City', 'must.city')], marked: ['City', 'Street'],
    },
  ];
  /** Each mapping has an object of its own, with the addresses it fills and no other. */
  const objectOf = (n: number) => {
    const filled = new Set(CASES[n]!.fieldMapping.flatMap((e) => [e.target].flat()).map((target: string) => target.split('.')[0]!));
    return {
      name: `${OBJECT}_${n}`, label: 'Shipment', systemFields: false,
      fields: {
        id: { name: 'id', type: 'text', primaryKey: true },
        ...Object.fromEntries([...filled].map((name) => [name, { name, label: name, type: 'address', ...ADDRESSES[name] }])),
      },
    };
  };

  let engine: any;
  let importRoute: any;
  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    if (!engine.registry.getObject(SysMetadataObject.name)) engine.registry.registerObject(SysMetadataObject as any);
    CASES.forEach((_, n) => engine.registry.registerObject(objectOf(n) as any));
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    CASES.forEach(({ fieldMapping }, n) => engine.registry.registerItem('mapping', {
      name: `${OBJECT}_${n}_in`, label: 'In', sourceFormat: 'csv', targetObject: `${OBJECT}_${n}`, mode: 'insert',
      fieldMapping: [{ source: 'ID', target: 'id', transform: 'none' }, ...fieldMapping.map((e) => ({ transform: 'none', ...e }))],
    } as any, 'name'));
    const noop = () => {};
    const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
    const rest: any = new RestServer(server as any, new ObjectStackProtocolImplementation(engine) as any, { api: { requireAuth: false } } as any);
    rest.resolveExecCtx = async () => ({ userId: 'test-user' });
    rest.registerRoutes();
    importRoute = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import');
  });
  afterAll(async () => { await engine?.destroy(); });

  it.each(CASES.map((c, n) => [c.label, n] as const))('%s', async (_label, n) => {
    const { fieldMapping, marked } = CASES[n]!;
    const schema = objectOf(n);
    const described = await describeMappingTemplate(
      { name: 'in', targetObject: schema.name, fieldMapping } as any,
      async (_name, choose) => ({ schema, label: schema.label, projection: 'writable', columns: describeTemplateColumns(schema, choose(schema)) }), 'en',
    );
    if (!described.ok) throw new Error(described.error);
    const headers = described.columns.map((c) => c.header);
    expect(headers.filter((h) => h.endsWith(' *'))).toEqual(marked.map((source) => `${source} *`));
    expect(described.columns.filter((c) => c.required).map((c) => c.header)).toEqual(marked.map((source) => `${source} *`));

    // Every row the file can hold, filled in or left blank column by column.
    const sources = headers.map((h) => h.replace(/ \*$/, ''));
    const filled = (source: string) => (source === 'Place' ? '1 Main St;Oslo' : 'Oslo');
    const rows = Array.from({ length: 2 ** sources.length }, (_, bits) => sources.map((source, i) => (bits & (2 ** i) ? filled(source) : '')));
    const res: any = { write: () => true, end: () => {}, header: () => res, status: (s: number) => { res._status = s; return res; }, json: (b: any) => { res._json = b; return res; } };
    const csv = [['ID', ...headers], ...rows.map((row, i) => [`r${i}`, ...row])].map((line) => line.join(',')).join('\n');
    await importRoute.handler({ params: { object: schema.name }, body: { format: 'csv', csv, mappingName: `${schema.name}_in` } } as any, res);
    expect(res._json).toMatchObject({ total: rows.length });
    const stored = new Set(res._json.results.filter((r: any) => r.ok).map((r: any) => r.row - 1));
    expect(stored.size).toBeGreaterThan(0);
    expect(res._json.results.filter((r: any) => !r.ok).map((r: any) => r.code)).toEqual(Array.from({ length: rows.length - stored.size }, () => 'required'));
    const refusedWhenBlank = sources.filter((_, i) => rows.every((row, k) => row[i] !== '' || !stored.has(k)));
    expect(refusedWhenBlank).toEqual(marked);
  });
});
