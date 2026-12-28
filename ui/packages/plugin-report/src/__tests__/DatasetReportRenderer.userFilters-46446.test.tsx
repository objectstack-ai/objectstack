/**
 * The filters a report gives its reader (`ReportSchema.userFilters`,
 * objectstack#46446).
 *
 * The renderer contract is the TSDoc on the spec key: one record picker per
 * named dimension, a choice becomes one filter on the object field that
 * dimension reads, and it joins the report's own filter once, so the table, its
 * totals, the chart and every drill carry it. A choice in a tree is the chosen
 * record and every record below it; every control says which records it counts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

/** What the reader may not read; empty = everything is open, as with no permission provider. */
let deny: { object?: string; field?: string } = {};
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
      ...actual.usePermissions(),
      isLoaded: true,
      can: (object: string) => object !== deny.object,
      checkField: (object: string, field: string) => `${object}.${field}` !== deny.field,
    }),
  };
});

afterEach(cleanup);

/** Item groups: `raw` holds `steel`, which holds `sheet`. */
const GROUPS = [
  { id: 'raw', name: 'Raw material', parent: null },
  { id: 'steel', name: 'Steel', parent: 'raw' },
  { id: 'sheet', name: 'Sheet', parent: 'steel' },
  { id: 'goods', name: 'Finished goods', parent: null },
];
const WAREHOUSES = [
  { id: 'north', name: 'North store' },
  { id: 'south', name: 'South store' },
];

const OBJECTS: Record<string, { name: string; nameField: string; fields: Record<string, Record<string, unknown>> }> = {
  stock_ledger_entry: {
    name: 'stock_ledger_entry',
    nameField: 'name',
    fields: {
      item: { type: 'lookup', reference: 'item', label: 'Item' },
      warehouse: { type: 'lookup', reference: 'warehouse', label: 'Warehouse' },
      handlers: { type: 'lookup', reference: 'warehouse', multiple: true, label: 'Handled in' },
      kind: { type: 'select', label: 'Kind' },
    },
  },
  item: {
    name: 'item',
    nameField: 'name',
    fields: { name: { type: 'text' }, item_group: { type: 'lookup', reference: 'item_group', label: 'Item group' } },
  },
  item_group: {
    name: 'item_group',
    nameField: 'name',
    fields: { name: { type: 'text' }, parent: { type: 'tree', reference: 'item_group' } },
  },
  warehouse: { name: 'warehouse', nameField: 'name', fields: { name: { type: 'text' } } },
};

const DATASET = {
  name: 'stock_ledger',
  object: 'stock_ledger_entry',
  include: ['item'],
  dimensions: [
    { name: 'item', field: 'item' },
    { name: 'store', field: 'warehouse', label: 'Store' },
    { name: 'item_group', field: 'item.item_group' },
    { name: 'handled_in', field: 'handlers' },
    { name: 'kind', field: 'kind' },
  ],
};

let selections: Array<Record<string, any>>;
let rows: Record<string, Array<Record<string, unknown>>>;
let findFails: string | Error | undefined;
/** Holds the read of what is below a record until the test lets go of it, by parent id. */
let held: Record<string, Promise<void>>;
/** The definitions the server serves this reader. */
let served: Record<string, unknown>;
let finds: Array<{ object: string; query: Record<string, any> }>;
beforeEach(() => {
  selections = [];
  finds = [];
  findFails = undefined;
  held = {};
  served = { ...OBJECTS };
  deny = {};
  rows = { item_group: GROUPS, warehouse: WAREHOUSES };
});

