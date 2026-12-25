/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
import { SchemaRenderer, SchemaRendererProvider, PrintPageProvider } from '@object-ui/react';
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
    }),
  };
}

const NONE = () => Promise.resolve({ data: [] });

function draw(find: () => Promise<unknown>, over: Record<string, unknown> = {}, print = false) {
  const adapter = adapterOf(find);
  const tree = (
    <SchemaRendererProvider dataSource={adapter as never}>
      <SchemaRenderer schema={{ ...panel, ...over } as never} />
    </SchemaRendererProvider>
  );
  render(print ? <PrintPageProvider value={{ paperSize: 'A4' }}>{tree}</PrintPageProvider> : tree);
  return adapter;
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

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
    draw(() => new Promise(() => undefined));
    await settle();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block when the lines could not be read', async () => {
    const adapter = draw(() => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })));
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await settle();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('draws the block when there is no record to read the lines of', async () => {
    draw(NONE, { parentId: undefined });
    await settle();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });

  it('CONTROL: without the key, an empty table is drawn with its title', async () => {
    const adapter = draw(NONE, { hideEmpty: undefined });
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await settle();
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('CONTROL: a table that takes input keeps its way to the first line', async () => {
    const adapter = draw(NONE, { readonly: undefined });
    await waitFor(() => expect(adapter.find).toHaveBeenCalled());
    await settle();
    expect(screen.getByText(TITLE)).toBeTruthy();
  });
});
