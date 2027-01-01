// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The layout keys protocol 19.1 retired on a relationship field, in an app of
 * several packages whose parent object is a SISTER package's: `relatedListTitle`,
 * `inlineEdit`, `inlineTitle`, `inlineColumns`, `inlineAmountField` and
 * `relatedList: 'primary'`. The sibling file of `relatedListColumns` is
 * `engine-package-registration-packages.test.ts`.
 *
 * Each case runs the real conversion, the real at-rest read and `registerApp`,
 * and reads the parent as the registry serves it: by a wrapper with no range
 * (each package under its own) and by one with a range.
 */

import { describe, it, expect } from 'vitest';
import { resolveArtifactPackageEntries } from '@objectstack/core';
import { ObjectQL } from './engine.js';

type Bag = Record<string, any>;

/** A floor no retirement postdates, on any runtime this suite runs on. */
const AUTHORED_TODAY = '>=99.0.0';
const GRID = { inlineEdit: 'form', inlineColumns: [{ name: 'qty' }, { name: 'name' }], inlineAmountField: 'qty' };
const MOVED_GRID = { inlineEdit: 'form', formColumns: [{ name: 'qty' }, { name: 'name' }], amountField: 'qty' };

const pkg = (key: string, over: Bag, protocol: string | undefined = '^19.0.0'): Bag => ({
  manifest: {
    id: `com.acme.${key}`, name: key, version: '1.0.0', type: 'app',
    ...(protocol === undefined ? {} : { engines: { protocol } }),
    ...over,
  },
});
/** `sales` defines the parent. */
const sales = (order: Bag = {}, protocol?: string, objects: Bag[] = []) => pkg('sales', {
  objects: [
    { name: 'sales_order', label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, total: { type: 'number', label: 'Total', ...order.total } }, ...order.object },
    ...objects,
  ],
}, protocol);
const line = (name: string, fk: Bag, over: Bag = {}): Bag => ({
  name, label: name, pluralLabel: `${name} plural`,
  fields: {
    name: { type: 'text', label: 'Name' }, qty: { type: 'number', label: 'Qty' },
    order: { type: 'master_detail', label: 'Order', reference: 'sales_order', ...fk },
  },
  ...over,
});
/** `billing` defines the child `billing_line`, with the retired keys on its relationship. */
const billing = (fk: Bag, over: Bag = {}, protocol?: string) => pkg('billing', {
  dependencies: { 'com.acme.sales': '^1.0.0' }, objects: [line('billing_line', fk)], ...over,
}, protocol);

const wrapper = (packages: Bag[], over: Bag = {}): Bag => ({
  id: 'com.acme.suite', name: 'suite', version: '1.0.0', type: 'app', packages, ...over,
});
/** The same app behind each door: every package under its own range, and one range on the wrapper. */
const doors = (packages: Bag[]): Array<[string, Bag]> => [
  ['no range on the wrapper', wrapper(packages)],
  ['a range on the wrapper', wrapper(packages, { engines: { protocol: '^19.0.0' } })],
];

/** The app converted, read at rest and registered; the stored body is not touched and a second pass changes nothing. */
function served(body: Bag) {
  const ql = new ObjectQL();
  const warnings: string[] = [];
  (ql as unknown as { logger: { warn: (line: unknown) => void } }).logger.warn = (text: unknown) => { warnings.push(String(text)); };
  const stored = structuredClone(body);
  const converted = ql.convertPackageBodyForward(body) as Bag;
  expect(body).toEqual(stored);
  expect(ql.convertPackageBodyForward(converted)).toBe(converted);
  for (const entry of resolveArtifactPackageEntries(converted, { posture: 'at-rest' })) ql.registerApp(entry.manifest as Bag);
  return { order: ql.registry.getObject('sales_order') as Bag, converted, warnings };
}
const RETIRED = /relatedListTitle|inlineTitle|inlineColumns|inlineAmountField|"primary"/;
const leftBehind = (warnings: string[]) => warnings.filter((w) => w.includes('the value does not apply'));

