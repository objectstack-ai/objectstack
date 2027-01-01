// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#3337 point 5 — the one functional half of the `compareTo`
 * convergence (objectstack#5011).
 *
 * Forwarding the structured `compareTo` is not enough on its own: the executor
 * shifts a `timeDimensions` entry carrying a `dateRange`, and this widget only
 * ever produced a `runtimeFilter`. A widget whose window lives in its own
 * filter (a date macro, or the dashboard's date-range filter merged in) got
 * "compareTo needs a dated window to shift" back and rendered no comparison.
 *
 * These tests pin the three halves of making it real: the window is LOWERED
 * (and moved, not copied), the choice of dimension stays the EXECUTOR's, and
 * the `<measure>__compare` columns the executor sends back are actually shown.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { DashboardWidgetSchema as SpecDashboardWidgetSchema } from '@objectstack/spec/ui';

let lastChartSchema: any = null;

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: (props: any) => {
    lastChartSchema = props.schema;
    return null;
  },
}));

import { DatasetWidget, extractDateWindows, filterDatesField } from '../DatasetWidget';

afterEach(() => {
  cleanup();
  lastChartSchema = null;
});

const makeSource = (impl: (d: string, s: any) => Promise<any>) => ({ queryDataset: vi.fn(impl) });
const oneRow = async () => ({ rows: [{ revenue: 1 }] });
const selectionOf = (src: { queryDataset: any }) => src.queryDataset.mock.calls[0][1];

const Q2 = { close_date: { $gte: '2026-04-01', $lte: '2026-06-30' } };

describe('extractDateWindows', () => {
  it('lowers a bounded ISO window and removes it from the filter', () => {
    const { windows, rest } = extractDateWindows({ ...Q2, stage: 'won' });
    expect(windows).toEqual([{ dimension: 'close_date', dateRange: ['2026-04-01', '2026-06-30'] }]);
    expect(rest).toEqual({ stage: 'won' });
  });

  it('returns no filter at all when the window was the whole filter', () => {
    const { windows, rest } = extractDateWindows({ ...Q2 });
    expect(windows).toHaveLength(1);
    expect(rest).toBeUndefined();
  });

  // A `dateRange` is a DATE window. These four are not one, and quietly
  // treating them as one is how a widget would end up shifting the wrong thing.
  it('leaves a numeric range alone', () => {
    const filter = { amount: { $gte: 1000, $lte: 5000 } };
    expect(extractDateWindows(filter)).toEqual({ windows: [], rest: filter });
  });

  it('leaves an exclusive bound alone (dateRange has no exclusive bound)', () => {
    const filter = { close_date: { $gte: '2026-04-01', $lt: '2026-07-01' } };
    expect(extractDateWindows(filter)).toEqual({ windows: [], rest: filter });
  });

  it('leaves a half-open window alone (nothing bounded to shift)', () => {
    const filter = { close_date: { $gte: '2026-04-01' } };
    expect(extractDateWindows(filter)).toEqual({ windows: [], rest: filter });
  });

  it('leaves a window inside $or alone (it is not the window the query runs in)', () => {
    const filter = { $or: [Q2, { stage: 'won' }] };
    expect(extractDateWindows(filter)).toEqual({ windows: [], rest: filter });
  });

  it('walks $and members and unwraps the one-member conjunction left behind', () => {
    // Exactly the shape DashboardRenderer's mergeFilters produces when a
    // dashboard date-range filter is broadcast into a widget's own filter.
    const { windows, rest } = extractDateWindows({ $and: [{ stage: 'won' }, Q2] });
    expect(windows).toEqual([{ dimension: 'close_date', dateRange: ['2026-04-01', '2026-06-30'] }]);
    expect(rest).toEqual({ stage: 'won' });
  });

  it('intersects two conjunctive windows on the SAME dimension', () => {
    // Widget window (Q2) AND dashboard window (May) → May. Plain arithmetic on
    // the AND — and it keeps the executor from being handed the same dimension
    // twice and calling it ambiguous.
    const { windows } = extractDateWindows({
      $and: [Q2, { close_date: { $gte: '2026-05-01', $lte: '2026-05-31' } }],
    });
    expect(windows).toEqual([{ dimension: 'close_date', dateRange: ['2026-05-01', '2026-05-31'] }]);
  });

  // Sent as one window they would be a range whose first day is after its last,
  // which the server refuses, naming two days nobody asked for together
  // (objectstack#47076).
  it('says that two windows on the SAME dimension do not meet', () => {
    const march = { close_date: { $gte: '2026-03-01', $lte: '2026-03-31' } };
    expect(extractDateWindows({ $and: [Q2, march] }).apart).toBe(true);
    // They share a day.
    expect(extractDateWindows({ $and: [Q2, { close_date: { $gte: '2026-03-01', $lte: '2026-04-01' } }] }).apart).toBeUndefined();
    // One window the wrong way round is the reader's own, and goes to the server.
    expect(extractDateWindows({ close_date: { $gte: '2026-12-31', $lte: '2026-12-01' } })).toEqual({
      windows: [{ dimension: 'close_date', dateRange: ['2026-12-31', '2026-12-01'] }],
      rest: undefined,
    });
  });

  it('says that a window written with date macros is empty today, and not that a typed one is (objectstack#47076)', () => {
    const written = { close_date: { $gte: '{current_month_start}', $lte: '{yesterday}' } };
    const read = { close_date: { $gte: '2026-06-01', $lte: '2026-05-31' } };
    expect(extractDateWindows(read, written).apart).toBe(true);
    expect(extractDateWindows({ $and: [{ stage: 'won' }, read] }, { $and: [{ stage: 'won' }, written] }).apart).toBe(true);
    expect(extractDateWindows(read, read).apart).toBeUndefined();
    // Another day of the month: the same words name a period.
    expect(extractDateWindows({ close_date: { $gte: '2026-06-01', $lte: '2026-06-14' } }, written).apart).toBeUndefined();
  });

  it('keeps every dated dimension — picking one is the executor’s job', () => {
    const { windows } = extractDateWindows({
      close_date: { $gte: '2026-04-01', $lte: '2026-06-30' },
      created_at: { $gte: '2026-01-01', $lte: '2026-12-31' },
    });
    expect(windows.map((w) => w.dimension)).toEqual(['close_date', 'created_at']);
  });
});

