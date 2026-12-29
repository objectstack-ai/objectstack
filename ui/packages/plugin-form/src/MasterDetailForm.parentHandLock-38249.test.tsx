/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38249 — a parent's whole-record hand lock (object-level
 * `uiReadonlyWhen`) covers its inline master-detail lines in the edit form.
 *
 * While the predicate holds over the parent record, a person adds,
 * duplicates, removes, reorders and edits no line by hand. A child field that
 * declares a hand lock of its own (`uiReadonly: true` or a `uiReadonlyWhen`)
 * is judged by that declaration instead, the same override the object level
 * reads (`effectiveUiReadonlyWhen`): `uiReadonlyWhen: 'false'` keeps that one
 * cell editable on a locked document. A create is not judged.
 *
 * Measured through the REAL `MasterDetailForm` and `GridField`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import React from 'react';

import { registerAllFields } from '@object-ui/fields';
import { MasterDetailForm } from './MasterDetailForm';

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

function makeDS(status: string, note: Record<string, unknown> = {}) {
  return {
    getObjectSchema: vi.fn(async (obj: string) =>
      obj === PARENT ? PARENT_SCHEMA : obj === CHILD ? childSchema(note) : null,
    ),
    findOne: vi.fn().mockResolvedValue({ id: 'SO1', ref: 'SO-1', status }),
    find: vi.fn().mockResolvedValue({ data: [LINE] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    batchTransaction: vi.fn().mockResolvedValue({ results: [] }),
  };
}

/** Untyped authored columns: the child schema is read and each column hydrated from its field. */
const DERIVED = [{ childObject: CHILD, relationshipField: 'order', columns: [{ name: 'qty', label: 'Qty' }, { name: 'note', label: 'Note' }] }];
/** A fully configured entry: typed columns and the FK, so its columns take nothing from the child's fields. */
const CONFIGURED = [{ childObject: CHILD, relationshipField: 'order', columns: [{ name: 'qty', label: 'Qty', type: 'number' }] }];

function mount(ds: ReturnType<typeof makeDS>, details = DERIVED, mode: 'edit' | 'create' = 'edit', fields = ['ref', 'status']) {
  return render(
    <MasterDetailForm
      schema={{
        objectName: PARENT,
        mode,
        ...(mode === 'edit' ? { recordId: 'SO1' } : {}),
        fields,
        details,
      } as any}
      dataSource={ds as any}
    />,
  );
}

const offered = () => ({
  add: screen.queryByTestId('line-items-add') !== null,
  duplicate: screen.queryAllByRole('button', { name: 'Duplicate row' }).length > 0,
  remove: screen.queryAllByRole('button', { name: 'Remove row' }).length > 0,
  reorder: screen.queryByTestId('line-items-drag-0') !== null,
});

/** Wait until the stored line is drawn and the header record has landed. */
async function lineLoaded(ds: ReturnType<typeof makeDS>) {
  await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
  await waitFor(() => expect(ds.findOne).toHaveBeenCalled());
  // A locked header field draws its read face, an open one its input.
  await waitFor(() => expect(screen.queryByDisplayValue('SO-1') ?? screen.queryByText('SO-1')).toBeTruthy());
}

const qtyCell = () => screen.getByDisplayValue('3') as HTMLInputElement;
const noteCell = () => screen.getByDisplayValue('gift wrap') as HTMLInputElement;

describe('MasterDetailForm: the parent object\'s uiReadonlyWhen hand-locks its inline lines (objectstack#38249)', () => {
  it('a locked parent offers no add, duplicate, remove or reorder of a line, and locks a line cell that declares no hand lock of its own', async () => {
    const ds = makeDS('confirmed');
    mount(ds);
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it("a child field whose own uiReadonlyWhen is 'false' stays editable on a locked parent; its siblings stay locked", async () => {
    const ds = makeDS('confirmed', { uiReadonlyWhen: 'false' });
    mount(ds);
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(false);
    expect(offered().add).toBe(false);
  });

  it('a child field with uiReadonly: true stays locked on a locked parent (its own declaration locks it)', async () => {
    const ds = makeDS('confirmed', { uiReadonly: true });
    mount(ds);
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(noteCell().disabled).toBe(true);
  });

  it('a fully configured entry (columns as authored) locks every line cell on a locked parent', async () => {
    const ds = makeDS('confirmed');
    mount(ds, CONFIGURED);
    await lineLoaded(ds);
    await waitFor(() => expect(qtyCell().disabled).toBe(true));
    expect(offered()).toEqual({ add: false, duplicate: false, remove: false, reorder: false });
  });

  it('CONTROL: while the parent predicate does not hold, the lines are edited as before', async () => {
    const ds = makeDS('draft');
    mount(ds);
    await lineLoaded(ds);
    expect(qtyCell().disabled).toBe(false);
    expect(noteCell().disabled).toBe(false);
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });

  it('CONTROL: a create form is not judged — lines are added on an object that carries the lock', async () => {
    const ds = makeDS('confirmed');
    mount(ds, DERIVED, 'create');
    await waitFor(() => expect(screen.getByTestId('line-items-add')).toBeTruthy());
  });
});

/**
 * objectstack#45599 — a new line is a child created under the parent, so the
 * child's `userActions.create.visibleWhen` is read against it, as New reads it.
 */
describe("MasterDetailForm: a new line reads the child's create.visibleWhen (objectstack#45599)", () => {
  const NOT_CONFIRMED = { create: { visibleWhen: "record.status != 'confirmed'" } };
  const plainDS = (status: string) => {
    const ds = makeDS(status);
    ds.getObjectSchema.mockImplementation(async (obj: string) =>
      (obj === PARENT ? { name: PARENT, fields: PARENT_SCHEMA.fields } : obj === CHILD ? childSchema({}) : null) as any);
    return ds;
  };

  it.each([
    ['derived columns', DERIVED],
    ['a fully configured entry', CONFIGURED],
  ] as const)('false for the parent, %s: no Add line and no Duplicate; the lines stay editable and removable', async (_label, details) => {
    childUserActions = NOT_CONFIRMED;
    const ds = plainDS('confirmed');
    mount(ds, details as typeof DERIVED);
    await lineLoaded(ds);
    await waitFor(() => expect(offered()).toEqual({ add: false, duplicate: false, remove: true, reorder: true }));
    expect(qtyCell().disabled).toBe(false);
  });

  it('true for the parent: as before', async () => {
    childUserActions = NOT_CONFIRMED;
    const ds = plainDS('draft');
    mount(ds);
    await lineLoaded(ds);
    await waitFor(() => expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true }));
  });

  it('the parent is read as it stands in the form', async () => {
    childUserActions = NOT_CONFIRMED;
    const ds = plainDS('draft');
    mount(ds);
    await lineLoaded(ds);
    await waitFor(() => expect(offered().add).toBe(true));
    fireEvent.change(screen.getByDisplayValue('draft'), { target: { value: 'confirmed' } });
    await waitFor(() => expect(offered().add).toBe(false));
    fireEvent.change(screen.getByDisplayValue('confirmed'), { target: { value: 'draft' } });
    await waitFor(() => expect(offered().add).toBe(true));
  });

  it.each([
    ['an empty date the form reads as empty text is still null, as it is stored', { approved_on: null }, true],
    ['a date the person just cleared is null too', { approved_on: '2026-12-01' }, false],
  ] as const)('%s', async (_label, stored, shownFirst) => {
    childUserActions = { create: { visibleWhen: 'record.approved_on == null' } };
    const ds = plainDS('draft');
    ds.findOne.mockResolvedValue({ id: 'SO1', ref: 'SO-1', status: 'draft', ...stored });
    ds.getObjectSchema.mockImplementation(async (obj: string) => (obj === PARENT
      ? { name: PARENT, fields: { ...PARENT_SCHEMA.fields, approved_on: { type: 'date', label: 'Approved' } } }
      : childSchema({})) as any);
    const { container } = mount(ds, DERIVED, 'edit', ['ref', 'status', 'approved_on']);
    await lineLoaded(ds);
    await waitFor(() => expect(offered().add).toBe(shownFirst));
    if (!shownFirst) {
      // The date's text is a draft until the person leaves the control.
      const date = container.querySelector('[name="approved_on"]')!;
      fireEvent.change(date, { target: { value: '' } });
      fireEvent.blur(date);
    }
    fireEvent.change(screen.getByDisplayValue('SO-1'), { target: { value: 'SO-1 b' } });
    await waitFor(() => expect(screen.getByDisplayValue('SO-1 b')).toBeTruthy());
    // The header's edit reaches the lines in a transition, so give it one commit to land.
    await act(async () => {});
    await waitFor(() => expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true }));
  });

  /** The edit form over a stored `extra` field, offering Add line by `visibleWhen`. */
  const mountWith = async (extra: Record<string, unknown>, stored: unknown, visibleWhen: string) => {
    childUserActions = { create: { visibleWhen } };
    const ds = plainDS('draft');
    ds.findOne.mockResolvedValue({ id: 'SO1', ref: 'SO-1', status: 'draft', extra: stored } as any);
    ds.getObjectSchema.mockImplementation(async (obj: string) => (obj === PARENT
      ? { name: PARENT, fields: { ...PARENT_SCHEMA.fields, extra: { label: 'Extra', ...extra } } }
      : childSchema({})) as any);
    const { container } = mount(ds, DERIVED, 'edit', ['ref', 'status', 'extra']);
    await lineLoaded(ds);
    await waitFor(() => expect(offered().add).toBe(true));
    const typeRef = async () => {
      fireEvent.change(screen.getByDisplayValue('SO-1'), { target: { value: 'SO-1 b' } });
      await act(async () => {});
      expect(screen.getByDisplayValue('SO-1 b')).toBeTruthy();
    };
    return { typeRef, control: () => container.querySelector('[name="extra"]') as HTMLInputElement };
  };

  it.each([
    ['a percent, drawn times 100', { type: 'percent' }, 0.1, 'record.extra <= 0.2'],
    ['a yes/no never set, drawn as unticked', { type: 'boolean' }, null, 'record.extra == null'],
    ['a date and time, drawn as local time', { type: 'datetime' }, '2026-12-01T08:00:30.000Z', "string(record.extra) == '2026-12-01T08:00:30.000Z'"],
  ] as const)('a field the person has not changed reads as it is stored: %s', async (_label, extra, stored, visibleWhen) => {
    const { typeRef } = await mountWith(extra, stored, visibleWhen);
    await typeRef();
    expect(offered()).toEqual({ add: true, duplicate: true, remove: true, reorder: true });
  });

  it('a yes/no ticked as the first change counts, and still does while another field is typed in', async () => {
    const { typeRef } = await mountWith({ type: 'boolean' }, false, 'record.extra != true');
    const tick = () => fireEvent.click(document.querySelector('[data-field="extra"]')!.querySelector('[role="switch"], [role="checkbox"]')!);
    tick();
    await waitFor(() => expect(offered().add).toBe(false));
    await typeRef();
    expect(offered().add).toBe(false);
    tick();
    await waitFor(() => expect(offered().add).toBe(true));
  });

  it('a changed percent reads as a save stores it', async () => {
    const { typeRef, control } = await mountWith({ type: 'percent' }, 0.1, 'record.extra <= 0.2');
    await typeRef();
    fireEvent.change(control(), { target: { value: '30' } });
    await waitFor(() => expect(offered().add).toBe(false));
    fireEvent.change(control(), { target: { value: '15' } });
    await waitFor(() => expect(offered().add).toBe(true));
  });

  it('the first field changed stays changed while another one is typed in', async () => {
    const { typeRef, control } = await mountWith({ type: 'percent' }, 0.1, 'record.extra <= 0.2');
    fireEvent.change(control(), { target: { value: '30' } });
    await typeRef();
    expect(offered().add).toBe(false);
  });

  it('a changed date and time reads as a save stores it', async () => {
    const { control } = await mountWith({ type: 'datetime' }, null, "record.extra == null || string(record.extra).endsWith('.000Z')");
    fireEvent.change(control(), { target: { value: '2026-12-02T09:15' } });
    await act(async () => {});
    expect(offered().add).toBe(true);
  });

  it('CONTROL: a create form has no parent record, so the condition is not judged', async () => {
    childUserActions = NOT_CONFIRMED;
    mount(plainDS('draft'), DERIVED, 'create');
    await waitFor(() => expect(screen.getByTestId('line-items-add')).toBeTruthy());
  });

  it('CONTROL: an object that closes create itself keeps its lines addable here, as before', async () => {
    childUserActions = { create: false };
    const ds = plainDS('draft');
    mount(ds);
    await lineLoaded(ds);
    expect(offered().add).toBe(true);
  });
});

