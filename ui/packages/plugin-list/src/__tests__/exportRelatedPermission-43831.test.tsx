/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * [#43831] The export of a list that shows columns of a related object the
 * user may read but not export. The export door refuses a whole file that
 * names one, so the list and the grid leave those columns out and say which.
 * The same for an object whose own API settings switch its export off, which
 * reaches the Console as an operation set without `export`.
 */

import type React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, fireEvent, screen, waitFor } from '@testing-library/react';
import { SchemaRendererProvider, ActionProvider } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { Toaster, toast } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { ListView, type ListExportDoor, type ListToolbarTrailingState } from '../ListView';

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  customer: { type: 'lookup', label: 'Customer', reference: 'crm_account' },
};
const INDUSTRY = { field: 'customer.industry', label: 'Customer › Industry' };
const CITY = { field: 'customer.city', label: 'Customer › City' };
const COLUMNS = [{ field: 'name', label: 'Name' }, INDUSTRY, CITY];
const ALL = ['name', 'customer.industry', 'customer.city'];

const READ_ONLY = { allowRead: true, allowExport: false };
const EXPORTABLE = { allowRead: true, allowExport: true };
const SWITCHED_OFF = { ...EXPORTABLE, apiOperations: ['get'] };
const SWITCHED_OFF_WORDS = 'These columns can’t be exported: Customer › Industry, Customer › City. The records they come from are not open to export.';

type Access = { account?: Record<string, unknown>; fields?: Record<string, unknown> };

function mount(kind: 'list' | 'grid', { account, fields }: Access, columns: unknown[] = COLUMNS, failure?: unknown, listProps: Record<string, unknown> = {}, language = 'en') {
  const exportDownload = vi.fn(async (_object: string, _request: { fields?: string[] }) => {
    if (failure) throw failure;
    return new Blob(['x'], { type: 'text/csv' });
  });
  const dataSource = {
    find: vi.fn(async () => ({ data: [{ id: '1', name: 'Acme' }], total: 1, hasMore: false })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: async (name: string) => ({ name, fields: FIELDS }),
    exportDownload,
  } as any;
  const permissions = {
    authenticated: true, userId: 'u1', positions: [], permissionSets: [], systemPermissions: [], fields: fields ?? {},
    objects: { crm_opportunity: EXPORTABLE, ...(account ? { crm_account: account } : {}) },
  } as unknown as MePermissionsResponse;
  const shared = { objectName: 'crm_opportunity', columns, exportOptions: { formats: ['csv'] } };
  const host = (children: React.ReactElement) => (language === 'en' ? children
    : <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{children}</I18nProvider>);
  render(host(
    <SchemaRendererProvider dataSource={dataSource}>
      <MePermissionsProvider initialPermissions={permissions}>
        <ActionProvider>
          {kind === 'list'
            ? <ListView schema={{ type: 'list-view', viewType: 'grid', compactToolbar: false, ...shared } as any} dataSource={dataSource} {...listProps} />
            : <ObjectGrid schema={{ type: 'object-grid', ...shared } as any} dataSource={dataSource} />}
        </ActionProvider>
      </MePermissionsProvider>
      <Toaster />
    </SchemaRendererProvider>,
  ));
  return { exportDownload, asked: () => exportDownload.mock.calls.map(([, request]) => request.fields) };
}

async function exportCsv() {
  await screen.findByText('Acme');
  fireEvent.click(screen.getByRole('button', { name: /^export$/i }));
  fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
}

/** The words on the toasts. */
const toasts = () => [...document.querySelectorAll('[data-sonner-toast]')].map((node) => node.textContent ?? '');

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  act(() => { toast.dismiss(); });
  vi.restoreAllMocks();
});

