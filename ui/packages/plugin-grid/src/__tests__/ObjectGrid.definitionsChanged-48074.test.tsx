/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48074 — an open `ObjectGrid` takes up its object's definition
 * when it changed on the server (`notifyDefinitionsChanged` from
 * `@object-ui/react`), in place: the table stays the same DOM node. Before, it
 * read the definition once, so a field published since stayed away until the
 * page was opened again.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { notifyDefinitionsChanged } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const ROW = { id: 'r1', name: 'First row', reason: 'Because' };
const definition = (label: string, more: Record<string, unknown> = {}) => ({
  name: 'duly_task',
  fields: { id: { type: 'text' }, name: { type: 'text', label }, ...more },
});

/** A query that should not come has this long to come. */
const quiet = () =>
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- only time proves that nothing is asked
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));

async function mount(schema: Record<string, unknown>) {
  const served = { definition: async (): Promise<unknown> => definition('Name') };
  const ds = {
    find: vi.fn(async () => ({ data: [{ ...ROW }], total: 1, hasMore: false, pageSize: 50 })),
    getObjectSchema: vi.fn(() => served.definition()),
  };
  render(<ObjectGrid schema={{ type: 'object-grid', objectName: 'duly_task', pagination: { pageSize: 50 }, ...schema } as any} dataSource={ds as any} />);
  await screen.findByText('First row');
  const publish = async (next: () => Promise<unknown>) => {
    served.definition = next;
    await act(async () => notifyDefinitionsChanged());
  };
  return { ds, publish };
}

describe('ObjectGrid follows its object’s definition (objectstack#48074)', () => {
  it('a new field is drawn with its values, in the same table', async () => {
    const { ds, publish } = await mount({});
    const table = screen.getByRole('table');
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Reason')).toBeNull();

    await publish(async () => definition('Name', { reason: { type: 'text', label: 'Reason' } }));

    expect(await screen.findByText('Reason')).toBeInTheDocument();
    expect(await screen.findByText('Because')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBe(table);
    await waitFor(() => expect(ds.find).toHaveBeenCalledTimes(2));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the rows are asked for once
    await quiet();
    expect(ds.find).toHaveBeenCalledTimes(2);
  });

  it('rows handed to the grid: a field’s new name is drawn, and nothing is queried', async () => {
    const { ds, publish } = await mount({ data: { provider: 'value', items: [{ ...ROW }] }, columns: ['name'] });
    const table = screen.getByRole('table');
    await publish(async () => definition('Full name'));
    expect(await screen.findByText('Full name')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBe(table);
    expect(ds.find).not.toHaveBeenCalled();
  });
});
