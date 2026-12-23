/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a legend lists its entries in the order the chart draws
 * them, for every chart kind whose legend can hold more than one entry (a
 * scatter draws one series).
 *
 * Recharts sorts legend items by their text unless told otherwise, so a
 * priority donut whose slices ran Low, Medium, High, Urgent (the declared
 * option order its rows already arrive in) had a legend reading High, Low,
 * Medium, Urgent. The names below are in an order no alphabetical sort yields.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';

// Recharts' ResponsiveContainer measures via ResizeObserver, which reports 0×0
// under the headless DOM, so nothing paints. Fix its size.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) =>
      React.cloneElement(children, { width: 640, height: 320 }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';

afterEach(cleanup);

// The legend re-renders off a store update its marks make from a layout effect.
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });

const DRAWN = ['Low', 'Medium', 'High', 'Urgent'];

const legendNames = (c: HTMLElement): string[] => {
  const text = c.querySelector('.recharts-legend-wrapper')?.textContent ?? '';
  return [...DRAWN]
    .map((name) => ({ name, at: text.indexOf(name) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => name);
};

const SERIES = DRAWN.map((label) => ({ dataKey: label.toLowerCase(), label }));
const CONFIG = Object.fromEntries(DRAWN.map((label) => [label.toLowerCase(), { label }]));
const WIDE_ROWS = [
  { month: 'Jan', low: 1, medium: 2, high: 3, urgent: 4 },
  { month: 'Feb', low: 4, medium: 3, high: 2, urgent: 1 },
  { month: 'Mar', low: 2, medium: 2, high: 2, urgent: 2 },
];

describe('AdvancedChartImpl — the legend follows the drawn order (objectstack#42846)', () => {
  it.each(['pie', 'donut'] as const)('%s lists its slices in row order', async (chartType) => {
    const { container } = render(
      <AdvancedChartImpl
        chartType={chartType}
        data={DRAWN.map((priority, i) => ({ priority, task_count: i + 1 }))}
        xAxisKey="priority"
        series={[{ dataKey: 'task_count' }]}
        showLegend
        isAnimationActive={false}
      />,
    );
    await settle();
    expect(legendNames(container)).toEqual(DRAWN);
  });

  it.each(['bar', 'line', 'area', 'radar'] as const)('%s lists its series in declared order', async (chartType) => {
    const { container } = render(
      <AdvancedChartImpl
        chartType={chartType}
        data={WIDE_ROWS}
        config={CONFIG}
        xAxisKey="month"
        series={SERIES}
        showLegend
        isAnimationActive={false}
      />,
    );
    await settle();
    expect(legendNames(container)).toEqual(DRAWN);
  });

  it('combo lists its series in declared order', async () => {
    const { container } = render(
      <AdvancedChartImpl
        chartType="combo"
        data={WIDE_ROWS}
        config={CONFIG}
        xAxisKey="month"
        series={SERIES.map((s) => ({ ...s, chartType: 'bar' as const }))}
        showLegend
        isAnimationActive={false}
      />,
    );
    await settle();
    expect(legendNames(container)).toEqual(DRAWN);
  });
});
