/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42607 — a chart whose data read fails shows a short localized
 * sentence, never the thrown error's developer text, and the full error stays
 * in the browser console.
 *
 * The error below is shaped like the one the card reports: a refused filter
 * whose message names an API path, a source file and the filter it carried.
 * Each arm is its own `it`, so an ablation reports which one moved.
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('./ChartRenderer', () => ({
  ChartRenderer: () => <div data-testid="chart-renderer" />,
}));

import { ObjectChart } from './ObjectChart';
import { chartLoadFailureKind } from './chartLoadFailure';

// Module constants: `I18nProvider` rebuilds its i18next instance whenever the
// `config` object changes identity.
const ZH = { defaultLanguage: 'zh', detectBrowserLanguage: false };
const EN = { defaultLanguage: 'en', detectBrowserLanguage: false };

const SCHEMA: React.ComponentProps<typeof ObjectChart>['schema'] = {
  type: 'object-chart',
  chartType: 'bar',
  objectName: 'crm_opportunity',
  aggregate: { field: 'amount', function: 'sum', groupBy: 'stage' },
  xAxisKey: 'stage',
  series: [{ dataKey: 'amount', label: 'Amount' }],
};

const DEVELOPER_TEXT =
  'POST /api/v1/data/crm_opportunity/aggregate refused: where {"stage":{"$in":"won"}} is not a filter AST (see packages/data-objectstack/src/index.ts)';

/** A refused read: the server understood the request and will never accept it. */
function rejected(): Error {
  return Object.assign(new Error(DEVELOPER_TEXT), { code: 'INVALID_FILTER', httpStatus: 400 });
}

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
  vi.unstubAllGlobals();
  cleanup();
});

async function failureBox(config: typeof ZH, error: unknown) {
  render(
    <I18nProvider config={config}>
      <ObjectChart schema={SCHEMA} dataSource={{ aggregate: vi.fn().mockRejectedValue(error) }} />
    </I18nProvider>,
  );
  return screen.findByTestId('chart-error');
}

describe('ObjectChart load failure says a localized sentence, not the developer error (objectstack#42607)', () => {
  it('zh, refused request: Chinese only, and no path, file name or filter on the page', async () => {
    const box = await failureBox(ZH, rejected());
    expect(box.getAttribute('data-error-kind')).toBe('config');
    expect(box).toHaveTextContent('无法加载图表数据');
    expect(box).toHaveTextContent('图表的设置与其数据不匹配');
    const text = box.textContent ?? '';
    expect(text).not.toMatch(/[A-Za-z]/);
    expect(text).not.toContain('/api/');
    expect(text).not.toContain('.ts');
    expect(text).not.toContain('$in');
  });

  it('zh, no answer from the server: says the data is temporarily unavailable', async () => {
    const box = await failureBox(ZH, new TypeError('Failed to fetch'));
    expect(box.getAttribute('data-error-kind')).toBe('unavailable');
    expect(box).toHaveTextContent('数据暂时无法获取');
    expect(box.textContent ?? '').not.toMatch(/[A-Za-z]/);
  });

  it('zh, refused for this session: says the no-access sentence, not "unavailable"', async () => {
    const box = await failureBox(ZH, Object.assign(new Error('HTTP 403 Forbidden'), { httpStatus: 403 }));
    expect(box.getAttribute('data-error-kind')).toBe('forbidden');
    expect(box).toHaveTextContent('你没有查看这些记录的权限');
  });

  it('stays an alert and never reads as "no data"', async () => {
    const box = await failureBox(ZH, rejected());
    expect(box).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId('chart-empty-state')).toBeNull();
    expect(screen.queryByTestId('chart-renderer')).toBeNull();
  });

  it('keeps the full error in the browser console', async () => {
    const error = rejected();
    await failureBox(ZH, error);
    expect(consoleError).toHaveBeenCalledWith('[ObjectChart] Fetch error:', error);
  });

  it('en control: the en pack sentence, still without the developer text', async () => {
    const box = await failureBox(EN, rejected());
    expect(box).toHaveTextContent('Couldn’t load chart data');
    expect(box).toHaveTextContent('settings don’t match its data');
    expect(box.textContent).not.toContain('/api/');
  });
});

describe('chartLoadFailureKind', () => {
  it.each([
    ['a 400 refusal', Object.assign(new Error('x'), { httpStatus: 400 }), 'config'],
    ['a dataset that does not exist', Object.assign(new Error('x'), { code: 'ANALYTICS_DATASET_NOT_FOUND' }), 'config'],
    ['a query the analytics service rejected', Object.assign(new Error('x'), { code: 'ANALYTICS_QUERY_REJECTED' }), 'config'],
    ['a 404', Object.assign(new Error('x'), { status: 404 }), 'config'],
    ['a 401', Object.assign(new Error('x'), { statusCode: 401 }), 'unauthorized'],
    ['a 500', Object.assign(new Error('x'), { httpStatus: 500 }), 'unavailable'],
    ['a dropped connection', new TypeError('Failed to fetch'), 'unavailable'],
    ['a non-error throw', 'boom', 'unavailable'],
  ])('%s → %s', (_label, error, kind) => {
    expect(chartLoadFailureKind(error)).toBe(kind);
  });
});
