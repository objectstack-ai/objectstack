/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's related tab (the enlarged related list,
 * `RelatedListEnlargedContext`).
 *
 * objectstack#35601 — the count only in the tab title, and 「+ 添加」, the one
 * add entry, at the right end. objectstack#35892 took 「↗」 (open in list)
 * away, put the list's name at the left and the list page's condition row
 * under it (`RelatedList.tab-35892.test.tsx`). The add entry is decided by the relationship when the page authored no
 * `add`: a `lookup` child creates a row directly, and Link existing in the ⋮
 * beside it opens a picker of the child object (objectstack#45922); a
 * `master_detail` child creates a row directly too, and one with a catalog
 * has Add, a picker of the catalog, in that ⋮ (objectstack#45272). A pick of several is ONE
 * transactional batch: all rows or none. A stateful child is grouped by its
 * status, completed last. The reader's header sort holds for this visit only
 * (objectstack#35892, ruling 7064083597): it is no longer remembered.
 */

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';
import { FilterScopeProvider, RecordContextProvider, RecordPagePreferencesProvider, type RecordPagePreference } from '@object-ui/react';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { RelatedList, derivedAddOf } from '../RelatedList';
import { resetRelatedTabConditionsForTests } from '../relatedTabConditions';

// The related tab's conditions live in module memory for the visit (objectstack#35892).
afterEach(() => resetRelatedTabConditionsForTests());
import { RelatedListEnlargedContext } from '../relatedListCompact';

/**
 * The enlarged face draws `object-grid` (objectstack#28865), which
 * `plugin-grid` registers and this package cannot import (`plugin-grid`
 * depends on it). A stand-in draws the rows it is handed, as a table, with a
 * header button per column that sorts through the host channel.
 */
function ObjectGridStandIn({ schema, onSortChange }: { schema: any; onSortChange?: (s: unknown) => void }) {
  const rows: any[] = schema?.data?.items ?? [];
  const columns: string[] = schema?.columns ?? [];
  return (
    <table data-object-grid-stand-in="">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c}>
              <button type="button" data-sort-header={c} onClick={() => onSortChange?.([{ field: c, order: 'desc' }])}>{c}</button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{rows.map((row) => <tr key={row.id}>{columns.map((c) => <td key={c}>{String(row[c] ?? '')}</td>)}</tr>)}</tbody>
    </table>
  );
}

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  ComponentRegistry.register('object-grid', ObjectGridStandIn as never);
});

const TASK_FIELDS = {
  subject: { type: 'text', label: 'Subject' },
  lead: { type: 'lookup', reference: 'lead', label: 'Lead' },
  owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
  due_date: { type: 'date', label: 'Due', dueLike: true },
};
const ROWS = [
  { id: 't1', subject: 'Send quote', lead: 'L-1', owner_id: 'u-1', due_date: '2026-10-30' },
  { id: 't2', subject: 'Call back', lead: 'L-1', owner_id: 'u-2', due_date: '2026-11-04' },
];
const CANDIDATES = [
  { id: 'c1', name: 'Alpha', subject: 'Alpha' },
  { id: 'c2', name: 'Bravo', subject: 'Bravo' },
  { id: 'c3', name: 'Charlie', subject: 'Charlie' },
];

interface Harness {
  fields?: Record<string, unknown>;
  rows?: any[];
  batch?: ((ops: unknown[]) => Promise<unknown>) | null;
  pickerObject?: string;
}

function dataSourceFor({ fields = TASK_FIELDS, rows = ROWS, batch, pickerObject }: Harness = {}) {
  const ds: Record<string, any> = {
    // The list's own read carries this record's condition; the picker's read
    // (the child object for a lookup, the catalog for a master_detail) does not.
    find: vi.fn(async (resource: string, params?: unknown) => (
      resource === 'task' && JSON.stringify(params ?? {}).includes('L-1')
        ? { data: rows, total: rows.length }
        : { data: CANDIDATES, total: CANDIDATES.length }
    )),
    getObjectSchema: vi.fn(async (name: string) => (
      name === 'task'
        ? { name: 'task', fields }
        : { name: name ?? pickerObject, fields: { name: { type: 'text', label: 'Name' } } }
    )),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
  };
  if (batch !== null) ds.batchTransaction = vi.fn(batch ?? (async (ops: unknown[]) => ({ results: ops.map(() => ({})) })));
  return ds;
}

