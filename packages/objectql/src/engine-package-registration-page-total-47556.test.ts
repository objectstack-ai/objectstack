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

/** The field group of the parent that places the lines. */
const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };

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

const unproven = (warnings: string[]): string[] => warnings.filter((w) => w.includes('names no column to sum'));

describe("the total of a page's detail entry where another package of the app defines the child", () => {
  const order = sales().manifest.objects[0] as Bag;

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

  it("takes the group's column over the child's own where the page stands with the child, whose package alone would prove the other", () => {
    const grouped = pkg('sales', { objects: [{ ...order, fieldGroups: [{ ...lines, amountField: 'gross' }] }] });
    const child = billing({ inlineAmountField: 'net' });
    const withPage = { manifest: { ...child.manifest, pages: sales().manifest.pages } };
    for (const [door, body] of doors([grouped, withPage])) expect(served(body).amountField, door).toBe('gross');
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

  it('writes `amount` on record:line_items, which reads no object', () => {
    for (const [door, body] of doors([sales({ type: 'record:line_items' }), billing({ inlineAmountField: 'net' })])) {
      expect(served(body).amountField, door).toBe('amount');
      expect(unproven(served(body).warnings), door).toEqual([]);
    }
  });
});

describe('a page whose column the app does not prove', () => {
  const nowhere = sales({ childObject: 'elsewhere_line' });
  const added = (reference: string): Bag => pkg('ext', {
    dependencies: { 'com.acme.billing': '^1.0.0' },
    objectExtensions: [{ extend: 'billing_line', fields: { payer: { type: 'lookup', label: 'Payer', reference } } }],
  });

  it('gets no column, and the log names the package, the page and the total, and says what to write, once', () => {
    for (const packages of [[nowhere, billing({ inlineAmountField: 'net' })], [sales(), billing({ inlineAmountField: 'net' }), added('sales_order')]]) {
      for (const [door, body] of doors(packages)) {
        const { amountField, warnings } = served(body);
        expect(amountField, door).toBeUndefined();
        expect(unproven(warnings), door).toHaveLength(1);
        expect(unproven(warnings)[0]).toContain("package 'com.acme.sales': the form on page 'sales_desk' names no column to sum into 'total'");
        expect(unproven(warnings)[0]).toContain('Set `amountField` to the numeric child column to sum, or delete `totalField`.');
      }
    }
  });

  it("is named with the one condition under which its form sums after all: the parent's group that places the lines names the column", () => {
    const parent = sales({ object: { fieldGroups: [lines] } }).manifest as Bag;
    const child = billing({ inlineAmountField: 'net' });
    const second = added('sales_order');
    const alone = { ...parent, objects: [...parent.objects, ...child.manifest.objects], objectExtensions: second.manifest.objectExtensions };
    for (const [door, body] of [...doors([{ manifest: parent }, child, second]), ['one package', alone] as [string, Bag]]) {
      const { amountField, order, warnings } = served(body);
      expect(amountField, door).toBeUndefined();
      expect(order.fieldGroups, door).toMatchObject([{ ...lines, amountField: 'net' }]);
      expect(unproven(warnings), door).toHaveLength(1);
      const [line] = unproven(warnings) as [string];
      const condition = line.indexOf("unless the parent's field group that places the lines names one (`amountField`)");
      expect(condition, door).toBeGreaterThan(-1);
      // The condition stands before the advice to delete a `totalField` that here works.
      expect(line.indexOf('delete `totalField`'), door).toBeGreaterThan(condition);
    }
  });

  it('is named in an app of one package too, flat or in a list of one, and its body stays as it is', () => {
    for (const body of [nowhere.manifest as Bag, wrapper([nowhere]), wrapper([nowhere], { engines: { protocol: '^19.0.0' } })]) {
      const { amountField, converted, warnings } = served(body);
      expect(amountField).toBeUndefined();
      expect(converted).toBe(body);
      expect(unproven(warnings)).toHaveLength(1);
      expect(unproven(warnings)[0]).toContain("package 'com.acme.sales': the form on page 'sales_desk'");
    }
  });

  it('is not named where the column is proven, or where the window of its package is closed', () => {
    for (const [door, body] of doors([sales(), billing(), added('elsewhere')])) expect(unproven(served(body).warnings), door).toEqual([]);
    const later = sales({ childObject: 'elsewhere_line', protocol: AUTHORED_TODAY });
    for (const body of [later.manifest as Bag, wrapper([later, billing()]), wrapper([later, billing()], { engines: { protocol: AUTHORED_TODAY } })]) {
      expect(unproven(served(body).warnings)).toEqual([]);
    }
  });
});