const dataSource: any = {
  getObjectSchema: vi.fn(async (name: string) => {
    if (served[name] instanceof Error) throw served[name];
    return served[name] ?? null;
  }),
  find: vi.fn(async (object: string, query: Record<string, any> = {}) => {
    finds.push({ object, query });
    const parents = (query.$filter?.parent ?? query.$filter?.inside)?.$in as string[] | undefined;
    if (parents && findFails) throw typeof findFails === 'string' ? new Error(findFails) : findFails;
    for (const parent of parents ?? []) await held[parent];
    const all = rows[object] ?? [];
    const ids = query.$filter?.id?.$in as string[] | undefined;
    const data = all.filter((row) =>
      (!parents || parents.includes(String(row.parent ?? row.inside))) && (!ids || ids.includes(String(row.id))));
    const page = data.slice(query.$skip ?? 0, (query.$skip ?? 0) + (query.$top ?? data.length));
    return { data: page, hasMore: (query.$skip ?? 0) + page.length < data.length };
  }),
  queryDataset: vi.fn(async (_dataset: string, selection: Record<string, unknown>) => {
    selections.push(selection);
    return {
      object: 'stock_ledger_entry',
      fields: [{ name: 'item', label: 'Item' }, { name: 'quantity', label: 'Quantity' }],
      rows: [{ item: 'Bolt', quantity: 7 }],
      dimensionFields: { item: 'item' },
      drillRawRows: [{ item: 'bolt' }],
      drillScopes: { quantity: {} },
      totals: [{ dimensions: [], rows: [{ quantity: 7 }] }],
    };
  }),
};

const urls: string[] = [];
const apiFetch: any = vi.fn(async (input: unknown) => {
  urls.push(String(input));
  return new Response(JSON.stringify({ item: DATASET }), { status: 200 });
});

const BASE = { name: 'stock', type: 'summary', dataset: 'stock_ledger', rows: ['item'], values: ['quantity'] };

function reportElement(report: Record<string, unknown>, onDrill?: (args: any) => void) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={dataSource} apiFetch={apiFetch}>
        <DatasetReportRenderer report={{ ...BASE, ...report }} dataSource={dataSource} onDrill={onDrill} />
      </SchemaRendererProvider>
    </I18nProvider>
  );
}
const renderReport = (...args: Parameters<typeof reportElement>) => render(reportElement(...args));

const control = (dimension: string) => screen.findByTestId(`report-user-filter-${dimension}`);
/** Open one control's picker and tick the records named. */
async function pick(dimension: string, ...names: string[]) {
  fireEvent.click(within(await control(dimension)).getAllByRole('button')[0]);
  for (const name of names) fireEvent.click(await screen.findByRole('checkbox', { name }));
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}
const lastFilter = () => selections[selections.length - 1].runtimeFilter;

const COVERS_BELOW = 'A choice includes everything below it and counts only records you can open.';
const COVERS_CHOSEN = 'A choice counts only the records you pick, nothing below them.';

