/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39988 — a typed figure's cell editor keeps the side its column
 * draws the value on. A number, currency or percent column lines its figures
 * up on the right, and its editor's text stays there; a figure column the
 * author aligned left opens its editor on the left. The record page's
 * in-place editor, which hands no alignment, opens on the left
 * (`plugin-detail`'s `FieldInPlaceEditor.figureAlign-39988`).
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { installExplainDouble } from './explainDouble';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn() as any;
  if (!(Element.prototype as any).hasPointerCapture) (Element.prototype as any).hasPointerCapture = () => false;
  if (!(Element.prototype as any).setPointerCapture) (Element.prototype as any).setPointerCapture = () => {};
  if (!(Element.prototype as any).releasePointerCapture) (Element.prototype as any).releasePointerCapture = () => {};
});
beforeEach(() => {
  __clearRecordCrudVerdictCache();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OBJECT = 'os_39988_specimen';
const ROWS = [{ id: 'r1', title: 'Specimen', qty: 420, amount: 1299.95, rate: 0.75, qty_left: 7 }];

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length, hasMore: false, pageSize: 50 })),
    findOne: vi.fn(async () => null),
    update: vi.fn(async (_o: string, _id: string, changes: any) => changes),
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        title: { type: 'text', label: 'Title' },
        qty: { type: 'number', label: 'Qty' },
        amount: { type: 'currency', label: 'Amount', currency: 'USD' },
        rate: { type: 'percent', label: 'Rate' },
        qty_left: { type: 'number', label: 'Qty (left)' },
      },
    }),
  } as any;
}

const COLUMNS = [
  { field: 'title', label: 'Title', editable: false },
  { field: 'qty', label: 'Qty' },
  { field: 'amount', label: 'Amount' },
  { field: 'rate', label: 'Rate' },
  // A figure column the author aligned left.
  { field: 'qty_left', label: 'Qty (left)', align: 'left' },
];

function renderGrid() {
  const ds = makeDataSource();
  const schema: any = {
    type: 'object-grid',
    objectName: OBJECT,
    editable: true,
    data: ROWS,
    pagination: { pageSize: 50 },
    columns: COLUMNS,
  };
  return render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={ds}>
        <ObjectGrid schema={schema} dataSource={ds} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

/** The n-th DATA cell of the first row (no row-number column). */
async function cellAt(container: HTMLElement, index: number): Promise<HTMLElement> {
  return await waitFor(() => {
    const rowEl = container.querySelector('tbody tr') as HTMLElement | null;
    const td = rowEl?.querySelectorAll('td')[index] as HTMLElement | undefined;
    expect(td?.textContent).toBeTruthy();
    return td!;
  });
}

/** Select, then edit (select-first: a click selects, a double-click edits). */
async function openEditor(cell: HTMLElement): Promise<HTMLInputElement> {
  fireEvent.click(cell);
  fireEvent.doubleClick(cell);
  return await waitFor(() => {
    const input = cell.querySelector('input[data-in-cell-input]') as HTMLInputElement | null;
    expect(input).toBeTruthy();
    return input!;
  });
}

describe('objectstack#39988 — a figure editor in the list keeps its column\'s side', () => {
  it('number, currency and percent columns draw their figures on the right, and their editors type there', async () => {
    const { container } = renderGrid();
    for (const [index, name] of [[1, 'qty'], [2, 'amount'], [3, 'rate']] as const) {
      const cell = await cellAt(container, index);
      expect(cell.className, `${name}: read face`).toContain('text-right');
      const input = await openEditor(cell);
      expect(input.type, name).toBe('number');
      expect(input.className, `${name}: editor`).toContain('text-right');
      fireEvent.keyDown(input, { key: 'Escape' });
      await waitFor(() => expect(cell.querySelector('input[data-in-cell-input]')).toBeNull());
    }
  });

  it('a figure column the author aligned left opens its editor on the left', async () => {
    const { container } = renderGrid();
    const cell = await cellAt(container, 4);
    expect(cell.className).not.toContain('text-right');
    const input = await openEditor(cell);
    expect(input.type).toBe('number');
    expect(input.className).not.toContain('text-right');
  });
});
