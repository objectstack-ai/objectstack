// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43826 — a list the reader comes back to shows its last rows at
 * once, and reads them again behind.
 *
 * Every read here is answered by hand, so what is on screen while it is out is
 * asserted, not raced. The held answers are the adapter's own store.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ActionRunner, ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import { PermissionProvider } from '@object-ui/permissions';
import { HeldListReadStore } from '../../../data-objectstack/src/heldListReads';
import { ListView, type ListViewHandle } from '../ListView';

const OBJECT = 'crm_contact';
const WINDOW = 50;
type Row = { id: string; name: string };
const contacts = (count: number, from = 1): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: `c${from + i}`, name: `Contact ${from + i}` }));

let grid: any = null;
let previous: unknown;
beforeAll(() => {
  previous = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', (props: any) => {
    grid = props;
    return <div data-testid="object-grid-stub" />;
  });
});
afterAll(() => {
  if (previous) ComponentRegistry.register('object-grid', previous as any);
  else ComponentRegistry.unregister('object-grid');
});
beforeEach(() => { grid = null; window.sessionStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); window.sessionStorage.clear(); vi.restoreAllMocks(); });

function source() {
  const reads: { params: any; answer: (rows: Row[], total?: number) => Promise<void>; fail: (err: unknown) => Promise<void> }[] = [];
  const listeners = new Set<(event: any) => void>();
  const heldListReads = new HeldListReadStore((request) => JSON.stringify(request));
  const ds = {
    heldListReads,
    find: vi.fn((_object: string, params: any) => new Promise((resolve, reject) => {
      reads.push({
        params,
        answer: async (rows, total = rows.length) => { await act(async () => resolve({ data: rows, total })); },
        fail: async (err) => { await act(async () => reject(err)); },
      });
    })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    onMutation: (hear: (event: any) => void) => { listeners.add(hear); return () => listeners.delete(hear); },
    getObjectSchema: async (name: string) => ({ name, fields: { id: { type: 'text' }, name: { type: 'text' } } }),
  } as any;
  /** A write through the data source: settled in the held rows, then announced. */
  const write = (event: any) => act(async () => {
    heldListReads.wrote(event);
    heldListReads.announce(event, () => listeners.forEach((hear) => hear(event)));
  });
  return { ds, reads, write };
}

const USERS = { ann: { id: 'ann' }, ben: { id: 'ben' } };
const NO_ROLES: any[] = [];
const NO_NAMES: string[] = [];

function open(ds: any, over: Record<string, unknown> = {}, user = USERS.ann, ref?: React.Ref<ListViewHandle>) {
  return render(
    <PermissionProvider roles={NO_ROLES} permissions={NO_ROLES} userRoles={NO_NAMES} user={user}>
      <SchemaRendererProvider dataSource={ds}>
        <ListView
          ref={ref}
          schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: ['name'], ...over } as any}
          dataSource={ds}
        />
      </SchemaRendererProvider>
    </PermissionProvider>,
  );
}

const names = (): string[] | null => {
  if (!screen.queryByTestId('object-grid-stub')) return null;
  return ((grid?.data ?? grid?.schema?.data?.items ?? []) as Row[]).map((row) => row.name);
};
const asked = (s: ReturnType<typeof source>, count: number) => waitFor(() => expect(s.reads).toHaveLength(count));

/** One answered visit, then away to a record. */
async function visit(s: ReturnType<typeof source>, rows = contacts(3), total = rows.length) {
  const view = open(s.ds);
  await asked(s, 1);
  await s.reads[0].answer(rows, total);
  expect(names()).toEqual(rows.map((row) => row.name));
  view.unmount();
}

