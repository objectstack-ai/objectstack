/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46374 — a lookup cell under a list that reads the names of all
 * its references at once (`ReferenceReadsContext`) asks nothing itself while
 * that read is on its way, takes its answer, and reads as it does alone where
 * the list has nothing to say.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { LookupCellRenderer, ReferenceReadsContext, rememberReadRecords, type ReferenceReadState } from '../index';

afterEach(cleanup);
const FIELD = { name: 'bill', type: 'lookup', reference: 'bill' } as never;
const pending = () => document.querySelectorAll('[data-slot="pending-reference"]').length;

function cell(state: ReferenceReadState, value: unknown, record: unknown = { id: 'any', name: 'Read by the cell' }) {
  const findOne = vi.fn(async () => record);
  const dataSource = { find: vi.fn(), findOne, getObjectSchema: async () => undefined } as never;
  const ui = (now: ReferenceReadState) => (
    <SchemaRendererProvider dataSource={dataSource}>
      <ReferenceReadsContext.Provider value={(object) => (object === 'bill' ? now : undefined)}>
        <LookupCellRenderer value={value} field={FIELD} />
      </ReferenceReadsContext.Provider>
    </SchemaRendererProvider>
  );
  const view = render(ui(state));
  return { findOne, turn: (now: ReferenceReadState) => view.rerender(ui(now)) };
}

describe('[#46374] a lookup cell under a list that reads the names', () => {
  it('waits while the list reads, then draws the restricted face, with no read and no id', async () => {
    const { findOne, turn } = cell('pending', 'w1');
    expect(pending()).toBe(1);
    expect(document.body).not.toHaveTextContent('w1');
    turn('absent');
    expect(screen.getByText('Restricted record')).toBeInTheDocument();
    expect(pending()).toBe(0);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('reads the record itself once the list has nothing to say about it', async () => {
    const { findOne, turn } = cell('pending', 'w2');
    turn(undefined);
    expect(await screen.findByText('Read by the cell')).toBeInTheDocument();
    expect(findOne).toHaveBeenCalledTimes(1);
  });

  it('draws a name the page already holds, though the list is still reading', () => {
    rememberReadRecords('bill', [{ id: 'w3', name: 'PB-3' }]);
    const { findOne } = cell('pending', 'w3');
    expect(screen.getByText('PB-3')).toBeInTheDocument();
    expect(pending()).toBe(0);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('a chip of a field with several values waits and answers the same way', async () => {
    const { findOne, turn } = cell('pending', ['w4']);
    expect(pending()).toBe(1);
    turn('absent');
    await waitFor(() => expect(screen.getByText('Restricted record')).toBeInTheDocument());
    expect(findOne).not.toHaveBeenCalled();
  });
});
