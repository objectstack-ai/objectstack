/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the words the dashboard's widgets draw themselves read
 * the bundle: a tile's loading line, a failed read that gave no message, the
 * pivot's refusal and its accessible names, and a drill drawer's title.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { MetricCard } from '../MetricCard';
import { MetricWidget } from '../MetricWidget';
import { ObjectDataTable } from '../ObjectDataTable';
import { ObjectMetricWidget } from '../ObjectMetricWidget';
import { ObjectPivotTable } from '../ObjectPivotTable';
import { PivotTable } from '../PivotTable';

const inLanguage = (language: string, children: React.ReactElement) =>
  render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      {children}
    </I18nProvider>,
  );

/** Throws a value that carries no message, so the widget has to speak for itself. */
const refusing = {
  find: async () => { throw 'refused'; },
  aggregate: async () => { throw 'refused'; },
  getObjectSchema: async () => ({ name: 'deal', fields: {} }),
} as never;

const pivot = { type: 'pivot' as const, rowField: 'stage', columnField: 'region', valueField: 'amount' };
const rows = [
  { stage: 'won', region: 'emea', amount: 10 },
  { stage: 'won', region: '', amount: 5 },
];

const WORDS = {
  de: {
    loading: 'Wird geladen…', data: 'Daten konnten nicht geladen werden', metric: 'Kennzahl konnte nicht geladen werden',
    noSource: 'Keine Datenquelle verfügbar für “deal”', details: 'Details',
    unsupported: 'Aggregation „count_distinct“ wird nicht unterstützt: Diese Pivot-Tabelle verwendet sum, count, avg, min, max.',
    header: 'Details zu region: emea', emptyHeader: 'Details zu region: (leer)', cell: 'Details zu stage=won, region=(leer)',
    emptyTitle: 'region: (leer)',
  },
  zh: {
    loading: '加载中…', data: '数据加载失败', metric: '指标加载失败',
    noSource: '没有可用的数据源： “deal”', details: '明细',
    unsupported: '不支持聚合方式“count_distinct”，此透视表可使用：sum, count, avg, min, max。',
    header: '查看明细，region：emea', emptyHeader: '查看明细，region：(空)', cell: '查看明细，stage=won，region=(空)',
    emptyTitle: 'region: (空)',
  },
  en: {
    loading: 'Loading…', data: 'Failed to load data', metric: 'Failed to load metric',
    noSource: 'No data source available for “deal”', details: 'Details',
    unsupported: 'Unsupported aggregation “count_distinct” — this pivot table renders sum, count, avg, min, max.',
    header: 'Drill into region: emea', emptyHeader: 'Drill into region: (empty)', cell: 'Drill into stage=won, region=(empty)',
    emptyTitle: 'region: (empty)',
  },
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(cleanup);

describe.each(Object.entries(WORDS))('dashboard widget words in %s (objectstack#44828)', (language, w) => {
  it('the loading line of a metric, in each of its faces', () => {
    inLanguage(language, <><MetricCard title="A" value="1" loading /><MetricWidget label="B" value="1" loading /></>);
    expect(screen.getAllByText(w.loading)).toHaveLength(2);
  });

  it('a read that failed without a message', async () => {
    inLanguage(
      language,
      <>
        <ObjectDataTable schema={{ type: 'object-data-table', objectName: 'deal' } as never} dataSource={refusing} />
        <ObjectPivotTable schema={{ ...pivot, type: 'object-pivot', objectName: 'deal' } as never} dataSource={refusing} />
        <ObjectMetricWidget objectName="deal" label="Deals" aggregate={{ field: 'amount', function: 'sum' } as never} dataSource={refusing} />
      </>,
    );
    await waitFor(() => expect(screen.getAllByText(w.data)).toHaveLength(2));
    expect(await screen.findByText(w.metric)).toBeInTheDocument();
  });

  it('a pivot that has no source to read', () => {
    inLanguage(language, <ObjectPivotTable schema={{ ...pivot, type: 'object-pivot', objectName: 'deal' } as never} />);
    expect(screen.getByText(w.noSource)).toBeInTheDocument();
  });

  it('the refusal of an aggregation the pivot does not compute', () => {
    inLanguage(language, <PivotTable schema={{ ...pivot, aggregation: 'count_distinct', data: rows } as never} />);
    expect(screen.getByRole('alert')).toHaveTextContent(w.unsupported);
  });

  it('the accessible names of a pivot that drills', () => {
    inLanguage(language, <PivotTable schema={{ ...pivot, data: rows }} onDrillDown={() => {}} />);
    expect(screen.getByRole('button', { name: w.header })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: w.emptyHeader })).toHaveAttribute('title', w.emptyTitle);
    expect(screen.getByRole('button', { name: w.cell })).toBeInTheDocument();
  });

  it('the drill drawer of a pivot nothing titles', async () => {
    const dataSource = { find: async () => rows, getObjectSchema: async () => ({ name: 'deal', fields: {} }) } as never;
    inLanguage(
      language,
      <ObjectPivotTable
        schema={{ ...pivot, type: 'object-pivot', objectName: 'deal', showRowTotals: true, showColumnTotals: true, drillDown: { enabled: true } } as never}
        dataSource={dataSource}
      />,
    );
    // The grand total: no row or column value names the drawer it opens.
    const totals = await screen.findAllByRole('button', { name: '15' });
    fireEvent.click(totals[totals.length - 1]);
    expect(await screen.findByRole('dialog', { name: w.details })).toBeInTheDocument();
  });
});
