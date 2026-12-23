/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#43805 — a create form that sits in a page kept every value after
 * a save, beside a live Create button: a second click wrote the same record
 * again. Now the form is empty again, with its defaults, and a line in it names
 * the new record and links to it, until the next entry is started.
 *
 * "Sits in a page" is read from what the host hands over: a host that passes
 * `onSuccess` or `submitHandler`, and an author who declared what follows a
 * save, keep what they had.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { toastSuccess, rights } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  rights: { read: true, operations: undefined as string[] | undefined },
}));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, toast: { ...actual.toast, success: toastSuccess, error: vi.fn() } };
});
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      can: (_object: string, action: string) => action !== 'read' || rights.read,
      getObjectApiOperations: () => rights.operations,
    }),
  };
});

import { RelatedRecordActionsProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { registerAllFields, useUploadingSignal } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';

registerAllFields();

const objectSchema = {
  name: 'ticket',
  label: 'Ticket',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    place: { type: 'text', label: 'Place', defaultValue: 'Lobby' },
  },
};

const PATHS = [
  { path: 'flat', shape: {} },
  { path: 'sectioned', shape: { sections: [{ name: 's1', label: 'Main', fields: ['name', 'place'] }] } },
] as const;

const openRecord = vi.fn();
const HOST = {
  resolve: () => ({}),
  recordHref: (object: string, id: string | number) => `/_console/apps/fm/${object}/record/${id}`,
  openRecord,
};

function mount(schema: Record<string, unknown> = {}, opts: { host?: boolean; objectSchema?: unknown; language?: string } = {}) {
  let n = 0;
  const ds = {
    getObjectSchema: vi.fn().mockResolvedValue(opts.objectSchema ?? objectSchema),
    create: vi.fn(async (_object: string, data: any): Promise<any> => ({ id: `r${++n}`, ...data })),
    update: vi.fn(),
    findOne: vi.fn(),
  };
  const form = (
    <ObjectForm
      schema={{ type: 'object-form', objectName: 'ticket', mode: 'create', ...schema } as any}
      dataSource={ds as any}
    />
  );
  const hosted = opts.host === false
    ? form
    : <RelatedRecordActionsProvider value={HOST as any}>{form}</RelatedRecordActionsProvider>;
  const { container } = render(
    opts.language
      ? (
        <I18nProvider config={{ defaultLanguage: opts.language, detectBrowserLanguage: false, resources: {} }}>
          {hosted}
        </I18nProvider>
      )
      : hosted,
  );
  return { ds, container };
}

const input = (root: ParentNode, name: string) => root.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const submitButton = (root: ParentNode) => root.querySelector('button[type="submit"]') as HTMLButtonElement;
const submit = (root: ParentNode) => fireEvent.submit(root.querySelector('form') as HTMLFormElement);
const type = (root: ParentNode, name: string, value: string) =>
  fireEvent.change(input(root, name), { target: { value } });
const ready = (root: ParentNode) => waitFor(() => expect(input(root, 'name')).toBeTruthy());
const settled = (root: ParentNode) => waitFor(() => expect(submitButton(root).disabled).toBe(false));
const line = () => screen.queryByTestId('created-record-line');

/** Fill, press Create once, and wait for the save to settle. */
async function saveOne(root: ParentNode, ds: { create: ReturnType<typeof vi.fn> }, name = 'Third floor AC leaks') {
  await ready(root);
  type(root, 'name', name);
  type(root, 'place', 'Roof');
  const before = ds.create.mock.calls.length;
  submit(root);
  await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(before + 1));
  await settled(root);
}

beforeEach(() => {
  toastSuccess.mockClear();
  openRecord.mockClear();
  rights.read = true;
  rights.operations = undefined;
});

