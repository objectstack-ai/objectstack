/**
 * objectstack#46434 — a lookup field that holds several records says
 * "Restricted record" for every one the reader may not open, not for the first
 * alone, and names the ones they may. A list page and a related list learn it
 * in the one read they send for all their cells, on a computer and on a phone.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-list';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RelatedList } from '@object-ui/plugin-detail';
import { ListView } from '@object-ui/plugin-list';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';

registerAllFields();
const WIDTH = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
afterEach(() => { cleanup(); setWidth(WIDTH); });

const schemas = (field: Record<string, unknown>): Record<string, unknown> => ({
  bill_line: {
    name: 'bill_line', label: 'Bill line', nameField: 'product',
    fields: {
      product: { type: 'text', label: 'Product' },
      order: { type: 'lookup', label: 'Order', reference: 'order' },
      bill: { type: 'lookup', label: 'Bill', reference: 'bill' },
      bills: { type: 'lookup', label: 'Bills', reference: 'bill', multiple: true, ...field },
    },
  },
  bill: { name: 'bill', label: 'Bill', nameField: 'number', fields: { number: { type: 'text', label: 'Number' }, code: { type: 'text', label: 'Code' } } },
});
const RESTRICTED = 'Restricted record';
type Face = { related: boolean; width: number };
type NameRead = (ids: string[]) => Promise<unknown>;
const page = (data: unknown[], more: Record<string, unknown> = {}) => ({ data, total: data.length, hasMore: false, ...more });
let run = 0;

/** Five lines of three bills each. Each case has bills of its own: a cell keeps what it read for the whole page. */
function mount({ related, width }: Face, { names, field = {}, alsoOne = false }: { names: NameRead; field?: Record<string, unknown>; alsoOne?: boolean }) {
  setWidth(width);
  run += 1;
  const bill = (line: number, entry: number) => `bill_${run}_${line}_${entry}`;
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: `l${i}`, product: `Part ${i}`, ...(alsoOne ? { bill: bill(i, 0) } : {}), bills: [bill(i, 0), bill(i, 1), bill(i, 2)] }));
  const bills = rows.flatMap((row) => row.bills);
  const seen = new Set<string>();
  const watch = new MutationObserver(() => bills.forEach((id) => { if (document.body.textContent?.includes(id)) seen.add(id); }));
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  const SCHEMAS = schemas(field);
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
    peekObjectSchema: (name: string) => SCHEMAS[name],
    find: vi.fn((object: string, params: any) => (object === 'bill' ? names(params.$filter.id.$in) : Promise.resolve(page(rows.map((row) => ({ ...row })))))),
    findOne: vi.fn(async () => null),
  };
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false, objectsUsingQueues: [], permissionSets: [],
    objects: { bill_line: { allowRead: true } as never, bill: { allowRead: true } as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>
          {related
            ? <RelatedList title="Bill lines" type="table" api="bill_line" objectName="bill_line" referenceField="order" parentId="o1" columns={['product', ...(alsoOne ? ['bill'] : []), 'bills']} dataSource={dataSource} />
            : <ListView dataSource={dataSource} schema={{ type: 'list-view', objectName: 'bill_line', viewType: 'grid', fields: ['product', 'bills'], columns: [{ field: 'product' }, { field: 'bills', ...field }] } as any} />}
        </SchemaRendererProvider>
      </ActionProvider>
    </MePermissionsProvider>,
  );
  return {
    rawIdsSeen: () => { watch.disconnect(); return [...seen]; },
    reads: () => ({
      names: dataSource.find.mock.calls.filter(([object]: [string]) => object === 'bill').length,
      own: dataSource.findOne.mock.calls.length,
    }),
    rawIdsLeft: () => bills.filter((id) => document.body.textContent?.includes(id)),
  };
}
/** Runs every effect the last render left behind: a cell's own read starts in one. */
const flush = () => act(async () => {});
const ofEntry = (entry: number) => (id: string) => id.endsWith(`_${entry}`);

describe.each<[string, Face]>([
  ['a list page on a computer', { related: false, width: 1280 }],
  ['a list page on a phone', { related: false, width: 390 }],
  ['a related list on a computer', { related: true, width: 1280 }],
  ['a related list on a phone', { related: true, width: 390 }],
])('[#46434] %s', (_name, face) => {
  it('says "Restricted record" for each of the three, in one read, with no raw id on the way', async () => {
    const list = mount(face, { names: async () => page([]) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(15));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  it('names the one of three the reader may open, wherever it stands', async () => {
    const list = mount(face, { names: async (ids) => page(ids.filter(ofEntry(1)).map((id) => ({ id, number: `PB-${id.split('_')[2]}` }))) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
    expect(screen.getAllByText(/^PB-\d$/)).toHaveLength(5);
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
    expect(list.rawIdsSeen()).toEqual([]);
  });

  // A related list hands its cells no display field of a column.
  if (!face.related) it('names them by the display field the column asks for', async () => {
    const list = mount(face, { field: { displayField: 'code' }, names: async (ids) => page(ids.filter(ofEntry(2)).map((id) => ({ id, number: 'PB', code: `C-${id.split('_')[2]}` }))) });
    await waitFor(() => expect(screen.getAllByText(/^C-\d$/)).toHaveLength(5));
    expect(screen.getAllByText(RESTRICTED)).toHaveLength(10);
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 0 });
  });

  it('entries a cut short read did not name keep what they show today, but the first, which is read by itself', async () => {
    const list = mount(face, { names: async (ids) => page([], { total: ids.length, hasMore: true }) });
    await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(5));
    await flush();
    expect(list.reads()).toEqual({ names: 1, own: 5 });
    expect(list.rawIdsLeft()).toHaveLength(10);
  });
});

// Two columns of a related list may name the same bills, each with a read of its own.
it('[#46434] a failed read of the several takes away nothing the column with one bill settled', async () => {
  let fail = () => {};
  const failed = new Promise<never>((_, reject) => { fail = () => reject(new Error('503')); });
  const list = mount({ related: true, width: 1280 }, {
    alsoOne: true,
    names: (ids) => (ids.length === 5 ? Promise.resolve(page([])) : failed),
  });
  await waitFor(() => expect(screen.getAllByText(RESTRICTED)).toHaveLength(10));
  await act(async () => fail());
  await flush();
  expect(list.reads()).toEqual({ names: 2, own: 0 });
  expect(screen.getAllByText(RESTRICTED)).toHaveLength(10);
});
