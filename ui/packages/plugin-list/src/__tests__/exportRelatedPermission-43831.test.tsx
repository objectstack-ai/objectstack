/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * [#43831] The export of a list that shows columns the export door refuses a
 * whole file for: the list and the grid leave them out and say which.
 *
 *  - Columns of a related object the user may read but not export. The same for
 *    an object whose own API settings switch its export off, which reaches the
 *    Console as an operation set without `export`.
 *  - Columns the door has nothing to write for: a field the related object no
 *    longer declares, one that is a reference itself, and a dotted name that is
 *    no related column.
 */

import type React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SchemaRendererProvider, ActionProvider } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { Toaster, toast } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { ListView, type ListExportDoor, type ListToolbarTrailingState } from '../ListView';

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  customer: { type: 'lookup', label: 'Customer', reference: 'crm_account' },
  contacts: { type: 'lookup', label: 'Contacts', reference: 'crm_contact', multiple: true },
  owner: { type: 'user', label: 'Owner' },
  'legacy.code': { type: 'text', label: 'Legacy code' },
};
/** What the related object declares. No `gone`, which a view may still show, and no `id`. */
const ACCOUNT_FIELDS = {
  industry: { type: 'text', label: 'Industry' },
  city: { type: 'text', label: 'City' },
  parent: { type: 'lookup', label: 'Parent', reference: 'crm_account' },
};
const INDUSTRY = { field: 'customer.industry', label: 'Customer › Industry' };
const CITY = { field: 'customer.city', label: 'Customer › City' };
const ROW = { id: '1', name: 'Acme', customer: { id: 'a1', industry: 'Retail', city: 'Oslo' } };
const COLUMNS = [{ field: 'name', label: 'Name' }, INDUSTRY, CITY];
const ALL = ['name', 'customer.industry', 'customer.city'];

const READ_ONLY = { allowRead: true, allowExport: false };
const EXPORTABLE = { allowRead: true, allowExport: true };
const SWITCHED_OFF = { ...EXPORTABLE, apiOperations: ['get'] };
/** Who may edit the list, and so is still drawn a column whose field is gone (#43830). */
const AUTHOR = ['manage_metadata'];
const NO_FILE = 'No file was exported. ';
const SWITCHED_OFF_WORDS = 'These columns can’t be exported: Customer › Industry, Customer › City. The records they come from are not open to export.';

type Access = {
  account?: Record<string, unknown>;
  fields?: Record<string, unknown>;
  /** How the related object's definition is answered; in hand by default. */
  definition?: () => Promise<unknown>;
  /** What the user may do beyond objects and fields; nothing by default. */
  capabilities?: string[];
};