describe('DatasetReportRenderer reads userFilters (objectstack#46446)', () => {
  it('draws one labelled picker per dimension, in order, one outside `rows` included', async () => {
    renderReport({ userFilters: { dimensions: ['item_group', 'store'] } });
    await control('store');
    const drawn = within(screen.getByTestId('report-user-filters')).getAllByTestId(/^report-user-filter-/);
    // The dimension's own label; without one, its field's.
    expect(drawn.map((el) => el.getAttribute('aria-labelledby'))
      .map((id) => document.getElementById(id!)?.textContent)).toEqual(['Item group', 'Store']);
    expect(screen.getByRole('group', { name: 'Store' })).toBeInTheDocument();
    expect(selections.every((s) => s.runtimeFilter === undefined)).toBe(true);
  });

  it('a choice filters the object field on every query: the table with its totals, and the chart', async () => {
    renderReport({
      userFilters: { dimensions: ['store'] },
      runtimeFilter: { kind: 'receipt' },
      chart: { type: 'bar', xAxis: 'item', yAxis: 'quantity' },
    });
    await pick('store', 'North store');
    await waitFor(() => expect(selections.filter((s) => s.runtimeFilter?.$and)).toHaveLength(2));
    for (const selection of selections.slice(-2)) {
      expect(selection.runtimeFilter).toEqual({ $and: [{ kind: 'receipt' }, { warehouse: { $in: ['north'] } }] });
    }
    expect(selections.slice(-2).some((s) => s.totals)).toBe(true);
  });

  it('any record within one control, every control together, and clearing one lets go of it', async () => {
    renderReport({ userFilters: { dimensions: ['store', 'item_group'] } });
    await pick('store', 'North store', 'South store');
    await waitFor(() => expect(lastFilter()).toEqual({ warehouse: { $in: ['north', 'south'] } }));
    await pick('item_group', 'Finished goods');
    await waitFor(() => expect(lastFilter()).toEqual({
      $and: [{ warehouse: { $in: ['north', 'south'] } }, { 'item.item_group': { $in: ['goods'] } }],
    }));
    fireEvent.click(within(await control('store')).getByRole('button', { name: /remove/i }));
    await waitFor(() => expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['goods'] } }));
  });

  it('a choice in a tree covers every record below it, and every control says what it counts', async () => {
    renderReport({ userFilters: { dimensions: ['item_group', 'store'] } });
    // Said before anything is chosen, and to a screen reader on the group.
    expect(await control('item_group')).toHaveTextContent(COVERS_BELOW);
    expect(await control('store')).toHaveTextContent(COVERS_CHOSEN);
    expect(screen.getByRole('group', { name: 'Item group' })).toHaveAccessibleDescription(COVERS_BELOW);
    expect(screen.getByRole('group', { name: 'Store' })).toHaveAccessibleDescription(COVERS_CHOSEN);
    await pick('item_group', 'Raw material');
    await waitFor(() => expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['raw', 'steel', 'sheet'] } }));
    // No query went out for the chosen record alone.
    expect(selections.filter((s) => s.runtimeFilter)).toHaveLength(1);
    expect(await control('item_group')).toHaveTextContent('Raw material');
  });

  it('a choice too large to name in full draws the reason in place of the numbers', async () => {
    rows.item_group = [...GROUPS, ...Array.from({ length: 1000 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, parent: 'raw' }))];
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await screen.findByText('Bolt');
    const before = selections.length;
    await pick('item_group', 'Raw material');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your choice in “Item group” covers more than 1,000 records'));
    expect(screen.queryByText('Bolt')).not.toBeInTheDocument();
    expect(selections).toHaveLength(before);
    // The way back is the control itself.
    fireEvent.click(within(await control('item_group')).getByRole('button', { name: /remove/i }));
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
  });

  it('a tree that cannot be read draws the reason, never the numbers of the chosen record alone', async () => {
    findFails = 'network down';
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await pick('item_group', 'Raw material');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('network down'));
    expect(selections.every((s) => s.runtimeFilter === undefined)).toBe(true);
  });

  it('a refused read of the tree says what the table says of a refusal, not the server\'s words', async () => {
    findFails = Object.assign(new Error('FLS: item_group.parent denied for set stock_user'), { httpStatus: 403, status: 403 });
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await pick('item_group', 'Raw material');
    expect(await screen.findByTestId('dataset-report-forbidden')).toBeInTheDocument();
    expect(screen.queryByText(/stock_user/)).not.toBeInTheDocument();
    expect(selections.every((s) => s.runtimeFilter === undefined)).toBe(true);
    cleanup();
    // Unless the server marked a sentence for the person.
    findFails = Object.assign(findFails, { userMessage: 'Ask the stock office for access to the groups.' });
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await pick('item_group', 'Raw material');
    await waitFor(() => expect(screen.getByTestId('dataset-report-forbidden')).toHaveTextContent('Ask the stock office'));
  });

  it('a reader who may not read the parent field gets the chosen record only, and is told so', async () => {
    // As the server serves it: the field is left out of the definition, and
    // nothing in it says so. The second leg is an answer that still carries it.
    const { parent: _parent, ...fields } = OBJECTS.item_group.fields;
    for (const definition of [{ ...OBJECTS.item_group, fields }, OBJECTS.item_group]) {
      served.item_group = definition;
      deny = { field: 'item_group.parent' };
      const view = renderReport({ userFilters: { dimensions: ['item_group'] } });
      expect(await control('item_group')).toHaveTextContent(COVERS_CHOSEN);
      await pick('item_group', 'Raw material');
      await waitFor(() => expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['raw'] } }));
      expect(finds.some(({ query }) => query.$filter?.parent)).toBe(false);
      view.unmount();
    }
  });

  it('a definition that cannot be read draws no control: whether it is a tree is not known', async () => {
    for (const answer of [new Error('network down'), null, { name: 'item_group' }]) {
      served.item_group = answer;
      const view = renderReport({ userFilters: { dimensions: ['item_group', 'store'] } });
      await control('store');
      expect(screen.getAllByTestId(/^report-user-filter-/)).toHaveLength(1);
      expect(await screen.findByText('Bolt')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('no numbers are drawn while what is below a choice is read', async () => {
    let letGo = () => {};
    held.raw = new Promise((resolve) => { letGo = resolve; });
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await screen.findByText('Bolt');
    await pick('item_group', 'Raw material');
    await waitFor(() => expect(finds.some(({ query }) => query.$filter?.parent)).toBe(true));
    expect(screen.queryByText('Bolt')).not.toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    letGo();
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
    expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['raw', 'steel', 'sheet'] } });
  });

  it('the read of an earlier choice never stands for the present one, late or not', async () => {
    renderReport({ userFilters: { dimensions: ['item_group'] } });
    await pick('item_group', 'Finished goods');
    await waitFor(() => expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['goods'] } }));
    // The answer for "goods" is in hand while the one for both is awaited.
    let letGo = () => {};
    held.steel = new Promise((resolve) => { letGo = resolve; });
    await pick('item_group', 'Steel');
    await waitFor(() => expect(finds.some(({ query }) => query.$filter?.parent?.$in?.includes('steel'))).toBe(true));
    expect(screen.queryByText('Bolt')).not.toBeInTheDocument();
    // Back to one record before that read ends: its late answer is dropped.
    await pick('item_group', 'Steel');
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
    letGo();
    await waitFor(() => expect(finds.some(({ query }) => query.$filter?.parent?.$in?.includes('sheet'))).toBe(true));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- one macrotask, so that a late answer would have landed
    await act(() => new Promise((resolve) => { setTimeout(resolve, 0); }));
    expect(screen.getByText('Bolt')).toBeInTheDocument();
    expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['goods'] } });
  });

  it('another report on the same page starts with no choice, though it names the same filters', async () => {
    const userFilters = { dimensions: ['store'] };
    const view = renderReport({ userFilters });
    await pick('store', 'North store');
    await waitFor(() => expect(lastFilter()).toEqual({ warehouse: { $in: ['north'] } }));
    view.rerender(reportElement({ name: 'stock_by_item', label: 'By item', userFilters }));
    await waitFor(() => expect(lastFilter()).toBeUndefined());
    expect(await control('store')).not.toHaveTextContent('North store');
    // Nor does the first one get its choice back.
    view.rerender(reportElement({ userFilters }));
    await waitFor(() => expect(screen.getByTestId('report-user-filter-store')).toHaveTextContent('Search'));
    expect(lastFilter()).toBeUndefined();
  });

  it('a long choice over a field holding several records is grouped by the hundred', async () => {
    served.warehouse = { ...OBJECTS.warehouse, fields: { ...OBJECTS.warehouse.fields, inside: { type: 'tree' } } };
    rows.warehouse = [...WAREHOUSES, ...Array.from({ length: 149 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, inside: 'north' }))];
    renderReport({ userFilters: { dimensions: ['handled_in'] } });
    await pick('handled_in', 'North store');
    await waitFor(() => expect(lastFilter()?.$or).toHaveLength(2));
    const groups = lastFilter().$or as Array<{ $or: Array<{ handlers: { $contains: string } }> }>;
    expect(groups.map((g) => g.$or.length)).toEqual([100, 50]);
    expect(new Set(groups.flatMap((g) => g.$or.map((c) => c.handlers.$contains))).size).toBe(150);
  });

  it('a field holding several records takes `$contains`, one record per condition', async () => {
    renderReport({ userFilters: { dimensions: ['handled_in'] } });
    await pick('handled_in', 'North store');
    await waitFor(() => expect(lastFilter()).toEqual({ handlers: { $contains: 'north' } }));
    await pick('handled_in', 'South store');
    await waitFor(() => expect(lastFilter()).toEqual({
      $or: [{ handlers: { $contains: 'north' } }, { handlers: { $contains: 'south' } }],
    }));
  });

  it('the records behind a number are filtered by the choice, a path written as the list takes it', async () => {
    const onDrill = vi.fn();
    renderReport({ userFilters: { dimensions: ['item_group'] } }, onDrill);
    await pick('item_group', 'Steel');
    await waitFor(() => expect(lastFilter()).toEqual({ 'item.item_group': { $in: ['steel', 'sheet'] } }));
    fireEvent.click(await screen.findByTestId('dataset-drill-row'));
    await waitFor(() => expect(onDrill).toHaveBeenCalled());
    const { objectFilter } = onDrill.mock.calls[0][0];
    expect(JSON.stringify(objectFilter)).toContain(JSON.stringify({ item_group: { $in: ['steel', 'sheet'] } }));
    expect(JSON.stringify(objectFilter)).toContain('bolt');
    expect(JSON.stringify(objectFilter)).not.toContain('item.item_group');
  });

  it('draws no control for what the reader may not read, and the report works as before', async () => {
    const dimensions = ['store', 'item_group'];
    for (const [denied, left] of [
      [{ object: 'warehouse' }, ['item_group']],
      [{ field: 'stock_ledger_entry.warehouse' }, ['item_group']],
      [{ field: 'stock_ledger_entry.item' }, ['store']],
      [{ field: 'item.item_group' }, ['store']],
    ] as const) {
      deny = denied;
      const view = renderReport({ userFilters: { dimensions } });
      await control(left[0]);
      expect(screen.getAllByTestId(/^report-user-filter-/)
        .map((el) => el.getAttribute('data-testid')), JSON.stringify(denied)).toEqual(left.map((d) => `report-user-filter-${d}`));
      expect(await screen.findByText('Bolt')).toBeInTheDocument();
      expect(lastFilter()).toBeUndefined();
      view.unmount();
    }
  });

  it('draws no control for a name with no records to pick from', async () => {
    renderReport({ userFilters: { dimensions: ['kind', 'nope', 'store'] } });
    await control('store');
    expect(screen.getAllByTestId(/^report-user-filter-/)).toHaveLength(1);
  });

  it('a joined report reads nothing for the key', async () => {
    urls.length = 0;
    // A stored container may still carry a dataset from before it was joined.
    renderReport({
      type: 'joined', userFilters: { dimensions: ['store'] },
      blocks: [{ name: 'on_hand', type: 'summary', dataset: 'stock_ledger', rows: ['item'], values: ['quantity'] }],
    });
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
    expect(screen.queryByTestId('report-user-filters')).not.toBeInTheDocument();
    expect(urls).toEqual([]);
  });

  it('CONTROL: a report without the key draws nothing, reads nothing and posts what it posted before', async () => {
    urls.length = 0;
    renderReport({});
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
    expect(screen.queryByTestId('report-user-filters')).not.toBeInTheDocument();
    expect(urls).toEqual([]);
    expect(finds).toEqual([]);
    expect(selections[0]).not.toHaveProperty('runtimeFilter');
  });
});