describe.each(PATHS)('a create form that sits in a page, $path (objectstack#43805)', ({ shape }) => {
  it('is empty again with its defaults, and names and links the new record', async () => {
    const { ds, container } = mount(shape);
    await saveOne(container, ds);
    expect(input(container, 'name').value).toBe('');
    expect(input(container, 'place').value).toBe('Lobby');

    expect(line()!.textContent).toContain('Created “Third floor AC leaks”.');
    expect(line()!.getAttribute('role')).toBe('status');
    expect(document.activeElement).toBe(line());
    // The line is the feedback: no toast says it a second time.
    expect(toastSuccess).not.toHaveBeenCalled();

    const link = within(line()!).getByRole('link', { name: 'View' });
    expect(link.getAttribute('href')).toBe('/_console/apps/fm/ticket/record/r1');
    fireEvent.click(link);
    expect(openRecord).toHaveBeenCalledWith('ticket', 'r1');
  });

  it('two presses at once write one record', async () => {
    const { ds, container } = mount(shape);
    await ready(container);
    type(container, 'name', 'Alpha');
    submit(container);
    submit(container);
    await waitFor(() => expect(line()).toBeTruthy());
    await settled(container);
    expect(ds.create).toHaveBeenCalledTimes(1);
  });

  it('a refused save keeps every value and draws no line, for both presses of a double click', async () => {
    const { ds, container } = mount(shape);
    await ready(container);
    type(container, 'name', 'Alpha');
    type(container, 'place', 'Roof');
    let refuse!: (error: Error) => void;
    ds.create.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    submit(container);
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalled());
    await act(async () => refuse(new Error('No')));
    await settled(container);
    expect(ds.create).toHaveBeenCalledTimes(1);
    expect(input(container, 'name').value).toBe('Alpha');
    expect(input(container, 'place').value).toBe('Roof');
    expect(line()).toBeNull();
  });
});

/** A file field whose upload the test starts and ends, through the real signal. */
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

describe.each([
  ['declares nothing', {}],
  ['declares resetOnSuccess', { resetOnSuccess: true }],
])('Create pressed while a file uploads, on a form that %s (objectstack#43805)', (_what, declared) => {
  beforeEach(() => {
    ComponentRegistry.register('file', HeldUpload as any, { namespace: 'field' });
  });
  afterEach(() => {
    registerAllFields();
  });

  it.each([
    ['flat', {}],
    ['sectioned', { sections: [{ name: 's1', label: 'Main', fields: ['name', 'place', 'photo'] }] }],
  ])('writes nothing and keeps the entry, and the next press saves it: %s', async (_path, shape) => {
    const withPhoto = { ...objectSchema, fields: { ...objectSchema.fields, photo: { type: 'file', label: 'Photo' } } };
    const { ds, container } = mount({ ...shape, ...declared }, { objectSchema: withPhoto });
    await ready(container);
    type(container, 'name', 'Broken door');
    fireEvent.click(await screen.findByTestId('upload'));
    submit(container);
    await act(async () => {});
    expect(ds.create).not.toHaveBeenCalled();
    expect(input(container, 'name').value).toBe('Broken door');
    expect(line()).toBeNull();

    fireEvent.click(screen.getByTestId('upload'));
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ name: 'Broken door', photo: 'file_1' });
    await waitFor(() => expect(input(container, 'name').value).toBe(''));
  });
});

describe('a field that writes itself after the clear (objectstack#43805)', () => {
  const suggesting = {
    ...objectSchema,
    fields: {
      name: { type: 'text', label: 'Name', defaultValue: 'New item' },
      slug: { type: 'text', label: 'Slug', suggestFrom: { field: 'name', transform: 'slugify' } },
      place: { type: 'text', label: 'Place' },
    },
  };

  it.each([
    ['the source has a default', {}, suggesting],
    ['the form opens with a source value', { initialValues: { name: 'New item' } }, {
      ...suggesting,
      fields: { ...suggesting.fields, name: { type: 'text', label: 'Name' } },
    }],
  ])('is not the next entry: %s', async (_case, schema, withSlug) => {
    const { ds, container } = mount(schema, { objectSchema: withSlug });
    await ready(container);
    type(container, 'name', 'Broken door');
    const press = () => {
      fireEvent.pointerDown(submitButton(container));
      fireEvent.click(submitButton(container));
    };
    press();
    // A double click: the second press falls while the save runs.
    fireEvent.pointerDown(submitButton(container));
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    await settled(container);
    await waitFor(() => expect(input(container, 'slug').value).toBe('new_item'));
    expect(line()!.textContent).toContain('Created “Broken door”.');

    // The click alone starts nothing, however often.
    for (let n = 0; n < 2; n++) {
      press();
      await settled(container);
      await act(async () => {});
    }
    expect(ds.create).toHaveBeenCalledTimes(1);
    expect(line()).toBeTruthy();

    type(container, 'place', 'Roof');
    await waitFor(() => expect(line()).toBeNull());
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(2));
  });
});

