/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#44210 — a page's create form with child rows cleared itself after
 * a save, header and rows, beside a live Create button: when its header requires
 * no field, a press on the cleared form stored a record of the defaults alone.
 * It now follows the other layouts (objectstack#43805, objectstack#43891): that
 * press writes nothing, and a line names the new record and links to it, until
 * the user starts the next entry in the header or in the rows.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { toastSuccess, toastInfo } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastInfo: vi.fn() }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, toast: { ...actual.toast, success: toastSuccess, error: vi.fn(), info: toastInfo } };
});

import { RelatedRecordActionsProvider } from '@object-ui/react';
import { registerAllFields, preloadGridField } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';
import { MasterDetailForm } from './MasterDetailForm';

registerAllFields();
// The grid's body is a lazy chunk: loaded here, outside any test's clock.
await preloadGridField();

// No header field is required: a header with one stops the empty press itself.
const ticket = {
  name: 'ticket',
  label: 'Ticket',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    place: { type: 'text', label: 'Place', defaultValue: 'Lobby' },
  },
};
const ticketLine = {
  name: 'ticket_line',
  fields: {
    note: { type: 'text', label: 'Note' },
    kind: { type: 'text', label: 'Kind', defaultValue: 'Repair' },
    ticket: { type: 'master_detail', label: 'Ticket', reference: 'ticket' },
  },
};
const sections = [
  { name: 'one', label: 'One', fields: ['name'] },
  { name: 'two', label: 'Two', fields: ['place'] },
];
const detail = {
  childObject: 'ticket_line',
  relationshipField: 'ticket',
  columns: [{ name: 'note', label: 'Note', type: 'text' }, { name: 'kind', label: 'Kind', type: 'text' }],
};

const openRecord = vi.fn();
const HOST = {
  resolve: () => ({}),
  recordHref: (object: string, id: string | number) => `/_console/apps/fm/${object}/record/${id}`,
  openRecord,
};

interface Op { object: string; action: string; data?: Record<string, unknown> }

function source() {
  let n = 0;
  return {
    getObjectSchema: vi.fn(async (object: string) => (object === 'ticket_line' ? ticketLine : ticket)),
    create: vi.fn(),
    update: vi.fn(),
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: 't1', name: 'Stored', place: 'Roof' })),
    batchTransaction: vi.fn(async (ops: Op[]): Promise<any> => {
      n += 1;
      return { results: ops.map((op, i) => ({ id: i === 0 ? `r${n}` : `r${n}-${i}`, ...op.data })) };
    }),
  };
}
type Source = ReturnType<typeof source>;

/** The form as `ObjectForm` routes it; the last case mounts the page block's own door. */
function mount(schema: Record<string, unknown> = {}, entry: Record<string, unknown> = {}, ds: Source = source()) {
  const { container } = render(
    <RelatedRecordActionsProvider value={HOST as any}>
      <ObjectForm
        schema={{
          type: 'object-form', objectName: 'ticket', mode: 'create', sections, ...schema, subforms: [{ ...detail, ...entry }],
        } as any}
        dataSource={ds as any}
      />
    </RelatedRecordActionsProvider>,
  );
  return { ds, container };
}

const input = (root: ParentNode, name: string) => root.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const cell = (root: ParentNode, row: number, col = 0) => root.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement;
const line = () => screen.queryByTestId('created-record-line');
const save = () => screen.getByTestId('md-form-submit') as HTMLButtonElement;
/** A press as a user makes it: the pointer lands on the control first. */
const press = (el: Element) => {
  fireEvent.pointerDown(el);
  fireEvent.click(el);
};
const type = (el: HTMLInputElement, value: string) => {
  fireEvent.keyDown(el, { key: value.slice(0, 1) });
  fireEvent.change(el, { target: { value } });
};
const ready = async (root: ParentNode) => {
  await waitFor(() => expect(input(root, 'name')).toBeTruthy());
  await waitFor(() => expect(save().disabled).toBe(false));
};
const addLine = async (root: ParentNode, row: number, note?: string) => {
  press(await screen.findByTestId('line-items-add'));
  await waitFor(() => expect(cell(root, row)).toBeTruthy());
  if (note !== undefined) type(cell(root, row), note);
};
/** The header's own submit has run its course, and the button is Create again. */
const idle = () => waitFor(() => {
  expect(save().disabled).toBe(false);
  expect(save().textContent).toBe('Create');
});
const opsOf = (ds: Source, call: number) => ds.batchTransaction.mock.calls[call][0];

/** Fill the header and one line, press Create once, and wait for the line. */
async function saveOne(root: ParentNode, name = 'Third floor AC leaks') {
  await ready(root);
  type(input(root, 'name'), name);
  await addLine(root, 0, 'Drip tray is full');
  press(save());
  await waitFor(() => expect(line()).toBeTruthy());
  await ready(root);
}

