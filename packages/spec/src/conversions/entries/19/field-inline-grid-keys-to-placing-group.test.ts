// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field-inline-grid-keys-to-placing-group` (protocol 19.1, #41414) — which
 * group the in-stack pass moves a child FK's keys onto when the parent has
 * extensions: the group the served parent draws (`findPlacingGroup`), never
 * one the registry fold leaves out or ranks behind another.
 */

import { describe, expect, it } from 'vitest';

import { ALL_CONVERSIONS } from '../../registry.js';
import type { ConversionApplication } from '../../types.js';
import { findPlacingGroup } from './field-inline-grid-keys-to-placing-group.js';

const conversion = () => ALL_CONVERSIONS.find((c) => c.id === 'field-inline-grid-keys-to-placing-group')!;

type Stack = { objects: Array<Record<string, any>>; objectExtensions?: Array<Record<string, any>> };

function run(stack: Record<string, unknown>) {
  const notices: ConversionApplication[] = [];
  const out = conversion().apply(structuredClone(stack), (n) => notices.push(n), { reportTodo: () => {} });
  return { out: out as Stack, notices };
}

const MANIFEST = { manifest: { id: 'com.acme.orders', version: '1.0.0' } };

const parent = (fieldGroups?: unknown[]) => ({
  name: 'order',
  label: 'Order',
  fields: { name: { type: 'text', label: 'Name' } },
  ...(fieldGroups ? { fieldGroups } : {}),
});

const child = {
  name: 'order_line',
  label: 'Order Line',
  fields: { order: { type: 'master_detail', reference: 'order', inlineAmountField: 'amount' } },
};

const ownGroup = { key: 'lines', label: 'Lines', relatedList: 'order_line' };

