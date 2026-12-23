/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43826 — the list answers the adapter holds for a return to the
 * list. A held row never shows a value from before a write made in this tab.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldListAsk, HeldListReads } from '@object-ui/types';
import { ObjectStackAdapter } from './index';
import { HELD_LIST_READS, HELD_LIST_READ_MS, HeldListReadStore } from './heldListReads';

const CONTACT = 'crm_contact';
const ACCOUNT = 'crm_account';
const ME = { user: 'u1' };

const ask = (over: Partial<HeldListAsk> = {}): HeldListAsk => ({
  resource: CONTACT,
  request: { $top: 50, $select: ['id', 'name', 'account'], $expand: ['account'] },
  scope: ME,
  ...over,
});

const rows = () => [
  { id: 'c1', name: 'Ann', account: { id: 'a1', name: 'Acme' } },
  { id: 'c2', name: 'Ben', account: null },
];

function hold(store: HeldListReads, at = ask(), held: readonly unknown[] = rows()) {
  store.hold(at, { rows: held, total: 9, asked: 50, full: false, mark: store.mark() });
}

/** The host's change bus. */
type Change = { objectName: string; recordId?: string };
let tell: (change: Change) => void = () => {};
const bus = (hear: (change: Change) => void) => { tell = hear; };

const newStore = () => {
  const store = new HeldListReadStore((request) => JSON.stringify(request));
  store.follow(bus);
  return store;
};

describe('which ask takes a held answer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('the same object, request and permissions value, for five minutes', () => {
    const store = newStore();
    hold(store);
    expect(store.take(ask())?.rows).toEqual(rows());
    vi.advanceTimersByTime(HELD_LIST_READ_MS - 1);
    expect(store.take(ask())?.total).toBe(9);
    vi.advanceTimersByTime(1);
    expect(store.take(ask())).toBeUndefined();
  });

  it('no other request, and no other permissions value even when it is equal', () => {
    const store = newStore();
    hold(store);
    expect(store.take(ask({ request: { ...ask().request, $orderby: [{ field: 'name', order: 'asc' }] } }))).toBeUndefined();
    expect(store.take(ask({ resource: ACCOUNT }))).toBeUndefined();
    expect(store.take(ask({ scope: { user: 'u1' } }))).toBeUndefined();
    // And the answer read under the other permissions is gone, not waiting.
    expect(store.take(ask())).toBeUndefined();
  });

  it('holds a fixed number, the newest', () => {
    const store = newStore();
    const nth = (i: number) => ask({ request: { $skip: i } });
    for (let i = 0; i <= HELD_LIST_READS; i++) hold(store, nth(i));
    expect(store.take(nth(0))).toBeUndefined();
    expect(store.take(nth(1))).toBeDefined();
    expect(store.take(nth(HELD_LIST_READS))).toBeDefined();
  });

  it('nothing before it can hear of the writes that go past the adapter', () => {
    const store = new HeldListReadStore((request) => JSON.stringify(request));
    hold(store);
    expect(store.take(ask())).toBeUndefined();
    store.follow(bus);
    hold(store);
    expect(store.take(ask())).toBeDefined();
  });

  it('never the lists of the store that opening a record writes to', () => {
    const store = newStore();
    const own = ask({ resource: 'sys_user_preference' });
    hold(store, own);
    expect(store.take(own)).toBeUndefined();
  });
});