function renderList({
  enlarged = true,
  onNew = vi.fn(),
  onViewAll = vi.fn(),
  onImport,
  add,
  preferences = null,
  language,
  ...harness
}: Harness & {
  /** Render under an `I18nProvider` in this language; none ⇒ provider-less (the English defaults). */
  language?: string;
  enlarged?: boolean;
  /** `null`: the reader may not create. */
  onNew?: (() => void) | null;
  onImport?: () => void;
  /** An authored `add`. */
  add?: React.ComponentProps<typeof RelatedList>['add'];
  onViewAll?: (() => void) | undefined;
  preferences?: { get: (o: string) => RecordPagePreference; update: (o: string, p: RecordPagePreference) => void } | null;
} = {}) {
  const dataSource = dataSourceFor(harness);
  const tree = (
    <FilterScopeProvider currentUserId="u-1">
      <RecordPagePreferencesProvider value={preferences}>
        <RelatedListEnlargedContext.Provider value={enlarged}>
          <RelatedList
            title="Tasks"
            type="table"
            api="task"
            objectName="task"
            referenceField="lead"
            parentId="L-1"
            pageSize={25}
            columns={[{ field: 'subject', label: 'Subject' }, { field: 'due_date', label: 'Due' }]}
            onNew={onNew ?? undefined}
            onImport={onImport}
            add={add}
            onViewAll={onViewAll}
            dataSource={dataSource as never}
          />
        </RelatedListEnlargedContext.Provider>
      </RecordPagePreferencesProvider>
    </FilterScopeProvider>
  );
  const utils = render(
    language
      ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{tree}</I18nProvider>
      : tree,
  );
  return { ...utils, dataSource };
}

/** The list's own reads: the child object under this record's condition. */
const listReads = (ds: Record<string, any>) =>
  ds.find.mock.calls.filter(([r, p]: [string, unknown]) => r === 'task' && JSON.stringify(p ?? {}).includes('L-1')).length;
const toolbar = () => document.querySelector('[data-related-enlarged-toolbar]') as HTMLElement;
const addButton = () => toolbar().querySelector('[data-related-add]') as HTMLElement | null;

const menuButton = () => toolbar().querySelector('[data-related-tab-menu]') as HTMLElement | null;
/** Opens the ⋮ and returns the names it lists. */
async function openMenu() {
  await userEvent.click(menuButton()!);
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent?.trim());
}
/** The picker's opener: the ⋮'s Link existing or Add where the picker is derived, else the button. */
async function openPicker() {
  if (menuButton()) {
    await openMenu();
    await userEvent.click(document.querySelector('[role="menuitem"][data-related-link-existing], [role="menuitem"][data-related-add]')!);
  } else {
    fireEvent.click(addButton()!);
  }
  return screen.findByTestId('record-picker-dialog');
}

async function pickThree() {
  const dialog = await openPicker();
  for (const id of ['c1', 'c2', 'c3']) {
    fireEvent.click(await within(dialog).findByTestId(`record-row-${id}`));
  }
  fireEvent.click(within(dialog).getByTestId('record-picker-confirm'));
}

