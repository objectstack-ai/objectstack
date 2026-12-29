/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44971: a file cancelled during its upload came back on the next
 * Edit, and Save stored it.
 *
 * The upload keeps the `onChange` it was started with, so its value arrives
 * after the session that asked for it is over. Only the upload transport is
 * faked: the section, its file widget, the session and the save bar are the
 * shipping ones.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UploadProvider, type UploadAdapter } from '@object-ui/fields';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';
import { DetailSection } from '../DetailSection';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

const RECORD = { id: 'r1', note: 'as stored', signed_copy: null, updated_at: '2026-12-24T00:00:00.000Z' };
const OBJECT_SCHEMA = { fields: { note: { type: 'text' }, signed_copy: { type: 'file' } } };
const SECTION = {
  fields: [
    { name: 'note', label: 'Note' },
    { name: 'signed_copy', label: 'Signed copy', type: 'file' },
  ],
} as any;

/** Each upload stays in flight until its own `settle(n)`, which answers the id `file_<n>`. */
function deferredUploads() {
  const gates: Array<() => void> = [];
  const adapter: UploadAdapter = {
    name: 'deferred',
    upload: async (f) => {
      const n = gates.length;
      await new Promise<void>((resolve) => { gates.push(resolve); });
      return { url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: `file_${n}` } };
    },
  };
  return { adapter, settle: (n: number) => act(async () => gates[n]!()) };
}

function Body() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button type="button" onClick={() => inline.enter()}>edit</button>
      <output data-testid="draft">{JSON.stringify(inline.draft)}</output>
      <DetailSection
        section={SECTION}
        data={{ ...RECORD, ...inline.draft }}
        objectSchema={OBJECT_SCHEMA}
        isEditing={inline.editing}
        onFieldChange={inline.setField}
      />
    </>
  );
}

function openRecord(adapter: UploadAdapter) {
  const update = vi.fn(async (..._args: unknown[]) => ({}));
  render(
    <UploadProvider adapter={adapter}>
      <InlineEditProvider canEdit>
        <Body />
        <InlineEditSaveBar dataSource={{ update }} objectName="quote" recordId="r1" data={RECORD} />
      </InlineEditProvider>
    </UploadProvider>,
  );
  return update;
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pick = async (name: string) => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], name, { type: 'application/pdf' })] } });
  });
};
const typeNote = (value: string) =>
  fireEvent.change(screen.getByDisplayValue('as stored'), { target: { value } });
const draft = () => JSON.parse(screen.getByTestId('draft').textContent!);

afterEach(cleanup);

describe('a value from a closed edit session is dropped (objectstack#44971)', () => {
  it('a file cancelled during its upload is not in the next edit, and the next save does not write it', async () => {
    const { adapter, settle } = deferredUploads();
    const update = openRecord(adapter);
    click('edit');
    await pick('cancelled.pdf');
    click('Cancel');
    await settle(0);
    expect(draft()).toEqual({});

    click('edit');
    expect(draft()).toEqual({});
    typeNote('changed');
    click('Save');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![2]).toEqual({ note: 'changed' });
  });

  it('an upload that ends after the next edit has begun does not land in it', async () => {
    const { adapter, settle } = deferredUploads();
    openRecord(adapter);
    click('edit');
    await pick('cancelled.pdf');
    click('Cancel');
    click('edit');
    await settle(0);
    expect(draft()).toEqual({});
  });

  it('the file picked in the open session is the one kept, whichever upload ends last', async () => {
    const { adapter, settle } = deferredUploads();
    openRecord(adapter);
    click('edit');
    await pick('cancelled.pdf');
    click('Cancel');
    click('edit');
    await pick('kept.pdf');
    await settle(1);
    await settle(0);
    // CONTROL: a value of the open session does land.
    expect(draft()).toMatchObject({ signed_copy: 'file_1' });
  });

  it('a save ends the session too: a file that arrives after it waits in no draft', async () => {
    const { adapter, settle } = deferredUploads();
    const update = openRecord(adapter);
    click('edit');
    typeNote('changed');
    await pick('late.pdf');
    click('Save');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('input[type="file"]')).toBeNull());
    await settle(0);
    expect(draft()).toEqual({});
  });
});
