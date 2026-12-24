/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#43891 — a create form that sits in a page and is laid out as tabs
 * or as steps kept every value after a save, beside a live Create button: a
 * second click wrote the same record again. Both layouts now do what the flat
 * form does since objectstack#43805: empty again with the defaults, on the
 * first tab or step, with a line that names and links the new record.
 *
 * The form with child rows cleared by itself already; it follows the same rule
 * since objectstack#44210 (`MasterDetailPageCreate-44210.test.tsx`).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { toastSuccess } = vi.hoisted(() => ({ toastSuccess: vi.fn() }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, toast: { ...actual.toast, success: toastSuccess, error: vi.fn() } };
});

import { RelatedRecordActionsProvider } from '@object-ui/react';
import { ComponentRegistry } from '@object-ui/core';
import { registerAllFields, useUploadingSignal } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';

registerAllFields();

const text = (label: string, more: Record<string, unknown> = {}) => ({ type: 'text', label, ...more });
const objectSchema = {
  name: 'ticket',
  label: 'Ticket',
  nameField: 'name',
  fields: {
    name: text('Name', { required: true }),
    place: text('Place', { defaultValue: 'Lobby' }),
  },
};
const allOptional = { ...objectSchema, fields: { ...objectSchema.fields, name: text('Name') } };

const sections = [
  { name: 'one', label: 'One', fields: ['name'] },
  { name: 'two', label: 'Two', fields: ['place'] },
];

const openRecord = vi.fn();
const HOST = {
  resolve: () => ({}),
  recordHref: (object: string, id: string | number) => `/_console/apps/fm/${object}/record/${id}`,
  openRecord,
};

function mount(schema: Record<string, unknown>, fields: unknown = objectSchema) {
  let n = 0;
  const ds = {
    getObjectSchema: vi.fn().mockResolvedValue(fields),
    create: vi.fn(async (_object: string, data: any): Promise<any> => ({ id: `r${++n}`, ...data })),
    update: vi.fn(),
    findOne: vi.fn(),
  };
  const { container } = render(
    <RelatedRecordActionsProvider value={HOST as any}>
      <ObjectForm
        schema={{ type: 'object-form', objectName: 'ticket', mode: 'create', sections, ...schema } as any}
        dataSource={ds as any}
      />
    </RelatedRecordActionsProvider>,
  );
  return { ds, container };
}