describe.each(['list', 'grid'] as const)('[#43831] the %s\'s export of related columns the user may not export', (kind) => {
  it('leaves them out of the file, and names them on a notice that outlives the menu', async () => {
    const { asked } = mount(kind, { account: READ_ONLY });
    await exportCsv();
    await waitFor(() => expect(toasts()).toEqual([
      'The exported file leaves out Customer › Industry, Customer › City. You don’t have permission to export the records these columns come from. Contact your administrator if you think you should be able to.',
    ]));
    expect(asked()).toEqual([['name']]);
    expect(screen.queryByRole('button', { name: /export as csv/i }), 'the menu has closed').toBeNull();
    // A screen reader is told: the toasts stand in a live region.
    expect(document.querySelector('[data-sonner-toast]')!.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('leaves out the columns of an object whose own export is switched off, and does not speak of a permission', async () => {
    const { asked } = mount(kind, { account: SWITCHED_OFF });
    await exportCsv();
    await waitFor(() => expect(toasts()).toEqual([SWITCHED_OFF_WORDS]));
    expect(asked()).toEqual([['name']]);
  });

  it('makes no file when only such columns are listed, and says so', async () => {
    const { exportDownload } = mount(kind, { account: SWITCHED_OFF }, [INDUSTRY, CITY]);
    fireEvent.click(await screen.findByRole('button', { name: /^export$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SWITCHED_OFF_WORDS));
    expect(exportDownload).not.toHaveBeenCalled();
  });

  it.each<[number, string]>([[404, 'OBJECT_API_DISABLED'], [405, 'OBJECT_API_METHOD_NOT_ALLOWED']])(
    'reads the server\'s %i %s of a related column the same way', async (status, code) => {
      mount(kind, { account: EXPORTABLE }, COLUMNS, Object.assign(new Error('refused'), { status, code, column: 'customer.industry' }));
      await exportCsv();
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(SWITCHED_OFF_WORDS.replace(', Customer › City', '')));
    });

  it.each<[string, Access, string[]]>([
    ['every column when the related object may be exported', { account: EXPORTABLE }, ALL],
    ['the columns it draws, so none of an object the user may not read', { account: { allowRead: false } }, ['name']],
    ['the columns it draws, so none of an object the permission table does not name', {}, ['name']],
  ])('sends %s, and says nothing', async (_what, access, fields) => {
    const { asked } = mount(kind, access);
    await exportCsv();
    await waitFor(() => expect(asked()).toEqual([fields]));
    // The menu closes in the step that would also raise the notice.
    await waitFor(() => expect(screen.queryByRole('button', { name: /export as csv/i })).toBeNull());
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no notice follows
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(toasts()).toEqual([]);
  });

  it('does not name a column it does not draw, whose field the user may not read', async () => {
    const { asked } = mount(kind, { account: READ_ONLY, fields: { 'crm_account.city': { readable: false, editable: false } } });
    await exportCsv();
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining('leaves out Customer › Industry.')]));
    expect(asked()).toEqual([['name']]);
  });

  it('joins the names as the reader\'s language does', async () => {
    mount(kind, { account: READ_ONLY }, COLUMNS, undefined, {}, 'zh');
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: /^导出$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /导出为 CSV/i }));
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining('Customer › Industry、Customer › City')]));
  });

  it('makes no file when no column is left, and says so', async () => {
    const { exportDownload } = mount(kind, { account: READ_ONLY }, [INDUSTRY, CITY]);
    await screen.findByRole('button', { name: /^export$/i });
    fireEvent.click(screen.getByRole('button', { name: /^export$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(
      'No file was exported. You don’t have permission to export the records these columns come from: Customer › Industry, Customer › City. Contact your administrator if you think you should be able to.',
    ));
    expect(exportDownload).not.toHaveBeenCalled();
  });

  it('reads the server\'s refusal of a related column by the column\'s own label', async () => {
    const refusal = Object.assign(new Error('Export is not permitted on object \'crm_account\' for this user'), {
      status: 403, code: 'EXPORT_NOT_PERMITTED', column: 'customer.industry',
    });
    mount(kind, { account: EXPORTABLE }, COLUMNS, refusal);
    await exportCsv();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(
      'No file was exported. You don’t have permission to export the records these columns come from: Customer › Industry. Contact your administrator if you think you should be able to.',
    ));
  });
});

describe('[#43831] an export run from a menu that closes with the pick', () => {
  it.each<[string, Access, unknown[], unknown, string]>([
    ['the server\'s refusal of a related column', { account: EXPORTABLE }, COLUMNS,
      Object.assign(new Error('refused'), { status: 403, code: 'EXPORT_NOT_PERMITTED', column: 'customer.city' }), 'come from: Customer › City.'],
    ['no column left', { account: READ_ONLY }, [CITY], undefined, 'come from: Customer › City.'],
    ['any other failure', {}, COLUMNS, new Error('Export timed out'), 'Export timed out'],
  ])('says %s on a toast', async (_what, access, columns, failure, words) => {
    let door: ListExportDoor | undefined;
    mount('list', access, columns, failure, { toolbarTrailing: (_tools: unknown, state: ListToolbarTrailingState) => { door = state.export; return null; } });
    await waitFor(() => expect(door?.formats).toEqual(['csv']));
    act(() => door!.run('csv'));
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining(words)]));
    expect(toasts()).toEqual([door!.error]);
  });
});
