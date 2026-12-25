/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A click on a chart or a pivot over an object lists the records it counts
 * (objectstack#45268, objectstack#45269).
 *
 * The widget, its renderer, the record list and the adapter are the real ones.
 * Only `fetch` answers from memory: the grouped query counts RECORDS by bucket,
 * and the record list is whatever the filter in the request selects. An
 * assertion on the filter the widget hands to the list would stay green over a
 * condition the adapter drops, which is what listed every record.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { bucketDateKey, type BucketGranularity } from '@objectstack/spec/data';
import { ValueDataSource } from '@object-ui/core';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { ObjectPivotTable } from '@object-ui/plugin-dashboard';

// The marks sit behind a lazy boundary: load the module with the file.
import '../../../plugin-charts/src/AdvancedChartImpl';
import { ObjectChart } from '@object-ui/plugin-charts';

type Row = Record<string, unknown>;

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  stage: { type: 'text', label: 'Stage' },
  region: { type: 'text', label: 'Region' },
  closed_on: { type: 'date', label: 'Closed on' },
  signed_at: { type: 'datetime', label: 'Signed at' },
};

/** Each date group has a record on its first and its last day, and a neighbour one day (or one second) outside. */
const RECORDS: Row[] = [
  { id: 'a', name: 'a', stage: 'won', region: 'emea', closed_on: '2025-12-31', signed_at: '2025-12-31T23:59:59.000Z' },
  { id: 'b', name: 'b', stage: 'won', region: 'apac', closed_on: '2026-01-01', signed_at: '2026-01-01T00:00:00.000Z' },
  { id: 'c', name: 'c', stage: null, region: 'emea', closed_on: '2026-01-31', signed_at: '2026-01-31T23:59:59.999Z' },
  { id: 'd', name: 'd', stage: null, region: 'apac', closed_on: '2026-02-01', signed_at: '2026-02-01T00:00:00.000Z' },
  { id: 'e', name: 'e', stage: 'lost', region: 'emea', closed_on: '2026-03-31', signed_at: '2026-03-31T20:00:00.000Z' },
  { id: 'f', name: 'f', stage: 'lost', region: 'emea', closed_on: null, signed_at: null },
];

const json = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

const select = async (filter: unknown): Promise<Row[]> =>
  (await new ValueDataSource({ items: RECORDS }).find('deal', filter ? { $filter: filter as any } : {})).data as Row[];

/** The filter of every record list that was asked for. */
let listed: unknown[] = [];
/** What each group of the drawn answer counts, in the order it was answered. */
let counted: number[] = [];

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://test.local');
  if (url.pathname.endsWith('/discovery')) return json({ capabilities: {}, routes: {} });
  if (url.pathname.includes('/meta/')) return json({ name: 'deal', label: 'Deal', fields: FIELDS });
  if (url.pathname.endsWith('/data/deal/query')) {
    const { groupBy: [group], where } = JSON.parse(String(init?.body));
    const { field, dateGranularity, alias = field } = group as { field: string; dateGranularity?: BucketGranularity; alias?: string };
    const counts = new Map<unknown, number>();
    for (const record of await select(where)) {
      const key = dateGranularity ? bucketDateKey(record[field], dateGranularity) : record[field];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    counted = [...counts.values()];
    return json({ object: 'deal', records: [...counts].map(([key, count]) => ({ [alias]: key, count })) });
  }
  if (url.pathname.endsWith('/data/deal')) {
    const filter = JSON.parse(url.searchParams.get('filter') ?? 'null');
    listed.push(filter);
    const records = await select(filter);
    return json({ object: 'deal', records, total: records.length, hasMore: false });
  }
  return json({});
}

const measure = HTMLElement.prototype.getBoundingClientRect;

beforeEach(() => {
  listed = [];
  // The chart draws only in a box with a size, and no layout runs here.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.classList.contains('recharts-responsive-container') ? new DOMRect(0, 0, 640, 320) : measure.call(this);
  };
  vi.stubGlobal('fetch', vi.fn(answer));
});
afterEach(() => {
  cleanup();
  HTMLElement.prototype.getBoundingClientRect = measure;
  vi.unstubAllGlobals();
});

const flushFrame = () => act(async () => {
  // The library measures in one frame and draws in the next.
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
});

const adapterOf = () => new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: vi.fn(answer), autoReconnect: false });
const sheet = () => document.querySelector('[role="dialog"]');

/** Runs a click; answers the drawer's heading and the ids its record list asked for. */
async function drawerOf(click: () => void): Promise<[heading: string, ids: string]> {
  listed = [];
  click();
  await waitFor(() => expect(listed.length).toBeGreaterThan(0));
  const heading = sheet()!.querySelector('h2')!.textContent!;
  const ids = (await select(listed.at(-1))).map((record) => record.id).join('');
  fireEvent.keyDown(sheet()!, { key: 'Escape' });
  await waitFor(() => expect(sheet()).toBeNull());
  return [heading, ids];
}

