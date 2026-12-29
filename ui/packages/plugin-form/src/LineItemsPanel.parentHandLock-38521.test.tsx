/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38521 — a record page's `record:line_items` panel under its
 * parent's whole-record hand lock (object-level `uiReadonlyWhen`), the rule the
 * edit form follows (`MasterDetailForm.parentHandLock-38249.test.tsx`).
 *
 * The panel sits on the parent's record page, whose record context carries the
 * parent row and its object definition. While the parent's predicate holds over
 * that row, a person adds, duplicates, removes, reorders and edits no line by
 * hand. A child field that declares a hand lock of its own (`uiReadonly: true`
 * or a `uiReadonlyWhen`) is judged by that declaration instead:
 * `uiReadonlyWhen: 'false'` keeps that one cell editable on a locked document.
 *
 * Measured through the REAL `LineItemsPanel` and `GridField`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();
afterEach(cleanup);

const PARENT = 'sales_order';
const CHILD = 'sales_order_line';
const LINE = { id: 'L1', order: 'SO1', qty: 3, note: 'gift wrap' };

const PARENT_SCHEMA = {
  name: PARENT,
  uiReadonlyWhen: "record.status == 'confirmed'",
  fields: { ref: { type: 'text', label: 'Ref' }, status: { type: 'text', label: 'Status' } },
};

/** The child's `userActions`, set by the cases on its create condition. */
let childUserActions: Record<string, unknown> | undefined;
afterEach(() => { childUserActions = undefined; });

const childSchema = (note: Record<string, unknown>) => ({
  name: CHILD,
  ...(childUserActions ? { userActions: childUserActions } : {}),
  fields: {
    order: { type: 'master_detail', reference: PARENT, label: 'Order' },
    qty: { type: 'number', label: 'Qty' },
    note: { type: 'text', label: 'Note', ...note },
  },
});

/** Untyped authored columns: each is hydrated from its child field. */
const PANEL = {
  childObject: CHILD,
  relationshipField: 'order',
  columns: [{ name: 'qty', label: 'Qty' }, { name: 'note', label: 'Note' }],
} as any;

function mount(
  status: string,
  note: Record<string, unknown> = {},
  parentSchema: unknown = PARENT_SCHEMA,
  opts: { rowLoaded?: boolean; panel?: Record<string, unknown> } = {},
) {
  const ds = {
    getObjectSchema: vi.fn(async (obj: string) => (obj === CHILD ? childSchema(note) : null)),
    find: vi.fn().mockResolvedValue({ data: [LINE] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <RecordContextProvider
        objectName={PARENT}
        recordId="SO1"
        data={opts.rowLoaded === false ? undefined : { id: 'SO1', ref: 'SO-1', status }}
        objectSchema={parentSchema}
        dataSource={ds as any}
      >
        <LineItemsPanel schema={{ ...PANEL, ...opts.panel }} />
      </RecordContextProvider>
    </SchemaRendererProvider>,
  );
  return ds;
}

const offered = () => ({
  add: screen.queryByTestId('line-items-add') !== null,
  duplicate: screen.queryAllByRole('button', { name: 'Duplicate row' }).length > 0,
  remove: screen.queryAllByRole('button', { name: 'Remove row' }).length > 0,
  reorder: screen.queryByTestId('line-items-drag-0') !== null,
});

/** Wait until the stored line is drawn over the hydrated (child-schema) columns. */
async function lineLoaded(ds: ReturnType<typeof mount>) {
  await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith(CHILD));
  await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
}

const qtyCell = () => screen.getByDisplayValue('3') as HTMLInputElement;
const noteCell = () => screen.getByDisplayValue('gift wrap') as HTMLInputElement;

describe("LineItemsPanel: the parent object's uiReadonlyWhen hand-locks the record page's lines (objectstack#38521)", () => {
  it('a locked parent offers no add, duplicate, remove or reorder of a line, and locks a line cell that declares no hand lock of its own', async () => {
    const ds = mount('confirmed');
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(true);
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it("a child field whose own uiReadonlyWhen is 'false' stays editable on a locked parent; its siblings stay locked", async () => {
    const ds = mount('confirmed', { uiReadonlyWhen: 'false' });
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it('a child field with uiReadonly: true stays locked on a locked parent (its own declaration locks it)', async () => {
    const ds = mount('confirmed', { uiReadonly: true });
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(true);
  });

  it('CONTROL: while the parent predicate does not hold, the lines are edited as before', async () => {
    const ds = mount('draft');
    await lineLoaded(ds);
    expect(qtyCell().disabled).toBe(false);
    expect(noteCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });

  it('a parent row the record context has not loaded yet locks the lines (the hand lock fails closed)', async () => {
    const ds = mount('draft', {}, PARENT_SCHEMA, { rowLoaded: false });
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it("CONTROL: a panel bound to another parent than the record context's is not judged by that record", async () => {
    const ds = mount('confirmed', {}, PARENT_SCHEMA, { panel: { parentObject: PARENT, parentId: 'SO2' } });
    await lineLoaded(ds);
    expect(qtyCell().disabled).toBe(false);
    expect(offered().add).toBe(true);
  });

  it('CONTROL: a parent object that declares no uiReadonlyWhen leaves the lines open', async () => {
    const { uiReadonlyWhen: _drop, ...plain } = PARENT_SCHEMA;
    const ds = mount('confirmed', {}, plain);
    await lineLoaded(ds);
    expect(qtyCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });
});

/**
 * objectstack#45599 — a new line is a child created under the parent, so the
 * child's `userActions.create.visibleWhen` is read against it, as New reads it.
 */
describe("LineItemsPanel: a new line reads the child's create.visibleWhen (objectstack#45599)", () => {
  const PLAIN = { name: PARENT, fields: PARENT_SCHEMA.fields };

  it.each([
    ['false for the parent: no Add and no Duplicate; the lines stay editable and removable', 'confirmed', {}, false],
    ['true for the parent: as before', 'draft', {}, true],
    ['the parent row is not loaded yet: judged as New judges it, closed', 'draft', { rowLoaded: false }, false],
    ["the page's record is not this panel's parent: as before", 'confirmed', { panel: { parentObject: PARENT, parentId: 'SO2' } }, true],
  ] as const)('%s', async (_label, status, opts, shown) => {
    childUserActions = { create: { visibleWhen: "record.status != 'confirmed'" } };
    const ds = mount(status, {}, PLAIN, opts);
    await lineLoaded(ds);
    await waitFor(() => expect(offered()).toEqual({ add: shown, duplicate: shown, remove: true, reorder: true }));
    expect(qtyCell().disabled).toBe(false);
  });
});
