// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `master-detail-amount-field-defaulted` (protocol 19.1, #41466) on the root of
 * an app of several packages at rest: a page's detail entry whose child or
 * parent object another package of the app defines. The rules for one body are
 * pinned in `conversions.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication } from '../../types.js';

type Bag = Record<string, any>;

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'master-detail-amount-field-defaulted')!;
const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
};

const FORM = 'regions[0].components[0].properties';
const entry = (over: Bag = {}): Bag => ({ childObject: 'order_line', totalField: 'total', ...over });
const page = (...details: Bag[]): Bag => ({
  name: 'desk',
  regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'order', details } }] }],
});
const order = (over: Bag = {}): Bag => ({ name: 'order', fields: { total: { type: 'currency' } }, ...over });
const line = (fk: Bag = { inlineAmountField: 'net' }, over: Bag = {}): Bag => ({
  name: 'order_line', fields: { order: { type: 'master_detail', reference: 'order', ...fk }, net: { type: 'currency' }, ...over },
});

/** The entry's pass over the definition root of an app: frozen, so copy-on-write or it throws. */
function runApp(...bodies: Bag[]) {
  const notices: ConversionApplication[] = [];
  const stack: Bag = freeze(structuredClone({ packages: bodies.map((body, i) => ({ manifest: { id: `p${i}`, ...body } })) }));
  const convert = (input: Bag, emit: (n: ConversionApplication) => void): Bag =>
    conversion().apply(input, emit, { atRest: true, reportTodo: () => { throw new Error("a TODO is the body's own pass to report"); } });
  const out = convert(stack, (n) => notices.push(n));
  expect(convert(out, () => { throw new Error('converted again'); })).toBe(out);
  const details = (i: number): Bag[] => out.packages[i].manifest.pages[0].regions[0].components[0].properties.details;
  return { stack, out, notices, details };
}
/** Nothing in the app proves the column, so the root step leaves the page as it stands. */
function expectLeft(...bodies: Bag[]) {
  const { stack, out, notices } = runApp(...bodies);
  expect(out).toBe(stack);
  expect(notices).toEqual([]);
}

describe('master-detail-amount-field-defaulted: an app of several packages at rest', () => {
  it("writes the column a sister package's child declares, in the page's package alone", () => {
    const { stack, out, notices, details } = runApp({ objects: [line()] }, { objects: [order()], pages: [page(entry())] });
    expect(details(1)).toEqual([entry({ amountField: 'net' })]);
    expect(out.packages[0]).toBe(stack.packages[0]);
    expect(out.packages[1].manifest.objects).toBe(stack.packages[1].manifest.objects);
    expect(notices).toEqual([
      { from: '"(omitted)"', to: '"net"', path: `packages[1].manifest.pages[0].${FORM}.details[0].amountField` },
    ]);
  });

  it('writes `amount` for a child that declares no column to sum, only where the child has that field', () => {
    expect(runApp({ objects: [line({}, { amount: { type: 'currency' } })] }, { objects: [order()], pages: [page(entry())] }).details(1))
      .toEqual([entry({ amountField: 'amount' })]);
    expectLeft({ objects: [line({})] }, { objects: [order()], pages: [page(entry())] });
  });

  it("reads the column on the parent's placing group, wherever the child, the parent and the group stand", () => {
    const group = { key: 'lines', label: 'Lines', relatedList: 'order_line', amountField: 'gross' };
    const grouped = order({ fieldGroups: [group] });
    const expected = [entry({ amountField: 'gross' })];
    // The child's own key has moved already, and where it has not the group's stands.
    for (const fk of [{}, { inlineAmountField: 'net' }]) {
      expect(runApp({ objects: [line(fk)] }, { objects: [grouped], pages: [page(entry())] }).details(1)).toEqual(expected);
      expect(runApp({ objects: [line(fk)] }, { objects: [grouped] }, { pages: [page(entry())] }).details(2)).toEqual(expected);
      expect(runApp({ objects: [grouped] }, { objects: [line(fk)], pages: [page(entry())] }).details(1)).toEqual(expected);
      expect(runApp(
        { objects: [line(fk)], objectExtensions: [{ extend: 'order', place: [{ group }] }] },
        { objects: [order({ fieldGroups: [{ key: 'basics', label: 'Basics' }] })], pages: [page(entry())] },
      ).details(1)).toEqual(expected);
    }
  });

  it('deletes a lone empty amountField where the app proves it reads as absent, else leaves it', () => {
    const lone = { childObject: 'order_line', amountField: '' };
    expect(runApp({ objects: [line({})] }, { objects: [order()], pages: [page(lone)] }).details(1)).toEqual([{ childObject: 'order_line' }]);
    expectLeft({ objects: [line()] }, { objects: [order()], pages: [page(lone)] });
  });

  it('leaves what the app does not prove: no package has the child, an extension in any package touches the relationship, two objects of one name', () => {
    const sales = { objects: [order()], pages: [page(entry())] };
    const other = { objects: [{ name: 'other', fields: {} }] };
    expectLeft(other, sales);
    const replaced = { extend: 'order_line', fields: { order: { type: 'master_detail', reference: 'order', inlineAmountField: 'gross' } } };
    const added = { extend: 'order_line', fields: { payer: { type: 'lookup', reference: 'order' } } };
    for (const extension of [replaced, added]) {
      expectLeft({ objects: [line()] }, sales, { objectExtensions: [extension] });
      expectLeft({ objects: [line()], objectExtensions: [extension] }, sales);
      expectLeft({ objects: [line()] }, { ...sales, objectExtensions: [extension] });
    }
    // One that adds another field does not touch it.
    const beside = { objectExtensions: [{ extend: 'order_line', fields: { note: { type: 'text' } } }] };
    expect(runApp({ objects: [line()] }, sales, beside).details(1)).toEqual([entry({ amountField: 'net' })]);
    expectLeft({ objects: [line()] }, sales, { objects: [line()] });
  });

  it("leaves to each body's own pass what its package answers alone: its own child and parent, and every record:line_items", () => {
    expectLeft({ objects: [line(), order()], pages: [page(entry())] }, { objects: [{ name: 'other', fields: {} }] });
    const lineItems = { name: 'order_page', regions: [{ name: 'main', components: [{ type: 'record:line_items', properties: { ...entry(), relationshipField: 'order' } }] }] };
    expectLeft({ objects: [line()] }, { objects: [order()], pages: [lineItems] });
  });
});