describe('the line after a save (objectstack#43805)', () => {
  it('a second press on the cleared form writes nothing, on a form that requires nothing', async () => {
    const optional = { ...objectSchema, fields: { ...objectSchema.fields, name: { type: 'text', label: 'Name' } } };
    const { ds, container } = mount({}, { objectSchema: optional });
    await saveOne(container, ds);
    submit(container);
    await settled(container);
    await act(async () => {});
    expect(ds.create).toHaveBeenCalledTimes(1);
    expect(line()).toBeTruthy();
  });

  it('stays until the next entry is started, and the next save names the next record', async () => {
    const { ds, container } = mount();
    await saveOne(container, ds, 'First');
    fireEvent.focus(input(container, 'name'));
    fireEvent.blur(input(container, 'name'));
    expect(line()).toBeTruthy();
    type(container, 'name', 'S');
    await waitFor(() => expect(line()).toBeNull());

    await saveOne(container, ds, 'Second');
    expect(ds.create).toHaveBeenCalledTimes(2);
    expect(line()!.textContent).toContain('Created “Second”.');
    expect(within(line()!).getByRole('link').getAttribute('href')).toMatch(/\/r2$/);
  });

  it.each([
    ['may not read the object', () => { rights.read = false; }],
    ['cannot open one record of it', () => { rights.operations = ['list', 'create']; }],
  ])('a reader who %s gets the line with no link', async (_who, set) => {
    set();
    const { ds, container } = mount();
    await saveOne(container, ds);
    expect(line()!.textContent).toContain('Created “Third floor AC leaks”.');
    expect(within(line()!).queryByRole('link')).toBeNull();
  });

  it('a host that addresses no records gives the line with no link', async () => {
    const { ds, container } = mount({}, { host: false });
    await saveOne(container, ds);
    expect(line()).toBeTruthy();
    expect(within(line()!).queryByRole('link')).toBeNull();
  });

  it('a record with no name is not named by its id', async () => {
    const { ds, container } = mount();
    ds.create.mockResolvedValueOnce({ id: 'r9' });
    await saveOne(container, ds);
    expect(line()!.textContent).toContain('Created');
    expect(line()!.textContent).not.toContain('r9');
  });

  // Through a mounted pack: the fallback table alone would hide a wrong key.
  it.each([
    ['en', 'Created “Third floor AC leaks”.', 'View'],
    ['zh', '已创建「Third floor AC leaks」。', '查看'],
  ])('reads in the session language: %s', async (language, words, view) => {
    const { ds, container } = mount({}, { language });
    await saveOne(container, ds);
    await waitFor(() => expect(line()!.textContent).toBe(`${words}${view}`));
  });

  it('an authored successMessage is still toasted, beside the line', async () => {
    const { ds, container } = mount({ successMessage: 'Thanks, we are on it' });
    await saveOne(container, ds);
    expect(toastSuccess).toHaveBeenCalledWith('Thanks, we are on it');
    expect(line()).toBeTruthy();
  });
});

describe('what keeps its behaviour (objectstack#43805)', () => {
  const kept = async (schema: Record<string, unknown>) => {
    const { ds, container } = mount(schema);
    await ready(container);
    type(container, 'name', 'Alpha');
    submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(line()).toBeNull();
    return input(container, 'name')?.value;
  };

  it('a host with onSuccess: values stay, the host decides', async () => {
    const onSuccess = vi.fn();
    expect(await kept({ onSuccess })).toBe('Alpha');
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('a host with submitHandler: values stay', async () => {
    const submitHandler = vi.fn(async (v: any) => ({ id: 'h1', ...v }));
    const { ds, container } = mount({ submitHandler });
    await ready(container);
    type(container, 'name', 'Alpha');
    submit(container);
    await waitFor(() => expect(submitHandler).toHaveBeenCalledTimes(1));
    await settled(container);
    expect(ds.create).not.toHaveBeenCalled();
    expect(input(container, 'name').value).toBe('Alpha');
    expect(line()).toBeNull();
  });

  it('resetOnSuccess: false keeps the values, with the toast', async () => {
    expect(await kept({ resetOnSuccess: false })).toBe('Alpha');
    expect(toastSuccess).toHaveBeenCalledWith('Created');
  });

  it('resetOnSuccess: true clears, with the toast', async () => {
    expect(await kept({ resetOnSuccess: true })).toBe('');
    expect(toastSuccess).toHaveBeenCalledWith('Created');
  });

  it("submitBehavior 'continue' clears, with no line", async () => {
    expect(await kept({ submitBehavior: { kind: 'continue' } })).toBe('');
  });

  it.each(['thank-you', 'next-record'])("submitBehavior '%s' replaces the form", async (kind) => {
    expect(await kept({ submitBehavior: { kind } })).toBeUndefined();
    expect(toastSuccess).toHaveBeenCalledWith('Created');
  });
});
