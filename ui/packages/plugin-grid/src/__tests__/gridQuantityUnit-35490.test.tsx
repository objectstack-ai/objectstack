/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35490 (ADR-0158 R1 display), in the object grid: a quantity
 * draws with its unit's label and display decimal places, and a `record`-mode
 * quantity reads its row's code even when the code column is not shown, so
 * the grid's read carries the code field and the row's organization.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import { LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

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

/*
 * objectstack#44586 — the cell editor of a unit field is the form's unit
 * picker, for a field that is a unit only because a quantity points at it as
 * for one that declares it; a text field nothing points at keeps its text box.
 */
describe('object grid: editing a unit field in a cell (objectstack#44586)', () => {
  beforeEach(() => {
    __clearRecordCrudVerdictCache();
    installExplainDouble();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const FIELDS_44586 = {
    name: { name: 'name', type: 'text', label: 'Item' },
    note: { name: 'note', type: 'text', label: 'Note' },
    weight: { name: 'weight', type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' } },
    weight_unit: { name: 'weight_unit', type: 'text', label: 'Weight unit' },
    unit: { name: 'unit', type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
  };
  type Fields = Record<string, Record<string, unknown>>;

  async function openGrid(fields: Fields = FIELDS_44586) {
    const store: Record<string, unknown> = { id: 'e1', name: 'Tea', note: 'plain', weight: 2, weight_unit: 'KGM', unit: 'H87', organization_id: 'org_a' };
    const update = vi.fn(async (_object: string, _id: string, changes: Record<string, unknown>) => ({ ...Object.assign(store, changes) }));
    const ds = {
      find: async (object: string) => {
        if (object === 'sys_unit') {
          return {
            data: [
              { code: 'JIN', label: 'Jin', dimension: 'mass', retired: false, organization_id: 'org_a' },
              { code: 'JIN', label: 'Jin B', dimension: 'mass', retired: false, organization_id: 'org_b' },
              { code: 'BOX', label: 'Box of 12', dimension: 'package', retired: false, organization_id: 'org_a' },
            ],
          };
        }
        if (object === 'sys_standard_unit_setting') return { data: [] };
        return { data: [{ ...store }], total: 1 };
      },
      findOne: async () => ({ ...store }),
      update,
      getObjectSchema: async () => ({ name: 'edit_line', fields }),
    };
    render(
      <LocalizationProvider value={{ locale: 'en-US' }}>
        <SchemaRendererProvider dataSource={ds as never}>
          <ActionProvider>
            <button type="button" data-testid="outside">outside</button>
            <ObjectGrid
              schema={{ type: 'object-grid', objectName: 'edit_line', editable: true, columns: ['name', 'note', 'weight', 'weight_unit', 'unit'].map((field) => ({ field })) } as never}
              dataSource={ds as never}
            />
          </ActionProvider>
        </SchemaRendererProvider>
      </LocalizationProvider>,
    );
    await waitFor(() => expect(rowTexts()[0]).toContain('kilogram'));
    const cell = (text: string) =>
      [...document.querySelectorAll('tbody tr td')].find((td) => (td.textContent ?? '').replace(/\u00a0/g, ' ').trim() === text) as HTMLElement;
    const edit = async (text: string) => {
      const td = cell(text);
      fireEvent.click(td);
      fireEvent.doubleClick(td);
      await act(async () => {});
      return td.querySelector('[data-slot="cell-editor-overlay"]') as HTMLElement | null;
    };
    return { update, edit };
  }
  const options = () => screen.getAllByRole('option').map((o) => o.textContent ?? '');

  it('offers the units of the quantity\'s dimension and of the row\'s organization, and saves the code once', async () => {
    const { update, edit } = await openGrid();
    const layer = (await edit('kilogram'))!;
    fireEvent.click(layer.querySelector('[data-unit-code="KGM"]')!);
    const offered = options();
    expect(offered.some((o) => o.startsWith('Jin') && o.includes('JIN'))).toBe(true);
    expect(offered.some((o) => /Jin B|Box of 12|piece/.test(o))).toBe(false);
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.startsWith('Jin'))!);
    expect(update).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByTestId('outside'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][2]).toEqual({ weight_unit: 'JIN' });
    // The cell names the unit, and the quantity beside it reads in it.
    await waitFor(() => expect(rowTexts()[0]).toMatch(/2(\.0+)? Jin.*Jin/));
    expect(document.querySelector('[data-unit-code]')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('Escape leaves the cell with nothing written', async () => {
    const { update, edit } = await openGrid();
    const layer = (await edit('kilogram'))!;
    fireEvent.keyDown(layer.querySelector('[data-unit-code]')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-unit-code]')).toBeNull());
    expect(update).not.toHaveBeenCalled();
    expect(rowTexts()[0]).toContain('kilogram');
  });

  it('a field that declares itself a unit keeps its picker, and a text field nothing points at its text box', async () => {
    const { edit } = await openGrid();
    const declared = (await edit('piece'))!;
    expect(declared.querySelector('[data-unit-code="H87"]')).not.toBeNull();
    fireEvent.keyDown(declared.querySelector('[data-unit-code]')!, { key: 'Escape' });
    const plain = (await edit('plain'))!;
    expect(plain.querySelector('input')).toHaveValue('plain');
    expect(plain.querySelector('[data-unit-code]')).toBeNull();
  });

  it('a read-only pointed-at field opens no editor', async () => {
    const { edit } = await openGrid({ ...FIELDS_44586, weight_unit: { ...FIELDS_44586.weight_unit, readonly: true } });
    expect(await edit('kilogram')).toBeNull();
    expect(document.querySelector('[data-unit-code]')).toBeNull();
  });
});
