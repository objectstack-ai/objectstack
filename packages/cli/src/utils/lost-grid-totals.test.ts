// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { lostGridTotalSites, printLostGridTotals } from './lost-grid-totals.js';

type Rec = Record<string, unknown>;

const toInvoice = { type: 'master_detail', reference: 'invoice' };

const line = (fields: Rec, name = 'invoice_line'): Rec => ({ name, fields: { invoice: toInvoice, ...fields } });

const invoice = (group: Rec = {}, fields: Rec = {}): Rec => ({
  name: 'invoice',
  fields: { name: { type: 'text' }, ...fields },
  fieldGroups: [{ key: 'basics' }, { key: 'lines', relatedList: 'invoice_line', ...group }],
});

const summed = (fields: Rec, group: Rec = {}) =>
  lostGridTotalSites({ objects: [invoice(group), line(fields)] }).map((site) => site.column);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('lostGridTotalSites — field groups', () => {
  it('names the grid, the path, the column 19.0 summed and the tax block', () => {
    expect(lostGridTotalSites({
      objects: [invoice({}, { tax_rate: { type: 'percent' } }), line({ quantity: { type: 'number' }, amount: { type: 'currency' } })],
    })).toEqual([{
      at: 'objects[0].fieldGroups[1]',
      carrier: 'field-group',
      parent: 'invoice',
      group: 'lines',
      child: 'invoice_line',
      relationship: 'invoice',
      column: 'amount',
      taxBlock: true,
    }]);
  });

  it('is silent where the group names its column, and where the child has no numeric column', () => {
    expect(summed({ amount: { type: 'currency' } }, { amountField: 'amount' })).toEqual([]);
    expect(summed({ note: { type: 'text' }, due: { type: 'date' } })).toEqual([]);
  });

  it('is silent on a child nothing places, a hidden list and a child the stack does not carry', () => {
    const amount = { type: 'currency' };
    expect(lostGridTotalSites({ objects: [{ name: 'invoice', fields: {} }, line({ amount })] })).toEqual([]);
    expect(lostGridTotalSites({
      objects: [invoice(), { name: 'invoice_line', fields: { invoice: { ...toInvoice, relatedList: false }, amount } }],
    })).toEqual([]);
    expect(lostGridTotalSites({ objects: [invoice()] })).toEqual([]);
  });

  it('reads `child.field` as one relationship and a bare child as every one that points at the parent', () => {
    const child = line({ credit_of: { type: 'lookup', reference: 'invoice' }, other: { type: 'lookup', reference: 'account' }, amount: { type: 'currency' } });
    const relationships = (relatedList: string) =>
      lostGridTotalSites({ objects: [invoice({ relatedList }), child] }).map((site) => site.relationship);
    expect(relationships('invoice_line.credit_of')).toEqual(['credit_of']);
    expect(relationships('invoice_line')).toEqual(['invoice', 'credit_of']);
  });

  it('reads an extension\'s own and placed groups, and the fields an extension adds to the child', () => {
    expect(lostGridTotalSites({
      objects: [{ name: 'invoice', fields: {} }, line({})],
      objectExtensions: [
        { extend: 'invoice', fieldGroups: [{ key: 'a', relatedList: 'invoice_line' }], place: [{ group: { key: 'b', relatedList: 'invoice_line' } }] },
        { extend: 'invoice_line', fields: { fee: { type: 'currency' } } },
      ],
    }).map(({ at, column }) => [at, column])).toEqual([
      ['objectExtensions[0].fieldGroups[0]', 'fee'],
      ['objectExtensions[0].place[0].group', 'fee'],
    ]);
  });

  it('reads each package body of an assembled stack under that body\'s own path', () => {
    const sites = lostGridTotalSites({
      manifest: { id: 'app' },
      packages: [
        { manifest: { id: 'a', objects: [{ name: 'account', fields: {} }] } },
        { manifest: { id: 'b', objects: [invoice(), line({ amount: { type: 'currency' } })] } },
      ],
    });
    expect(sites.map((site) => site.at)).toEqual(['packages[1].manifest.objects[0].fieldGroups[1]']);
  });

  it('reads fields written as a list', () => {
    expect(lostGridTotalSites({
      objects: [invoice(), { name: 'invoice_line', fields: [{ name: 'invoice', ...toInvoice }, { name: 'amount', type: 'currency' }] }],
    }).map((site) => site.column)).toEqual(['amount']);
  });
});

