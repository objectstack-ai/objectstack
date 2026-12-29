/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a chart that stays mounted while a refresh brings a new
 * series draws every series in the declared order.
 *
 * Recharts keeps its marks in the order they were first added. A board split by
 * priority that opened on High and Urgent and then gained Low and Medium drew
 * High, Urgent, Low, Medium until the page was reloaded. One mount cannot show
 * it, so every case here renders twice.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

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

const DECLARED = ['Low', 'Medium', 'High', 'Urgent'];
const CONFIG = Object.fromEntries(DECLARED.map((label) => [label.toLowerCase(), { label }]));
const ROWS = [
  { month: 'Jan', low: 1, medium: 2, high: 3, urgent: 4 },
  { month: 'Feb', low: 4, medium: 3, high: 2, urgent: 1 },
];

type ChartType = 'bar' | 'line' | 'area' | 'radar' | 'combo';

const chart = (chartType: ChartType, labels: string[], data: Record<string, unknown>[] = ROWS) => (
  <AdvancedChartImpl
    chartType={chartType}
    data={data}
    config={CONFIG}
    xAxisKey="month"
    series={labels.map((label) => ({
      dataKey: label.toLowerCase(),
      label,
      ...(chartType === 'combo' ? { chartType: 'bar' as const } : {}),
    }))}
    showLegend
    isAnimationActive={false}
  />
);

const legendNames = (c: HTMLElement): string[] => {
  const text = c.querySelector('.recharts-legend-wrapper')?.textContent ?? '';
  return DECLARED
    .map((name) => ({ name, at: text.indexOf(name) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => name);
};

/**
 * The tops of January's bars, read left to right. Its values rise in the
 * declared order (1, 2, 3, 4), so bars in that order have falling tops; the
 * order of the marks in the document says nothing about where they are drawn.
 */
const januaryTops = (c: HTMLElement): number[] =>
  [...c.querySelectorAll('.recharts-bar')]
    .map((bar) => {
      const d = bar.querySelector('.recharts-bar-rectangle path')?.getAttribute('d') ?? '';
      const [, left, top] = /^M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/.exec(d) ?? [];
      return { left: Number(left), top: Number(top) };
    })
    .sort((a, b) => a.left - b.left)
    .map(({ top }) => top);

const surface = (c: HTMLElement) => c.querySelector('svg.recharts-surface');

describe('AdvancedChartImpl — a refresh keeps the declared series order (objectstack#42846)', () => {
  it.each(['bar', 'line', 'area', 'radar', 'combo'] as const)(
    '%s: series that arrive on a refresh take their declared place in the legend',
    async (chartType) => {
      const { container, rerender } = render(chart(chartType, ['High', 'Urgent']));
      await waitFor(() => expect(legendNames(container)).toEqual(['High', 'Urgent']));

      rerender(chart(chartType, DECLARED));
      await waitFor(() => expect(legendNames(container)).toEqual(DECLARED));
    },
  );

  it.each(['bar', 'combo'] as const)('%s: and so do the bars of a category', async (chartType) => {
    const { container, rerender } = render(chart(chartType, ['High', 'Urgent']));
    await waitFor(() => expect(januaryTops(container)).toHaveLength(2));

    rerender(chart(chartType, DECLARED));
    await waitFor(() => {
      const tops = januaryTops(container);
      expect(tops).toHaveLength(4);
      expect(tops.every(Number.isFinite)).toBe(true);
      expect(tops).toEqual([...tops].sort((a, b) => b - a));
      expect(new Set(tops).size).toBe(4);
    });
  });

  it('the same series in another order (field metadata read after the rows) are redrawn in it', async () => {
    const { container, rerender } = render(chart('bar', ['Urgent', 'Low', 'High', 'Medium']));
    await waitFor(() => expect(legendNames(container)).toEqual(['Urgent', 'Low', 'High', 'Medium']));

    rerender(chart('bar', DECLARED));
    await waitFor(() => expect(legendNames(container)).toEqual(DECLARED));
  });

  it.each(['bar', 'line', 'area', 'radar', 'combo'] as const)(
    '%s: new values for the same series keep the mounted chart',
    async (chartType) => {
      const { container, rerender } = render(chart(chartType, DECLARED));
      await waitFor(() => expect(legendNames(container)).toEqual(DECLARED));
      const before = surface(container);
      expect(before).not.toBeNull();

      rerender(chart(chartType, DECLARED, [...ROWS, { month: 'Mar', low: 2, medium: 5, high: 1, urgent: 3 }]));
      await waitFor(() => expect(container.textContent).toContain('Mar'));
      expect(surface(container)).toBe(before);
    },
  );
});