describe('the related tab names its list and carries 「+ 添加」, with no 「↗」 (objectstack#35601, objectstack#35892)', () => {
  it('no filter box, chips, export, New or 「↗」; the count is not repeated; the name leads the row', async () => {
    const onViewAll = vi.fn();
    renderList({ onViewAll });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    const bar = toolbar();
    expect(bar.getAttribute('role')).toBe('toolbar');
    const controls = Array.from(bar.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') || b.textContent);
    expect(controls).toEqual(['New', 'More for Tasks']);
    expect(document.querySelector('[data-related-enlarged-title]')?.textContent).toBe('Tasks');
    expect(within(bar).queryByRole('searchbox')).toBeNull();
    expect(bar.querySelector('[data-related-chip], [data-related-enlarged-export]')).toBeNull();
    expect(screen.queryByTestId('related-list-new')).toBeNull();
    expect(document.querySelector('[data-related-enlarged-status]')).toBeNull();
    expect(screen.queryByLabelText('2 records')).toBeNull();
    expect(document.querySelector('[data-related-open-list]')).toBeNull();
  });

  it('an empty list keeps its add entry', async () => {
    renderList({ rows: [] });
    await waitFor(() => expect(document.querySelector('[data-related-enlarged-empty]')).not.toBeNull());
    expect(document.querySelector('[data-related-open-list]')).toBeNull();
    expect(addButton()).not.toBeNull();
  });

  it('control: outside the active tab the list keeps its card face', async () => {
    renderList({ enlarged: false });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    expect(document.querySelector('[data-related-enlarged-toolbar]')).toBeNull();
    expect(screen.getByLabelText('2 records')).toBeInTheDocument();
  });
});

describe('「+ 添加」 is decided by the relationship, and a pick is one transactional batch (objectstack#35601)', () => {
  it('lookup: the picker lists the child object, its first row is 新建, and three picks are ONE batch of three', async () => {
    const onNew = vi.fn();
    const { dataSource } = renderList({ onNew });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    const dialog = await openPicker();
    expect(within(dialog).getByTestId('record-picker-create-row')).toHaveTextContent('New');
    fireEvent.click(within(dialog).getByTestId('record-picker-create-row'));
    expect(onNew).toHaveBeenCalledTimes(1);

    const readsBefore = listReads(dataSource);
    await pickThree();
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    expect(dataSource.batchTransaction.mock.calls[0][0]).toEqual([
      { object: 'task', action: 'update', id: 'c1', data: { lead: 'L-1' } },
      { object: 'task', action: 'update', id: 'c2', data: { lead: 'L-1' } },
      { object: 'task', action: 'update', id: 'c3', data: { lead: 'L-1' } },
    ]);
    expect(dataSource.update).not.toHaveBeenCalled();
    expect(dataSource.create).not.toHaveBeenCalled();
    // The list reads again once the batch committed.
    await waitFor(() => expect(listReads(dataSource)).toBeGreaterThan(readsBefore));
  });

  it('lookup: the picker offers only unlinked children, never a row here or under another parent', async () => {
    const { dataSource } = renderList();
    // A server stand-in for the picker's read: it honours the emptiness rule
    // on the relationship, and serves all three rows when the rule is absent.
    const pool = [
      { id: 'p-here', name: 'Already here', lead: 'L-1' },
      { id: 'p-other', name: 'Under another lead', lead: 'L-2' },
      { id: 'p-free', name: 'Unlinked', lead: null },
    ];
    const listFind = dataSource.find.getMockImplementation()!;
    dataSource.find.mockImplementation(async (resource: string, params?: any) => {
      if (resource !== 'task' || JSON.stringify(params ?? {}).includes('L-1')) return listFind(resource, params);
      const unlinkedOnly = JSON.stringify(params?.$filter ?? []).includes('["lead","is_empty"]');
      const data = unlinkedOnly ? pool.filter((r) => r.lead == null) : pool;
      return { data, total: data.length };
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    const dialog = await openPicker();
    expect(await within(dialog).findByTestId('record-row-p-free')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('record-row-p-here')).toBeNull();
    expect(within(dialog).queryByTestId('record-row-p-other')).toBeNull();
    const pickerReads = dataSource.find.mock.calls.filter(([r, p]: [string, unknown]) => r === 'task' && !JSON.stringify(p ?? {}).includes('L-1'));
    expect(pickerReads.length).toBeGreaterThan(0);
    expect(pickerReads.every(([, p]: [string, any]) => JSON.stringify(p?.$filter ?? []).includes('["lead","is_empty"]'))).toBe(true);
  });

  it('a failing batch adds nothing and says why; no single write is sent', async () => {
    const { dataSource } = renderList({
      batch: async () => { throw Object.assign(new Error("Field 'quantity' is required"), { status: 400 }); },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    const readsBefore = listReads(dataSource);
    await pickThree();
    expect(await screen.findByRole('alert')).toHaveTextContent("Field 'quantity' is required");
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    expect(dataSource.update).not.toHaveBeenCalled();
    expect(dataSource.create).not.toHaveBeenCalled();
    expect(listReads(dataSource)).toBe(readsBefore);
  });

  /**
   * objectstack#35726 — the refusal as the client SDK throws it: the server's
   * sentence as the message and the flat refusal body as `details`, which
   * carries `failedOperation` when one op caused the refusal.
   */
  const refusal = (message: string, failedOperation?: unknown) => Object.assign(new Error(message), {
    httpStatus: 400,
    code: 'VALIDATION_FAILED',
    details: { error: message, code: 'VALIDATION_FAILED', ...(failedOperation ? { failedOperation } : {}) },
  });

  it('a refusal naming the 2nd of three ops names that picked record by its picker label (objectstack#35726)', async () => {
    const { dataSource } = renderList({
      batch: async () => { throw refusal("Field 'title' is required", { index: 1, object: 'task' }); },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    const readsBefore = listReads(dataSource);
    await pickThree();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Bravo: Field 'title' is required");
    expect(alert).not.toHaveTextContent('Alpha');
    expect(alert).not.toHaveTextContent('Charlie');
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
    expect(listReads(dataSource)).toBe(readsBefore);
  });

  it.each([
    ['no failedOperation', undefined],
    ['an index outside the ops sent', { index: 7, object: 'task' }],
  ] as const)('control: a refusal with %s shows the server message alone (objectstack#35726)', async (_label, failedOperation) => {
    renderList({
      batch: async () => { throw refusal("Field 'title' is required", failedOperation); },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    await pickThree();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.trim()).toBe("Field 'title' is required");
  });

  it('master_detail with a catalog: the picker lists the catalog and a pick creates a row naming it', async () => {
    const { dataSource } = renderList({
      fields: {
        subject: { type: 'text', label: 'Subject' },
        lead: { type: 'master_detail', reference: 'lead', label: 'Lead' },
        product: { type: 'lookup', reference: 'product', label: 'Product', required: true },
        owner_id: { type: 'lookup', reference: 'sys_user', label: 'Owner' },
      },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    await pickThree();
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    expect(dataSource.find.mock.calls.some(([r]: [string]) => r === 'product')).toBe(true);
    expect(dataSource.batchTransaction.mock.calls[0][0]).toEqual([
      { object: 'task', action: 'create', data: { lead: 'L-1', product: 'c1' } },
      { object: 'task', action: 'create', data: { lead: 'L-1', product: 'c2' } },
      { object: 'task', action: 'create', data: { lead: 'L-1', product: 'c3' } },
    ]);
  });

  // objectstack#36659 — an account's 合同 tab: a contract is the account's
  // master_detail child whose one other required lookup is its primary
  // contact, scoped to the account by `dependsOn`, and a contract still needs
  // its value and dates. Read as a catalog, the picker listed every account's
  // contacts and a pick would have created a contract from a contact.
  const CONTRACT_FIELDS = {
    contract_number: { type: 'autonumber', label: 'Number', required: true },
    lead: { type: 'master_detail', reference: 'lead', label: 'Account', required: true },
    contact: { type: 'lookup', reference: 'contact', label: 'Primary Contact', required: true, dependsOn: ['lead'] },
    contract_value: { type: 'currency', label: 'Value', required: true },
    start_date: { type: 'date', label: 'Start', required: true },
  };

  it('a contract tab (required contact scoped by the account, value and dates to fill): 「+ 添加」 creates a contract directly, never a picker of contacts (objectstack#36659)', async () => {
    const onNew = vi.fn();
    const { dataSource } = renderList({ onNew, fields: CONTRACT_FIELDS });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
    expect(dataSource.find.mock.calls.some(([r]: [string]) => r === 'contact')).toBe(false);
  });

  it.each([
    ['dependsOn names a field of the row', { dependsOn: ['lead'] }],
    ['a lookupFilters comparand reads $record', { lookupFilters: [{ field: 'account', operator: 'eq', value: { $record: 'lead' } }] }],
  ] as const)('a required lookup whose candidates depend on the row is no catalog: %s (objectstack#36659)', (_label, scope) => {
    const fields = {
      lead: { type: 'master_detail', reference: 'lead', required: true },
      contact: { type: 'lookup', reference: 'contact', required: true, ...scope },
    };
    expect(derivedAddOf(fields, 'lead', 'task')).toBeUndefined();
  });

  it('a required lookup is no catalog while the child has another required field a pick leaves empty (objectstack#36659)', () => {
    const fields = {
      lead: { type: 'master_detail', reference: 'lead', required: true },
      product: { type: 'lookup', reference: 'product', required: true },
      contract_value: { type: 'currency', required: true },
    };
    expect(derivedAddOf(fields, 'lead', 'task')).toBeUndefined();
  });

  it('control: a line whose other required fields default, are read-only or computed keeps its catalog — and a static lookupFilters does not scope by the row (objectstack#36659)', () => {
    const fields = {
      line_number: { type: 'autonumber', required: true },
      lead: { type: 'master_detail', reference: 'lead', required: true },
      product: { type: 'lookup', reference: 'product', required: true, lookupFilters: [{ field: 'is_active', operator: 'eq', value: true }] },
      quantity: { type: 'number', required: true, defaultValue: 1 },
      stage: { type: 'select', required: true, options: [{ value: 'open', default: true }, { value: 'won' }] },
      list_price: { type: 'currency', required: true, readonly: true },
      total: { type: 'formula', required: true },
      owner_id: { type: 'lookup', reference: 'sys_user' },
    };
    expect(derivedAddOf(fields, 'lead', 'task')).toEqual({ picker: { object: 'product', limit: fields.product.lookupFilters }, linkField: 'product' });
  });

  it('a defaulted lookup still counts as a required one: beside a product it leaves no catalog (objectstack#45272)', () => {
    const lookup = (reference: string, over = {}) => ({ type: 'lookup', reference, required: true, ...over });
    const lead = { type: 'master_detail', reference: 'lead', required: true };
    expect(derivedAddOf({ lead, currency: lookup('currency', { defaultValue: 'usd' }) }, 'lead', 'task')).toBeUndefined();
    expect(derivedAddOf({ lead, product: lookup('product'), currency: lookup('currency', { defaultValue: 'usd' }) }, 'lead', 'task')).toBeUndefined();
    expect(derivedAddOf({ lead, product: lookup('product'), currency: lookup('currency') }, 'lead', 'task')).toBeUndefined();
    // control: the lone lookup with no default is the catalog
    expect(derivedAddOf({ lead, product: lookup('product') }, 'lead', 'task')).toEqual({ picker: { object: 'product' }, linkField: 'product' });
  });

  it('master_detail with no catalog: 「+ 添加」 creates a row directly', async () => {
    const onNew = vi.fn();
    renderList({
      onNew,
      fields: { subject: { type: 'text', label: 'Subject' }, lead: { type: 'master_detail', reference: 'lead', label: 'Lead' } },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
  });

  it('a data source with no transactional batch offers no picker: never a loop of single writes', async () => {
    const onNew = vi.fn();
    renderList({ onNew, batch: null });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
  });
});

describe('a stateful child is grouped by its status on the related tab (objectstack#35601)', () => {
  const STATEFUL = {
    subject: { type: 'text', label: 'Subject' },
    lead: { type: 'lookup', reference: 'lead', label: 'Lead' },
    status: {
      type: 'select',
      label: 'Status',
      options: [
        { value: 'todo', label: 'To Do' },
        { value: 'done', label: 'Done' },
        { value: 'doing', label: 'Doing' },
      ],
    },
    due_date: { type: 'date', label: 'Due', dueLike: true, settledWhen: "record.status == 'done'" },
  };
  const STATEFUL_ROWS = [
    { id: 's1', subject: 'Finished', lead: 'L-1', status: 'done' },
    { id: 's2', subject: 'Started', lead: 'L-1', status: 'doing' },
    { id: 's3', subject: 'Queued', lead: 'L-1', status: 'todo' },
  ];

  it('open groups first in option order, completed last, each collapsible', async () => {
    renderList({ fields: STATEFUL, rows: STATEFUL_ROWS });
    await waitFor(() => expect(screen.getByText('Finished')).toBeInTheDocument());
    const groups = Array.from(document.querySelectorAll('[data-related-status-group]'));
    expect(groups.map((g) => g.getAttribute('data-related-status-group'))).toEqual(['todo', 'doing', 'done']);
    expect(groups.map((g) => g.getAttribute('data-settled'))).toEqual(['false', 'false', 'true']);
    fireEvent.click(within(groups[2] as HTMLElement).getByRole('button', { expanded: true }));
    expect(screen.queryByText('Finished')).toBeNull();
    expect(screen.getByText('Queued')).toBeInTheDocument();
  });

  it('control: with no declared settled status there is nothing to tell open from done, so no groups', async () => {
    const { due_date: _drop, ...noDeadline } = STATEFUL;
    renderList({ fields: noDeadline, rows: STATEFUL_ROWS });
    await waitFor(() => expect(screen.getByText('Finished')).toBeInTheDocument());
    expect(document.querySelector('[data-related-status-groups]')).toBeNull();
  });
});

describe('the related tab no longer remembers the reader\'s header sort (objectstack#35601 → objectstack#35892)', () => {
  function store(initial: RecordPagePreference = {}) {
    const states: Record<string, RecordPagePreference> = { lead: initial };
    return {
      get: vi.fn((o: string) => states[o] ?? {}),
      update: vi.fn((o: string, patch: RecordPagePreference) => { states[o] = { ...states[o], ...patch }; }),
    };
  }

  it('a header click is not written to the record-page preference: it holds for this visit (objectstack#35892)', async () => {
    const preferences = store();
    render(
      <RecordPagePreferencesProvider value={preferences}>
        <RecordContextHarness>
          <RelatedListEnlargedContext.Provider value>
            <RelatedList
              title="Tasks"
              type="table"
              api="task"
              objectName="task"
              referenceField="lead"
              parentId="L-1"
              pageSize={25}
              columns={[{ field: 'subject', label: 'Subject' }]}
              dataSource={dataSourceFor() as never}
            />
          </RelatedListEnlargedContext.Provider>
        </RecordContextHarness>
      </RecordPagePreferencesProvider>,
    );
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    fireEvent.click(document.querySelector('[data-sort-header="subject"]')!);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(preferences.update).not.toHaveBeenCalled();
  });

  it('a sort an earlier version remembered is no longer read: the list reads in its declared order (objectstack#35892)', async () => {
    const preferences = store({ relatedLists: { 'task.lead': { sort: { field: 'subject', order: 'desc' } } } });
    const ds = dataSourceFor();
    render(
      <RecordPagePreferencesProvider value={preferences}>
        <RecordContextHarness>
          <RelatedListEnlargedContext.Provider value>
            <RelatedList
              title="Tasks"
              type="table"
              api="task"
              objectName="task"
              referenceField="lead"
              parentId="L-1"
              pageSize={25}
              columns={[{ field: 'subject', label: 'Subject' }]}
              dataSource={ds as never}
            />
          </RelatedListEnlargedContext.Provider>
        </RecordContextHarness>
      </RecordPagePreferencesProvider>,
    );
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    for (const [resource, params] of ds.find.mock.calls as Array<[string, any]>) {
      if (resource === 'task') expect(params?.$orderby).toBeUndefined();
    }
  });
});

/** The parent record page's context: the object the preference row belongs to. */
function RecordContextHarness({ children }: { children: React.ReactNode }) {
  return <RecordContextProvider objectName="lead" recordId="L-1" data={{ id: 'L-1' }}>{children}</RecordContextProvider>;
}

/**
 * objectstack#37251 — the add entry is named for what it does. Where it can
 * only create (a `master_detail` child with no catalog: no picker since
 * objectstack#36704) it reads 新建 / New and opens the create form, whose
 * parent the host fills in; where it opens a catalog it keeps 添加 / Add.
 */
describe('the add entry reads New where it creates, and the picker of a catalog reads Add (objectstack#37251)', () => {
  const MASTER_DETAIL_NO_CATALOG = {
    subject: { type: 'text', label: 'Subject' },
    lead: { type: 'master_detail', reference: 'lead', label: 'Lead', required: true },
  };

  it.each([
    ['en', 'New', 'Add'],
    ['zh-CN', '新建', '添加'],
  ] as const)('%s: a master_detail child with no picker reads %s and opens the create form', async (language, newLabel, addLabel) => {
    const onNew = vi.fn();
    renderList({ language, onNew, fields: MASTER_DETAIL_NO_CATALOG });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    expect(addButton()!.textContent?.trim()).toBe(newLabel);
    expect(addButton()!.textContent).not.toContain(addLabel);
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
  });

  it.each([
    ['en', 'Add', 'New'],
    ['zh-CN', '添加', '新建'],
  ] as const)('%s: a master_detail child with a catalog has %s in the ⋮, and %s is the button (objectstack#45272)', async (language, addLabel, newLabel) => {
    const onNew = vi.fn();
    renderList({
      language,
      onNew,
      fields: { ...MASTER_DETAIL_NO_CATALOG, product: { type: 'lookup', reference: 'product', label: 'Product', required: true } },
    });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    expect(addButton()!.textContent?.trim()).toBe(newLabel);
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
    expect(await openMenu()).toEqual([addLabel]);
    await userEvent.click(document.querySelector('[role="menuitem"][data-related-add]')!);
    expect(within(await screen.findByTestId('record-picker-dialog')).getByRole('heading')).toHaveTextContent(addLabel);
  });
});

describe('the tab offers no link the form would refuse, and a refused link says why in the reader\'s language (objectstack#40378)', () => {
  it.each([
    ['readonly', { readonly: true }],
    ['uiReadonly', { uiReadonly: true }],
  ] as const)('lookup marked %s: no picker; the entry is New, which opens the create form', async (_k, lock) => {
    const onNew = vi.fn();
    renderList({ onNew, fields: { ...TASK_FIELDS, lead: { type: 'lookup', reference: 'lead', label: 'Lead', ...lock } } });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    expect(addButton()?.textContent).toBe('New');
    expect(menuButton()).toBeNull();
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
  });

  it('control: the same lookup with no lock offers the picker, as Link existing', async () => {
    renderList();
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    expect(await openPicker()).toBeInTheDocument();
  });

  /** The refusal as the client SDK throws a `405` from `POST /batch`. */
  const RAW = "API operation 'bulk' is not allowed on object 'task'";
  const methodRefusal = (userMessage?: string) => Object.assign(new Error(RAW), {
    httpStatus: 405,
    code: 'OBJECT_API_METHOD_NOT_ALLOWED',
    details: { error: RAW, code: 'OBJECT_API_METHOD_NOT_ALLOWED', object: 'task', allowed: ['get', 'list', 'create', 'update', 'delete'] },
    ...(userMessage ? { userMessage } : {}),
  });

  it('zh-CN: the refusal reads as what could not be done and why, not the API sentence', async () => {
    const { dataSource } = renderList({ language: 'zh-CN', batch: async () => { throw methodRefusal(); } });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    await pickThree();
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(alert).toHaveTextContent('这里不能直接关联已有的'));
    expect(alert).toHaveTextContent('请联系管理员');
    expect(alert).not.toHaveTextContent('is not allowed');
    expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1);
  });

  it('en: the same refusal in English names the object, with any hint the app marked for the user after it', async () => {
    renderList({ language: 'en', batch: async () => { throw methodRefusal('Expenses are linked from the expense form.'); } });
    await waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
    await pickThree();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.trim()).toBe(
      'Existing task records cannot be linked here: the app does not allow this kind of change to task. '
      + 'Ask your administrator if you need it. Expenses are linked from the expense form.',
    );
  });
});

/**
 * objectstack#45922 — a child linked by a plain lookup: New is the tab's
 * button, and the less used ways to add a row, Link existing and Import, are
 * in the ⋮ beside it. objectstack#45272 gave a `master_detail` child with a
 * catalog the same header. An authored `add` and a child with no picker keep
 * flat buttons.
 */
describe('a plain-lookup tab: New is the button, Link existing and Import are in the ⋮ (objectstack#45922)', () => {
  const shown = () => waitFor(() => expect(screen.getByText('Send quote')).toBeInTheDocument());
  const buttons = () => Array.from(toolbar().querySelectorAll('button')).map((b) => b.getAttribute('aria-label') || b.textContent?.trim());

  it.each([
    ['en', 'New', ['Link existing', 'Import'], 'More for Tasks'],
    ['zh-CN', '新建', ['关联已有', '导入'], 'Tasks 的更多操作'],
  ] as const)('%s: %s creates a row directly; the ⋮ lists the rest', async (language, newLabel, items, menuName) => {
    const onNew = vi.fn();
    const onImport = vi.fn();
    renderList({ language, onNew, onImport });
    await shown();
    expect(buttons()).toEqual([newLabel, menuName]);
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
    expect(await openMenu()).toEqual(items);
    await userEvent.click(screen.getByTestId('related-list-import'));
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('Link existing opens the picker under its own name', async () => {
    renderList();
    await shown();
    const dialog = await openPicker();
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Link existing');
  });

  it('a reader who may link but not create: Link existing is the button, with no ⋮', async () => {
    renderList({ onNew: null });
    await shown();
    expect(buttons()).toEqual(['Link existing']);
    const dialog = await openPicker();
    expect(within(dialog).queryByTestId('record-picker-create-row')).toBeNull();
  });

  it('a reader who may create but not link: New alone, and a ⋮ only for Import', async () => {
    const { unmount } = renderList({ batch: null });
    await shown();
    expect(buttons()).toEqual(['New']);
    unmount();
    renderList({ batch: null, onImport: vi.fn() });
    await shown();
    expect(buttons()).toEqual(['New', 'More for Tasks']);
    expect(await openMenu()).toEqual(['Import']);
  });

  const LINE = {
    subject: { type: 'text', label: 'Subject' },
    lead: { type: 'master_detail', reference: 'lead', label: 'Lead' },
  };
  it.each([
    ['an authored add', { add: { picker: { object: 'task' }, label: 'Pick a task' } }, ['Import', 'Pick a task']],
    ['an authored junction add', { add: { picker: { object: 'product' }, linkField: 'product' } }, ['Import', 'Add']],
    ['a master_detail child with none', { fields: LINE }, ['Import', 'New']],
  ] as const)('control: %s keeps its flat buttons', async (_label, over, expected) => {
    renderList({ onImport: vi.fn(), ...(over as object) });
    await shown();
    expect(buttons()).toEqual(expected);
  });

  const CATALOG = { ...LINE, product: { type: 'lookup', reference: 'product', required: true } };
  it('a master_detail child with a catalog: New is the button, Add and Import are in the ⋮ (objectstack#45272)', async () => {
    renderList({ fields: CATALOG, onImport: vi.fn() });
    await shown();
    expect(buttons()).toEqual(['New', 'More for Tasks']);
    expect(await openMenu()).toEqual(['Add', 'Import']);
  });

  it('…and with no New offered, Add is the button (objectstack#45272)', async () => {
    renderList({ fields: CATALOG, onNew: null });
    await shown();
    expect(buttons()).toEqual(['Add']);
  });

  it('a required lookup with a default is no catalog: New alone, with no ⋮ (objectstack#45272)', async () => {
    const onNew = vi.fn();
    renderList({
      onNew,
      fields: {
        ...LINE,
        billing_cycle: { type: 'lookup', reference: 'billing_cycle', required: true, defaultValue: 'monthly' },
        payment_terms: { type: 'select', required: true, options: [{ value: 'net_30', default: true }, { value: 'net_60' }] },
      },
    });
    await shown();
    expect(buttons()).toEqual(['New']);
    fireEvent.click(addButton()!);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
  });
});