describe('DatasetWidget — lowering the comparison window (#3337 point 5)', () => {
  it('lowers the resolved date window into timeDimensions and MOVES it out of runtimeFilter', async () => {
    const src = makeSource(oneRow);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { ...Q2, stage: 'won' },
          compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    const selection = selectionOf(src);
    expect(selection.timeDimensions).toEqual([
      { dimension: 'close_date', dateRange: ['2026-04-01', '2026-06-30'] },
    ]);
    // MOVED, not copied. The comparison pass re-runs with the SHIFTED
    // timeDimensions but the same runtimeFilter — a copy left here would
    // intersect the shifted window with the current one and every
    // `<measure>__compare` column would come back empty.
    expect(selection.runtimeFilter).toEqual({ stage: 'won' });
  });

  it('resolves date macros before lowering them', async () => {
    const src = makeSource(oneRow);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } },
          compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    const [td] = selectionOf(src).timeDimensions;
    expect(td.dimension).toBe('close_date');
    // Concrete dates, not the macro tokens the executor would have to guess at.
    expect(td.dateRange[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(td.dateRange[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('lowers nothing without compareTo — every other widget’s query is unchanged', async () => {
    const src = makeSource(oneRow);
    render(
      <DatasetWidget
        widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter: { ...Q2 } }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(selectionOf(src)).toEqual({
      dimensions: [], measures: ['revenue'], runtimeFilter: Q2,
    });
  });

  it('sends BOTH dated dimensions rather than picking one', async () => {
    const src = makeSource(oneRow);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { ...Q2, created_at: { $gte: '2026-01-01', $lte: '2026-12-31' } },
          compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(selectionOf(src).timeDimensions).toHaveLength(2);
    expect(selectionOf(src).compareTo).toEqual({ kind: 'previousYear' });
  });

  it('surfaces the executor’s ambiguity error un-swallowed', async () => {
    // Verbatim from dataset-executor's resolveCompareDimension: the message
    // names the candidates so the author can pick one. A renderer that guessed
    // instead would have replaced this with a quietly wrong window.
    const message =
      '[dataset-executor] compareTo.dimension is ambiguous: 2 time dimensions carry a dateRange '
      + '("close_date", "created_at"). Name the one to shift — '
      + "compareTo: { kind: 'previousYear', dimension: 'close_date' }.";
    const src = makeSource(async () => { throw new Error(message); });
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { ...Q2, created_at: { $gte: '2026-01-01', $lte: '2026-12-31' } },
          compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/ambiguous/);
    expect(screen.getByRole('alert')).toHaveTextContent(/"close_date", "created_at"/);
  });
});

describe('DatasetWidget — two windows that do not meet (objectstack#47076)', () => {
  it('sends the filter as it is and asks for no comparison', async () => {
    const src = makeSource(oneRow);
    const filter = { $and: [Q2, { close_date: { $gte: '2026-03-01', $lte: '2026-03-31' } }] };
    render(
      <DatasetWidget
        dataSource={src}
        widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter, compareTo: { kind: 'previousPeriod' } }}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(selectionOf(src).runtimeFilter).toEqual(filter);
    expect(selectionOf(src)).not.toHaveProperty('timeDimensions');
    expect(selectionOf(src)).not.toHaveProperty('compareTo');
  });

  it('does the same for one window of date macros that is empty today', async () => {
    const src = makeSource(oneRow);
    const filter = { close_date: { $gte: '{tomorrow}', $lte: '{yesterday}' } };
    render(
      <DatasetWidget
        dataSource={src}
        widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter, compareTo: { kind: 'previousPeriod' } }}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    // As written: the server tells it from two days typed the wrong way round (objectstack#47078).
    expect(selectionOf(src).runtimeFilter).toEqual(filter);
    expect(selectionOf(src)).not.toHaveProperty('timeDimensions');
    expect(selectionOf(src)).not.toHaveProperty('compareTo');
  });

  describe('on the 1st of a month (objectstack#47078)', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 1, 12) }); });
    afterEach(() => { vi.useRealTimers(); });

    it.each([['no comparison', {}], ['compareTo', { compareTo: { kind: 'previousPeriod' } }]])(
      'sends "the start of this month to yesterday" as written, with %s', async (_name, extra) => {
        const src = makeSource(oneRow);
        const filter = { close_date: { $gte: '{current_month_start}', $lte: '{yesterday}' } };
        render(<DatasetWidget dataSource={src} widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter, ...extra }} />);
        await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
        expect(selectionOf(src).runtimeFilter).toEqual(filter);
        expect(selectionOf(src)).not.toHaveProperty('timeDimensions');
        expect(selectionOf(src)).not.toHaveProperty('compareTo');
      },
    );

    // Not a closed window, so it stays in the filter beside the one the comparison shifts.
    it.each([
      ['$between', { $between: ['{current_month_start}', '{yesterday}'] }],
      ['an exclusive bound', { $gt: '{current_month_start}', $lte: '{yesterday}' }],
    ])('sends it as written beside the dashboard range a comparison shifts: %s', async (_name, close_date) => {
      const src = makeSource(oneRow);
      const filter = { $and: [{ close_date }, { close_date: { $gte: '2026-12-01', $lte: '2026-12-31' } }] };
      render(<DatasetWidget dataSource={src} widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter, compareTo: { kind: 'previousYear' } }} />);
      await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
      expect(selectionOf(src)).toMatchObject({
        runtimeFilter: { close_date },
        timeDimensions: [{ dimension: 'close_date', dateRange: ['2026-12-01', '2026-12-31'] }],
        compareTo: { kind: 'previousYear' },
      });
    });
  });

  it('sends an empty period of date macros as written without a comparison too, and a typed one as typed (objectstack#47078)', async () => {
    for (const close_date of [{ $gte: '{tomorrow}', $lte: '{yesterday}' }, { $gte: '2026-03-31', $lte: '2026-03-01' }]) {
      const src = makeSource(oneRow);
      const filter = { $and: [{ stage: 'won' }, { close_date }] };
      render(<DatasetWidget dataSource={src} widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter }} />);
      await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
      expect(selectionOf(src).runtimeFilter).toEqual(filter);
    }
  });
});