describe('coming back to a list', () => {
  it('shows the last rows and their total while the one read behind them is out', async () => {
    const s = source();
    await visit(s, contacts(WINDOW), 120);
    open(s.ds);
    await asked(s, 2);
    expect(names()).toHaveLength(WINDOW);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(grid.externalPagination?.rowCount ?? grid.rowCount).toBe(120);
    await s.reads[1].answer(contacts(WINDOW), 120);
    expect(s.reads).toHaveLength(2);
  });

  it('hands the table the very same rows when the answer is the same, and the new ones when it differs', async () => {
    const s = source();
    await visit(s);
    open(s.ds);
    await asked(s, 2);
    const before = grid.data ?? grid.schema.data.items;
    await s.reads[1].answer(contacts(3));
    expect(grid.data ?? grid.schema.data.items).toBe(before);

    cleanup();
    open(s.ds);
    await asked(s, 3);
    await s.reads[2].answer([{ id: 'c1', name: 'Renamed elsewhere' }, ...contacts(2, 2)]);
    expect(names()).toEqual(['Renamed elsewhere', 'Contact 2', 'Contact 3']);
  });

  it('holds every window the reader had scrolled through', async () => {
    const s = source();
    const first = open(s.ds);
    await asked(s, 1);
    await s.reads[0].answer(contacts(WINDOW), 70);
    await act(async () => { grid.onLoadMore(); });
    await asked(s, 2);
    await s.reads[1].answer(contacts(20, WINDOW + 1), 70);
    expect(names()).toHaveLength(70);
    first.unmount();
    window.sessionStorage.setItem(
      `os:list-scroll:${OBJECT}|${window.location.pathname}${window.location.search}`,
      JSON.stringify({ top: 2000, rows: 70 }),
    );
    open(s.ds);
    await asked(s, 4);
    expect(names()).toHaveLength(70);
  });

  it('one more window asked for over the last rows keeps them, and reads them again with it', async () => {
    const s = source();
    await visit(s, contacts(WINDOW), 70);
    open(s.ds);
    await asked(s, 2);
    await act(async () => { grid.onLoadMore(); });
    // The adapter shares the first window's read, still out; this double asks it again.
    await asked(s, 4);
    expect(names()).toHaveLength(WINDOW);
    expect(s.reads.slice(2).map((read) => read.params.$skip ?? 0)).toEqual([0, WINDOW]);
    await s.reads[2].answer(contacts(WINDOW), 70);
    await s.reads[3].answer(contacts(20, WINDOW + 1), 70);
    expect(names()).toHaveLength(70);
  });

  // objectstack#46560 — no grey bars before rows that stand a moment later.
  it('flashes no grey bars, which come only when the rows take long', async () => {
    const s = source();
    const first = open(s.ds);
    const bars = () => screen.getByTestId('list-loading');
    expect(bars()).not.toHaveClass('starting:opacity-0');
    await asked(s, 1);
    await s.reads[0].answer(contacts(3));
    first.unmount();

    // Another request, so nothing is held for it: the bars are drawn, and wait.
    open(s.ds, { sort: [{ field: 'name', order: 'desc' }] });
    expect(bars()).toHaveClass('starting:opacity-0', 'delay-200');
    await asked(s, 2);
  });

  it.each([
    ['another sort', { sort: [{ field: 'name', order: 'desc' }] }],
    ['another filter', { filter: [['name', '=', 'x']] }],
    ['another object', { objectName: 'crm_account' }],
  ])('%s shows none of them', async (_, over) => {
    const s = source();
    await visit(s);
    open(s.ds, over);
    await asked(s, 2);
    expect(names()).toBeNull();
  });

  it('another person is shown none of them', async () => {
    const s = source();
    await visit(s);
    open(s.ds, {}, USERS.ben);
    await asked(s, 2);
    expect(names()).toBeNull();
  });

  it('a data source that holds nothing loads as before', async () => {
    const s = source();
    delete s.ds.heldListReads;
    await visit(s);
    open(s.ds);
    await asked(s, 2);
    expect(names()).toBeNull();
  });
});

describe('after a write made while the list was away', () => {
  it('a renamed record shows its new name, never the old one', async () => {
    const s = source();
    await visit(s);
    await s.write({ type: 'update', resource: OBJECT, id: 'c2', record: { id: 'c2', name: 'New name' } });
    open(s.ds);
    await asked(s, 2);
    expect(names()).toEqual(['Contact 1', 'New name', 'Contact 3']);
  });

  it('a deleted record is gone', async () => {
    const s = source();
    await visit(s);
    await s.write({ type: 'delete', resource: OBJECT, id: 'c2' });
    open(s.ds);
    await asked(s, 2);
    expect(names()).toEqual(['Contact 1', 'Contact 3']);
  });

  it('an action that wrote on the server, a bulk edit and a write to another object leave none of them', async () => {
    const wrote: ((s: ReturnType<typeof source>) => Promise<unknown>)[] = [
      async () => act(async () => notifyDataChanged({ objectName: OBJECT, recordId: 'c1' })),
      async () => act(async () => notifyDataChanged({ objectName: '*' })),
      (s) => s.write({ type: 'update', resource: OBJECT }),
      (s) => s.write({ type: 'create', resource: 'crm_invoice', record: { id: 'i1' } }),
    ];
    for (const happen of wrote) {
      const s = source();
      await visit(s);
      await happen(s);
      open(s.ds);
      await asked(s, 2);
      expect(names()).toBeNull();
      cleanup();
    }
  });
});

