/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45351: when a file in a line finished uploading, the grid put
 * every line back as it was when the file was picked, and Save wrote that.
 *
 * Driven through the real hosts and the real file cell; only the upload
 * transport is faked, and it ends when the test says so. Every case reads what
 * Save sends, for that is what was wrong.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { notifyDataChanged, RecordChangesProvider, RecordContextProvider, SchemaRenderer, SchemaRendererProvider, useDroppableRecordChanges } from '@object-ui/react';
import { registerAllFields, UploadProvider, type UploadAdapter } from '@object-ui/fields';
import { RecordBodyTableEditor, RecordEditSessionContext } from './RecordBodyTableEditor';
import './index';

registerAllFields();
afterEach(cleanup);

type Row = Record<string, any>;
type Host = 'the lines block' | 'the master-detail form';

const SCHEMAS: Record<string, unknown> = {
  po: { name: 'po', fields: { ref: { type: 'text', label: 'Ref' } } },
  po_line: {
    name: 'po_line',
    fields: {
      label: { type: 'text', label: 'Line' },
      receipt: { type: 'file', label: 'Receipt' },
      po: { type: 'master_detail', label: 'PO', reference: 'po' },
    },
  },
};
const COLUMNS = [
  { name: 'label', label: 'Line', type: 'text' },
  { name: 'receipt', label: 'Receipt', type: 'file' },
];
const line = (id: string, label: string, po = 'p1'): Row => ({ id, label, receipt: null, po });

/** Upload transport that ends one file at a time, on demand. */
function heldUploads() {
  const ends = new Map<string, () => void>();
  const adapter: UploadAdapter = {
    name: 'deferred',
    upload: async (f) => {
      const name = (f as File).name;
      await new Promise<void>((resolve) => ends.set(name, resolve));
      return { url: 'https://cdn.example/x', name, size: f.size, mimeType: f.type, meta: { fileId: `file_${name}` } };
    },
  };
  return { adapter, end: (name: string) => act(async () => { ends.get(name)!(); }) };
}

function PageDiscard() {
  const { droppable, discard } = useDroppableRecordChanges();
  return <button type="button" disabled={!droppable} onClick={discard}>Page discard</button>;
}