function mount(kind: 'list' | 'grid', { account, fields, definition, capabilities = [] }: Access, columns: unknown[] = COLUMNS, failure?: unknown, listProps: Record<string, unknown> = {}, language = 'en') {
  const exportDownload = vi.fn(async (_object: string, _request: { fields?: string[] }) => {
    if (failure) throw failure;
    return new Blob(['x'], { type: 'text/csv' });
  });
  const dataSource = {
    find: vi.fn(async () => ({ data: [ROW], total: 1, hasMore: false })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => (name === 'crm_opportunity' ? { name, fields: FIELDS }
      : definition ? definition() : { name, fields: ACCOUNT_FIELDS })),
    exportDownload,
  } as any;
  const permissions = {
    authenticated: true, userId: 'u1', positions: [], permissionSets: [], systemPermissions: capabilities, fields: fields ?? {},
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
  /** Resolves once the list holds the related object's definition. */
  const definitionRead = async () => {
    await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalledWith('crm_account'));
    await act(async () => { await Promise.all(dataSource.getObjectSchema.mock.results.map((read: { value: unknown }) => read.value)); });
  };
  return { exportDownload, definitionRead, asked: () => exportDownload.mock.calls.map(([, request]) => request.fields) };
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
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(NO_FILE + SWITCHED_OFF_WORDS));
    expect(exportDownload).not.toHaveBeenCalled();
  });

  it.each<[number, string]>([[404, 'OBJECT_API_DISABLED'], [405, 'OBJECT_API_METHOD_NOT_ALLOWED']])(
    'reads the server\'s %i %s of a related column the same way', async (status, code) => {
      mount(kind, { account: EXPORTABLE }, COLUMNS, Object.assign(new Error('refused'), { status, code, column: 'customer.industry' }));
      await exportCsv();
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(NO_FILE + SWITCHED_OFF_WORDS.replace(', Customer › City', '')));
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

describe.each(['list', 'grid'] as const)('[#43831] the %s\'s export of columns the door has nothing to write for', (kind) => {
  const LEFT = (labels: string) => `The exported file leaves out ${labels}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove these columns to stop seeing this message.`;
  const NONE = (labels: string) => `${NO_FILE}These columns hold nothing that can be exported: ${labels}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove them, show at least one other column, and export again.`;
  const NOT_SERVED = [
    ['a field the related object no longer declares', 'customer.gone'],
    ['the id of the related record', 'customer.id'],
    ['a related field that is a reference itself', 'customer.parent'],
    ['a name that starts at nothing the object declares', 'joined.total'],
    ['a field of a list of records', 'contacts.email'],
    ['a field of a person', 'owner.name'],
    ['a field two relationships away', 'customer.parent.name'],
  ];
  const labelled = (field: string) => ({ field, label: `Column ${field}` });
  const headed = (field: string) => `Column ${field}${field === 'customer.gone' ? ' (field no longer exists)' : ''}`;

  it.each(NOT_SERVED)('leaves out %s, makes the file with the other columns and names it', async (_what, field) => {
    const { asked, definitionRead } = mount(kind, { account: EXPORTABLE, capabilities: AUTHOR }, [...COLUMNS, labelled(field), { field: 'legacy.code', label: 'Legacy code' }]);
    await definitionRead();
    await exportCsv();
    await waitFor(() => expect(toasts()).toEqual([LEFT(headed(field))]));
    expect(asked()).toEqual([[...ALL, 'legacy.code']]);
  });

  it('names no field that is gone to a user who is drawn no such column', async () => {
    const { asked, definitionRead } = mount(kind, { account: EXPORTABLE }, [...COLUMNS, labelled('customer.gone')]);
    await definitionRead();
    await exportCsv();
    await waitFor(() => expect(asked()).toEqual([ALL]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /export as csv/i }), 'the menu has closed').toBeNull());
    expect(toasts()).toEqual([]);
  });

  it('makes no file when only such columns are listed, and says so', async () => {
    const { exportDownload, definitionRead } = mount(kind, { account: EXPORTABLE, capabilities: AUTHOR }, NOT_SERVED.map(([, field]) => labelled(field)));
    await definitionRead();
    fireEvent.click(await screen.findByRole('button', { name: /^export$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(NONE(NOT_SERVED.map(([, field]) => headed(field)).join(', '))));
    expect(exportDownload).not.toHaveBeenCalled();
  });

  it('draws the id of the related record as an empty cell', async () => {
    mount(kind, { account: EXPORTABLE }, [...COLUMNS, labelled('customer.id')]);
    const row = (await screen.findByText('Acme')).closest('tr')!;
    await within(row).findByText('Retail');
    expect(within(row).queryByText('a1')).toBeNull();
  });

  it('gives each column its own reason, the missing one before the permission', async () => {
    const { asked, definitionRead } = mount(kind, { account: READ_ONLY, capabilities: AUTHOR }, [...COLUMNS, labelled('customer.gone')]);
    await definitionRead();
    await exportCsv();
    await waitFor(() => expect(toasts()).toEqual([
      `${LEFT(headed('customer.gone'))} The exported file leaves out Customer › Industry, Customer › City. You don’t have permission to export the records these columns come from. Contact your administrator if you think you should be able to.`,
    ]));
    expect(asked()).toEqual([['name']]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['is still being read', () => new Promise(() => {})],
    ['could not be read', () => Promise.reject(new Error('down'))],
  ])('sends the column while the related object\'s definition %s, and says the server\'s refusal in the reader\'s words', async (_what, definition) => {
    const refusal = Object.assign(new Error('The "fields" query parameter names "customer.gone", which is no column of this export.'), {
      status: 400, code: 'INVALID_FIELD', column: 'customer.gone',
    });
    const { asked } = mount(kind, { account: EXPORTABLE, definition }, [...COLUMNS, labelled('customer.gone')], refusal, {}, 'zh');
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: /^导出$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /导出为 CSV/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(
      '没有导出文件。这些列没有可以导出的内容：Column customer.gone。关联的记录里已经没有这项内容，或者这类内容不能导出。请隐藏或移除这些列，保留至少一个其他列，再重新导出。',
    ));
    expect(asked()).toEqual([[...ALL, 'customer.gone']]);
  });
});

describe('[#43831] an export run from a menu that closes with the pick', () => {
  it.each<[string, Access, unknown[], unknown, string]>([
    ['the server\'s refusal of a related column', { account: EXPORTABLE }, COLUMNS,
      Object.assign(new Error('refused'), { status: 403, code: 'EXPORT_NOT_PERMITTED', column: 'customer.city' }), 'come from: Customer › City.'],
    ['a column that no longer exists alone', { account: EXPORTABLE, capabilities: AUTHOR }, [{ field: 'customer.gone', label: 'Gone' }], undefined, 'No file was exported. These columns hold nothing that can be exported: Gone (field no longer exists).'],
    ['no column left', { account: READ_ONLY }, [CITY], undefined, 'come from: Customer › City.'],
    ['any other failure', {}, COLUMNS, new Error('Export timed out'), 'Export timed out'],
  ])('says %s on a toast', async (_what, access, columns, failure, words) => {
    let door: ListExportDoor | undefined;
    const { definitionRead } = mount('list', access, columns, failure, { toolbarTrailing: (_tools: unknown, state: ListToolbarTrailingState) => { door = state.export; return null; } });
    await waitFor(() => expect(door?.formats).toEqual(['csv']));
    await definitionRead();
    act(() => door!.run('csv'));
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining(words)]));
    expect(toasts()).toEqual([door!.error]);
  });
});
