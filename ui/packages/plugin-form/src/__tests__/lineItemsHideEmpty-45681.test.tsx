/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `hideEmpty` on `record:line_items` (objectstack#45681).
 *
 * The sighting: a printed document carried a title, column headings and
 * "No items" for a table its filter had left empty. A block that asks for it
 * is left out, title included, once the lines were read and there is none.
 * Every other reason for having no rows to draw keeps the block: a load in
 * flight, a failed read, no parent. None of them may read as "no lines".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor, screen, act } from '@testing-library/react';
import React from 'react';
import { SchemaRenderer, SchemaRendererProvider, PrintPageProvider, notifyDataChanged } from '@object-ui/react';
import { preloadGridField } from '@object-ui/fields';
// Registers `record:line_items`.
import '../index';

await preloadGridField();

const TITLE = 'Quality checks';

const panel = {
  type: 'record:line_items',
  childObject: 'invoice_line',
  relationshipField: 'invoice',
  parentId: 'inv-1',
  title: TITLE,
  columns: [{ name: 'qty', label: 'Qty', type: 'number' as const }],
  readonly: true,
  hideEmpty: true,
};

function adapterOf(find: () => Promise<unknown>) {
  return {
    find: vi.fn(find),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue({
      name: 'invoice_line',
      fields: { qty: { name: 'qty', type: 'number', label: 'Qty' } },
      // A field that a disabled package withholds.
      _withheldFields: { grade: { packageId: 'com.example.grading' } },
    }),
  };
}

const NONE = () => Promise.resolve({ data: [] });

function draw(find: () => Promise<unknown>, over: Record<string, unknown> = {}, print = false) {
  const adapter = adapterOf(find);
  const treeOf = (keys: Record<string, unknown>) => (
    <SchemaRendererProvider dataSource={adapter as never}>
      <SchemaRenderer schema={{ ...panel, ...keys } as never} />
    </SchemaRendererProvider>
  );
  const tree = treeOf(over);
  const view = render(print ? <PrintPageProvider value={{ paperSize: 'A4' }}>{tree}</PrintPageProvider> : tree);
  return Object.assign(adapter, { redraw: (keys: Record<string, unknown>) => view.rerender(treeOf(keys)) });
}

const leftOut = () => waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
const testId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('record:line_items with hideEmpty', () => {
  it.each([['on the screen', false], ['on a print page', true]] as const)(
    'leaves the block and its title out when the lines were read and there is none, %s',
    async (_where, print) => {
      const adapter = draw(NONE, {}, print);
      await waitFor(() => expect(adapter.find).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
      expect(screen.queryByRole('table')).toBeNull();
    },
  );

  it('draws the block when there is a line', async () => {
    draw(() => Promise.resolve({ data: [{ id: 'l1', qty: 3 }] }));
    await waitFor(() => expect(document.querySelectorAll('tbody tr')).toHaveLength(1));
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block while the lines are loading', async () => {
    const adapter = draw(() => new Promise(() => undefined));
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block when the lines could not be read', async () => {
    draw(() => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })));
    await waitFor(() => expect(document.querySelector('[data-testid="md-lines-load-failed"]')).not.toBeNull());
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block when there is no record to read the lines of', async () => {
    draw(NONE, { parentId: undefined });
    await screen.findByText(/save the record/i);
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block again when a later read fails', async () => {
    let failing = false;
    draw(() => (failing ? Promise.reject(new Error('The server is away')) : NONE()));
    await leftOut();
    failing = true;
    act(() => notifyDataChanged({ objectName: 'invoice_line' }));
    expect(await screen.findByText(TITLE)).toBeTruthy();
  });

  it('draws the block when its filter becomes one that is refused', async () => {
    const adapter = draw(NONE);
    await leftOut();
    adapter.redraw({ filter: { qty: { $regex: '1' } } });
    await waitFor(() => expect(testId('line-items-malformed-filter')).not.toBeNull());
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block when its relationship field becomes a withheld one', async () => {
    const adapter = draw(NONE);
    await leftOut();
    adapter.redraw({ relationshipField: 'grade' });
    await waitFor(() => expect(testId('view-withheld-fields-notice')).not.toBeNull());
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block, with its notice, when the filter was read without a withheld field', async () => {
    const adapter = draw(NONE, { filter: [{ field: 'grade', operator: 'equals', value: 'C' }] });
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await waitFor(() => expect(testId('view-withheld-fields-notice')).not.toBeNull());
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('leaves the block out when only a column is withheld: the lines were read as asked', async () => {
    const adapter = draw(NONE, {
      columns: [...panel.columns, { name: 'grade', label: 'Grade', type: 'text' }],
      filter: [{ field: 'qty', operator: 'equals', value: 1 }],
    });
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await leftOut();
  });

  it('CONTROL: without the key, an empty table is drawn with its title', async () => {
    draw(NONE, { hideEmpty: undefined });
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('CONTROL: a table that takes input keeps its way to the first line', async () => {
    draw(NONE, { readonly: undefined });
    expect(await screen.findByRole('button', { name: /add/i })).toBeTruthy();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });
});
