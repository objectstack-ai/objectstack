/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An `object-data-table` whose config sits in the page block's `properties`
 * bag draws the columns that bag names (objectstack#45846).
 *
 * The widget handed the bag on to the `data-table` node it builds, and the
 * inner `SchemaRenderer` copied the bag over the columns the widget had
 * derived. Every other suite of this widget writes its keys on the node, where
 * nothing is copied twice, so each case here goes through the real
 * `SchemaRenderer` with the bag.
 *
 * The measure is PARITY: what a named column draws is what the same block
 * draws for that field when it chooses its columns itself.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
// Registers `object-data-table` (and, through its imports, `data-table`).
import '../index';

const FIELDS = {
  name: { type: 'text', label: { en: 'Part Name', 'zh-CN': '零件名称' } },
  unit_cost: { type: 'currency', label: 'Unit Cost', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
  stage: { type: 'select', label: 'Lifecycle', options: [{ label: 'In Service', value: 'in_service' }, { label: 'Retired', value: 'retired' }] },
  api_key: { type: 'password', label: 'API Key' },
  // Declared, and never in a row: what the server answers for a field the
  // person may not read.
  margin: { type: 'number', label: 'Margin' },
};
const ROWS = [
  { id: 'p1', name: 'Bolt', unit_cost: 1200, stage: 'in_service', api_key: 'RAW-KEY-A' },
  { id: 'p2', name: 'Axle', unit_cost: 90, stage: 'retired', api_key: 'RAW-KEY-B' },
];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

const TWO_ROWS = 2;

/** Mounts the block the way a page does, and answers once its rows are drawn. */
async function drawn(properties: Record<string, unknown>, language = 'en', resources?: Record<string, any>) {
  cleanup();
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(async (_o: string, id: string) => ROWS.find((r) => r.id === id)),
    getObjectSchema: vi.fn(async () => ({ name: 'part', label: 'Part', fields: FIELDS })),
  };
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, ...(resources ? { resources } : {}) }}>
      <SchemaRendererProvider dataSource={dataSource as any}>
        <SchemaRenderer schema={{ id: 'parts', type: 'object-data-table', properties: { objectName: 'part', ...properties } } as any} />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(TWO_ROWS));
  const heads = Array.from(document.querySelectorAll('thead th'));
  const lines = Array.from(document.querySelectorAll('tbody tr'));
  return heads.map((th, i) => ({
    heading: (th.textContent ?? '').trim(),
    headingClass: th.className,
    cells: lines.map((tr) => (tr.children[i] as HTMLElement).innerHTML),
    cellClass: (lines[0].children[i] as HTMLElement).className,
    text: lines.map((tr) => (tr.children[i].textContent ?? '').trim()),
  }));
}

describe('object-data-table in a page block draws the columns its bag names (objectstack#45846)', () => {
  it.each(['en', 'zh-CN'])('plain names draw exactly what the block draws when it chooses its columns itself (%s)', async (language) => {
    const own = await drawn({}, language);
    const named = await drawn({ columns: Object.keys(FIELDS) }, language);

    // CONTROL: the block's own choice is a finished table, not two blanks agreeing.
    expect(own.map((c) => c.heading)).toEqual([language === 'en' ? 'Part Name' : '零件名称', 'Unit Cost', 'Lifecycle', 'API Key', 'Margin']);
    expect(own[1].text[0]).toContain('1,200');
    expect(own[2].text).toEqual(['In Service', 'Retired']);
    expect(own[1].cellClass).toContain('text-right');

    expect(named).toEqual(own);
  });

  it('keeps the authored order, and mixes plain names with object columns', async () => {
    const columns = await drawn({
      columns: ['stage', { field: 'name', label: 'Component' }, { accessorKey: 'unit_cost', header: 'Price' }, { field: 'margin' }],
    });
    expect(columns.map((c) => c.heading)).toEqual(['Lifecycle', 'Component', 'Price', 'Margin']);
    expect(columns[0].text).toEqual(['In Service', 'Retired']);
    expect(columns[1].text).toEqual(['Bolt', 'Axle']);
    expect(columns[2].text[0]).toContain('1,200');
  });

  it('a plain name takes the translated label, and a heading the author wrote stays', async () => {
    const bundle = { en: { app: { fields: { part: { name: 'Bundle Name', stage: 'Bundle Stage', unit_cost: 'Bundle Cost', margin: 'Bundle Margin' } } } } };
    const columns = await drawn(
      { columns: ['name', { field: 'stage', label: 'State' }, { accessorKey: 'unit_cost', header: 'Price' }, { field: 'margin' }] },
      'en',
      bundle,
    );
    expect(columns.map((c) => c.heading)).toEqual(['Bundle Name', 'State', 'Price', 'Bundle Margin']);
  });

  it.each([
    ['a plain name', 'api_key'],
    ['a spec column', { field: 'api_key', label: 'Key' }],
    ['a table column', { accessorKey: 'api_key', header: 'Key' }],
  ])('draws a masked field as the mask, never its value: %s', async (_shape, column) => {
    const [, key] = await drawn({ columns: ['name', column] });
    expect(key.text).toEqual(['••••••', '••••••']);
    expect(document.body.innerHTML).not.toContain('RAW-KEY');
  });

  it('draws no value for a field the server withheld, nor for a name that is no field', async () => {
    const [, withheld, unknown] = await drawn({ columns: ['name', 'margin', 'no_such_field'] });
    expect(withheld.heading).toBe('Margin');
    expect(unknown.heading).toBe('No Such Field');
    expect(unknown.text).toEqual(['', '']);
    expect(withheld.text.join('')).not.toMatch(/\d/);
  });

  it('sorts by a column named plainly', async () => {
    await drawn({ columns: ['name', 'unit_cost'] });
    fireEvent.click(screen.getByText('Unit Cost'));
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll('tbody tr')).map((tr) => tr.children[0].textContent)).toEqual(['Axle', 'Bolt']),
    );
  });

  it('opens the record behind the clicked row', async () => {
    await drawn({ columns: ['name'], drillDown: { enabled: true, mode: 'record' } });
    fireEvent.click(screen.getByText('Axle'));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Retired'));
  });
});
