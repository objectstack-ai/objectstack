// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47840 — a list page reads by its own state, never by the state
 * of the list page before it.
 *
 * The sidebar moves between two list pages over one object without a full
 * load, and the page used to keep one mounted list for both: the second page's
 * read carried the first page's tab filter, and its search text, until a
 * reload.
 *
 * The REAL `ListView` is mounted under a real browser router, and the data
 * source applies the filter and search it is sent, so a state carried over is
 * a wrong record count.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { BrowserRouter, Link, useLocation } from 'react-router-dom';
import { ActionProvider } from '@object-ui/react';

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await (importOriginal as any)();
  return { ...actual, useAuth: () => ({}) };
});

let adapter: any;
let objects: any[];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await (importOriginal as any)();
  return { ...actual, useAdapter: () => adapter, useMetadata: () => ({ objects }) };
});

// Reached through an `import()` inside a function body: the first load is paid
// at collection, never inside a case (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { InterfaceListPage } from './InterfaceListPage';

const OBJECT = 'task';
const FIELDS = {
  name: { name: 'name', type: 'text', label: 'Name' },
  status: {
    name: 'status', type: 'select', label: 'Status',
    options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }],
  },
};
const ROWS = Array.from({ length: 10 }, (_, i) => ({
  id: `t-${i + 1}`, name: `Task ${i + 1}`, status: i < 2 ? 'open' : 'done',
}));

const tab = (value: string, extra = {}) => ({
  name: value, label: `Only ${value}`, filter: [{ field: 'status', operator: 'equals', value }], ...extra,
});
const PAGES: Record<string, any> = {
  open_first: { userFilters: { element: 'tabs', tabs: [tab('open', { isDefault: true }), tab('done')] } },
  done_first: { userFilters: { element: 'tabs', tabs: [tab('open'), tab('done', { isDefault: true })] } },
  plain: {},
};

/** The status values and the search text the list's last read asked for, and the records it got. */
function lastRead() {
  const call = adapter.find.mock.calls[adapter.find.mock.calls.length - 1];
  return call && { ...asked(call[1]), total: matching(call[1]).length };
}
const asked = (params: any) => ({
  statuses: [...JSON.stringify(params?.$filter ?? null).matchAll(/"status","[^"]*","(\w+)"/g)].map((m) => m[1]),
  search: params?.$search ?? '',
});
const matching = (params: any) => {
  const { statuses, search } = asked(params);
  return ROWS.filter((row) => statuses.every((s) => row.status === s) && row.name.includes(search));
};

function Shell() {
  const name = useLocation().pathname.slice(1);
  return (
    <>
      {Object.keys(PAGES).map((key) => <Link key={key} to={`/${key}`}>{`go ${key}`}</Link>)}
      <InterfaceListPage page={{ name, label: name, interfaceConfig: { source: OBJECT, columns: ['name', 'status'], ...PAGES[name] } } as any} />
    </>
  );
}

function open(path: string) {
  window.history.replaceState({}, '', path);
  render(<ActionProvider><BrowserRouter><Shell /></BrowserRouter></ActionProvider>);
}
const go = (page: string) => fireEvent.click(screen.getByText(`go ${page}`));

beforeEach(() => {
  objects = [{ name: OBJECT, label: 'Task', fields: FIELDS }];
  adapter = {
    find: vi.fn(async (_object: string, params: any) => ({ data: matching(params), total: matching(params).length })),
    findOne: vi.fn(async () => null),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, label: 'Task', fields: FIELDS })),
  };
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
});

describe('from one list page to another over the same object (objectstack#47840)', () => {
  const ALL = { statuses: [], search: '', total: 10 };
  const OPEN = { statuses: ['open'], search: '', total: 2 };
  const DONE = { statuses: ['done'], search: '', total: 8 };

  it('a page without tabs, opened from one with a default tab, reads every record', async () => {
    open('/open_first');
    await waitFor(() => expect(lastRead()).toEqual(OPEN));
    go('plain');
    await waitFor(() => expect(lastRead()).toEqual(ALL));
  });

  it('a page with a default tab, opened from one without tabs, reads by its own tab', async () => {
    open('/plain');
    await waitFor(() => expect(lastRead()).toEqual(ALL));
    go('open_first');
    await waitFor(() => expect(lastRead()).toEqual(OPEN));
  });

  it('two pages with different default tabs each read by their own, in both directions', async () => {
    open('/open_first');
    await waitFor(() => expect(lastRead()).toEqual(OPEN));
    go('done_first');
    await waitFor(() => expect(lastRead()).toEqual(DONE));
    go('open_first');
    await waitFor(() => expect(lastRead()).toEqual(OPEN));
  });

  it('a tab the reader clicked stays with its page, and its address keeps it', async () => {
    open('/open_first');
    fireEvent.click(await screen.findByRole('button', { name: 'Only done' }));
    await waitFor(() => expect(lastRead()).toEqual(DONE));
    const kept = window.location.search;
    expect(kept).toContain('done');
    go('plain');
    await waitFor(() => expect(lastRead()).toEqual(ALL));
    expect(window.location.search).toBe('');

    // A reload of the kept address opens on the clicked tab, not the default.
    cleanup();
    open(`/open_first${kept}`);
    await waitFor(() => expect(lastRead()).toEqual(DONE));
  });

  it('a page opened by an address with a chosen tab gives the next page none of it', async () => {
    open('/open_first?uf__tab=done');
    await waitFor(() => expect(lastRead()).toEqual(DONE));
    go('done_first');
    await waitFor(() => expect(lastRead()).toEqual(DONE));
    go('open_first');
    await waitFor(() => expect(lastRead()).toEqual(OPEN));
  });

  it('the search text stays with its page', async () => {
    open('/plain');
    await waitFor(() => expect(lastRead()).toEqual(ALL));
    fireEvent.click(await screen.findByTestId('search-icon-button'));
    fireEvent.change(within(await screen.findByTestId('search-popover')).getByRole('textbox'), { target: { value: 'Task 1' } });
    await waitFor(() => expect(lastRead()).toEqual({ statuses: [], search: 'Task 1', total: 2 }));
    go('done_first');
    await waitFor(() => expect(lastRead()).toEqual(DONE));
  });
});
