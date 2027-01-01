/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47996 — a list a page region draws short (capped or compact)
 * draws no filter control, so no filter of the reader's narrows it.
 *
 * The region's width is not known on the first render, so the full toolbar
 * mounts for a moment and its tab bar reports the default tab. The bar then
 * goes; its condition used to stay, and the list showed 2 of 10 records with
 * nothing on screen that said so.
 *
 * Rendered through the REAL page renderer and the REAL `list-view`. The data
 * source applies the filter it is sent, so a wrong filter is a wrong count.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, I18nProvider, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
// Registers the REAL page renderer (module scope, AGENTS.md §测试纪律).
import '@object-ui/components';
// Registers the REAL `list-view`.
import '../index';

const ROWS = Array.from({ length: 10 }, (_, i) => ({
  id: `t-${i + 1}`,
  name: `Task ${i + 1}`,
  status: i < 2 ? 'open' : 'done',
}));

ComponentRegistry.register('object-grid', () => <div data-testid="grid-spy" />, {
  namespace: 'test', label: 'Grid spy', category: 'view',
});

/** Every status value a filter asks for, whatever wraps the conditions. */
const statusesOf = (filter: unknown): string[] =>
  [...JSON.stringify(filter ?? null).matchAll(/"status","[^"]*","(\w+)"/g)].map((match) => match[1]);

const makeDataSource = () => ({
  find: vi.fn(async (_object: string, params: { $top?: number; $filter?: unknown } = {}) => {
    const statuses = statusesOf(params.$filter);
    const matched = ROWS.filter((row) => statuses.every((status) => row.status === status));
    return { data: matched.slice(0, params.$top ?? matched.length), total: matched.length };
  }),
  findOne: vi.fn(async () => null),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  count: vi.fn(async () => ROWS.length),
  getObjectSchema: vi.fn(async (name: string) => ({
    name,
    label: name,
    fields: {
      id: { name: 'id', type: 'text', label: 'Id' },
      name: { name: 'name', type: 'text', label: 'Name' },
      status: {
        name: 'status', type: 'select', label: 'Status',
        options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }],
      },
    },
  })),
  getObjects: vi.fn(async () => []),
  onMutation: () => () => {},
});

const OPEN = { name: 'open', label: 'Open tasks', filter: [{ field: 'status', operator: 'equals', value: 'open' }] };
const DONE = { name: 'done', label: 'Done tasks', filter: [{ field: 'status', operator: 'equals', value: 'done' }] };

const USER_FILTERS: Record<string, unknown> = {
  'a default tab': { element: 'tabs', tabs: [DONE, { ...OPEN, isDefault: true }] },
  'no "All records" tab, so the first is the default': { element: 'tabs', showAllRecords: false, tabs: [OPEN, DONE] },
  'a chip with a default value': { element: 'dropdown', fields: [{ field: 'status', defaultValues: ['open'] }] },
};

/** Reports the widths when `measure()` is called, or at once on observe. */
function stubWidths(region: number, late = false) {
  const pending: Array<() => void> = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      const width = target.hasAttribute('data-region') ? region
        : target.matches('[data-page-type] > div') ? 1200 : undefined;
      if (width === undefined) return;
      const report = () => this.callback([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as never);
      if (late) pending.push(report);
      else report();
    }
    unobserve() {}
    disconnect() {}
  });
  return () => act(() => pending.splice(0).forEach((report) => report()));
}

function renderPage(block: Record<string, unknown>) {
  const dataSource = makeDataSource();
  const page = {
    type: 'home',
    regions: [{ name: 'main', components: [{ type: 'list-view', id: 'tasks', data: { provider: 'object', object: 'task' }, columns: ['name', 'status'], ...block }] }],
  };
  const view = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <ActionProvider>
        <SchemaRendererProvider dataSource={dataSource as never}>
          <SchemaRenderer schema={page as never} />
        </SchemaRendererProvider>
      </ActionProvider>
    </I18nProvider>,
  );
  const lastStatuses = () => statusesOf(dataSource.find.mock.calls[dataSource.find.mock.calls.length - 1]?.[1]?.$filter);
  return { dataSource, lastStatuses, ...view };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a short list is not narrowed by a filter control it does not draw (objectstack#47996)', () => {
  for (const [name, userFilters] of Object.entries(USER_FILTERS)) {
    it(`capped, ${name}: every record is read`, async () => {
      stubWidths(1200);
      const { getAllByTestId, queryByTestId, dataSource } = renderPage({ userFilters });
      // The cap is 5; the filtered list would hold 2.
      await waitFor(() => expect(getAllByTestId('list-capped-row')).toHaveLength(5));
      expect(queryByTestId('user-filters')).toBeNull();
      // Not one read carried it, the first included.
      expect(dataSource.find.mock.calls.flatMap(([, params]) => statusesOf(params?.$filter))).toEqual([]);
    });
  }

  it('compact: every record is read', async () => {
    stubWidths(300);
    const { getAllByTestId, queryByTestId, lastStatuses } = renderPage({ userFilters: USER_FILTERS['a default tab'] });
    await waitFor(() => expect(getAllByTestId('list-compact-row').length).toBeGreaterThan(2));
    expect(queryByTestId('user-filters')).toBeNull();
    expect(lastStatuses()).toEqual([]);
  });

  it('a width that lands after the first read: the filter goes with the bar', async () => {
    const measure = stubWidths(1200, true);
    const { getAllByTestId, queryByTestId, lastStatuses } = renderPage({ userFilters: USER_FILTERS['a default tab'] });
    await waitFor(() => expect(lastStatuses()).toEqual(['open']));
    expect(queryByTestId('user-filters')).not.toBeNull();
    measure();
    await waitFor(() => expect(getAllByTestId('list-capped-row')).toHaveLength(5));
    expect(queryByTestId('user-filters')).toBeNull();
    expect(lastStatuses()).toEqual([]);
  });

  it("the page author's own filter stays on a short list, and is the only one", async () => {
    stubWidths(1200);
    const { getAllByTestId, lastStatuses } = renderPage({
      filter: [{ field: 'status', operator: 'equals', value: 'open' }],
      userFilters: { element: 'tabs', tabs: [{ ...DONE, isDefault: true }] },
    });
    await waitFor(() => expect(getAllByTestId('list-capped-row')).toHaveLength(2));
    expect(lastStatuses()).toEqual(['open']);
  });

  it('CONTROL: a list that draws its tabs is filtered by them, and a click changes the filter', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { findByRole, lastStatuses } = renderPage({ userFilters: USER_FILTERS['a default tab'] });
    await waitFor(() => expect(lastStatuses()).toEqual(['open']));
    fireEvent.click(await findByRole('button', { name: 'Done tasks' }));
    await waitFor(() => expect(lastStatuses()).toEqual(['done']));
  });
});
