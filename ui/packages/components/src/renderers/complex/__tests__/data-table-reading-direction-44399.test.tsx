/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44399 — the table is read from the side its page is read from.
 *
 * In Arabic the columns run right to left. The heads name the start side, the
 * frozen columns hold the start edge, and what is computed from a pointer
 * follows: a drag to the left widens a column, a menu opens from the head's
 * right corner, and the box counts `scrollLeft` down from zero.
 *
 * jsdom does no layout, so rects and the scroll geometry are stubbed. The drawn
 * result was read in a real browser and is on the pull request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../ui/table';
import { startEdgeX } from '../dataTableDirection';
import '../data-table';

const baseSchema = {
  columns: [
    { header: 'Name', accessorKey: 'name' },
    { header: 'Amount', accessorKey: 'amount', align: 'right' },
  ],
  data: [{ id: '1', name: 'Alice', amount: 100 }],
  pagination: false,
  searchable: false,
};

function renderTable(direction: 'ltr' | 'rtl', extra: Record<string, unknown> = {}) {
  const DataTable = ComponentRegistry.get('data-table') as React.ComponentType<{ schema: unknown }>;
  return render(
    <div dir={direction} style={{ direction }}>
      <DataTable schema={{ ...baseSchema, ...extra }} />
    </div>,
  );
}

const headOf = (name: string) => screen.getByText(name).closest('th') as HTMLElement;

describe('data-table in a right-to-left page (objectstack#44399)', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([
    // The handle is at the column's end: right in English, left in Arabic.
    ['ltr', 60, 260],
    ['rtl', -60, 260],
    ['ltr', -60, 140],
    ['rtl', 60, 140],
  ] as const)('%s: a drag of %ipx settles a 200px column at %ipx', (direction, move, width) => {
    const onColumnResize = vi.fn();
    renderTable(direction, { resizableColumns: true, onColumnResize });
    const handle = headOf('Name').querySelector('.cursor-col-resize') as HTMLElement;
    expect(handle).toHaveClass('end-0');
    fireEvent.mouseDown(handle, { clientX: 500 });
    fireEvent.mouseMove(document, { clientX: 500 + move });
    fireEvent.mouseUp(document);
    expect(onColumnResize).toHaveBeenCalledWith('name', width);
  });

  it('reads a frozen table as scrolled when `scrollLeft` is below zero, and casts the frozen edge to the left', () => {
    renderTable('rtl', { frozenColumns: 1 });
    const box = screen.getByTestId('data-table-scroll-box');
    const scrollTo = (scrollLeft: number) => {
      Object.defineProperty(box, 'scrollLeft', { configurable: true, value: scrollLeft });
      act(() => { fireEvent.scroll(box); });
    };
    const castsLeft = () => /(?:^|\s)rtl:shadow-\[-/.test(headOf('Name').className);
    expect(castsLeft()).toBe(false);
    scrollTo(-40);
    expect(castsLeft()).toBe(true);
    scrollTo(0);
    expect(castsLeft()).toBe(false);
  });

  it('a menu opens from the edge the head is read from', () => {
    renderTable('rtl');
    const head = headOf('Name');
    vi.spyOn(head, 'getBoundingClientRect').mockReturnValue({ left: 300, right: 480 } as DOMRect);
    expect(startEdgeX(head)).toBe(480);
    (head.closest('[dir]') as HTMLElement).style.direction = 'ltr';
    expect(startEdgeX(head)).toBe(300);
  });

  it.each([
    // The next column is on the right in English, on the left in Arabic.
    ['ltr', 'ArrowRight', 'ArrowLeft'],
    ['rtl', 'ArrowLeft', 'ArrowRight'],
  ] as const)('%s: %s goes to the next column, %s back, and both stop at the edge', (direction, forward, back) => {
    renderTable(direction, { keyboardNavigation: true });
    const cell = (col: number) => document.querySelector(`[data-grid-cell="0:${col}"]`) as HTMLElement;
    act(() => cell(0).focus());
    fireEvent.keyDown(cell(0), { key: back });
    expect(document.activeElement).toBe(cell(0));
    fireEvent.keyDown(cell(0), { key: forward });
    expect(document.activeElement).toBe(cell(1));
    fireEvent.keyDown(cell(1), { key: forward });
    expect(document.activeElement).toBe(cell(1));
    fireEvent.keyDown(cell(1), { key: back });
    expect(document.activeElement).toBe(cell(0));
  });

  it('a head over figures keeps their side: its flex row ends right in either direction', () => {
    renderTable('rtl');
    const flex = headOf('Amount').querySelector('.justify-end') as HTMLElement;
    expect(flex).toHaveClass('justify-end', 'rtl:justify-start');
    expect(headOf('Name').querySelector('.justify-end')).toBeNull();
  });
});

describe('ui/table heads and cells (objectstack#44399)', () => {
  it('a head stands at the start of its column, a check box cell gives up its end padding', () => {
    render(
      <Table>
        <TableHeader><TableRow><TableHead>Head</TableHead></TableRow></TableHeader>
        <TableBody><TableRow><TableCell>Cell</TableCell></TableRow></TableBody>
      </Table>,
    );
    const head = screen.getByText('Head');
    expect(head).toHaveClass('text-start', '[&:has([role=checkbox])]:pe-0');
    expect(head).not.toHaveClass('text-left');
    const cell = screen.getByText('Cell');
    expect(cell).toHaveClass('[&:has([role=checkbox])]:pe-0');
    expect(cell).not.toHaveClass('[&:has([role=checkbox])]:pr-0');
  });
});
