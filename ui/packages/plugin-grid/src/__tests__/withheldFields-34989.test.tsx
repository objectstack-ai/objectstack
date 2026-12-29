/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34989 (folded objectstack#35011) — a standalone grid whose
 * AUTHORED filter or sort names a field a DISABLED package contributes.
 *
 * The served object read leaves the field out and names it under
 * `_withheldFields`; the data door refuses the name on every axis
 * (`400 INVALID_FIELD`). The data source below answers as the door does: any
 * read naming `crm_project` is refused while the package is off. Before the fix
 * the grid's row load failed (400) and its export carried the refused name.
 *
 * CONTROL: with the package on, the row load and the export name it as before.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

beforeAll(() => {
  registerAllFields();
  if (!URL.createObjectURL) (URL as any).createObjectURL = () => 'blob:export';
  if (!URL.revokeObjectURL) (URL as any).revokeObjectURL = () => {};
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'text', label: 'Project' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  const refuseIfNamed = (params: unknown) => {
    if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
      throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
    }
  };
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      refuseIfNamed(params);
      return { data: [{ id: 'e1', name: 'Taxi', amount: 12 }], total: 1 };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
    exportDownload: vi.fn(async (_object: string, request: unknown) => {
      refuseIfNamed(request);
      return new Blob(['ID,Name\ne1,Taxi'], { type: 'text/csv' });
    }),
  } as any;
}

const AUTHORED = {
  filter: [[WITHHELD, '=', 'p1'], ['amount', '>', 1]],
  sort: [{ field: WITHHELD, order: 'asc' }, { field: 'name', order: 'desc' }],
};

function renderGrid(ds: any) {
  return render(
    <ActionProvider>
      <ObjectGrid
        schema={{
          type: 'object-grid',
          objectName: OBJECT,
          columns: [{ field: 'name', label: 'Name' }, { field: 'amount', label: 'Amount' }],
          exportOptions: { formats: ['csv'] },
          ...AUTHORED,
        } as any}
        dataSource={ds}
      />
    </ActionProvider>,
  );
}

const everyRead = (ds: any) => JSON.stringify(ds.find.mock.calls);

async function exportCsv() {
  fireEvent.click(await screen.findByRole('button', { name: /export/i }));
  fireEvent.click(await screen.findByRole('button', { name: /export as csv/i }));
}

describe('a standalone grid whose authored filter names a withheld field (objectstack#34989, #35011)', () => {
  it('row load: leaves the withheld comparison and sort entry out, keeps the rest, and the row loads', async () => {
    const ds = makeDataSource(true);
    renderGrid(ds);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeInTheDocument());
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(everyRead(ds)).toContain('amount');
    expect(everyRead(ds), 'positive control: the sort entry left reaches the read').toContain('name desc');
  });

  it('export: the request carries the rest of the filter and sort, not the withheld name', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const ds = makeDataSource(true);
    renderGrid(ds);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeInTheDocument());
    await exportCsv();
    await waitFor(() => expect(ds.exportDownload).toHaveBeenCalledTimes(1));
    const request = ds.exportDownload.mock.calls[0][1];
    expect(JSON.stringify(request)).not.toContain(WITHHELD);
    expect(request).toMatchObject({ filter: [['amount', '>', 1]], sort: [{ field: 'name', direction: 'desc' }] });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('control: with the package on, the row load and the export name it', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const ds = makeDataSource(false);
    renderGrid(ds);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeInTheDocument());
    expect(everyRead(ds)).toContain(WITHHELD);
    await exportCsv();
    await waitFor(() => expect(ds.exportDownload).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(ds.exportDownload.mock.calls[0][1])).toContain(WITHHELD);
  });
});

/**
 * objectstack#40991 — the same drop, said on screen. The list view draws a
 * notice line when its request leaves a withheld name out; a standalone view
 * left its filter comparison and sort entry out silently and showed more
 * records than its author's filter selects. It now draws the list view's line
 * (`role="status"`, the `list.withheldFieldsLeftOut` words) naming the field.
 */
describe('ObjectGrid says what its read left out (objectstack#40991)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld field', async () => {
    const ds = makeDataSource(true);
    renderGrid(ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    renderGrid(ds);
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

describe('ObjectGrid handed its rows by a host (objectstack#40991)', () => {
  afterEach(() => cleanup());

  it('draws no notice of its own: the host prunes its request and says so itself', async () => {
    const ds = makeDataSource(true);
    render(
      <ActionProvider>
        <ObjectGrid
          schema={{ type: 'object-grid', objectName: OBJECT, columns: [{ field: 'name', label: 'Name' }], ...AUTHORED } as any}
          dataSource={ds}
          data={[{ id: 'e1', name: 'Taxi', amount: 12 }]}
        />
      </ActionProvider>,
    );
    await waitFor(() => expect(screen.getByText('Taxi')).toBeInTheDocument());
    expect(document.querySelector('[data-testid="view-withheld-fields-notice"]')).toBeNull();
  });
});

/**
 * objectstack#41020 — the grid's search leaves a withheld `searchableFields`
 * entry out of `$searchFields`; the line names it, term or not, as the list
 * view's does.
 */
describe('ObjectGrid names a withheld search field (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');
  const renderSearchable = (ds: any) => render(
    <ActionProvider>
      <ObjectGrid
        schema={{ type: 'object-grid', objectName: OBJECT, columns: [{ field: 'name', label: 'Name' }], searchableFields: ['name', WITHHELD] } as any}
        dataSource={ds}
      />
    </ActionProvider>,
  );

  it('package off: the notice line names the withheld search field', async () => {
    const ds = makeDataSource(true);
    renderSearchable(ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });

  it('control: with the package on, the rows load and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    renderSearchable(ds);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeInTheDocument());
    expect(notice()).toBeNull();
  });
});
