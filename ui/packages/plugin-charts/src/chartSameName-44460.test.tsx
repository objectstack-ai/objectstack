/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Two customers named Acme (c1, c2) and Globex (c3), by stage (objectstack#44460).
 * The dataset answer groups by the stored id and states the label, so c1 and c2
 * are rows that read alike. Every mark, legend entry and tooltip line is drawn for
 * its own customer, and nothing the reader sees or hears says an id.
 *
 * The chart is drawn by the real renderer and the marks are really clicked.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ComponentRegistry, ValueDataSource, buildChartSeries, findChartSeriesRow, type ChartSegmentClickEvent } from '@object-ui/core';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { width: 480, height: 320 }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';
import { ObjectChart } from './ObjectChart';

type Row = Record<string, unknown>;

const NAME: Record<string, string> = { c1: 'Acme', c2: 'Acme', c3: 'Globex' };
const label = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, NAME[String(v)] ?? v]));
const stored = ({ amount: _amount, ...dims }: Row): Row => dims;

const BY_CUSTOMER: Row[] = [
  { customer: 'c1', amount: 320 },
  { customer: 'c2', amount: 156 },
  { customer: 'c3', amount: 60 },
];
const RAW: Row[] = [
  { stage: 'won', customer: 'c1', amount: 200 },
  { stage: 'won', customer: 'c2', amount: 45 },
  { stage: 'proposal', customer: 'c1', amount: 120 },
  { stage: 'proposal', customer: 'c2', amount: 81 },
  { stage: 'proposal', customer: 'c3', amount: 60 },
];

