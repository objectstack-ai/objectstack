// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The total an `object-master-detail-form` saves, in an app of several packages
 * built for 19.0 or earlier whose child object is a SISTER package's: the page
 * names `totalField` alone, and 19.1 sums nothing for it until `amountField`
 * names the column.
 *
 * Each case runs the real conversion, the real at-rest read and `registerApp`,
 * and reads the page as the registry serves it: by a wrapper with no range
 * (each package under its own) and by one with a range.
 */

import { describe, it, expect } from 'vitest';
import { resolveArtifactPackageEntries } from '@objectstack/core';
import { ObjectQL } from './engine.js';

type Bag = Record<string, any>;

/** A floor no retirement postdates, on any runtime this suite runs on. */
const AUTHORED_TODAY = '>=99.0.0';

const pkg = (key: string, over: Bag, protocol = '^19.0.0'): Bag => ({
  manifest: { id: `com.acme.${key}`, name: key, version: '1.0.0', type: 'app', engines: { protocol }, ...over },
});
const text = { type: 'text', label: 'Name' };
const money = (label: string): Bag => ({ type: 'currency', label });
/** `sales` defines the parent and the page. */
const sales = (over: { object?: Bag; type?: string; protocol?: string; childObject?: string } = {}) => pkg('sales', {
  objects: [{ name: 'sales_order', label: 'Order', sharingModel: 'private', fields: { name: text, total: money('Total') }, ...over.object }],
  pages: [{
    name: 'sales_desk', label: 'Desk', type: 'app', template: 'default', kind: 'full', isDefault: false,
    regions: [{ name: 'main', components: [over.type === 'record:line_items'
      ? { type: over.type, properties: { childObject: 'billing_line', relationshipField: 'order', columns: [{ name: 'net' }], totalField: 'total' } }
      : { type: 'object-master-detail-form', properties: { objectName: 'sales_order', details: [{ childObject: over.childObject ?? 'billing_line', totalField: 'total' }] } }] }],
  }],
}, over.protocol);
/** `billing` defines the child. */
const billing = (fk: Bag = {}, protocol?: string) => pkg('billing', {
  dependencies: { 'com.acme.sales': '^1.0.0' },
  objects: [{
    name: 'billing_line', label: 'Line', pluralLabel: 'Lines',
    fields: { name: text, amount: money('Amount'), net: money('Net'), order: { type: 'master_detail', label: 'Order', reference: 'sales_order', ...fk } },
  }],
}, protocol);

const wrapper = (packages: Bag[], over: Bag = {}): Bag => ({
  id: 'com.acme.suite', name: 'suite', version: '1.0.0', type: 'app', packages, ...over,
});
const doors = (packages: Bag[]): Array<[string, Bag]> => [
  ['no range on the wrapper', wrapper(packages)],
  ['a range on the wrapper', wrapper(packages, { engines: { protocol: '^19.0.0' } })],
];

/** The app converted, read at rest and registered; the stored body is not touched and a second pass changes nothing. */
function served(body: Bag) {
  const ql = new ObjectQL();
  const warnings: string[] = [];
  (ql as unknown as { logger: { warn: (line: unknown) => void } }).logger.warn = (line: unknown) => { warnings.push(String(line)); };
  const stored = structuredClone(body);
  const converted = ql.convertPackageBodyForward(body) as Bag;
  expect(body).toEqual(stored);
  expect(ql.convertPackageBodyForward(converted)).toBe(converted);
  for (const entry of resolveArtifactPackageEntries(converted, { posture: 'at-rest' })) ql.registerApp(entry.manifest as Bag);
  const { properties } = (ql.registry.getItem('page', 'sales_desk') as Bag).regions[0].components[0];
  return { amountField: (properties.details?.[0] ?? properties).amountField, order: ql.registry.getObject('sales_order') as Bag, converted, warnings };
}

describe("the total of a page's detail entry where another package of the app defines the child", () => {
  const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };

  it("gets the column the child's relationship declares, which then moves to the parent's group", () => {
    const parent = sales({ object: { fieldGroups: [lines] } });
    for (const [door, body] of doors([parent, billing({ inlineAmountField: 'net' })])) {
      const { amountField, order, warnings } = served(body);
      expect(amountField, door).toBe('net');
      expect(order.fieldGroups, door).toMatchObject([{ ...lines, amountField: 'net' }]);
      expect(warnings.filter((w) => w.includes("'master-detail-amount-field-defaulted'")), door).toHaveLength(1);
    }
    for (const [door, body] of doors([parent, billing()])) expect(served(body).amountField, door).toBe('amount');
  });

  it("gets the column the parent's group holds, where the child's key has moved there already", () => {
    for (const [door, body] of doors([sales({ object: { fieldGroups: [{ ...lines, amountField: 'net' }] } }), billing()])) {
      expect(served(body).amountField, door).toBe('net');
    }
  });

  it("reads a sister package of a later range, and never rewrites it or a page's package of one", () => {
    const later = billing({}, AUTHORED_TODAY);
    const read = served(wrapper([sales(), later]));
    expect(read.amountField).toBe('amount');
    expect(read.converted.packages[1]).toBe(later);
    const parent = sales({ protocol: AUTHORED_TODAY });
    const kept = served(wrapper([parent, billing()]));
    expect(kept.converted.packages[0]).toBe(parent);
    expect(kept.amountField).toBeUndefined();
  });

  it('writes nothing where no package of the app has the child, and `amount` on record:line_items, which reads none', () => {
    for (const [door, body] of doors([sales({ childObject: 'elsewhere_line' }), billing({ inlineAmountField: 'net' })])) {
      expect(served(body).amountField, door).toBeUndefined();
    }
    for (const [door, body] of doors([sales({ type: 'record:line_items' }), billing({ inlineAmountField: 'net' })])) {
      expect(served(body).amountField, door).toBe('amount');
    }
  });
});
