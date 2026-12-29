/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `summary` report with two or more `rows` levels draws per-group subtotals
 * (objectstack-ai/objectstack#27975, triage: the default, no new key).
 *
 * It asks the server for every proper prefix of `rows` through
 * `totals.groupings` and draws each outer group as a header row, its inner rows
 * with the outer value left blank, and the SERVER's subtotal row; the subtotal
 * is placed, never summed here. A one-level summary, a `tabular` and a matrix
 * degraded to this table keep their face, and an answer without the prefix
 * groupings (an older server) draws the plain table.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

type Rows = Array<Record<string, unknown>>;
type Result = {
  rows: Rows;
  object?: string;
  dimensionFields?: Record<string, string>;
  drillRawRows?: Rows;
  drillRawTotals?: Rows[];
  drillRanges?: Array<Record<string, { field: string; gte: unknown; lt: unknown }>>;
  drillScopes?: Record<string, Record<string, unknown>>;
  totals?: Array<{ dimensions: string[]; rows: Rows }>;
};

function makeSource(result: Result) {
  const selections: Array<Record<string, unknown>> = [];
  return {
    selections,
    queryDataset: vi.fn(async (_dataset: string, selection: Record<string, unknown>) => {
      selections.push(selection);
      return result;
    }),
  };
}

beforeEach(() => {
  // The dimension-label probe reads object metadata over `fetch`; it declares
  // no option fields, so the rows are drawn as the server sent them.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ item: { fields: {} } }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The drawn body, one array of cell texts per row, a spanned cell padded with blanks. */
function bodyCells(): string[][] {
  const table = screen.getByRole('table');
  return Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
    Array.from(tr.querySelectorAll('td')).flatMap((c) => {
      const span = Number((c as HTMLTableCellElement).colSpan || 1);
      return [c.textContent ?? '', ...Array.from({ length: span - 1 }, () => '')];
    }),
  );
}

// The server's GROUP BY order, inner rows of one owner together.
const TWO_LEVEL: Result = {
  rows: [
    { owner: 'Amy Chen', stage: 'Negotiation', amount: 500 },
    { owner: 'Amy Chen', stage: 'Prospecting', amount: 600 },
    { owner: 'Zoe Admin', stage: 'Proposal', amount: 200 },
  ],
  totals: [
    { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', amount: 1100 }, { owner: 'Zoe Admin', amount: 200 }] },
    { dimensions: [], rows: [{ amount: 1300 }] },
  ],
};

const SUMMARY = {
  name: 'opportunity_funnel_owner_stage',
  type: 'summary',
  dataset: 'opportunity_metrics',
  rows: ['owner', 'stage'],
  values: ['amount'],
};

describe('summary report subtotals (objectstack-ai/objectstack#27975)', () => {
  it('a two-level summary asks for the outer prefix grouping and the grand total', async () => {
    const src = makeSource(TWO_LEVEL);
    render(<DatasetReportRenderer report={SUMMARY as never} dataSource={src} />);
    await screen.findByRole('table');
    expect(src.selections[0].totals).toEqual({ groupings: [['owner'], []] });
  });

  it('a three-level summary asks for every proper prefix, outermost first, then the grand total', async () => {
    const src = makeSource({ rows: [{ a: 'x', b: 'y', c: 'z', n: 1 }] });
    render(
      <DatasetReportRenderer report={{ ...SUMMARY, rows: ['a', 'b', 'c'], values: ['n'] } as never} dataSource={src} />,
    );
    await screen.findByRole('table');
    expect(src.selections[0].totals).toEqual({ groupings: [['a'], ['a', 'b'], []] });
  });

  it('draws a header and a server subtotal per outer group, never repeating the outer value', async () => {
    render(<DatasetReportRenderer report={SUMMARY as never} dataSource={makeSource(TWO_LEVEL)} />);
    await screen.findByTestId('dataset-report-total-row');
    expect(bodyCells()).toEqual([
      ['Amy Chen', '', ''],
      ['', 'Negotiation', '500'],
      ['', 'Prospecting', '600'],
      ['Subtotal', '', '1100'],
      ['Zoe Admin', '', ''],
      ['', 'Proposal', '200'],
      ['Subtotal', '', '200'],
      ['Total', '', '1300'],
    ]);
    expect(screen.getAllByTestId('dataset-report-group-header')).toHaveLength(2);
    expect(screen.getAllByTestId('dataset-report-subtotal-row')).toHaveLength(2);
  });

  it('places the server subtotal even where the inner rows would sum to something else', async () => {
    // An `avg` cannot be recombined from its buckets: the drawn subtotal is the
    // server's number, not the sum of the rows above it.
    const result: Result = {
      rows: [
        { owner: 'Amy Chen', stage: 'Negotiation', avg_amount: 10 },
        { owner: 'Amy Chen', stage: 'Prospecting', avg_amount: 30 },
      ],
      totals: [
        { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', avg_amount: 25 }] },
        { dimensions: [], rows: [{ avg_amount: 25 }] },
      ],
    };
    render(<DatasetReportRenderer report={{ ...SUMMARY, values: ['avg_amount'] } as never} dataSource={makeSource(result)} />);
    await screen.findByTestId('dataset-report-subtotal-row');
    expect(bodyCells()[3]).toEqual(['Subtotal', '', '25']);
  });

  it('nests three levels: an inner header and subtotal inside each outer group', async () => {
    const result: Result = {
      rows: [
        { region: 'East', owner: 'Amy', stage: 'Won', n: 2 },
        { region: 'East', owner: 'Amy', stage: 'Lost', n: 1 },
        { region: 'East', owner: 'Bob', stage: 'Won', n: 4 },
      ],
      totals: [
        { dimensions: ['region'], rows: [{ region: 'East', n: 7 }] },
        { dimensions: ['region', 'owner'], rows: [{ region: 'East', owner: 'Amy', n: 3 }, { region: 'East', owner: 'Bob', n: 4 }] },
        { dimensions: [], rows: [{ n: 7 }] },
      ],
    };
    render(
      <DatasetReportRenderer
        report={{ ...SUMMARY, rows: ['region', 'owner', 'stage'], values: ['n'] } as never}
        dataSource={makeSource(result)}
      />,
    );
    await screen.findByTestId('dataset-report-total-row');
    expect(bodyCells()).toEqual([
      ['East', '', '', ''],
      ['', 'Amy', '', ''],
      ['', '', 'Won', '2'],
      ['', '', 'Lost', '1'],
      ['', 'Subtotal', '', '3'],
      ['', 'Bob', '', ''],
      ['', '', 'Won', '4'],
      ['', 'Subtotal', '', '4'],
      ['Subtotal', '', '', '7'],
      ['Total', '', '', '7'],
    ]);
  });

  it('draws one group per outer value even when an authored order interleaves them', async () => {
    // `order` by the measure: the server answers by amount, so one owner's rows
    // arrive apart. Groups keep the order of their first row.
    const result: Result = {
      rows: [
        { owner: 'Zoe Admin', stage: 'Proposal', amount: 900 },
        { owner: 'Amy Chen', stage: 'Prospecting', amount: 600 },
        { owner: 'Zoe Admin', stage: 'Qualification', amount: 100 },
      ],
      totals: [
        { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', amount: 600 }, { owner: 'Zoe Admin', amount: 1000 }] },
        { dimensions: [], rows: [{ amount: 1600 }] },
      ],
    };
    render(
      <DatasetReportRenderer
        report={{ ...SUMMARY, order: [{ by: 'amount', direction: 'desc' }] } as never}
        dataSource={makeSource(result)}
      />,
    );
    await screen.findByTestId('dataset-report-total-row');
    expect(bodyCells()).toEqual([
      ['Zoe Admin', '', ''],
      ['', 'Proposal', '900'],
      ['', 'Qualification', '100'],
      ['Subtotal', '', '1000'],
      ['Amy Chen', '', ''],
      ['', 'Prospecting', '600'],
      ['Subtotal', '', '600'],
      ['Total', '', '1600'],
    ]);
  });

  it('an answer without the prefix grouping (older server) draws the plain table, outer value repeated', async () => {
    const result: Result = { ...TWO_LEVEL, totals: [{ dimensions: [], rows: [{ amount: 1300 }] }] };
    render(<DatasetReportRenderer report={SUMMARY as never} dataSource={makeSource(result)} />);
    await screen.findByTestId('dataset-report-total-row');
    expect(bodyCells()).toEqual([
      ['Amy Chen', 'Negotiation', '500'],
      ['Amy Chen', 'Prospecting', '600'],
      ['Zoe Admin', 'Proposal', '200'],
      ['Total', '', '1300'],
    ]);
    expect(screen.queryByTestId('dataset-report-subtotal-row')).not.toBeInTheDocument();
  });

  it('an answer with no totals at all draws the plain table and no total row', async () => {
    render(<DatasetReportRenderer report={SUMMARY as never} dataSource={makeSource({ rows: TWO_LEVEL.rows })} />);
    await screen.findByRole('table');
    expect(bodyCells()).toEqual([
      ['Amy Chen', 'Negotiation', '500'],
      ['Amy Chen', 'Prospecting', '600'],
      ['Zoe Admin', 'Proposal', '200'],
    ]);
  });

  it('a one-level summary keeps the grand-total face: no prefix grouping, no subtotal rows', async () => {
    const src = makeSource({
      rows: [{ owner: 'Amy Chen', amount: 1100 }],
      totals: [{ dimensions: [], rows: [{ amount: 1100 }] }],
    });
    render(<DatasetReportRenderer report={{ ...SUMMARY, rows: ['owner'] } as never} dataSource={src} />);
    await screen.findByTestId('dataset-report-total-row');
    expect(src.selections[0].totals).toEqual({ groupings: [[]] });
    expect(bodyCells()).toEqual([['Amy Chen', '1100'], ['Total', '1100']]);
  });

  it('a tabular report with two levels asks for no totals and repeats the outer value as before', async () => {
    const src = makeSource(TWO_LEVEL);
    render(<DatasetReportRenderer report={{ ...SUMMARY, type: 'tabular' } as never} dataSource={src} />);
    await screen.findByRole('table');
    expect(src.selections[0].totals).toBeUndefined();
    expect(bodyCells()).toEqual([
      ['Amy Chen', 'Negotiation', '500'],
      ['Amy Chen', 'Prospecting', '600'],
      ['Zoe Admin', 'Proposal', '200'],
    ]);
  });

  it('a matrix without columns keeps the grand total only', async () => {
    const src = makeSource(TWO_LEVEL);
    render(<DatasetReportRenderer report={{ ...SUMMARY, type: 'matrix' } as never} dataSource={src} />);
    await screen.findByRole('table');
    expect(src.selections[0].totals).toEqual({ groupings: [[]] });
    expect(screen.queryByTestId('dataset-report-subtotal-row')).not.toBeInTheDocument();
  });

  it('a summary block in a joined report draws its subtotals too', async () => {
    const src = makeSource(TWO_LEVEL);
    render(
      <DatasetReportRenderer
        report={{ name: 'j', type: 'joined', blocks: [{ ...SUMMARY, name: 'b1' }] } as never}
        dataSource={src}
      />,
    );
    await screen.findByTestId('dataset-report-total-row');
    expect(src.selections[0].totals).toEqual({ groupings: [['owner'], []] });
    expect(screen.getAllByTestId('dataset-report-subtotal-row')).toHaveLength(2);
  });

  describe('drill', () => {
    const DRILLABLE: Result = {
      ...TWO_LEVEL,
      object: 'opportunity',
      drillScopes: { amount: {} },
      dimensionFields: { owner: 'owner_id', stage: 'stage' },
      drillRawRows: [
        { owner: 'usr_amy', stage: 'negotiation' },
        { owner: 'usr_amy', stage: 'prospecting' },
        { owner: 'usr_zoe', stage: 'proposal' },
      ],
    };

    it('a subtotal row drills by the outer dimension alone', async () => {
      const onDrill = vi.fn();
      render(<DatasetReportRenderer report={SUMMARY as never} dataSource={makeSource(DRILLABLE)} onDrill={onDrill} />);
      fireEvent.click((await screen.findAllByTestId('dataset-report-subtotal-row'))[0]);
      expect(onDrill).toHaveBeenCalledWith({
        dataset: 'opportunity_metrics',
        groupKey: { owner: 'Amy Chen' },
        runtimeFilter: undefined,
        object: 'opportunity',
        objectFilter: { owner_id: 'usr_amy' },
        // objectstack-ai/objectstack#36256 — the grouped field the drill list shows.
        fields: ['owner_id'],
      });
    });

    it('an inner row still drills by every dimension', async () => {
      const onDrill = vi.fn();
      render(<DatasetReportRenderer report={SUMMARY as never} dataSource={makeSource(DRILLABLE)} onDrill={onDrill} />);
      fireEvent.click((await screen.findAllByTestId('dataset-drill-row'))[1]);
      expect(onDrill).toHaveBeenCalledWith(
        expect.objectContaining({
          groupKey: { owner: 'Amy Chen', stage: 'Prospecting' },
          objectFilter: { owner_id: 'usr_amy', stage: 'prospecting' },
        }),
      );
    });

    it("a subtotal over a time-bucketed inner dimension spans its group's buckets", async () => {
      const result: Result = {
        rows: [
          { owner: 'Amy Chen', month: '2026-01', amount: 1 },
          { owner: 'Amy Chen', month: '2026-03', amount: 2 },
        ],
        object: 'opportunity',
        drillScopes: { amount: {} },
        dimensionFields: { owner: 'owner_id' },
        drillRawRows: [{ owner: 'usr_amy' }, { owner: 'usr_amy' }],
        drillRanges: [
          { month: { field: 'close_date', gte: '2026-01-01', lt: '2026-02-01' } },
          { month: { field: 'close_date', gte: '2026-03-01', lt: '2026-04-01' } },
        ],
        totals: [
          { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', amount: 3 }] },
          { dimensions: [], rows: [{ amount: 3 }] },
        ],
      };
      const onDrill = vi.fn();
      render(
        <DatasetReportRenderer
          report={{ ...SUMMARY, rows: ['owner', 'month'] } as never}
          dataSource={makeSource(result)}
          onDrill={onDrill}
        />,
      );
      fireEvent.click(await screen.findByTestId('dataset-report-subtotal-row'));
      expect(onDrill).toHaveBeenCalledWith(
        expect.objectContaining({
          groupKey: { owner: 'Amy Chen' },
          objectFilter: { owner_id: 'usr_amy', close_date: { $gte: '2026-01-01', $lt: '2026-04-01' } },
        }),
      );
    });

    it('a subtotal whose group holds the empty time bucket drops that range: the whole group', async () => {
      const result: Result = {
        rows: [
          { owner: 'Amy Chen', month: '2026-01', amount: 1 },
          { owner: 'Amy Chen', month: null, amount: 2 },
        ],
        object: 'opportunity',
        drillScopes: { amount: {} },
        dimensionFields: { owner: 'owner_id' },
        drillRawRows: [{ owner: 'usr_amy' }, { owner: 'usr_amy' }],
        drillRanges: [{ month: { field: 'close_date', gte: '2026-01-01', lt: '2026-02-01' } }, {}],
        totals: [
          { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', amount: 3 }] },
          { dimensions: [], rows: [{ amount: 3 }] },
        ],
      };
      const onDrill = vi.fn();
      render(
        <DatasetReportRenderer
          report={{ ...SUMMARY, rows: ['owner', 'month'] } as never}
          dataSource={makeSource(result)}
          onDrill={onDrill}
        />,
      );
      fireEvent.click(await screen.findByTestId('dataset-report-subtotal-row'));
      expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({ objectFilter: { owner_id: 'usr_amy' } }));
    });
  });
});

/**
 * Two customers named Acme (c1, c2) and Globex (c3), by stage. The server groups
 * by the stored id and answers the label, so c1 and c2 are rows that read alike.
 */
describe('two records of one name stay two groups (objectstack#44356)', () => {
  const DATA: Array<[string, string, number]> = [
    ['c1', 'won', 200],
    ['c2', 'won', 45],
    ['c1', 'proposal', 120],
    ['c2', 'proposal', 81],
    ['c3', 'proposal', 60],
    ['c2', 'lost', 30],
  ];
  const NAME: Record<string, string> = { c1: 'Acme', c2: 'Acme', c3: 'Globex' };
  const FIELD: Record<string, string> = { customer: 'customer_id', partner: 'partner_id', stage: 'stage' };
  const label = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, NAME[String(v)] ?? v]));

  /** The server's answer over raw rows: labelled rows and totals, the stored values beside each. */
  function answer(raw: Rows, groupings: string[][], sidecars = true): Result {
    const dims = Object.keys(raw[0]).filter((k) => k !== 'amount');
    const pick = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k]]));
    const grouped = groupings.map((g) => {
      const byKey = new Map<string, Record<string, unknown>>();
      for (const row of raw) {
        const key = JSON.stringify(g.map((d) => row[d]));
        const sum = byKey.get(key) ?? { ...pick(row, g), amount: 0 };
        sum.amount = Number(sum.amount) + Number(row.amount);
        byKey.set(key, sum);
      }
      return { dimensions: g, rows: [...byKey.values()] };
    });
    return {
      object: 'deal',
      dimensionFields: pick(FIELD, dims) as Record<string, string>,
      drillScopes: { amount: {} },
      rows: raw.map(label),
      totals: grouped.map((t) => ({ ...t, rows: t.rows.map(label) })),
      ...(sidecars
        ? { drillRawRows: raw.map((r) => pick(r, dims)), drillRawTotals: grouped.map((t) => t.rows.map((r) => pick(r, t.dimensions))) }
        : {}),
    };
  }

  const byCustomer: Rows = DATA.map(([customer, stage, amount]) => ({ customer, stage, amount }));
  const matrix = (rows: string[], columns: string[]) => ({ name: 'm', type: 'matrix', dataset: 'd', rows, columns, values: ['amount'] });
  const summary = { ...SUMMARY, rows: ['customer', 'stage'] };
  const head = () => Array.from(screen.getByRole('table').querySelectorAll('thead th')).map((th) => th.textContent);
  const filters = (onDrill: ReturnType<typeof vi.fn>) => onDrill.mock.calls.map(([args]) => args.objectFilter);
  function draw(report: unknown, result: Result) {
    const onDrill = vi.fn();
    render(<DatasetReportRenderer report={report as never} dataSource={makeSource(result)} onDrill={onDrill} />);
    return onDrill;
  }

  it('across: a column each, every cell and total right, and a cell opens its own record', async () => {
    const onDrill = draw(matrix(['stage'], ['customer']), answer(byCustomer, [['stage'], ['customer'], []]));
    await screen.findByTestId('matrix-total-row');
    expect(head()).toEqual(['stage', 'Acme', 'Acme', 'Globex', 'Total']);
    expect(bodyCells()).toEqual([
      ['won', '200', '45', '—', '245'],
      ['proposal', '120', '81', '60', '261'],
      ['lost', '—', '30', '—', '30'],
      ['Total', '320', '156', '60', '536'],
    ]);
    screen.getAllByTestId('dataset-drill-cell').slice(0, 2).forEach((cell) => fireEvent.click(cell));
    expect(filters(onDrill)).toEqual([
      { stage: 'won', customer_id: 'c1' },
      { stage: 'won', customer_id: 'c2' },
    ]);
  });

  it('down: a row each, every cell and total right', async () => {
    draw(matrix(['customer'], ['stage']), answer(byCustomer, [['customer'], ['stage'], []]));
    await screen.findByTestId('matrix-total-row');
    expect(bodyCells()).toEqual([
      ['Acme', '200', '120', '—', '320'],
      ['Acme', '45', '81', '30', '156'],
      ['Globex', '—', '60', '—', '60'],
      ['Total', '245', '261', '30', '536'],
    ]);
  });

  it('both axes: neither side merges', async () => {
    const raw: Rows = [
      { customer: 'c1', partner: 'c1', amount: 1 },
      { customer: 'c1', partner: 'c2', amount: 2 },
      { customer: 'c2', partner: 'c1', amount: 4 },
      { customer: 'c2', partner: 'c2', amount: 8 },
    ];
    draw(matrix(['customer'], ['partner']), answer(raw, [['customer'], ['partner'], []]));
    await screen.findByTestId('matrix-total-row');
    expect(bodyCells()).toEqual([
      ['Acme', '1', '2', '3'],
      ['Acme', '4', '8', '12'],
      ['Total', '5', '10', '15'],
    ]);
  });

  it('a two-level summary: a header and a subtotal each, and each drills to its own record', async () => {
    const onDrill = draw(summary, answer(byCustomer, [['customer'], []]));
    await screen.findByTestId('dataset-report-total-row');
    expect(bodyCells()).toEqual([
      ['Acme', '', ''],
      ['', 'won', '200'],
      ['', 'proposal', '120'],
      ['Subtotal', '', '320'],
      ['Acme', '', ''],
      ['', 'won', '45'],
      ['', 'proposal', '81'],
      ['', 'lost', '30'],
      ['Subtotal', '', '156'],
      ['Globex', '', ''],
      ['', 'proposal', '60'],
      ['Subtotal', '', '60'],
      ['Total', '', '536'],
    ]);
    screen.getAllByTestId('dataset-report-subtotal-row').forEach((row) => fireEvent.click(row));
    fireEvent.click(screen.getAllByTestId('dataset-drill-row')[2]);
    expect(filters(onDrill)).toEqual([
      { customer_id: 'c1' },
      { customer_id: 'c2' },
      { customer_id: 'c3' },
      { customer_id: 'c2', stage: 'won' },
    ]);
  });

  it('a declared option order inside a stacked axis keeps each record\'s rows together', async () => {
    const options = ['lost', 'proposal', 'won'].map((value) => ({ value, label: value }));
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ item: { fields: { stage: { type: 'select', options } } } }),
    })));
    const raw = byCustomer.map((r) => ({ ...r, partner: 'c3' }));
    draw(matrix(['customer', 'stage'], ['partner']), answer(raw, [['customer', 'stage'], ['partner'], []]));
    await screen.findByTestId('matrix-total-row');
    const expected = [
      ['Acme', 'proposal', '120', '120'],
      ['Acme', 'won', '200', '200'],
      ['Acme', 'lost', '30', '30'],
      ['Acme', 'proposal', '81', '81'],
      ['Acme', 'won', '45', '45'],
      ['Globex', 'proposal', '60', '60'],
    ];
    await vi.waitFor(() => expect(bodyCells().slice(0, 6)).toEqual(expected));
  });

  it('a plain list in a declared option order keeps each record\'s rows together', async () => {
    const options = ['lost', 'proposal', 'won'].map((value) => ({ value, label: value }));
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ item: { fields: { stage: { type: 'select', options } } } }),
    })));
    draw({ ...summary, type: 'tabular' }, answer(byCustomer, []));
    await screen.findByRole('table');
    await vi.waitFor(() => expect(bodyCells().map((r) => r[2])).toEqual(['120', '200', '30', '81', '45', '60']));
  });

  it('an answer without the stored values draws what it always drew, its totals not blank', async () => {
    draw(matrix(['stage'], ['customer']), answer(byCustomer, [['stage'], ['customer'], []], false));
    await screen.findByTestId('matrix-total-row');
    expect(head()).toEqual(['stage', 'Acme', 'Globex', 'Total']);
    expect(bodyCells()[3]).toEqual(['Total', '156', '60', '536']);
  });

  it('stored values for the rows alone do not blank the totals', async () => {
    const { drillRawTotals: _dropped, ...rowsOnly } = answer(byCustomer, [['stage'], ['customer'], []]);
    draw(matrix(['stage'], ['customer']), rowsOnly);
    await screen.findByTestId('matrix-total-row');
    expect(bodyCells()[3]).toEqual(['Total', '156', '60', '536']);
  });
});

