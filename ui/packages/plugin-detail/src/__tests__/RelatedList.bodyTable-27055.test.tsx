/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27055, Target 8 — a related list the default record page draws
 * as the record's BODY table (its relationship id in
 * `RecordBodyTablesContext`): the full table face, collapsible from its
 * title, ⤢ to enlarge in place, a totals row under its additive columns, and
 * no 「查看全部」 footer. The same list outside the set keeps its own face.
 *
 * objectstack#29943, narrowed by objectstack#39800 — which columns the totals
 * row adds up: a `currency` or `number` column only when the record's own
 * object rolls it up with `sum` (a currency one in its one known currency); a
 * rate (`unit_price`) or an ordinal (`version_no`, `seq`) never.
 *
 * objectstack#35597 — the totals are the SERVER's, over every row of the list
 * (the parent's `summary` roll-up when it sums that column over the same rows,
 * else the data source's `aggregate` over the list's condition), drawn as the
 * table's own last row; never a sum of the rows on show. The row cap shows the
 * first rows and 「显示全部 N 条」 expands in place; 「↗」 opens the child's list;
 * an empty body table draws its headers and one empty row with the add entry.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { RecordContextProvider } from '@object-ui/react';
import { LocalizationProvider } from '@object-ui/i18n';
import { RelatedList, bodyTableColumnsThatFit } from '../RelatedList';
import { LINES_TABLE } from '../relatedListFace';
import { RecordBodyTablesContext, RelatedEnlargeContext } from '../relatedListCompact';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

/**
 * A server-side `aggregate` over `rows` — every row, whatever the list shows:
 * the spec-shape body (`aggregations`) the record page sends, answered the way
 * `engine.aggregate` answers it.
 */
function serverAggregate(rows: readonly Record<string, unknown>[], childFields: Record<string, any> = {}) {
  return vi.fn(async (_resource: string, params: any) => {
    // The engine's own door (`assertRecordCurrencyAggregatesGrouped`): one such column refuses the whole read.
    const refused = params.aggregations.find((a: any) => childFields[a.field]?.currencyConfig?.currencyMode === 'record');
    if (refused) throw Object.assign(new Error(`'${refused.field}' is an amount in a record's own currency`), { code: 'INVALID_FIELD', status: 400 });
    return [
      Object.fromEntries(
        (params.aggregations as Array<{ field: string; alias: string }>).map((a) => [
          a.alias,
          rows.reduce((n, row) => n + Number(row[a.field] ?? 0), 0),
        ]),
      ),
    ];
  });
}

const summaryRow = () => document.querySelector('[data-testid="data-table-summary-row"]') as HTMLElement | null;
/** A column's total. The cell before the first total holds the row's 「合计」, which is no figure of its column. */
const summaryOf = (key: string) => {
  const cell = document.querySelector(`[data-testid="data-table-summary-${key}"]`);
  return !cell || cell.querySelector('[data-body-table-total-label]') ? null : cell.textContent;
};

