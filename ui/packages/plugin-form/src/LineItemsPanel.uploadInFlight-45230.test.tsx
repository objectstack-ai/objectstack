/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45230 — Save on a `record:line_items` waits for a file that is
 * still uploading in one of its lines. A picked file is in its line only once
 * its upload settles, so a Save before that wrote the line without it and
 * reported success. The file cell is the shipping one; only the upload
 * transport is faked, and it settles when the test says so.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { registerAllFields, UploadProvider, useUploadGate, UploadGateProvider, type UploadAdapter } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

registerAllFields();

const REASON = 'Wait for the upload to finish before saving.';

const schema = {
  childObject: 'po_line',
  relationshipField: 'po',
  parentObject: 'po',
  parentId: 'p1',
  columns: [
    { name: 'note', label: 'Note', type: 'text' },
    { name: 'receipt', label: 'Receipt', type: 'file' },
  ],
} as any;

/** A page around the block that holds its own Save on the same kind of gate. */
function Page({ children }: { children: React.ReactNode }) {
  const gate = useUploadGate();
  return (
    <UploadGateProvider gate={gate}>
      <button type="button" disabled={gate.uploading}>Page save</button>
      {children}
    </UploadGateProvider>
  );
}

async function mount() {
  let settle!: () => void;
  let fail!: (e: Error) => void;
  const transport = new Promise<void>((resolve, reject) => { settle = resolve; fail = reject; });
  const adapter: UploadAdapter = {
    name: 'deferred',
    upload: async (f) => {
      await transport;
      return { url: 'https://cdn.example/x', name: (f as File).name, size: f.size, mimeType: f.type, meta: { fileId: 'file_123' } };
    },
  };
  const batchTransaction = vi.fn(async (ops: any[]) => ({ results: ops.map((op) => ({ id: op.id, ...op.data })) }));
  const dataSource: any = {
    getObjectSchema: vi.fn().mockResolvedValue(null),
    find: vi.fn(async () => ({ data: [{ id: 'l1', note: 'stored', receipt: null }] })),
    batchTransaction,
  };
  const { container } = render(
    <UploadProvider adapter={adapter}>
      <SchemaRendererProvider dataSource={dataSource}>
        <Page>
          <LineItemsPanel schema={schema} />
        </Page>
      </SchemaRendererProvider>
    </UploadProvider>,
  );
  const fileInput = () => container.querySelector('input[type="file"]') as HTMLInputElement;
  await waitFor(() => expect(fileInput()).not.toBeNull());
  // An edit of another cell, so Save is on before the file is picked.
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'typed' } });
  });
  await waitFor(() => expect(blockSave()).toBeEnabled());
  await act(async () => {
    fireEvent.change(fileInput(), {
      target: { files: [new File(['x'], 'receipt.pdf', { type: 'application/pdf' })] },
    });
  });
  return { batchTransaction, settle, fail };
}

const blockSave = () => screen.getByRole('button', { name: /^(Save|Saving…|Uploading…)$/ });

/**
 * Press Save the way a call that does not come from the button's own click
 * reaches it: the handler itself, which the disabled button would not run.
 */
async function pressSaveAnyway() {
  const button = blockSave();
  const props = Object.entries(button).find(([key]) => key.startsWith('__reactProps$'))?.[1] as { onClick: () => Promise<void> };
  await act(async () => { await props.onClick(); });
}

describe('LineItemsPanel: Save waits for a file uploading in a line (objectstack#45230)', () => {
  it('writes nothing before the upload ends, says why, and writes the new file after it', async () => {
    const { batchTransaction, settle } = await mount();

    // `save` is awaited to its end, so an accepted one would have written here.
    await pressSaveAnyway();
    expect(batchTransaction).not.toHaveBeenCalled();
    expect(blockSave()).toBeDisabled();
    expect(blockSave()).toHaveTextContent('Uploading…');
    expect(screen.getByTestId('upload-in-flight-notice')).toHaveTextContent(REASON);
    // The page's own Save is a second button, and it still sees this upload.
    expect(screen.getByRole('button', { name: 'Page save' })).toBeDisabled();

    await act(async () => settle());
    await waitFor(() => expect(blockSave()).toBeEnabled());
    expect(screen.queryByTestId('upload-in-flight-notice')).toBeNull();
    expect(screen.getByRole('button', { name: 'Page save' })).toBeEnabled();

    fireEvent.click(blockSave());
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const line = batchTransaction.mock.calls[0][0].find((op: any) => op.object === 'po_line');
    expect(line).toMatchObject({ action: 'update', id: 'l1', data: { note: 'typed', receipt: 'file_123' } });
  });

  it('a failed upload releases Save, and the other edits are written', async () => {
    const { batchTransaction, fail } = await mount();
    expect(blockSave()).toBeDisabled();

    await act(async () => fail(new Error('network down')));
    await waitFor(() => expect(blockSave()).toBeEnabled());
    expect(screen.queryByTestId('upload-in-flight-notice')).toBeNull();

    fireEvent.click(blockSave());
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const line = batchTransaction.mock.calls[0][0].find((op: any) => op.object === 'po_line');
    expect(line).toMatchObject({ action: 'update', id: 'l1', data: { note: 'typed' } });
    expect(line.data).not.toMatchObject({ receipt: expect.anything() });
  });
});
