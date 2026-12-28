/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46431 — an object's list page whose lookup column names records
 * the reader may not open reads them in one request, not one per row, and draws
 * no raw id on the way: the table on a computer, the cards on a phone, the
 * gallery, the two short faces a list takes in a page region, and a grid or a
 * gallery that stands without a list page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectGrid } from '@object-ui/plugin-grid';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';
import { ObjectGallery } from '../ObjectGallery';
import '../index';

registerAllFields();
const WIDTH = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
afterEach(() => { cleanup(); setWidth(WIDTH); });

const SCHEMAS: Record<string, unknown> = {
  bill_line: {
    name: 'bill_line', label: 'Bill line', nameField: 'product',
    fields: {
      product: { type: 'text', label: 'Product' },
      bill: { type: 'lookup', label: 'Purchase bill', reference: 'bill' },
    },
  },
  bill: { name: 'bill', label: 'Bill', nameField: 'number', fields: { number: { type: 'text', label: 'Number' } } },
};
const RESTRICTED = 'Restricted record';
const FACES = ['table', 'phone cards', 'gallery', 'compact rows', 'capped rows', 'grid alone', 'grid alone on a phone', 'gallery alone'] as const;
type Face = typeof FACES[number];
type NameRead = (ids: any[]) => Promise<unknown>;
const page = (data: unknown[], more: Record<string, unknown> = {}) => ({ data, total: data.length, hasMore: false, ...more });
let run = 0;

/** Ten lines of ten bills. Each case has bills of its own: a cell keeps what it read for the whole page. */
function mount(face: Face, { names, own, numbered = false }: { names: NameRead; own?: (id: string) => unknown; numbered?: boolean }) {
  setWidth(face.includes('phone') ? 390 : 1280);
  run += 1;
  const bills = Array.from({ length: 10 }, (_, i) => `bill_${run}_${i}`);
  const rows = bills.map((bill, i) => ({ id: `l${i}`, product: `Part ${i}`, bill: numbered ? run * 1000 + i : bill }));
  const seen = new Set<string>();
  const watch = new MutationObserver(() => bills.forEach((bill) => { if (document.body.textContent?.includes(bill)) seen.add(bill); }));
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
    peekObjectSchema: (name: string) => SCHEMAS[name],
    find: vi.fn((object: string, params: any) => (object === 'bill' ? names(params.$filter.id.$in) : Promise.resolve(page(rows.map((row) => ({ ...row })))))),
    findOne: vi.fn(async (_object: string, id: string) => own?.(id) ?? null),
  };
  const columns = [{ field: 'product', label: 'Product' }, { field: 'bill', label: 'Purchase bill', type: 'lookup' }];
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        {face.startsWith('grid alone')
          ? <ObjectGrid schema={{ type: 'object-grid', objectName: 'bill_line', columns } as any} dataSource={dataSource} />
          : face === 'gallery alone'
          ? <ObjectGallery schema={{ type: 'object-gallery', objectName: 'bill_line', gallery: { titleField: 'product', visibleFields: ['bill'] } } as any} dataSource={dataSource} />
          : (
            <ListView
              dataSource={dataSource}
              compact={face === 'compact rows'}
              capped={face === 'capped rows'}
              schema={{
                type: 'list-view', objectName: 'bill_line', fields: ['product', 'bill'], columns,
                viewType: face === 'gallery' ? 'gallery' : 'grid',
                ...(face === 'capped rows' ? { pagination: { pageSize: 10 } } : {}),
                ...(face === 'gallery' ? { gallery: { titleField: 'product', visibleFields: ['bill'] } } : {}),
              } as any}
            />
          )}
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return {
    bills,
    rawIdsSeen: () => { watch.disconnect(); return [...seen]; },
    reads: () => ({
      names: dataSource.find.mock.calls.filter(([object]: [string]) => object === 'bill').length,
      own: dataSource.findOne.mock.calls.length,
    }),
  };
}
const refusal = (httpStatus: number, code?: string) => Object.assign(new Error('refused'), { httpStatus, ...(code ? { code } : {}) });
/** Runs every effect the last render left behind: a cell's own read starts in one. */
const flush = () => act(async () => {});

describe.each(FACES)('[#46431] %s', (face) => {
  it('ten bills the reader may not open cost one read, and no raw id is drawn on the way', async () => {
    const list = mount(face, { names: async () => page([]) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
    if (face.endsWith('rows')) expect(screen.getAllByTestId(`list-${face.replace(' rows', '')}-row`)).toHaveLength(10);
  });

  it('an object the reader may not read at all costs one refused read', async () => {
    const list = mount(face, { names: async () => { throw refusal(403, 'PERMISSION_DENIED'); } });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('a bill the read did name is drawn by its name, with no read of its own', async () => {
    const list = mount(face, { names: async (ids) => page(ids.slice(0, 4).map((id) => ({ id, number: `PB-${id.split('_')[2]}` }))) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(6));
    expect(screen.getAllByText(/^PB-\d$/)).toHaveLength(4);
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('a bill whose id is a number is asked for by the number', async () => {
    const asked: unknown[] = [];
    mount(face, { numbered: true, names: async (ids) => { asked.push(...ids); return page([]); } });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    expect(asked.map((id) => typeof id)).toEqual(Array(10).fill('number'));
  });

  it.each<[string, NameRead]>([
    ['failed', async () => { throw new Error('503'); }],
    ['was refused by a proxy, with a bare 403', async () => { throw refusal(403); }],
    ['was cut short', async (ids) => page([{ id: ids[0], number: 'PB-0' }], { total: ids.length, hasMore: true })],
    ['says there is more, whatever it counts', async () => page([], { hasMore: true })],
    ['counts more than it holds', async (ids) => page([], { total: ids.length })],
    ['holds a record without an id', async () => page([{ number: 'PB-X' }])],
    ['does not say it is complete', async () => ({ data: [] })],
    ['answers with other records', async () => page([{ id: 'other', number: 'PB-X' }])],
  ])('a read that %s settles nothing: every name still resolves', async (_why, names) => {
    const list = mount(face, { names, own: (id) => ({ id, number: `PB-${id.split('_')[2]}` }) });
    for (let i = 0; i < 10; i += 1) expect(await screen.findByText(`PB-${i}`)).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).toBeNull();
    expect(list.reads().own).toBeGreaterThanOrEqual(9);
  });
});

// The definitions a page has read are kept for all its lists, so this one is an object of its own.
it('[#46431] a definition of the bills that never comes holds no cell back', async () => {
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'slow_bill'
      ? new Promise(() => {})
      : { name, label: 'Line', nameField: 'product', fields: { product: { type: 'text' }, bill: { type: 'lookup', reference: 'slow_bill' } } })),
    find: vi.fn((object: string, params: any) => Promise.resolve(object === 'slow_bill'
      ? page(params.$filter.id.$in.slice(0, 1).map((id: string) => ({ id, name: 'Bill one' })))
      : page([{ id: 's1', product: 'Part 1', bill: 'slow_1' }, { id: 's2', product: 'Part 2', bill: 'slow_2' }]))),
    findOne: vi.fn(async () => null),
  };
  setWidth(1280);
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource}>
        <ObjectGrid schema={{ type: 'object-grid', objectName: 'slow_line', columns: [{ field: 'product' }, { field: 'bill', type: 'lookup' }] } as any} dataSource={dataSource} />
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  expect(await screen.findByText('Bill one')).toBeInTheDocument();
  expect(screen.getByText(RESTRICTED)).toBeInTheDocument();
  expect(dataSource.findOne).not.toHaveBeenCalled();
});
