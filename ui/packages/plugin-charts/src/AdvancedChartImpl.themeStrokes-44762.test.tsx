/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * Grid lines and the gaps between pie, donut and funnel segments are stroked
 * from theme tokens. Undeclared, Recharts strokes them with literals (`#ccc`,
 * `#fff`) that no theme can move, so on a dark card they were the brightest
 * marks in the chart.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) =>
      React.cloneElement(children, { width: 510, height: 350 }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';

afterEach(cleanup);

const ROWS = [
  { stage: 'New', amount: 40, count: 4 },
  { stage: 'Won', amount: 25, count: 3 },
  { stage: 'Lost', amount: 10, count: 2 },
];

/** Every distinct stroke on the matched marks; no match fails the case. */
const strokesOf = (chartType: string, selector: string) => {
  const series =
    chartType === 'combo'
      ? [{ dataKey: 'amount', chartType: 'bar' }, { dataKey: 'count', chartType: 'line' }]
      : [{ dataKey: 'amount' }];
  const { container } = render(
    <AdvancedChartImpl
      chartType={chartType as any}
      xAxisKey={chartType === 'scatter' ? 'count' : 'stage'}
      series={series as any}
      config={{ amount: { label: 'Amount' }, count: { label: 'Count' } } as any}
      data={ROWS as any}
      isAnimationActive={false}
    />,
  );
  const marks = [...container.querySelectorAll(selector)];
  expect(marks.length, `${chartType} drew nothing matching ${selector}`).toBeGreaterThan(0);
  return [...new Set(marks.map((mark) => mark.getAttribute('stroke')))];
};

describe('chart lines follow the theme', () => {
  it.each(['bar', 'horizontal-bar', 'line', 'area', 'combo', 'scatter'])(
    'strokes the %s grid with the border token',
    (chartType) => {
      expect(strokesOf(chartType, '.recharts-cartesian-grid line')).toEqual(['hsl(var(--border))']);
    },
  );

  it('strokes the radar grid with the border token', () => {
    expect(
      strokesOf('radar', '.recharts-polar-grid line, .recharts-polar-grid path'),
    ).toEqual(['hsl(var(--border))']);
  });

  it.each([
    ['pie', '.recharts-pie-sector path'],
    ['donut', '.recharts-pie-sector path'],
    ['funnel', '.recharts-funnel-trapezoid path'],
  ])('strokes the gaps between %s segments with the card token', (chartType, selector) => {
    expect(strokesOf(chartType, selector)).toEqual(['hsl(var(--card))']);
  });
});
