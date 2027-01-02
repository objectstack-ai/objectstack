/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46818 — a dataset `table` or `pivot` tile takes `layout.h` as its
 * real height: its rows scroll inside, the header and total rows stay in view,
 * the table runs to the card's edges, and paper lifts the limit.
 *
 * The test DOM has no layout, so this file pins the CONTRACT (which element
 * carries the height, scrolls and sticks); the measured heights and the printed
 * pages are in the pull request, from a browser.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import '@object-ui/components';
import '../index';
import { DashboardRenderer } from '../DashboardRenderer';

const desktopWidth = window.innerWidth;
afterEach(() => {
  cleanup();
  window.innerWidth = desktopWidth;
});

const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

const source = (rows = 3) => ({
  queryDataset: vi.fn(async () => ({
    rows: Array.from({ length: rows }, (_, i) => ({ region: `Region ${i}`, stage: 'won', total: i + 1 })),
    fields: [
      { name: 'region', label: 'Region', type: 'string' },
      { name: 'stage', label: 'Stage', type: 'string' },
      { name: 'total', label: 'Total', type: 'number' },
    ],
    totals: [
      { dimensions: [], rows: [{ total: 6 }] },
      { dimensions: ['stage'], rows: [{ stage: 'won', total: 6 }] },
      { dimensions: ['region'], rows: Array.from({ length: rows }, (_, i) => ({ region: `Region ${i}`, total: i + 1 })) },
    ],
  })),
});

type Tile = Record<string, unknown>;
const table: Tile = {
  id: 'tile', type: 'table', title: 'Sales by region', dataset: 'sales',
  dimensions: ['region'], values: ['total'], layout: { x: 0, y: 0, w: 12, h: 5 },
};

async function draw(tile: Tile, { dashboard = {}, rows = 3 }: { dashboard?: Tile; rows?: number } = {}) {
  const schema = { type: 'dashboard', name: 'd', label: 'D', columns: 12, widgets: [tile], ...dashboard };
  render(<DashboardRenderer schema={schema as never} dataSource={source(rows) as never} />);
  await act(async () => {});
}

const scroller = () => screen.findByTestId('dataset-table-scroller');
const cardOf = (el: Element) => el.closest('.rounded-lg.border') as HTMLElement;
const heightOf = (card: HTMLElement) => card.style.getPropertyValue('--table-tile-height');

describe('a dataset table tile takes layout.h as its height (objectstack#46818)', () => {
  it.each([
    ['table', table],
    ['pivot', { ...table, type: 'pivot', dimensions: ['region', 'stage'] }],
  ])('%s: the tile holds the height of its rows and gaps, and the rows scroll inside', async (_type, tile) => {
    await draw(tile);
    const box = await scroller();
    const card = cardOf(box);
    // Five 5rem rows and the four 1rem gaps between them.
    expect(heightOf(card)).toBe('29rem');
    expect(classesOf(card)).toEqual(expect.arrayContaining(['[contain:size]', 'min-h-[var(--table-tile-height)]']));
    expect(classesOf(box)).toEqual(expect.arrayContaining(['overflow-auto', 'min-h-0']));
  });

  it('counts the dashboard\'s own gap', async () => {
    await draw(table, { dashboard: { gap: 0 } });
    expect(heightOf(cardOf(await scroller()))).toBe('25rem');
  });

  it('a tile with no layout takes the rows the positioned grid gives it', async () => {
    await draw({ ...table, layout: undefined });
    expect(heightOf(cardOf(await scroller()))).toBe('23rem');
  });

  it('on a phone the height is a maximum, so a short table stays short', async () => {
    window.innerWidth = 390;
    await draw(table);
    const card = cardOf(await scroller());
    expect(heightOf(card)).toBe('29rem');
    expect(classesOf(card)).toContain('max-h-[min(var(--table-tile-height),70dvh)]');
    expect(classesOf(card)).not.toContain('[contain:size]');
  });

  it('a chart keeps layout.h as a minimum', async () => {
    await draw({ ...table, type: 'bar' });
    const card = cardOf(await screen.findByText('Sales by region'));
    expect(heightOf(card)).toBe('');
    expect(classesOf(card)).not.toContain('[contain:size]');
  });

  it('the header and total rows stick, on an opaque ground', async () => {
    await draw(table);
    const box = await scroller();
    expect(classesOf(box.querySelector('thead')!)).toEqual(expect.arrayContaining(['sticky', 'top-0', 'bg-card']));
    expect(classesOf(box.querySelector('tfoot')!)).toEqual(expect.arrayContaining(['sticky', 'bottom-0', 'bg-card']));
    cleanup();
    await draw({ ...table, type: 'pivot', dimensions: ['region', 'stage'] });
    expect(classesOf(await screen.findByTestId('matrix-total-row'))).toEqual(
      expect.arrayContaining(['sticky', 'bottom-0', 'bg-card']),
    );
  });

  it('the table runs to the card edge; a message keeps the body padding', async () => {
    await draw(table);
    const frame = (await scroller()).parentElement!;
    expect(frame.hasAttribute('data-dataset-table')).toBe(true);
    expect(classesOf(frame.parentElement!)).toContain('has-[>[data-dataset-table]]:p-0');
    cleanup();
    await draw(table, { rows: 0 });
    expect(screen.queryByTestId('dataset-table-scroller')).toBeNull();
    expect(document.querySelector('[data-dataset-table]')).toBeNull();
  });

  it('the scroll area takes the keyboard, under the tile\'s title', async () => {
    await draw(table);
    await scroller();
    expect(screen.getByRole('region', { name: 'Sales by region' }).tabIndex).toBe(0);
  });

  it('paper lifts every limit', async () => {
    await draw(table);
    const box = await scroller();
    expect(classesOf(cardOf(box))).toEqual(
      expect.arrayContaining(['print:[contain:none]', 'print:min-h-0', 'print:h-auto', 'print:row-auto!']),
    );
    expect(classesOf(box)).toContain('print:overflow-visible');
    expect(classesOf(box.querySelector('thead')!)).toContain('print:static');
  });

  it.each([
    ['dataset table', table],
    ['pivot', { ...table, type: 'pivot', dimensions: ['region', 'stage'] }],
    ['static table', { id: 'tile', type: 'table', title: 'Sales by region', layout: table.layout, options: { data: { items: [{ region: 'North' }] } } }],
  ])('%s: on paper the tile takes the full width and its cells wrap (objectstack#46904)', async (_kind, tile) => {
    await draw(tile);
    const card = cardOf(await screen.findByText('Sales by region'));
    expect(classesOf(card)).toEqual(
      expect.arrayContaining(['print:col-span-full!', 'print:[&_:is(td,th,td_*,th_*)]:whitespace-normal']),
    );
  });

  it('a chart keeps its own width on paper, and its card does not break over two sheets (objectstack#47737)', async () => {
    await draw({ ...table, type: 'bar' });
    const classes = classesOf(cardOf(await screen.findByText('Sales by region')));
    expect(classes).not.toContain('print:col-span-full!');
    expect(classes).toContain('print:has-data-[slot=chart]:break-inside-avoid');
  });
});