const input = (root: ParentNode, name: string) => root.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const submit = (root: ParentNode) => fireEvent.submit(root.querySelector('form') as HTMLFormElement);
const type = (root: ParentNode, name: string, value: string) => {
  fireEvent.input(input(root, name), { target: { value } });
};
const drawn = (root: ParentNode, name: string) => waitFor(() => expect(input(root, name)).toBeTruthy());
const settled = (root: ParentNode) =>
  waitFor(() => expect((root.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(false));
const line = () => screen.queryByTestId('created-record-line');
const flush = () => act(async () => {});

interface Layout {
  layout: string;
  shape: Record<string, unknown>;
  /** Fill both fields and stop where Create is. */
  fill: (root: ParentNode, name: string, place: string) => Promise<void>;
  /** Walk to Create, touching nothing. */
  walk: (root: ParentNode) => Promise<void>;
  /** The first tab or step is the one on screen. */
  onFirst: (root: ParentNode) => void;
}

const LAYOUTS: Layout[] = [
  {
    layout: 'tabbed',
    shape: { formType: 'tabbed' },
    fill: async (root, name, place) => {
      await drawn(root, 'name');
      type(root, 'name', name);
      const second = within(root as HTMLElement).getByRole('tab', { name: 'Two' });
      fireEvent.mouseDown(second);
      fireEvent.click(second);
      await waitFor(() => expect(second.getAttribute('aria-selected')).toBe('true'));
      type(root, 'place', place);
    },
    walk: async (root) => drawn(root, 'name'),
    onFirst: (root) =>
      expect(within(root as HTMLElement).getByRole('tab', { name: 'One' }).getAttribute('aria-selected')).toBe('true'),
  },
  {
    layout: 'wizard',
    shape: { formType: 'wizard' },
    fill: async (root, name, place) => {
      await drawn(root, 'name');
      type(root, 'name', name);
      submit(root);
      await drawn(root, 'place');
      await settled(root);
      type(root, 'place', place);
    },
    walk: async (root) => {
      await drawn(root, 'name');
      submit(root);
      await drawn(root, 'place');
      await settled(root);
    },
    onFirst: (root) => {
      expect(input(root, 'name')).toBeTruthy();
      expect(input(root, 'place')).toBeNull();
    },
  },
];

beforeEach(() => {
  toastSuccess.mockClear();
  openRecord.mockClear();
});

describe.each(LAYOUTS)('a create form that sits in a page, laid out as $layout (objectstack#43891)', ({ shape, fill, onFirst }) => {
  it('is empty again with its defaults on the first tab or step, and names and links the new record', async () => {
    const { ds, container } = mount(shape);
    await fill(container, 'Third floor AC leaks', 'Roof');
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    expect(ds.create.mock.calls[0][1]).toMatchObject({ name: 'Third floor AC leaks', place: 'Roof' });

    onFirst(container);
    expect(input(container, 'name').value).toBe('');
    expect(line()!.textContent).toContain('Created “Third floor AC leaks”.');
    expect(document.activeElement).toBe(line());
    expect(toastSuccess).not.toHaveBeenCalled();
    const link = within(line()!).getByRole('link', { name: 'View' });
    expect(link.getAttribute('href')).toBe('/_console/apps/fm/ticket/record/r1');
    fireEvent.click(link);
    expect(openRecord).toHaveBeenCalledWith('ticket', 'r1');

    // The next entry ends the line, carries nothing over, and names its own record.
    type(container, 'name', 'S');
    await waitFor(() => expect(line()).toBeNull());
    if (input(container, 'place')) expect(input(container, 'place').value).toBe('Lobby');
    type(container, 'name', 'Second');
    if (!input(container, 'place')) {
      submit(container);
      await drawn(container, 'place');
      await settled(container);
      expect(input(container, 'place').value).toBe('Lobby');
    }
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
    expect(ds.create.mock.calls[1][1]).toMatchObject({ name: 'Second' });
    await waitFor(() => expect(line()!.textContent).toContain('Created “Second”.'));
  });

  it('two presses at once, and one more after the save, write one record', async () => {
    const { ds, container } = mount(shape, allOptional);
    await fill(container, 'Alpha', 'Roof');
    submit(container);
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    await settled(container);
    submit(container);
    await flush();
    await settled(container);
    expect(ds.create).toHaveBeenCalledTimes(1);
    expect(line()).toBeTruthy();
  });

  it('a refused save keeps every value and draws no line', async () => {
    const { ds, container } = mount(shape);
    await fill(container, 'Alpha', 'Roof');
    let refuse!: (error: Error) => void;
    ds.create.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    submit(container);
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalled());
    await act(async () => refuse(new Error('No')));
    await settled(container);
    expect(input(container, 'place').value).toBe('Roof');
    expect(line()).toBeNull();

    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
    expect(ds.create.mock.calls[1][1]).toMatchObject({ name: 'Alpha', place: 'Roof' });
    await waitFor(() => expect(line()).toBeTruthy());
  });

  it('an authored successMessage is toasted, beside the line', async () => {
    const { container } = mount({ ...shape, successMessage: 'Thanks, we are on it' });
    await fill(container, 'Alpha', 'Roof');
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    expect(toastSuccess).toHaveBeenCalledWith('Thanks, we are on it');
  });

  it.each([
    ['resetOnSuccess: false', { resetOnSuccess: false }],
    ['a host with onSuccess', { onSuccess: vi.fn() }],
    ['a host with submitHandler', { submitHandler: vi.fn(async (v: any) => ({ id: 'h1', ...v })) }],
  ])('%s keeps the values, with no line', async (_what, declared) => {
    const { container } = mount({ ...shape, ...declared });
    await fill(container, 'Alpha', 'Roof');
    submit(container);
    await flush();
    await settled(container);
    expect(input(container, 'place').value).toBe('Roof');
    expect(line()).toBeNull();
  });

  describe('Create pressed while a file uploads', () => {
    function HeldUpload({ onChange }: { onChange?: (value: unknown) => void }) {
      const [uploading, setUploading] = React.useState(false);
      useUploadingSignal(uploading);
      return (
        <button
          type="button"
          data-testid="upload"
          onClick={() => {
            if (uploading) onChange?.('file_1');
            setUploading(!uploading);
          }}
        >
          upload
        </button>
      );
    }
    beforeEach(() => {
      ComponentRegistry.register('file', HeldUpload as any, { namespace: 'field' });
    });
    afterEach(() => {
      registerAllFields();
    });

    it('writes nothing and keeps the entry, and the next press saves it', async () => {
      const { ds, container } = mount(
        { ...shape, sections: [sections[0], { ...sections[1], fields: ['place', 'photo'] }] },
        { ...objectSchema, fields: { ...objectSchema.fields, photo: { type: 'file', label: 'Photo' } } },
      );
      await fill(container, 'Broken door', 'Roof');
      fireEvent.click(await screen.findByTestId('upload'));
      submit(container);
      await flush();
      expect(ds.create).not.toHaveBeenCalled();
      expect(input(container, 'place').value).toBe('Roof');
      expect(line()).toBeNull();

      fireEvent.click(screen.getByTestId('upload'));
      submit(container);
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ name: 'Broken door', place: 'Roof', photo: 'file_1' });
      await waitFor(() => expect(line()).toBeTruthy());
      expect(input(container, 'name').value).toBe('');
    });
  });
});