describe('filterDatesField', () => {
  it('finds a date condition at the top level, under $and, $or and $not', () => {
    expect(filterDatesField(Q2)).toBe(true);
    expect(filterDatesField({ $and: [{ stage: 'won' }, { close_date: { $gte: '2026-01-01' } }] })).toBe(true);
    expect(filterDatesField({ $or: [{ stage: 'won' }, { close_date: '2026-04-01' }] })).toBe(true);
    expect(filterDatesField({ close_date: { $not: { $lt: '2026-04-01T00:00:00Z' } } })).toBe(true);
  });

  it('finds nothing in a filter that dates no field', () => {
    expect(filterDatesField(undefined)).toBe(false);
    expect(filterDatesField({ stage: 'won', amount: { $gte: 1000, $lte: 5000 } })).toBe(false);
    expect(filterDatesField({ stage: { $in: ['won', 'lost'] } })).toBe(false);
  });

  it('with a dimension named, reads that field alone', () => {
    const filter = { created_at: { $gte: '2026-01-01', $lte: '2026-12-31' } };
    expect(filterDatesField(filter, 'created_at')).toBe(true);
    expect(filterDatesField(filter, 'close_date')).toBe(false);
  });
});

// objectstack#25970 — the reader picked All time on the dashboard date filter,
// so the widget's resolved filter dates nothing: there is no window to compare
// against, and the tile shows its number instead of the executor's refusal.
describe('DatasetWidget — a filter that dates nothing asks for no comparison (#25970)', () => {
  // Answers the way the executor does: `compareTo` with no shiftable window is
  // refused (`resolveCompareDimension`), anything else answers a row.
  const executorLike = () => makeSource(async (_d, s) => {
    if (s.compareTo && !(s.timeDimensions ?? []).some((t: any) => t.dateRange)) {
      throw new Error(
        'Dataset query failed: 400 Bad Request — [dataset-executor] compareTo needs a dated window to shift',
      );
    }
    return { rows: [{ revenue: 120 }] };
  });

  it('sends no compareTo for a widget with no filter and renders the number with no badge', async () => {
    const src = executorLike();
    render(
      <DatasetWidget
        widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], compareTo: { kind: 'previousPeriod' } }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    // The same query a widget without `compareTo` sends.
    expect(selectionOf(src)).toEqual({ dimensions: [], measures: ['revenue'] });
    expect(await screen.findByText('120')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dataset-compare-trend')).not.toBeInTheDocument();
  });

  it('keeps a non-date filter as it is and sends no compareTo', async () => {
    const src = executorLike();
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { stage: 'won' }, compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(selectionOf(src)).toEqual({ dimensions: [], measures: ['revenue'], runtimeFilter: { stage: 'won' } });
    expect(await screen.findByText('120')).toBeInTheDocument();
  });

  it('sends no compareTo when the named dimension is the one left undated', async () => {
    const src = executorLike();
    const filter = { created_at: { $gte: '2026-01-01', $lte: '2026-12-31' } };
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter, compareTo: { kind: 'previousYear', dimension: 'close_date' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    // Nothing lowered either: the window stays in the filter, as without compareTo.
    expect(selectionOf(src)).toEqual({ dimensions: [], measures: ['revenue'], runtimeFilter: filter });
  });

  // The ruling: an author-declared one-bound window (YTD) STAYS an error. The
  // executor and the spec define a comparison only against a two-bound window,
  // and this one was written by the author, not removed by the reader.
  it('still sends compareTo for a one-bound `$gte` window, and shows the executor’s refusal', async () => {
    const src = executorLike();
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { close_date: { $gte: '2026-01-01' } }, compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(selectionOf(src).compareTo).toEqual({ kind: 'previousPeriod' });
    expect(selectionOf(src).timeDimensions).toBeUndefined();
    expect(await screen.findByRole('alert')).toHaveTextContent(/compareTo needs a dated window to shift/);
  });
});

describe('DatasetWidget — showing the comparison the executor returned', () => {
  it('renders the KPI delta + window label from the __compare column', async () => {
    const src = makeSource(async () => ({
      rows: [{ revenue: 120, revenue__compare: 100 }],
      fields: [{ name: 'revenue', type: 'number', label: 'Revenue' }, { name: 'revenue__compare', type: 'number' }],
    }));
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { ...Q2 }, compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    const trend = await screen.findByTestId('dataset-compare-trend');
    expect(trend).toHaveTextContent('20%');
    expect(trend).toHaveTextContent(/vs previous year/i);
  });

  it('shows no trend when the executor attached no comparison', async () => {
    const src = makeSource(async () => ({ rows: [{ revenue: 120 }] }));
    render(
      <DatasetWidget
        widget={{ type: 'metric', dataset: 'sales', values: ['revenue'], filter: { ...Q2 }, compareTo: { kind: 'previousYear' } }}
        dataSource={src}
      />,
    );
    await screen.findByText('120');
    expect(screen.queryByTestId('dataset-compare-trend')).not.toBeInTheDocument();
  });

  it('renders a comparison COLUMN in the table, formatted as its base measure', async () => {
    const src = makeSource(async () => ({
      rows: [
        { stage: 'won', revenue: 120, revenue__compare: 100 },
        { stage: 'lost', revenue: 20, revenue__compare: 40 },
      ],
      fields: [
        { name: 'stage', type: 'string', label: 'Stage' },
        { name: 'revenue', type: 'number', label: 'Revenue', format: '$0,0' },
        { name: 'revenue__compare', type: 'number' },
      ],
    }));
    render(
      <DatasetWidget
        widget={{
          type: 'table', dataset: 'sales', dimensions: ['stage'], values: ['revenue'],
          filter: { ...Q2 }, compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    const header = await screen.findByTestId('dataset-compare-column');
    expect(header).toHaveTextContent(/Revenue/);
    expect(header).toHaveTextContent(/vs previous year/i);
    // The comparison value carries the base measure's format — it is the same
    // measure over an earlier window, so "$100", never a bare 100.
    expect(screen.getByText('$100')).toBeInTheDocument();
    expect(screen.getByText('$120')).toBeInTheDocument();
  });

  it('appends a comparison SERIES to the chart, marked for the overlay treatment', async () => {
    const src = makeSource(async () => ({
      rows: [
        { stage: 'won', revenue: 120, revenue__compare: 100 },
        { stage: 'lost', revenue: 20, revenue__compare: 40 },
      ],
      fields: [{ name: 'revenue', type: 'number', label: 'Revenue' }],
    }));
    render(
      <DatasetWidget
        widget={{
          type: 'bar', dataset: 'sales', dimensions: ['stage'], values: ['revenue'],
          filter: { ...Q2 }, compareTo: { kind: 'previousYear' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(lastChartSchema).not.toBeNull());
    expect(lastChartSchema.series).toHaveLength(2);
    expect(lastChartSchema.series[0]).toMatchObject({ dataKey: 'revenue', variant: 'current' });
    expect(lastChartSchema.series[1]).toMatchObject({
      dataKey: 'revenue__compare',
      variant: 'comparison',
    });
    expect(lastChartSchema.series[1].label).toMatch(/vs previous year/i);
  });

  it('adds no comparison series when no __compare column came back', async () => {
    const src = makeSource(async () => ({ rows: [{ stage: 'won', revenue: 120 }] }));
    render(
      <DatasetWidget
        widget={{ type: 'bar', dataset: 'sales', dimensions: ['stage'], values: ['revenue'], compareTo: { kind: 'previousYear' } }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(lastChartSchema).not.toBeNull());
    expect(lastChartSchema.series).toHaveLength(1);
    expect(lastChartSchema.series[0].variant).toBeUndefined();
  });
});

/**
 * objectui#11632, objectstack#45811 — the label names the window the EXECUTOR
 * compared, read off the window sent and never off the date words the filter is
 * written with: whole calendar months step back by that many months, so a month,
 * a quarter and a calendar year are named; any other window steps back by its
 * number of days and reads "vs previous period". The naming itself is pinned
 * with `comparePeriodLabelKey` in `@object-ui/core`.
 */
describe('DatasetWidget — the comparison label names the window compared (objectui#11632, objectstack#45811)', () => {
  // The dashboard's `last_30_days` date range as `DashboardRenderer` merges it
  // into a widget's filter: `{30_days_ago}` to `{today}`.
  const LAST_30_DAYS = { created_at: { $gte: '{30_days_ago}', $lte: '{today}' } };

  // These words are read off today's date, and the name with them: on the 31st
  // the window is that whole month (objectstack#47328).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const compared = async () => ({
    rows: [{ revenue: 120, revenue__compare: 100 }],
    fields: [{ name: 'revenue', type: 'number', label: 'Revenue' }],
  });

  it('labels previousPeriod over a {today} window "vs previous period", not "vs yesterday"', async () => {
    const src = makeSource(compared);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: LAST_30_DAYS, compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    const trend = await screen.findByTestId('dataset-compare-trend');
    expect(trend).toHaveTextContent(/vs previous period/i);
    expect(trend).not.toHaveTextContent(/yesterday/i);
    // The whole resolved window went to the executor to shift. A one-day
    // window would be the only one whose previous period is a single day.
    const [td] = selectionOf(src).timeDimensions;
    expect(td.dimension).toBe('created_at');
    expect(td.dateRange[0]).not.toBe(td.dateRange[1]);
  });

  it('labels the same words "vs previous month" on a day their window is one whole month (objectstack#47328)', async () => {
    vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
    const src = makeSource(compared);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: LAST_30_DAYS, compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-compare-trend')).toHaveTextContent(/vs previous month/i));
    expect(selectionOf(src).timeDimensions).toEqual([{ dimension: 'created_at', dateRange: ['2026-12-01', '2026-12-31'] }]);
  });

  it('names the chart’s comparison series the same way (the line legend)', async () => {
    const src = makeSource(async () => ({
      rows: [
        { stage: 'won', revenue: 120, revenue__compare: 100 },
        { stage: 'lost', revenue: 20, revenue__compare: 40 },
      ],
      fields: [{ name: 'revenue', type: 'number', label: 'Revenue' }],
    }));
    render(
      <DatasetWidget
        widget={{
          type: 'line', dataset: 'sales', dimensions: ['stage'], values: ['revenue'],
          filter: LAST_30_DAYS, compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(lastChartSchema).not.toBeNull());
    expect(lastChartSchema.series[1]).toMatchObject({ dataKey: 'revenue__compare', variant: 'comparison' });
    expect(lastChartSchema.series[1].label).toMatch(/vs previous period/i);
    expect(lastChartSchema.series[1].label).not.toMatch(/yesterday/i);
  });

  it.each([
    ['{current_month_start}', '{current_month_end}', 'vs previous month'],
    ['{current_quarter_start}', '{current_quarter_end}', 'vs previous quarter'],
    ['{last_year_start}', '{last_year_end}', 'vs previous year'],
    // The executor reads a timestamped bound as its UTC day.
    ['2026-03-01T00:00:00Z', '2026-03-31T23:59:59.999Z', 'vs previous month'],
    ['2026-03-03', '2026-03-20', 'vs previous period'],
    ['2026-02-01', '2026-04-30', 'vs previous period'],
  ])('names the window %s … %s "%s"', async (from, to, words) => {
    const src = makeSource(compared);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: { close_date: { $gte: from, $lte: to } },
          compareTo: { kind: 'previousPeriod' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-compare-trend')).toHaveTextContent(words));
  });

  it('with two dated fields, names the window of the dimension compareTo names', async () => {
    const src = makeSource(compared);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: {
            created_at: { $gte: '2026-03-03', $lte: '2026-03-20' },
            close_date: { $gte: '2026-03-01', $lte: '2026-03-31' },
          },
          compareTo: { kind: 'previousPeriod', dimension: 'close_date' },
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-compare-trend')).toHaveTextContent('vs previous month'));
  });

  // Every kind the spec declares for a widget's `compareTo`, read from the spec
  // itself, so a kind added there fails the coverage check below until it has
  // a label of its own.
  const SPEC_KINDS: readonly string[] = SpecDashboardWidgetSchema.shape.compareTo.unwrap().shape.kind.options;
  const LABEL_OF_KIND: Record<string, RegExp> = {
    previousPeriod: /vs previous period/i,
    previousYear: /vs previous year/i,
  };

  it('has an expected label for every kind the spec declares', () => {
    expect([...SPEC_KINDS].sort()).toEqual(Object.keys(LABEL_OF_KIND).sort());
  });

  it.each(SPEC_KINDS)('labels %s over a {today} window', async (kind) => {
    const src = makeSource(compared);
    render(
      <DatasetWidget
        widget={{
          type: 'metric', dataset: 'sales', values: ['revenue'],
          filter: LAST_30_DAYS, compareTo: { kind },
        }}
        dataSource={src}
      />,
    );
    const trend = await screen.findByTestId('dataset-compare-trend');
    expect(trend).toHaveTextContent(LABEL_OF_KIND[kind]);
    expect(trend).not.toHaveTextContent(/yesterday/i);
  });
});

/**
 * objectui#3614 — the cross-tab was the one render path PR #3612 left out, so a
 * `type: 'pivot'` widget with ≥2 dimensions ran a correct comparison query,
 * received the `<measure>__compare` columns, and showed none of them.
 *
 * Maintainer ruling 2026-08-07 chose **form 2, in-cell stacking**: the columns
 * stay `bucket × measure` (a comparison column would make them
 * `bucket × measure × window`), the comparison rides underneath the value in
 * smaller type, and all three subtotals get the same treatment.
 * These tests pin all three. (The CSV export the ruling also shaped is gone:
 * the widget renders no download, objectstack#34906.)
 */
const PIVOT_FIELDS = [
  { name: 'status', type: 'string', label: 'Status' },
  { name: 'priority', type: 'string', label: 'Priority' },
  { name: 'amount', type: 'number', label: 'Amount', format: '$0,0' },
  { name: 'amount__compare', type: 'number' },
];

/**
 * Open/High rises (120 vs 100), Open/Low falls (30 vs 60), Done/High is flat
 * (200 vs 200) and Done/Low has no row at all — one fixture covering every
 * direction `computeMetricDelta` can return plus the empty cell. Subtotals are
 * the SERVER's aggregates (ADR-0021), comparison included, and deliberately not
 * re-derivable from the cells: 150/160, 200/200, 320/300, 30/60, 350/360.
 */
const comparedPivotResult = {
  rows: [
    { status: 'Open', priority: 'High', amount: 120, amount__compare: 100 },
    { status: 'Open', priority: 'Low', amount: 30, amount__compare: 60 },
    { status: 'Done', priority: 'High', amount: 200, amount__compare: 200 },
  ],
  fields: PIVOT_FIELDS,
  totals: [
    { dimensions: ['status'], rows: [
      { status: 'Open', amount: 150, amount__compare: 160 },
      { status: 'Done', amount: 200, amount__compare: 200 },
    ] },
    { dimensions: ['priority'], rows: [
      { priority: 'High', amount: 320, amount__compare: 300 },
      { priority: 'Low', amount: 30, amount__compare: 60 },
    ] },
    { dimensions: [], rows: [{ amount: 350, amount__compare: 360 }] },
  ],
};

const pivotWidget = (extra: Record<string, unknown> = {}) => ({
  type: 'pivot', dataset: 'deals', dimensions: ['status', 'priority'], values: ['amount'],
  filter: { ...Q2 }, title: 'Deals',
  ...extra,
});

/** The row whose first cell reads `label`, as a live element. */
const rowOf = (matrix: HTMLElement, label: string) =>
  within(matrix).getByText(label).closest('tr') as HTMLElement;
const cellsOf = (row: HTMLElement) => [...row.querySelectorAll('td')] as HTMLElement[];

describe('DatasetWidget — the cross-tab’s in-cell comparison (#3614)', () => {
  it('stacks the comparison value + delta under each cross-tab cell', async () => {
    const src = makeSource(async () => comparedPivotResult);
    render(<DatasetWidget widget={pivotWidget({ compareTo: { kind: 'previousYear' } })} dataSource={src} />);
    const m = await screen.findByTestId('dataset-matrix');

    // Columns are still bucket × measure — the ruling's whole point. Two
    // buckets (High, Low) + one Total column, no third header level.
    expect(within(m).getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['Status', 'High', 'Low', 'Total']);

    const cells = cellsOf(rowOf(m, 'Open'));
    const rising = within(cells[1]).getByTestId('matrix-cell-compare');
    // The current value stays the cell's own top line; the comparison is a
    // separate node under it, NOT concatenated into the value.
    expect(cells[1].textContent?.replace(rising.textContent ?? '', '')).toBe('$120');
    // The comparison carries the base measure's format ($0,0) — it is the same
    // measure over an earlier window, so "$100", never a bare 100.
    expect(rising).toHaveTextContent('$100');
    expect(rising).toHaveTextContent('20%');
    expect(rising).toHaveAttribute('data-direction', 'up');
    // The window is named once per table (caption), and on the stack itself for
    // hover — the cross-tab has no per-window column header to qualify.
    expect(rising.getAttribute('title')).toMatch(/vs previous year/i);
    expect(within(m).getByTestId('matrix-compare-caption').textContent).toMatch(/vs previous year/i);

    // A fall and a flat cell — same delta helper as the KPI path, so the sign
    // and rounding come from one place.
    const falling = within(cells[2]).getByTestId('matrix-cell-compare');
    expect(falling).toHaveTextContent('$60');
    expect(falling).toHaveTextContent('50%');
    expect(falling).toHaveAttribute('data-direction', 'down');

    const doneCells = cellsOf(rowOf(m, 'Done'));
    expect(within(doneCells[1]).getByTestId('matrix-cell-compare')).toHaveAttribute('data-direction', 'neutral');
    // Done/Low has no row: an empty cell gains no comparison out of nowhere.
    expect(doneCells[2].textContent).toBe('—');
    expect(within(doneCells[2]).queryByTestId('matrix-cell-compare')).not.toBeInTheDocument();
  });

  it('stacks the comparison in the row, column and grand subtotals too', async () => {
    const src = makeSource(async () => comparedPivotResult);
    render(<DatasetWidget widget={pivotWidget({ compareTo: { kind: 'previousYear' } })} dataSource={src} />);
    const m = await screen.findByTestId('dataset-matrix');

    // Row subtotals (Open 150 vs 160 → down 6%, Done 200 vs 200 → flat).
    const rowTotals = within(m).getAllByTestId('matrix-row-total');
    expect(rowTotals.map((t) => within(t).getByTestId('matrix-cell-compare').textContent))
      .toEqual(['$1606%', '$2000%']);
    expect(within(rowTotals[0]).getByTestId('matrix-cell-compare')).toHaveAttribute('data-direction', 'down');

    // Column subtotals live in the Total row, before the grand total.
    const totalRow = within(m).getByTestId('matrix-total-row');
    const colTotals = cellsOf(totalRow).slice(1, 3);
    expect(colTotals.map((t) => within(t).getByTestId('matrix-cell-compare').textContent))
      .toEqual(['$3007%', '$6050%']);

    // Grand total (350 vs 360 → down 3%).
    const grand = within(m).getByTestId('matrix-grand-total');
    expect(grand.textContent).toContain('$350');
    const grandCompare = within(grand).getByTestId('matrix-cell-compare');
    expect(grandCompare).toHaveTextContent('$360');
    expect(grandCompare).toHaveTextContent('3%');
    expect(grandCompare).toHaveAttribute('data-direction', 'down');
  });

  // ── Regression pins: nothing appears where no comparison exists ───────────
  it('renders a pivot WITHOUT compareTo exactly as before', async () => {
    const src = makeSource(async () => ({
      rows: [
        { status: 'Open', priority: 'High', amount: 120 },
        { status: 'Done', priority: 'High', amount: 200 },
      ],
      fields: PIVOT_FIELDS.filter((f) => f.name !== 'amount__compare'),
      totals: [
        { dimensions: ['status'], rows: [{ status: 'Open', amount: 120 }, { status: 'Done', amount: 200 }] },
        { dimensions: ['priority'], rows: [{ priority: 'High', amount: 320 }] },
        { dimensions: [], rows: [{ amount: 320 }] },
      ],
    }));
    render(<DatasetWidget widget={pivotWidget()} dataSource={src} />);
    const m = await screen.findByTestId('dataset-matrix');
    expect(cellsOf(rowOf(m, 'Open')).map((c) => c.textContent)).toEqual(['Open', '$120', '$120']);
    expect(cellsOf(within(m).getByTestId('matrix-total-row')).map((c) => c.textContent))
      .toEqual(['Total', '$320', '$320']);
    expect(within(m).queryAllByTestId('matrix-cell-compare')).toHaveLength(0);
    expect(within(m).queryByTestId('matrix-compare-caption')).not.toBeInTheDocument();
  });

  it('stacks nothing when compareTo is set but the executor attached no comparison', async () => {
    const src = makeSource(async () => ({
      rows: [{ status: 'Open', priority: 'High', amount: 120 }],
      fields: PIVOT_FIELDS.filter((f) => f.name !== 'amount__compare'),
    }));
    render(<DatasetWidget widget={pivotWidget({ compareTo: { kind: 'previousYear' } })} dataSource={src} />);
    const m = await screen.findByTestId('dataset-matrix');
    expect(within(m).getByText('$120')).toBeInTheDocument();
    expect(within(m).queryAllByTestId('matrix-cell-compare')).toHaveLength(0);
    expect(within(m).queryByTestId('matrix-compare-caption')).not.toBeInTheDocument();
  });

  it('stacks nothing for __compare columns the widget never asked to compare', async () => {
    // Detection is data-driven but still gated on `compareTo` (the same gate the
    // KPI / flat-table / chart paths use): a stray `<measure>__compare` column
    // in the result is not a comparison this widget asked for, and rendering it
    // would put an unexplained second number in every cell.
    const src = makeSource(async () => comparedPivotResult);
    render(<DatasetWidget widget={pivotWidget()} dataSource={src} />);
    const m = await screen.findByTestId('dataset-matrix');
    expect(within(m).queryAllByTestId('matrix-cell-compare')).toHaveLength(0);
    expect(within(m).queryByTestId('matrix-compare-caption')).not.toBeInTheDocument();
  });
});

/**
 * objectstack#45811 — a day the earlier window does not have (29 to 31 March
 * against February) is answered `null`: no figure, never a 0.
 */
describe('DatasetWidget — a compared value the earlier window does not have (objectstack#45811)', () => {
  const byDay = async () => ({
    rows: [
      { day: '2026-03-28', revenue: 10, revenue__compare: 8 },
      { day: '2026-03-29', revenue: 12, revenue__compare: null },
    ],
    fields: [
      { name: 'day', type: 'time', label: 'Day' },
      { name: 'revenue', type: 'number', label: 'Revenue', format: '0,0' },
    ],
  });
  const march = { day: { $gte: '2026-03-01', $lte: '2026-03-31' } };

  it('the chart is handed no value for that day', async () => {
    const src = makeSource(byDay);
    render(
      <DatasetWidget
        widget={{ type: 'line', dataset: 'sales', dimensions: ['day'], values: ['revenue'], filter: march, compareTo: { kind: 'previousPeriod' } }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(lastChartSchema?.data).toHaveLength(2));
    expect(lastChartSchema.series[1].label).toBe('Revenue · vs previous month');
    expect(lastChartSchema.data[1].revenue__compare).toBeNull();
  });

  it('the table cell shows the empty mark, not 0', async () => {
    const src = makeSource(byDay);
    render(
      <DatasetWidget
        widget={{ type: 'table', dataset: 'sales', dimensions: ['day'], values: ['revenue'], filter: march, compareTo: { kind: 'previousPeriod' } }}
        dataSource={src}
      />,
    );
    await screen.findByTestId('dataset-compare-column');
    const cells = [...document.querySelectorAll('tbody tr:last-child td')].map((td) => td.textContent);
    expect(cells.slice(1)).toEqual(['12', '—']);
  });
});
