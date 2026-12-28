/**
 * objectstack#46374 — a related list whose lookup column names records the
 * reader may not open asks for all of them in its one read of the names, and
 * no cell asks again: not at a computer, in the tab's grid, nor on a phone's
 * cards. Through the real list, table, grid and gallery, which `plugin-detail`
 * cannot import.
 *
 * 1. An id the answered, complete read did not name is "Restricted record" at
 *    once, and its raw id is never drawn on the way.
 * 2. A read refused with the server's `PERMISSION_DENIED` settles every id: the
 *    reader may not read the object, and one record is refused by the same rule.
 * 3. A name read that failed, was refused for another reason, was cut short, or
 *    does not say it is complete settles nothing: each cell reads its own
 *    record, as without the list.
 * 4. A deleted record keeps its face: "Restricted record", which the reader's
 *    own read of a record that does not exist has always drawn.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-list';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RelatedList } from '@object-ui/plugin-detail';
import { RelatedListEnlargedContext } from '../../../../plugin-detail/src/relatedListCompact';
import { SchemaRendererProvider } from '@object-ui/react';

registerAllFields();
const WIDTH = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
afterEach(() => { cleanup(); setWidth(WIDTH); });

const SCHEMAS: Record<string, unknown> = {
  bill_line: {
    name: 'bill_line', label: 'Bill line', nameField: 'product',
    fields: {
      product: { type: 'text', label: 'Product' },
      order: { type: 'lookup', label: 'Order', reference: 'order' },
      bill: { type: 'lookup', label: 'Purchase bill', reference: 'bill' },
    },
  },
  bill: { name: 'bill', label: 'Bill', nameField: 'number', fields: { number: { type: 'text', label: 'Number' } } },
};

const RESTRICTED = 'Restricted record';
let run = 0;

type NameRead = (ids: string[]) => Promise<unknown>;
const page = (data: unknown[], more: Record<string, unknown> = {}) => ({ data, total: data.length, hasMore: false, ...more });

/** Ten lines of ten bills. Each case has bills of its own: a cell keeps what it read for the whole page. */
function mount({ width = 1280, enlarged = false, names, own, billDefinition = true }: { width?: number; enlarged?: boolean; names: NameRead; own?: (id: string) => unknown; billDefinition?: boolean }) {
  setWidth(width);
  run += 1;
  const bills = Array.from({ length: 10 }, (_, i) => `bill_${run}_${i}`);
  const rows = bills.map((bill, i) => ({ id: `l${i}`, product: `Part ${i}`, bill }));
  const held = new Set<string>();
  const seen = new Set<string>();
  const watch = new MutationObserver(() => bills.forEach((bill) => { if (document.body.textContent?.includes(bill)) seen.add(bill); }));
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => {
      if (name === 'bill' && !billDefinition) return new Promise(() => {});
      held.add(name);
      return SCHEMAS[name];
    }),
    // As the console's data source answers it: a definition it has read once.
    peekObjectSchema: (name: string) => (held.has(name) ? SCHEMAS[name] : undefined),
    find: vi.fn((object: string, params: any) => (object === 'bill'
      ? names(params.$filter.id.$in)
      : Promise.resolve(page(rows.map((row) => ({ ...row })))))),
    findOne: vi.fn(async (_object: string, id: string) => own?.(id) ?? null),
  };
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [], permissionSets: [],
    objects: { bill_line: { allowRead: true } as never, bill: { allowRead: true } as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedListEnlargedContext.Provider value={enlarged}>
          <RelatedList title="Bill lines" type="table" api="bill_line" objectName="bill_line" referenceField="order" parentId="o1"
            columns={['product', 'bill']} dataSource={dataSource} />
        </RelatedListEnlargedContext.Provider>
      </SchemaRendererProvider>
    </MePermissionsProvider>,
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

const FACES: Array<[string, { width: number; enlarged: boolean }]> = [
  ['the table on a computer', { width: 1280, enlarged: false }],
  ["the tab's grid on a computer", { width: 1280, enlarged: true }],
  ['the cards on a phone', { width: 390, enlarged: false }],
  ["the tab's cards on a phone", { width: 390, enlarged: true }],
];

describe.each(FACES)('[#46374] %s', (_name, face) => {
  it('ten bills the reader may not open cost one read, and no raw id is drawn on the way', async () => {
    const list = mount({ ...face, names: async () => page([]) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('an object the reader may not read at all costs one refused read, not one more per row', async () => {
    const list = mount({ ...face, names: async () => { throw refusal(403, 'PERMISSION_DENIED'); } });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('while the names are on their way a cell draws neither the id nor an answer', async () => {
    let answer: (value: unknown) => void = () => {};
    const list = mount({ ...face, names: () => new Promise((resolve) => { answer = resolve; }) });
    await waitFor(() => expect(document.querySelectorAll('[data-slot="pending-reference"]')).toHaveLength(10));
    await flush();
    expect(screen.queryByText(RESTRICTED)).toBeNull();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    await act(async () => { answer(page(list.bills.slice(0, 4).map((id, i) => ({ id, number: `PB-${i}` })))); });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(6));
    expect(screen.getByText('PB-3')).toBeInTheDocument();
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('rows read again are asked for again in one read, and stay "Restricted record" meanwhile', async () => {
    const answers: Array<(value: unknown) => void> = [];
    const list = mount({ ...face, names: () => new Promise((resolve) => { answers.push(resolve); }) });
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => { answers[0](page([])); });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    act(() => { window.dispatchEvent(new CustomEvent('objectui:related-changed', { detail: { objectName: 'bill_line' } })); });
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(screen.getAllByText(RESTRICTED)).toHaveLength(10);
    await act(async () => { answers[1](page(list.bills.map((id, i) => ({ id, number: `PB-${i}` })))); });
    expect(await screen.findByText('PB-9')).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).toBeNull();
    expect(list.reads()).toEqual({ names: 2, own: 0 });
  });

  it('an answer to rows that were read again since settles nothing for the new ones', async () => {
    const answers: Array<(value: unknown) => void> = [];
    const list = mount({ ...face, names: () => new Promise((resolve) => { answers.push(resolve); }) });
    await waitFor(() => expect(answers).toHaveLength(1));
    act(() => { window.dispatchEvent(new CustomEvent('objectui:related-changed', { detail: { objectName: 'bill_line' } })); });
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[0](page([])); });
    expect(screen.queryByText(RESTRICTED)).toBeNull();
    await act(async () => { answers[1](page(list.bills.map((id, i) => ({ id, number: `PB-${i}` })))); });
    expect(await screen.findByText('PB-9')).toBeInTheDocument();
    expect(list.reads()).toEqual({ names: 2, own: 0 });
  });

  it('a definition of the bills that never comes holds no cell back', async () => {
    const list = mount({ ...face, billDefinition: false, names: async (ids) => page(ids.slice(0, 4).map((id, i) => ({ id, number: `PB-${i}`, name: `Bill ${i}` }))) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(6));
    expect(screen.getAllByText(/^Bill \d$/)).toHaveLength(4);
    expect(document.querySelectorAll('[data-slot="pending-reference"]')).toHaveLength(0);
    expect(list.reads()).toEqual({ names: 1, own: 0 });
  });

  it.each<[string, NameRead]>([
    ['failed', async () => { throw new Error('503'); }],
    ['was refused by a proxy, with a bare 403', async () => { throw refusal(403); }],
    ['was refused because the password expired', async () => { throw refusal(403, 'PASSWORD_EXPIRED'); }],
    ['was cut short', async (ids) => page([{ id: ids[0], number: 'PB-0' }], { total: ids.length, hasMore: true })],
    ['says there is more, whatever it counts', async () => page([], { hasMore: true })],
    ['counts more than it holds', async (ids) => page([], { total: ids.length })],
    ['holds a record without an id', async () => page([{ number: 'PB-X' }])],
    ['does not say it is complete', async () => ({ data: [] })],
  ])('a read of the names that %s settles nothing: the names still resolve', async (_why, names) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const list = mount({ ...face, names, own: (id) => ({ id, number: `PB-${id.split('_')[2]}` }) });
    for (let i = 0; i < 10; i += 1) expect(await screen.findByText(`PB-${i}`)).toBeInTheDocument();
    expect(screen.queryByText(RESTRICTED)).toBeNull();
    expect(list.reads().own).toBeGreaterThanOrEqual(9);
    vi.restoreAllMocks();
  });
});
