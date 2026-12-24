/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35490 (ADR-0158 R1 display), in the object grid: a quantity
 * draws with its unit's label and display decimal places, and a `record`-mode
 * quantity reads its row's code even when the code column is not shown, so
 * the grid's read carries the code field and the row's organization.
 */

import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();
afterEach(cleanup);

const FIELDS = {
  name: { name: 'name', type: 'text', label: 'Line' },
  qty: { name: 'qty', type: 'number', label: 'Qty', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
  weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  unit_code: { name: 'unit_code', type: 'text', label: 'Unit' },
};
const RAW = [
  { id: 'l1', name: 'L1', qty: 4, weight: 1.25, unit_code: 'BOX_12', organization_id: 'org_a' },
  { id: 'l2', name: 'L2', qty: 1.5, weight: 2, unit_code: 'GRM', organization_id: 'org_a' },
  { id: 'l3', name: 'L3', qty: 2, weight: 3, unit_code: 'JIN1', organization_id: 'org_a' },
];
const UNITS = [
  { code: 'BOX_12', label: 'Box of 12', decimal_places: 1, retired: false, organization_id: 'org_a' },
  { code: 'JIN1', label: 'Jin', decimal_places: 2, retired: true, organization_id: 'org_a' },
];
const SETTINGS = [
  { code: 'GRM', decimal_places: 3, organization_id: 'org_a' },
  { code: 'KGM', decimal_places: 1, organization_id: 'org_a' },
];

/** A source that honours `$select`, as the server does, and answers the unit tables. */
function source() {
  const calls: Array<{ object: string; params: Record<string, unknown> }> = [];
  const ds = {
    find: async (object: string, p: Record<string, unknown>) => {
      calls.push({ object, params: p });
      if (object === 'sys_unit') return { data: UNITS };
      if (object === 'sys_standard_unit_setting') return { data: SETTINGS };
      const sel = Array.isArray(p?.$select) ? (p.$select as string[]) : undefined;
      const data = RAW.map((r) => (sel ? Object.fromEntries(Object.entries(r).filter(([k]) => k === 'id' || sel.includes(k))) : r));
      return { data, total: data.length };
    },
    findOne: async () => null,
    create: async () => ({}),
    update: async () => ({}),
    delete: async () => true,
    getObjectSchema: async () => ({ name: 'line', fields: FIELDS }),
  };
  return { ds, calls };
}

const rowTexts = () => [...document.querySelectorAll('tbody tr')].map((tr) => (tr.textContent ?? '').replace(/\u00a0/g, ' '));

describe('object grid: a quantity with its unit (objectstack#35490)', () => {
  it("draws each row in its own unit, with the unit column not shown", async () => {
    const { ds, calls } = source();
    render(
      <LocalizationProvider value={{ locale: 'en-US' }}>
        {/* The host's data source, as the console provides it to every cell. */}
        <SchemaRendererProvider dataSource={ds as never}>
          <ActionProvider>
            <ObjectGrid schema={{ type: 'object-grid', objectName: 'line', columns: [{ field: 'name' }, { field: 'qty' }, { field: 'weight' }] } as never} dataSource={ds as never} />
          </ActionProvider>
        </SchemaRendererProvider>
      </LocalizationProvider>,
    );
    await waitFor(() => expect(screen.getByText('L1')).toBeInTheDocument());
    await waitFor(() => {
      const rows = rowTexts();
      expect(rows[0]).toContain('4.0 Box of 12');
      expect(rows[0]).toContain('1.3 kilogram');
      expect(rows[1]).toContain('1.500 gram');
      expect(rows[2]).toContain('2 JIN1');
    });
    const read = calls.find((c) => c.object === 'line')!;
    expect(read.params.$select).toEqual(expect.arrayContaining(['unit_code', 'organization_id']));
  });
});

describe('object grid with no SchemaRendererProvider: the known degraded shape (objectstack#35490)', () => {
  it('reads no unit rows, so a standard unit keeps its label at the field width and an org unit shows its code, with no error', async () => {
    const { ds, calls } = source();
    render(
      <LocalizationProvider value={{ locale: 'en-US' }}>
        <ActionProvider>
          <ObjectGrid schema={{ type: 'object-grid', objectName: 'line', columns: [{ field: 'name' }, { field: 'qty' }, { field: 'weight' }] } as never} dataSource={ds as never} />
        </ActionProvider>
      </LocalizationProvider>,
    );
    await waitFor(() => expect(screen.getByText('L1')).toBeInTheDocument());
    const rows = rowTexts();
    expect(rows[0]).toContain('4 BOX_12');
    expect(rows[0]).toContain('1.25 kilogram');
    expect(rows[1]).toContain('1.5 gram');
    expect(calls.some((c) => c.object === 'sys_unit' || c.object === 'sys_standard_unit_setting')).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/*
 * objectstack#44374 — a unit field reads by its unit's name in the grid, as a
 * table and as phone cards: one that declares `unitMode: 'code'`, and one that
 * is a unit only because a quantity points at it. The row's organization
 * arrives as text or expanded to its record.
 */
const ORG_A = { id: 'org_a', name: 'Acme' };
const DELIVERY = {
  fields: {
    name: { name: 'name', type: 'text', label: 'Item' },
    unit: { name: 'unit', type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
    weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
    weight_unit: { name: 'weight_unit', type: 'text', label: 'Weight unit' },
  },
  rows: [
    { id: 'd1', name: 'Mug', unit: 'H87', weight: 8, weight_unit: 'KGM', organization_id: ORG_A },
    { id: 'd2', name: 'Tea', unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: ORG_A },
    { id: 'd3', name: 'Rice', unit: 'BOX', weight: 15, weight_unit: 'JIN', organization_id: 'org_b' },
    { id: 'd4', name: 'Rope', unit: 'OLD', weight: 1, weight_unit: 'NOPE', organization_id: ORG_A },
  ] as Record<string, unknown>[],
  units: [
    { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
    { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
    { code: 'JIN', label: 'Jin', retired: false, organization_id: 'org_a' },
    { code: 'JIN', label: 'Jin B', retired: false, organization_id: 'org_b' },
    { code: 'OLD', label: 'Old box', retired: true, organization_id: 'org_a' },
  ],
};

describe('object grid: a unit field reads by its unit name (objectstack#44374)', () => {
  const width = window.innerWidth;
  afterEach(() => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width }));

  const deliverySource = () => ({
    find: async (object: string) => {
      const data = object === 'sys_unit' ? DELIVERY.units : object === 'sys_standard_unit_setting' ? [] : DELIVERY.rows;
      return { data, total: data.length };
    },
    findOne: async () => null,
    create: async () => ({}),
    update: async () => ({}),
    delete: async () => true,
    getObjectSchema: async () => ({ name: 'delivery_line', fields: DELIVERY.fields }),
  });
  const COLUMNS: Array<[string, unknown]> = [
    ['column objects', [{ field: 'name' }, { field: 'unit' }, { field: 'weight_unit' }]],
    ['column names', ['name', 'unit', 'weight_unit']],
    // No columns: the grid makes its own from the object's fields.
    ['derived columns', undefined],
  ];
  const cases = [1280, 390].flatMap((px) => COLUMNS.map(([form, columns]) => [px, form, columns] as const));

  it.each(cases)('at %i px, from %s', async (px, _form, columns) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: px });
    const ds = deliverySource();
    const { container } = render(
      <LocalizationProvider value={{ locale: 'en-US' }}>
        <SchemaRendererProvider dataSource={ds as never}>
          <ActionProvider>
            <ObjectGrid schema={{ type: 'object-grid', objectName: 'delivery_line', columns } as never} dataSource={ds as never} />
          </ActionProvider>
        </SchemaRendererProvider>
      </LocalizationProvider>,
    );
    await waitFor(() => {
      const texts = (container.textContent ?? '').replace(/\u00a0/g, ' ');
      // Rows are drawn in order: each row's text runs from its name to the next.
      const row = (from: string, to?: string) => texts.slice(texts.indexOf(from), to ? texts.indexOf(to) : undefined);
      expect(row('Mug', 'Tea')).toMatch(/piece.*kilogram/);
      expect(row('Tea', 'Rice')).toMatch(/Box of 12.*Jin/);
      expect(row('Rice', 'Rope')).toMatch(/Box of 24.*Jin B/);
      expect(row('Rope')).toMatch(/OLD.*NOPE/);
      expect(texts).not.toMatch(/H87|KGM|BOX|JIN|Old box/);
    });
    expect(container.querySelector('tbody tr') === null).toBe(px < 768);
  });
});
