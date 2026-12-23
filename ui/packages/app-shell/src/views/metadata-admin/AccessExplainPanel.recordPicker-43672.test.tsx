// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43672 — *Explain access* lists the records of the object under
 * explanation by that object's own title field. The dialog was given the object
 * name alone and drew one `name` column, so every row of an object titled by
 * another field was blank. Read off the real `RecordPickerDialog`, not a stub.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mockAdapter = { getObjectSchema: vi.fn(), find: vi.fn() };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => mockAdapter,
}));
vi.mock('./useMetadata', () => ({
  useMetadataClient: () => ({ list: async () => [] }),
}));

import { AccessExplainPanel } from './AccessExplainPanel';

afterEach(() => {
  cleanup();
  mockAdapter.getObjectSchema.mockReset();
  mockAdapter.find.mockReset();
});

const STATUS = { type: 'select', label: 'Status', options: [{ value: 'new', label: 'New' }] };

/** Opens the panel on `support_ticket` and its record picker, and waits for the first row. */
async function openPicker(schema: () => Promise<unknown>, records: Array<Record<string, unknown>>) {
  mockAdapter.getObjectSchema.mockImplementation(schema);
  mockAdapter.find.mockResolvedValue({ data: records, total: records.length });
  render(<AccessExplainPanel open onOpenChange={() => {}} defaultObject="support_ticket" />);
  fireEvent.click(screen.getByRole('button', { name: 'Pick' }));
  await screen.findByTestId(`record-row-${records[0].id}`);
}

const heads = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const cells = (id: string) => within(screen.getByTestId(`record-row-${id}`)).getAllByRole('cell').map((c) => c.textContent);

describe('objectstack#43672 — Explain access lists records by the object’s own title field', () => {
  it('a title field that is not `name`: each row shows the title under that field’s label, and the pick fills in the record id', async () => {
    await openPicker(
      async () => ({ name: 'support_ticket', fields: { subject: { type: 'text', label: 'Subject' }, status: STATUS } }),
      [{ id: 't1', subject: 'Printer offline', status: 'new' }, { id: 't2', subject: 'Cannot log in', status: 'new' }],
    );
    expect(mockAdapter.getObjectSchema).toHaveBeenCalledWith('support_ticket');
    expect(heads()).toEqual(['Subject', 'Status']);
    expect(cells('t1')).toEqual(['Printer offline', 'New']);
    expect(cells('t2')).toEqual(['Cannot log in', 'New']);

    fireEvent.click(screen.getByTestId('record-row-t2'));
    await waitFor(() => expect(screen.queryByTestId('record-picker-dialog')).toBeNull());
    expect(screen.getByLabelText(/^Record/)).toHaveValue('t2');
  });

  it('CONTROL: an object titled by `name` keeps the one Name column', async () => {
    await openPicker(
      async () => ({ name: 'support_ticket', fields: { name: { type: 'text', label: 'Full title' }, status: STATUS } }),
      [{ id: 'a1', name: 'Alpha', status: 'new' }],
    );
    expect(heads()).toEqual(['Name']);
    expect(cells('a1')).toEqual(['Alpha']);
  });

  it('no title field: the record ID leads', async () => {
    await openPicker(
      async () => ({ name: 'support_ticket', fields: { status: STATUS, amount: { type: 'number', label: 'Amount' } } }),
      [{ id: 'r1', status: 'new', amount: 5 }, { id: 'r2', status: 'new', amount: 5 }],
    );
    expect(heads()).toEqual(['Record id', 'Status', 'Amount']);
    expect(cells('r1')[0]).toBe('r1');
    expect(cells('r2')[0]).toBe('r2');
  });

  it('the definition cannot be read: each record by its own title, with its ID', async () => {
    await openPicker(() => Promise.reject(new Error('404')), [{ id: 't1', subject: 'Printer offline' }]);
    expect(heads()).toEqual(['Name', 'Record id']);
    expect(cells('t1')).toEqual(['Printer offline', 't1']);
  });
});
