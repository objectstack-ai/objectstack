/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44855 — a `record:line_items` tells its page about typed lines,
 * and the page may drop them (its Edit asked, the person chose Discard). What is
 * left then is the stored lines alone: no typed value, no message of the save
 * that was refused for them, and a re-read that was held for them runs.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import { RecordChangesProvider, SchemaRenderer, SchemaRendererProvider, useDroppableRecordChanges } from '@object-ui/react';
// Registers `record:line_items` through this package's own entry.
import './index';

const block = (over: Record<string, unknown> = {}) => ({
  type: 'record:line_items',
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  columns: [{ name: 'label', label: 'Line', type: 'text' }],
  ...over,
});

/** The page's side: what Discard calls. */
function PageDiscard() {
  const { droppable, discard } = useDroppableRecordChanges();
  return <button type="button" disabled={!droppable} onClick={discard}>Page discard</button>;
}

function mount() {
  const dataSource = {
    getObjectSchema: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [{ id: 'l1', label: 'stored line' }] })),
    batchTransaction: vi.fn(async () => { throw new Error('The order is closed'); }),
  };
  const tree = (schema: Record<string, unknown>) => (
    <RecordChangesProvider>
      <PageDiscard />
      <SchemaRendererProvider dataSource={dataSource as never}>
        <SchemaRenderer schema={schema as never} />
      </SchemaRendererProvider>
    </RecordChangesProvider>
  );
  const view = render(tree(block()));
  return { dataSource, rerender: (over: Record<string, unknown>) => view.rerender(tree(block(over))) };
}

const firstLine = () => document.querySelector('input[aria-label="Line"]') as HTMLInputElement;
const pageDiscard = () => screen.getByRole('button', { name: 'Page discard' }) as HTMLButtonElement;

async function typeLine() {
  await waitFor(() => expect(firstLine()?.value).toBe('stored line'));
  expect(pageDiscard().disabled).toBe(true);
  fireEvent.change(firstLine(), { target: { value: 'typed line' } });
  await waitFor(() => expect(pageDiscard().disabled).toBe(false));
}

describe('LineItemsPanel — the page discards its typed lines (objectstack#44855)', () => {
  afterEach(cleanup);

  it('shows the stored lines again, without the message of the save that was refused', async () => {
    mount();
    await typeLine();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    await waitFor(() => expect(screen.queryByText('The order is closed')).not.toBeNull());

    await act(async () => { fireEvent.click(pageDiscard()); });
    expect(firstLine().value).toBe('stored line');
    expect(screen.queryByText('The order is closed')).toBeNull();
    expect(pageDiscard().disabled).toBe(true);
  });

  it('runs the re-read that was held for the typed lines, once', async () => {
    const { dataSource, rerender } = mount();
    await typeLine();
    const reads = dataSource.find.mock.calls.length;
    rerender({ limit: 200 });
    await act(async () => { await Promise.resolve(); });
    expect(dataSource.find).toHaveBeenCalledTimes(reads);

    await act(async () => { fireEvent.click(pageDiscard()); });
    await waitFor(() => expect(dataSource.find).toHaveBeenCalledTimes(reads + 1));
  });
});
