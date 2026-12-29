/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42946 — the supported layout for an object that wants its lines
 * on the record page AND Edit in the record form dialog: a slotted record page
 * whose `details` slot puts the lines' `record:related_list` inside a
 * `page:section`. The page draws the lines below the header fields, the
 * header's Edit opens the record form dialog (the host's `onEdit`), and the
 * dialog draws the line grid because a field group of the parent names the
 * child (`fieldGroups[].relatedList`, the dialog's only source of child
 * collections). One Save in the dialog writes the header and the lines in one
 * `batchTransaction`.
 *
 * It rests on `relatedListIdsIn` reading the direct children of the Details
 * tab only (`recordPageColumns.ts`): a wrapped table is not a body table, so
 * the page has none and Edit is the dialog. CONTROL: the same slotted page with
 * the table as a direct child of the slot draws a body table, so Edit enters
 * the page's own edit state in place and never calls `onEdit`.
 *
 * The dialog is the real `ModalForm`, opened by the same props the console's
 * global record form hands it (`resolveRecordFormModalLayout`,
 * `recordFormFieldNames`), over objects composed by the real
 * `attachInlineSubforms`, as `MetadataProvider` serves them.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import '@testing-library/jest-dom';
// The permission evaluator the view loads on first use, paid at collection, not in a case's clock.
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { RelatedCountStore } from '@object-ui/components';
import { ModalForm } from '@object-ui/plugin-form';
import { MetadataCtx } from '@object-ui/react';
import { NavigationProvider } from '../context/NavigationContext';
import { attachInlineSubforms } from '../providers/MetadataProvider';
import { recordFormFieldNames } from '../utils/recordFormFields';
import { resolveRecordFormModalLayout } from '../utils/recordFormNavigation';
import { RecordDetailView } from './RecordDetailView';

const PARENT = 'wl_order';
const CHILD = 'wl_line';
const RECORD_ID = 'o-1';
const LINES_ID = `${CHILD}.order`;

const OBJECTS = attachInlineSubforms([
  {
    name: PARENT,
    label: 'Order',
    pluralLabel: 'Orders',
    fields: {
      id: { type: 'text', label: 'Id', group: 'basic' },
      name: { type: 'text', label: 'Name', group: 'basic' },
      summary: { type: 'text', label: 'Summary', group: 'basic' },
    },
    // The field group that names the child: the dialog's line grid comes from here.
    fieldGroups: [
      { key: 'basic', label: 'Basic' },
      { key: 'lines', label: 'Lines', relatedList: CHILD },
    ],
  },
  {
    name: CHILD,
    label: 'Line',
    pluralLabel: 'Lines',
    fields: {
      id: { type: 'text', label: 'Id' },
      product: { type: 'text', label: 'Product' },
      quantity: { type: 'number', label: 'Quantity' },
      order: { type: 'master_detail', reference: PARENT, label: 'Order' },
    },
  },
]);
const ORDER_DEF = OBJECTS.find((o: any) => o.name === PARENT);

const LINES_TABLE = {
  type: 'record:related_list',
  properties: { objectName: CHILD, relationshipField: 'order', title: 'Lines' },
};
const HEADER_FIELDS = { type: 'record:details', properties: { sections: [{ group: 'basic' }] } };

/** The slotted page whose `details` slot draws the header fields, then the lines. */
function slottedPage(wrapped: boolean) {
  return {
    name: `${PARENT}_page`,
    type: 'record',
    object: PARENT,
    kind: 'slotted',
    isDefault: true,
    regions: [],
    slots: {
      details: [
        HEADER_FIELDS,
        wrapped ? { type: 'page:section', properties: { children: [LINES_TABLE] } } : LINES_TABLE,
      ],
    },
  };
}

const ROWS = [
  { id: 'l1', product: 'Anvil', quantity: 1, order: RECORD_ID },
  { id: 'l2', product: 'Bolt', quantity: 2, order: RECORD_ID },
];

/**
 * The record page under an app route, with a host whose `onEdit` opens the
 * record form dialog the way the console's global record form does.
 */
function renderPage({ wrapped }: { wrapped: boolean }) {
  const pages = [slottedPage(wrapped)];
  const metadata = {
    objects: OBJECTS, pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => pages, getItem: async () => null, getItemsByType: () => pages,
  } as never;
  const dataSource = {
    find: vi.fn(async (o: string) => {
      const data = o === CHILD ? ROWS.map((r) => ({ ...r })) : [];
      return { data, total: data.length };
    }),
    findOne: vi.fn(async (_o: string, id: string) => ({ id, name: 'Order one', summary: 'First' })),
    create: vi.fn(async (_o: string, row: unknown) => row),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async (o: string) => OBJECTS.find((d: any) => d.name === o) ?? null),
    batchTransaction: vi.fn(async (ops: unknown[]) => ({ results: ops.map(() => ({})) })),
  };
  const onEdit = vi.fn();

  function Host() {
    const [editing, setEditing] = React.useState<string | null>(null);
    const handleEdit = React.useCallback((record: { id: string }, objectName?: string) => {
      onEdit(record, objectName);
      setEditing(record.id);
    }, []);
    return (
      <>
        <RecordDetailView dataSource={dataSource as never} objects={OBJECTS} onEdit={handleEdit} />
        {editing && (
          <ModalForm
            schema={{
              type: 'object-form',
              formType: 'modal',
              objectName: PARENT,
              mode: 'edit',
              recordId: editing,
              ...resolveRecordFormModalLayout(ORDER_DEF, 'auto'),
              title: 'Edit Order',
              open: true,
              onOpenChange: (open: boolean) => { if (!open) setEditing(null); },
              fields: recordFormFieldNames(ORDER_DEF.fields, 'edit'),
              submitText: 'Update',
            } as never}
            dataSource={dataSource as never}
          />
        )}
      </>
    );
  }

  const view = render(
    <MemoryRouter initialEntries={[`/apps/demo/${PARENT}/record/${RECORD_ID}`]}>
      <MetadataCtx.Provider value={metadata}>
        <NavigationProvider>
          <Routes>
            <Route path="/apps/:appName/:objectName/record/:recordId" element={<Host />} />
          </Routes>
        </NavigationProvider>
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  return { ...view, dataSource, onEdit };
}

