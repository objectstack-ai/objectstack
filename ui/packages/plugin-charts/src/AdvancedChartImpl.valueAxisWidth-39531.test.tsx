/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#39531 — every value axis of the vertical cartesian families was
 * drawn a fixed 48px wide, so a currency-prefixed compact tick lost its
 * leading glyph: a zh-CN report over a USD amount read `JS$1.2万` where the
 * tick is `US$1.2万`. Each value axis is now as wide as its widest tick label,
 * between 48px and a bound (a third of the measured surface across the value
 * axes, and 120px), so a short label keeps the old layout exactly.
 *
 * What is asserted is where recharts DRAWS the tick text: a left tick label
 * is anchored at its end, `VALUE_TICK_INSET_PX` (8px) inside the axis box, and
 * runs left from there, so its anchor `x` is the room it has before the
 * surface's left edge; a right one is anchored at its start and runs right.
 * The room needed is charged the way the renderer's own estimate charges it
 * (0.65em per narrow glyph, 1em per CJK one, at the 12px tick font), an upper
 * estimate of the painted width.
 *
 * happy-dom has no layout: recharts' `ResponsiveContainer` is handed the width
 * the way the sibling axis tests do it, and `ResizeObserver` (a no-op in
 * happy-dom) is replaced by one that reports that width for the chart's SVG
 * surface, as a browser does once the chart is painted.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { LocalizationProvider } from '@object-ui/i18n';

/** Chart width under test, in px. Read at render time by both stand-ins. */
let containerWidth = 640;

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement<{ width: number; height: number }> }) =>
      React.cloneElement(children, { width: containerWidth, height: 280 }),
  };
});

import AdvancedChartImpl from './AdvancedChartImpl';
import { normalizeChartSchema, type DeclaredChartFamily } from './normalizeChartSchema';

/** Reports `containerWidth` for an observed SVG surface; ignores every other node. */
class SurfaceResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    if (!(target instanceof SVGElement)) return;
    this.callback(
      [{ target, contentRect: { width: containerWidth, height: 280 } } as unknown as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  containerWidth = 640;
});

/** recharts' default chart margin on each side. */
const MARGIN_PX = 5;
/** recharts' default `tickSize` + `tickMargin`: where a value tick label ends inside its axis box. */
const TICK_INSET_PX = 8;

/** The painted-width upper estimate of a tick label at the 12px tick font. */
function labelRoomPx(label: string): number {
  let ems = 0;
  for (const glyph of label) ems += /[\p{Script=Han}]/u.test(glyph) ? 1 : 0.65;
  return ems * 12;
}

/** The value tick labels one side's axis draws, with the `x` each is anchored at. */
function valueTicks(container: HTMLElement, side: 'left' | 'right'): Array<{ label: string; x: number }> {
  return [...container.querySelectorAll('text.recharts-cartesian-axis-tick-value')]
    .filter((t) => t.getAttribute('orientation') === side)
    .map((t) => ({ label: (t.textContent ?? '').trim(), x: Number(t.getAttribute('x')) }))
    .filter((t) => t.label !== '');
}

/** The axis width a left tick's anchor implies: anchor = margin + width − inset. */
const leftAxisWidth = (x: number) => x - MARGIN_PX + TICK_INSET_PX;
/** The axis width a right tick's anchor implies: anchor = surface − margin − width + inset. */
const rightAxisWidth = (x: number) => containerWidth - MARGIN_PX - x + TICK_INSET_PX;

const MONTHS = ['1月', '2月', '3月', '4月'];

/**
 * Draw one chart through the translation `ChartRenderer` applies, in a zh-CN
 * session, with each series carrying the producer's measure format.
 */
function draw(
  rows: Array<Record<string, unknown>>,
  series: Array<Record<string, unknown>>,
  extra: Record<string, unknown> = {},
  { width = 640, chartType = 'column' }: { width?: number; chartType?: DeclaredChartFamily } = {},
) {
  containerWidth = width;
  vi.stubGlobal('ResizeObserver', SurfaceResizeObserver);
  const spec = normalizeChartSchema({ type: 'chart', chartType, xAxisKey: 'month', series, ...extra });
  const { container } = render(
    <AdvancedChartImpl
      chartType={chartType}
      data={rows}
      xAxisKey="month"
      series={spec.series}
      yAxes={spec.yAxes}
      showLegend={false}
      isAnimationActive={false}
    />,
    { wrapper: ({ children }: { children: React.ReactNode }) => <LocalizationProvider value={{ locale: 'zh-CN' }}>{children}</LocalizationProvider> },
  );
  return container;
}

const USD = { format: '0,0.00', currency: 'USD' };
/** The reported shape: a sum of a USD amount topping out near 11,200. */
const AMOUNTS = MONTHS.map((month, i) => ({ month, amount: [11200, 8000, 4300, 2100][i], orders: [5, 3, 2, 4][i] }));