const flushFrame = async () => {
  await act(async () => {
    // The library measures in one frame and draws in the next.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
};
async function clickRect(rect: Element) {
  const at = (from: string, size: string) => Number(rect.getAttribute(from)) + Number(rect.getAttribute(size)) / 2;
  const point = { clientX: at('x', 'width'), clientY: at('y', 'height') };
  fireEvent.mouseMove(rect, point);
  await flushFrame();
  fireEvent.click(rect, point);
  await flushFrame();
}

const legend = (root: HTMLElement) =>
  [...root.querySelectorAll('.recharts-legend-wrapper .flex.items-center.gap-1\\.5')].map((el) => el.textContent);

/** What the reader sees or a screen reader says: text, titles and names. */
const readOut = (root: HTMLElement) => [
  // The chart container states its colours in a style element, which nobody reads.
  [...root.querySelectorAll('style')].reduce((text, style) => text.replace(style.textContent!, ''), root.textContent!),
  ...[...root.querySelectorAll('[aria-label],[title]')].map((el) => `${el.getAttribute('aria-label')} ${el.getAttribute('title')}`),
].join('\n');
const saysNoId = (root: HTMLElement) => expect(readOut(root)).not.toMatch(/c1|c2|\["/);

/** Draws a dataset-bound chart, and hands back its clicks as the stored rows they stand for. */
async function draw(chartType: string, dimensions: string[], raw: Row[], mark: string, extra: Row = {}, onSegmentClick = true, answer: Row = {}) {
  const rows = raw.map(label);
  const clicks: ChartSegmentClickEvent[] = [];
  const { container } = render(
    <ObjectChart
      schema={{ type: 'object-chart', chartType, dataset: 'deals', dimensions, values: ['amount'], isAnimationActive: false, ...extra } as any}
      dataSource={{
        queryDataset: vi.fn(async () => ({
          rows,
          fields: [{ name: 'amount', type: 'number', label: 'Amount', aggregate: 'sum' }],
          drillRawRows: raw.map(stored),
          // What the server states with every answer that has rows.
          dimensionFields: Object.fromEntries(dimensions.map((dim) => [dim, dim])),
          drillScopes: { amount: {} },
          ...answer,
        })),
        find: vi.fn(async () => ({ data: [] })),
        getObjectSchema: vi.fn(async () => ({ fields: { customer: { type: 'lookup', reference: 'account' } } })),
      }}
      {...(onSegmentClick ? { onSegmentClick: (ev: ChartSegmentClickEvent) => { clicks.push(ev); } } : {})}
    />,
  );
  await waitFor(() => expect(container.querySelector(mark)).toBeTruthy(), { timeout: 10_000 });
  await flushFrame();
  const row = (ev: ChartSegmentClickEvent) =>
    raw[findChartSeriesRow(rows, dimensions, ['amount'], ev.category, ev.series, { bucketRows: raw, bucketId: ev.categoryId })];
  return { container, clicks, clicked: () => row(clicks.at(-1)!) };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const RECT = '.recharts-bar .recharts-rectangle';

describe('two records of one name on a real chart (objectstack#44460)', () => {
  it.each(['bar', 'horizontal-bar'])('%s split by customer: a bar and a legend entry each, and each bar is its own customer\'s', async (type) => {
    const { container, clicks, clicked } = await draw(type, ['stage', 'customer'], RAW, RECT);
    expect(legend(container)).toEqual(['Acme', 'Acme', 'Globex']);
    const bars = [...container.querySelectorAll(RECT)];
    expect(bars).toHaveLength(RAW.length);
    const opened: Row[] = [];
    for (const bar of bars) {
      await clickRect(bar);
      opened.push(clicked());
      expect(clicks.at(-1)!.value).toBe(clicked().amount);
      expect(clicks.at(-1)!.seriesLabel).toBe(NAME[String(clicked().customer)]);
    }
    expect(new Set(opened).size).toBe(RAW.length);
    // Hovering drew the tooltip with every customer's own line.
    expect(container.querySelector('.recharts-tooltip-wrapper')!.textContent).toMatch(/Acme(120|200)Acme(81|45)/);
    saysNoId(container);
  });

  it.each(['line', 'area'])('%s split by customer: a curve and a legend entry each', async (type) => {
    const { container } = await draw(type, ['stage', 'customer'], RAW, `.recharts-${type}-curve`);
    expect(legend(container)).toEqual(['Acme', 'Acme', 'Globex']);
    expect(container.querySelectorAll(`.recharts-${type}`)).toHaveLength(3);
    saysNoId(container);
  });

  it('treemap and sankey of two dimensions: a leaf and a flow each, and each is its own customer\'s', async () => {
    const treemap = await draw('treemap', ['stage', 'customer'], RAW, '.recharts-treemap-depth-2');
    const leaves = [...treemap.container.querySelectorAll('.recharts-treemap-depth-2')];
    const opened = leaves.map((leaf) => {
      fireEvent.click(leaf.querySelector('rect')!);
      return treemap.clicked();
    });
    expect(new Set(opened).size).toBe(RAW.length);
    saysNoId(treemap.container);
    cleanup();

    const sankey = await draw('sankey', ['stage', 'customer'], RAW, '.recharts-sankey-link');
    // Two stages and three customers.
    expect(sankey.container.querySelectorAll('.recharts-sankey-node')).toHaveLength(5);
    const flows = [...sankey.container.querySelectorAll('.recharts-sankey-link')].map((flow) => {
      fireEvent.click(flow);
      return sankey.clicked();
    });
    expect(new Set(flows).size).toBe(RAW.length);
    saysNoId(sankey.container);
  });

  it('a note for two groups of one name is given once for each', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const raw = [...RAW, { stage: 'lost', customer: 'c1', amount: 0 }, { stage: 'lost', customer: 'c2', amount: 0 }];
    const { container } = await draw('sankey', ['stage', 'customer'], raw, '.recharts-sankey-link');
    expect(container.textContent!.match(/2 of 3/g)).toHaveLength(2);
    expect(error.mock.calls.filter(([m]) => String(m).includes('same key'))).toEqual([]);
  });

  it('the same split stays drawn on a radar and a combo', async () => {
    const radar = await draw('radar', ['stage', 'customer'], RAW, '.recharts-radar-polygon');
    expect(legend(radar.container)).toEqual(['Acme', 'Acme', 'Globex']);
    saysNoId(radar.container);
    cleanup();
    const combo = await draw('combo', ['stage', 'customer'], RAW, RECT);
    expect(legend(combo.container)).toEqual(['Acme', 'Acme', 'Globex']);
    saysNoId(combo.container);
  });

  it('a pie redrawn in another order has one legend entry per slice', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pie = (raw: Row[]) => {
      const { data, series } = buildChartSeries(raw.map(label), ['customer'], ['amount'], null, { bucketRows: raw });
      return <AdvancedChartImpl chartType="pie" data={data} xAxisKey="customer" series={series as never} isAnimationActive={false} />;
    };
    const { container, rerender } = render(pie(BY_CUSTOMER));
    expect(legend(container)).toEqual(['Acme', 'Acme', 'Globex']);
    rerender(pie([BY_CUSTOMER[2], BY_CUSTOMER[0], BY_CUSTOMER[1]]));
    expect(legend(container)).toEqual(['Globex', 'Acme', 'Acme']);
    rerender(pie([BY_CUSTOMER[2], BY_CUSTOMER[1]]));
    expect(legend(container)).toEqual(['Globex', 'Acme']);
  });
});

const RecordList = ({ schema }: { schema: { filter: Row } }) => <output>{JSON.stringify(schema.filter)}</output>;
/** The heading and the filter of the drawer that is open, its conditions side by side. */
const opened = async () => {
  const dialog = await waitFor(() => {
    const found = document.querySelector('[role="dialog"]');
    expect(found).toBeTruthy();
    return found!;
  });
  const parts = (filter: Row): Array<[string, unknown]> =>
    Object.entries(filter).flatMap(([key, value]) => (key === '$and' ? (value as Row[]).flatMap(parts) : [[key, value] as [string, unknown]]));
  const conditions: Row = {};
  for (const [field, value] of parts(JSON.parse(dialog.querySelector('output')!.textContent!))) {
    conditions[field] = field in conditions ? { ...(conditions[field] as Row), ...(value as Row) } : value;
  }
  return [dialog.querySelector('h2')!.textContent, conditions];
};

describe('an object chart\'s own drill over a dataset (objectstack#44460)', () => {
  const drill = (title?: string) => ({ objectName: 'deal', xAxisKey: 'customer', drillDown: { enabled: true, title } });

  beforeEach(() => {
    ComponentRegistry.register('object-data-table', RecordList as never);
  });
  afterEach(() => ComponentRegistry.unregister('object-data-table'));

  it('opens the customer whose slice was clicked, under the customer\'s name', async () => {
    const { container } = await draw('pie', ['customer'], BY_CUSTOMER, '.recharts-sector', drill('Deals of ${event.category}'), false);
    fireEvent.click(container.querySelectorAll('.recharts-sector')[0]);
    expect(await opened()).toEqual(['Deals of Acme', { customer: 'c1' }]);
    fireEvent.click(container.querySelectorAll('.recharts-sector')[1]);
    await waitFor(async () => expect(await opened()).toEqual(['Deals of Acme', { customer: 'c2' }]));
  });

  it('a split chart titles the drawer with the names, never with a key', async () => {
    const { container } = await draw('bar', ['customer', 'partner'],
      RAW.map(({ stage: _stage, customer, amount }, i) => ({ customer, partner: ['c1', 'c2', 'c1', 'c2', 'c3'][i], amount })).slice(0, 2),
      RECT, drill(), false);
    await clickRect([...container.querySelectorAll(RECT)].at(-1)!);
    expect(await opened()).toEqual(['Acme × Acme', { customer: 'c2', partner: 'c2' }]);
  });
});

describe('a split chart\'s own drill opens the clicked segment (objectstack#44627)', () => {
  const OPEN: Row[] = [...RAW, { stage: 'proposal', customer: null, amount: 30 }];
  /** The dimension names and the fields they group by differ, as a dataset may declare them. */
  const FIELDS: Row = { dimensionFields: { stage: 'stage', customer: 'account' } };
  const own = (drillDown: Row = {}): Row => ({ objectName: 'deal', drillDown });

  beforeEach(() => {
    ComponentRegistry.register('object-data-table', RecordList as never);
  });
  afterEach(() => ComponentRegistry.unregister('object-data-table'));

  /** Clicks every mark, and reads the drawer each one opens. */
  async function openEach(raw: Row[], extra: Row, answer: Row = FIELDS, dimensions = ['stage', 'customer']) {
    const { container } = await draw('bar', dimensions, raw, RECT, extra, false, answer);
    const drawers: unknown[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      // Read again: the chart redraws when a drawer opens.
      await clickRect(container.querySelectorAll(RECT)[i]);
      drawers.push(await opened());
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    }
    return drawers;
  }

  it('lists that category and that series by stored value, two customers of one name apart, with no xAxisKey', async () => {
    const drawers = await openEach(OPEN, own());
    expect(drawers).toHaveLength(OPEN.length);
    expect(drawers).toEqual(expect.arrayContaining([
      ['won × Acme', { stage: 'won', account: 'c1' }],
      ['won × Acme', { stage: 'won', account: 'c2' }],
      ['proposal × Acme', { stage: 'proposal', account: 'c1' }],
      ['proposal × Acme', { stage: 'proposal', account: 'c2' }],
      ['proposal × Globex', { stage: 'proposal', account: 'c3' }],
      // No customer: the records without one, not every record of the stage.
      ['proposal × (None)', { stage: 'proposal', account: { $null: true } }],
    ]));
  });

  it('an xAxisKey the author wrote changes nothing about the segment', async () => {
    const drawers = await openEach(RAW.slice(0, 2), { ...own(), xAxisKey: 'stage' });
    expect(drawers).toEqual([
      ['won × Acme', { stage: 'won', account: 'c1' }],
      ['won × Acme', { stage: 'won', account: 'c2' }],
    ]);
  });

  it('an authored filter reads the stored values, and an authored title the names', async () => {
    const drawers = await openEach(OPEN.slice(3), own({
      filter: { phase: '${event.category}', buyer: '${event.series}' },
      title: '${event.series} in ${event.category} (${event.seriesLabel})',
    }));
    expect(drawers).toEqual([
      ['Acme in proposal (Acme)', { phase: 'proposal', buyer: 'c2' }],
      ['Globex in proposal (Globex)', { phase: 'proposal', buyer: 'c3' }],
      ['(None) in proposal ((None))', { phase: 'proposal', buyer: { $null: true } }],
    ]);
  });

  it('a date bucket is listed by its range, and a field of a related record through the relation', async () => {
    const drawers = await openEach(
      [{ month: '2026-11', region: 'emea', amount: 5 }],
      own(),
      {
        drillRawRows: [{ region: 'emea' }],
        dimensionFields: { region: 'customer.region' },
        drillRanges: [{ month: { field: 'closed_on', gte: '2026-11-01', lt: '2026-12-01' } }],
      },
      ['month', 'region'],
    );
    expect(drawers).toEqual([
      ['2026-11 × emea', { customer: { region: 'emea' }, closed_on: { $gte: '2026-11-01', $lt: '2026-12-01' } }],
    ]);
  });

  it('a segment that cannot be listed opens nothing, never the whole category', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { container } = await draw('bar', ['stage', 'region'], [{ stage: 'won', region: null, amount: 5 }], RECT, own(), false,
      { dimensionFields: { stage: 'stage', region: 'customer.region' } });
    await clickRect(container.querySelector(RECT)!);
    expect(warn.mock.calls.flat().join()).toContain('empty-bucket');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  /** The two clicks that name a stage and no customer: the plot beside the bars, and a funnel stage. */
  const ONE_CUSTOMER: Row[] = [
    { stage: 'won', customer: 'c1', amount: 200 },
    { stage: 'proposal', customer: 'c1', amount: 120 },
  ];
  const NO_SERIES: Array<[string, (drillDown: Row) => Promise<void>]> = [
    ['beside the bars', async (drillDown) => {
      const { container } = await draw('bar', ['stage', 'customer'], RAW, RECT, own(drillDown), false, FIELDS);
      // Above the shortest bar, a customer of the won stage.
      const [shortest] = [...container.querySelectorAll(RECT)].sort((a, b) => Number(b.getAttribute('y')) - Number(a.getAttribute('y')));
      const point = { clientX: Number(shortest.getAttribute('x')) + 1, clientY: Number(shortest.getAttribute('y')) - 20 };
      const surface = container.querySelector('.recharts-wrapper')!;
      fireEvent.mouseMove(surface, point);
      await flushFrame();
      fireEvent.click(surface, point);
      await flushFrame();
    }],
    ['on a funnel stage', async (drillDown) => {
      const { container } = await draw('funnel', ['stage', 'customer'], ONE_CUSTOMER, '.recharts-funnel-trapezoid', own(drillDown), false, FIELDS);
      fireEvent.click(container.querySelector('.recharts-funnel-trapezoid')!);
      await flushFrame();
    }],
  ];

  it.each(NO_SERIES)('a click %s opens nothing when the authored filter reads the series', async (_where, click) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const filter of [
      { buyer: '${event.series}' },
      { phase: '${event.category}', buyer: { $in: ['${event.series}'] } },
      { buyer_name: '${event.seriesLabel}' },
    ]) {
      warn.mockClear();
      await click({ filter });
      expect(warn.mock.calls.flat().join()).toContain('names none');
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      cleanup();
    }
  });

  it.each(NO_SERIES)('a click %s opens the stage when the authored filter reads the category alone', async (_where, click) => {
    await click({ filter: { phase: '${event.category}' } });
    expect((await opened())[1]).toEqual({ phase: 'won' });
  });

  it('a click the host owns still goes to the host alone', async () => {
    const { container, clicked } = await draw('bar', ['stage', 'customer'], RAW, RECT, own(), true, FIELDS);
    await clickRect(container.querySelectorAll(RECT)[1]);
    expect(RAW).toContain(clicked());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

/**
 * A click lists the records its mark counts, on a chart with one grouping as on a
 * split one (objectstack#44942). The dimensions are named apart from the fields
 * they group by, and the drawer really filters these records, so each case reads
 * the filter that is sent and how many records come back for it.
 */
describe('a dataset chart\'s own drill lists the records its mark counts (objectstack#44942)', () => {
  const RECORDS: Row[] = [
    { id: 1, status: 'won', account: 'c1', closed_on: '2026-11-03', hot: true },
    { id: 2, status: 'won', account: 'c1', closed_on: '2026-11-20', hot: false },
    { id: 3, status: 'won', account: 'c2', closed_on: '2026-12-01', hot: false },
    { id: 4, status: 'lost', account: null, closed_on: null, hot: true },
    { id: 5, status: 'lost', account: null, closed_on: null, hot: false },
    { id: 6, status: null, account: 'c3', closed_on: '2026-12-31', hot: false },
  ];
  const NOV = { field: 'closed_on', gte: '2026-11-01', lt: '2026-12-01' };
  const DEC = { field: 'closed_on', gte: '2026-12-01', lt: '2027-01-01' };
  const SCOPES = { deals: {}, hot_deals: { hot: true } };
  const own = (extra: Row = {}): Row => ({ objectName: 'deal', values: ['deals'], drillDown: {}, ...extra });

  const CountedList = ({ schema }: { schema: { filter: Row } }) => {
    const [listed, setListed] = React.useState<number>();
    const filter = JSON.stringify(schema.filter);
    React.useEffect(() => {
      void new ValueDataSource({ items: RECORDS as never[] })
        .find('deal', { $filter: JSON.parse(filter), $top: 100 })
        .then(({ data }) => setListed(data.length));
    }, [filter]);
    return <><output>{filter}</output>{listed !== undefined && <data value={listed} />}</>;
  };

  beforeEach(() => {
    ComponentRegistry.register('object-data-table', CountedList as never);
  });
  afterEach(() => ComponentRegistry.unregister('object-data-table'));

  const drawn = (dimensions: string[], raw: Row[], answer: Row, extra: Row = {}, type = 'bar', mark = RECT) =>
    draw(type, dimensions, raw, mark, own(extra), false, { drillScopes: SCOPES, drillRawRows: raw, ...answer });

  /** Clicks the `index`-th mark: the heading, the filter, and how many records it lists. */
  async function listedBy({ container }: { container: HTMLElement }, index: number, mark = RECT) {
    await clickRect(container.querySelectorAll(mark)[index]);
    const [title, filter] = await opened();
    const listed = await waitFor(() => {
      const found = document.querySelector('[role="dialog"] data');
      expect(found).toBeTruthy();
      return Number(found!.getAttribute('value'));
    });
    return { title, filter, listed };
  }
  async function opensNothing({ container }: { container: HTMLElement }, index: number, why: string) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await clickRect(container.querySelectorAll(RECT)[index]);
    expect(warn.mock.calls.flat().join()).toContain(why);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  }

  const BY_STAGE: Row[] = [{ stage: 'won', deals: 3 }, { stage: 'lost', deals: 2 }, { stage: null, deals: 1 }];
  const STAGE = { dimensionFields: { stage: 'status' } };

  it.each([
    ['no xAxisKey', {}],
    ['an xAxisKey named apart from its field', { xAxisKey: 'stage' }],
  ])('one grouping, %s: every bar, the one without a value included', async (_what, extra) => {
    const filters = [{ status: 'won' }, { status: 'lost' }, { status: { $null: true } }];
    for (const [i, row] of BY_STAGE.entries()) {
      const chart = await drawn(['stage'], BY_STAGE, STAGE, extra);
      expect(await listedBy(chart, i)).toMatchObject({ filter: filters[i], listed: row.deals });
      cleanup();
    }
  });

  it('one grouping by month: each month by its range, and no date as the records without one', async () => {
    const months: Row[] = [{ month: '2026-11', deals: 2 }, { month: '2026-12', deals: 2 }, { month: null, deals: 2 }];
    const answer = { dimensionFields: undefined, drillRawRows: undefined, drillRanges: [{ month: NOV }, { month: DEC }, {}] };
    const filters = [
      { closed_on: { $gte: NOV.gte, $lt: NOV.lt } },
      { closed_on: { $gte: DEC.gte, $lt: DEC.lt } },
      { closed_on: { $null: true } },
    ];
    for (const [i, row] of months.entries()) {
      expect(await listedBy(await drawn(['month'], months, answer), i)).toMatchObject({ filter: filters[i], listed: row.deals });
      cleanup();
    }
  });

  it('a split chart\'s segment without a date lists the records without one', async () => {
    const raw: Row[] = [{ stage: 'won', month: '2026-11', deals: 2 }, { stage: 'lost', month: null, deals: 2 }];
    const chart = await drawn(['stage', 'month'], raw, {
      ...STAGE, drillRawRows: raw.map(({ stage }) => ({ stage })), drillRanges: [{ month: NOV }, {}],
    });
    expect(await listedBy(chart, 1)).toEqual({ title: 'lost × (None)', filter: { status: 'lost', closed_on: { $null: true } }, listed: 2 });
  });

  it('a filtered measure lists the records it counts, with one grouping and with two', async () => {
    const one = await drawn(['stage'], [{ stage: 'won', hot_deals: 1 }, { stage: 'lost', hot_deals: 1 }], STAGE, { values: ['hot_deals'] });
    expect(await listedBy(one, 0)).toMatchObject({ filter: { status: 'won', hot: true }, listed: 1 });
    cleanup();
    const split = await drawn(['stage', 'customer'], [{ stage: 'won', customer: 'c1', hot_deals: 1 }],
      { dimensionFields: { stage: 'status', customer: 'account' } }, { values: ['hot_deals'] });
    expect(await listedBy(split, 0)).toMatchObject({ filter: { status: 'won', account: 'c1', hot: true }, listed: 1 });
  });

  it('of two measures, the clicked one is listed, under the chart\'s own filter too', async () => {
    const raw: Row[] = [{ stage: 'won', deals: 2, hot_deals: 1 }];
    const extra = { values: ['deals', 'hot_deals'], filter: { account: 'c1' } };
    expect(await listedBy(await drawn(['stage'], raw, STAGE, extra), 0)).toMatchObject({ filter: { account: 'c1', status: 'won' }, listed: 2 });
    cleanup();
    expect(await listedBy(await drawn(['stage'], raw, STAGE, extra), 1)).toMatchObject({ filter: { account: 'c1', status: 'won', hot: true }, listed: 1 });
  });

  it('a chart filter on a related record\'s field reaches the list as the record list reads it', async () => {
    const raw: Row[] = [{ stage: 'won', deals: 2 }];
    const filters: Array<[Row, Row]> = [
      [{ 'account.region': 'emea' }, { account: { region: 'emea' } }],
      [{ region: 'emea' }, { region: 'emea' }],
    ];
    for (const [filter, sent] of filters) {
      await clickRect((await drawn(['stage'], raw, STAGE, { filter })).container.querySelector(RECT)!);
      expect((await opened())[1]).toEqual({ status: 'won', ...sent });
      cleanup();
    }
    // Negated, it would let in records with no related record.
    await opensNothing(await drawn(['stage'], raw, STAGE, { filter: { $not: { 'account.region': 'emea' } } }), 0, 'account.region');
  });

  it.each([
    ['pie', '.recharts-sector', 0],
    ['funnel', '.recharts-funnel-trapezoid', 0],
    ['treemap', '.recharts-treemap-depth-1 rect', 0],
    // Node 0 is the total the flows leave from.
    ['sankey', '.recharts-sankey-node', 1],
  ])('a %s with one grouping does so as well', async (type, mark, index) => {
    const { container } = await drawn(['stage'], BY_STAGE.slice(0, 2), STAGE, {}, type, mark);
    fireEvent.click(container.querySelectorAll(mark)[index]);
    expect((await opened())[1]).toEqual({ status: 'won' });
  });

  it('a mark no list can match opens nothing, never every record', async () => {
    // A derived measure has no scope.
    await opensNothing(await drawn(['stage'], BY_STAGE, { ...STAGE, drillScopes: {} }), 0, 'clicked measure "deals"');
    cleanup();
    // An answer that names no field for the grouping.
    await opensNothing(await drawn(['stage'], BY_STAGE, { dimensionFields: undefined }), 0, 'names no field to match "stage"');
    cleanup();
    await opensNothing(await drawn(['stage', 'customer'], RAW, { ...STAGE, drillScopes: { amount: {} } }, { values: ['amount'] }), 0, 'names no field to match "customer"');
    cleanup();
    // A date bucket is no exact value: without its range it is not listed.
    await opensNothing(await drawn(['month'], [{ month: '2026-11', deals: 2 }, { month: '2026-12', deals: 2 }],
      { dimensionFields: undefined, drillRawRows: undefined, drillRanges: [{}, { month: DEC }] }), 0, 'names no field to match "month"');
    cleanup();
    // Two groupings with two measures draw two marks under one category.
    await opensNothing(await drawn(['stage', 'customer'], [{ stage: 'won', customer: 'c1', deals: 2, hot_deals: 1 }, { stage: 'won', customer: 'c2', deals: 1, hot_deals: 0 }],
      { dimensionFields: { stage: 'status', customer: 'account' } }, { values: ['deals', 'hot_deals'] }), 0, 'several groups under one category');
  });

  it('an authored filter is used as it was written, and needs nothing from the answer', async () => {
    const chart = await drawn(['stage'], BY_STAGE, { dimensionFields: undefined, drillScopes: undefined },
      { drillDown: { filter: { status: '${event.category}' } } });
    expect(await listedBy(chart, 0)).toMatchObject({ filter: { status: 'won' }, listed: 3 });
  });

  describe('an authored filter reads the stored value of the clicked group (objectstack#45189)', () => {
    const BY_CUSTOMER_AND_NONE: Row[] = [{ customer: 'c1', deals: 2 }, { customer: 'c2', deals: 1 }, { customer: null, deals: 2 }];
    const authored = (filter: Row): Row => ({ drillDown: { filter } });

    /** Clicks every bar of a chart with one grouping; answers what each lists. */
    async function each(raw: Row[], filter: Row, extra: Row = {}, answer: Row = {}) {
      const lists: Array<[filter: unknown, listed: number]> = [];
      for (const i of raw.keys()) {
        const { filter: sent, listed } = await listedBy(await drawn(Object.keys(raw[0]).slice(0, 1), raw, answer, { ...authored(filter), ...extra }), i);
        lists.push([sent, listed]);
        cleanup();
      }
      return lists;
    }

    it.each([
      ['no xAxisKey', {}],
      ['an xAxisKey', { xAxisKey: 'customer' }],
    ])('%s: two customers of one name apart, and the records without a customer', async (_what, extra) => {
      expect(await each(BY_CUSTOMER_AND_NONE, { account: '${event.category}' }, extra)).toEqual([
        [{ account: 'c1' }, 2], [{ account: 'c2' }, 1], [{ account: { $null: true } }, 2],
      ]);
    });

    it('the label is `event.categoryLabel`', async () => {
      expect(await each(BY_CUSTOMER_AND_NONE, { name: '${event.categoryLabel}' })).toEqual([
        [{ name: 'Acme' }, 0], [{ name: 'Acme' }, 0], [{ name: '(None)' }, 0],
      ]);
    });

    it('the group without a value is "has no value" under `$eq` and in an `$or`, and its opposite under `$ne`', async () => {
      const NONE = [{ customer: null, deals: 2 }];
      const T = '${event.category}';
      expect(await each(NONE, { account: { $eq: T } })).toEqual([[{ account: { $null: true } }, 2]]);
      expect(await each(NONE, { $or: [{ account: T }, { account: 'c3' }] })).toEqual([[{ $or: [{ account: { $null: true } }, { account: 'c3' }] }, 3]]);
      expect(await each(NONE, { account: { $ne: T } })).toEqual([[{ account: { $ne: null } }, 4]]);
      // On a split chart the same, for the second grouping.
      const split = await drawn(['stage', 'customer'], [{ stage: 'won', customer: null, deals: 2 }], {}, authored({ account: { $ne: '${event.series}' } }));
      expect(await listedBy(split, 0)).toMatchObject({ filter: { account: { $ne: null } }, listed: 4 });
    });

    it('a date group states its bucket key, and the one without a date "has no value"', async () => {
      const months: Row[] = [{ month: '2026-11', deals: 2 }, { month: null, deals: 2 }];
      const lists = await each(months, { closed_on: '${event.category}' }, {}, { dimensionFields: undefined, drillRawRows: undefined, drillRanges: [{ month: NOV }, {}] });
      expect(lists.map(([filter]) => filter)).toEqual([{ closed_on: '2026-11' }, { closed_on: { $null: true } }]);
      expect(lists[1][1]).toBe(2);
    });

    it('with several measures, `event.series` stays the clicked measure', async () => {
      const chart = await drawn(['customer'], [{ customer: 'c1', deals: 2, hot_deals: 1 }], {},
        { values: ['deals', 'hot_deals'], ...authored({ account: '${event.category}', measure: '${event.series}' }) });
      expect((await listedBy(chart, 1)).filter).toEqual({ account: 'c1', measure: 'hot_deals' });
    });
  });
});
