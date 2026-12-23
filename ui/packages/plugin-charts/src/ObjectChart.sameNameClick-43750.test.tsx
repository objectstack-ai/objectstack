/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A click opens the records of the group that was clicked, also when another
 * group reads the same (objectstack#43750). The axis shows names, and two
 * people can share one; the click used to look the stored id up by the name,
 * so the first "Li Wei" opened the second one's records.
 *
 * The chart is drawn by the real renderer and the marks are really clicked,
 * because each chart family builds its click event in its own way. Scatter is
 * absent: its x axis is a number, so it refuses to draw a chart of names.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { DrillNavigationProvider } from '@object-ui/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { width: 480, height: 320 }),
  };
});

import { ObjectChart } from './ObjectChart';

/** Two records of one name, and a third whose name is its own. */
const RECORDS = [
  { id: 'idA', name: 'Li Wei' },
  { id: 'idB', name: 'Li Wei' },
  { id: 'idC', name: 'Ada' },
];
const COUNTS = [
  { group: 'idA', count: 5 },
  { group: 'idB', count: 4 },
  { group: 'idC', count: 3 },
];

function dataSource(type: string, groups: number) {
  return {
    aggregate: vi.fn(async () => COUNTS.slice(0, groups).map((row) => ({ ...row }))),
    find: vi.fn(async (_object: string, params: { $filter: { id: { $in: string[] } } }) => ({
      data: RECORDS.filter((r) => params.$filter.id.$in.includes(r.id)),
    })),
    getObjectSchema: vi.fn(async (object: string) =>
      object === 'lead'
        ? { name: 'lead', fields: { group: { type, reference: 'target' } } }
        : { name: 'target', nameField: 'name', fields: { name: { type: 'text' } } }),
  };
}

