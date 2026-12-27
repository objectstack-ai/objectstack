/**
 * Server-streamed export routing — ObjectGrid.
 *
 * A server-backed grid (provider:object + dataSource.exportDownload) routes the
 * export through the streaming `exportDownload` adapter, passing the grid's
 * configured filter + sort and the visible field set, and downloads the Blob.
 * Failures surface in the toolbar instead of being swallowed.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { toast } from '@object-ui/components';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

registerAllFields();

beforeAll(() => {
  // jsdom has no object-URL plumbing; the download path calls these.
  if (!URL.createObjectURL) (URL as any).createObjectURL = () => 'blob:export';
  if (!URL.revokeObjectURL) (URL as any).revokeObjectURL = () => {};
});

afterEach(() => {
  vi.restoreAllMocks();
});

function makeDataSource(exportDownload: any) {
  return {
    find: vi.fn(async () => ({ data: [], total: 0, hasMore: false, pageSize: 50 })),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text' } },
    }),
    exportDownload,
  } as any;
}

function renderGrid(dataSource: any, opts?: Record<string, any>) {
  const schema: any = {
    type: 'object-grid',
    objectName: 'task',
    columns: [{ field: 'name', label: 'Name' }],
    exportOptions: { formats: ['csv', 'xlsx'] },
    ...opts,
  };
  return render(
    <ActionProvider>
      <ObjectGrid schema={schema} dataSource={dataSource} />
    </ActionProvider>,
  );
}

describe('ObjectGrid — server-streamed export', () => {
  it('routes export through exportDownload with the grid filter + sort', async () => {
    const exportDownload = vi.fn().mockResolvedValue(new Blob(['ID,Name\n1,Acme'], { type: 'text/csv' }));
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const ds = makeDataSource(exportDownload);

    renderGrid(ds, {
      filter: [['status', '=', 'open']],
      sort: [{ field: 'name', order: 'desc' }],
    });

    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as xlsx/i }));

    await waitFor(() => expect(exportDownload).toHaveBeenCalledTimes(1));
    const [resource, request] = exportDownload.mock.calls[0];
    expect(resource).toBe('task');
    expect(request).toMatchObject({
      format: 'xlsx',
      filter: [['status', '=', 'open']],
      sort: [{ field: 'name', direction: 'desc' }],
    });
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
  });

  it('surfaces export failures in the toolbar', async () => {
    const exportDownload = vi.fn().mockRejectedValue(Object.assign(new Error('Export timed out'), { status: 504 }));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const ds = makeDataSource(exportDownload);

    renderGrid(ds);

    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Export timed out');
  });

  it('an export refusal reads in the Console\'s language, not as the route\'s English sentence (objectstack#30069)', async () => {
    const exportDownload = vi.fn().mockRejectedValue(Object.assign(new Error("Export is not permitted on object 'task' for this user"), { code: 'EXPORT_NOT_PERMITTED', status: 403 }));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const ds = makeDataSource(exportDownload);

    renderGrid(ds);

    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('You don\u2019t have permission to export these records. Contact your administrator if you think you should be able to.');
    expect(alert.textContent).not.toContain('Export is not permitted');
  });

  it('says how to get a file when it would be too large (objectstack#45725)', async () => {
    const exportDownload = vi.fn().mockRejectedValue(Object.assign(new Error('The exported file would be larger'), { code: 'PAYLOAD_TOO_LARGE', status: 413 }));
    renderGrid(makeDataSource(exportDownload));

    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Filter the list or show fewer columns, then export again. No file was made, because it would be too large.'));
  });

  // objectstack#45725 — the file holds fewer records than the grid shows.
  it.each([
    ['the most one file holds', {}, 1_200_000, '1,000,000 of 1,200,000'],
    ['the view\u2019s own maxRecords', { maxRecords: 100 }, 12_000, '100 of 12,000'],
    ['only the rows the grid has loaded', { streaming: false }, 12_000, '1 of 12,000'],
  ])('says both numbers: %s', async (_why, options, total, numbers) => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const warning = vi.spyOn(toast, 'warning');
    const ds = makeDataSource(vi.fn().mockResolvedValue(new Blob(['x'])));
    ds.find.mockResolvedValue({ data: [{ id: '1', name: 'Acme' }], total, hasMore: true, pageSize: 50 });
    renderGrid(ds, { filter: [['status', '=', 'open']], exportOptions: { formats: ['csv', 'json'], ...options } });
    await screen.findByText('Acme');

    fireEvent.click(await screen.findByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));

    await waitFor(() => expect(warning).toHaveBeenCalledTimes(1));
    expect(warning.mock.calls[0][0]).toContain(`holds ${numbers} records`);
    // Asked for after the download, but where the total came with the rows of the file.
    if (!('streaming' in options)) {
      expect(ds.find).toHaveBeenLastCalledWith('task', { $filter: [['status', '=', 'open']], $top: 0 });
    }
  });

  // objectstack#45725 — a grid that stands alone, with its own search box.
  describe('the file follows what the reader did on screen', () => {
    const openSearched = async (term: string) => {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const ds = makeDataSource(vi.fn().mockResolvedValue(new Blob(['x'])));
      ds.find.mockResolvedValue({ data: [{ id: '1', name: 'Acme' }], total: 120, hasMore: true, pageSize: 50 });
      renderGrid(ds, { sort: [{ field: 'id', order: 'desc' }], searchableFields: ['name'] });
      await screen.findByText('Acme');
      if (term) {
        fireEvent.change(await screen.findByRole('textbox'), { target: { value: term } });
        await waitFor(() => expect(ds.find).toHaveBeenLastCalledWith('task', expect.objectContaining({ $search: term })));
        await screen.findByText('Acme');
      }
      return ds;
    };
    const exported = async (ds: any) => {
      fireEvent.click(await screen.findByRole('button', { name: /export/i }));
      fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
      await waitFor(() => expect(ds.exportDownload).toHaveBeenCalledTimes(1));
      return ds.exportDownload.mock.calls[0][1];
    };

    it('the search, for the file and for the number of records that match', async () => {
      const ds = await openSearched('Acme');
      expect(await exported(ds)).toMatchObject({ search: 'Acme', searchFields: ['name'] });
      await waitFor(() => expect(ds.find).toHaveBeenLastCalledWith('task', { $search: 'Acme', $searchFields: ['name'], $top: 0 }));
    });

    it('the order of a header click, in place of the view\u2019s own', async () => {
      const ds = await openSearched('');
      fireEvent.click(screen.getByRole('columnheader', { name: /name/i }));
      await waitFor(() => expect(ds.find).toHaveBeenLastCalledWith('task', expect.objectContaining({ $orderby: [{ field: 'name', order: 'asc' }] })));
      await screen.findByText('Acme');
      const request = await exported(ds);
      expect(request.sort).toEqual([{ field: 'name', direction: 'asc' }]);
      expect(request).not.toHaveProperty('search');
    });
  });
});
