/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44545 — an add whose answer was lost: the picker is closed and
 * holds nothing to send again, so the list is read again and the message says
 * to look there.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import * as React from 'react';
import { SaveNotConfirmedError } from '@object-ui/core';
import { RelatedList } from '../RelatedList';

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, SchemaRenderer: () => null };
});

describe('RelatedList Add — nobody can say whether it was stored (#44545)', () => {
  /** Pick one position to assign, on a server that answers the write with `err`. */
  async function assign(err: unknown) {
    const ds: any = {
      batchTransaction: vi.fn().mockRejectedValue(err),
      getObjectSchema: vi.fn(async (api: string) => (api === 'sys_position'
        ? { name: api, fields: { name: { type: 'text', label: 'Name' } } }
        : { name: api, fields: { position: { type: 'lookup', label: 'Position', reference: 'sys_position' } } })),
      find: vi.fn(async (api: string) => (api === 'sys_position'
        ? { data: [{ id: 'p1', name: 'Nurse' }], total: 1 }
        : { data: [], total: 0 })),
    };
    render(
      <RelatedList
        title="Holders"
        type="table"
        api="sys_user_position"
        objectName="sys_user_position"
        referenceField="user_id"
        parentId="u_1"
        columns={[{ accessorKey: 'position', header: 'Position' }]}
        dataSource={ds}
        add={{ picker: { object: 'sys_position' }, linkField: 'position', label: 'Assign position' }}
      />,
    );
    const reads = () => ds.find.mock.calls.filter(([api]: [string]) => api === 'sys_user_position').length;
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /Assign position/ }));
    fireEvent.click(await screen.findByText('Nurse'));
    const before = reads();
    const confirm = screen.queryByTestId('record-picker-confirm');
    if (confirm) fireEvent.click(confirm);
    return { ds, reads, before };
  }

  it('reads the list again and says to check it', async () => {
    const { ds, reads, before } = await assign(new SaveNotConfirmedError());

    expect(await screen.findByText(/Check the list before you try again/)).toBeTruthy();
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it('a write the server crashed on reads the shared sentence, not the fixed phrase (objectstack#46557)', async () => {
    await assign(Object.assign(new Error('Internal server error'), {
      httpStatus: 500,
      code: 'INTERNAL_ERROR',
      details: { error: 'Internal server error', code: 'INTERNAL_ERROR' },
    }));

    expect(await screen.findByText(/because of an error on the server/)).toBeTruthy();
    expect(screen.queryByText(/Internal server error/)).toBeNull();
  });
});