const flushFrame = async () => {
  await act(async () => {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

/** A real pointer gesture: the move Recharts reads the active index from, then the click. */
async function clickAt(el: Element, clientX: number, clientY: number) {
  fireEvent.mouseMove(el, { clientX, clientY });
  await flushFrame();
  fireEvent.click(el, { clientX, clientY });
  await flushFrame();
}

async function clickRect(rect: Element) {
  const at = (from: string, size: string) => Number(rect.getAttribute(from)) + Number(rect.getAttribute(size)) / 2;
  await clickAt(rect, at('x', 'width'), at('y', 'height'));
}

/** Clicks the `index`-th point of a line or area, whose path is `M x,y C … x,y`, or `M x,y L x,y` for two points. */
async function clickPoint(curve: Element, index: number) {
  const path = curve.getAttribute('d') ?? '';
  const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
  // `M` carries one point; each following `C` carries three, and each `L` one.
  const at = index * (path.includes('C') ? 6 : 2);
  await clickAt(curve, numbers[at], numbers[at + 1]);
}

const nth = (root: HTMLElement, selector: string, index: number) => {
  const el = root.querySelectorAll(selector)[index];
  expect(el, `${selector} #${index}`).toBeTruthy();
  return el;
};

const FAMILIES: Record<string, { mark: string; click: (root: HTMLElement, index: number) => Promise<void> }> = {
  bar: {
    mark: '.recharts-bar .recharts-rectangle',
    click: (root, i) => clickRect(nth(root, '.recharts-bar .recharts-rectangle', i)),
  },
  'horizontal-bar': {
    mark: '.recharts-bar .recharts-rectangle',
    click: (root, i) => clickRect(nth(root, '.recharts-bar .recharts-rectangle', i)),
  },
  combo: {
    mark: '.recharts-bar .recharts-rectangle',
    click: (root, i) => clickRect(nth(root, '.recharts-bar .recharts-rectangle', i)),
  },
  line: { mark: '.recharts-line-curve', click: (root, i) => clickPoint(nth(root, '.recharts-line-curve', 0), i) },
  area: { mark: '.recharts-area-curve', click: (root, i) => clickPoint(nth(root, '.recharts-area-curve', 0), i) },
  pie: { mark: '.recharts-sector', click: async (root, i) => { fireEvent.click(nth(root, '.recharts-sector', i)); } },
  donut: { mark: '.recharts-sector', click: async (root, i) => { fireEvent.click(nth(root, '.recharts-sector', i)); } },
  funnel: { mark: '.recharts-trapezoid', click: async (root, i) => { fireEvent.click(nth(root, '.recharts-trapezoid', i)); } },
  treemap: {
    mark: '.recharts-treemap-depth-1',
    click: async (root, i) => { fireEvent.click(nth(root, '.recharts-treemap-depth-1', i).querySelector('rect')!); },
  },
  // Node 0 is the total the flows leave from.
  sankey: { mark: '.recharts-sankey-node', click: async (root, i) => { fireEvent.click(nth(root, '.recharts-sankey-node', i + 1)); } },
};

async function draw(chartType: string, type: string, groups = COUNTS.length) {
  const openRecordList = vi.fn();
  const { container } = render(
    <DrillNavigationProvider value={{ openRecordList }}>
      <ObjectChart
        schema={{
          type: 'object-chart',
          chartType,
          objectName: 'lead',
          xAxisKey: 'group',
          aggregate: { function: 'count', groupBy: 'group' },
          series: [{ dataKey: 'count' }],
          isAnimationActive: false,
          drillDown: { enabled: true, target: 'navigate' },
        } as any}
        dataSource={dataSource(type, groups)}
      />
    </DrillNavigationProvider>,
  );
  const family = FAMILIES[chartType];
  await waitFor(() => expect(container.querySelector(family.mark)).toBeTruthy(), { timeout: 10_000 });
  await flushFrame();
  return { container, openRecordList, family };
}

async function openedBy(chartType: string, type: string, index: number, groups?: number) {
  const { container, openRecordList, family } = await draw(chartType, type, groups);
  await family.click(container, index);
  await waitFor(() => expect(openRecordList).toHaveBeenCalledTimes(1));
  return openRecordList.mock.calls[0];
}

beforeEach(() => {
  // The option-colour probe reads the object's metadata off the global `fetch`.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ObjectChart — a click on one of two groups of the same name', () => {
  it.each(['user', 'tree', 'lookup', 'master_detail'])('opens the clicked record\'s own list for a %s field', async (type) => {
    expect(await openedBy('bar', type, 0)).toEqual(['lead', { group: 'idA' }]);
    cleanup();
    expect(await openedBy('bar', type, 1)).toEqual(['lead', { group: 'idB' }]);
  });

  it.each(Object.keys(FAMILIES))('does so on a %s chart', async (chartType) => {
    expect(await openedBy(chartType, 'user', 0)).toEqual(['lead', { group: 'idA' }]);
    cleanup();
    expect(await openedBy(chartType, 'user', 1)).toEqual(['lead', { group: 'idB' }]);
  });

  // recharts takes the positions of two repeated labels for a numeric range, so
  // a chart of just these two had no active row to click or to hover.
  it.each(Object.keys(FAMILIES))('does so on a %s chart that has only those two groups', async (chartType) => {
    expect(await openedBy(chartType, 'user', 0, 2)).toEqual(['lead', { group: 'idA' }]);
    cleanup();
    expect(await openedBy(chartType, 'user', 1, 2)).toEqual(['lead', { group: 'idB' }]);
  });

  it.each(['bar', 'horizontal-bar', 'combo'])('names both groups on the axis and in the tooltip of such a %s chart', async (chartType) => {
    const { container } = await draw(chartType, 'user', 2);
    const texts = [...container.querySelectorAll('svg text')].map((el) => el.querySelector('tspan')?.textContent ?? el.textContent);
    expect(texts.filter((text) => text === 'Li Wei')).toHaveLength(2);

    const rect = nth(container, '.recharts-bar .recharts-rectangle', 1);
    const at = (from: string, size: string) => Number(rect.getAttribute(from)) + Number(rect.getAttribute(size)) / 2;
    fireEvent.mouseMove(rect, { clientX: at('x', 'width'), clientY: at('y', 'height') });
    await flushFrame();
    const tooltip = container.querySelector('.recharts-tooltip-wrapper')?.textContent ?? '';
    expect(tooltip).toContain('Li Wei');
    expect(tooltip).toContain('4');
  });

  it('CONTROL — a group whose name is its own is still found by that name', async () => {
    expect(await openedBy('bar', 'user', 2)).toEqual(['lead', { group: 'idC' }]);
  });
});