describe('a write settles in the held rows', () => {
  let store: HeldListReadStore;
  const names = () => store.take(ask())?.rows.map((row) => (row as { name: string }).name);
  beforeEach(() => {
    store = newStore();
    hold(store);
  });

  it('an update gives the row its new values and keeps the name of an unchanged lookup', () => {
    store.wrote({ type: 'update', resource: CONTACT, id: 'c1', record: { id: 'c1', name: 'Anna', account: 'a1', phone: '1' } });
    expect(store.take(ask())?.rows).toEqual([
      { id: 'c1', name: 'Anna', account: { id: 'a1', name: 'Acme' } },
      { id: 'c2', name: 'Ben', account: null },
    ]);
  });

  it('a delete takes the row out and one off the total', () => {
    store.wrote({ type: 'delete', resource: CONTACT, id: 'c1' });
    expect(names()).toEqual(['Ben']);
    expect(store.take(ask())?.total).toBe(8);
  });

  it('a create, and an update of a record the list does not show, leave the rows to the read', () => {
    store.wrote({ type: 'create', resource: CONTACT, record: { id: 'c3', name: 'Cy' } });
    store.wrote({ type: 'update', resource: CONTACT, id: 'c9', record: { id: 'c9', name: 'Zed' } });
    expect(names()).toEqual(['Ann', 'Ben']);
  });

  it('a cleared lookup shows as cleared', () => {
    store.wrote({ type: 'update', resource: CONTACT, id: 'c1', record: { id: 'c1', name: 'Ann', account: null } });
    expect(store.take(ask())?.rows[0]).toEqual({ id: 'c1', name: 'Ann', account: null });
  });

  it.each([
    ['a lookup moved to another record', { type: 'update', resource: CONTACT, id: 'c1', record: { id: 'c1', name: 'Ann', account: 'a2' } }],
    ['a lookup set where none was', { type: 'update', resource: CONTACT, id: 'c2', record: { id: 'c2', name: 'Ben', account: 'a2' } }],
    ['a value the answer does not state', { type: 'update', resource: CONTACT, id: 'c1', record: { id: 'c1', name: 'Ann' } }],
    ['an update that carries no record', { type: 'update', resource: CONTACT, id: 'c1' }],
    ['a bulk update', { type: 'update', resource: CONTACT }],
    ['a bulk delete', { type: 'delete', resource: CONTACT }],
    ['a bulk create', { type: 'create', resource: CONTACT }],
    ['a delete of a record not in hand', { type: 'delete', resource: CONTACT, id: 'c9' }],
    ['a create under a row in hand', { type: 'create', resource: CONTACT, record: { id: 'c3', name: 'Cy', reports_to: 'c1' } }],
    ['an update of a record under a row in hand', { type: 'update', resource: CONTACT, id: 'c9', record: { id: 'c9', name: 'Zed', reports_to: 'c1' } }],
    ['an update that names a row in hand among several', { type: 'update', resource: CONTACT, id: 'c9', record: { id: 'c9', name: 'Zed', peers: ['c8', 'c2'] } }],
    ['a write to another object', { type: 'update', resource: ACCOUNT, id: 'a1', record: { id: 'a1', name: 'Acme 2' } }],
  ] as const)('%s drops them', (_, event) => {
    store.wrote(event as Parameters<HeldListReadStore['wrote']>[0]);
    expect(store.take(ask())).toBeUndefined();
  });

  it('a record another row shows through a lookup of the same object drops them', () => {
    const tree = ask({ resource: ACCOUNT, request: { $expand: ['parent'] } });
    hold(store, tree, [{ id: 'a1', name: 'Acme', parent: null }, { id: 'a2', name: 'Sub', parent: { id: 'a1', name: 'Acme' } }]);
    store.wrote({ type: 'update', resource: ACCOUNT, id: 'a1', record: { id: 'a1', name: 'Acme 2', parent: null } });
    expect(store.take(tree)).toBeUndefined();
  });

  it('a delete of a row that shows its parent in hand drops them', () => {
    const tree = ask({ resource: ACCOUNT, request: { $expand: ['parent'] } });
    hold(store, tree, [{ id: 'a1', name: 'Acme', parent: null }, { id: 'a2', name: 'Sub', parent: { id: 'a1', name: 'Acme' } }]);
    store.wrote({ type: 'delete', resource: ACCOUNT, id: 'a2' });
    expect(store.take(tree)).toBeUndefined();
  });

  it('an answer with no rows goes with a create, and with the delete that empties it', () => {
    const none = ask({ request: { none: 1 } });
    hold(store, none, []);
    store.wrote({ type: 'create', resource: CONTACT, record: { id: 'c3', name: 'Cy' } });
    expect(store.take(none)).toBeUndefined();
    const one = ask({ request: { one: 1 } });
    hold(store, one, [{ id: 'c1', name: 'Ann' }]);
    store.wrote({ type: 'delete', resource: CONTACT, id: 'c1' });
    expect(store.take(one)).toBeUndefined();
  });

  it('a refused request drops its own answer alone', () => {
    const other = ask({ request: { $top: 1 } });
    hold(store, other);
    store.drop(ask());
    expect(names()).toBeUndefined();
    expect(store.take(other)?.rows).toHaveLength(2);
  });

  it('figures, which name no record, go with any write to their object', () => {
    const figures = ask({ request: { figures: 1 } });
    hold(store, figures, [{ count: 9, sum_amount: 40 }]);
    store.wrote({ type: 'create', resource: CONTACT, record: { id: 'c3', name: 'Cy' } });
    expect(store.take(figures)).toBeUndefined();
    expect(names()).toEqual(['Ann', 'Ben']);
  });

  it('the recent items that opening a record writes change nothing', () => {
    const { mark } = store.take(ask())!;
    store.wrote({ type: 'update', resource: 'sys_user_preference', id: 'p1', record: { id: 'p1' } });
    tell({ objectName: 'sys_user_preference', recordId: 'p1' });
    expect(names()).toEqual(['Ann', 'Ben']);
    expect(store.mark().writes).toBe(mark.writes);
  });

  it('an answer asked before the write landed is not held after it', () => {
    const mark = store.mark();
    store.wrote({ type: 'create', resource: CONTACT, record: { id: 'c3', name: 'Cy' } });
    const late = ask({ request: { $top: 1 } });
    store.hold(late, { rows: rows(), total: 9, asked: 1, full: true, mark });
    expect(store.take(late)).toBeUndefined();
  });

  it('a change made past the data source drops them; the echo of its own write does not', () => {
    const event = { type: 'update', resource: CONTACT, id: 'c1', record: { id: 'c1', name: 'Anna', account: 'a1' } } as const;
    store.wrote(event);
    store.announce(event, () => tell({ objectName: CONTACT, recordId: 'c1' }));
    expect(names()).toEqual(['Anna', 'Ben']);
    tell({ objectName: CONTACT, recordId: 'c1' });
    expect(names()).toBeUndefined();
    hold(store);
    tell({ objectName: '*' });
    expect(names()).toBeUndefined();
  });
});