describe('each layout key keeps its value where another package of the app defines the parent', () => {
  it('relatedListTitle: the list keeps its title and its place, also on a parent that declares no relatedLists', () => {
    const note = line('billing_note', {});
    for (const [door, body] of doors([
      billing({ relatedListTitle: 'Order Lines' }, { objects: [note, line('billing_line', { relatedListTitle: 'Order Lines' }), line('billing_task', {})] }),
      sales(),
    ])) {
      const { order, converted } = served(body);
      expect(order.relatedLists, door).toEqual(['billing_note', { list: 'billing_line', label: 'Order Lines' }, '*']);
      expect(JSON.stringify(converted)).not.toMatch(RETIRED);
    }
  });

  it('relatedListTitle beside relatedListColumns: one entry carries both, by both conversions', () => {
    for (const [door, body] of doors([
      sales(), billing({}, { objects: [
        line('billing_line', { relatedListColumns: ['qty', 'name'] }), line('billing_note', {}),
        line('billing_task', { relatedListTitle: 'Tasks', relatedListColumns: ['qty', 'name'] }), line('billing_memo', { relatedListTitle: 'Memos' }),
      ] }),
    ])) {
      expect(served(body).order.relatedLists, door).toEqual([
        { list: 'billing_line', columns: ['qty', 'name'] }, 'billing_note',
        { list: 'billing_task', columns: ['qty', 'name'], label: 'Tasks' }, { list: 'billing_memo', label: 'Memos' }, '*',
      ]);
    }
  });

  it('relatedListTitle under a declared relatedLists: an entry takes it, a label the parent writes stands', () => {
    for (const [declared, expected] of [
      [['billing_line', 'sys_activity'], [{ list: 'billing_line', label: 'Order Lines' }, 'sys_activity']],
      [[{ list: 'billing_line', label: 'Lines' }], [{ list: 'billing_line', label: 'Lines' }]],
      [['sys_activity'], [{ list: 'billing_line', label: 'Order Lines' }, 'sys_activity']],
    ]) {
      const parent = sales({ object: { relatedLists: declared } });
      for (const [door, body] of doors([parent, billing({ relatedListTitle: 'Order Lines' })])) {
        const { order, converted } = served(body);
        expect(order.relatedLists, door).toEqual(expected);
        expect(converted.packages[0]).toBe(parent);
      }
    }
  });

  it('inlineEdit, inlineColumns and inlineAmountField: on the group that places the child, whichever package holds it', () => {
    const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };
    const basics = { key: 'basics', label: 'Basics' };
    // The parent's own group: what it writes stands, and it takes what it leaves out.
    for (const [door, body] of doors([sales({ object: { fieldGroups: [basics, { ...lines, amountField: 'name' }] } }), billing(GRID)])) {
      expect(served(body).order.fieldGroups, door).toMatchObject([basics, { ...lines, ...MOVED_GRID, amountField: 'name' }]);
    }
    // A group the child's package places on the parent: the parent's package is not touched.
    const parent = sales({ object: { fieldGroups: [basics] } });
    for (const [door, body] of doors([parent, billing(GRID, { objectExtensions: [{ extend: 'sales_order', place: [{ group: lines, before: 'basics' }] }] })])) {
      const { order, converted } = served(body);
      expect(order.fieldGroups, door).toMatchObject([{ ...lines, ...MOVED_GRID }, basics]);
      expect(converted.packages[0]).toBe(parent);
    }
  });

  it("inlineTitle: heads the group the child's package places; a label the parent's own group declares stands and the log says what to write", () => {
    const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };
    const placed = billing({ inlineTitle: 'Line Items' }, { objectExtensions: [{ extend: 'sales_order', place: [{ group: lines }] }] });
    for (const [door, body] of doors([sales({ object: { fieldGroups: [{ key: 'basics', label: 'Basics' }] } }), placed])) {
      expect(served(body).order.fieldGroups[1], door).toMatchObject({ ...lines, label: 'Line Items' });
    }
    const parent = sales({ object: { fieldGroups: [lines], relatedLists: ['*'] } });
    // Behind another title of the same conversion: the one line per conversion quotes only the first.
    const behind = [line('billing_note', { relatedListTitle: 'Notes' }), line('billing_line', { inlineTitle: 'Line Items' })];
    for (const [door, body] of doors([parent, billing({}, { objects: behind })])) {
      const { order, converted, warnings } = served(body);
      expect(order.fieldGroups, door).toMatchObject([lines]);
      expect(converted.packages[0]).toBe(parent);
      expect(leftBehind(warnings)).toHaveLength(1);
      expect(leftBehind(warnings)[0]).toContain('states "Line Items" at packages[1].manifest.objects[1].fields.order.inlineTitle');
      expect(leftBehind(warnings)[0]).toContain("to keep this title, write it as that group's label there");
    }
  });

  it("relatedList: 'primary': the table keeps its place in the body, with its grid keys and titles", () => {
    const fk = { relatedList: 'primary', relatedListTitle: 'Order Lines', inlineTitle: 'Line Items', ...GRID };
    const table = { key: 'billing_line', label: 'Line Items', relatedList: 'billing_line.order', ...MOVED_GRID };
    // The parent declares groups: they stay as they are, and the table goes before the collapsed ones.
    const groups = [{ key: 'basics', label: 'Basics' }, { key: 'more', label: 'More', collapse: 'collapsed' }];
    const parent = sales({ object: { fieldGroups: groups } });
    for (const [door, body] of doors([parent, billing(fk)])) {
      const { order, converted } = served(body);
      expect(order.fieldGroups, door).toMatchObject([groups[0]!, table, groups[1]!]);
      expect(order.relatedLists, door).toEqual([{ list: 'billing_line', label: 'Order Lines' }, '*']);
      expect(converted.packages[0].manifest.objects[0].fieldGroups).toEqual(groups);
    }
    // It declares none: its package gets the group.
    for (const [door, body] of doors([sales(), billing(fk)])) {
      expect(served(body).order.fieldGroups, door).toMatchObject([table]);
    }
    // It places the list already: only the key goes.
    const own = sales({ object: { fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'billing_line' }] } });
    for (const [door, body] of doors([own, billing({ relatedList: 'primary' })])) {
      const { order, converted, warnings } = served(body);
      expect(order.fieldGroups, door).toMatchObject([{ key: 'lines' }]);
      expect(converted.packages[0]).toBe(own);
      expect(warnings.join('\n')).not.toContain('a tab of');
    }
  });

  it("a 'primary' table of the parent's own package and one of a sister package both keep their place, in that order", () => {
    for (const [door, body] of doors([
      billing({ relatedList: 'primary', inlineEdit: 'form' }),
      sales({}, undefined, [line('sales_visit', { relatedList: 'primary', inlineAmountField: 'qty' })]),
    ])) {
      expect(served(body).order.fieldGroups, door).toMatchObject([
        { relatedList: 'sales_visit.order', amountField: 'qty' }, { relatedList: 'billing_line.order', inlineEdit: 'form' },
      ]);
    }
  });

  it('a lookup a third package adds to a sister\'s child: the package that defines the child places the group, and takes the keys', () => {
    const visits = pkg('visits', {
      dependencies: { 'com.acme.billing': '^1.0.0', 'com.acme.sales': '^1.0.0' },
      objectExtensions: [{ extend: 'billing_line', fields: { payer: { type: 'lookup', label: 'Payer', reference: 'sales_order', relatedList: 'primary', relatedListTitle: 'Paid Lines', inlineEdit: 'form' } } }],
    });
    for (const [door, body] of doors([visits, sales({ object: { fieldGroups: [{ key: 'basics', label: 'Basics' }] } }), billing({})])) {
      const { order } = served(body);
      expect(order.fieldGroups[1], door).toMatchObject({ relatedList: 'billing_line.payer', label: 'Paid Lines', inlineEdit: 'form' });
      expect(order.relatedLists, door).toEqual([{ list: 'billing_line.payer', label: 'Paid Lines' }, '*']);
    }
  });
});

