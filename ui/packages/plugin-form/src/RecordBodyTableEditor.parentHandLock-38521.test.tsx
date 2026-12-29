/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38521 — the record page's body-table editor (its edit state)
 * under the parent's whole-record hand lock (object-level `uiReadonlyWhen`),
 * the rule the edit form follows (`MasterDetailForm.parentHandLock-38249.test.tsx`).
 *
 * The record page keeps Edit live on a locked document when a header field or
 * a child field owns a hand lock that can still open (objectstack#38249), so
 * the edit state opens and draws this editor. While the parent's predicate
 * holds over the record, a person adds, duplicates, removes, reorders and edits
 * no line by hand; a child field that declares a hand lock of its own
 * (`uiReadonly: true` or a `uiReadonlyWhen`) is judged by that declaration:
 * `uiReadonlyWhen: 'false'` keeps that one cell editable.
 *
 * Measured through the REAL `RecordBodyTableEditor` and `GridField`.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
afterEach(() => cleanup());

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

function mount(status: string, note: Record<string, unknown> = {}, parentSchema: unknown = PARENT_SCHEMA) {
  const ds = {
    getObjectSchema: vi.fn(async (obj: string) => (obj === CHILD ? childSchema(note) : null)),
    find: vi.fn(async () => ({ data: [LINE] })),
    onMutation: () => () => {},
  };
  const session: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };
  render(
    <RecordContextProvider
      objectName={PARENT}
      recordId="SO1"
      data={{ id: 'SO1', ref: 'SO-1', status }}
      objectSchema={parentSchema}
      dataSource={ds as never}
    >
      <RecordEditSessionContext.Provider value={session}>
        <RecordBodyTableEditor objectName={CHILD} relationshipField="order" />
      </RecordEditSessionContext.Provider>
    </RecordContextProvider>,
  );
  return ds;
}

const offered = () => ({
  add: screen.queryByTestId('line-items-add') !== null,
  duplicate: screen.queryAllByRole('button', { name: 'Duplicate row' }).length > 0,
  remove: screen.queryAllByRole('button', { name: 'Remove row' }).length > 0,
  reorder: screen.queryByTestId('line-items-drag-0') !== null,
});

const qtyCell = () => screen.getByDisplayValue('3') as HTMLInputElement;
const noteCell = () => screen.getByDisplayValue('gift wrap') as HTMLInputElement;
/** Whether an input a person can type in holds the note. */
const noteOpen = () => {
  const input = screen.queryByDisplayValue('gift wrap') as HTMLInputElement | null;
  return input !== null && !input.disabled;
};
const lineLoaded = () => waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());

describe("RecordBodyTableEditor: the parent object's uiReadonlyWhen hand-locks the edit state's lines (objectstack#38521)", () => {
  it('a locked parent offers no add, duplicate, remove or reorder of a line, and locks a line cell that declares no hand lock of its own', async () => {
    mount('confirmed');
    await lineLoaded();
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(true);
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it("a child field whose own uiReadonlyWhen is 'false' stays editable on a locked parent; its siblings stay locked", async () => {
    mount('confirmed', { uiReadonlyWhen: 'false' });
    await lineLoaded();
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it('a child field with uiReadonly: true stays locked on a locked parent (its own declaration locks it)', async () => {
    mount('confirmed', { uiReadonly: true });
    await lineLoaded();
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    // The derived columns never list a `uiReadonly: true` child field
    // (`deriveInlineGridColumns`), so the note is drawn in no input at all.
    expect(noteOpen()).toBe(false);
  });

  it('CONTROL: while the parent predicate does not hold, the lines are edited as before', async () => {
    mount('draft');
    await lineLoaded();
    expect(qtyCell().disabled).toBe(false);
    expect(noteCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });

  it('CONTROL: a parent object that declares no uiReadonlyWhen leaves the lines open', async () => {
    const { uiReadonlyWhen: _drop, ...plain } = PARENT_SCHEMA;
    mount('confirmed', {}, plain);
    await lineLoaded();
    expect(qtyCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });
});

/**
 * objectstack#45599 — a new line is a child created under the parent, so the
 * child's `userActions.create.visibleWhen` is read against it, as New reads it.
 */
describe("RecordBodyTableEditor: a new line reads the child's create.visibleWhen (objectstack#45599)", () => {
  const PLAIN = { name: PARENT, fields: PARENT_SCHEMA.fields };

  it.each([
    ['false for the parent: no Add and no Duplicate; the lines stay editable and removable', 'confirmed', false],
    ['true for the parent: as before', 'draft', true],
  ] as const)('%s', async (_label, status, shown) => {
    childUserActions = { create: { visibleWhen: "record.status != 'confirmed'" } };
    mount(status, {}, PLAIN);
    await lineLoaded();
    expect(offered()).toEqual({ add: shown, duplicate: shown, remove: true, reorder: true });
    expect(qtyCell().disabled).toBe(false);
  });
});
