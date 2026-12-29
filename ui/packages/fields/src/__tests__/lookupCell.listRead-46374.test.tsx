/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46374 — a lookup cell under a list that reads the names of all
 * its references at once (`ReferenceReadsContext`) asks nothing itself while
 * that read is on its way, takes its answer, and reads as it does alone where
 * the list has nothing to say.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { LookupCellRenderer, ReferenceReadsContext, rememberReadRecords, type ReferenceReadState } from '../index';

afterEach(cleanup);
const FIELD = { name: 'bill', type: 'lookup', reference: 'bill' };
const pending = () => document.querySelectorAll('[data-slot="pending-reference"]').length;

function cell(state: ReferenceReadState, value: unknown, field: object = {}) {
  const record = { id: 'any', name: 'Read by the cell' };
  const findOne = vi.fn(async () => record);
  const dataSource = { find: vi.fn(), findOne, getObjectSchema: async () => undefined } as never;
  const ui = (now: ReferenceReadState) => (
    <SchemaRendererProvider dataSource={dataSource}>
      <ReferenceReadsContext.Provider value={(object) => (object === 'bill' ? now : undefined)}>
        <LookupCellRenderer value={value} field={{ ...FIELD, ...field } as never} />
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

  // objectstack#46434 — the list keeps the records it read under no display field.
  it.each([['one record', 'w5'], ['several, this one first', ['w5', 'w6']]])('a cell with a display field of its own draws from the record the list read, and reads none: %s', async (_kind, value) => {
    const { findOne, turn } = cell('pending', value, { displayField: 'code' });
    rememberReadRecords('bill', [{ id: 'w5', name: 'PB-5', code: 'C-5' }, { id: 'w6', name: 'PB-6', code: 'C-6' }]);
    turn(undefined);
    expect(await screen.findByText('C-5')).toBeInTheDocument();
    await act(async () => {});
    expect(findOne).not.toHaveBeenCalled();
  });
});
