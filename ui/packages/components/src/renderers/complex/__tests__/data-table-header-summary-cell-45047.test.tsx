/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Two cells that took room for something nobody sees.
 *
 * objectstack#45047 — a head's drag handle, invisible until hover, kept its
 * 16px and a gap in the label's row, so every label started 20px after its
 * column's values. It is out of the flow now, over the head's start padding.
 *
 * objectstack#45033 — the summary row padded the cell of every column, and the
 * padding alone gave the row actions overlay, a column of no width, 24px: the
 * scroll shadow, drawn before the pinned columns, stood 24px inside the box.
 *
 * jsdom does no layout, so this pins the classes that decide the geometry. The
 * positions themselves are measured in Chromium by
 * `ui/e2e/related-list-pinned-actions-width.spec.ts`.
 */
import { describe, it, expect, vi } from 'vitest';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import '../data-table';

const OVERLAY = 'sticky end-0 z-10 w-0! min-w-0! max-w-0! p-0 border-0';

const baseSchema = {
  columns: [
    { header: 'Product', accessorKey: 'product' },
    { header: 'Total', accessorKey: 'total', align: 'right' },
    { header: 'Actions', accessorKey: '_actions', className: OVERLAY, cellClassName: OVERLAY },
  ],
  data: [
    { id: '1', product: 'Pump', total: 120 },
    { id: '2', product: 'Valve', total: 80 },
  ],
  pagination: false,
  searchable: false,
};

function renderTable(extra: Record<string, unknown> = {}) {
  const DataTable = ComponentRegistry.get('data-table') as React.ComponentType<{ schema: unknown }>;
  return render(<DataTable schema={{ ...baseSchema, ...extra }} />);
}

const headOf = (name: string) => screen.getByText(name).closest('th') as HTMLElement;
const gripOf = (name: string) => headOf(name).querySelector('.cursor-grab') as SVGElement;

describe("a column's drag handle takes no room in its head (objectstack#45047)", () => {
  it.each(['Product', 'Total'])('%s: the handle is out of the flow, held before the label', (name) => {
    renderTable();
    const grip = gripOf(name);
    expect(grip).toHaveClass('absolute', 'end-full', 'group-hover:opacity-50');
    // Positioned from the label's own box, whichever side the column's values keep.
    expect(grip.parentElement).toHaveClass('relative');
    expect(grip.parentElement).toContainElement(screen.getByText(name));
  });

  it('no handle where the columns do not reorder', () => {
    renderTable({ reorderableColumns: false });
    expect(gripOf('Product')).toBeNull();
  });

  it('a drag that starts on the handle still moves the column', () => {
    const onColumnsReorder = vi.fn();
    renderTable({ onColumnsReorder });
    const dataTransfer = { effectAllowed: '', dropEffect: '' };
    const drag = (type: 'dragStart' | 'dragOver' | 'drop', on: Element) => {
      const event = createEvent[type](on, { dataTransfer });
      fireEvent(on, event);
    };
    drag('dragStart', gripOf('Product'));
    drag('dragOver', headOf('Total'));
    drag('drop', headOf('Total'));
    expect(onColumnsReorder).toHaveBeenCalledTimes(1);
    expect(onColumnsReorder.mock.calls[0][0].map((c: { accessorKey: string }) => c.accessorKey))
      .toEqual(['total', 'product', '_actions']);
  });
});

describe('an empty summary cell asks no width of its column (objectstack#45033)', () => {
  const summaryCell = (key: string) =>
    screen.getByTestId('data-table-summary-row').querySelector(`td[data-column-key="${key}"]`) as HTMLElement;

  it('the row actions overlay keeps no side padding; a figure and the lead keep theirs', () => {
    renderTable({ summaryRow: { lead: '2 records', cells: { total: '200' } } });
    expect(summaryCell('_actions')).toHaveClass('px-0', 'sticky');
    expect(summaryCell('_actions')).not.toHaveClass('px-3');
    expect(summaryCell('product')).toHaveClass('px-3');
    expect(summaryCell('total')).toHaveClass('px-3');
  });

  it('a right-pinned column that carries a figure keeps its padding', () => {
    renderTable({ summaryRow: { cells: { total: '200', _actions: 'Sum 3' } } });
    expect(summaryCell('_actions')).toHaveClass('px-3');
  });
});
