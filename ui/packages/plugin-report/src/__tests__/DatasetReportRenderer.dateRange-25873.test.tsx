/**
 * The report page reads `dateRange` (objectstack-ai/objectstack#25873, ruling
 * 6408567749 letter B; the spec half is #26548).
 *
 * The renderer contract is the TSDoc on `ReportSchema.dateRange`: the active
 * window rides every dataset query of the report as ONE
 * `selection.timeDimensions` entry, `{ dimension, dateRange }`, with no
 * `granularity`; a preset goes on the wire by name, a custom pick as
 * `[start, end]`; an omitted `dimension` is the dataset's one `type: 'date'`
 * dimension. A report without `dateRange` posts exactly what it posted before.
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

// Radix Select opens on pointer events the DOM environment does not implement;
// the shim `DashboardFilterBar.options.test.tsx` uses.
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

afterEach(cleanup);

function makeSource() {
  const selections: any[] = [];
  return {
    selections,
    queryDataset: vi.fn(async (_dataset: string, selection: unknown) => {
      selections.push(selection);
      return { rows: [{ stage: 'Won', amount: 10 }] };
    }),
  };
}

/** An `apiFetch` serving one dataset definition; records every URL. */
function makeApiFetch(dimensions: Array<{ name: string; type?: string; field?: string }>) {
  const urls: string[] = [];
  const apiFetch = vi.fn(async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    if (url !== '/api/v1/meta/dataset/opportunity_metrics') {
      return new Response('{}', { status: 404 });
    }
    return new Response(JSON.stringify({ item: { name: 'opportunity_metrics', dimensions } }), { status: 200 });
  });
  return { apiFetch, urls };
}

const BASE = {
  name: 'pipeline',
  type: 'summary',
  dataset: 'opportunity_metrics',
  rows: ['stage'],
  values: ['amount'],
};

function renderReport(report: Record<string, unknown>, src: ReturnType<typeof makeSource>, apiFetch?: any) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch}>
        <DatasetReportRenderer report={report} dataSource={src} />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Date range' });

