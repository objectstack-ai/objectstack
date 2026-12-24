/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
import { ComponentRegistry, buildChartSeries, findChartSeriesRow, type ChartSegmentClickEvent } from '@object-ui/core';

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
  const filter = JSON.parse(dialog.querySelector('output')!.textContent!);
  const conditions: Row = {};
  for (const [field, value] of (filter.$and ?? [filter]).flatMap(Object.entries)) {
    conditions[field] = field in conditions ? { ...(conditions[field] as Row), ...value } : value;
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
