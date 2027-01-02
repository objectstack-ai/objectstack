// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48429 — the heading of a picker column offers a sort only where
 * the server sorts by its field. A sort refused all the same leaves the records
 * in the order they had, and a search in the same window works.
 */

import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachObjectSortability } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
import { RecordPickerDialog, type RecordPickerDialogProps, type RecordPickerGridSlotProps } from './RecordPickerDialog';

const FIELDS = {
  title: { type: 'formula', label: 'Ticket' },
  subject: { type: 'text', label: 'Subject' },
  contact: { type: 'lookup', reference: 'contacts', label: 'Contact' },
  note: { type: 'text', label: 'Note', sortable: false },
};
const COLUMNS = ['title', 'subject', 'contact', 'note'];
const ROWS = [{ id: 'r1', title: '1 Lamp', subject: 'Lamp' }, { id: 'r2', title: '2 Door', subject: 'Door' }];

/** A server that refuses a sort by each field of `refused`. */
function server(...refused: string[]) {
  const find = vi.fn(async (_object: string, params: any) => {
    const field = Object.keys(params.$orderby ?? {}).find((f) => refused.includes(f));
    if (field) throw Object.assign(new Error(`Cannot sort by '${field}'`), { code: 'INVALID_SORT', httpStatus: 400 });
    return { data: ROWS, total: ROWS.length };
  });
  return { find, dataSource: { find } as unknown as DataSource };
}

async function open(dataSource: DataSource, props: Partial<RecordPickerDialogProps> = {}) {
  render(
    <RecordPickerDialog
      open
      onOpenChange={() => {}}
      dataSource={dataSource}
      objectName="tickets"
      onSelect={() => {}}
      columns={COLUMNS}
      fieldsMeta={FIELDS}
      {...props}
    />,
  );
  await screen.findByTestId('record-row-r1');
}

const head = (name: string) => screen.getByRole('columnheader', { name });
const lastQuery = (find: ReturnType<typeof vi.fn>) => find.mock.lastCall![1];

afterEach(cleanup);

describe('the heading of a picker column', () => {
  it('offers no sort for a formula or a field its author keeps unsorted, and offers it for the others', async () => {
    const { find, dataSource } = server('title', 'note');
    await open(dataSource);
    expect(screen.getAllByRole('columnheader').map((h) => h.getAttribute('aria-sort'))).toEqual([null, 'none', 'none', null]);

    fireEvent.click(head('Ticket'));
    fireEvent.click(head('Note'));
    expect(find).toHaveBeenCalledTimes(1);

    fireEvent.click(head('Contact'));
    await waitFor(() => expect(lastQuery(find).$orderby).toEqual({ contact: 'asc' }));
  });

  it("follows the server's own answer where the object carries one", async () => {
    const { dataSource } = server();
    const objectSchema = attachObjectSortability({ name: 'tickets', fields: FIELDS }, {
      fields: { title: { sortable: false, reason: 'virtual-type' }, subject: { sortable: true }, contact: { sortable: true } },
    });
    await open(dataSource, { objectSchema, columns: ['title', 'subject', 'contact', 'contact.email'] });
    expect(screen.getAllByRole('columnheader').map((h) => h.getAttribute('aria-sort'))).toEqual([null, 'none', 'none', null]);
  });

  it('gives a custom grid a sort that leaves such a field alone', async () => {
    const { find, dataSource } = server('title');
    let slot: RecordPickerGridSlotProps | undefined;
    render(
      <RecordPickerDialog open onOpenChange={() => {}} dataSource={dataSource} objectName="tickets" onSelect={() => {}}
        columns={COLUMNS} fieldsMeta={FIELDS} renderGrid={(props) => { slot = props; return null; }} />,
    );
    await waitFor(() => expect(slot?.records).toHaveLength(2));
    React.act(() => slot!.onSort('title'));
    expect(find).toHaveBeenCalledTimes(1);
  });
});

describe('a sort the server refuses all the same', () => {
  it('leaves the records in the order they had and says so in one sentence', async () => {
    const { find, dataSource } = server('contact');
    await open(dataSource);
    fireEvent.click(head('Subject'));
    await waitFor(() => expect(head('Subject')).toHaveAttribute('aria-sort', 'ascending'));

    fireEvent.click(head('Contact'));
    await waitFor(() => expect(screen.getByTestId('record-picker-sort-refused')).toHaveTextContent('Cannot sort by Contact, so the order has not changed.'));
    await waitFor(() => expect(lastQuery(find).$orderby).toEqual({ subject: 'asc' }));
    expect(screen.getByTestId('record-row-r1')).toBeInTheDocument();
    expect(head('Subject')).toHaveAttribute('aria-sort', 'ascending');
    expect(head('Contact')).toHaveAttribute('aria-sort', 'none');
    expect(screen.queryByText(/INVALID_SORT|Cannot sort by 'contact'/)).toBeNull();
  });

  it('does not stop a search in the same window, which also clears the sentence', async () => {
    const { find, dataSource } = server('contact');
    await open(dataSource);
    fireEvent.click(head('Contact'));
    await screen.findByTestId('record-picker-sort-refused');

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'lamp' } });
    await waitFor(() => expect(lastQuery(find)).toMatchObject({ $search: 'lamp' }));
    expect(lastQuery(find)).not.toHaveProperty('$orderby');
    await waitFor(() => expect(screen.getByTestId('record-row-r1')).toBeInTheDocument());
    expect(screen.queryByTestId('record-picker-sort-refused')).toBeNull();
  });

  it('keeps what was typed while the refusal was on its way', async () => {
    let refuse!: () => void;
    const find = vi.fn((_object: string, params: any) => (params.$orderby
      ? new Promise((_, reject) => { refuse = () => reject(Object.assign(new Error('no'), { code: 'INVALID_SORT' })); })
      : Promise.resolve({ data: ROWS, total: 2 })));
    await open({ find } as unknown as DataSource);
    fireEvent.click(head('Contact'));
    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'lamp' } });
    React.act(() => refuse());
    await waitFor(() => expect(lastQuery(find)).toMatchObject({ $search: 'lamp' }));
    expect(lastQuery(find)).not.toHaveProperty('$orderby');
  });

  it('goes back to the default order when the order it had sorts by the refused field too', async () => {
    const refused: string[] = [];
    const { find, dataSource } = server();
    find.mockImplementation(async (_object: string, params: any) => {
      if (refused.includes(Object.keys(params.$orderby ?? {})[0])) throw Object.assign(new Error('no'), { code: 'INVALID_SORT' });
      return { data: ROWS, total: 2 };
    });
    await open(dataSource);
    fireEvent.click(head('Contact'));
    await waitFor(() => expect(head('Contact')).toHaveAttribute('aria-sort', 'ascending'));
    refused.push('contact');
    fireEvent.click(head('Contact'));
    await screen.findByTestId('record-picker-sort-refused');
    await waitFor(() => expect(lastQuery(find)).not.toHaveProperty('$orderby'));
    expect(head('Contact')).toHaveAttribute('aria-sort', 'none');
  });

  it('any other failure of a sorted read is still an error with Retry', async () => {
    const find = vi.fn(async (_object: string, params: any) => {
      if (params.$orderby) throw new Error('Network down');
      return { data: ROWS, total: 2 };
    });
    await open({ find } as unknown as DataSource);
    fireEvent.click(head('Contact'));
    expect(await screen.findByText('Network down')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByTestId('record-picker-sort-refused')).toBeNull();
  });
});
