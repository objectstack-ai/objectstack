/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45725 — a list says so when the file it exported holds fewer
 * records than match. Such a file looks like a whole one: 10,000 of 12,000 rows
 * came down with no word, and their sum was taken for the list's.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react';
import { Toaster, toast } from '@object-ui/components';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView } from '../ListView';

const BASE: ListViewSchema = {
  type: 'list-view',
  objectName: 'account',
  viewType: 'grid',
  fields: ['name'],
  exportOptions: { formats: ['csv'] },
  compactToolbar: false,
};

const FEWER = (held: string, total: string) =>
  `The exported file holds ${held} of ${total} records. To export the others, filter the list and export again.`;

const toasts = () => [...document.querySelectorAll('[data-sonner-toast]')].map((node) => node.textContent ?? '');

async function exportCsv(total: number, schema: Partial<ListViewSchema> = {}, props: Record<string, unknown> = {}) {
  const exportDownload = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'text/csv' }));
  const find = vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'Acme' }, { id: '2', name: 'Globex' }], total });
  const ds: any = { find, findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), exportDownload };
  render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView schema={{ ...BASE, ...schema }} dataSource={ds} {...props} />
      <Toaster />
    </SchemaRendererProvider>,
  );
  await screen.findByText('Acme');
  find.mockClear();
  fireEvent.click(screen.getByRole('button', { name: /export/i }));
  fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
  await act(async () => {});
  return { find, exportDownload };
}

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  act(() => { toast.dismiss(); });
  cleanup();
  vi.restoreAllMocks();
});

describe('a file that holds fewer records than the list', () => {
  it('more match than one file holds', async () => {
    await exportCsv(1_200_000);
    await waitFor(() => expect(toasts()).toEqual([FEWER('1,000,000', '1,200,000')]));
  });

  it('the view wishes for fewer', async () => {
    const { exportDownload } = await exportCsv(12_000, { exportOptions: { formats: ['csv'], maxRecords: 100 } });
    expect(exportDownload.mock.calls[0][1]).toMatchObject({ limit: 100 });
    await waitFor(() => expect(toasts()).toEqual([FEWER('100', '12,000')]));
  });

  it('the view writes the file from the rows it has loaded', async () => {
    const { exportDownload, find } = await exportCsv(12_000, { exportOptions: { formats: ['csv'], streaming: false } });
    expect(exportDownload).not.toHaveBeenCalled();
    await waitFor(() => expect(toasts()).toEqual([FEWER('2', '12,000')]));
    // The total came with the rows.
    expect(find).not.toHaveBeenCalled();
  });
});

it('counts with the filter and the search of the file', async () => {
  const { find, exportDownload } = await exportCsv(12_000, { filter: [{ field: 'stage', operator: 'eq', value: 'won' }] as any }, { initialSearchTerm: 'a' });
  await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
  const { filter, search } = exportDownload.mock.calls[0][1];
  expect(filter).toBeDefined();
  expect(search).toBe('a');
  expect(find.mock.calls[0]).toEqual(['account', { $filter: filter, $search: search, $top: 0 }]);
});

it('says nothing of a whole file', async () => {
  const { find } = await exportCsv(12_000);
  await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(toasts()).toEqual([]);
});
