/**
 * objectstack-ai/objectstack#36645 item 3 — 「Compare with previous period」
 * beside a report's period chip.
 *
 * The switch is the viewer's, like the period pick. While it is on and the
 * period names a window, the embedded chart's dataset query carries the
 * contract's `compareTo: { kind: 'previousPeriod', dimension }` and the chart
 * draws the earlier window beside the current one: a muted `comparison`
 * series on a bar / line chart, the previous number and the change under a
 * single number. The table beside the chart is not asked for a comparison.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

// Radix Select opens on pointer events the DOM environment does not implement;
// the shim the dateRange test uses.
beforeAll(() => {
  class MockPointerEvent extends Event {
    button: number;
    ctrlKey: boolean;
    pointerType: string;
    constructor(type: string, props: PointerEventInit = {}) {
      super(type, props);
      this.button = props.button ?? 0;
      this.ctrlKey = props.ctrlKey ?? false;
      this.pointerType = props.pointerType ?? 'mouse';
    }
  }
  Object.assign(window, { PointerEvent: MockPointerEvent });
  Object.assign(HTMLElement.prototype, {
    hasPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    scrollIntoView: vi.fn(),
  });
});

// The chart's field-metadata read (`/api/v1/meta/object/...`) answers from a
// double for the whole file: it can run after a test body returns.
vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));

let chartProps: Record<string, any> | null = null;
/** Every chart render's props, in order (objectstack#38008). */
let chartRenders: Array<Record<string, any>> = [];

