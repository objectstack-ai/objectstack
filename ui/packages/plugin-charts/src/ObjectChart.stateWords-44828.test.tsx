/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The words of a chart that has nothing to draw yet, in the reader's language
 * (objectstack#44828): its loading line, and the notice of a chart whose host
 * hands it no data source. Both were English for everyone.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('./ChartRenderer', () => ({ ChartRenderer: () => null }));

import { ObjectChart } from './ObjectChart';

beforeEach(() => {
  // With no data source the chart still asks the host for the object's name.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DE = { defaultLanguage: 'de', detectBrowserLanguage: false };
const schema = {
  type: 'object-chart',
  objectName: 'deal',
  chartType: 'bar',
  xAxisKey: 'stage',
  aggregate: { function: 'count', groupBy: 'stage' },
} as unknown as React.ComponentProps<typeof ObjectChart>['schema'];
const neverAnswers = {
  aggregate: () => new Promise(() => {}),
  find: () => new Promise(() => {}),
  getObjectSchema: async () => ({ fields: {} }),
};

const inGerman = (node: React.ReactNode) => <I18nProvider config={DE}>{node}</I18nProvider>;

// Without a provider first: react-i18next keeps the last instance it was given.
describe('a chart with nothing to draw yet', () => {
  it('says it is loading in English without a provider, then in the page language', async () => {
    const chart = <ObjectChart schema={schema} dataSource={neverAnswers} />;
    const { unmount } = render(chart);
    await waitFor(() => expect(screen.getByTestId('chart-loading').textContent).toBe('Loading chart…'));
    unmount();
    render(inGerman(chart));
    await waitFor(() => expect(screen.getByTestId('chart-loading').textContent).toBe('Diagramm wird geladen…'));
  });

  it('names the object it has no data source for in English without a provider, then in the page language', async () => {
    const chart = <ObjectChart schema={schema} dataSource={undefined} />;
    const { unmount } = render(chart);
    await waitFor(() => expect(screen.getByTestId('chart-no-datasource').textContent).toBe('No data source available for “deal”'));
    unmount();
    render(inGerman(chart));
    await waitFor(() => expect(screen.getByTestId('chart-no-datasource').textContent).toBe('Keine Datenquelle verfügbar für “deal”'));
  });
});