describe('AdvancedChartImpl — a value axis is as wide as its widest tick label (objectstack#39531)', () => {
  it('SUBJECT: a zh-CN USD amount’s top tick `US$1.2万` is drawn whole, and the axis grew to hold it', () => {
    const ticks = valueTicks(draw(AMOUNTS, [{ dataKey: 'amount', label: '预估费用', measureFormat: USD }]), 'left');
    const top = ticks.find((t) => t.label === 'US$1.2万');
    expect(top, `ticks: ${ticks.map((t) => t.label).join(', ')}`).toBeDefined();
    // Every tick label has the room it is drawn in: its anchor sits at least
    // its own width right of the surface's left edge.
    for (const t of ticks) expect(t.x).toBeGreaterThanOrEqual(labelRoomPx(t.label));
    // The 48px axis anchored it at 45px, short of the ~59px the label needs.
    expect(leftAxisWidth(top!.x)).toBeGreaterThan(48);
  });

  it('holds for the 亿 unit: `US$1.2亿` and `US$3000万` are drawn whole', () => {
    const rows = AMOUNTS.map((r) => ({ ...r, amount: (r.amount as number) * 10000 }));
    const ticks = valueTicks(draw(rows, [{ dataKey: 'amount', measureFormat: USD }]), 'left');
    expect(ticks.map((t) => t.label)).toEqual(expect.arrayContaining(['US$1.2亿', 'US$3000万']));
    for (const t of ticks) expect(t.x).toBeGreaterThanOrEqual(labelRoomPx(t.label));
  });

  it('holds for the right-hand axis of a dual-axis chart', () => {
    const container = draw(
      AMOUNTS,
      [
        { dataKey: 'orders', label: '数量', aggregate: 'count' },
        { dataKey: 'amount', label: '预估费用', measureFormat: USD, yAxis: 'right' },
      ],
      { yAxis: [{}, {}] },
    );
    const right = valueTicks(container, 'right');
    expect(right.map((t) => t.label)).toContain('US$1.2万');
    // A right tick label runs RIGHT from its anchor: it ends inside the surface.
    for (const t of right) expect(t.x + labelRoomPx(t.label)).toBeLessThanOrEqual(containerWidth);
    expect(rightAxisWidth(right[0].x)).toBeGreaterThan(48);
    // The count axis' short labels keep the old 48px.
    const left = valueTicks(container, 'left');
    expect(left.length).toBeGreaterThan(0);
    for (const t of left) expect(leftAxisWidth(t.x)).toBe(48);
  });

  it('holds for both axes of a combo, which always draws two', () => {
    const container = draw(
      AMOUNTS,
      [
        { dataKey: 'amount', measureFormat: USD },
        { dataKey: 'orders', type: 'line', yAxis: 'right', aggregate: 'count' },
      ],
      { yAxis: [{}, {}] },
      { chartType: 'bar' },
    );
    const left = valueTicks(container, 'left');
    expect(left.map((t) => t.label)).toContain('US$1.2万');
    for (const t of left) expect(t.x).toBeGreaterThanOrEqual(labelRoomPx(t.label));
    const right = valueTicks(container, 'right');
    expect(right.length).toBeGreaterThan(0);
    for (const t of right) expect(rightAxisWidth(t.x)).toBe(48);
  });

  it('CONTROL: short labels keep the 48px axis, so a chart without a wide tick lays out as before', () => {
    const ticks = valueTicks(draw(AMOUNTS, [{ dataKey: 'orders', aggregate: 'count' }]), 'left');
    expect(ticks.length).toBeGreaterThan(0);
    for (const t of ticks) expect(leftAxisWidth(t.x)).toBe(48);
  });

  it('a narrow chart bounds the axis at a third of its surface, never below 48px', () => {
    const wide = AMOUNTS.map((r) => ({ ...r, amount: (r.amount as number) * 10000 }));
    // One axis on a 200px widget: the `US$3000万` label wants ~75px, a third is 66.
    const single = valueTicks(draw(wide, [{ dataKey: 'amount', measureFormat: USD }], {}, { width: 200 }), 'left');
    expect(single.length).toBeGreaterThan(0);
    for (const t of single) expect(leftAxisWidth(t.x)).toBe(Math.floor(200 / 3));
    cleanup();
    // Two axes on the same widget share that third: each keeps the old 48px floor.
    const dual = draw(
      wide,
      [
        { dataKey: 'orders', aggregate: 'count' },
        { dataKey: 'amount', measureFormat: USD, yAxis: 'right' },
      ],
      { yAxis: [{}, {}] },
      { width: 200 },
    );
    for (const t of valueTicks(dual, 'right')) expect(rightAxisWidth(t.x)).toBe(48);
  });
});