const headerButton = (label: string) =>
  (Array.from(document.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined) ?? null;
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const lineGrid = () => (dialog()?.querySelector('[data-testid="md-collection"]') as HTMLElement | null | undefined) ?? null;
const inputsOf = (scope: HTMLElement, label: string) =>
  Array.from(scope.querySelectorAll(`input[aria-label="${label}"]`)) as HTMLInputElement[];

/** Wait until the page draws the header fields and the lines, and Edit is on. */
async function pageReady(container: HTMLElement) {
  await waitFor(() => expect(container.textContent).toContain('Order one'), { timeout: 5000 });
  await waitFor(() => expect(container.textContent).toContain('Anvil'), { timeout: 5000 });
  await waitFor(() => {
    const edit = headerButton('Edit');
    expect(edit).not.toBeNull();
    expect(edit!.disabled).toBe(false);
  }, { timeout: 5000 });
}

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  RelatedCountStore._reset();
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 1440, bottom: 800, width: 1440, height: 800, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a record page whose lines sit in a page:section opens Edit in the dialog (objectstack#42946)', () => {
  it('Edit opens the record form dialog, the dialog draws the line grid, and one Save writes the header and the lines', async () => {
    const { container, dataSource, onEdit } = renderPage({ wrapped: true });
    await pageReady(container);
    // The lines are drawn on the page, in the details column below the header
    // fields, and are not a body table.
    const details = container.querySelector('[data-record-column="details"]') as HTMLElement;
    expect(details).not.toBeNull();
    expect(details.textContent).toContain('Summary');
    expect(details.textContent).toContain('Anvil');
    expect(container.querySelector(`[data-body-table-editor="${LINES_ID}"]`)).toBeNull();
    // They look as the dialog draws them all the same: no card, one frame round
    // the table (objectstack#46172).
    const lines = details.querySelector('[data-related-list-head]')!.parentElement!;
    expect(lines).toHaveClass('border-0');
    expect(lines.querySelector('[data-body-table-overflow]')).toHaveClass('border', 'rounded-lg');

    fireEvent.click(headerButton('Edit')!);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith({ id: RECORD_ID }, PARENT);
    // The page did not enter its own edit state.
    expect(container.querySelector('[data-record-edit-state]')).toBeNull();

    // The dialog draws the line grid with the record's lines.
    await waitFor(() => expect(lineGrid()).not.toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(inputsOf(lineGrid()!, 'Quantity').map((i) => i.value)).toEqual(['1', '2']), { timeout: 5000 });
    const summary = await waitFor(() => {
      const el = dialog()!.querySelector('input[name="summary"]') as HTMLInputElement | null;
      expect(el?.value).toBe('First');
      return el!;
    }, { timeout: 5000 });

    fireEvent.change(summary, { target: { value: 'Second' } });
    fireEvent.change(inputsOf(lineGrid()!, 'Quantity')[0], { target: { value: '5' } });
    const save = Array.from(dialog()!.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === 'Update') as HTMLButtonElement;
    expect(save).toBeTruthy();
    fireEvent.click(save);

    // One Save: one batch, carrying the header and the changed line.
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const ops = dataSource.batchTransaction.mock.calls[0][0] as Array<Record<string, any>>;
    const header = ops.find((op) => op.objectName === PARENT || op.object === PARENT);
    const line = ops.find((op) => (op.objectName === CHILD || op.object === CHILD) && JSON.stringify(op).includes('l1'));
    expect(header, JSON.stringify(ops)).toBeTruthy();
    expect(JSON.stringify(header)).toContain('Second');
    expect(line, JSON.stringify(ops)).toBeTruthy();
    expect(JSON.stringify(line)).toContain('5');
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('CONTROL: the same page with the table a direct child of the slot edits in place, with no dialog', async () => {
    const { container, onEdit } = renderPage({ wrapped: false });
    await pageReady(container);

    fireEvent.click(headerButton('Edit')!);
    await waitFor(() => expect(container.querySelector(`[data-body-table-editor="${LINES_ID}"]`)).not.toBeNull(), { timeout: 5000 });
    expect(onEdit).not.toHaveBeenCalled();
    expect(lineGrid()).toBeNull();
  });
});