const fields = {
  name: { type: 'text', label: 'Product' },
  quantity: { type: 'number', label: 'Quantity' },
  total: { type: 'currency', label: 'Total', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
};
const rows = [
  { id: 'l1', name: 'Widget', quantity: 2, total: 20 },
  { id: 'l2', name: 'Gadget', quantity: 3, total: 45.5 },
];
const columns = [
  { field: 'name', label: 'Product' },
  { field: 'quantity', label: 'Quantity' },
  { field: 'total', label: 'Total' },
];

function renderList(body: boolean, opts: {
  onEnlarge?: (id: string) => void;
  onViewAll?: () => void;
  onNew?: () => void;
  data?: any[];
  serverRows?: readonly Record<string, unknown>[];
  aggregate?: boolean;
  pageSize?: number;
} = {}) {
  const aggregate = serverAggregate(opts.serverRows ?? opts.data ?? rows);
  // The quote rolls its lines' `total` up with `sum` — the declaration that
  // makes the column additive (objectstack#39800).
  const quote = {
    name: 'quote',
    fields: { subtotal: { type: 'summary', summaryOperations: { object: 'quote_line_item', field: 'total', function: 'sum' } } },
  };
  const list = (
    <RelatedList
      title="Line items"
      type="table"
      api="quote_line_item"
      objectName="quote_line_item"
      referenceField="quote"
      parentId="q1"
      columns={columns}
      data={opts.data ?? rows}
      pageSize={opts.pageSize}
      onViewAll={opts.onViewAll ?? vi.fn()}
      onNew={opts.onNew}
      dataSource={{
        find: vi.fn(async () => rows),
        getObjectSchema: vi.fn(async () => ({ name: 'quote_line_item', fields })),
        ...(opts.aggregate === false ? {} : { aggregate }),
      } as any}
    />
  );
  render(
    <RecordContextProvider objectName="quote" recordId="q1" objectSchema={quote} data={{ id: 'q1' }}>
      <RecordBodyTablesContext.Provider value={new Set(body ? ['quote_line_item.quote'] : [])}>
        <RelatedEnlargeContext.Provider value={opts.onEnlarge ?? null}>{list}</RelatedEnlargeContext.Provider>
      </RecordBodyTablesContext.Provider>
    </RecordContextProvider>,
  );
  return { aggregate };
}

describe('RelatedList — the body-table face (objectstack#27055, objectstack#35597)', () => {
  it('draws the full table with the server totals as its last row, and no View All footer', async () => {
    const { aggregate } = renderList(true);
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(document.querySelector('thead')).not.toBeNull();
    await waitFor(() => expect(summaryOf('total')).toContain('$65.50'));
    // The text column is not totalled, nor a number column no roll-up declares
    // additive (objectstack#29943).
    expect(summaryOf('quantity')).toBeNull();
    expect(summaryOf('name')).toBeNull();
    expect(screen.queryByText(/View all/i, { selector: 'button:not([data-body-table-open-list])' })).not.toBeInTheDocument();
    // One aggregate over the list's condition: the parent relationship.
    expect(aggregate).toHaveBeenCalledWith('quote_line_item', {
      aggregations: [{ function: 'sum', field: 'total', alias: 'total' }],
      where: { quote: 'q1' },
    });
  });

  it('the total is the server\'s over EVERY row, not the rows on show (row cap 1 of 3)', async () => {
    const all = [...rows, { id: 'l3', name: 'Gizmo', quantity: 1, total: 100 }];
    renderList(true, { data: all, pageSize: 1 });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(screen.queryByText('Gadget')).not.toBeInTheDocument();
    await waitFor(() => expect(summaryOf('total')).toContain('$165.50'));
  });

  it('past its row cap it offers 「显示全部 N 条」 instead of pages, and expands in place', async () => {
    const all = [...rows, { id: 'l3', name: 'Gizmo', quantity: 1, total: 100 }];
    renderList(true, { data: all, pageSize: 2 });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(screen.queryByText('Gizmo')).not.toBeInTheDocument();
    const showAll = document.querySelector('[data-body-table-show-all]') as HTMLElement;
    expect(showAll.textContent).toContain('3');
    expect(screen.queryByText(/Next/i)).not.toBeInTheDocument();
    fireEvent.click(showAll);
    await waitFor(() => expect(screen.getByText('Gizmo')).toBeInTheDocument());
    expect(document.querySelector('[data-body-table-show-all]')).toBeNull();
  });

  it('CONTROL — within its row cap there is nothing to show all', async () => {
    renderList(true, { pageSize: 10 });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(document.querySelector('[data-body-table-show-all]')).toBeNull();
  });

  it('↗ opens the child list under this record (the host\'s onViewAll)', async () => {
    const onViewAll = vi.fn();
    renderList(true, { onViewAll });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    fireEvent.click(document.querySelector('[data-body-table-open-list]')!);
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it('an empty body table draws its headers and one empty row with the add entry', async () => {
    const onNew = vi.fn();
    renderList(true, { data: [], onNew });
    const empty = await waitFor(() => {
      const el = document.querySelector('[data-body-table-empty]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(Array.from(empty.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['Product', 'Quantity', 'Total']);
    expect(empty.querySelectorAll('[data-body-table-empty-row]')).toHaveLength(1);
    fireEvent.click(empty.querySelector('[data-body-table-empty-add]')!);
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('a data source with no aggregate draws no totals — never a client sum of the rows', async () => {
    renderList(true, { aggregate: false });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(summaryRow()).toBeNull();
  });

  it('collapses from its title and enlarges through ⤢', async () => {
    const onEnlarge = vi.fn();
    renderList(true, { onEnlarge });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    fireEvent.click(document.querySelector('[data-related-card-enlarge]')!);
    expect(onEnlarge).toHaveBeenCalledWith('quote_line_item.quote');
    fireEvent.click(screen.getByText('Line items'));
    await waitFor(() => expect(screen.queryByText('Widget')).not.toBeInTheDocument());
  });

  it('CONTROL — outside the set the list keeps its face: View All, no totals, no ↗', async () => {
    const { aggregate } = renderList(false, { onEnlarge: vi.fn() });
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(summaryRow()).toBeNull();
    expect(aggregate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-related-card-enlarge]')).toBeNull();
    expect(document.querySelector('[data-body-table-open-list]')).toBeNull();
    expect(screen.getByText(/View all/i)).toBeInTheDocument();
    // objectstack#29945 — every data-table header, not only a body table's,
    // carries its whole label for a hover the ellipsis would cut.
    expect(document.querySelector('thead th span[title="Quantity"]')?.textContent).toBe('Quantity');
  });
});

/**
 * objectstack#29943 — the totals row adds up only the columns something
 * declared additive. The fixtures are hotclm's: a contract's versions
 * (`version_no`, an ordinal) and its payment plan (`seq`, an ordinal, beside
 * two amounts). objectstack#35597 — each figure is the server's.
 *
 * objectstack#39800 — a `currency` column follows the same rule as a number
 * one: totalled only when the parent rolls it up with `sum`. A rate
 * (`unit_price`) is a currency the parent rolls nothing up over, and its sum
 * is no figure; a parent that rolls nothing up gets no totals row. A
 * `record` amount with a sibling code field (`paid`) is never totalled: the
 * engine refuses a `sum` roll-up over it at registration (ADR-0144 D6).
 */
describe('RelatedList — which body-table columns are totalled (objectstack#29943, objectstack#39800)', () => {
  const planFields = {
    name: { type: 'text', label: 'Instalment' },
    seq: { type: 'number', label: 'Seq', scale: 0 },
    version_no: { type: 'integer', label: 'Version' },
    planned_amount: { type: 'number', label: 'Planned', scale: 2 },
    fee: { type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } },
    unit_price: { type: 'currency', label: 'Unit price', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } },
    paid: { type: 'currency', label: 'Paid', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    dynamic_fee: { type: 'currency', label: 'Dynamic fee' },
    currency_code: { type: 'text', label: 'Currency' },
    contract: { type: 'master_detail', label: 'Contract', reference: 'clm_contract' },
  };
  const planRows = [
    { id: 'p1', name: 'First', seq: 1, version_no: 1, planned_amount: 1000, fee: 10, unit_price: 50000, paid: 100, dynamic_fee: 1, currency_code: 'EUR' },
    { id: 'p2', name: 'Second', seq: 2, version_no: 2, planned_amount: 2000.5, fee: 20.25, unit_price: 75000, paid: 200, dynamic_fee: 2, currency_code: 'EUR' },
    { id: 'p3', name: 'Third', seq: 3, version_no: 3, planned_amount: 380000, fee: 30, unit_price: 1000, paid: 300, dynamic_fee: 3, currency_code: 'EUR' },
  ];
  const contract = (fields: Record<string, unknown>, data: Record<string, unknown> = {}) => ({ name: 'clm_contract', fields, data });
  const rollUp = (fn: string, field: string, object = 'clm_payment_plan', extra: Record<string, unknown> = {}) => ({
    type: 'summary',
    summaryOperations: { object, field, function: fn, ...extra },
  });

  /** A `sum` roll-up that names this list's key, so its stored figure is the list's total. */
  const named = (field: string, relationshipField = 'contract', extra: Record<string, unknown> = {}) =>
    rollUp('sum', field, 'clm_payment_plan', { relationshipField, ...extra });

  function renderPlan(opts: {
    columns: string[];
    rows?: readonly Record<string, unknown>[];
    parent?: { name: string; fields: unknown; data?: Record<string, unknown> };
    tenantCurrency?: string;
    filter?: Record<string, unknown>;
    referenceField?: string;
    childFields?: Record<string, unknown>;
  }) {
    const rows = opts.rows ?? planRows;
    const referenceField = opts.referenceField ?? 'contract';
    const childFields = opts.childFields ?? planFields;
    const aggregate = serverAggregate(rows, childFields);
    const list = (
      <RecordBodyTablesContext.Provider value={new Set([`clm_payment_plan.${referenceField}`])}>
        <RelatedList
          title="Payment plan"
          type="table"
          api="clm_payment_plan"
          objectName="clm_payment_plan"
          referenceField={referenceField}
          parentId="c1"
          filter={opts.filter as any}
          columns={opts.columns.map((field) => ({ field, label: (childFields as any)[field].label }))}
          data={rows as any[]}
          dataSource={{ find: vi.fn(async () => rows), aggregate, getObjectSchema: vi.fn(async () => ({ name: 'clm_payment_plan', fields: childFields })) } as any}
        />
      </RecordBodyTablesContext.Provider>
    );
    const withParent = opts.parent ? (
      <RecordContextProvider objectName={opts.parent.name} recordId="c1" objectSchema={opts.parent} data={{ id: 'c1', ...(opts.parent.data ?? {}) }}>
        {list}
      </RecordContextProvider>
    ) : (
      list
    );
    const { unmount } = render(
      opts.tenantCurrency ? (
        <LocalizationProvider value={{ currency: opts.tenantCurrency }}>{withParent}</LocalizationProvider>
      ) : (
        withParent
      ),
    );
    return { aggregate, unmount };
  }

  /** Waits for the aggregate reads to settle, then reads the row. */
  async function settled(aggregate: ReturnType<typeof serverAggregate>) {
    await waitFor(() => expect(screen.getByText('First')).toBeInTheDocument());
    await Promise.all(aggregate.mock.results.map((r) => r.value));
    await new Promise((r) => setTimeout(r, 0));
  }

  it('totals no ordinal column — and draws no row when nothing else adds up', async () => {
    const { aggregate } = renderPlan({ columns: ['name', 'seq', 'version_no'], parent: contract({}) });
    await settled(aggregate);
    expect(summaryRow()).toBeNull();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('a currency column no roll-up names — a rate, the unit price — is not totalled', async () => {
    const { aggregate } = renderPlan({ columns: ['name', 'unit_price'], parent: contract({}) });
    await settled(aggregate);
    expect(summaryOf('unit_price')).toBeNull();
    expect(summaryRow()).toBeNull();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('a parent that rolls nothing up gets no totals row, whatever its money and number columns', async () => {
    for (const parent of [undefined, contract({})]) {
      const { aggregate, unmount } = renderPlan({
        columns: ['name', 'unit_price', 'fee', 'paid', 'dynamic_fee', 'planned_amount'],
        parent,
        tenantCurrency: 'EUR',
      });
      await settled(aggregate);
      expect(summaryRow()).toBeNull();
      expect(aggregate).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('a currency column the parent rolls up with sum totals in its own currency; the rate and the ordinal beside it do not', async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'seq', 'unit_price', 'fee'],
      parent: contract({ fee_total: rollUp('sum', 'fee') }),
    });
    await waitFor(() => expect(summaryOf('fee')).toContain('€60.25'));
    expect(summaryOf('unit_price')).toBeNull();
    expect(summaryOf('seq')).toBeNull();
    // One aggregate, over the rolled-up column only.
    expect(aggregate.mock.calls.flatMap((call) => call[1].aggregations)).toEqual([{ function: 'sum', field: 'fee', alias: 'fee' }]);
  });

  it("a rolled-up currency column reads the parent's stored roll-up, in the column's currency", async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'unit_price', 'fee'],
      parent: contract({ fee_total: named('fee') }, { fee_total: 60.25 }),
    });
    await waitFor(() => expect(summaryOf('fee')).toContain('€60.25'));
    expect(summaryOf('unit_price')).toBeNull();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('CONTROL — a currency column with a roll-up other than sum, or a sum over another child, is not totalled', async () => {
    for (const parent of [
      contract({ fee_max: rollUp('max', 'fee') }),
      contract({ fee_count: rollUp('count', 'fee') }),
      contract({ other_fee: rollUp('sum', 'fee', 'clm_invoice') }),
    ]) {
      const { aggregate, unmount } = renderPlan({ columns: ['name', 'fee'], parent });
      await settled(aggregate);
      expect(summaryRow()).toBeNull();
      unmount();
    }
  });

  it('totals a number column the parent rolls up with sum, from the server', async () => {
    renderPlan({
      columns: ['name', 'seq', 'planned_amount'],
      parent: contract({ planned_total: rollUp('sum', 'planned_amount') }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
    // The roll-up names one column; the ordinal beside it stays untotalled.
    expect(summaryOf('seq')).toBeNull();
  });

  it("reads the parent's stored roll-up when it names the list's key — no aggregate is asked", async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      parent: contract({ planned_total: named('planned_amount') }, { planned_total: 7 }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toBe('7'));
    expect(aggregate).not.toHaveBeenCalled();
  });

  // objectstack#44748: which key an unnamed roll-up sums through depends on
  // fields the served child may leave out, so its stored figure is no list's
  // total here: each list asks the server for the total of its own rows.
  const twoKeyFields = {
    ...planFields,
    renewal_of: { type: 'lookup', label: 'Renewal of', reference: 'clm_contract' },
  };

  it.each(['contract', 'renewal_of'])('a roll-up with no relationshipField: the list by `%s` asks the server', async (referenceField) => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      childFields: twoKeyFields,
      referenceField,
      parent: contract({ planned_total: rollUp('sum', 'planned_amount') }, { planned_total: 7 }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aggregate.mock.calls[0][1].where)).toContain(referenceField);
  });

  it('CONTROL — a roll-up naming the second key is that list\'s total', async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      childFields: twoKeyFields,
      referenceField: 'renewal_of',
      parent: contract({ planned_total: named('planned_amount', 'renewal_of') }, { planned_total: 7 }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toBe('7'));
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('CONTROL — a roll-up naming the other key is not this list\'s total: the server aggregates the list', async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      childFields: twoKeyFields,
      parent: contract({ planned_total: named('planned_amount', 'renewal_of') }, { planned_total: 7 }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  describe('an amount in its parent\'s currency, whose sum the engine refuses', () => {
    const followed = { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'contract.currency_code' } };
    const childFields = { ...twoKeyFields, amount: followed };
    const rows = planRows.map((row) => ({ ...row, amount: 300 }));
    // As the showcase's invoice declares it: no `relationshipField`.
    const parent = contract(
      { amount_total: rollUp('sum', 'amount'), planned_total: rollUp('sum', 'planned_amount') },
      { amount_total: 900, currency_code: 'EUR' },
    );

    it('reads the stored roll-up on the list the amount follows, and the column beside it asks the server', async () => {
      const { aggregate } = renderPlan({ columns: ['name', 'amount', 'planned_amount'], childFields, parent, rows });
      await waitFor(() => expect(summaryOf('amount')).toContain('€900.00'));
      await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
      expect(aggregate.mock.calls.flatMap((call) => call[1].aggregations.map((a: any) => a.field))).toEqual(['planned_amount']);
    });

    it.each([
      ['a list by another key', { referenceField: 'renewal_of' }],
      ['a list with a filter of its own', { filter: { seq: 1 } }],
      ['a reader served no stored figure', { parent: { ...parent, data: { currency_code: 'EUR' } } }],
    ])('draws no total on %s, and the column beside it keeps its own', async (_what, over) => {
      const { aggregate } = renderPlan({ columns: ['name', 'amount', 'planned_amount'], childFields, parent, rows, ...over });
      await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
      expect(summaryOf('amount')).toBeNull();
      expect(aggregate.mock.calls.flatMap((call) => call[1].aggregations.map((a: any) => a.field))).toEqual(['planned_amount']);
    });
  });

  it('CONTROL — a roll-up with its own filter is not this list\'s total: the server aggregates the list', async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      parent: contract({ planned_total: named('planned_amount', 'contract', { filter: { seq: { $gt: 1 } } }) }, { planned_total: 7 }),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it("CONTROL — a list with its own filter asks the server over that condition, not the parent's roll-up", async () => {
    const { aggregate } = renderPlan({
      columns: ['name', 'planned_amount'],
      filter: { seq: { $gt: 1 } },
      parent: contract({ planned_total: named('planned_amount') }, { planned_total: 7 }),
    });
    await waitFor(() => expect(aggregate).toHaveBeenCalledTimes(1));
    const where = aggregate.mock.calls[0][1].where;
    // The parent relationship AND the list's own filter.
    expect(JSON.stringify(where)).toContain('contract');
    expect(JSON.stringify(where)).toContain('seq');
  });

  it('reads the roll-up in the array-shaped field container too', async () => {
    renderPlan({
      columns: ['name', 'planned_amount'],
      parent: contract([{ name: 'planned_total', ...rollUp('sum', 'planned_amount') }] as any),
    });
    await waitFor(() => expect(summaryOf('planned_amount')).toContain('383,000.5'));
  });

  it('CONTROL — the same number column without a sum roll-up is not totalled', async () => {
    for (const parent of [
      undefined, // no record page in scope at all
      contract({}),
      contract({ instalments: rollUp('count', 'planned_amount') }),
      contract({ planned_max: rollUp('max', 'planned_amount') }),
      contract({ other_total: rollUp('sum', 'planned_amount', 'clm_invoice') }),
    ]) {
      const { aggregate, unmount } = renderPlan({ columns: ['name', 'planned_amount'], parent });
      await settled(aggregate);
      expect(summaryRow()).toBeNull();
      unmount();
    }
  });

  it('a dynamic amount totals in the tenant default currency', async () => {
    renderPlan({ columns: ['name', 'dynamic_fee'], parent: contract({ fee_total: rollUp('sum', 'dynamic_fee') }), tenantCurrency: 'CNY' });
    await waitFor(() => expect(summaryOf('dynamic_fee')).toMatch(/CN¥|¥/));
    expect(summaryOf('dynamic_fee')).toContain('6.00');
  });

  // objectstack#35710 — with no currency resolving the column's cells still
  // draw as amounts (two places, no symbol); the total is the same server
  // figure drawn the same way, never a missing last row.
  it('with no currency resolving, the total is the server figure drawn as its cells are: an amount, no symbol', async () => {
    const { aggregate } = renderPlan({ columns: ['name', 'dynamic_fee'], parent: contract({ fee_total: rollUp('sum', 'dynamic_fee') }) });
    await waitFor(() => expect(summaryOf('dynamic_fee')).not.toBeNull());
    expect(summaryOf('dynamic_fee')).toMatch(/(^|\D)6\.00$/);
    expect(summaryOf('dynamic_fee')).not.toMatch(/[$€¥£]|[A-Z]{3}/);
    expect(aggregate.mock.calls[0][1].aggregations).toEqual([{ function: 'sum', field: 'dynamic_fee', alias: 'dynamic_fee' }]);
    expect(aggregate.mock.calls[0][1].groupBy ?? []).toEqual([]);
  });
});

/**
 * objectstack#29945 — a body table wider than the details column it sits in
 * (ADR-0085 keeps it there) says so, and ⤢ is offered in words. A table that
 * fits shows none of it.
 *
 * objectstack#35742 — never a half-cut column: the table draws the leading
 * run of its columns, in their priority order, that fits whole in the column,
 * and leaves the rest to ⤢ 「全部列」. Only a table whose FIRST column is wider
 * than the box still scrolls inside it, that column pinned as the row's
 * identity, with the table's right-edge shadow (objectstack#29945).
 *
 * jsdom lays nothing out, so the scroll box's widths are stubbed: each drawn
 * column header is 120 px of scroll width inside a details column of
 * `detailsPx` (680 px unless a case narrows it). The width each column asks
 * for is the inline width the table gives its header.
 */
describe('RelatedList — a body table wider than its column (objectstack#29945, objectstack#35742)', () => {
  const COLUMN_PX = 120;
  let detailsPx = 680;
  const proto = HTMLElement.prototype;
  const saved = {
    scrollWidth: Object.getOwnPropertyDescriptor(proto, 'scrollWidth'),
    clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
  };
  beforeAll(() => {
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-table-scroll-box') ? this.querySelectorAll('thead th').length * COLUMN_PX : 0;
      },
    });
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-table-scroll-box') ? detailsPx : 0;
      },
    });
  });
  afterAll(() => {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as any)[key];
    }
  });
  afterEach(() => {
    detailsPx = 680;
  });

  const wideFields: Record<string, { type: string; label: string }> = {
    name: { type: 'text', label: 'Version' },
    file: { type: 'text', label: 'File' },
    submitter: { type: 'text', label: 'Submitter' },
    owner: { type: 'text', label: 'Business owner' },
    status: { type: 'text', label: 'Status' },
    signed_copy: { type: 'text', label: 'Signed copy' },
    completed: { type: 'text', label: 'Completed' },
    created: { type: 'text', label: 'Created' },
  };
  const wideRows = [
    { id: 'v1', name: 'V1', file: 'a.pdf', submitter: 'Ada', owner: 'Business Lead', status: 'Open', signed_copy: 'yes', completed: '2026-01-02', created: '2026-01-01' },
    { id: 'v2', name: 'V2', file: 'b.pdf', submitter: 'Bo', owner: 'Business Lead', status: 'Done', signed_copy: 'no', completed: '2026-02-02', created: '2026-02-01' },
  ];

  function renderVersions(keys: string[], onEnlarge = vi.fn()) {
    render(
      <RecordBodyTablesContext.Provider value={new Set(['clm_version.contract'])}>
        <RelatedEnlargeContext.Provider value={onEnlarge}>
          <RelatedList
            title="Versions"
            type="table"
            api="clm_version"
            objectName="clm_version"
            referenceField="contract"
            columns={keys.map((field) => ({ field, label: wideFields[field].label }))}
            data={wideRows}
            dataSource={{ find: vi.fn(async () => wideRows), getObjectSchema: vi.fn(async () => ({ name: 'clm_version', fields: wideFields })) } as any}
          />
        </RelatedEnlargeContext.Provider>
      </RecordBodyTablesContext.Provider>,
    );
    return onEnlarge;
  }
  const host = () => document.querySelector('[data-body-table-overflow]') as HTMLElement | null;
  const headerCells = () => Array.from(document.querySelectorAll('thead th')) as HTMLElement[];
  const headerKeys = () => headerCells().map((th) => th.getAttribute('data-column-key'));
  const askedWidth = (th: HTMLElement) => parseFloat(th.style.minWidth);
  const shadow = () => document.querySelector('[data-testid="data-table-scroll-shadow-right"]');
  const enlarge = () => document.querySelector('[data-related-card-enlarge]') as HTMLElement | null;

  it('eight columns in the details column: the leading ones that fit whole are drawn, the rest wait behind ⤢ in words', async () => {
    const all = Object.keys(wideFields);
    const onEnlarge = renderVersions(all);
    await waitFor(() => expect(screen.getByText('V1')).toBeInTheDocument());
    await waitFor(() => expect(host()?.getAttribute('data-body-table-columns-omitted')).not.toBeNull());
    const drawn = headerKeys();
    // The leading run, in priority order — never a column picked from the middle.
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(all.length);
    expect(drawn).toEqual(all.slice(0, drawn.length));
    expect(host()?.getAttribute('data-body-table-columns-omitted')).toBe(String(all.length - drawn.length));
    // Width containment: what is drawn fits whole in the column — no column
    // cut at the right edge, so nothing scrolls, nothing is pinned, no shadow.
    expect(headerCells().reduce((sum, th) => sum + askedWidth(th), 0)).toBeLessThanOrEqual(detailsPx);
    expect(host()?.getAttribute('data-body-table-overflow')).toBe('true');
    // The table re-reads its box on a resize of its content, which jsdom
    // never reports; a scroll event asks it the same question.
    fireEvent.scroll(document.querySelector('[data-table-scroll-box]') as HTMLElement);
    await waitFor(() => expect(shadow()).toBeNull());
    expect(headerCells().some((th) => /\bsticky\b/.test(th.className))).toBe(false);
    expect(enlarge()?.getAttribute('data-overflow')).toBe('true');
    // Named by its visible label, not an icon-only aria-label.
    expect(enlarge()?.textContent?.trim()).not.toBe('');
    expect(enlarge()?.hasAttribute('aria-label')).toBe(false);
    fireEvent.click(enlarge()!);
    expect(onEnlarge).toHaveBeenCalledWith('clm_version.contract');
    // A header the ellipsis could cut carries its whole label.
    expect(screen.getByTitle('Business owner')).toBeInTheDocument();
  });

  it('a first column wider than the box still scrolls inside it: pinned, shadowed, and the shadow clears at the end', async () => {
    detailsPx = 60;
    renderVersions(Object.keys(wideFields));
    await waitFor(() => expect(shadow()).not.toBeNull());
    // Never fewer than one column.
    expect(headerKeys()).toEqual(['name']);
    expect(headerCells()[0].className).toMatch(/\bsticky\b/);
    const box = document.querySelector('[data-table-scroll-box]') as HTMLElement;
    Object.defineProperty(box, 'scrollLeft', { configurable: true, value: COLUMN_PX - detailsPx });
    fireEvent.scroll(box);
    await waitFor(() => expect(shadow()).toBeNull());
    expect(headerCells()[0].className).toMatch(/\bsticky\b/);
    expect(host()?.getAttribute('data-body-table-overflow')).toBe('true');
  });

  it('CONTROL — three columns that fit: every column drawn, no shadow, no pinned column, the icon-only ⤢', async () => {
    renderVersions(['name', 'file', 'status']);
    await waitFor(() => expect(screen.getByText('V1')).toBeInTheDocument());
    expect(host()?.getAttribute('data-body-table-overflow')).toBe('false');
    expect(host()?.hasAttribute('data-body-table-columns-omitted')).toBe(false);
    expect(headerKeys()).toEqual(['name', 'file', 'status']);
    expect(shadow()).toBeNull();
    expect(headerCells().some((th) => /\bsticky\b/.test(th.className))).toBe(false);
    expect(enlarge()?.hasAttribute('data-overflow')).toBe(false);
    expect(enlarge()?.textContent?.trim()).toBe('');
    expect(enlarge()?.hasAttribute('aria-label')).toBe(true);
  });
});

describe('bodyTableColumnsThatFit — the leading columns that fit whole (objectstack#35742)', () => {
  const widths = new Map([['a', 200], ['b', 150], ['c', 150], ['d', 100]]);

  it('counts the leading run whose widths sum to no more than the room', () => {
    expect(bodyTableColumnsThatFit(['a', 'b', 'c', 'd'], widths, 520)).toBe(3);
    expect(bodyTableColumnsThatFit(['a', 'b', 'c', 'd'], widths, 500)).toBe(3);
    expect(bodyTableColumnsThatFit(['a', 'b', 'c', 'd'], widths, 499)).toBe(2);
  });

  it('never fewer than one column, and none left out when every column fits', () => {
    expect(bodyTableColumnsThatFit(['a', 'b'], widths, 100)).toBe(1);
    expect(bodyTableColumnsThatFit(['a', 'b', 'c', 'd'], widths, 600)).toBeNull();
  });

  it('a column not yet measured leaves nothing out, so the table draws it and measures again', () => {
    expect(bodyTableColumnsThatFit(['a', 'x', 'b'], widths, 250)).toBeNull();
  });
});

describe('RelatedList — a body table draws the edit grid\'s rows (objectstack#46172)', () => {
  // The table's root: the box's ancestor the table lays out at full height.
  const tableRoot = () => document.querySelector('[data-testid="data-table-scroll-box"]')?.closest('.h-full') as HTMLElement | null;

  it('37px data rows under a 32px header, the measures the lines are edited in', async () => {
    renderList(true);
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    const classes = (tableRoot()?.className ?? '').split(/\s+/);
    expect(LINES_TABLE.split(' ').every((c) => classes.includes(c))).toBe(true);
    expect(LINES_TABLE).toContain('[&_tbody_td]:h-9.25');
    expect(LINES_TABLE).toContain('[&_tbody_td]:py-0');
    expect(LINES_TABLE).toContain('[&_thead_th]:h-8');
    expect(LINES_TABLE).toContain('[&_thead_th]:py-0');
  });

  it('CONTROL — the same list outside the body-table set keeps the table\'s own row height', async () => {
    renderList(false);
    await waitFor(() => expect(screen.getByText('Widget')).toBeInTheDocument());
    expect(tableRoot()?.className ?? '').not.toContain('[&_tbody_td]:h-');
  });
});

describe('RelatedList — a body table in the record preview drawer settles its columns (objectstack#37212)', () => {
  // The preview drawer opens 460 px wide, which leaves its details column a
  // 326 px scroll box: the width at which this list's column cap read the
  // table data-table drew for the PREVIOUS cap (data-table adopts a new
  // `columns` prop a commit later) and flipped 1 -> 2 -> 1 until React gave
  // up with "Maximum update depth exceeded" (#185). The full page's details
  // column is wide enough that nothing is left out, so it never flipped.
  //
  // The layout below is the browser's, reduced to what the cap reads: a data
  // header cell is as wide as its inline min-width (else its own natural
  // width), the row-actions cell is 66 px, and a table narrower than its box
  // stretches to fill it, the actions cell taking its share.
  const ACTIONS_PX = 66;
  const NATURAL_PX: Record<string, number> = { product: 104, tier: 156, quantity: 112, total: 120 };
  let boxPx = 326;
  // The width a cell with no text yet (a lookup's loading placeholder) draws
  // at; `null` lays no cell out, and the table estimates from text lengths.
  let placeholderPx: number | null = null;
  const proto = HTMLElement.prototype;
  const saved = {
    scrollWidth: Object.getOwnPropertyDescriptor(proto, 'scrollWidth'),
    clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
    getBoundingClientRect: Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect'),
  };
  const dataCellPx = (th: HTMLElement) =>
    parseFloat(th.style.minWidth) || NATURAL_PX[th.getAttribute('data-column-key') ?? ''] || 0;
  const tableOf = (box: HTMLElement) => {
    const heads = Array.from(box.querySelectorAll<HTMLElement>('thead th[data-column-key]'));
    const data = heads.reduce((sum, th) => sum + dataCellPx(th), 0);
    const natural = data + ACTIONS_PX;
    const stretch = Math.max(0, boxPx - natural);
    return { natural, actionsPx: ACTIONS_PX + (stretch * ACTIONS_PX) / natural };
  };
  beforeAll(() => {
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-table-scroll-box') ? boxPx : 0;
      },
    });
    Object.defineProperty(proto, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-table-scroll-box') ? Math.max(boxPx, tableOf(this).natural) : 0;
      },
    });
    Object.defineProperty(proto, 'getBoundingClientRect', {
      configurable: true,
      value(this: HTMLElement) {
        // A header's full-width row spans its cell, so the cell keeps no room around it.
        if (placeholderPx !== null && this.parentElement?.tagName === 'TH') return this.parentElement.getBoundingClientRect();
        const box = this.tagName === 'TH' ? this.closest<HTMLElement>('[data-table-scroll-box]') : null;
        const text = (this.textContent ?? '').replace(/\u200b/g, '').trim();
        const cellPx = placeholderPx !== null && this.hasAttribute('data-auto-width-key') ? text.length * 8 || placeholderPx : 0;
        const width = cellPx ? cellPx : !box ? 0 : this.hasAttribute('data-column-key') ? dataCellPx(this) : tableOf(box).actionsPx;
        return { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: width, width, height: 0, toJSON() {} } as DOMRect;
      },
    });
  });
  afterAll(() => {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as any)[key];
    }
  });
  afterEach(() => {
    boxPx = 326;
    placeholderPx = null;
    vi.restoreAllMocks();
  });

  // The first column's cells store a long value and draw a short label, so the
  // table's first estimate of it (from the stored value) is wider than the
  // width it asks for once drawn — the move that set the cap flipping.
  const lineFields = {
    product: {
      type: 'select',
      label: 'Product',
      options: [{ value: 'enterprise_license_annual_plan', label: 'License' }],
    },
    tier: { type: 'text', label: 'Tier level' },
    quantity: { type: 'number', label: 'Quantity' },
    total: { type: 'currency', label: 'Total', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
  };
  const lineRows = [
    { id: 'l1', product: 'enterprise_license_annual_plan', tier: 'ent', quantity: 2, total: 20 },
    { id: 'l2', product: 'enterprise_license_annual_plan', tier: 'std', quantity: 3, total: 45 },
  ];

  function renderLines({ enlarge = true }: { enlarge?: boolean } = {}) {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <RecordBodyTablesContext.Provider value={new Set(['opportunity_line_item.opportunity'])}>
        <RelatedEnlargeContext.Provider value={enlarge ? vi.fn() : null}>
          <RelatedList
            title="Line items"
            type="table"
            api="opportunity_line_item"
            objectName="opportunity_line_item"
            referenceField="opportunity"
            parentId="o1"
            columns={Object.keys(lineFields).map((field) => ({ field, label: (lineFields as any)[field].label }))}
            onRowEdit={vi.fn()}
            dataSource={{
              // The rows arrive from the data source after the schema, as in
              // the drawer: the table first draws them in the commit whose
              // read first measures it.
              find: vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(lineRows), 20))),
              getObjectSchema: vi.fn(async () => ({ name: 'opportunity_line_item', fields: lineFields })),
            } as any}
          />
        </RelatedEnlargeContext.Provider>
      </RecordBodyTablesContext.Provider>,
    );
    return errors;
  }
  const headerKeys = () =>
    Array.from(document.querySelectorAll('thead th[data-column-key]')).map((th) => th.getAttribute('data-column-key'));
  const updateDepthErrors = (errors: { mock: { calls: unknown[][] } }) =>
    errors.mock.calls.filter((call: unknown[]) => /Maximum update depth|#185/.test(call.map(String).join(' ')));

  it('in the 326 px details column of the 460 px preview: the table draws, and the cap settles on a leading run of the columns', async () => {
    const errors = renderLines();
    await waitFor(() => expect(document.querySelector('[data-body-table-columns-omitted]')).not.toBeNull());
    // Let every read the table's re-draws trigger run out.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/failed to render/i)).toBeNull();
    expect(updateDepthErrors(errors)).toEqual([]);
    // Settled: what the list hands is what the table draws, a leading run.
    const host = document.querySelector('[data-body-table-overflow]') as HTMLElement;
    const omitted = Number(host.getAttribute('data-body-table-columns-omitted'));
    const keys = Object.keys(lineFields);
    expect(headerKeys()).toEqual(keys.slice(0, keys.length - omitted));
    expect(screen.getAllByText('License').length).toBeGreaterThan(0);
  });

  // objectstack#47778 — the columns below ask for less than the box once their
  // cells are drawn; the last one's stored value, or its placeholder, does not.
  function renderPlans(field: Record<string, unknown>, rows: Record<string, unknown>[], answers: Record<string, () => Promise<unknown>> = {}) {
    const planFields = { tier: { type: 'text', label: 'Tier level' }, plan: { label: 'Plan', ...field } };
    const headerRuns: string[] = [];
    const seen = new MutationObserver(() => {
      const run = headerKeys().join();
      if (run && run !== headerRuns[headerRuns.length - 1]) headerRuns.push(run);
    });
    seen.observe(document.body, { childList: true, subtree: true });
    render(
      <RecordBodyTablesContext.Provider value={new Set(['opportunity_line_item.opportunity'])}>
        <RelatedEnlargeContext.Provider value={vi.fn()}>
          <RelatedList
            title="Line items"
            type="table"
            api="opportunity_line_item"
            objectName="opportunity_line_item"
            referenceField="opportunity"
            parentId="o1"
            columns={[{ field: 'tier', label: 'Tier level' }, { field: 'plan', label: 'Plan' }]}
            dataSource={{
              find: vi.fn(async (resource: string) => (answers[resource] ? answers[resource]() : rows)),
              getObjectSchema: vi.fn(async (name: string) => ({
                name,
                fields: name === 'opportunity_line_item' ? planFields : { name: { type: 'text', label: 'Name' } },
              })),
            } as any}
          />
        </RelatedEnlargeContext.Provider>
      </RecordBodyTablesContext.Provider>,
    );
    return { headerRuns, stop: () => seen.disconnect() };
  }

  it('a column whose stored value is longer than what its cells draw is not left out on first load (objectstack#47778)', async () => {
    const { headerRuns, stop } = renderPlans(
      { type: 'select', options: [{ value: 'enterprise_license_annual_plan', label: 'License' }] },
      [{ id: 'l1', tier: 'ent', plan: 'enterprise_license_annual_plan' }],
    );
    await waitFor(() => {
      expect(screen.getByText('License')).toBeInTheDocument();
      expect(headerKeys()).toEqual(['tier', 'plan']);
    });
    stop();
    expect(document.querySelector('[data-body-table-columns-omitted]')).toBeNull();
    expect(headerRuns).toEqual(['tier,plan']);
  });

  it('a lookup column left out around its loading placeholder comes back once the names arrive and it fits (objectstack#47778)', async () => {
    placeholderPx = 300;
    let arrive = () => {};
    const names = new Promise<void>((resolve) => { arrive = resolve; });
    const { stop } = renderPlans(
      { type: 'lookup', reference: 'plan' },
      [{ id: 'l1', tier: 'ent', plan: 'p1' }],
      { plan: () => names.then(() => [{ id: 'p1', name: 'Gold' }]) },
    );
    await waitFor(() => expect(headerKeys()).toEqual(['tier']));
    await act(async () => { arrive(); });
    await waitFor(() => {
      expect(screen.getByText('Gold')).toBeInTheDocument();
      expect(headerKeys()).toEqual(['tier', 'plan']);
    });
    stop();
  });

  it('CONTROL — a lookup column whose names do not fit either stays left out', async () => {
    placeholderPx = 300;
    let arrive = () => {};
    const names = new Promise<void>((resolve) => { arrive = resolve; });
    const { headerRuns, stop } = renderPlans(
      { type: 'lookup', reference: 'plan' },
      [{ id: 'l1', tier: 'ent', plan: 'p1' }],
      { plan: () => names.then(() => [{ id: 'p1', name: 'Enterprise license, annual, all regions' }]) },
    );
    await waitFor(() => expect(headerKeys()).toEqual(['tier']));
    const settled = headerRuns.length;
    await act(async () => { arrive(); });
    // Drawn once more to be measured by its names, and left out again.
    await waitFor(() => expect(headerRuns.slice(settled)).toEqual(['tier,plan', 'tier']));
    stop();
  });

  it('columns left out in a narrow box come back at the width they fit, whatever the row actions stretched to (objectstack#47778)', async () => {
    boxPx = 1052;
    renderLines();
    const keys = Object.keys(lineFields);
    await waitFor(() => expect(screen.getAllByText('License').length).toBeGreaterThan(0));
    const heads = Array.from(document.querySelectorAll<HTMLElement>('thead th[data-column-key]'));
    expect(headerKeys()).toEqual(keys);
    const fits = heads.reduce((sum, th) => sum + dataCellPx(th), 0) + ACTIONS_PX;
    const box = document.querySelector('[data-table-scroll-box]') as HTMLElement;
    // jsdom reports no resize; a change of the box's content asks for a read.
    const resizeTo = (px: number) => act(() => {
      boxPx = px;
      box.appendChild(document.createElement('span'));
    });
    resizeTo(326);
    await waitFor(() => expect(headerKeys().length).toBeLessThan(keys.length));
    resizeTo(fits);
    await waitFor(() => expect(headerKeys()).toEqual(keys));
    resizeTo(fits - 1);
    await waitFor(() => expect(headerKeys()).toEqual(keys.slice(0, -1)));
  });

  it('a column hidden from the header menu is the table\'s own choice: a later narrowing is still read (cap and overflow cue)', async () => {
    boxPx = 1052;
    renderLines();
    await waitFor(() => expect(headerKeys()).toEqual(Object.keys(lineFields)));
    const total = document.querySelector('thead th[data-column-key="total"]') as HTMLElement;
    fireEvent.contextMenu(total);
    fireEvent.click(await screen.findByText('Hide column'));
    await waitFor(() => expect(headerKeys()).toEqual(['product', 'tier', 'quantity']));
    const host = document.querySelector('[data-body-table-overflow]') as HTMLElement;
    expect(host.hasAttribute('data-body-table-columns-omitted')).toBe(false);
    // Narrowed to the drawer's details column. jsdom reports no resize; a
    // change of the box's content asks the read the same question.
    boxPx = 326;
    const box = document.querySelector('[data-table-scroll-box]') as HTMLElement;
    act(() => {
      box.appendChild(document.createElement('span'));
    });
    await waitFor(() => expect(host.getAttribute('data-body-table-columns-omitted')).not.toBeNull());
    expect(headerKeys().length).toBeLessThan(3);
    expect(host.getAttribute('data-body-table-overflow')).toBe('true');
  });

  it('a page with no ⤢ (an authored one) leaves no column out: the table scrolls, its first column pinned (objectstack#46172)', async () => {
    renderLines({ enlarge: false });
    const host = await waitFor(() => {
      const el = document.querySelector('[data-body-table-overflow="true"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(host.hasAttribute('data-body-table-columns-omitted')).toBe(false);
    expect(headerKeys()).toEqual(Object.keys(lineFields));
    expect(document.querySelector('thead th[data-column-key="product"]')).toHaveClass('sticky');
  });

  it('CONTROL — the full page\'s wide details column: every column drawn, none left out, no error', async () => {
    boxPx = 1052;
    const errors = renderLines();
    await waitFor(() => expect(screen.getAllByText('License').length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(/failed to render/i)).toBeNull();
    expect(updateDepthErrors(errors)).toEqual([]);
    expect(document.querySelector('[data-body-table-columns-omitted]')).toBeNull();
    expect(headerKeys()).toEqual(Object.keys(lineFields));
  });
});