describe('hideSubtotals (objectstack-ai/objectstack#46774)', () => {
  const STOCK = {
    name: 'stock', type: 'summary', dataset: 'stock', rows: ['item', 'item_code', 'unit'], values: ['quantity', 'value'], hideSubtotals: true,
  };
  const answer: Result = {
    rows: [
      { item: 'Desk', item_code: 'DESK', unit: 'piece', quantity: 15, value: 1500 },
      { item: 'Glue', item_code: 'GLUE', unit: 'kg', quantity: 2, value: 30 },
    ],
    totals: [{ dimensions: [], rows: [{ quantity: null, value: 1530 }] }],
  };

  it('draws one line for each item and one total, and asks for no other grouping', async () => {
    const src = makeSource(answer);
    render(<DatasetReportRenderer report={STOCK as never} dataSource={src} />);
    await screen.findByTestId('dataset-report-total-row');
    expect(src.selections.map((s) => s.totals)).toEqual([{ groupings: [[]] }]);
    const cells = bodyCells();
    expect(cells.slice(0, 2)).toEqual([['Desk', 'DESK', 'piece', '15', '1500'], ['Glue', 'GLUE', 'kg', '2', '30']]);
    expect(cells).toHaveLength(3);
    expect([cells[2][0], cells[2][4]]).toEqual(['Total', '1530']);
    expect(screen.queryByTestId('dataset-report-group-header')).toBeNull();
    expect(screen.queryByTestId('dataset-report-subtotal-row')).toBeNull();
  });

  it('a joined block sets its own', async () => {
    const src = makeSource(answer);
    const { name, ...block } = STOCK;
    const report = { name: 'joined', type: 'joined', blocks: [{ ...block, name }, { ...block, name: 'with', hideSubtotals: undefined }] };
    render(<DatasetReportRenderer report={report as never} dataSource={src} />);
    await screen.findAllByTestId('dataset-report-total-row');
    expect(src.selections.map((s) => s.totals)).toEqual([
      { groupings: [[]] }, { groupings: [['item'], ['item', 'item_code'], []] },
    ]);
  });
});
