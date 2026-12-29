/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a chart that names no colours gives each series, up to
 * the theme's ten chart colours, a colour of its own.
 *
 * The renderer's own fallback list held three, so a fourth series was drawn in
 * the first one's colour: the showcase task list charted by priority drew High
 * and Low in one blue. Read off the painted bars, through `ChartRenderer`,
 * because the list lives there and `AdvancedChartImpl` only consumes it.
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

import { ChartRenderer } from './ChartRenderer';
// Same specifier as the renderer's `React.lazy`, so the load is billed to the
// import phase and not to `waitFor`'s budget (AGENTS.md §测试纪律).
import './AdvancedChartImpl';

afterEach(cleanup);

const seriesKeys = (count: number) => Array.from({ length: count }, (_, i) => `s${i + 1}`);

/** The distinct colours the bars are painted in, in series order. */
async function barColours(count: number, extra: Record<string, unknown> = {}): Promise<string[]> {
  const keys = seriesKeys(count);
  const { container } = render(
    <ChartRenderer
      schema={{
        type: 'chart',
        chartType: 'bar',
        data: [{ month: 'Jan', ...Object.fromEntries(keys.map((k, i) => [k, i + 1])) }],
        xAxisKey: 'month',
        series: keys.map((dataKey) => ({ dataKey })),
        isAnimationActive: false,
        ...extra,
      } as never}
    />,
  );
  await waitFor(() => expect(container.querySelectorAll('.recharts-bar')).toHaveLength(count));
  return [...container.querySelectorAll('.recharts-bar')].map(
    (bar) => bar.querySelector('.recharts-bar-rectangle path, path')?.getAttribute('fill') ?? '',
  );
}

describe('ChartRenderer default series colours (objectstack#42846)', () => {
  it.each([4, 10])('gives each of %i series its own colour', async (count) => {
    const colours = await barColours(count);
    expect(colours).not.toContain('');
    expect(new Set(colours).size).toBe(count);
  });

  it('CONTROL — an authored colour list is used as written', async () => {
    const colours = await barColours(3, { colors: ['#111111', '#222222'] });
    expect(new Set(colours).size).toBe(2);
  });
});
