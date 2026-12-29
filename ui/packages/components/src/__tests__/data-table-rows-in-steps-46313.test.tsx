/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46313 — "Show all" under a document's lines drew thousands of
 * rows in one go, and the page stood still for seconds. A table on the page
 * that grows that much draws them in steps; every other table draws as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SchemaRenderer } from '@object-ui/react';
// Registers the renderers at module scope (objectui#3010/#3021).
import '../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider } from '../context/gridCellSelection';

const cell = vi.fn((value: unknown) => <span>{String(value)}</span>);
const schema = (count: number, over: Record<string, unknown> = {}) => ({
  type: 'data-table' as const,
  columns: [{ header: 'Name', accessorKey: 'name', cell }],
  data: Array.from({ length: count }, (_, i) => ({ id: `r${i + 1}`, name: `Line ${i + 1}` })),
  pagination: false,
  summaryRow: { cells: { name: `Sum of ${count}` } },
  ...over,
}) as any;

const arriving = () => screen.queryByTestId('data-table-rows-arriving');
/** The lines on the page, in order, without the row that says more are coming. */
const drawnNames = () => [...document.querySelectorAll('tbody > tr:not([data-testid])')].map((row) => row.textContent);
const drawnRows = () => drawnNames().length;
/** One step: the timer that starts it, and React's work for it. */
const step = () => act(async () => { await vi.advanceTimersToNextTimerAsync(); });

describe('a table on the page that grows by many rows at once', () => {
  beforeEach(() => { vi.useFakeTimers(); cell.mockClear(); });
  afterEach(() => vi.useRealTimers());

  const grow = (from: number, to: number, over?: Record<string, unknown>) => {
    const view = render(<SchemaRenderer schema={schema(from, over)} />);
    view.rerender(<SchemaRenderer schema={schema(to, over)} />);
    return view;
  };

  it('keeps the rows it had and draws the new ones in steps, until all are there', async () => {
    grow(10, 450);
    expect(drawnRows()).toBe(10);
    // The total row is there from the start, and it is of every line.
    expect(screen.getByTestId('data-table-summary-name')).toHaveTextContent('Sum of 450');
    const counts: number[] = [];
    while (drawnRows() < 450) { await step(); counts.push(drawnRows()); }
    expect(counts).toEqual([110, 210, 310, 410, 450]);
    expect(arriving()).toBeNull();
    expect(screen.getByText('Line 450')).toBeInTheDocument();
  });

  it('says after the last drawn row that more are coming', async () => {
    grow(10, 450);
    await step();
    expect(arriving()).toHaveTextContent('Loading…');
    expect(document.querySelector('tbody')!.lastElementChild).toBe(arriving());
  });

  it('never mixes two sets of rows: a new order, fewer rows and more rows while the first still arrive', async () => {
    const names = (count: number) => schema(count).data.map((row: { name: string }) => row.name) as string[];
    const view = grow(10, 450);
    await step();
    const sorted = schema(450);
    sorted.data.reverse();
    view.rerender(<SchemaRenderer schema={sorted} />);
    expect(drawnNames()).toEqual(names(450).reverse().slice(0, 110));
    await step();
    expect(drawnNames()).toEqual(names(450).reverse().slice(0, 210));

    view.rerender(<SchemaRenderer schema={schema(40)} />);
    expect(drawnNames()).toEqual(names(40));
    expect(arriving()).toBeNull();

    view.rerender(<SchemaRenderer schema={schema(450)} />);
    await step();
    view.rerender(<SchemaRenderer schema={schema(600)} />);
    while (arriving()) await step();
    expect(drawnNames()).toEqual(names(600));
  });

  it('keeps a row ticked while the others arrive', async () => {
    grow(10, 450, { selectable: true });
    await step();
    fireEvent.click(screen.getAllByRole('checkbox')[3]!);
    while (arriving()) await step();
    const ticked = document.querySelectorAll('tbody > tr[data-state="selected"]');
    expect([...ticked].map((row) => row.textContent)).toEqual(['Line 3']);
  });

  it('draws a row once: a step passes over the rows that are there', async () => {
    grow(10, 450);
    await step();
    cell.mockClear();
    await step();
    const values = new Set(cell.mock.calls.map(([value]) => value));
    expect(values.size).toBe(100);
    expect(values.has('Line 110')).toBe(false);
    expect(values.has('Line 111')).toBe(true);
  });

  it('sizes the columns once the last row is there, not at every step', async () => {
    const sized = new Set<Element>();
    const read = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.closest('td') && this.hasAttribute('data-auto-width-key')) sized.add(this);
      return { width: 40, height: 20 } as DOMRect;
    });
    try {
      grow(10, 450);
      sized.clear();
      while (drawnRows() < 410) await step();
      expect(sized.size).toBe(0);
      await step();
      expect(drawnRows()).toBe(450);
      expect(sized.size).toBe(450);
    } finally {
      read.mockRestore();
    }
  });

  it('draws every row before the page is printed', () => {
    grow(10, 450);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(drawnRows()).toBe(450);
  });

  it('ticks every line, also the ones that have not arrived', async () => {
    const onSelectionChange = vi.fn();
    grow(10, 450, { selectable: true, onSelectionChange });
    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    expect(onSelectionChange.mock.lastCall![0]).toHaveLength(450);
    while (arriving()) await step();
    expect(document.querySelectorAll('tbody > tr[data-state="selected"]')).toHaveLength(450);
  });

  it('draws a list with keyboard cells at once, so that the focus reaches the last row', async () => {
    // Selected cells, as a list has them, and the plain keyboard grid.
    for (const selection of [{}, null]) {
      const list = (count: number) => (
        <GridCellSelectionProvider value={selection}><SchemaRenderer schema={schema(count, { keyboardNavigation: true })} /></GridCellSelectionProvider>
      );
      const view = render(list(10));
      const cellOf = (row: number) => document.querySelector<HTMLElement>(`[data-grid-cell="${row}:0"]`)!;
      fireEvent.click(cellOf(0));
      if (!selection) act(() => cellOf(0).focus());
      view.rerender(list(450));
      expect(arriving()).toBeNull();
      fireEvent.keyDown(document.activeElement!, { key: 'End', ctrlKey: true });
      await act(async () => { await vi.runOnlyPendingTimersAsync(); });
      expect(cellOf(449).contains(document.activeElement)).toBe(true);
      view.unmount();
    }
  });

  it('draws at once: up to 300 new rows, fewer rows, and a table that opens with its rows', () => {
    const view = grow(10, 310);
    expect(drawnRows()).toBe(310);
    view.rerender(<SchemaRenderer schema={schema(20)} />);
    expect(drawnRows()).toBe(20);
    view.unmount();
    render(<SchemaRenderer schema={schema(450)} />);
    expect(drawnRows()).toBe(450);
  });
});