/** Press Create on the form as it stands and let the deferred submit finish. */
async function pressAndSettle(root: HTMLElement) {
  const submitted = vi.fn();
  root.addEventListener('submit', submitted, true);
  press(save());
  await waitFor(() => expect(submitted).toHaveBeenCalled());
  await act(async () => {});
  await idle();
}

beforeEach(() => {
  toastSuccess.mockClear();
  toastInfo.mockClear();
  openRecord.mockClear();
});

const HEADERS = [
  { header: 'flat', shape: {} },
  { header: 'tabbed', shape: { formType: 'tabbed' } },
];

describe.each(HEADERS)('a page\'s create form with child rows, $header header (objectstack#44210)', ({ shape }) => {
  it('a press on the cleared, untouched form writes nothing and leaves Create ready', async () => {
    const { ds, container } = mount(shape);
    await saveOne(container);
    expect(input(container, 'name').value).toBe('');
    expect(cell(container, 0)).toBeNull();

    await pressAndSettle(container);
    await pressAndSettle(container);
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
    expect(ds.create).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(line()).toBeTruthy();
    // A line added next is not flagged as if a save had been tried on it.
    await addLine(container, 0);
    expect(container.querySelector('[data-testid^="line-items-invalid-"]')).toBeNull();
  });

  it('one line names the new record and links to it, in place of the toast', async () => {
    const { container } = mount(shape);
    await saveOne(container);
    expect(screen.getAllByTestId('created-record-line')).toHaveLength(1);
    expect(line()!.textContent).toContain('Created “Third floor AC leaks”.');
    expect(document.activeElement).toBe(line());
    expect(toastSuccess).not.toHaveBeenCalled();
    const link = within(line()!).getByRole('link', { name: 'View' });
    expect(link.getAttribute('href')).toBe('/_console/apps/fm/ticket/record/r1');
    fireEvent.click(link);
    expect(openRecord).toHaveBeenCalledWith('ticket', 'r1');
  });

  it('a change in the header alone starts the next entry, and it saves with the defaults', async () => {
    const { ds, container } = mount(shape);
    await saveOne(container);
    type(input(container, 'name'), 'Second');
    await waitFor(() => expect(line()).toBeNull());
    press(save());
    await waitFor(() => expect(line()?.textContent).toContain('Created “Second”.'));
    expect(ds.batchTransaction).toHaveBeenCalledTimes(2);
    expect(opsOf(ds, 1)).toEqual([
      expect.objectContaining({ object: 'ticket', data: expect.objectContaining({ name: 'Second', place: 'Lobby' }) }),
    ]);
  });

  it('a row alone starts the next entry, and it saves', async () => {
    const { ds, container } = mount(shape);
    await saveOne(container);
    await addLine(container, 0, 'Light is out');
    expect(line()).toBeNull();
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(2));
    expect(opsOf(ds, 1).slice(1)).toEqual([
      expect.objectContaining({ object: 'ticket_line', data: expect.objectContaining({ note: 'Light is out' }) }),
    ]);
    await waitFor(() => expect(line()).toBeTruthy());
  });

  it('a double click, and one more press after the save, write one batch', async () => {
    const { ds, container } = mount(shape);
    await ready(container);
    type(input(container, 'name'), 'Alpha');
    press(save());
    press(save());
    await waitFor(() => expect(line()).toBeTruthy());
    await ready(container);
    await pressAndSettle(container);
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
  });

  it('a refused save keeps header and rows, and the next press saves them', async () => {
    const { ds, container } = mount(shape);
    ds.batchTransaction.mockImplementationOnce(async () => { throw new Error('No'); });
    await ready(container);
    type(input(container, 'name'), 'Alpha');
    await addLine(container, 0, 'Drip tray is full');
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(1));
    await idle();
    expect(input(container, 'name').value).toBe('Alpha');
    expect(cell(container, 0).value).toBe('Drip tray is full');
    expect(line()).toBeNull();

    press(save());
    await waitFor(() => expect(line()).toBeTruthy());
    expect(ds.batchTransaction).toHaveBeenCalledTimes(2);
    expect(opsOf(ds, 1)).toHaveLength(2);
  });

  it('a host with onSuccess owns what follows: no line, and the cleared form saves as before', async () => {
    const onSuccess = vi.fn();
    const { ds, container } = mount({ ...shape, onSuccess });
    await ready(container);
    type(input(container, 'name'), 'Alpha');
    press(save());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    await ready(container);
    expect(line()).toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(2));
  });

  it('an edit form keeps its values and its toast, with no line', async () => {
    const { ds, container } = mount({ ...shape, mode: 'edit', recordId: 't1' });
    await waitFor(() => expect(input(container, 'name')?.value).toBe('Stored'));
    type(input(container, 'name'), 'Renamed');
    press(save());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Saved', expect.anything()));
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
    expect(input(container, 'name').value).toBe('Renamed');
    expect(line()).toBeNull();
  });
});

