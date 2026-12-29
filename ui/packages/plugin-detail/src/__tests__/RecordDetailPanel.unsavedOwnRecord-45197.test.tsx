/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45197 — a record opened in the overlay from a block of a record
 * page (a board of its lines) holds that page by its own values: the page's
 * record is another one, which may lack the field or hold the typed value.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { RecordChangesProvider, RecordContextProvider, useRecordChangesHold } from '@object-ui/react';
import { RecordDetailPanel } from '../RecordDetailPanel';

registerAllFields();

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ record: { visible: true } }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Hold() {
  return <output data-testid="hold">{String(useRecordChangesHold())}</output>;
}

function openLineOverOrder() {
  render(
    <RecordContextProvider objectName="order" recordId="o1" data={{ id: 'o1', name: 'Order', status: 'open' }}>
      <RecordChangesProvider>
        <Hold />
        <RecordDetailPanel
          record={{ id: 'l1', name: 'Anvil', batch: 'B-7', status: 'draft' }}
          objectName="line"
          recordId="l1"
          objectSchema={{
            name: 'line',
            fields: {
              name: { type: 'text', label: 'Name' },
              batch: { type: 'text', label: 'Batch' },
              status: { type: 'text', label: 'Status' },
            },
          } as never}
          onFieldSave={vi.fn(async () => {})}
        />
      </RecordChangesProvider>
    </RecordContextProvider>,
  );
}

const hold = () => screen.getByTestId('hold').textContent;

describe('RecordDetailPanel over a record page (objectstack#45197)', () => {
  it.each([
    ['a field the page\'s record does not have, emptied', 'B-7', ''],
    ['the value the page\'s record holds', 'draft', 'open'],
  ])('%s is an unsaved change, and typed back it is none', async (_what, from, to) => {
    openLineOverOrder();
    for (const el of screen.getAllByText(from)) fireEvent.doubleClick(el);
    const input = screen.getAllByDisplayValue(from)[0];
    expect(hold()).toBe('null');
    fireEvent.change(input, { target: { value: to } });
    await waitFor(() => expect(hold()).toBe('unsaved'));
    fireEvent.change(input, { target: { value: from } });
    await waitFor(() => expect(hold()).toBe('null'));
  });
});
