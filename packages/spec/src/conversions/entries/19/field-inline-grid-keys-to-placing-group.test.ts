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
});
