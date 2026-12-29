/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An object-bound `count` chart draws whole-number value ticks.
 *
 * Measured on a report page: a daily count of audit events, bound to its object
 * by `aggregate: { function: 'count', groupBy }`, drew its value axis as
 * 0, 0.75, 1.5, 2.25, 3. The renderer draws whole-number ticks only when every
 * series on the axis carries an integer aggregate (`plotsWholeNumbers`), a
 * renderer-internal carrier the dataset path fills from the dataset answer and
 * the object-bound path never filled. ObjectChart now tags the series that
 * plot its aggregate's value column (`tagObjectAggregateSeries`).
 *
 * Every case renders the whole chain — `ObjectChart` → its aggregate fetch →
 * `ChartRenderer` → `AdvancedChartImpl` — over the same rows and reads the
 * value ticks off the DOM. The control is the same rows under a `sum`, which
 * keeps recharts' default (fractional) ticks: the only variable is the
 * aggregate function.
 *
 * ⚠️ Tick readings are harness-bound (`ResponsiveContainer` is fixed at
 * 480x320 here); they are derived in this file and never carried in.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

// Recharts measures via ResizeObserver, which reports 0x0 under the headless
// DOM, so nothing paints. Fix its size — the shim every render test in this
// package uses.
vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) =>
      React.cloneElement(children, { width: 480, height: 320 }),
  };
});

// `ChartRenderer` reaches the component under test through
// `React.lazy(() => import('./AdvancedChartImpl'))`; the same specifier here
// moves that load into the import phase.
import './AdvancedChartImpl';
import { ObjectChart } from './ObjectChart';
import type { ObjectChartSchema } from '@object-ui/types';

beforeEach(() => {
  // `ObjectChart` probes object metadata on the global fetch; answered offline.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

const DAYS = ['Mon', 'Tue', 'Wed'];
/** What a fieldless `count` grouped by `day` answers: the value under `count`. */
const COUNT_ROWS = [
  { day: 'Mon', count: 1 },
  { day: 'Tue', count: 3 },
  { day: 'Wed', count: 2 },
];
/** The same numbers, as a `sum` over `amount` answers them. */
const SUM_ROWS = COUNT_ROWS.map(({ day, count }) => ({ day, amount: count }));

const valueTicks = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.recharts-cartesian-axis-tick-value'))
    .map((n) => (n.textContent ?? '').trim())
    .filter((t) => !DAYS.includes(t));

const isWhole = (tick: string) => /^-?\d+$/.test(tick);

async function drawTicks(schema: Partial<ObjectChartSchema>, rows: Array<Record<string, unknown>>) {
  const dataSource = { aggregate: vi.fn(async () => rows.map((row) => ({ ...row }))) };
  const { container } = render(
    <ObjectChart
      schema={{ type: 'object-chart', objectName: 'sys_audit_log', chartType: 'bar', xAxisKey: 'day', isAnimationActive: false, ...schema }}
      dataSource={dataSource as any}
    />,
  );
  await waitFor(() => {
    if (!container.querySelector('.recharts-surface') && !container.querySelector('[data-chart-error]')) {
      throw new Error('neither a plot nor a refusal');
    }
  }, { timeout: 5000 });
  expect(container.querySelector('[data-chart-error]')).toBeNull();
  expect(dataSource.aggregate).toHaveBeenCalled();
  return valueTicks(container);
}

const COUNT_BY_DAY = { function: 'count', groupBy: 'day' } as const;

describe('an object-bound count chart draws whole-number ticks', () => {
  it('internal-shape series (`dataKey`)', async () => {
    const ticks = await drawTicks({ aggregate: { ...COUNT_BY_DAY }, series: [{ dataKey: 'count' }] } as any, COUNT_ROWS);
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.filter((t) => !isWhole(t))).toEqual([]);
    expect(ticks).toEqual(expect.arrayContaining(['0', '1', '2', '3']));
  });

  it('spec-shape series (`name`)', async () => {
    const ticks = await drawTicks({ aggregate: { ...COUNT_BY_DAY }, series: [{ name: 'count' }] } as any, COUNT_ROWS);
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.filter((t) => !isWhole(t))).toEqual([]);
  });

  it('a series derived from `yAxis`', async () => {
    const ticks = await drawTicks({ aggregate: { ...COUNT_BY_DAY }, yAxis: [{ field: 'count' }] } as any, COUNT_ROWS);
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.filter((t) => !isWhole(t))).toEqual([]);
  });

  it('control: the same numbers as a `sum` keep their fractional ticks', async () => {
    const ticks = await drawTicks(
      { aggregate: { field: 'amount', function: 'sum', groupBy: 'day' }, series: [{ dataKey: 'amount' }] } as any,
      SUM_ROWS,
    );
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.some((t) => !isWhole(t))).toBe(true);
  });
});
