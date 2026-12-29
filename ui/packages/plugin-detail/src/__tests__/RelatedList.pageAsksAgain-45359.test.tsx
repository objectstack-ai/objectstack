/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45359 — what a related list answers when its record page asks
 * whether it still shows what the server holds: a list on its first rows
 * compares the rows the page brought, any other window its own query sent again.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { createRelatedReaders, RelatedReadersContext } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import { RelatedList } from '../RelatedList';
import { RelatedCardCountContext, RelatedListCompactContext } from '../relatedListCompact';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
beforeEach(() => {
  RelatedCountStore._reset();
  vi.stubGlobal('IntersectionObserver', undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const schema = {
  name: 'task',
  nameField: 'subject',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    account: { type: 'lookup', reference: 'account', label: 'Account' },
  },
};

type Query = { $top?: number; $skip?: number };
function renderList({ compact = false, count = null as number | null } = {}) {
  const rows = ['Call Ada', 'Send deck', 'Book demo', 'Ask Bo'].map((subject, i) => ({ id: `t${i}`, subject }));
  const find = vi.fn(async (_object: string, { $top = rows.length, $skip = 0 }: Query) => ({
    data: rows.slice($skip, $skip + $top).map((row) => ({ ...row })),
    total: rows.length,
  }));
  const readers = createRelatedReaders();
  render(
    <RelatedReadersContext.Provider value={readers}>
      <RelatedListCompactContext.Provider value={compact}>
        <RelatedCardCountContext.Provider value={count}>
          <RelatedList
            title="Tasks" type="table" api="task" objectName="task" referenceField="account" parentId="acc-1" pageSize={2}
            columns={[{ accessorKey: 'subject', header: 'Subject' }]}
            dataSource={{ find, getObjectSchema: vi.fn(async () => schema) } as any}
          />
        </RelatedCardCountContext.Provider>
      </RelatedListCompactContext.Provider>
    </RelatedReadersContext.Provider>,
  );
  const pageBrings = (top: number) =>
    RelatedCountStore.seed('task', 'account', 'acc-1', undefined, top, Promise.resolve({ rows: rows.slice(0, top), total: rows.length }));
  return { rows, find, readers, pageBrings };
}

describe('RelatedList asked by its record page (objectstack#45359)', () => {
  it('a compact card compares its three rows with the ones the page brought, and reads none itself', async () => {
    const { rows, find, readers, pageBrings } = renderList({ compact: true, count: 4 });
    await screen.findByText('Book demo');
    // The card gives its answer in an effect, after the draw that shows the rows (objectstack#45925).
    await waitFor(() => expect(readers.windowOf('task', 'account')).toBe(3));
    find.mockClear();
    pageBrings(3);
    expect(await readers.readAgain()).toEqual([]);
    rows[1] = { ...rows[1], subject: 'Send contract' };
    pageBrings(3);
    expect(await readers.readAgain()).toEqual(['task']);
    expect(find).not.toHaveBeenCalled();
  });

  it('a list on its second page sends its own query again', async () => {
    const { rows, find, readers, pageBrings } = renderList();
    await screen.findByText('Send deck');
    await act(async () => screen.getByRole('button', { name: /next/i }).click());
    await screen.findByText('Ask Bo');
    expect(readers.windowOf('task', 'account')).toBe(0);
    const query = find.mock.lastCall;
    find.mockClear();
    pageBrings(2);
    expect(await readers.readAgain()).toEqual([]);
    expect(find.mock.calls).toEqual([query]);
    rows[3] = { ...rows[3], subject: 'Ask Cy' };
    expect(await readers.readAgain()).toEqual(['task']);
  });

  it('a card that has read no rows asks for none', async () => {
    const { find, readers } = renderList({ compact: true, count: 0 });
    await waitFor(() => expect(document.querySelector('[data-related-card-count]')).toBeInTheDocument());
    expect(readers.windowOf('task', 'account')).toBe(0);
    expect(await readers.readAgain()).toEqual([]);
    expect(find).not.toHaveBeenCalled();
  });
});
