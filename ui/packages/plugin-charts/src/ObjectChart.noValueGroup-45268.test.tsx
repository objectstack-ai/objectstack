/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chart over an object names the group of records without a value, so every
 * bar stands over its own group's name (objectstack#45268). The axis drops a
 * `null` category while its bar stays, and the bars after it move one name on.
 *
 * Drawn by the real renderer.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { width: 640, height: 320 }),
  };
});

// The marks sit behind a lazy boundary: load the module with the file.
import './AdvancedChartImpl';
import { ObjectChart } from './ObjectChart';

type Row = Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Each bar's group and number, read off the drawing. */
async function bars(groupBy: unknown, rows: Row[], fields: Row): Promise<string[]> {
  const { container } = render(
    <ObjectChart
      schema={{
        type: 'object-chart', chartType: 'bar', objectName: 'deal', isAnimationActive: false, showDataLabels: true,
        aggregate: { function: 'count', groupBy }, series: [{ dataKey: 'count' }],
      } as any}
      dataSource={{ aggregate: async () => rows, find: async () => ({ data: [] }), getObjectSchema: async () => ({ fields }) }}
    />,
  );
  const all = (selector: string) => [...container.querySelectorAll(selector)];
  await waitFor(() => expect(all('.recharts-bar-rectangle path').length).toBeGreaterThan(0));
  await act(async () => { await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))); });
  const ticks = all('.recharts-xAxis-tick-labels text, .recharts-xAxis .recharts-cartesian-axis-tick text');
  const numbers = all('.recharts-label-list text');
  expect(all('.recharts-bar-rectangle path')).toHaveLength(rows.length);
  return numbers.map((number, i) => `${ticks[i]?.textContent} ${number.textContent}`);
}

describe('the group without a value on a chart over an object', () => {
  it('has a name on the axis, and every date group keeps its own number', async () => {
    const rows = [{ closed_on: null, count: 7 }, { closed_on: '2026-10', count: 1 }, { closed_on: '2026-11', count: 2 }];
    expect(await bars({ field: 'closed_on', dateGranularity: 'month' }, rows, { closed_on: { type: 'date' } }))
      .toEqual(['(None) 7', 'Oct 2026 1', 'Nov 2026 2']);
  });

  it.each([
    ['select', { type: 'select', options: [{ value: 'won', label: 'Won' }] }],
    ['text', { type: 'text' }],
  ])('has a name when the field is a %s', async (_type, stage) => {
    expect(await bars('stage', [{ stage: null, count: 2 }, { stage: 'won', count: 1 }], { stage }))
      .toEqual(['(None) 2', 'Won 1']);
  });
});
