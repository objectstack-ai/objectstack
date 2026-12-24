/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * Grid lines and the gaps between pie, donut and funnel segments are stroked
 * from theme tokens. Undeclared, Recharts strokes them with literals (`#ccc`,
 * `#fff`) that no theme can move, so on a dark card they were the brightest
 * marks in the chart. The radar's radius line and the band or line behind the
 * hovered category are the same case.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, act } from '@testing-library/react';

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

const draw = (chartType: string) => {
  const series =
    chartType === 'combo'
      ? [{ dataKey: 'amount', chartType: 'bar' }, { dataKey: 'count', chartType: 'line' }]
      : [{ dataKey: 'amount' }];
  return render(
    <AdvancedChartImpl
      chartType={chartType as any}
      xAxisKey={chartType === 'scatter' ? 'count' : 'stage'}
      series={series as any}
      config={{ amount: { label: 'Amount' }, count: { label: 'Count' } } as any}
      data={ROWS as any}
      isAnimationActive={false}
    />,
  ).container;
};

/** Every distinct stroke on the matched marks; no match fails the case. */
const strokesOf = (chartType: string, selector: string) => {
  const container = draw(chartType);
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

  it('strokes the radar radius line with the border token', () => {
    expect(strokesOf('radar', '.recharts-polar-radius-axis-line')).toEqual(['hsl(var(--border))']);
  });
});

describe('the mark behind the hovered category follows the theme', () => {
  /** Hovers the middle of the plot, where every chart here has a category. */
  const hoverMarkOf = async (chartType: string) => {
    const container = draw(chartType);
    const target =
      chartType === 'scatter'
        ? container.querySelector('.recharts-symbols')!
        : container.querySelector('.recharts-surface')!;
    const at = { clientX: 255, clientY: 150 };
    fireEvent.mouseOver(target, at);
    fireEvent.mouseMove(target, at);
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    const mark = container.querySelector('.recharts-tooltip-cursor');
    expect(mark, `${chartType} drew nothing behind the hovered category`).not.toBeNull();
    return mark!;
  };

  it.each(['bar', 'horizontal-bar'])('fills the %s band with the border token', async (chartType) => {
    const band = await hoverMarkOf(chartType);
    expect(band.getAttribute('fill')).toBe('hsl(var(--border))');
    expect(band.getAttribute('stroke')).toBe('none');
  });

  it.each(['line', 'area', 'combo', 'scatter', 'radar'])(
    'strokes the %s line with the border token',
    async (chartType) => {
      expect((await hoverMarkOf(chartType)).getAttribute('stroke')).toBe('hsl(var(--border))');
    },
  );
});
