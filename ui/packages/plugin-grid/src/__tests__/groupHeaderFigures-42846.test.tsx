/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a group header writes a figure as the column's footer
 * writes the same calculation over the same rows. It printed the bare number
 * and the function's English name: "avg: 50" over cells reading 45% and 55%,
 * "sum: 200000" over US$200,000.00.
 *
 * Each figure is asked of the footer (`useColumnSummary` over the group's own
 * rows) and compared, on both ways a grid groups: rows it holds whole, and a
 * server that answers the header query.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, renderHook, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { GroupRow } from '../GroupRow';
import { useColumnSummary } from '../useColumnSummary';
import type { AggregationType, GroupAggregationConfig } from '../useGroupedData';
import { ActionProvider } from '@object-ui/react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';

beforeAll(() => {
  registerAllFields();
});

afterEach(() => cleanup());

type Source = 'client' | 'server';
type Row = Record<string, unknown>;

const FIELDS: Record<string, Record<string, unknown>> = {
  name: { type: 'text', label: 'Name' },
  stage: { type: 'text', label: 'Stage' },
  code: { type: 'text', label: 'Currency' },
  done: { type: 'progress', label: 'Done' },
  margin: { type: 'percent', label: 'Margin', scale: 1 },
  budget: { type: 'currency', label: 'Budget', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
  cost: { type: 'currency', label: 'Cost' },
  amount: { type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
  weight: { type: 'number', label: 'Weight', scale: 2 },
  ratio: { type: 'number', label: 'Ratio' },
  start: { type: 'date', label: 'Start' },
};

const ROWS: Row[] = [
  { id: 'r1', name: 'Build', stage: 'open', code: 'USD', done: 45, margin: 0.125, budget: 150000, cost: 10.5, amount: 100, weight: 1.5, ratio: 0.1, start: '2026-03-04' },
  { id: 'r2', name: 'Ingest', stage: 'open', code: 'EUR', done: 55, margin: 0.25, budget: 50000.5, cost: 2000, amount: 70, weight: 1200, ratio: 0.2, start: '2026-01-02' },
  { id: 'r3', name: 'Audit', stage: 'open', code: 'EUR', done: null, margin: null, budget: null, cost: null, amount: 5.5, weight: null, ratio: null, start: null },
  { id: 'r4', name: 'Later', stage: 'void', code: null, done: null, margin: null, budget: null, cost: null, amount: null, weight: null, ratio: null, start: null },
];

type Agg = { function: string; field?: string; alias: string };

/** One aggregate as SQL answers it: empty cells are no value, and over none it is `null`. */
function aggregateOf(rows: Row[], { function: fn, field }: Agg): unknown {
  if (!field) return rows.length;
  const values = rows.map((r) => r[field]).filter((v) => v !== null && v !== undefined);
  if (fn === 'count') return values.length;
  if (fn === 'count_distinct') return new Set(values).size;
  if (values.length === 0) return null;
  if (fn === 'min' || fn === 'max') {
    const sorted = [...values].sort((a, b) => (typeof a === 'number' ? a - (b as number) : String(a).localeCompare(String(b))));
    return fn === 'min' ? sorted[0] : sorted[sorted.length - 1];
  }
  const sum = (values as number[]).reduce((a, b) => a + b, 0);
  return fn === 'sum' ? sum : sum / values.length;
}

function dataSource(source: Source) {
  const matches = (row: Row, cond: unknown): boolean => Object.entries((cond ?? {}) as Row).every(([key, value]) => {
    if (key === '$and') return (value as unknown[]).every((c) => matches(row, c));
    if (value && typeof value === 'object') {
      const op = value as Row;
      return '$null' in op ? (row[key] == null) === op.$null : row[key] === op.$eq;
    }
    return row[key] === value;
  });
  return {
    ...(source === 'server' ? {
      queryGroupHeaders: vi.fn(async (_object: string, query: { groupBy?: string[]; aggregations?: Agg[] }) => {
        const groupBy = query.groupBy ?? [];
        const buckets = new Map<string, Row[]>();
        for (const row of ROWS) {
          const key = JSON.stringify(groupBy.map((f) => row[f] ?? null));
          buckets.set(key, [...(buckets.get(key) ?? []), row]);
        }
        return [...buckets].map(([key, rows]) => ({
          ...Object.fromEntries(groupBy.map((f, i) => [f, (JSON.parse(key) as unknown[])[i]])),
          ...Object.fromEntries((query.aggregations ?? []).map((node) => [node.alias, aggregateOf(rows, node)])),
        }));
      }),
    } : {}),
    find: vi.fn(async (_object: string, params: Row) => {
      const rows = ROWS.filter((r) => matches(r, params.$filter));
      return { data: rows, total: rows.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => ({ name: 'job', fields: FIELDS })),
  };
}

const providers = (language: string, locale: string) => function Providers({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ currency: 'GBP', locale }}>{children}</LocalizationProvider>
    </I18nProvider>
  );
};

interface Draw { language?: string; locale?: string; grouping?: string[]; columns?: unknown[] }

function renderGrouped(source: Source, aggregations: GroupAggregationConfig[], draw: Draw = {}) {
  const Providers = providers(draw.language ?? 'en', draw.locale ?? 'en-US');
  return render(
    <Providers>
      <ActionProvider>
        <ObjectGrid
          schema={{
            type: 'object-grid',
            objectName: 'job',
            columns: draw.columns ?? ['name'],
            grouping: { fields: (draw.grouping ?? ['stage']).map((field) => ({ field })) },
            aggregations,
            pagination: { pageSize: 50 },
            ...(source === 'client' ? { data: { provider: 'value', items: ROWS } } : {}),
          } as never}
          dataSource={dataSource(source) as never}
        />
      </ActionProvider>
    </Providers>,
  );
}

function chipsOf(key: string): string[] {
  return Array.from(document.querySelectorAll(`[data-testid="group-row-${key}"] .group-aggregations > span`))
    .map((chip) => chip.textContent ?? '');
}

/** What the footer writes for `type` over `field`, had it `rows` alone. */
function footerOf(rows: Row[], field: string, type: string, draw: Draw = {}): string | undefined {
  const { result, unmount } = renderHook(
    () => useColumnSummary([{ field, summary: type }] as never, rows, FIELDS as never),
    { wrapper: providers(draw.language ?? 'en', draw.locale ?? 'en-US') },
  );
  const label = result.current.summaries.get(field)?.label;
  unmount();
  return label;
}

const OPEN = ROWS.filter((r) => r.stage === 'open');
const TYPES: AggregationType[] = ['sum', 'avg', 'min', 'max', 'count', 'count_distinct'];
const FOOTER_TYPE = (type: AggregationType) => (type === 'count_distinct' ? 'count_unique' : type);

describe.each<Source>(['client', 'server'])('a %s-grouped header reads as the footer does (objectstack#42846)', (source) => {
  it.each(['done', 'margin', 'budget', 'cost', 'weight'])('every figure over `%s`', async (field) => {
    renderGrouped(source, TYPES.map((type) => ({ field, type })));
    const expected = TYPES.map((type) => footerOf(OPEN, field, FOOTER_TYPE(type)));
    await waitFor(() => expect(chipsOf('0:open')).toEqual(expected));
  });

  it('spells the figures out: a percent, the field\'s own money, the tenant\'s money', async () => {
    renderGrouped(source, [
      { field: 'done', type: 'avg' },
      { field: 'margin', type: 'max' },
      { field: 'budget', type: 'sum' },
      { field: 'cost', type: 'sum' },
      { field: 'budget', type: 'count' },
      { field: 'budget', type: 'count_distinct' },
    ]);
    await waitFor(() => expect(chipsOf('0:open')).toEqual([
      'Avg: 50%', 'Max: 25.0%', 'Sum: $200,000.50', 'Sum: £2,010.50', 'Count: 3', 'Unique: 2',
    ]));
  });

  it('takes the reader\'s language and number format', async () => {
    const draw = { language: 'zh', locale: 'de-DE' };
    // Asked before the wait: each answer mounts and unmounts a tree, which a
    // wait would take for a change and ask again, without end.
    const expected = [
      footerOf(OPEN, 'done', 'avg', draw),
      footerOf(OPEN, 'budget', 'sum', draw),
      footerOf(OPEN, 'start', 'min', draw),
    ];
    renderGrouped(source, [
      { field: 'done', type: 'avg' },
      { field: 'budget', type: 'sum' },
      { field: 'start', type: 'min' },
    ], draw);
    await waitFor(() => expect(chipsOf('0:open')).toEqual(expected));
    expect(chipsOf('0:open')[1]).toContain('合计');
    expect(chipsOf('0:open')[1]).toContain('200.000,50');
    expect(chipsOf('0:open')[2]).toContain('最早');
  });

  it('a `number` that declares no width keeps the decimals its values have', async () => {
    renderGrouped(source, [{ field: 'ratio', type: 'sum' }, { field: 'ratio', type: 'max' }]);
    const expected = [footerOf(OPEN, 'ratio', 'sum'), footerOf(OPEN, 'ratio', 'max')];
    expect(expected).toEqual(['Sum: 0.3', 'Max: 0.2']);
    await waitFor(() => expect(chipsOf('0:open')).toEqual(expected));
  });

  it('a group with no value draws a dash, never a zero in the column\'s unit', async () => {
    renderGrouped(source, [
      { field: 'done', type: 'avg' },
      { field: 'budget', type: 'min' },
      { field: 'start', type: 'max' },
      { field: 'done', type: 'count_distinct' },
    ]);
    await waitFor(() => expect(chipsOf('0:void')).toEqual(['Avg: \u2014', 'Min: \u2014', 'Latest: \u2014', 'Unique: 0']));
  });

  it('nested groups: an amount in many currencies is summed in each currency\'s own group, in that currency', async () => {
    renderGrouped(source, [{ field: 'amount', type: 'sum' }, { field: 'done', type: 'max' }], { grouping: ['stage', 'code'] });
    await waitFor(() => expect(chipsOf('0:open__1:EUR')).toEqual(['Sum: €75.50', 'Max: 55%']));
    expect(chipsOf('0:open__1:USD')).toEqual(['Sum: $100.00', 'Max: 45%']);
    expect(chipsOf('0:open')).toEqual(['Max: 55%']);
    expect(chipsOf('0:void__1:')).toEqual(['Sum: \u2014', 'Max: \u2014']);
  });

  it('the authored column\'s `type` outranks the field\'s, as in the footer', async () => {
    renderGrouped(source, [{ field: 'weight', type: 'max' }], { columns: [{ field: 'name' }, { field: 'weight', type: 'currency' }] });
    await waitFor(() => expect(chipsOf('0:open')).toEqual(['Max: £1,200.00']));
  });
});

describe('a `GroupRow` a host draws itself', () => {
  it('writes the footer\'s word beside the number it was given', () => {
    const Providers = providers('zh', 'en-US');
    render(
      <Providers>
        <GroupRow
          groupKey="k"
          label="Open"
          count={2}
          collapsed={false}
          aggregations={[{ field: 'a', type: 'sum', value: 3 }, { field: 'a', type: 'count_distinct', value: 2 }, { field: 'a', type: 'avg', value: null }]}
          onToggle={() => {}}
        />
      </Providers>,
    );
    const chips = chipsOf('k');
    expect(chips).toEqual([
      expect.stringMatching(/^合计.*3$/u),
      expect.stringMatching(/^去重.*2$/u),
      expect.stringMatching(/^平均值.*\u2014$/u),
    ]);
  });
});