describe('field-inline-grid-keys-to-placing-group — the group the served parent draws', () => {
  it("does not move onto an extension's fieldGroups in a stack that names its package: it is never the parent's pair", () => {
    const { out } = run({
      ...MANIFEST,
      objects: [parent([ownGroup]), child],
      objectExtensions: [{ extend: 'order', fieldGroups: [{ key: 'ext_lines', label: 'Lines', relatedList: 'order_line' }] }],
    });
    expect(out.objects[0]!.fieldGroups[0].amountField).toBe('amount');
    expect(out.objectExtensions![0]!.fieldGroups[0]).not.toHaveProperty('amountField');
  });

  it("reads an extension's fieldGroups as the pair's in a stack that names no package (stored rows beside one another)", () => {
    const { out } = run({
      objects: [parent([ownGroup]), child],
      objectExtensions: [{ extend: 'order', fieldGroups: [{ key: 'ext_lines', label: 'Lines', relatedList: 'order_line' }] }],
    });
    expect(out.objectExtensions![0]!.fieldGroups[0].amountField).toBe('amount');
    expect(out.objects[0]!.fieldGroups[0]).not.toHaveProperty('amountField');
  });

  it("does not fall through to the parent's own group when the stored pair's fieldGroups, served whole, lack the list", () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' } };
    const { out, notices } = run({
      objects: [parent([ownGroup]), child],
      objectExtensions: [
        { extend: 'order', fieldGroups: [{ key: 'basic', label: 'Basic' }] },
        { extend: 'order', place: [placed] },
      ],
    });
    expect(out.objects[0]!.fieldGroups[0]).not.toHaveProperty('amountField');
    expect(out.objectExtensions![0]!.fieldGroups[0]).not.toHaveProperty('amountField');
    expect(out.objectExtensions![1]!.place[0].group).not.toHaveProperty('amountField');
    expect(out.objects[1]!.fields.order).not.toHaveProperty('inlineAmountField');
    expect(notices.map((n) => n.to).join('\n')).toContain("no field group of 'order' places 'order_line.order'");
  });

  it('reads an empty stored pair fieldGroups as the served list: nothing names the list', () => {
    const stack = { objects: [parent([ownGroup]), child], objectExtensions: [{ extend: 'order', fieldGroups: [] }] };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toBeUndefined();
  });

  it('draws only the last extension of the parent in a stack that names its package: an earlier entry is dropped', () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' } };
    const { out, notices } = run({
      ...MANIFEST,
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [{ extend: 'order', place: [placed] }, { extend: 'order', place: [] }],
    });
    expect(out.objectExtensions![0]!.place[0].group).not.toHaveProperty('amountField');
    expect(out.objects[1]!.fields.order).not.toHaveProperty('inlineAmountField');
    expect(notices.map((n) => n.to).join('\n')).toContain("no field group of 'order' places 'order_line.order'");
  });

  it('moves onto the placed group of the last extension, the one the runtime keeps', () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' } };
    const { out } = run({
      ...MANIFEST,
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [{ extend: 'order', place: [] }, { extend: 'order', place: [placed] }],
    });
    expect(out.objectExtensions![1]!.place[0].group.amountField).toBe('amount');
  });

  it("moves onto a placed group spliced before the parent's own group naming the same list", () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' }, before: 'lines' };
    const { out } = run({
      ...MANIFEST,
      objects: [parent([ownGroup]), child],
      objectExtensions: [{ extend: 'order', place: [placed] }],
    });
    expect(out.objectExtensions![0]!.place[0].group.amountField).toBe('amount');
    expect(out.objects[0]!.fieldGroups[0]).not.toHaveProperty('amountField');
  });

  it("moves onto the parent's own group when the placed group naming the same list is spliced after it", () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' }, after: 'lines' };
    const { out } = run({
      ...MANIFEST,
      objects: [parent([ownGroup]), child],
      objectExtensions: [{ extend: 'order', place: [placed] }],
    });
    expect(out.objects[0]!.fieldGroups[0].amountField).toBe('amount');
    expect(out.objectExtensions![0]!.place[0].group).not.toHaveProperty('amountField');
  });

  it('follows an anchor another placed group brings, whatever order the two are written in', () => {
    const stack = {
      ...MANIFEST,
      objects: [parent([ownGroup]), child],
      objectExtensions: [{
        extend: 'order',
        place: [
          { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' }, before: 'intro' },
          { group: { key: 'intro', label: 'Intro' }, before: 'lines' },
        ],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ holder: 'place', index: 0 });
  });

  it('draws no placed group where the parent declares no fieldGroups', () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' } };
    const { out } = run({ ...MANIFEST, objects: [parent(), child], objectExtensions: [{ extend: 'order', place: [placed] }] });
    expect(out.objectExtensions![0]!.place[0].group).not.toHaveProperty('amountField');
    expect(out.objects[1]!.fields.order).not.toHaveProperty('inlineAmountField');
  });

  it("draws no placed group placing another package's child in a stack that names its package", () => {
    const placed = { group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line.order' } };
    const extensions = [
      { extend: 'order', place: [placed] },
      // `order_line` is another package's: this package's extension adds the FK to it.
      { extend: 'order_line', fields: { order: { type: 'lookup', reference: 'order', inlineAmountField: 'amount' } } },
    ];
    const { out } = run({ ...MANIFEST, objects: [parent([{ key: 'basic', label: 'Basic' }])], objectExtensions: extensions });
    expect(out.objectExtensions![0]!.place[0].group).not.toHaveProperty('amountField');
    expect(out.objectExtensions![1]!.fields.order).not.toHaveProperty('inlineAmountField');
  });

  it("draws no placed group whose key is a group of the parent's", () => {
    const placed = { group: { key: 'basic', label: 'Lines', relatedList: 'order_line' }, before: 'basic' };
    const stack = { ...MANIFEST, objects: [parent([{ key: 'basic', label: 'Basic' }]), child], objectExtensions: [{ extend: 'order', place: [placed] }] };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toBeUndefined();
  });

  it("reads a package body's root id as naming its package: an extension's fieldGroups are not the pair's", () => {
    // A body (`packages[i].manifest`) carries its id at the root and no `manifest` key.
    const { out } = run({
      id: 'com.acme.orders',
      version: '1.0.0',
      objects: [parent([ownGroup]), child],
      objectExtensions: [{ extend: 'order', fieldGroups: [{ key: 'ext_lines', label: 'Lines', relatedList: 'order_line' }] }],
    });
    expect(out.objects[0]!.fieldGroups[0].amountField).toBe('amount');
    expect(out.objectExtensions![0]!.fieldGroups[0]).not.toHaveProperty('amountField');
  });

  it("brings no anchor from a placed group placing another package's child, whichever list is looked up", () => {
    // The fold serves `lines, mine`: `x` places `other_child`, which is not this package's, so it is not added
    // and `mine` (after `x`) goes last.
    const stack = {
      ...MANIFEST,
      objects: [parent([ownGroup]), child],
      objectExtensions: [{
        extend: 'order',
        place: [
          { group: { key: 'x', label: 'X', relatedList: 'other_child' }, before: 'lines' },
          { group: { key: 'mine', label: 'Mine', relatedList: 'order_line' }, after: 'x' },
        ],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ collection: 'objects', holder: 'fieldGroups', index: 0 });
  });

  it("claims no key with a placed group placing another package's child: a later group with that key is added", () => {
    const stack = {
      ...MANIFEST,
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [{
        extend: 'order',
        place: [
          { group: { key: 'k', label: 'X', relatedList: { list: 'other_child' } } },
          { group: { key: 'k', label: 'Lines', relatedList: 'order_line' } },
        ],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ holder: 'place', index: 1 });
  });

  it('draws no placed group whose key an earlier placed group already added', () => {
    const stack = {
      ...MANIFEST,
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [{
        extend: 'order',
        place: [{ group: { key: 'k', label: 'K' } }, { group: { key: 'k', label: 'Lines', relatedList: 'order_line' } }],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toBeUndefined();
  });

  it('keeps placement order for a run of groups placed after one anchor', () => {
    const stack = {
      ...MANIFEST,
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [{
        extend: 'order',
        place: [
          { group: { key: 'a', label: 'A', relatedList: 'order_line' }, after: 'basic' },
          { group: { key: 'b', label: 'B', relatedList: 'order_line' }, after: 'basic' },
        ],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ holder: 'place', index: 0, key: 'a' });
  });

  it('places entries in ascending priority, not entry order', () => {
    // A stack that names no package draws every entry.
    const stack = {
      objects: [parent([{ key: 'basic', label: 'Basic' }]), child],
      objectExtensions: [
        { extend: 'order', priority: 300, place: [{ group: { key: 'a', label: 'A', relatedList: 'order_line' }, before: 'basic' }] },
        { extend: 'order', priority: 100, place: [{ group: { key: 'b', label: 'B', relatedList: 'order_line' }, before: 'basic' }] },
      ],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ ownerIndex: 1, key: 'b' });
  });

  it('lets after win where a placement writes both anchors', () => {
    const stack = {
      ...MANIFEST,
      objects: [parent([{ key: 'head', label: 'Head', relatedList: 'order_line' }, { key: 'tail', label: 'Tail' }]), child],
      objectExtensions: [{
        extend: 'order',
        place: [{ group: { key: 'placed_lines', label: 'Lines', relatedList: 'order_line' }, after: 'tail', before: 'head' }],
      }],
    };
    expect(findPlacingGroup(stack, 'order', 0, 'order_line', 'order')).toMatchObject({ collection: 'objects', index: 0 });
  });
});

/** The entry on the root of an app of two packages, `sales` with the parent and `billing` with the child: frozen, so copy-on-write or it throws. */
const freeze = <T>(value: T): T => {
  if (value !== null && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
};
function runApp(sales: Record<string, unknown>, billing: Record<string, unknown>) {
  const notices: ConversionApplication[] = [];
  const stack = freeze(structuredClone({ packages: [
    { manifest: { id: 'billing', dependencies: { sales: '^1.0.0' }, ...billing } }, { manifest: { id: 'sales', ...sales } },
  ] }));
  const convert = (input: Record<string, unknown>, emit: (n: ConversionApplication) => void) =>
    conversion().apply(input, emit, { atRest: true, reportTodo: () => { throw new Error('a TODO at rest'); } }) as typeof stack;
  const out = convert(stack, (n) => notices.push(n));
  expect(convert(out, () => { throw new Error('converted again'); })).toBe(out);
  const [child, parent] = out.packages.map((p) => p.manifest as Record<string, any>);
  return { stack, out, child: child!, parent: parent!, notices, salesKept: out.packages[1] === stack.packages[1] };
}

describe('field-inline-grid-keys-to-placing-group — an app of several packages at rest, the parent in a sister package', () => {
  const grid = { inlineEdit: 'form', inlineColumns: [{ name: 'qty' }], inlineAmountField: 'amount' };
  const moved = { inlineEdit: 'form', formColumns: [{ name: 'qty' }], amountField: 'amount' };
  const line = (fk: Record<string, unknown> = grid) => ({ ...child, fields: { order: { type: 'master_detail', reference: 'order', ...fk } } });

  it("fills what the parent's own group leaves out, and what that group declares stands", () => {
    const { parent: sales, child: billing, notices } = runApp(
      { objects: [parent([{ ...ownGroup, amountField: 'net' }])] }, { objects: [line()] },
    );
    expect(sales.objects[0].fieldGroups).toEqual([{ ...ownGroup, ...moved, amountField: 'net' }]);
    expect(billing.objects).toEqual([line({})]);
    expect(notices.map((n) => n.path)).toEqual([
      'packages[1].manifest.objects[0].fieldGroups[0].inlineEdit',
      'packages[1].manifest.objects[0].fieldGroups[0].formColumns',
      'packages[0].manifest.objects[0].fields.order.inlineAmountField',
    ]);
    expect(notices[0]!.from).toBe("packages[0].manifest.objects[0].fields.order.inlineEdit: 'form'");
    expect(notices[2]!.to).toContain('declares its own amountField, which stands');
  });

  it("writes on the group the child's package places, and leaves the parent's package as it is", () => {
    const { salesKept, child: billing } = runApp(
      { objects: [parent([{ key: 'basic', label: 'Basic' }])] },
      { objects: [line()], objectExtensions: [{ extend: 'order', place: [{ group: ownGroup, before: 'basic' }] }] },
    );
    expect(salesKept).toBe(true);
    expect(billing.objectExtensions).toEqual([{ extend: 'order', place: [{ group: { ...ownGroup, ...moved }, before: 'basic' }] }]);
  });

  it("leaves a parent outside the app, and one in the same package, to each body's own pass", () => {
    for (const objects of [[{ ...line(), fields: { order: { type: 'lookup', reference: 'elsewhere', ...grid } } }], [parent([ownGroup]), line()]]) {
      const { stack, out, notices } = runApp({ objects: [{ name: 'other', label: 'Other', fields: {} }] }, { objects });
      expect(out).toBe(stack);
      expect(notices).toEqual([]);
    }
  });
});