describe('a package is never rewritten outside its own range', () => {
  it('each value that left is named with what to write, one line per value, once', () => {
    const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };
    const parent = sales({ object: { fieldGroups: [lines], relatedLists: ['*'] } }, AUTHORED_TODAY);
    const { order, converted, warnings } = served(wrapper([parent, billing({ relatedListTitle: 'Order Lines', ...GRID })]));
    expect(converted.packages[0]).toBe(parent);
    // The title rides the child package's own placement.
    expect(order.relatedLists).toEqual([{ list: 'billing_line', label: 'Order Lines' }, '*']);
    const lost = leftBehind(warnings);
    expect(lost).toHaveLength(3);
    for (const [key, value, to] of [
      ['inlineEdit', '"form"', 'inlineEdit'], ['inlineColumns', JSON.stringify(GRID.inlineColumns), 'formColumns'], ['inlineAmountField', '"qty"', 'amountField'],
    ]) {
      const [said] = lost.filter((w) => w.includes(`fields.order.${key}`));
      expect(said).toContain(`package 'com.acme.billing' states ${value} at packages[1].manifest.objects[0].fields.order.${key}`);
      expect(said).toContain(`write in 'com.acme.sales': ${to} on the field group 'lines'`);
    }
  });

  it("a 'primary' table under a parent of a later range: placed where it declares groups, named where it declares none", () => {
    const declared = sales({ object: { fieldGroups: [{ key: 'basics', label: 'Basics' }] } }, AUTHORED_TODAY);
    const kept = served(wrapper([declared, billing({ relatedList: 'primary', ...GRID })]));
    expect(kept.converted.packages[0]).toBe(declared);
    expect(kept.order.fieldGroups[1]).toMatchObject({ relatedList: 'billing_line.order', ...MOVED_GRID });
    expect(leftBehind(kept.warnings)).toEqual([]);

    const bare = sales({}, AUTHORED_TODAY);
    const lost = served(wrapper([bare, billing({ relatedList: 'primary' })]));
    expect(lost.converted.packages[0]).toBe(bare);
    expect(leftBehind(lost.warnings)).toHaveLength(1);
    expect(leftBehind(lost.warnings)[0]).toContain('states "primary"');
    expect(leftBehind(lost.warnings)[0]).toContain('"relatedList":"billing_line.order"');
  });

  it('nothing is named where every package converts', () => {
    expect(leftBehind(served(wrapper([sales(), billing({ relatedList: 'primary', relatedListTitle: 'T', inlineTitle: 'I', ...GRID })])).warnings)).toEqual([]);
  });

  it('a child package of a later range is still refused beside an older parent', () => {
    const body = wrapper([sales(), billing({ relatedListTitle: 'T' }, {}, AUTHORED_TODAY)]);
    const converted = new ObjectQL().convertPackageBodyForward(body) as Bag;
    expect(converted.packages[1]).toBe(body.packages[1]);
    expect(() => resolveArtifactPackageEntries(converted, { posture: 'at-rest' })).toThrowError(expect.objectContaining({ code: 'INVALID_ARTIFACT_PACKAGE_ENTRY', status: 422 }));
  });
});

