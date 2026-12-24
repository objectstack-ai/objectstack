/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * A click opens the category under it, whatever category the chart had active.
 *
 * Recharts moves its active category on the next animation frame after a pointer
 * move. A tap sends its move and its click in one go, so the click's payload
 * still names the category of the tap before it, or none on the first tap. These
 * cases send a click in that state: the payload is stale and the mark, or the
 * position, is right.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import type { ChartSegmentClickEvent } from '@object-ui/core';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) =>
      React.cloneElement(children, { width: 480, height: 320 }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';

afterEach(cleanup);

const flushFrame = () =>
  act(async () => {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });

const ROWS = [
  { stage: 'New', amount: 40, count: 9 },
  { stage: 'Won', amount: 25, count: 6 },
  { stage: 'Lost', amount: 30, count: 3 },
  { stage: 'Held', amount: 35, count: 7 },
];

const ONE = [{ dataKey: 'amount' }];
const STACKED = [
  { dataKey: 'amount', stack: 'all' },
  { dataKey: 'count', stack: 'all' },
];
const COMBO = [
  { dataKey: 'amount', chartType: 'bar' },
  { dataKey: 'count', chartType: 'line' },
];

function draw(chartType: string, series: unknown[], data: unknown[] = ROWS) {
  const clicks: ChartSegmentClickEvent[] = [];
  const { container } = render(
    <AdvancedChartImpl
      chartType={chartType as any}
      xAxisKey="stage"
      series={series as any}
      data={data as any}
      isAnimationActive={false}
      onChartClick={(ev) => clicks.push(ev)}
    />,
  );
  return { container, clicks };
}

const middleOf = (rect: Element) => ({
  clientX: Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2,
  clientY: Number(rect.getAttribute('y')) + Number(rect.getAttribute('height')) / 2,
});

/** The move and the click of a tap, with no animation frame between them. */
const tap = async (el: Element, at: { clientX: number; clientY: number }) => {
  fireEvent.mouseMove(el, at);
  fireEvent.click(el, at);
  await flushFrame();
};

const barsOf = (container: HTMLElement, group = 0) => [
  ...container.querySelectorAll('.recharts-bar')[group].querySelectorAll('.recharts-rectangle'),
];

const plotSurface = (container: HTMLElement) => container.querySelector('.recharts-surface')!;

describe('a tap on a bar opens that bar', () => {
  it.each([
    ['bar', ONE, 0, 'amount'],
    ['horizontal-bar', ONE, 0, 'amount'],
    ['bar', STACKED, 0, 'amount'],
    ['bar', STACKED, 1, 'count'],
    ['combo', COMBO, 0, 'amount'],
  ] as const)('%s, series group %#', async (chartType, series, group, key) => {
    const { container, clicks } = draw(chartType, series as any);
    const bars = barsOf(container, group);
    expect(bars).toHaveLength(ROWS.length);

    // First tap, then others: each one follows a different active category.
    for (const index of [0, 2, 0, 3, 1]) {
      await tap(bars[index], middleOf(bars[index]));
      expect(clicks.at(-1)).toMatchObject({
        category: ROWS[index].stage,
        series: key,
        value: (ROWS[index] as any)[key],
      });
    }
    expect(clicks).toHaveLength(5);
  });

  it('tells two bars of one name apart', async () => {
    const twins = [
      { stage: 'Acme', amount: 40 },
      { stage: 'Acme', amount: 25 },
      { stage: 'Bolt', amount: 30 },
    ];
    const { container, clicks } = draw('bar', ONE, twins);
    const bars = barsOf(container);
    await tap(bars[2], middleOf(bars[2]));
    await tap(bars[1], middleOf(bars[1]));
    expect(clicks.map((c) => [c.category, c.value])).toEqual([['Bolt', 30], ['Acme', 25]]);
  });

  it('trusts the bar over the position the click reports', async () => {
    const { container, clicks } = draw('bar', ONE);
    const bars = barsOf(container);
    fireEvent.mouseMove(bars[0], middleOf(bars[0]));
    await flushFrame();
    fireEvent.click(bars[2], middleOf(bars[0]));
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({ category: 'Lost', value: 30 });
  });
});

describe('a tap where no mark names its row opens the category it lands on', () => {
  /** The x of each category: its bar is centred in its band. */
  const centres = () => {
    const { container, unmount } = render(
      <AdvancedChartImpl chartType="bar" xAxisKey="stage" series={ONE as any} data={ROWS as any} isAnimationActive={false} />,
    );
    const xs = barsOf(container).map((bar) => middleOf(bar).clientX);
    unmount();
    return xs;
  };

  it('beside the bars of a bar chart', async () => {
    const xs = centres();
    const { container, clicks } = draw('bar', ONE);
    for (const index of [1, 3, 0]) {
      await tap(plotSurface(container), { clientX: xs[index], clientY: 12 });
    }
    expect(clicks.map((c) => c.category)).toEqual(['Won', 'Held', 'New']);
  });

  it('beside the bars of a horizontal bar chart', async () => {
    const { container, clicks } = draw('horizontal-bar', ONE);
    const ys = barsOf(container).map((bar) => middleOf(bar).clientY);
    for (const index of [1, 3, 0]) {
      await tap(plotSurface(container), { clientX: 460, clientY: ys[index] });
    }
    expect(clicks.map((c) => c.category)).toEqual(['Won', 'Held', 'New']);
  });

  it.each([
    ['line', ONE, '.recharts-line-curve', 'amount'],
    ['area', ONE, '.recharts-area-area', 'amount'],
    ['combo', COMBO, '.recharts-line-curve', 'count'],
  ] as const)('on the curve of %s', async (chartType, series, curve, key) => {
    const { container, clicks } = draw(chartType, series as any);
    const mark = container.querySelector(curve)!;
    const gridLine = container.querySelector('.recharts-cartesian-grid line')!;
    const left = Number(gridLine.getAttribute('x1'));
    const right = Number(gridLine.getAttribute('x2'));
    expect(right).toBeGreaterThan(left);
    // Just inside the two edges of the plot: the last category, then the first.
    await tap(mark, { clientX: right - 2, clientY: 120 });
    await tap(mark, { clientX: left + 2, clientY: 120 });
    expect(clicks.map((c) => [c.category, c.series, c.value])).toEqual([
      ['Held', key, (ROWS[3] as any)[key]],
      ['New', key, (ROWS[0] as any)[key]],
    ]);
  });

  it('names no category outside the plot, though one was active before', async () => {
    const { container, clicks } = draw('bar', ONE);
    const bars = barsOf(container);
    fireEvent.mouseMove(bars[2], middleOf(bars[2]));
    await flushFrame();
    await tap(plotSurface(container), { clientX: 2, clientY: 318 });
    expect(clicks.map((c) => c.category)).toEqual([undefined]);
    expect(clicks[0].categoryId).toBeUndefined();
    expect(clicks[0].value).toBeUndefined();
  });
});