async function mount(host: Host) {
  const stored: Record<string, Row[]> = {
    p1: [line('l1', 'one'), line('l2', 'two')],
    p2: [line('m1', 'other', 'p2')],
  };
  const reads = { hold: false, held: [] as Array<() => void> };
  const batchTransaction = vi.fn(async (ops: any[]) => ({
    results: ops.map((op) => {
      const row = { id: op.id ?? 'created', ...op.data };
      if (op.object === 'po_line') stored.p1 = [...stored.p1.filter((r) => r.id !== row.id), { ...stored.p1.find((r) => r.id === row.id), ...row }];
      return row;
    }),
  }));
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name] ?? null),
    findOne: vi.fn(async () => ({ id: 'p1', ref: 'PO-1' })),
    find: vi.fn(async (_object: string, query: any) => {
      const data = stored[JSON.stringify(query.$filter).includes('p2') ? 'p2' : 'p1'].map((r) => ({ ...r }));
      if (reads.hold) await new Promise<void>((resolve) => reads.held.push(resolve));
      return { data };
    }),
    batchTransaction,
  };
  const uploads = heldUploads();
  const node = (record: string) => (host === 'the lines block'
    ? { type: 'record:line_items', childObject: 'po_line', relationshipField: 'po', parentObject: 'po', parentId: record, columns: COLUMNS }
    : { type: 'object-master-detail-form', objectName: 'po', mode: 'edit', recordId: record, fields: ['ref'], details: [{ childObject: 'po_line', relationshipField: 'po', title: 'Lines', columns: COLUMNS }] });
  const tree = (record: string) => (
    <UploadProvider adapter={uploads.adapter}>
      <RecordChangesProvider>
        <PageDiscard />
        <SchemaRendererProvider dataSource={dataSource as never}>
          <SchemaRenderer schema={node(record) as never} />
        </SchemaRendererProvider>
      </RecordChangesProvider>
    </UploadProvider>
  );
  const view = render(tree('p1'));
  const cells = () => screen.queryAllByLabelText('Line') as HTMLInputElement[];
  const shown = () => cells().map((el) => el.value);
  const saveButton = () => (host === 'the lines block'
    ? screen.getByRole('button', { name: /^(Save|Uploading…)$/ })
    : screen.getByTestId('md-form-submit'));
  await waitFor(() => expect(shown()).toEqual(['one', 'two']));
  // The block's Save waits for a change; the form's for its header record.
  if (host === 'the master-detail form') await waitFor(() => expect(saveButton()).toBeEnabled());

  return {
    shown, end: uploads.end, reads,
    pick: (i: number, name: string) => act(async () => {
      fireEvent.change(cells()[i].closest('tr')!.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], name)] } });
    }),
    type: (i: number, value: string) => act(async () => { fireEvent.change(cells()[i], { target: { value } }); }),
    add: () => act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); }),
    remove: (i: number) => act(async () => { fireEvent.click(screen.getByTestId(`line-items-remove-${i}`)); }),
    /** What each line's file cell shows. */
    files: () => cells().map((el) => {
      const tr = el.closest('tr')!;
      return tr.querySelector('[data-testid="file-cell-uploading"]') ? 'uploading' : tr.querySelector('[data-testid="file-cell-chip"]')?.textContent ?? null;
    }),
    discard: () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Page discard' })); }),
    /** Someone else saved: the lines are read again in place. */
    reread: async (lines: Row[]) => {
      stored.p1 = lines;
      await act(async () => { notifyDataChanged({ objectName: 'po_line' }); });
      if (reads.hold) await waitFor(() => expect(reads.held.length).toBeGreaterThan(0));
      else await waitFor(() => expect(shown()).toEqual(lines.map((r) => r.label)));
    },
    /** The held read answers. */
    answer: async () => {
      reads.hold = false;
      await act(async () => { reads.held.forEach((resolve) => resolve()); });
    },
    /** Someone else saved while another record is on screen. */
    storeP1: (lines: Row[]) => { stored.p1 = lines; },
    goTo: async (record: 'p1' | 'p2') => {
      view.rerender(tree(record));
      await waitFor(() => expect(shown()).toEqual(stored[record].map((r) => r.label)));
    },
    /** Presses Save and answers what it sent for the lines. */
    saved: async () => {
      await waitFor(() => expect(saveButton()).toBeEnabled());
      await act(async () => { fireEvent.click(saveButton()); });
      await waitFor(() => expect(batchTransaction).toHaveBeenCalled());
      return batchTransaction.mock.calls.flatMap(([ops]) => ops)
        .filter((op) => op.object === 'po_line')
        .map((op) => ({ action: op.action, id: op.id, ...(op.data ? { data: op.data } : {}) }));
    },
  };
}