/**
 * objectstack#45674 — the hand lock, the line rules and the totals read the
 * header as a save of the form stores it. A control draws a value its own way,
 * so typing in one header field must not change how another one is read.
 */
describe('MasterDetailForm: typing in one header field moves the lines by that field alone (objectstack#45674)', () => {
  const EXTRA = 'extra';
  const mountExtra = async (extra: Record<string, unknown>, stored: unknown, lock: string | undefined, details: unknown = DERIVED, schema: object = {}) => {
    const ds = makeDS('draft');
    ds.findOne.mockResolvedValue({ id: 'SO1', ref: 'SO-1', status: 'draft', [EXTRA]: stored } as any);
    ds.getObjectSchema.mockImplementation(async (obj: string) => (obj === PARENT
      ? { name: PARENT, ...(lock ? { uiReadonlyWhen: lock } : {}), fields: { ...PARENT_SCHEMA.fields, [EXTRA]: { label: 'Extra', ...extra } } }
      : childSchema({})) as any);
    const { container } = render(
      <MasterDetailForm
        schema={{ objectName: PARENT, mode: 'edit', recordId: 'SO1', fields: ['ref', 'status', EXTRA], details, ...schema } as any}
        dataSource={ds as any}
      />,
    );
    await lineLoaded(ds);
    const control = () => container.querySelector(`[name="${EXTRA}"]`) as HTMLInputElement;
    await waitFor(() => expect(control() ?? container.querySelector(`[data-field="${EXTRA}"]`)).toBeTruthy());
    const typeRef = async () => {
      fireEvent.change(screen.getByDisplayValue('SO-1'), { target: { value: 'SO-1 b' } });
      await act(async () => {});
      expect(screen.getByDisplayValue('SO-1 b')).toBeTruthy();
    };
    return { typeRef, control };
  };
  const OPEN = { add: true, duplicate: true, remove: true, reorder: true };
  const SHUT = { add: false, duplicate: false, remove: false, reorder: false };

  it.each([
    ['a percent, drawn times 100', { type: 'percent' }, 0.1, 'record.extra > 0.2'],
    ['a checkbox never set, drawn as unticked', { type: 'boolean' }, null, 'record.extra != null'],
    ['an empty date, drawn as empty text', { type: 'date' }, null, 'record.extra != null'],
  ] as const)('the hand lock and a line rule read %s as it is stored', async (_label, extra, stored, lock) => {
    const { typeRef } = await mountExtra(extra, stored, lock);
    expect(offered()).toEqual(OPEN);
    await typeRef();
    expect(offered()).toEqual(OPEN);
    cleanup();

    const ruled = [{ childObject: CHILD, relationshipField: 'order', columns: [{ name: 'qty', label: 'Qty', type: 'number', readonlyWhen: lock.replace('record.', 'parent.') }] }];
    const { typeRef: typeAgain } = await mountExtra(extra, stored, undefined, ruled);
    expect(qtyCell().disabled).toBe(false);
    await typeAgain();
    expect(qtyCell().disabled).toBe(false);
  });

  it('a changed percent moves the hand lock, at the scale a save stores', async () => {
    const { control } = await mountExtra({ type: 'percent' }, 0.1, 'record.extra > 0.2');
    fireEvent.change(control(), { target: { value: '30' } });
    await waitFor(() => expect(offered()).toEqual(SHUT));
  });

  it('a choice whose control is no text box is read too: another pick opens the lines', async () => {
    const ds = makeDS('draft');
    ds.findOne.mockResolvedValue({ id: 'SO1', ref: 'SO-1', status: 'draft', [EXTRA]: 'a' } as any);
    ds.getObjectSchema.mockImplementation(async (obj: string) => (obj === PARENT
      ? { name: PARENT, uiReadonlyWhen: "record.extra == 'a'", fields: { ...PARENT_SCHEMA.fields, [EXTRA]: { label: 'Extra', type: 'radio', uiReadonlyWhen: 'false', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] } } }
      : childSchema({})) as any);
    mount(ds, DERIVED, 'edit', ['ref', 'status', EXTRA]);
    await lineLoaded(ds);
    await waitFor(() => expect(offered()).toEqual(SHUT));
    fireEvent.click(await screen.findByRole('radio', { name: 'B' }));
    await waitFor(() => expect(offered()).toEqual(OPEN));
  });

  it('a header field nobody filled on a new document reads as empty from the first paint', async () => {
    const ds = makeDS('draft');
    ds.getObjectSchema.mockImplementation(async (obj: string) => (obj === PARENT
      ? { name: PARENT, fields: { ...PARENT_SCHEMA.fields, ref: { type: 'text', label: 'Ref', required: true }, [EXTRA]: { label: 'Extra', type: 'text' } } }
      : childSchema({})) as any);
    const { container } = mount(ds, [{ childObject: CHILD, relationshipField: 'order', initialRows: 1, columns: [{ name: 'qty', label: 'Qty', type: 'number', requiredWhen: "parent.extra != 'EU'" }] }] as any, 'create', ['ref', 'status', EXTRA]);
    await waitFor(() => expect(container.querySelector('[data-cell="0-0"]')).toBeTruthy());
    const flagged = () => container.querySelector('[data-cell="0-0"]')!.getAttribute('aria-invalid');
    // Refused on the empty reference: a new line's empty cells are judged from here on.
    fireEvent.click(screen.getByTestId('md-form-submit'));
    fireEvent.change(container.querySelector('[data-cell="0-0"]')!, { target: { value: '1' } });
    fireEvent.change(container.querySelector('[data-cell="0-0"]')!, { target: { value: '' } });
    await waitFor(() => expect(flagged()).toBe('true'));
    fireEvent.change(container.querySelector(`[name="${EXTRA}"]`)!, { target: { value: 'EU' } });
    await waitFor(() => expect(flagged()).toBeNull());
  });

  describe('the document totals', () => {
    const taxed = [{ childObject: CHILD, relationshipField: 'order', columns: [{ name: 'qty', label: 'Qty', type: 'number' }], amountField: 'qty' }];
    const totals = () => ['md-tax', 'md-grand-total'].map((id) => screen.getByTestId(id).textContent);

    it.each([
      ['a fraction', { type: 'percent' }, 0.1],
      ['a whole number (max over 1)', { type: 'percent', max: 100 }, 10],
      ['a plain number', { type: 'number' }, 10],
    ] as const)('a stored tax rate of 10%% as %s gives the same tax before and after typing elsewhere, and a new rate moves it', async (_label, extra, stored) => {
      const { typeRef, control } = await mountExtra(extra, stored, undefined, taxed, { taxRateField: EXTRA });
      await waitFor(() => expect(totals()).toEqual(['0.30', '3.30']));
      expect(screen.getByTestId('md-totals').textContent).toContain('10%');
      await typeRef();
      expect(totals()).toEqual(['0.30', '3.30']);
      fireEvent.change(control(), { target: { value: '20' } });
      await waitFor(() => expect(totals()).toEqual(['0.60', '3.60']));
    });
  });
});