describe('the column 19.0 summed', () => {
  it('a computed column wins, then an amount-like name, then the last currency, then the last number', () => {
    const currency = { type: 'currency' };
    const number = { type: 'number' };
    expect(summed({ amount: currency, net: { ...number, expression: 'record.a * record.b' } })).toEqual(['net']);
    expect(summed({ amount: currency, net: { ...number, expression: { dialect: 'cel', source: 'record.a' } } })).toEqual(['net']);
    expect(summed({ total: number, price: currency })).toEqual(['total']);
    expect(summed({ price: currency, cost: currency, quantity: number })).toEqual(['cost']);
    expect(summed({ quantity: number, share: { type: 'percent' }, note: { type: 'text' } })).toEqual(['share']);
  });

  it('an empty expression computes nothing', () => {
    expect(summed({ quantity: { type: 'number', expression: '' }, amount: { type: 'currency' } })).toEqual(['amount']);
  });

  it('reads the group\'s own columns over the derived ones, typed by the child field where the column is not', () => {
    const fields = { quantity: { type: 'number' }, amount: { type: 'currency' }, tax: { type: 'formula', returnType: 'currency' } };
    expect(summed(fields, { formColumns: [{ name: 'quantity' }] })).toEqual(['quantity']);
    expect(summed(fields, { formColumns: [{ name: 'quantity' }, { name: 'tax' }] })).toEqual(['tax']);
    expect(summed(fields, { formColumns: [{ name: 'amount', type: 'text' }] })).toEqual([]);
    expect(summed(fields, { formColumns: [{ name: 'amount' }, { name: 'quantity', type: 'number', computed: true }] })).toEqual(['quantity']);
  });

  it('types a summary column by its currency, else by its return type', () => {
    const columns = { formColumns: [{ name: 'a' }, { name: 'b' }] };
    expect(summed({ a: { type: 'summary', currencyConfig: {} }, b: { type: 'summary', returnType: 'number' } }, columns)).toEqual(['a']);
    expect(summed({ a: { type: 'summary' }, b: { type: 'formula', returnType: 'text' } }, columns)).toEqual([]);
  });
});

describe('lostGridTotalSites — a page\'s master-detail entries', () => {
  const page = (detail: Rec): Rec => ({
    name: 'desk',
    regions: [{ components: [{ type: 'page:section', properties: { children: [
      { type: 'object-master-detail-form', properties: { objectName: 'invoice', details: [{ childObject: 'invoice_line', ...detail }] } },
    ] } }] }],
  });
  const child = line({ quantity: { type: 'number' }, amount: { type: 'currency' } });
  const bare = { name: 'invoice', fields: {} };
  const sitesOf = (detail: Rec, parent: Rec = bare) => lostGridTotalSites({ objects: [parent, child], pages: [page(detail)] });

  it('names an entry with no column, at any depth of the page', () => {
    expect(sitesOf({})).toEqual([{
      at: 'pages[0].regions[0].components[0].properties.children[0].properties.details[0]',
      carrier: 'page-detail',
      parent: 'invoice',
      child: 'invoice_line',
      relationship: 'invoice',
      column: 'amount',
      taxBlock: false,
    }]);
  });

  it('is silent where the entry, or the group that places the child, names the column', () => {
    expect(sitesOf({ amountField: 'quantity' })).toEqual([]);
    expect(sitesOf({}, invoice({ amountField: 'amount' }))).toEqual([]);
  });

  it('is silent on a fully authored entry, for which 19.0 guessed nothing', () => {
    const typed = [{ name: 'amount', type: 'currency' }];
    expect(sitesOf({ relationshipField: 'invoice', columns: typed })).toEqual([]);
    expect(sitesOf({ columns: typed })).toHaveLength(1);
    expect(sitesOf({ relationshipField: 'invoice', columns: [{ name: 'amount' }] })).toHaveLength(1);
  });
});

describe('printLostGridTotals', () => {
  const printed = (sites: Parameters<typeof printLostGridTotals>[0]) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    printLostGridTotals(sites);
    return log.mock.calls.map((call) => String(call[0]).replace(/\u001b\[[0-9;]*m/g, '')).join('\n');
  };

  it('prints nothing for no site', () => {
    expect(printed([])).toBe('');
  });

  it('prints where the grid is, what 19.0 summed and the line to write', () => {
    const out = printed(lostGridTotalSites({
      objects: [invoice({}, { tax_rate: { type: 'percent' } }), line({ amount: { type: 'currency' } })],
    }));
    expect(out).toContain('1 line grid(s) that lose their total');
    expect(out).toContain("'invoice' form, field group 'lines': lines of 'invoice_line' (objects[0].fieldGroups[1])");
    expect(out).toContain("19.0 summed 'amount', and drew Subtotal / Tax / Total under the form");
    expect(out).toContain("add `amountField: 'amount'` there to keep the total");
  });
});
