/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44729 — an edit session of a record page may not be saved while a
 * file is still uploading.
 *
 * The defect is a success: the value becomes the file id only when the upload
 * settles, so a save before that wrote the record without the file, or closed
 * the editor with nothing to write, and said nothing. Each row makes the same
 * save gesture twice: mid-upload nothing is written and the reason is shown;
 * after the upload the one write carries the file id.
 *
 * Only the upload transport is faked. The widget, its signal, the scope and
 * the save are the shipping ones.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UploadProvider, type UploadAdapter } from '@object-ui/fields';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';
import { FieldInPlaceEditor } from '../FieldInPlaceEditor';
import { InlineEditSaveBar } from '../InlineEditSaveBar';
import { InlineFieldInput } from '../InlineFieldInput';
import { InlineEditUploadGateProvider } from '../inlineEditUploadGate';
import { RecordDetailPanel } from '../RecordDetailPanel';

const OBJECT = 'quote';
const REASON = 'Wait for the upload to finish before saving.';
const UPLOADING = 'Uploading…';
const record = { id: 'r1', name: 'Q-1', signed_copy: null, updated_at: '2026-11-22T00:00:00.000Z' };
const FIELD = { name: 'signed_copy', type: 'file', label: 'Signed copy' };

/** An upload that stays in flight until `settle()` (stores `file_123`) or `fail()`. */
function deferredUpload() {
  let settle!: () => void;
  let fail!: () => void;
  const gate = new Promise<void>((resolve, reject) => {
    settle = resolve;
    fail = () => reject(new Error('network'));
  });
  const adapter: UploadAdapter = {
    name: 'deferred',
    upload: async (f) => {
      await gate;
      return { url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: 'file_123' } };
    },
  };
  return { adapter, settle: () => act(async () => settle()), fail: () => act(async () => fail()) };
}

const pick = async () => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(['x'], 'signed.pdf', { type: 'application/pdf' })] } });
  });
};
/** Lets a save that WAS accepted reach the data source before "none was" is asserted. */
// eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was written
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const notice = () => screen.queryByTestId('upload-in-flight-notice');

afterEach(cleanup);

function Session({ dataSource }: { dataSource: unknown }) {
  const inline = useInlineEdit()!;
  return (
    <>
      <button type="button" onClick={() => inline.enter()}>enter</button>
      {inline.editing && (
        <InlineFieldInput field={FIELD} value={inline.draft.signed_copy} onChange={(v) => inline.setField('signed_copy', v)} compact />
      )}
      <InlineEditSaveBar dataSource={dataSource} objectName={OBJECT} recordId="r1" data={record} />
    </>
  );
}

function renderBar(adapter: UploadAdapter) {
  const dataSource = { update: vi.fn(async () => ({})) };
  render(
    <UploadProvider adapter={adapter}>
      <InlineEditProvider canEdit>
        <InlineEditUploadGateProvider>
          <Session dataSource={dataSource} />
        </InlineEditUploadGateProvider>
      </InlineEditProvider>
    </UploadProvider>,
  );
  fireEvent.click(screen.getByText('enter'));
  return dataSource;
}

describe('the save bar waits for an upload (objectstack#44729)', () => {
  it('Save and Cmd/Ctrl+Enter write nothing mid-upload, and the file id after it', async () => {
    const { adapter, settle } = deferredUpload();
    const ds = renderBar(adapter);
    // CONTROL: before a pick the bar is an ordinary one.
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(notice()).toBeNull();

    await pick();
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    fireEvent.click(screen.getAllByRole('button', { name: UPLOADING }).at(-1)!);
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was written
    await flush();
    expect(ds.update).not.toHaveBeenCalled();
    // The session is still open: an empty draft must not read as "nothing to save".
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: UPLOADING }).at(-1)!).toBeDisabled();
    expect(notice()).toHaveTextContent(REASON);
    // Cancel stays the way out of a slow upload.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

    await settle();
    expect(notice()).toBeNull();
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'r1', { signed_copy: 'file_123' }]);
  });

  it('a failed upload releases Save', async () => {
    const { adapter, fail } = deferredUpload();
    renderBar(adapter);
    await pick();
    expect(notice()).not.toBeNull();
    await fail();
    expect(notice()).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

describe('the single-field in-place editor waits for an upload (objectstack#44729)', () => {
  function renderEditor(adapter: UploadAdapter) {
    const dataSource = { update: vi.fn(async () => ({})) };
    const onClose = vi.fn();
    render(
      <UploadProvider adapter={adapter}>
        <button type="button" data-testid="elsewhere">elsewhere</button>
        <FieldInPlaceEditor
          name="signed_copy"
          field={FIELD}
          record={record}
          writer={{ dataSource, objectName: OBJECT, recordId: 'r1' }}
          onClose={onClose}
        />
      </UploadProvider>,
    );
    return { dataSource, onClose };
  }
  const layer = () => document.querySelector('[data-field-in-place-editor="signed_copy"]') as HTMLElement | null;
  const clickElsewhere = async () => {
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields a macrotask: the layer listens for an outside press from the tick after it opened
    await flush();
    const target = screen.getByTestId('elsewhere');
    fireEvent.pointerDown(target);
    fireEvent.mouseDown(target);
    fireEvent.click(target);
  };

  it('a click elsewhere and Enter keep the editor open mid-upload, and save the file id after it', async () => {
    const { adapter, settle } = deferredUpload();
    const { dataSource, onClose } = renderEditor(adapter);
    await waitFor(() => expect(layer()).not.toBeNull());
    await pick();
    await clickElsewhere();
    fireEvent.keyDown(layer()!, { key: 'Enter' });
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was written and the editor stayed
    await flush();
    expect(dataSource.update).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(layer()).toHaveTextContent(REASON);

    await settle();
    expect(notice()).toBeNull();
    await clickElsewhere();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'r1', { signed_copy: 'file_123' }]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('Esc still discards mid-upload, and the late file is never written', async () => {
    const { adapter, settle } = deferredUpload();
    const { dataSource, onClose } = renderEditor(adapter);
    await waitFor(() => expect(layer()).not.toBeNull());
    await pick();
    fireEvent.keyDown(layer()!, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await settle();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the late file is never written
    await flush();
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});

describe('the record overlay waits for an upload (objectstack#44729)', () => {
  it('its per-field save is not called mid-upload, and gets the file id after it', async () => {
    const { adapter, settle } = deferredUpload();
    const onFieldSave = vi.fn(async () => {});
    render(
      <UploadProvider adapter={adapter}>
        <RecordDetailPanel
          objectName={OBJECT}
          recordId="r1"
          record={{ ...record, signed_copy: 'file_old' }}
          objectSchema={{ fields: { name: { type: 'text', label: 'Name' }, signed_copy: FIELD } }}
          onFieldSave={onFieldSave}
        />
      </UploadProvider>,
    );
    fireEvent.doubleClick((await screen.findAllByTitle('Double-click to edit'))[0]);
    await waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull());
    await pick();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing was written
    await flush();
    expect(onFieldSave).not.toHaveBeenCalled();
    expect(notice()).toHaveTextContent(REASON);
    await settle();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onFieldSave).toHaveBeenCalledWith('signed_copy', 'file_123'));
  });
});