describe('what only one layout has (objectstack#43891)', () => {
  it.each([
    ["submitBehavior 'thank-you'", { submitBehavior: { kind: 'thank-you' } }],
    ['navigateOnSuccess', { navigateOnSuccess: '/apps/fm/{id}' }],
    ['resetOnSuccess: true', { resetOnSuccess: true }],
  ])('tabs read no %s, so the form is cleared all the same', async (_what, declared) => {
    const [tabbed] = LAYOUTS;
    const { container } = mount({ ...tabbed.shape, ...declared });
    await tabbed.fill(container, 'Alpha', 'Roof');
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    expect(input(container, 'name').value).toBe('');
  });

  it('a declared defaultTab is the tab the next entry opens on', async () => {
    const [tabbed] = LAYOUTS;
    const { container } = mount({ ...tabbed.shape, defaultTab: 'one' });
    await tabbed.fill(container, 'Alpha', 'Roof');
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    tabbed.onFirst(container);
  });

  it('a wizard walked through with its defaults alone saves again', async () => {
    const [, wizard] = LAYOUTS;
    const { ds, container } = mount(wizard.shape, allOptional);
    await wizard.fill(container, 'Alpha', 'Roof');
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    await settled(container);
    await wizard.walk(container);
    expect(line()).toBeTruthy();
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
    expect(ds.create.mock.calls[1][1]).toMatchObject({ place: 'Lobby' });
  });

  it.each([
    ['resetOnSuccess: true', { resetOnSuccess: true }, ''],
    ["submitBehavior 'continue'", { submitBehavior: { kind: 'continue' } }, ''],
    ["submitBehavior 'thank-you'", { submitBehavior: { kind: 'thank-you' } }, undefined],
  ])('a wizard that declares %s does what it did, with no line', async (_what, declared, name) => {
    const [, wizard] = LAYOUTS;
    const { ds, container } = mount({ ...wizard.shape, ...declared });
    await wizard.fill(container, 'Alpha', 'Roof');
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    await flush();
    expect(input(container, 'name')?.value).toBe(name);
    expect(line()).toBeNull();
  });
});

describe('a create form with child rows that sits in a page (objectstack#43891)', () => {
  const lineSchema = {
    name: 'ticket_line',
    fields: {
      note: { type: 'text', label: 'Note' },
      ticket: { type: 'master_detail', label: 'Ticket', reference: 'ticket' },
    },
  };

  it.each([['flat', {}], ['tabbed', { formType: 'tabbed' }]])(
    'clears by itself, with the line in place of its toast, and a double click writes one record: %s',
    async (_header, shape) => {
      const batchTransaction = vi.fn(async (ops: any[]) => ({
        results: ops.map((op, i) => ({ id: `n${i}`, ...op.data })),
      }));
      const ds = {
        getObjectSchema: vi.fn(async (object: string) => (object === 'ticket_line' ? lineSchema : objectSchema)),
        create: vi.fn(),
        update: vi.fn(),
        find: vi.fn(async () => ({ data: [] })),
        findOne: vi.fn(),
        batchTransaction,
      };
      const { container } = render(
        <ObjectForm
          schema={{
            type: 'object-form',
            objectName: 'ticket',
            mode: 'create',
            sections,
            ...shape,
            subforms: [{
              childObject: 'ticket_line',
              relationshipField: 'ticket',
              columns: [{ name: 'note', label: 'Note', type: 'text' }],
            }],
          } as any}
          dataSource={ds as any}
        />,
      );
      await drawn(container, 'name');
      type(container, 'name', 'Alpha');
      const save = await screen.findByTestId('md-form-submit');
      fireEvent.click(save);
      fireEvent.click(save);
      await waitFor(() => expect(line()).toBeTruthy());
      await waitFor(() => expect(input(container, 'name').value).toBe(''));
      expect(batchTransaction).toHaveBeenCalledTimes(1);
      expect(ds.create).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
    },
  );
});