describe('the bundle strings follow the titles, whichever package holds them', () => {
  const strings = (child: string, own: Bag) => ({ de: { objects: { [child]: { fields: { order: own } } } } });

  it('a third package translates a list and a group two others share, and a title that moves inside one package', () => {
    const lines = { key: 'lines', label: 'Lines', relatedList: 'billing_line' };
    const words = pkg('words', { translations: [
      strings('billing_line', { relatedListTitle: 'Positionen', inlineTitle: 'Zeilen' }),
      strings('sales_visit', { relatedListTitle: 'Besuche' }),
    ] });
    for (const [door, body] of doors([
      words,
      billing({ relatedListTitle: 'Order Lines', inlineTitle: 'Line Items' }, { objectExtensions: [{ extend: 'sales_order', place: [{ group: lines }] }] }),
      sales({ object: { fieldGroups: [{ key: 'basics', label: 'Basics' }] } }, undefined, [line('sales_visit', { relatedListTitle: 'Visits' })]),
    ])) {
      const { converted, order } = served(body);
      expect(converted.packages[0].manifest.translations, door).toEqual([
        { de: { objects: { sales_order: { _relatedLists: { billing_line: { label: 'Positionen' } }, _sections: { lines: { label: 'Zeilen' } } } } } },
        { de: { objects: { sales_order: { _relatedLists: { sales_visit: { label: 'Besuche' } } } } } },
      ]);
      // The page draws a list a group places first.
      expect(order.relatedLists, door).toEqual([{ list: 'billing_line', label: 'Order Lines' }, { list: 'sales_visit', label: 'Visits' }, '*']);
    }
  });

  it("the string of a title whose place the parent's own label keeps is deleted, so it cannot translate that label", () => {
    const parent = sales({ object: { relatedLists: [{ list: 'billing_line', label: 'Lines' }] } });
    for (const [door, body] of doors([parent, billing({ relatedListTitle: 'Order Lines' }, { translations: [strings('billing_line', { relatedListTitle: 'Positionen' })] })])) {
      expect(JSON.stringify(served(body).converted), door).not.toContain('Positionen');
    }
  });
});