describe('through the adapter', () => {
  const BASE = 'http://test.local';
  async function adapter() {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const body = url.endsWith('/discovery')
        ? { success: true, data: { capabilities: {}, routes: {} } }
        : init?.method === 'DELETE'
          ? { success: true, data: { object: CONTACT, id: 'c2', success: true } }
          : { success: true, data: { object: CONTACT, id: 'c1', record: { id: 'c1', name: 'Anna', account: 'a1' } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
    await ds.connect();
    ds.heldListReads.follow(bus);
    hold(ds.heldListReads);
    return ds;
  }
  const names = (ds: ObjectStackAdapter) =>
    ds.heldListReads.take(ask())?.rows.map((row) => (row as { name: string }).name);

  it('a write has settled before any listener hears of it, and its echo on the bus is not a second one', async () => {
    const ds = await adapter();
    const seen: unknown[] = [];
    ds.onMutation((event) => {
      tell({ objectName: event.resource, recordId: event.id });
      seen.push(names(ds));
    });
    await ds.update(CONTACT, 'c1', { name: 'Anna' });
    await ds.delete(CONTACT, 'c2');
    expect(seen).toEqual([['Anna', 'Ben'], ['Anna']]);
  });

  it('writes whose events are held back settle at once, and stay settled when the events go out', async () => {
    const ds = await adapter();
    ds.onMutation((event) => tell({ objectName: event.resource, recordId: event.id }));
    await ds.batchMutationEvents(async () => {
      await ds.update(CONTACT, 'c1', { name: 'Anna' });
      expect(names(ds)).toEqual(['Anna', 'Ben']);
      await ds.update(CONTACT, 'c1', { name: 'Anna' });
    });
    expect(names(ds)).toEqual(['Anna', 'Ben']);
  });

  it('a list read asked after a write does not join one asked before it, and still joins one asked with it', async () => {
    const asked: ((body: unknown) => void)[] = [];
    const respond = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/discovery')) return respond({ success: true, data: { capabilities: {}, routes: {} } });
      if (init?.method === 'PATCH') return respond({ success: true, data: { object: CONTACT, id: 'c1', record: { id: 'c1', name: 'Anna' } } });
      return respond(await new Promise((resolve) => { asked.push(resolve); }));
    });
    const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
    await ds.connect();
    const read = () => ds.find(CONTACT, { $top: 50 });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const before = [read(), read()];
    await settle();
    expect(asked).toHaveLength(1);
    await ds.update(CONTACT, 'c1', { name: 'Anna' });
    const after = read();
    await settle();
    expect(asked).toHaveLength(2);
    asked[0]({ success: true, data: { records: [{ id: 'c1', name: 'Ann' }], total: 1 } });
    asked[1]({ success: true, data: { records: [{ id: 'c1', name: 'Anna' }], total: 1 } });
    expect((await before[1]).data).toEqual([{ id: 'c1', name: 'Ann' }]);
    expect((await after).data).toEqual([{ id: 'c1', name: 'Anna' }]);
  });

  it.each([
    ['an import', (ds: ObjectStackAdapter) => ds.importRecords(CONTACT, { format: 'json', rows: [] } as never)],
    ['a poll of an import job, which writes between two', (ds: ObjectStackAdapter) => ds.getImportJobProgress('j1')],
    ['an import taken back', (ds: ObjectStackAdapter) => ds.undoImportJob('j1')],
    ['a restore from the recycle bin', (ds: ObjectStackAdapter) => ds.restoreRecycleBinEntry(CONTACT, 'e1')],
  ])('%s empties it', async (_, write) => {
    const ds = await adapter();
    await write(ds);
    expect(names(ds)).toBeUndefined();
  });

  it('clearCache, the organization and session switch, empties it', async () => {
    const ds = await adapter();
    ds.clearCache();
    expect(names(ds)).toBeUndefined();
  });
});
