/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45792 — a table list's phone card follows that list's own
 * columns, in the order its table draws them. The object's `highlightFields`
 * (objectstack#37891) stay the answer of a list that declares no columns.
 *
 * The fixture is HotERP's case: four lists of one object, the operations of a
 * work order that a supplier does, each read by a buyer supplier by supplier,
 * while the object's `highlightFields` are chosen for the shop floor. Every
 * list used to draw the same shop-floor card.
 *
 * Driven at 390 px through both ways a table list reaches the grid: the list
 * page's `ListView`, which composes the columns first, and a page's own table
 * block, which hands them to `ObjectGrid` as authored. It stands here and not
 * beside `ObjectGrid` because this package may import both, and its type-check
 * waits for the grid's build.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, cleanup, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

// Registers `object-grid`, the face `ListView` hands a table list to.
import { ObjectGrid } from '@object-ui/plugin-grid';
import { registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';

registerAllFields();

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView'];
  }
});

afterEach(() => {
  cleanup();
  setWidth(ORIGINAL_INNER_WIDTH);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const OBJECT = 'work_order_operation_45792';
const FIELDS = {
  id: { type: 'text' },
  name: { type: 'text', label: 'Operation' },
  supplier: { type: 'text', label: 'Supplier' },
  work_center: { type: 'text', label: 'Work Center' },
  machine: { type: 'text', label: 'Machine' },
  shift: { type: 'text', label: 'Shift' },
  quantity: { type: 'number', label: 'Ordered', scale: 0 },
  to_send: { type: 'number', label: 'To Send', scale: 0 },
  sent: { type: 'number', label: 'Sent', scale: 0 },
  reason: { type: 'text', label: 'Reason' },
  price: { type: 'currency', label: 'Price' },
  supplier_pin: { type: 'password', label: 'Supplier PIN' },
  status: {
    type: 'select',
    label: 'Status',
    options: [{ value: 'open', label: 'Open' }, { value: 'sent', label: 'Sent out' }],
  },
};
/** The shop floor's fields: right for the floor, silent about the supplier. */
const HIGHLIGHTS = ['work_center', 'machine', 'shift'];
const SHOP_FLOOR_CARD = ['Anodizing Bay', 'Tank 2', 'Early'];
const ROW = {
  id: 'op1',
  name: 'Anodize housing',
  supplier: 'Kestrel Surface Ltd',
  work_center: 'Anodizing Bay',
  machine: 'Tank 2',
  shift: 'Early',
  quantity: 400,
  to_send: 250,
  sent: 150,
  reason: 'Made in house',
  price: 1800,
  supplier_pin: 'RAW-PIN-45792',
  status: 'open',
};

/** The four lists, each with the columns its reader works by. */
const LISTS: Record<string, { columns: string[]; card: string[] }> = {
  'To Order': { columns: ['supplier', 'name', 'quantity', 'price'], card: ['Kestrel Surface Ltd', 'Ordered 400'] },
  'To Send': { columns: ['supplier', 'to_send', 'name', 'quantity'], card: ['Kestrel Surface Ltd', 'To Send 250', 'Ordered 400'] },
  'At the Supplier': { columns: ['sent', 'supplier', 'quantity', 'name'], card: ['Sent 150', 'Kestrel Surface Ltd', 'Ordered 400'] },
  'Not Needed Any More': { columns: ['reason', 'supplier', 'name'], card: ['Made in house', 'Kestrel Surface Ltd'] },
};

type Entry = 'list page' | 'page table block';
const ENTRIES: Entry[] = ['list page', 'page table block'];

/** Read rights on every field but the ones named. */
function sessionWithout(denied: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u-1',
    tenantId: null,
    roles: [],
    permissionSets: [],
    systemPermissions: [],
    objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
    fields: Object.fromEntries(denied.map((f) => [`${OBJECT}.${f}`, { readable: false, editable: false }])),
  } as unknown as MePermissionsAuthenticatedResponse;
}

async function phoneCard(
  entry: Entry,
  view: Record<string, unknown>,
  opts: { denied?: string[]; props?: Record<string, unknown>; object?: Record<string, unknown> } = {},
): Promise<HTMLElement> {
  setWidth(390);
  const dataSource = {
    find: vi.fn(async () => ({ data: [structuredClone(ROW)], total: 1, hasMore: false, pageSize: 50 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => ({
      name, nameField: 'name', highlightFields: HIGHLIGHTS, fields: structuredClone(FIELDS), ...opts.object,
    })),
  } as never;
  const list = entry === 'list page'
    ? <ListView schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', ...view } as never} dataSource={dataSource} />
    : <ObjectGrid schema={{ type: 'object-grid', objectName: OBJECT, ...view } as never} dataSource={dataSource} {...opts.props} />;
  const guarded = opts.denied
    ? <MePermissionsProvider initialPermissions={sessionWithout(opts.denied)}>{list}</MePermissionsProvider>
    : list;
  render(
    <LocalizationProvider value={{ currency: 'USD', locale: 'en' }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource}>{guarded}</SchemaRendererProvider>
      </ActionProvider>
    </LocalizationProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll('[data-testid="grid-mobile-card"]')).toHaveLength(1), { timeout: 5000 });
  const card = document.querySelector('[data-testid="grid-mobile-card"]') as HTMLElement;
  await waitFor(() => expect(within(card).getByTestId('grid-card-title').textContent).toBe('Anodize housing'));
  expect(document.querySelector('table'), 'the card layout, not the table').toBeNull();
  return card;
}

const partsOf = (card: HTMLElement) =>
  within(card).queryAllByTestId('grid-card-subtitle-part').map((el) => el.textContent?.trim());

describe.each(ENTRIES)('a phone card follows its own list\'s columns: %s (objectstack#45792)', (entry) => {
  it.each(Object.entries(LISTS))('「%s」 leads with that list\'s own fields', async (_label, { columns, card }) => {
    const drawn = await phoneCard(entry, { columns });
    await waitFor(() => expect(partsOf(drawn)).toEqual(card));
    for (const value of SHOP_FLOOR_CARD) expect(drawn.textContent).not.toContain(value);
  });

  it('reads column entries (`{ field }`) as it reads names', async () => {
    const drawn = await phoneCard(entry, { columns: [{ field: 'supplier' }, { field: 'to_send' }] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Kestrel Surface Ltd', 'To Send 250']));
  });

  it('a list that declares no columns keeps the object\'s highlightFields', async () => {
    await waitFor(async () => expect(partsOf(await phoneCard(entry, {}))).toEqual(SHOP_FLOOR_CARD));
    cleanup();
    await waitFor(async () => expect(partsOf(await phoneCard(entry, { columns: [] }))).toEqual(SHOP_FLOOR_CARD));
  });

  it('a list whose first column is the name field does not repeat it under the title', async () => {
    const drawn = await phoneCard(entry, { columns: ['name', 'supplier', 'quantity'] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Kestrel Surface Ltd', 'Ordered 400']));
  });

  it('keeps the amount line and the status chip, each from the list\'s columns', async () => {
    const drawn = await phoneCard(entry, { columns: ['name', 'supplier', 'status', 'price', 'quantity'] });
    await waitFor(() => expect(within(drawn).getByTestId('grid-card-amount').textContent).toBe('$1,800.00'));
    expect(within(drawn).getByTestId('grid-card-status').textContent).toBe('Open');
    expect(partsOf(drawn)).toEqual(['Kestrel Surface Ltd', 'Ordered 400']);
  });

  it('a masked column is not on the card', async () => {
    const drawn = await phoneCard(entry, { columns: ['name', 'supplier_pin', 'supplier'] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Kestrel Surface Ltd']));
    expect(document.body.innerHTML).not.toContain('RAW-PIN-45792');
  });

  it('a column the reader may not read is not on the card, and no highlighted field stands in for it', async () => {
    const drawn = await phoneCard(entry, { columns: ['name', 'supplier', 'quantity'] }, { denied: ['supplier'] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Ordered 400']));
  });

  it('a column authored `hidden: true` is not on the card', async () => {
    const drawn = await phoneCard(entry, { columns: [{ field: 'name' }, { field: 'supplier', hidden: true }, { field: 'quantity' }] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Ordered 400']));
  });

  it('follows the order the reader dragged the columns into, a column it does not name last', async () => {
    const drawn = await phoneCard(entry, {
      columns: ['name', 'supplier', 'quantity', 'to_send'],
      columnState: { order: ['name', 'to_send', 'supplier'] },
    });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['To Send 250', 'Kestrel Surface Ltd', 'Ordered 400']));
  });
});

describe('what the reader changed on a list page reaches the phone card (objectstack#45792)', () => {
  const columns = ['name', 'supplier', 'quantity', 'to_send'];

  it('hidden columns leave the card, and `fieldOrder` orders it', async () => {
    const drawn = await phoneCard('list page', { columns, hiddenFields: ['quantity'], fieldOrder: ['to_send', 'supplier'] });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['To Send 250', 'Kestrel Surface Ltd']));
  });

  it('with every column but the title hidden, the card is its title: no highlighted field comes back', async () => {
    const drawn = await phoneCard('list page', { columns, hiddenFields: ['supplier', 'quantity', 'to_send'] });
    expect(partsOf(drawn)).toEqual([]);
    cleanup();
    const bare = await phoneCard('list page', { columns, hiddenFields: columns });
    expect(partsOf(bare)).toEqual([]);
    for (const value of SHOP_FLOOR_CARD) expect(bare.textContent).not.toContain(value);
  });
});

describe('controls (objectstack#45792)', () => {
  it('a host\'s `cardFields` (a related list, a chat answer) still wins over the columns', async () => {
    const drawn = await phoneCard('page table block', { columns: ['name', 'supplier', 'quantity'] }, { props: { cardFields: ['reason', 'sent'] } });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Made in house', 'Sent 150']));
  });

  it('an object with no `highlightFields` keeps the card it had: the first two shown columns, unlabelled', async () => {
    const drawn = await phoneCard('page table block', { columns: ['name', 'supplier', 'quantity', 'to_send'] }, { object: { highlightFields: undefined } });
    await waitFor(() => expect(partsOf(drawn)).toEqual(['Kestrel Surface Ltd', '400']));
  });
});