describe('a write over the last rows while their read is out', () => {
  it('the first record of an empty list, and the delete of the one row in hand: never the sentence that there are none', async () => {
    const s = source();
    const none = () => screen.queryByTestId('empty-state');
    const first = open(s.ds);
    await asked(s, 1);
    await s.reads[0].answer([]);
    expect(none()).toBeInTheDocument();
    first.unmount();
    await s.write({ type: 'create', resource: OBJECT, record: { id: 'c1', name: 'Contact 1' } });
    const back = open(s.ds);
    await asked(s, 2);
    expect(none()).not.toBeInTheDocument();
    await s.reads[1].answer(contacts(1), 51);
    expect(names()).toEqual(['Contact 1']);
    back.unmount();
    await s.write({ type: 'delete', resource: OBJECT, id: 'c1' });
    open(s.ds);
    await asked(s, 3);
    expect(none()).not.toBeInTheDocument();
  });

  it.each(['script', 'api', 'flow'])('a %s action that asks for no refresh leaves none of them, and reads nothing itself', async (type) => {
    const s = source();
    await visit(s);
    const runner = new ActionRunner({});
    runner.registerHandler(type, async () => ({ success: true, reload: false }));
    await act(async () => { await runner.execute({ name: 'close', type, target: 'close', refreshAfter: false } as any); });
    expect(s.reads).toHaveLength(1);
    open(s.ds);
    await asked(s, 2);
    expect(names()).toBeNull();
  });

  it('CONTROL: an action that only opens an address leaves them', async () => {
    const s = source();
    await visit(s);
    const runner = new ActionRunner({});
    runner.setNavigationHandler(() => {});
    await act(async () => { await runner.execute({ name: 'open', type: 'url', target: '/somewhere' } as any); });
    open(s.ds);
    await asked(s, 2);
    expect(names()).toHaveLength(3);
  });

  it('asks again instead of drawing an answer from before it', async () => {
    const s = source();
    await visit(s);
    open(s.ds);
    await asked(s, 2);
    // A cell save the grid draws itself: the list does not read again for it.
    act(() => s.ds.heldListReads.wrote({ type: 'update', resource: OBJECT, id: 'c1', record: { id: 'c1', name: 'Typed here' } }));
    await s.reads[1].answer(contacts(3));
    await asked(s, 3);
    expect(names()).toEqual(['Typed here', 'Contact 2', 'Contact 3']);
    await s.reads[2].answer([{ id: 'c1', name: 'Typed here' }, ...contacts(2, 2)]);
    expect(names()).toEqual(['Typed here', 'Contact 2', 'Contact 3']);
    expect(s.reads).toHaveLength(3);
  });
});

describe('the read behind fails', () => {
  it('without an answer: the rows stay, a line says so, and Retry asks again', async () => {
    const s = source();
    await visit(s);
    open(s.ds);
    await asked(s, 2);
    await s.reads[1].fail(new TypeError('Failed to fetch'));
    expect(names()).toEqual(['Contact 1', 'Contact 2', 'Contact 3']);
    expect(screen.getByTestId('list-refresh-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('list-error-state')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('list-refresh-failed-retry'));
    await asked(s, 3);
    expect(names()).toHaveLength(3);
    await s.reads[2].answer(contacts(2));
    expect(names()).toEqual(['Contact 1', 'Contact 2']);
    expect(screen.queryByTestId('list-refresh-failed')).not.toBeInTheDocument();
  });

  it.each([[401, 'unauthorized'], [403, 'forbidden']])('with %i: the rows go, the refusal is shown, and nothing is held after it', async (httpStatus, kind) => {
    const s = source();
    await visit(s);
    const back = open(s.ds);
    await asked(s, 2);
    expect(names()).toHaveLength(3);
    await s.reads[1].fail(Object.assign(new Error('refused'), { httpStatus }));
    expect(names()).toBeNull();
    expect(screen.getByTestId('list-error-state')).toHaveAttribute('data-error-kind', kind);
    back.unmount();
    open(s.ds);
    await asked(s, 3);
    expect(names()).toBeNull();
  });

  it.each([[404, 'gone'], [400, 'malformed']])('with %i: the panel is shown, and the next visit does not draw the rows first', async (httpStatus, message) => {
    const s = source();
    await visit(s);
    const back = open(s.ds);
    await asked(s, 2);
    await s.reads[1].fail(Object.assign(new Error(message), { httpStatus }));
    expect(names()).toBeNull();
    back.unmount();
    open(s.ds);
    await asked(s, 3);
    expect(names()).toBeNull();
  });

  it('without an answer, then another sort: the line goes with the rows it spoke of', async () => {
    const s = source();
    await visit(s);
    const ui = (over: Record<string, unknown>) => (
      <PermissionProvider roles={NO_ROLES} permissions={NO_ROLES} userRoles={NO_NAMES} user={USERS.ann}>
        <SchemaRendererProvider dataSource={s.ds}>
          <ListView schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: ['name'], ...over } as any} dataSource={s.ds} />
        </SchemaRendererProvider>
      </PermissionProvider>
    );
    render(ui({}));
    await asked(s, 2);
    await s.reads[1].fail(new TypeError('Failed to fetch'));
    expect(screen.getByTestId('list-refresh-failed')).toBeInTheDocument();
    await act(async () => { grid.onSortChange([{ field: 'name', order: 'desc' }]); });
    await asked(s, 3);
    expect(names()).toBeNull();
    expect(screen.queryByTestId('list-refresh-failed')).not.toBeInTheDocument();
  });

  it('CONTROL: a failed refresh of rows this visit has read shows the error panel, as before', async () => {
    const s = source();
    const ref = React.createRef<ListViewHandle>();
    open(s.ds, {}, USERS.ann, ref);
    await asked(s, 1);
    await s.reads[0].answer(contacts(3));
    await act(async () => { ref.current!.refresh(); });
    await asked(s, 2);
    await s.reads[1].fail(new TypeError('Failed to fetch'));
    expect(screen.getByTestId('list-error-state')).toBeInTheDocument();
  });
});
