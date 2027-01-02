// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43642 — an interface page that names no `sourceView` takes no
 * filter from any of the object's views.
 *
 * With no `sourceView` the page still picks one of the object's views (its
 * default view, else the first list view) for display defaults such as columns
 * and sort. Nothing that decides WHICH records show may come from that pick:
 * neither the view's `filter` nor its `userFilters`, whose `defaultValues`
 * apply on open. A view the page names keeps supplying both.
 *
 * `ListView` is stubbed and its `schema` recorded: the claim is about what this
 * page hands down.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
  useHref: (to: string) => to,
  useLocation: () => ({ pathname: '/', search: '' }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => {
  const actual = await (importOriginal as any)();
  return {
    ...actual,
    useObjectTranslation: () => ({ t: (_k: string, o?: any) => o?.defaultValue ?? _k }),
  };
});

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await (importOriginal as any)();
  return { ...actual, useAuth: () => ({}) };
});

/** The list schema this page hands down — captured, not rendered. */
let captured: any = null;
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: (props: any) => {
    captured = props.schema;
    return null;
  },
}));

let testObjects: any[];
let adapter: any;

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await (importOriginal as any)();
  return {
    ...actual,
    useAdapter: () => adapter,
    useMetadata: () => ({ objects: testObjects }),
  };
});

// The page reaches this by a dynamic `import()`: pay its load at collection,
// not inside the first case's timeout (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

import { InterfaceListPage } from './InterfaceListPage';

const OBJECT_NAME = 'deal';
const VIEW_KEY = `${OBJECT_NAME}.big`;
const VIEW_COLUMNS = ['name', 'amount'];
const VIEW_FILTER = [{ field: 'amount', operator: 'greater_than', value: 90 }];
const VIEW_SORT = [{ field: 'amount', order: 'desc' }];
const VIEW_USER_FILTERS = {
  element: 'dropdown',
  fields: [{ field: 'stage', defaultValues: ['won'] }],
};
const PAGE_FILTER = [{ field: 'stage', operator: 'equals', value: 'open' }];

const VIEW = {
  name: VIEW_KEY,
  label: 'Big deals',
  type: 'grid',
  columns: VIEW_COLUMNS,
  filter: VIEW_FILTER,
  sort: VIEW_SORT,
  userFilters: VIEW_USER_FILTERS,
};

function dealWith(views: Record<string, unknown>) {
  return {
    name: OBJECT_NAME,
    label: 'Deal',
    fields: {
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount' },
      stage: { type: 'text', label: 'Stage' },
    },
    ...views,
  };
}

/** Render the page and return the schema it handed `ListView`, once `ready`. */
async function handedDown(
  object: any,
  cfg: Record<string, unknown> = {},
  ready: (schema: any) => boolean = (schema) => !!schema?.columns,
): Promise<any> {
  testObjects = [object];
  render(
    <InterfaceListPage
      page={{
        name: 'deal_list',
        label: 'Deals',
        interfaceConfig: { source: OBJECT_NAME, recordAction: 'none', ...cfg },
      }}
    />,
  );
  await waitFor(() => {
    expect(ready(captured)).toBe(true);
  });
  return captured;
}

beforeEach(() => {
  cleanup();
  captured = null;
  testObjects = [];
  adapter = {};
});

describe('InterfaceListPage with no sourceView takes no filter from a view (objectstack#43642)', () => {
  it.each([
    ["the object's default view", dealWith({ list: VIEW })],
    ['the first list view', dealWith({ listViews: { [VIEW_KEY]: VIEW } })],
  ])('hands down neither the filter nor the quick filters of %s', async (_which, object) => {
    const schema = await handedDown(object);
    // The pick itself still happens: its columns and sort are the defaults.
    expect(schema.columns).toEqual(VIEW_COLUMNS);
    expect(schema.sort).toEqual(VIEW_SORT);
    expect(schema.filter).toBeUndefined();
    expect(schema.userFilters).toBeUndefined();
  });

  it('holds the filter back when it arrives with the hydration of a hollow view', async () => {
    adapter = { getView: async () => VIEW };
    const schema = await handedDown(
      dealWith({ listViews: { [VIEW_KEY]: { name: VIEW_KEY, type: 'grid', columns: [] } } }),
      {},
      // The hydrated sort is the signal that the full view body has landed.
      (s) => !!s?.sort,
    );
    expect(schema.columns).toEqual(VIEW_COLUMNS);
    expect(schema.filter).toBeUndefined();
    expect(schema.userFilters).toBeUndefined();
  });

  it("sends the page's own filter and quick filters, and only those", async () => {
    const own = { element: 'dropdown', fields: [{ field: 'amount' }] };
    const schema = await handedDown(dealWith({ list: VIEW }), { filterBy: PAGE_FILTER, userFilters: own });
    expect(schema.filter).toEqual(PAGE_FILTER);
    expect(schema.userFilters).toEqual(own);
  });

  it("CONTROL: a named sourceView still supplies its filter, the page's appended, and its quick filters", async () => {
    const schema = await handedDown(dealWith({ listViews: { [VIEW_KEY]: VIEW } }), {
      sourceView: 'big',
      filterBy: PAGE_FILTER,
    });
    expect(schema.filter).toEqual([...VIEW_FILTER, ...PAGE_FILTER]);
    expect(schema.userFilters).toEqual(VIEW_USER_FILTERS);
  });
});
