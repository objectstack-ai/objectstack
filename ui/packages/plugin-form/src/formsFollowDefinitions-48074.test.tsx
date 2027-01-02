/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48074 — an open record form takes up its object's definition when
 * it changed on the server (`notifyDefinitionsChanged` from `@object-ui/react`),
 * in every layout and mode, gated on pristine as the record's own re-read is
 * (`recordInvalidation.ts`): input that is not saved holds it back.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { SchemaRenderer, SchemaRendererProvider, notifyDataChanged, notifyDefinitionsChanged } from '@object-ui/react';
// Registers `object-form`, the one door every layout is reached through.
import './index';

const FORMS: ReadonlyArray<{ form: string; formType: string | undefined }> = [
  { form: 'ObjectForm (default arm)', formType: undefined },
  { form: 'DrawerForm', formType: 'drawer' },
  { form: 'ModalForm', formType: 'modal' },
  { form: 'TabbedForm', formType: 'tabbed' },
  { form: 'WizardForm', formType: 'wizard' },
];

const definition = (label: string, more: Record<string, unknown> = {}) => ({
  name: 'deal',
  fields: { name: { type: 'text', label }, ...more },
});

function makeServer() {
  const server = {
    definition: async (): Promise<unknown> => definition('Name'),
    record: { id: 'r1', name: 'Stored' } as Record<string, unknown>,
  };
  const ds = {
    getObjectSchema: vi.fn(() => server.definition()),
    findOne: vi.fn(async () => ({ ...server.record })),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return { server, ds };
}

/** A change that should not come has this long to come. */
const quiet = () =>
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- only time proves that nothing happens
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 120)));
const input = (field = 'name') => document.body.querySelector(`input[name="${field}"]`) as HTMLInputElement | null;
const shows = (text: string) => (document.body.textContent ?? '').includes(text);
const type = (value: string) => act(async () => { fireEvent.change(input()!, { target: { value } }); });

async function mount(formType: string | undefined, mode: 'create' | 'edit', over: Record<string, unknown> = {}) {
  const { server, ds } = makeServer();
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <SchemaRenderer
        schema={{
          type: 'object-form',
          objectName: 'deal',
          mode,
          ...(mode === 'edit' ? { recordId: 'r1' } : {}),
          sections: [{ name: 'main', label: 'Main', fields: ['name'] }],
          ...(formType ? { formType } : {}),
          ...over,
        } as any}
      />
    </SchemaRendererProvider>,
  );
  await waitFor(() => expect(input()?.value).toBe(mode === 'edit' ? 'Stored' : ''));
  await waitFor(() => expect(shows('Name')).toBe(true));
  return { server, ds };
}

/** What `os push` does to an open page: the definition moves on, and the host says so. */
async function publish(server: ReturnType<typeof makeServer>['server'], next: () => Promise<unknown>) {
  server.definition = next;
  await act(async () => notifyDefinitionsChanged());
}

beforeEach(() => {
  // Best-effort metadata probes are not what these cases are about.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

describe.each(FORMS)('$form follows its object’s definition (objectstack#48074)', ({ formType }) => {
  it('a create form nobody typed in, in place', async () => {
    const { server } = await mount(formType, 'create');
    const before = input();
    await publish(server, async () => definition('Full name'));
    await waitFor(() => expect(shows('Full name')).toBe(true));
    expect(input()).toBe(before);
  });

  it('⛔ typed text holds it back, and it comes once the text is taken out', async () => {
    const { server, ds } = await mount(formType, 'create');
    await type('Typed');
    await publish(server, async () => definition('Full name'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is read under typed text
    await quiet();
    expect(ds.getObjectSchema).toHaveBeenCalledTimes(1);
    expect(shows('Full name')).toBe(false);
    expect(input()!.value).toBe('Typed');

    await type('');
    await waitFor(() => expect(shows('Full name')).toBe(true));
  });

  it('⛔ text typed while it is being read holds it back too', async () => {
    const { server, ds } = await mount(formType, 'create');
    let answer!: (def: unknown) => void;
    await publish(server, () => new Promise((ok) => { answer = ok; }));
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledTimes(2));
    await type('Typed');
    await act(async () => answer(definition('Full name')));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the answer is not drawn
    await quiet();
    expect(shows('Full name')).toBe(false);
    expect(input()!.value).toBe('Typed');
  });

  it('an edit form, with the record’s values', async () => {
    const { server } = await mount(formType, 'edit');
    expect(input()!.value).toBe('Stored');
    const before = input();
    await publish(server, async () => definition('Full name'));
    await waitFor(() => expect(shows('Full name')).toBe(true));
    expect(input()).toBe(before);
    expect(input()!.value).toBe('Stored');
  });

  it('a read that fails leaves the form as it is', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { server } = await mount(formType, 'edit');
    const before = input();
    await publish(server, async () => { throw new Error('503'); });
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('"deal" could not be read again'), expect.any(Error)));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the failure changes nothing
    await quiet();
    expect(shows('Error loading form')).toBe(false);
    expect(shows('Name')).toBe(true);
    expect(input()).toBe(before);
    expect(input()!.value).toBe('Stored');
  });
});

describe('the default arm', () => {
  it('a form over all fields of its object gains a new one', async () => {
    const { server } = await mount(undefined, 'create', { sections: undefined });
    expect(input('reason')).toBeNull();
    await publish(server, async () => definition('Name', { reason: { type: 'text', label: 'Reason' } }));
    await waitFor(() => expect(input('reason')).not.toBeNull());
  });

  it('a held definition and a held record are both read once the edit is taken back', async () => {
    const { server, ds } = await mount(undefined, 'edit');
    await type('Typed');
    server.record.name = 'Moved';
    await act(async () => notifyDataChanged({ objectName: 'deal', recordId: 'r1' }));
    await publish(server, async () => definition('Full name'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is read under the edit
    await quiet();
    expect(ds.findOne).toHaveBeenCalledTimes(1);

    await type('Stored');
    await waitFor(() => expect(shows('Full name')).toBe(true));
    await waitFor(() => expect(input()!.value).toBe('Moved'));
  });

  it('an equal definition draws and reads nothing again', async () => {
    const { server, ds } = await mount(undefined, 'edit');
    await publish(server, async () => definition('Name'));
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledTimes(2));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing more is read
    await quiet();
    expect(ds.getObjectSchema).toHaveBeenCalledTimes(2);
    expect(ds.findOne).toHaveBeenCalledTimes(1);
  });
});
