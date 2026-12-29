/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45719 — a pick on a saved line leaves a field alone while its
 * `readonlyWhen` holds on the line AS STORED, because the save leaves it out.
 * Each surface that mounts the line grid hands it the stored lines, and the
 * edit form that stays open hands over what its last save stored, whether or
 * not the lines have been read again since.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { notifyDataChanged, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

type Row = Record<string, any>;
type Surface = 'form' | 'panel' | 'page';

const PRODUCTS: Row[] = [
  { id: 'p1', name: 'Widget', list_price: 25 },
  { id: 'p2', name: 'Gadget', list_price: 50 },
  { id: 'p9', name: 'Old one', list_price: 1 },
];
const STORED: Row = { id: 'l1', order: 'o1', stage: 'active', product: 'p9', price: 7 };

async function mount(surface: Surface, readonlyWhen: string, lines: Row[] = [STORED]) {
  const schemas: Record<string, unknown> = {
    order: { name: 'order', fields: { name: { type: 'text', label: 'Name' } } },
    product: { name: 'product', nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, list_price: { type: 'number', label: 'List price' } } },
    order_line: {
      name: 'order_line',
      fields: {
        order: { type: 'master_detail', label: 'Order', reference: 'order' },
        stage: { type: 'text', label: 'Stage' },
        product: { type: 'lookup', label: 'Product', reference: 'product', lookupAutofill: [{ source: 'list_price', target: 'price', overwrite: true }] },
        price: { type: 'number', label: 'Price', readonlyWhen },
      },
    },
  };
  const stored = lines.map((r) => ({ ...r }));
  // How the lines' next reads answer.
  const reading: { mode: 'answer' | 'pending' | 'fail' } = { mode: 'answer' };
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => schemas[name]),
    find: vi.fn(async (name: string, params?: { $filter?: { id?: { $in?: unknown[] } } }) => {
      if (name === 'product') {
        const wanted = params?.$filter?.id?.$in;
        const data = PRODUCTS.filter((r) => !wanted || wanted.includes(r.id));
        return { data: data.map((r) => ({ ...r })), total: data.length };
      }
      if (reading.mode === 'pending') return new Promise(() => {});
      if (reading.mode === 'fail') throw new Error('unreachable');
      return { data: stored.map((r) => ({ ...r })), total: stored.length };
    }),
    findOne: vi.fn(async (name: string, id: string) =>
      name === 'product' ? { ...PRODUCTS.find((r) => r.id === id) } : { id: 'o1', name: 'First' }),
    create: vi.fn(),
    update: vi.fn(),
    batchTransaction: vi.fn(async (ops: any[]) => ({
      results: ops.map((op) => {
        if (op.object !== 'order_line') return { id: 'o1' };
        if (op.action === 'create') {
          const created = { id: `new${stored.length}`, ...op.data };
          stored.push(created);
          return { ...created };
        }
        return Object.assign(stored.find((r) => r.id === op.id)!, op.data);
      }),
    })),
    onMutation: () => () => {},
  };
  const session = { register: () => () => {}, reportDirty: () => {}, saving: false } as unknown as RecordEditSession;
  const { container } = render(
    <SchemaRendererProvider dataSource={dataSource}>
      {surface === 'form' ? (
        <MasterDetailForm
          dataSource={dataSource}
          schema={{ type: 'object-master-detail-form', objectName: 'order', mode: 'edit', recordId: 'o1', details: [{ childObject: 'order_line', relationshipField: 'order' }] } as any}
        />
      ) : surface === 'panel' ? (
        <LineItemsPanel schema={{ childObject: 'order_line', relationshipField: 'order', parentObject: 'order', parentId: 'o1', columns: ['stage', 'product', 'price'].map((name) => ({ name, ...(schemas.order_line as any).fields[name] })) } as any} />
      ) : (
        <RecordContextProvider {...({ objectName: 'order', recordId: 'o1', data: { id: 'o1' }, objectSchema: schemas.order, dataSource } as any)}>
          <RecordEditSessionContext.Provider value={session}>
            <RecordBodyTableEditor {...({ id: 'lines', objectName: 'order_line', relationshipField: 'order' } as any)} />
          </RecordEditSessionContext.Provider>
        </RecordContextProvider>
      )}
    </SchemaRendererProvider>,
  );
  await screen.findAllByTestId(lines.length > 0 ? 'lookup-trigger' : 'line-items-add');
  if (lines.length > 0) await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalledWith('product'));
  const cell = (label: string) => screen.getAllByLabelText(label).find((el) => el instanceof HTMLInputElement) as HTMLInputElement;
  return {
    dataSource,
    reading,
    price: () => cell('Price').value,
    type: (label: string, value: string) => act(async () => { fireEvent.change(cell(label), { target: { value } }); }),
    pick: async (name: string) => {
      await act(async () => { fireEvent.click(screen.getAllByTestId('lookup-trigger')[0]); });
      const option = await waitFor(() => {
        const el = screen.getAllByRole('option').find((o) => (o.getAttribute('title') ?? o.textContent ?? '').includes(name));
        if (!el) throw new Error(`${name} not offered`);
        return el;
      });
      await act(async () => { fireEvent.click(option); });
      await waitFor(() => expect(screen.getAllByTestId('lookup-trigger')[0].textContent).toContain(name));
    },
    save: async () => {
      const before = dataSource.batchTransaction.mock.calls.length;
      await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeEnabled());
      await act(async () => { fireEvent.submit(container.querySelector('form')!); });
      await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(before + 1));
      await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeEnabled());
      return dataSource.batchTransaction.mock.calls[before][0] as any[];
    },
  };
}

