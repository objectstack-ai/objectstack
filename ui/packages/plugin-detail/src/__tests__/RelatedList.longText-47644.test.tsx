/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47644 — which columns a related list names as long texts
 * (`GridLongTextProvider`), in the page's body and as a tab.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { RelatedList } from '../RelatedList';
import { RelatedListEnlargedContext } from '../relatedListCompact';

const h = vi.hoisted(() => ({ type: '' }));
// Both faces are drawn by the real `data-table` over the same column keys, so
// the columns it draws as long texts are the ones this list named. (`object-grid`
// lives in `plugin-grid`, which depends on this package.)
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function DrawnTable({ schema }: { schema: { type: string; columns: Array<string | { accessorKey: string }> } }) {
    h.type = schema.type;
    const Table = ComponentRegistry.get('data-table') as React.ComponentType<{ schema: unknown }>;
    const columns = schema.columns.map((col) => (typeof col === 'string' ? { accessorKey: col, header: col } : col));
    return <Table schema={{ type: 'data-table', data: ROWS, columns, pagination: false, searchable: false }} />;
  }
  return { ...actual, SchemaRenderer: DrawnTable };
});
const headers = () => Array.from(document.querySelectorAll<HTMLElement>('thead th[data-column-key]'));
/** The columns drawn on what the others leave. */
const yielding = () => headers().filter((th) => th.style.width.endsWith('%')).map((th) => th.dataset.columnKey);

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
});
afterEach(() => {
  cleanup();
  h.type = '';
});

const FIELDS = {
  body: { type: 'textarea', label: 'Text' },
  doc: { type: 'markdown', label: 'Document' },
  page: { type: 'html', label: 'Page' },
  reply: { type: 'richtext', label: 'Reply' },
  subject: { type: 'text', label: 'Subject' },
  channel: { type: 'select', label: 'Channel', options: [{ label: 'Email', value: 'email' }] },
  ticket: { type: 'lookup', reference: 'ticket', label: 'Ticket' },
};
const ROWS = [{ id: 'm1', body: 'a', doc: 'b', page: 'c', reply: 'd', subject: 'e', channel: 'email' }];

function draw(columns: unknown[], enlarged: boolean) {
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    getObjectSchema: vi.fn(async () => ({ name: 'message', fields: FIELDS })),
  };
  render(
    <RelatedListEnlargedContext.Provider value={enlarged}>
      <RelatedList title="Messages" type="table" api="message" objectName="message" referenceField="ticket" parentId="t1"
        columns={columns as never} dataSource={dataSource as never} />
    </RelatedListEnlargedContext.Provider>,
  );
}

describe('the long-text columns a related list names (objectstack#47644)', () => {
  for (const [face, enlarged, type] of [['in the body', false, 'data-table'], ['as a tab', true, 'object-grid']] as const) {
    it(`${face}: text areas and the rich-content types, never a plain text`, async () => {
      draw(['body', 'subject', 'doc', 'page', 'reply', 'channel'], enlarged);
      await waitFor(() => expect(yielding()).toEqual(['body', 'doc', 'page', 'reply']));
      expect(h.type).toBe(type);
    });
  }

  it('reads a column written in the long form too', async () => {
    draw([{ field: 'subject' }, { field: 'body' }, { field: 'doc', width: 300 }], false);
    await waitFor(() => expect(yielding()).toEqual(['body']));
    // A width an authored page block sets wins.
    expect(headers().find((th) => th.dataset.columnKey === 'doc')!.style.width).toBe('300px');
  });

  it('names none where no column is a long text', async () => {
    draw(['subject', 'channel'], false);
    await waitFor(() => expect(headers()).toHaveLength(2));
    expect(yielding()).toEqual([]);
  });
});