describe.each<Host>(['the lines block', 'the master-detail form'])('a file whose upload ends after the lines have changed, in %s', (host) => {
  it('text typed in another line is kept and saved', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    await m.type(1, 'TWO');
    await m.end('r1');
    expect(m.shown()).toEqual(['one', 'TWO']);
    expect(await m.saved()).toEqual([
      { action: 'update', id: 'l1', data: { receipt: 'file_r1' } },
      { action: 'update', id: 'l2', data: { label: 'TWO' } },
    ]);
  });

  it('a second file picked in another line is kept and saved', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    await m.pick(1, 'r2');
    await m.end('r1');
    await m.end('r2');
    expect(await m.saved()).toEqual([
      { action: 'update', id: 'l1', data: { receipt: 'file_r1' } },
      { action: 'update', id: 'l2', data: { receipt: 'file_r2' } },
    ]);
  });

  // objectstack#45503: a line is drawn by which line it is, not by its place.
  it('the upload, then the name of the file, stay on the line when a line above is removed', async () => {
    const m = await mount(host);
    await m.pick(1, 'r2');
    await m.remove(0);
    expect(m.shown()).toEqual(['two']);
    expect(m.files()).toEqual(['uploading']);
    await m.end('r2');
    expect(m.files()).toEqual(['r2']);
  });

  it('lines read again meanwhile stay as read, and the file goes to its own line', async () => {
    const m = await mount(host);
    await m.pick(1, 'r2');
    await m.reread([line('l3', 'three'), line('l2', 'two, by someone else')]);
    await m.end('r2');
    expect(m.shown()).toEqual(['three', 'two, by someone else']);
    expect(await m.saved()).toEqual([{ action: 'update', id: 'l2', data: { receipt: 'file_r2' } }]);
  });

  it('a line someone else deleted does not come back, and no other line gets its file', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    await m.reread([line('l2', 'two'), line('l3', 'three')]);
    await m.end('r1');
    expect(m.shown()).toEqual(['two', 'three']);
    // An edit, so that Save has something to send either way.
    await m.type(1, 'THREE');
    expect(await m.saved()).toEqual([{ action: 'update', id: 'l3', data: { label: 'THREE' } }]);
  });

  it('a file that lands while the lines are being read again is not lost', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    m.reads.hold = true;
    await m.reread([line('l1', 'one'), line('l2', 'two')]);
    await m.end('r1');
    await m.answer();
    expect(await m.saved()).toEqual([{ action: 'update', id: 'l1', data: { receipt: 'file_r1' } }]);
  });

  it('another record keeps its own lines', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    await m.goTo('p2');
    await m.end('r1');
    expect(m.shown()).toEqual(['other']);
    await m.type(0, 'OTHER');
    expect(await m.saved()).toEqual([{ action: 'update', id: 'm1', data: { label: 'OTHER' } }]);
  });

  it('a record left and opened again shows its lines as read, not as they were at the pick', async () => {
    const m = await mount(host);
    await m.pick(0, 'r1');
    await m.goTo('p2');
    m.storeP1([line('l1', 'one, by someone else')]);
    await m.goTo('p1');
    await m.end('r1');
    expect(m.shown()).toEqual(['one, by someone else']);
  });
});

describe('a file whose upload ends after its edit is over', () => {
  it('the master-detail form: a new line keeps the name of its file when its save gives it an id', async () => {
    const m = await mount('the master-detail form');
    await m.add();
    await m.type(2, 'new');
    await m.pick(2, 'r3');
    await m.end('r3');
    expect(await m.saved()).toMatchObject([{ action: 'create', data: { label: 'new', receipt: 'file_r3' } }]);
    await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeEnabled());
    expect(m.files()).toEqual([null, null, 'r3']);
  });

  it('the lines block: discarded lines stay discarded, the file with them', async () => {
    const m = await mount('the lines block');
    await m.type(1, 'TWO');
    await m.pick(0, 'r1');
    await m.discard();
    await m.end('r1');
    expect(m.shown()).toEqual(['one', 'two']);
    expect(screen.queryByTestId('file-cell-chip')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    // The lines still take a file picked after the discard.
    await m.pick(0, 'r2');
    await m.end('r2');
    expect(await m.saved()).toEqual([{ action: 'update', id: 'l1', data: { receipt: 'file_r2' } }]);
  });

  it('the record page: a table whose edit was cancelled reports no change', async () => {
    const uploads = heldUploads();
    const reportDirty = vi.fn();
    const dataSource = {
      getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name] ?? null),
      find: vi.fn(async () => ({ data: [line('l1', 'one')] })),
      onMutation: () => () => {},
    };
    const session = { register: () => () => {}, reportDirty, saving: false };
    const page = (editing: boolean) => (
      <UploadProvider adapter={uploads.adapter}>
        <RecordContextProvider objectName="po" recordId="p1" dataSource={dataSource as never}>
          <RecordEditSessionContext.Provider value={session}>
            {editing && <RecordBodyTableEditor objectName="po_line" relationshipField="po" />}
          </RecordEditSessionContext.Provider>
        </RecordContextProvider>
      </UploadProvider>
    );
    const { container, rerender } = render(page(true));
    const pick = async (name: string) => {
      await waitFor(() => expect(container.querySelector('input[type="file"]')).not.toBeNull());
      await act(async () => {
        fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], name)] } });
      });
    };
    // CONTROL: while the edit is open the file is a change.
    await pick('r1');
    await uploads.end('r1');
    expect(reportDirty).toHaveBeenCalledWith('po_line.po', true);
    reportDirty.mockClear();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Remove r1$/ })); });
    reportDirty.mockClear();
    await pick('r2');
    rerender(page(false));
    await uploads.end('r2');
    expect(reportDirty).not.toHaveBeenCalled();
  });
});