/** Clicks every slice of a pie over `deal`. Each lists as many records as it counts. */
async function slices(groupBy: Row, schema: Row = {}) {
  const { container } = render(
    <ObjectChart
      schema={{
        type: 'object-chart', chartType: 'pie', objectName: 'deal', isAnimationActive: false,
        aggregate: { function: 'count', groupBy }, series: [{ dataKey: 'count' }], drillDown: {}, ...schema,
      } as any}
      dataSource={adapterOf()}
    />,
  );
  const sectors = () => container.querySelectorAll('.recharts-sector');
  await waitFor(() => expect(sectors().length).toBeGreaterThan(0));
  await flushFrame();
  const drawers: Array<[string, string]> = [];
  for (let i = 0; i < sectors().length; i++) drawers.push(await drawerOf(() => fireEvent.click(sectors()[i])));
  expect(drawers.map(([, ids]) => ids.length)).toEqual(counted);
  return drawers;
}

describe('a click on a group without a value (objectstack#45268)', () => {
  const stage = { field: 'stage' };
  const authored = { drillDown: { filter: { stage: '${event.category}' } } };

  it('lists the records without a value, with the filter left out and with an authored one', async () => {
    const all = [['Won', 'ab'], ['(None)', 'cd'], ['Lost', 'ef']];
    expect(await slices(stage)).toEqual(all);
    cleanup();
    expect(await slices(stage, authored)).toEqual(all);
  });

  it.each([
    ['the array form', [['region', '=', 'emea']]],
    ['the object form', { region: 'emea' }],
  ])('keeps the filter on the chart, in %s', async (_form, filter) => {
    const emea = [['Won', 'a'], ['(None)', 'c'], ['Lost', 'ef']];
    expect(await slices(stage, { filter })).toEqual(emea);
    cleanup();
    expect(await slices(stage, { filter, ...authored })).toEqual(emea);
  });

  it('tells the records that store an empty text from those without a value', async () => {
    RECORDS.push({ id: 'g', name: 'g', stage: '', region: 'emea' });
    try {
      expect((await slices(stage)).map(([, ids]) => ids)).toEqual(['ab', 'cd', 'ef', 'g']);
      cleanup();
      expect((await slices(stage, authored)).map(([, ids]) => ids)).toEqual(['ab', 'cd', 'ef', 'g']);
    } finally {
      RECORDS.pop();
    }
  });

  it('on a pivot, lists the records without a value in the clicked cell or column', async () => {
    render(
      <ObjectPivotTable
        schema={{
          type: 'pivot', objectName: 'deal', rowField: 'region', columnField: 'stage', valueField: 'id', aggregation: 'count',
          showColumnTotals: true, data: RECORDS, filter: { region: 'emea' }, drillDown: {},
        } as any}
        dataSource={adapterOf()}
      />,
    );
    const drill = (name: string) => {
      const target = [...document.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label') === name);
      return drawerOf(() => fireEvent.click(target!));
    };
    expect((await drill('Drill into region=emea, stage=(empty)'))[1]).toBe('c');
    expect((await drill('Drill into stage: (empty)'))[1]).toBe('c');
    expect((await drill('Drill into region=emea, stage=lost'))[1]).toBe('ef');
  });
});

describe('a click on a date group (objectstack#45269)', () => {
  const byPeriod: Array<[BucketGranularity, Array<[string, string]>]> = [
    ['day', [['2025-12-31', 'a'], ['2026-01-01', 'b'], ['2026-01-31', 'c'], ['2026-02-01', 'd'], ['2026-03-31', 'e'], ['(None)', 'f']]],
    ['week', [['2026-W01', 'ab'], ['2026-W05', 'cd'], ['2026-W14', 'e'], ['(None)', 'f']]],
    ['month', [['Dec 2025', 'a'], ['Jan 2026', 'bc'], ['Feb 2026', 'd'], ['Mar 2026', 'e'], ['(None)', 'f']]],
    ['quarter', [['2025-Q4', 'a'], ['2026-Q1', 'bcde'], ['(None)', 'f']]],
    ['year', [['2025', 'a'], ['2026', 'bcde'], ['(None)', 'f']]],
  ];

  it.each(byPeriod)('by %s, lists the records of that range, of a date and of a date-time field', async (dateGranularity, drawers) => {
    expect(await slices({ field: 'closed_on', dateGranularity })).toEqual(drawers);
    cleanup();
    expect(await slices({ field: 'signed_at', dateGranularity })).toEqual(drawers);
  });

  it('compares a date field with days and a date-time field with the UTC instants its groups were made by', async () => {
    const first = async (field: string) => {
      await slices({ field, dateGranularity: 'month' }, { filter: { region: 'apac', stage: 'won' } });
      cleanup();
      return JSON.stringify(listed.at(-1));
    };
    expect(await first('closed_on')).toContain('["closed_on",">=","2026-01-01"],["closed_on","<","2026-02-01"]');
    expect(await first('signed_at')).toContain('["signed_at",">=","2026-01-01T00:00:00.000Z"],["signed_at","<","2026-02-01T00:00:00.000Z"]');
  });

  it('reads the clicked range in an authored filter, and the stored field under an alias', async () => {
    const authored = { drillDown: { filter: { closed_on: '${event.category}' } } };
    const ids = async (...args: Parameters<typeof slices>) => (await slices(...args)).map(([, listedIds]) => listedIds);
    expect(await ids({ field: 'closed_on', dateGranularity: 'quarter' }, authored)).toEqual(['a', 'bcde', 'f']);
    cleanup();
    expect(await ids({ field: 'closed_on', dateGranularity: 'quarter', alias: 'period' })).toEqual(['a', 'bcde', 'f']);
  });
});
