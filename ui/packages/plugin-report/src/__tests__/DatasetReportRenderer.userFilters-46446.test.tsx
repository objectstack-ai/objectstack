/**
 * The filters a report gives its reader (`ReportSchema.userFilters`,
 * objectstack#46446).
 *
 * The renderer contract is the TSDoc on the spec key: one record picker per
 * named dimension, a choice becomes one filter on the object field that
 * dimension reads, and it joins the report's own filter once, so the table, its
 * totals, the chart and every drill carry it. A choice in a tree is the chosen
 * record and every record below it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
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
let findFails: string | undefined;
let finds: Array<{ object: string; query: Record<string, any> }>;
beforeEach(() => {
  selections = [];
  finds = [];
  findFails = undefined;
  deny = {};
  rows = { item_group: GROUPS, warehouse: WAREHOUSES };
});

const dataSource: any = {
  getObjectSchema: vi.fn(async (name: string) => OBJECTS[name] ?? null),
  find: vi.fn(async (object: string, query: Record<string, any> = {}) => {
    finds.push({ object, query });
    const parents = query.$filter?.parent?.$in as string[] | undefined;
    if (parents && findFails) throw new Error(findFails);
    const all = rows[object] ?? [];
    const ids = query.$filter?.id?.$in as string[] | undefined;
    const data = all.filter((row) =>
      (!parents || parents.includes(String(row.parent))) && (!ids || ids.includes(String(row.id))));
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

function renderReport(report: Record<string, unknown>, onDrill?: (args: any) => void) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={dataSource} apiFetch={apiFetch}>
        <DatasetReportRenderer report={{ ...BASE, ...report }} dataSource={dataSource} onDrill={onDrill} />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
}

const control = (dimension: string) => screen.findByTestId(`report-user-filter-${dimension}`);
/** Open one control's picker and tick the records named. */
async function pick(dimension: string, ...names: string[]) {
  fireEvent.click(within(await control(dimension)).getAllByRole('button')[0]);
  for (const name of names) fireEvent.click(await screen.findByRole('checkbox', { name }));
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}
const lastFilter = () => selections[selections.length - 1].runtimeFilter;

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

  it('a choice in a tree covers every record below it, and only that control says so', async () => {
    renderReport({ userFilters: { dimensions: ['item_group', 'store'] } });
    const sentence = 'A choice includes everything below it and counts only records you can open.';
    // Said before anything is chosen.
    expect(await control('item_group')).toHaveTextContent(sentence);
    expect(await control('store')).not.toHaveTextContent(sentence);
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
      // Without the parent field the records below a choice cannot be asked for.
      [{ field: 'item_group.parent' }, ['store']],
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