beforeEach(() => {
  chartProps = null;
  chartRenders = [];
  ComponentRegistry.register('chart', (props: any) => {
    chartProps = props;
    chartRenders.push(props);
    return null;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/**
 * objectstack#47241 — `last_30_days` resolves against the clock, and the label
 * names the window it resolves to (objectstack#46021): on the 31st of a 31-day
 * month the 30 days ending today are exactly the calendar month and read
 * "vs previous month". A case that expects "vs previous period" over this
 * window pins the clock, with `Date` alone faked, to 2026-12-15, whose window
 * (2026-11-15 … 2026-12-15) is no calendar month.
 */
const NOT_A_MONTH_DAY = new Date('2026-12-15T12:00:00Z');
/** 2026-12-31: `last_30_days` is 2026-12-01 … 2026-12-31, the whole month. */
const MONTH_END_DAY = new Date('2026-12-31T12:00:00Z');
const pinClock = (now: Date) => vi.useFakeTimers({ toFake: ['Date'], now });

/**
 * A dataset source that answers like the executor: with `compareTo` in the
 * selection, every row also carries `<measure>__compare`.
 */
function makeSource(opts: { refuseCompare?: boolean; amountFacts?: Record<string, unknown> } = {}) {
  const selections: any[] = [];
  return {
    selections,
    queryDataset: vi.fn(async (_dataset: string, selection: any) => {
      selections.push(selection);
      if (selection.compareTo && opts.refuseCompare) {
        throw new Error('[dataset-executor] compareTo needs a dated window to shift');
      }
      const compare = !!selection.compareTo;
      const dims: string[] = selection.dimensions ?? [];
      const rows = dims.length === 0
        ? [{ amount: 50, ...(compare ? { amount__compare: 40 } : {}) }]
        : [
          { stage: 'Won', amount: 30, ...(compare ? { amount__compare: 20 } : {}) },
          { stage: 'Lost', amount: 10, ...(compare ? { amount__compare: 15 } : {}) },
        ];
      return {
        rows,
        fields: [{ name: 'amount', label: 'Amount', aggregate: 'sum', ...opts.amountFacts }],
        object: 'opportunity',
        dimensionFields: { stage: 'stage' },
        drillRawRows: rows.map((r) => ({ stage: 'stage' in r ? String(r.stage).toLowerCase() : undefined })),
        drillScopes: { amount: {} },
      };
    }),
  };
}

const BASE = {
  name: 'pipeline',
  type: 'summary',
  dataset: 'opportunity_metrics',
  rows: ['stage'],
  values: ['amount'],
  dateRange: { dimension: 'close_date', defaultRange: 'last_30_days' },
};

function renderReport(
  report: Record<string, unknown>,
  src: ReturnType<typeof makeSource>,
  opts: { language?: string; onDrill?: (args: unknown) => void } = {},
) {
  return render(
    <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={undefined}>
        <DatasetReportRenderer report={report} dataSource={src} onDrill={opts.onDrill} />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
}

const compareSwitch = () => screen.getByRole('switch');
const chartSelections = (src: ReturnType<typeof makeSource>) =>
  src.selections.filter((s) => (s.dimensions ?? []).length <= 1 && !s.totals);

describe('「Compare with previous period」 on a report (objectstack-ai/objectstack#36645)', () => {
  it('is off at first: the switch is offered, and no query carries compareTo', async () => {
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    expect(screen.getByTestId('report-compare-previous')).toHaveTextContent('Compare with previous period');
    expect(compareSwitch()).not.toBeChecked();
    for (const selection of src.selections) expect(selection).not.toHaveProperty('compareTo');
    expect(chartProps!.schema.series.map((s: any) => s.dataKey)).toEqual(['amount']);
  });

  it('turned on, the chart queries the previous period on the window dimension and draws it as a comparison series', async () => {
    pinClock(NOT_A_MONTH_DAY);
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    const before = src.selections.length;

    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    expect(compareSwitch()).toBeChecked();

    // Exactly one new query: the chart's. It keeps its window and adds compareTo.
    const after = src.selections.slice(before);
    expect(after).toHaveLength(1);
    expect(after[0].compareTo).toEqual({ kind: 'previousPeriod', dimension: 'close_date' });
    expect(after[0].timeDimensions).toEqual([{ dimension: 'close_date', dateRange: 'last_30_days' }]);
    expect(after[0].dimensions).toEqual(['stage']);

    const [current, previous] = chartProps!.schema.series;
    expect(current).toMatchObject({ dataKey: 'amount', label: 'Amount' });
    expect(current.variant).toBeUndefined();
    expect(previous).toEqual({
      dataKey: 'amount__compare',
      label: 'Amount · vs previous period',
      variant: 'comparison',
      aggregate: 'sum',
    });
    // Both periods reach the chart on the same bucket.
    const won = chartProps!.schema.data.find((r: any) => r.stage === 'Won');
    expect(won).toMatchObject({ amount: 30, amount__compare: 20 });

    // Turned off again: one series, and the query no longer compares.
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(1));
    expect(src.selections[src.selections.length - 1]).not.toHaveProperty('compareTo');
  });

  it('never draws the comparison series over rows the earlier window was not queried for (objectstack#38008)', async () => {
    // The render that carries the switch runs before the chart's query for it
    // does. Drawn there, the new series would sit over the previous
    // selection's rows: a comparison series with no comparison values.
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());

    fireEvent.click(compareSwitch());
    await waitFor(() =>
      expect(chartProps!.schema.data.find((r: any) => r.stage === 'Won')).toMatchObject({ amount__compare: 20 }),
    );

    const compared = chartRenders.filter((p) => p.schema.series.some((s: any) => s.variant === 'comparison'));
    expect(compared.length).toBeGreaterThan(0);
    for (const p of compared) {
      for (const row of p.schema.data) expect(row).toHaveProperty('amount__compare');
    }
  });

  it.each([['bar'], ['line']])(
    'is not offered on a %s chart whose x axis is the window\'s own date dimension',
    async (type) => {
      // On the window's own date axis the two windows' buckets pair by position
      // and can land on the wrong period (a hand-picked range by month), so the
      // switch is not drawn and nothing is compared.
      const src = makeSource();
      renderReport(
        {
          ...BASE,
          rows: ['close_date'],
          chart: { type, xAxis: 'close_date', yAxis: 'amount' },
        },
        src,
      );
      await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
      expect(screen.getByTestId('report-date-range')).toBeInTheDocument();
      expect(screen.queryByTestId('report-compare-previous')).toBeNull();
      for (const selection of src.selections) expect(selection).not.toHaveProperty('compareTo');
    },
  );

  it('a single number over the same date grouping is still offered, and compares the window total', async () => {
    const src = makeSource();
    renderReport({ ...BASE, rows: ['close_date'], chart: { type: 'metric', yAxis: 'amount' } }, src);
    await screen.findByTestId('dataset-report-metric');
    fireEvent.click(compareSwitch());
    expect(await screen.findByTestId('dataset-report-metric-change')).toHaveTextContent('+25%');
  });

  it('a line chart draws the comparison series too', async () => {
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'line', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    expect(chartProps!.schema.series[1].variant).toBe('comparison');
  });

  it('a mark of the earlier window drills nothing; a current mark still drills', async () => {
    const src = makeSource();
    const onDrill = vi.fn();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src, { onDrill });
    await waitFor(() => expect(chartProps?.onChartClick).toBeTypeOf('function'));
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));

    act(() => chartProps!.onChartClick({ category: 'Won', series: 'amount__compare' }));
    expect(onDrill).not.toHaveBeenCalled();

    act(() => chartProps!.onChartClick({ category: 'Won', series: 'amount' }));
    await waitFor(() => expect(onDrill).toHaveBeenCalledTimes(1));
  });

  it('All time names no window: the switch turns off and cannot be turned on, and nothing is compared', async () => {
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));

    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Date range' }), { button: 0 });
    fireEvent.click(await screen.findByRole('option', { name: 'All time' }));

    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(1));
    expect(compareSwitch()).not.toBeChecked();
    expect(compareSwitch()).toBeDisabled();
    const last = src.selections[src.selections.length - 1];
    expect(last).not.toHaveProperty('timeDimensions');
    expect(last).not.toHaveProperty('compareTo');
  });

  it('a single number shows the previous period and the change under it', async () => {
    pinClock(NOT_A_MONTH_DAY);
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'metric', yAxis: 'amount' } }, src);
    await screen.findByTestId('dataset-report-metric');
    expect(screen.queryByTestId('dataset-report-metric-previous')).toBeNull();

    fireEvent.click(compareSwitch());
    const previous = await screen.findByTestId('dataset-report-metric-previous');
    expect(previous).toHaveTextContent('vs previous period');
    expect(previous).toHaveTextContent('40');
    // 50 against 40: up a quarter.
    expect(screen.getByTestId('dataset-report-metric-change')).toHaveTextContent('+25%');
    const metricQuery = chartSelections(src).find((s) => (s.dimensions ?? []).length === 0 && s.compareTo);
    expect(metricQuery?.compareTo).toEqual({ kind: 'previousPeriod', dimension: 'close_date' });
  });

  it.each([
    ['a donut', { type: 'donut', xAxis: 'stage', yAxis: 'amount' }],
    ['a table chart', { type: 'table', xAxis: 'stage', yAxis: 'amount' }],
    ['a chart split by a second dimension', { type: 'bar', xAxis: 'stage', yAxis: 'amount', seriesBy: 'owner' }],
  ])('is not offered on %s, which has no second series to draw it as', async (_name, chart) => {
    const src = makeSource();
    renderReport({ ...BASE, chart }, src);
    await screen.findByTestId('report-date-range');
    await waitFor(() => expect(src.selections.length).toBeGreaterThan(0));
    expect(screen.queryByTestId('report-compare-previous')).toBeNull();
  });

  it('is not offered on a report without a period', async () => {
    const src = makeSource();
    const { dateRange: _none, ...noPeriod } = BASE;
    renderReport({ ...noPeriod, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    expect(screen.queryByTestId('report-compare-previous')).toBeNull();
  });

  it('a refused comparison is said where the chart was, not dropped silently', async () => {
    const src = makeSource({ refuseCompare: true });
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('compareTo needs a dated window to shift');
  });

  // objectstack#45811 — the words a dashboard tile over the same window shows.
  it.each([
    ['this_month', 'en', 'Amount · vs previous month'],
    ['last_quarter', 'en', 'Amount · vs previous quarter'],
    ['this_quarter', 'zh-CN', 'Amount · 较上季度'],
    ['this_week', 'en', 'Amount · vs previous period'],
  ])('over %s (%s) the comparison series reads "%s"', async (defaultRange, language, words) => {
    const src = makeSource();
    renderReport(
      { ...BASE, dateRange: { dimension: 'close_date', defaultRange }, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } },
      src,
      { language },
    );
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    expect(chartProps!.schema.series[1].label).toBe(words);
  });

  it('over last_30_days on the 31st of a 31-day month, the comparison series reads "vs previous month" (objectstack#47241)', async () => {
    // Pins today's naming: the 30 days ending 2026-12-31 are the calendar month.
    pinClock(MONTH_END_DAY);
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    expect(chartProps!.schema.series[1].label).toBe('Amount · vs previous month');
  });

  it('reads 「和上一期对比」 on a zh-CN console', async () => {
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src, { language: 'zh-CN' });
    expect(await screen.findByTestId('report-compare-previous')).toHaveTextContent('和上一期对比');
  });
});

