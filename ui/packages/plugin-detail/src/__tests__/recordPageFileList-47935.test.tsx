/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47935 — a list of files edited on the record page is written as
 * the ids the server stores.
 *
 * A read serves each file's details in place of its id (ADR-0104), and the
 * upload control hands those back for the files it keeps, beside the bare id
 * of a new one. The server takes ids alone and refused the whole save.
 *
 * Only the upload transport is faked. The widget, the session and the save are
 * the shipping ones.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UploadProvider, type UploadAdapter } from '@object-ui/fields';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { FieldInPlaceEditor } from '../FieldInPlaceEditor';
import { InlineEditSaveBar } from '../InlineEditSaveBar';
import { InlineFieldInput } from '../InlineFieldInput';
import { RecordDetailPanel } from '../RecordDetailPanel';
import { draftToWrite } from '../fieldPredicateVisibility';

const OBJECT = 'quote';
const served = (id: string, name: string) => ({ id, name, size: 5, mimeType: 'application/pdf', url: `/api/v1/storage/files/${id}` });
const A = served('file_a', 'a.pdf');
/** A file whose details this reader may not see. */
const B = { id: 'file_b', metadataRefused: true };
const C = served('file_c', 'c.pdf');
const FIELD = { name: 'copies', type: 'file', label: 'Copies', multiple: true };
const SCHEMA = { name: OBJECT, fields: { name: { type: 'text', label: 'Name' }, copies: FIELD } };
const record = { id: 'r1', name: 'Q-1', copies: [A, B, C], updated_at: '2026-11-22T00:00:00.000Z' };

const adapter: UploadAdapter = {
  name: 'instant',
  upload: async (f) => ({ url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: 'file_new' } }),
};

const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement | null;
const addOne = async () => {
  await waitFor(() => expect(fileInput()).not.toBeNull());
  await act(async () => {
    fireEvent.change(fileInput()!, { target: { files: [new File(['x'], 'new.pdf', { type: 'application/pdf' })] } });
  });
  await screen.findAllByText('new.pdf');
};
const removeFirst = async () => {
  await waitFor(() => expect(fileInput()).not.toBeNull());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /remove/i })[0]); });
};

afterEach(cleanup);

const gestures = [
  { what: 'a file added', change: addOne, written: ['file_a', 'file_b', 'file_c', 'file_new'] },
  { what: 'a file removed', change: removeFirst, written: ['file_b', 'file_c'] },
];

function Session() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button type="button" onClick={() => inline.enter()}>enter</button>
      {inline.editing && (
        <InlineFieldInput field={FIELD} value={inline.draft.copies ?? record.copies} onChange={(v) => inline.setField('copies', v)} />
      )}
    </>
  );
}

describe('a list of files edited on the record page is written as ids (objectstack#47935)', () => {
  it.each(gestures)('the field edited in place: $what', async ({ change, written }) => {
    const dataSource = { update: vi.fn(async () => ({})) };
    render(
      <UploadProvider adapter={adapter}>
        <RecordContextProvider objectName={OBJECT} recordId="r1" data={record} objectSchema={SCHEMA}>
          <FieldInPlaceEditor
            name="copies"
            field={FIELD}
            record={record}
            writer={{ dataSource, objectName: OBJECT, recordId: 'r1' }}
            onClose={() => {}}
          />
        </RecordContextProvider>
      </UploadProvider>,
    );
    await change();
    fireEvent.keyDown(document.querySelector('[data-field-in-place-editor="copies"]')!, { key: 'Enter' });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'r1', { copies: written }]);
  });

  it.each(gestures)('the whole-record session: $what', async ({ change, written }) => {
    const dataSource = { update: vi.fn(async () => ({})) };
    render(
      <UploadProvider adapter={adapter}>
        <RecordContextProvider objectName={OBJECT} recordId="r1" data={record} objectSchema={SCHEMA}>
          <InlineEditProvider canEdit>
            <Session />
            <InlineEditSaveBar dataSource={dataSource} objectName={OBJECT} recordId="r1" data={record} />
          </InlineEditProvider>
        </RecordContextProvider>
      </UploadProvider>,
    );
    fireEvent.click(screen.getByText('enter'));
    await change();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'r1', { copies: written }]);
  });

  it.each(gestures)('the record overlay and its per-field save: $what', async ({ change, written }) => {
    const onFieldSave = vi.fn(async () => {});
    render(
      <UploadProvider adapter={adapter}>
        <RecordDetailPanel objectName={OBJECT} recordId="r1" record={record} objectSchema={SCHEMA} onFieldSave={onFieldSave} dataSource={{ getObjectSchema: async () => SCHEMA } as never} />
      </UploadProvider>,
    );
    fireEvent.doubleClick((await screen.findAllByTitle('Double-click to edit')).at(-1)!);
    await change();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onFieldSave).toHaveBeenCalledWith('copies', written));
  });
});

describe('draftToWrite and files (objectstack#47935)', () => {
  const write = (draft: Record<string, unknown>) => draftToWrite(draft, { saved: record, objectSchema: SCHEMA, scope: {} });

  it('leaves the draft the session holds as it was: its names are drawn from it', () => {
    const draft = { copies: [A, 'file_new'] };
    expect(write(draft)).toEqual({ copies: ['file_a', 'file_new'] });
    expect(draft).toEqual({ copies: [A, 'file_new'] });
  });

  it('touches nothing but file fields, and writes an emptied list as it is', () => {
    const named = { name: { id: 'file_a' } };
    expect(write(named)).toEqual(named);
    expect(write({ copies: [] })).toEqual({ copies: [] });
    expect(write({ copies: null })).toEqual({ copies: null });
  });
});