describe.each<[string, Surface]>([
  ['the master-detail edit form', 'form'],
  ['the line items block', 'panel'],
  ["the record page's line table", 'page'],
])('%s hands the grid the stored lines (objectstack#45719)', (_name, surface) => {
  it('a rule the stored line meets keeps the field, also after a typed edit made it false', async () => {
    const lines = await mount(surface, "record.stage == 'active'");
    await lines.type('Stage', 'draft');
    await lines.pick('Widget');
    expect(lines.price()).toBe('7');
  });

  it('CONTROL: a rule only an unsaved pick met is gone with it, and the next pick fills', async () => {
    const lines = await mount(surface, "record.product == 'p2'");
    await lines.pick('Gadget');
    expect(lines.price()).toBe('7');
    await lines.pick('Widget');
    expect(lines.price()).toBe('25');
  });
});

describe('an edit form that stays open after a save judges the next pick on what that save stored (objectstack#45719)', () => {
  it.each(['not asked for', 'pending', 'fail'] as const)('lines read again: %s', async (reread) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lines = await mount('form', "record.product == 'p2'");
    await lines.pick('Gadget');
    expect(await lines.save()).toEqual([{ object: 'order_line', action: 'update', id: 'l1', data: { product: 'p2' } }]);

    if (reread !== 'not asked for') {
      lines.reading.mode = reread;
      const reads = lines.dataSource.find.mock.calls.filter((c: any[]) => c[0] === 'order_line').length;
      await act(async () => { notifyDataChanged({ objectName: 'order_line' }); });
      await waitFor(() => expect(lines.dataSource.find.mock.calls.filter((c: any[]) => c[0] === 'order_line').length).toBe(reads + 1));
      if (reread === 'fail') await waitFor(() => expect(warned).toHaveBeenCalledWith(expect.stringContaining('could not re-read the lines'), expect.anything()));
    }

    // Stored with p2 now, so the server drops a price sent with the next pick.
    await lines.pick('Widget');
    expect(lines.price()).toBe('7');
    expect(await lines.save()).toEqual([{ object: 'order_line', action: 'update', id: 'l1', data: { product: 'p1' } }]);
  });

  it('a line is judged as new until its first save, and as stored from then on', async () => {
    const lines = await mount('form', "record.product == 'p2'", []);
    await act(async () => { fireEvent.click(screen.getByTestId('line-items-add')); });
    await lines.pick('Gadget');
    expect(lines.price()).toBe('50');
    await lines.save();

    await lines.pick('Widget');
    expect(lines.price()).toBe('50');
  });
});