/**
 * objectstack#37053 — the comparison series carries the measure's format facts
 * too, as `series[].measureFormat`, beside its `aggregate`. The chart's value
 * axis applies a carrier only when every series on it states the same one, so
 * an earlier-window series without it would cost the current one its units.
 */
describe('「Compare with previous period」 keeps the measure’s format on its comparison series (objectstack#37053)', () => {
  it('both periods carry the `CNY` measure’s carrier', async () => {
    const src = makeSource({ amountFacts: { format: '0,0.00', currency: 'CNY' } });
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    const carriers = chartProps!.schema.series.map((s: any) => [s.dataKey, s.measureFormat]);
    expect(carriers).toEqual([
      ['amount', { format: '0,0.00', currency: 'CNY' }],
      ['amount__compare', { format: '0,0.00', currency: 'CNY' }],
    ]);
  });

  it('CONTROL: a measure that states no format facts gives neither series a carrier', async () => {
    const src = makeSource();
    renderReport({ ...BASE, chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' } }, src);
    await waitFor(() => expect(chartProps?.schema?.series).toBeDefined());
    fireEvent.click(compareSwitch());
    await waitFor(() => expect(chartProps!.schema.series).toHaveLength(2));
    for (const s of chartProps!.schema.series) expect(s).not.toHaveProperty('measureFormat');
  });
});