describe('which rows start the next entry (objectstack#44210)', () => {
  it('the lines a collection starts with do not; editing or removing one does', async () => {
    const { ds, container } = mount({}, { initialRows: 2 });
    await ready(container);
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('Repair'));
    type(input(container, 'name'), 'Alpha');
    press(save());
    await waitFor(() => expect(line()).toBeTruthy());
    // The notice about rows that were not saved stays beside the line.
    expect(toastInfo).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('Repair'));
    await ready(container);
    await pressAndSettle(container);
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
    expect(toastInfo).toHaveBeenCalledTimes(1);
    expect(line()).toBeTruthy();

    press(screen.getAllByRole('button', { name: /remove/i })[0]);
    await waitFor(() => expect(line()).toBeNull());
    type(cell(container, 0), 'Kept');
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(2));
    expect(opsOf(ds, 1)).toHaveLength(2);
  });

  it('a row\'s own editor does, and its applied line is saved', async () => {
    const { ds, container } = mount({}, { inlineMode: 'form', formFields: ['note', 'kind'] });
    await ready(container);
    type(input(container, 'name'), 'Alpha');
    press(save());
    await waitFor(() => expect(line()).toBeTruthy());
    await ready(container);

    press(await screen.findByTestId('line-items-add'));
    const editor = await screen.findByTestId('md-row-form');
    expect(line()).toBeNull();
    await waitFor(() => expect(input(editor, 'note')).toBeTruthy());
    type(input(editor, 'note'), 'From the editor');
    press(within(editor).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(2));
    expect(opsOf(ds, 1).slice(1)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ note: 'From the editor' }) }),
    ]);
  });
});

describe.each(HEADERS)('a value the cleared form writes by itself, $header header (objectstack#44210)', ({ shape }) => {
  // `slug` follows the default of `name` again after the clear, which makes the
  // header differ from the values it opened with; the seeded line is priced.
  const suggesting = {
    ...ticket,
    fields: {
      name: { type: 'text', label: 'Name', defaultValue: 'New item' },
      slug: { type: 'text', label: 'Slug', suggestFrom: { field: 'name', transform: 'slugify' } },
      place: { type: 'text', label: 'Place' },
    },
  };
  const pricedLine = {
    ...ticketLine,
    fields: {
      ...ticketLine.fields,
      quantity: { type: 'number', label: 'Quantity', defaultValue: 2 },
      price: { type: 'number', label: 'Price', defaultValue: 5 },
      amount: { type: 'number', label: 'Amount' },
    },
  };
  const priced = {
    initialRows: 1,
    columns: [
      { name: 'note', label: 'Note', type: 'text' },
      { name: 'quantity', label: 'Quantity', type: 'number' },
      { name: 'price', label: 'Price', type: 'number' },
      { name: 'amount', label: 'Amount', type: 'number', computed: true, expr: 'record.quantity * record.price' },
    ],
  };

  it.each([
    ['a header value', (root: ParentNode) => type(input(root, 'place'), 'Roof'), 1],
    ['a cell of the seeded line', (root: ParentNode) => type(cell(root, 0), 'Light is out'), 2],
  ])('is not the next entry, and %s after empty presses saves at the first press', async (_case, enter, writes) => {
    const ds = source();
    ds.getObjectSchema.mockImplementation(async (object: string) => (object === 'ticket_line' ? pricedLine : suggesting) as any);
    const { container } = mount(
      { ...shape, sections: [{ name: 'one', label: 'One', fields: ['name', 'slug', 'place'] }, { name: 'two', label: 'Two', fields: [] }] },
      priced, ds,
    );
    await ready(container);
    await waitFor(() => expect(cell(container, 0, 1)?.value).toBe('2'));
    type(input(container, 'name'), 'Broken door');
    press(save());
    // The second press of a double click falls while the save runs.
    fireEvent.pointerDown(save());
    await waitFor(() => expect(line()?.textContent).toContain('Created “Broken door”.'));
    await ready(container);
    await waitFor(() => expect(input(container, 'slug').value).toBe('new_item'));
    await waitFor(() => expect(cell(container, 0, 1)?.value).toBe('2'));
    expect(line()).toBeTruthy();

    await pressAndSettle(container);
    await pressAndSettle(container);
    expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
    expect(line()).toBeTruthy();

    enter(container);
    await waitFor(() => expect(line()).toBeNull());
    press(save());
    await waitFor(() => expect(ds.batchTransaction).toHaveBeenCalledTimes(2));
    expect(opsOf(ds, 1)).toHaveLength(writes);
    expect(opsOf(ds, 1)[0].data).toEqual(expect.objectContaining({ name: 'New item', slug: 'new_item' }));
    await waitFor(() => expect(line()).toBeTruthy());
  });
});

it('the master-detail block of a page, with no mode written, follows the same rule (objectstack#44210)', async () => {
  const ds = source();
  const { container } = render(
    <MasterDetailForm schema={{ objectName: 'ticket', sections, details: [detail] } as any} dataSource={ds as any} />,
  );
  await saveOne(container);
  expect(line()!.textContent).toContain('Created “Third floor AC leaks”.');
  await pressAndSettle(container);
  expect(ds.batchTransaction).toHaveBeenCalledTimes(1);
});