describe('DatasetReportRenderer reads dateRange (objectstack-ai/objectstack#25873)', () => {
  it('posts one timeDimensions window from defaultRange, on every query, and draws the chip', async () => {
    const src = makeSource();
    renderReport(
      {
        ...BASE,
        chart: { type: 'bar', xAxis: 'stage', yAxis: 'amount' },
        dateRange: { dimension: 'close_date', defaultRange: 'last_30_days' },
      },
      src,
    );
    await waitFor(() => expect(screen.getByText('Won')).toBeInTheDocument());
    expect(trigger()).toHaveTextContent('Last 30 days');
    // The table and the embedded chart both query: each carries the window.
    expect(src.selections.length).toBeGreaterThanOrEqual(2);
    for (const selection of src.selections) {
      expect(selection.timeDimensions).toEqual([{ dimension: 'close_date', dateRange: 'last_30_days' }]);
    }
  });

  it('re-queries with the new window when the chip changes', async () => {
    const src = makeSource();
    renderReport({ ...BASE, dateRange: { dimension: 'close_date', defaultRange: 'last_30_days' } }, src);
    await waitFor(() => expect(src.selections).toHaveLength(1));

    fireEvent.pointerDown(trigger(), { button: 0 });
    fireEvent.click(await screen.findByRole('option', { name: 'This quarter' }));

    await waitFor(() => expect(src.selections).toHaveLength(2));
    expect(src.selections[1].timeDimensions).toEqual([{ dimension: 'close_date', dateRange: 'this_quarter' }]);
    expect(trigger()).toHaveTextContent('This quarter');

    // All time states no window at all.
    fireEvent.pointerDown(trigger(), { button: 0 });
    fireEvent.click(await screen.findByRole('option', { name: 'All time' }));
    await waitFor(() => expect(src.selections).toHaveLength(3));
    expect(src.selections[2]).not.toHaveProperty('timeDimensions');
  });

  it('a custom pick posts [start, end] once both ends are named', async () => {
    const src = makeSource();
    // Between the two picks one end is set, and that reads the definition.
    const { apiFetch } = makeApiFetch([{ name: 'close_date', type: 'date', field: 'close_date' }]);
    renderReport({ ...BASE, dateRange: { dimension: 'close_date', defaultRange: 'last_7_days' } }, src, apiFetch);
    await waitFor(() => expect(src.selections).toHaveLength(1));

    fireEvent.pointerDown(trigger(), { button: 0 });
    fireEvent.click(await screen.findByRole('option', { name: 'Custom…' }));
    await waitFor(() => expect(src.selections).toHaveLength(2));
    // `custom` with no ends is the spec's "open the picker, no window".
    expect(src.selections[1]).not.toHaveProperty('timeDimensions');

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    await waitFor(() => expect(src.selections).toHaveLength(3));
    expect(src.selections[2].timeDimensions).toEqual([
      { dimension: 'close_date', dateRange: ['2026-01-01', '2026-03-31'] },
    ]);
  });

  it('allowCustomRange: false offers no custom pick', async () => {
    const src = makeSource();
    renderReport({ ...BASE, dateRange: { dimension: 'close_date', defaultRange: 'this_year', allowCustomRange: false } }, src);
    await waitFor(() => expect(src.selections).toHaveLength(1));
    fireEvent.pointerDown(trigger(), { button: 0 });
    expect(await screen.findByRole('option', { name: 'This year' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Custom…' })).toBeNull();
  });

  it('an omitted defaultRange opens on the spec default, this_month', async () => {
    const src = makeSource();
    renderReport({ ...BASE, dateRange: { dimension: 'close_date' } }, src);
    await waitFor(() => expect(src.selections).toHaveLength(1));
    expect(src.selections[0].timeDimensions).toEqual([{ dimension: 'close_date', dateRange: 'this_month' }]);
  });

  it('an omitted dimension is the dataset\'s one date dimension, read before any query', async () => {
    const src = makeSource();
    const { apiFetch, urls } = makeApiFetch([
      { name: 'stage', type: 'string' },
      { name: 'close_date', type: 'date' },
    ]);
    renderReport({ ...BASE, dateRange: { defaultRange: 'last_90_days' } }, src, apiFetch);
    await waitFor(() => expect(src.selections).toHaveLength(1));
    expect(urls).toEqual(['/api/v1/meta/dataset/opportunity_metrics']);
    expect(src.selections[0].timeDimensions).toEqual([{ dimension: 'close_date', dateRange: 'last_90_days' }]);
  });

  it('an omitted dimension over a dataset with two date dimensions draws the error and queries nothing', async () => {
    const src = makeSource();
    const { apiFetch } = makeApiFetch([
      { name: 'close_date', type: 'date' },
      { name: 'created_date', type: 'date' },
    ]);
    renderReport({ ...BASE, dateRange: { defaultRange: 'last_90_days' } }, src, apiFetch);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('close_date, created_date');
    expect(src.queryDataset).not.toHaveBeenCalled();
  });

  it('CONTROL: a report without dateRange draws no chip, reads no dataset definition and posts no timeDimensions', async () => {
    const src = makeSource();
    const { apiFetch } = makeApiFetch([{ name: 'close_date', type: 'date' }]);
    renderReport({ ...BASE }, src, apiFetch);
    await waitFor(() => expect(screen.getByText('Won')).toBeInTheDocument());
    expect(screen.queryByTestId('report-date-range')).toBeNull();
    expect(apiFetch).not.toHaveBeenCalled();
    expect(src.selections).toHaveLength(1);
    expect(src.selections[0]).not.toHaveProperty('timeDimensions');
  });
});

/*
 * ADR-0150 D3 — the omitted-dimension read of the dataset definition is made
 * as the report's reader (`?callerPackage=` = the report's served package), so
 * it reads the dataset the report's queries resolve. A refusal is the read's
 * error state, never retried bare.
 */
describe('DatasetReportRenderer reads the date dimension as the report\'s reader (ADR-0150 D3)', () => {
  /** The server's answers: the D3 resolution for `com.acme.app` (its dependency's dataset), else another holder's. */
  function makeResolvingApiFetch({ refuse = false } = {}) {
    const urls: string[] = [];
    const apiFetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      if (url === '/api/v1/meta/dataset/opportunity_metrics?callerPackage=com.acme.app') {
        if (refuse) {
          return new Response(JSON.stringify({ success: false, error: { code: 'RESOURCE_CONFLICT', message: 'held by 2 packages in the closure' } }), { status: 409 });
        }
        return new Response(JSON.stringify({ item: { name: 'opportunity_metrics', dimensions: [{ name: 'won_on', type: 'date' }] } }), { status: 200 });
      }
      if (url === '/api/v1/meta/dataset/opportunity_metrics') {
        return new Response(JSON.stringify({ item: { name: 'opportunity_metrics', dimensions: [{ name: 'bare_date', type: 'date' }] } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });
    return { apiFetch, urls };
  }

  it('a package report reads the definition with its package as the caller, and windows on that dataset\'s date dimension', async () => {
    const src = makeSource();
    const { apiFetch, urls } = makeResolvingApiFetch();
    renderReport({ ...BASE, _packageId: 'com.acme.app', dateRange: { defaultRange: 'last_90_days' } }, src, apiFetch);
    await waitFor(() => expect(src.selections).toHaveLength(1));
    expect(urls).toEqual(['/api/v1/meta/dataset/opportunity_metrics?callerPackage=com.acme.app']);
    expect(src.selections[0].timeDimensions).toEqual([{ dimension: 'won_on', dateRange: 'last_90_days' }]);
  });

  it('a 409 for the reader is the read\'s error state: no bare retry, no query', async () => {
    const src = makeSource();
    const { apiFetch, urls } = makeResolvingApiFetch({ refuse: true });
    renderReport({ ...BASE, _packageId: 'com.acme.app', dateRange: { defaultRange: 'last_90_days' } }, src, apiFetch);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('HTTP 409');
    expect(urls).toEqual(['/api/v1/meta/dataset/opportunity_metrics?callerPackage=com.acme.app']);
    expect(src.queryDataset).not.toHaveBeenCalled();
  });

  it('the caller package is part of the read: the same report served from another package re-reads, and never windows on the first one\'s dimension', async () => {
    const sent: Array<{ caller: unknown; timeDimensions: unknown }> = [];
    const src = {
      queryDataset: vi.fn(async (_dataset: string, selection: any, options?: { callerPackage?: string }) => {
        sent.push({ caller: options?.callerPackage, timeDimensions: selection?.timeDimensions });
        return { rows: [{ stage: 'Won', amount: 10 }] };
      }),
    };
    const urls: string[] = [];
    const apiFetch = vi.fn(async (input: unknown) => {
      const url = String(input);
      urls.push(url);
      const dimension = url.endsWith('?callerPackage=com.acme.app') ? 'won_on'
        : url.endsWith('?callerPackage=com.acme.other') ? 'closed_on' : undefined;
      return dimension
        ? new Response(JSON.stringify({ item: { name: 'opportunity_metrics', dimensions: [{ name: dimension, type: 'date' }] } }), { status: 200 })
        : new Response('{}', { status: 404 });
    });
    const tree = (packageId: string) => {
      // The served decoration rides the report as data, the way `renderReport` hands it.
      const report: Record<string, unknown> = { ...BASE, _packageId: packageId, dateRange: { defaultRange: 'last_90_days' } };
      return (
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
          <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch}>
            <DatasetReportRenderer report={report} dataSource={src as any} />
          </SchemaRendererProvider>
        </I18nProvider>
      );
    };
    const { rerender } = render(tree('com.acme.app'));
    await waitFor(() => expect(sent).toHaveLength(1));
    rerender(tree('com.acme.other'));
    await waitFor(() => expect(sent.some((s) => s.caller === 'com.acme.other')).toBe(true));
    expect(urls).toEqual([
      '/api/v1/meta/dataset/opportunity_metrics?callerPackage=com.acme.app',
      '/api/v1/meta/dataset/opportunity_metrics?callerPackage=com.acme.other',
    ]);
    expect(sent.filter((s) => s.caller === 'com.acme.other').map((s) => s.timeDimensions))
      .toEqual([[{ dimension: 'closed_on', dateRange: 'last_90_days' }]]);
  });

  it.each([
    ['no _packageId', undefined],
    ['the package-less sentinel', 'sys_metadata'],
  ])('CONTROL: a report authored in the environment (%s) reads the definition with no caller', async (_label, packageId) => {
    const src = makeSource();
    const { apiFetch, urls } = makeResolvingApiFetch();
    renderReport({ ...BASE, ...(packageId ? { _packageId: packageId } : {}), dateRange: { defaultRange: 'last_90_days' } }, src, apiFetch);
    await waitFor(() => expect(src.selections).toHaveLength(1));
    expect(urls).toEqual(['/api/v1/meta/dataset/opportunity_metrics']);
    expect(src.selections[0].timeDimensions).toEqual([{ dimension: 'bare_date', dateRange: 'last_90_days' }]);
  });
});

/**
 * objectstack#36722 — `chart.showEmptyGroups` and a date axis. The executor
 * already answers every bucket of the report's period, the empty ones at 0
 * (`fillEmptyTimeBuckets`, pinned in service-analytics
 * `dataset-time-bucket-zero-fill.test.ts`), so the switch adds nothing there:
 * with it on or off the report posts the same window and plots the same
 * buckets. A date dimension declares no options, so the chart's fill never
 * runs on it.
 */
describe('a date axis over the report period is the same with chart.showEmptyGroups on or off (objectstack#36722)', () => {
  // The answer as the executor gives it for a three-month window with an
  // empty middle month: the bucket is there, at 0.
  const MONTHS = [
    { close_date: '2026-09', amount: 4 },
    { close_date: '2026-10', amount: 0 },
    { close_date: '2026-11', amount: 7 },
  ];

  it('posts the same selection and plots the same buckets', async () => {
    const runs: Array<{ selections: unknown[]; data: unknown }> = [];
    for (const showEmptyGroups of [false, true]) {
      let data: unknown;
      ComponentRegistry.register('chart', (props: { schema: { data?: unknown } }) => {
        data = props.schema.data;
        return null;
      });
      const selections: unknown[] = [];
      const src = {
        selections,
        queryDataset: vi.fn(async (_dataset: string, selection: unknown) => {
          selections.push(selection);
          return {
            rows: MONTHS,
            fields: [{ name: 'close_date', type: 'date' }, { name: 'amount', type: 'number', aggregate: 'sum' }],
          };
        }),
      };
      const { apiFetch } = makeApiFetch([{ name: 'close_date', type: 'date' }]);
      const { unmount } = renderReport(
        {
          ...BASE,
          rows: ['close_date'],
          chart: { type: 'line', xAxis: 'close_date', yAxis: 'amount', ...(showEmptyGroups ? { showEmptyGroups } : {}) },
          dateRange: { dimension: 'close_date', defaultRange: 'last_90_days' },
        },
        src as unknown as ReturnType<typeof makeSource>,
        apiFetch,
      );
      await waitFor(() => expect(Array.isArray(data) && (data as unknown[]).length).toBe(3));
      runs.push({ selections: [...selections], data });
      unmount();
    }
    expect(runs[1].selections).toEqual(runs[0].selections);
    expect(runs[0].selections.every((s) => JSON.stringify((s as { timeDimensions?: unknown }).timeDimensions) === JSON.stringify([{ dimension: 'close_date', dateRange: 'last_90_days' }]))).toBe(true);
    expect(runs[1].data).toEqual(runs[0].data);
    expect(runs[1].data).toEqual(MONTHS);
  });
});

/**
 * objectstack#44212 — a custom period naming ONE end filters by that end. The
 * `dateRange` array is two bounds, so one end goes out as a filter on the
 * object field the date dimension reads, joined to the `runtimeFilter` of every
 * query, and the drill list composes the same filter.
 */
describe('a custom period naming one end filters by that end (objectstack#44212)', () => {
  /** The dimension reads a field of another name: the filter must name the FIELD. */
  const DIMENSIONS: Array<{ name: string; type?: string; field?: string }> = [
    { name: 'stage', type: 'string', field: 'stage' },
    { name: 'close_date', type: 'date', field: 'closed_on' },
  ];
  const DECLARED = { dimension: 'close_date', defaultRange: 'custom' };
  const CHART = { type: 'bar', xAxis: 'stage', yAxis: 'amount' };

  /** Answers like the server: a named object, raw grouped values, a month bucket range. */
  function makeDrillSource() {
    const selections: any[] = [];
    return {
      selections,
      queryDataset: vi.fn(async (_dataset: string, selection: any) => {
        selections.push(selection);
        const byMonth = (selection.dimensions as string[]).includes('close_date');
        return {
          rows: [{ stage: 'Won', close_date: '2026-03', amount: 10 }],
          fields: [{ name: 'stage', label: 'Stage' }, { name: 'close_date', label: 'Close' }, { name: 'amount', label: 'Amount', aggregate: 'sum' }],
          object: 'opportunity',
          dimensionFields: { stage: 'stage' },
          drillRawRows: [{ stage: 'won' }],
          ...(byMonth ? { drillRanges: [{ close_date: { field: 'closed_on', gte: '2026-03-01', lt: '2026-04-01' } }] } : {}),
          drillScopes: { amount: {} },
        };
      }),
    };
  }

  function renderPeriod(report: Record<string, unknown>, opts: { failRead?: boolean; dimensions?: typeof DIMENSIONS; onDrill?: (args: any) => void; language?: string } = {}) {
    ComponentRegistry.register('chart', () => null);
    const src = makeDrillSource();
    const served = makeApiFetch(opts.dimensions ?? DIMENSIONS);
    const apiFetch = opts.failRead
      ? vi.fn(async () => new Response('{}', { status: 503 }))
      : served.apiFetch;
    render(
      <I18nProvider config={{ defaultLanguage: opts.language ?? 'en', detectBrowserLanguage: false }}>
        <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch}>
          <DatasetReportRenderer report={{ ...BASE, ...report }} dataSource={src as any} onDrill={opts.onDrill} />
        </SchemaRendererProvider>
      </I18nProvider>,
    );
    return { src, apiFetch };
  }

  const setEnd = (label: 'From' | 'To' | '结束', value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it.each([
    ['only an end', 'To', { closed_on: { $lte: '2026-03-15' } }],
    ['only a start', 'From', { closed_on: { $gte: '2026-03-15' } }],
  ] as const)('%s: the table and the chart both carry it, on the field the dimension reads', async (_name, label, expected) => {
    const { src, apiFetch } = renderPeriod({ chart: CHART, dateRange: DECLARED });
    await waitFor(() => expect(src.selections).toHaveLength(2));
    for (const selection of src.selections) {
      expect(selection).not.toHaveProperty('timeDimensions');
      expect(selection).not.toHaveProperty('runtimeFilter');
    }
    // Neither end: nothing to read the field for.
    expect(apiFetch).not.toHaveBeenCalled();

    setEnd(label, '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(4));
    for (const selection of src.selections.slice(2)) {
      expect(selection.runtimeFilter).toEqual(expected);
      expect(selection).not.toHaveProperty('timeDimensions');
    }
    // The totals row is asked of the same, filtered query.
    expect(src.selections.slice(2).some((s) => s.totals)).toBe(true);
  });

  it('a dimension that reads no field: the report says so in the reader’s language (objectstack#42555)', async () => {
    renderPeriod({ dateRange: DECLARED }, { dimensions: [{ name: DECLARED.dimension, type: 'date' }] as never, language: 'zh' });
    setEnd('结束', '2026-03-15');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        `数据集“${BASE.dataset}”的日期维度“${DECLARED.dimension}”没有对应的字段，报表无法按这段时间筛选。`,
      ),
    );
  });

  it('both ends stay the timeDimensions window, with no filter', async () => {
    const { src } = renderPeriod({ dateRange: DECLARED });
    await waitFor(() => expect(src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(2));
    setEnd('From', '2026-03-01');
    await waitFor(() => expect(src.selections).toHaveLength(3));
    expect(src.selections[2].timeDimensions).toEqual([{ dimension: 'close_date', dateRange: ['2026-03-01', '2026-03-15'] }]);
    expect(src.selections[2]).not.toHaveProperty('runtimeFilter');
  });

  it('joins the report\'s own runtimeFilter, on a cross-tab and with the dimension left out', async () => {
    const { src } = renderPeriod({
      type: 'matrix',
      columns: ['close_date'],
      runtimeFilter: { region: 'emea' },
      dateRange: { defaultRange: 'custom' },
    });
    await waitFor(() => expect(src.selections).toHaveLength(1));
    expect(src.selections[0].runtimeFilter).toEqual({ region: 'emea' });
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(2));
    expect(src.selections[1].runtimeFilter).toEqual({ $and: [{ region: 'emea' }, { closed_on: { $lte: '2026-03-15' } }] });
  });

  it('a drill-down stays inside the end: an ungrouped date, and a month bucket the end cuts', async () => {
    const onDrill = vi.fn();
    const { src } = renderPeriod({ dateRange: DECLARED }, { onDrill });
    await waitFor(() => expect(src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(2));
    fireEvent.click(await screen.findByText('Won'));
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [{ closed_on: { $lte: '2026-03-15' } }, { stage: 'won' }] });
    cleanup();

    const onMonthDrill = vi.fn();
    const month = renderPeriod({ rows: ['close_date'], dateRange: DECLARED }, { onDrill: onMonthDrill });
    await waitFor(() => expect(month.src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(month.src.selections).toHaveLength(2));
    fireEvent.click(await screen.findByTestId('dataset-drill-row'));
    const { objectFilter } = onMonthDrill.mock.calls[0][0];
    expect(JSON.stringify(objectFilter)).toContain(JSON.stringify({ closed_on: { $lte: '2026-03-15' } }));
    expect(JSON.stringify(objectFilter)).toContain('"$lt":"2026-04-01"');
  });

  it('「Compare with previous period」 needs both ends', async () => {
    const { src } = renderPeriod({ chart: CHART, dateRange: DECLARED });
    await waitFor(() => expect(src.selections).toHaveLength(2));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(4));
    expect(screen.getByRole('switch')).toBeDisabled();
    setEnd('From', '2026-03-01');
    await waitFor(() => expect(src.selections).toHaveLength(6));
    expect(screen.getByRole('switch')).toBeEnabled();
  });

  // `created_at` is both a dimension here and another field of the object. The
  // server reads a `runtimeFilter` key as the object field first, so the
  // dimension's name would filter the wrong column.
  it('a dimension named like another field filters the field it reads', async () => {
    const onDrill = vi.fn();
    const { src } = renderPeriod(
      { dateRange: { dimension: 'created_at', defaultRange: 'custom' } },
      { onDrill, dimensions: [{ name: 'stage', type: 'string', field: 'stage' }, { name: 'created_at', type: 'date', field: 'posted_on' }] },
    );
    await waitFor(() => expect(src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(src.selections).toHaveLength(2));
    expect(src.selections[1].runtimeFilter).toEqual({ posted_on: { $lte: '2026-03-15' } });
    fireEvent.click(await screen.findByText('Won'));
    expect(JSON.stringify(onDrill.mock.calls[0][0].objectFilter)).not.toContain('created_at');
  });

  it.each([
    ['no such dimension', [{ name: 'stage', type: 'string', field: 'stage' }]],
    ['a dimension with no field', [{ name: 'close_date', type: 'date' }]],
  ])('%s in the definition: the error is drawn, never an unfiltered table', async (_name, dimensions) => {
    const { src } = renderPeriod({ dateRange: DECLARED }, { dimensions });
    await waitFor(() => expect(src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('close_date'));
    expect(screen.queryByText('Won')).toBeNull();
    expect(src.selections).toHaveLength(1);
  });

  it('a dataset definition that cannot be read says the period is not applied, and draws no numbers', async () => {
    const { src } = renderPeriod({ dateRange: DECLARED }, { failRead: true });
    await waitFor(() => expect(src.selections).toHaveLength(1));
    setEnd('To', '2026-03-15');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('HTTP 503'));
    expect(screen.queryByText('Won')).toBeNull();
    expect(src.selections).toHaveLength(1);
  });

  it('a period the server refuses, its first day after its last, shows the server\'s sentence instead of numbers (objectstack#47076)', async () => {
    const { src } = renderPeriod({ dateRange: DECLARED });
    await waitFor(() => expect(screen.getByText('Won')).toBeInTheDocument());
    const sentence = 'The date range is the wrong way round: it starts on 2026-12-31 and ends on 2026-12-01.';
    const answer = src.queryDataset.getMockImplementation()!;
    src.queryDataset.mockImplementation(async (dataset: string, selection: any) => {
      if (Array.isArray(selection?.timeDimensions?.[0]?.dateRange)) {
        throw Object.assign(new Error(sentence), { code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED', status: 400 });
      }
      return answer(dataset, selection);
    });
    setEnd('From', '2026-12-31');
    setEnd('To', '2026-12-01');
    await waitFor(() => expect(screen.getByText(sentence)).toBeInTheDocument());
    expect(screen.queryByText('Won')).toBeNull();
  });
});
