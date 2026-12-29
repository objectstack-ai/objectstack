/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46447: a total the server leaves empty, because its records are
 * in different units or currencies, says so. The total beside it is unchanged.
 * An exported file and a phone, which have nothing to hover, say it in the
 * cell (objectstack#39768); the file's case is in `DatasetReportRenderer.export-25873.test.tsx`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

const UNIT = 'Not added up: different units';
const CURRENCY = 'Not added up: different currencies';

const ANSWER = {
  rows: [
    { item: 'Bolt', unit: 'kg', pieces: 10, price: 5, worth: 3 },
    { item: 'Bolt', unit: 'lb', pieces: 7, price: 6, worth: 4 },
  ],
  fields: ['item', 'unit', 'pieces', 'price', 'worth'].map((name) => ({ name, type: name === 'item' || name === 'unit' ? 'string' : 'number' })),
  totals: [
    { dimensions: ['item'], rows: [{ item: 'Bolt', pieces: null, price: null, worth: 7 }], notAdded: { pieces: 'unit', price: 'currency' } },
    { dimensions: ['unit'], rows: [{ unit: 'kg', pieces: 10, price: null, worth: 3 }, { unit: 'lb', pieces: 7, price: null, worth: 4 }], notAdded: { price: 'currency' } },
    { dimensions: [], rows: [{ pieces: null, price: null, worth: 7 }], notAdded: { pieces: 'unit', price: 'currency' } },
  ],
};
const VALUES = ['pieces', 'price', 'worth'];
/** Per cell: the reason it states, or its text. */
const cells = (els: HTMLElement[]) => els.map((el) => within(el).queryByTestId('total-not-added')?.title ?? el.textContent);
const tds = (row: HTMLElement) => Array.from(row.querySelectorAll('td')).slice(1) as HTMLElement[];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ item: { fields: {} } }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const draw = (report: Record<string, unknown>) => render(
  <DatasetReportRenderer
    report={{ name: 'stock', dataset: 'stock', values: VALUES, ...report } as never}
    dataSource={{ queryDataset: async () => ANSWER } as never}
  />,
);

describe('a total that cannot be added up, in a report', () => {
  it('in the subtotal and the grand total of a summary', async () => {
    draw({ type: 'summary', rows: ['item', 'unit'] });
    expect(cells(tds(await screen.findByTestId('dataset-report-total-row')))).toEqual([UNIT, CURRENCY, '7']);
    expect(cells(tds(screen.getByTestId('dataset-report-subtotal-row')))).toEqual([UNIT, CURRENCY, '7']);
    // It still reads as an empty cell, and the reason is there without a pointer.
    expect(screen.getAllByTestId('total-not-added')[0].textContent).toBe(`—${UNIT}`);
  });

  it('in each total of a matrix, by what that total groups by', async () => {
    draw({ type: 'matrix', rows: ['item'], columns: ['unit'] });
    expect(cells(await screen.findAllByTestId('matrix-row-total'))).toEqual([UNIT, CURRENCY, '7']);
    expect(cells(tds(screen.getByTestId('matrix-total-row')))).toEqual(['10', CURRENCY, '3', '7', CURRENCY, '4', UNIT, CURRENCY, '7']);
  });

  describe('where there is no hint to hover', () => {
    const realWidth = window.innerWidth;
    const setWindowWidth = (value: number) =>
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
    afterEach(() => setWindowWidth(realWidth));

    const SUMMARY = { type: 'summary', rows: ['item', 'unit'] };
    const MATRIX = { type: 'matrix', rows: ['item'], columns: ['unit'] };

    it('a phone writes the reason under the mark, on every such total', async () => {
      setWindowWidth(390);
      draw(SUMMARY);
      const total = await screen.findByTestId('report-phone-total');
      const measures = (line: HTMLElement) => within(line).getAllByTestId('report-phone-measure').map((el) => el.textContent);
      expect(measures(total)).toEqual([`pieces—${UNIT}`, `price—${CURRENCY}`, 'worth7']);
      expect(measures(screen.getByTestId('report-phone-subtotal'))).toEqual([`pieces—${UNIT}`, `price—${CURRENCY}`, 'worth7']);
      expect(within(screen.getAllByTestId('report-phone-detail')[0]!).queryByTestId('report-phone-not-added')).toBeNull();
    });

    it('a phone’s cross-tab too', async () => {
      setWindowWidth(390);
      draw(MATRIX);
      const texts = (line: HTMLElement) => Array.from(line.querySelectorAll('td')).map((el) => el.textContent);
      // A row's own total, then the total row.
      expect(texts(await screen.findByTestId('report-phone-matrix-row')).slice(-3)).toEqual([`—${UNIT}`, `—${CURRENCY}`, '7']);
      expect(texts(screen.getByTestId('report-phone-matrix-total'))).toEqual(['10', `—${CURRENCY}`, '3', '7', `—${CURRENCY}`, '4', `—${UNIT}`, `—${CURRENCY}`, '7']);
    });
  });
});
