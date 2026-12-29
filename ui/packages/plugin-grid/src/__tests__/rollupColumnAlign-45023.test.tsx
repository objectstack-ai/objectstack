/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45023: a roll-up (`summary`) column that draws a figure aligns
 * right, header and cells, as the currency columns beside it do, on every path
 * that builds the grid's columns. A roll-up that draws a date does not, and a
 * column's own `align` wins.
 */

import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ObjectGrid } from '../ObjectGrid';
import { alignsAsNumber } from '../objectGridGenerateColumns';

registerAllFields();

afterEach(cleanup);

const rollup = (fn: string, field?: string, extra: Record<string, unknown> = {}) => ({
  type: 'summary',
  summaryOperations: { object: 'payment', function: fn, ...(field && { field }) },
  ...extra,
});

const FIELDS: Record<string, Record<string, unknown>> = {
  name: { type: 'text', label: 'Plan' },
  planned: { type: 'currency', label: 'Planned' },
  received: rollup('sum', 'amount', { label: 'Received', scale: 2 }),
  received_money: rollup('sum', 'amount', { label: 'Received Money', currencyConfig: { currencyMode: 'dynamic' } }),
  payments: rollup('count', undefined, { label: 'Payments' }),
  typical: rollup('avg', 'amount', { label: 'Typical' }),
  largest: rollup('max', 'amount', { label: 'Largest' }),
  smallest: rollup('min', 'amount', { label: 'Smallest' }),
  last_paid: rollup('max', 'paid_on', { label: 'Last Paid' }),
  open: { type: 'currency', label: 'Open' },
};

const FIGURES = ['planned', 'received', 'received_money', 'payments', 'typical', 'largest', 'smallest', 'open'];
const NAMES = Object.keys(FIELDS);

// The first row holds no payment yet: what a `min` or `max` draws is read off
// the rows that hold one.
const ROWS = [
  { id: 'r0', name: 'Deposit', planned: 900, received: 0, received_money: 0, payments: 0, typical: null, largest: null, smallest: null, last_paid: null, open: 900 },
  { id: 'r1', name: 'Handover', planned: 24000, received: 9000, received_money: 9000, payments: 2, typical: 4500, largest: 6000, smallest: 3000, last_paid: '2026-11-03', open: 15000 },
];

async function renderGrid(schemaExtra: Record<string, unknown>, rows: unknown[] = ROWS) {
  const dataSource = {
    find: vi.fn(async () => ({ data: rows, total: rows.length, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({ name, fields: structuredClone(FIELDS) }),
  } as never;
  const { container } = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          <ObjectGrid
            schema={{
              type: 'object-grid',
              objectName: 'payment_plan',
              data: { provider: 'value', items: rows },
              pagination: { pageSize: 50 },
              ...schemaExtra,
            } as never}
            dataSource={dataSource}
          />
        </SchemaRendererProvider>
      </ActionProvider>
    </I18nProvider>,
  );
  // The label comes from the object definition, so the columns are typed by it.
  await waitFor(() => expect(screen.getAllByText('Received Money').length).toBeGreaterThan(0));
  return container;
}

/** The fields whose header AND every body cell are right-aligned. */
function rightAligned(container: HTMLElement): string[] {
  const headers = Array.from(container.querySelectorAll('thead th'));
  const rows = Array.from(container.querySelectorAll('tbody tr'));
  return NAMES.filter((name) => {
    const at = headers.findIndex((th) => (th.textContent ?? '').trim() === FIELDS[name].label);
    expect(at, `header of ${name}`).toBeGreaterThanOrEqual(0);
    const column = [headers[at], ...rows.map((tr) => tr.querySelectorAll('td')[at])];
    const right = column.map((cell) => cell.classList.contains('text-right'));
    // A header and its cells never disagree.
    expect(new Set(right).size, `${name}: header and cells agree`).toBe(1);
    return right[0];
  });
}

const PATHS: Array<[string, Record<string, unknown>]> = [
  ['ListColumn objects', { columns: NAMES.map((field) => ({ field })) }],
  ['string columns', { columns: NAMES }],
  ['inline rows + fields projection', { fields: NAMES }],
  ['auto-generated columns', {}],
];

describe('a roll-up column that draws a figure aligns right (objectstack#45023)', () => {
  it.each(PATHS)('%s: figures right, a date roll-up not', async (_path, schemaExtra) => {
    const container = await renderGrid(schemaExtra);
    expect(rightAligned(container)).toEqual(FIGURES);
  });

  it('a column’s own `align` wins', async () => {
    const container = await renderGrid({
      columns: NAMES.map((field) =>
        field === 'received' ? { field, align: 'left' } : field === 'last_paid' ? { field, align: 'right' } : { field }),
    });
    expect(rightAligned(container)).toEqual([...FIGURES.filter((f) => f !== 'received' && f !== 'open'), 'last_paid', 'open']);
  });
});

describe('alignsAsNumber on a roll-up', () => {
  const noValue = () => false;

  it.each(['count', 'sum', 'avg'])('%s is a figure before any row holds a value', (fn) => {
    expect(alignsAsNumber('summary', rollup(fn, 'amount'), noValue)).toBe(true);
  });

  it.each(['min', 'max'])('%s is a figure when it declares its currency or a row holds a number', (fn) => {
    expect(alignsAsNumber('summary', rollup(fn, 'amount', { currencyConfig: { currencyMode: 'dynamic' } }), noValue)).toBe(true);
    expect(alignsAsNumber('summary', rollup(fn, 'amount'), () => true)).toBe(true);
  });

  it.each(['min', 'max'])('%s with nothing to tell its type by keeps the default alignment', (fn) => {
    expect(alignsAsNumber('summary', rollup(fn, 'amount'), noValue)).toBe(false);
  });

  it('a formula still answers by its declared returnType alone', () => {
    expect(alignsAsNumber('formula', { returnType: 'currency' }, noValue)).toBe(true);
    expect(alignsAsNumber('formula', { returnType: 'text' }, () => true)).toBe(false);
    expect(alignsAsNumber('formula', {}, () => true)).toBe(false);
  });
});
