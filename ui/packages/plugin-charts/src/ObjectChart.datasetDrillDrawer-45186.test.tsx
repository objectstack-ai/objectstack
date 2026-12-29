/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The drawer a chart opens itself (objectstack#45186, objectstack#45270): its
 * heading never says a measure's machine name, and it lists the dataset's own
 * object when a dataset chart names none.
 *
 * The chart is drawn by the real renderer and the marks are really clicked.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { DrillNavigationProvider } from '@object-ui/react';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<any>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { width: 480, height: 320 }),
  };
});

// The marks sit behind a lazy boundary: load the module with the file.
import './AdvancedChartImpl';
import { ObjectChart } from './ObjectChart';

type Row = Record<string, unknown>;

const RECT = '.recharts-bar .recharts-rectangle';
const BY_STAGE: Row[] = [{ stage: 'won', deal_count: 3 }, { stage: null, deal_count: 1 }];
const TWO_MEASURES: Row[] = [{ stage: 'won', deal_count: 3, hot_count: 2 }];
const BY_STAGE_AND_OWNER: Row[] = [{ stage: 'won', owner: 'Ada', deal_count: 3 }, { stage: 'won', owner: 'Bo', deal_count: 1 }];
const LABELS = [
  { name: 'deal_count', type: 'number', label: 'Deals' },
  { name: 'hot_count', type: 'number', label: 'Hot deals' },
];

const RecordList = ({ schema }: { schema: { objectName: string; filter: Row } }) =>
  <output>{JSON.stringify([schema.objectName, schema.filter])}</output>;

beforeEach(() => {
  ComponentRegistry.register('object-data-table', RecordList as never);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
});
afterEach(() => {
  cleanup();
  ComponentRegistry.unregister('object-data-table');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flushFrame = async () => {
  await act(async () => {
    // The library measures in one frame and draws in the next.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
};

interface Drawing {
  chartType?: string;
  mark?: string;
  rows?: Row[];
  schema?: Row;
  answer?: Row;
  navigation?: React.ComponentProps<typeof DrillNavigationProvider>['value'];
}

/** A chart bound to a dataset over `deal`. It names no object unless `schema` does. */
async function draw({ chartType = 'bar', mark = RECT, rows = BY_STAGE, schema = {}, answer = {}, navigation = {} }: Drawing = {}) {
  const dimensions = Object.keys(rows[0]).filter((key) => !key.endsWith('_count'));
  const values = Object.keys(rows[0]).filter((key) => key.endsWith('_count'));
  const { container } = render(
    <DrillNavigationProvider value={navigation}>
      <ObjectChart
        schema={{ type: 'object-chart', chartType, dataset: 'deals', dimensions, values, isAnimationActive: false, drillDown: {}, ...schema } as any}
        dataSource={{
          queryDataset: vi.fn(async () => ({
            object: 'deal',
            rows,
            fields: LABELS,
            drillRawRows: rows,
            dimensionFields: Object.fromEntries(dimensions.map((dim) => [dim, dim])),
            drillScopes: { deal_count: {}, hot_count: { hot: true } },
            ...answer,
          })),
          aggregate: vi.fn(async () => rows),
          find: vi.fn(async () => ({ data: [] })),
          getObjectSchema: vi.fn(async () => ({ fields: {} })),
        }}
      />
    </DrillNavigationProvider>,
  );
  await waitFor(() => expect(container.querySelector(mark)).toBeTruthy());
  await flushFrame();
  const click = async (index = 0) => {
    const el = container.querySelectorAll(mark)[index];
    const at = (from: string, size: string) => Number(el.getAttribute(from)) + Number(el.getAttribute(size)) / 2;
    const point = { clientX: at('x', 'width'), clientY: at('y', 'height') };
    fireEvent.mouseMove(el, point);
    await flushFrame();
    fireEvent.click(el, point);
    await flushFrame();
  };
  return { container, click };
}

const dialog = () => document.querySelector('[role="dialog"]');
/** The drawer that is open: its heading, the object it lists and the filter. */
const opened = async () => {
  await waitFor(() => expect(dialog()?.querySelector('output')).toBeTruthy());
  const [objectName, filter] = JSON.parse(dialog()!.querySelector('output')!.textContent!);
  return { heading: dialog()!.querySelector('h2')!.textContent, objectName, filter };
};
const heading = async (drawing: Drawing, index = 0) => {
  await (await draw(drawing)).click(index);
  const { heading: text } = await opened();
  cleanup();
  return text;
};

const WON = { stage: 'won' };
const OBJECT = { schema: { objectName: 'deal' } };

describe('the heading of a dataset chart\'s own drawer (objectstack#45186)', () => {
  it('with one grouping and one measure it says the clicked group only', async () => {
    expect(await heading(OBJECT)).toBe('won');
    expect(await heading(OBJECT, 1)).toBe('(None)');
    expect(await heading({ ...OBJECT, chartType: 'pie', mark: '.recharts-sector' })).toBe('won');
  });

  it('with several measures it says the clicked one by its label', async () => {
    expect(await heading({ ...OBJECT, rows: TWO_MEASURES })).toBe('won × Deals');
    expect(await heading({ ...OBJECT, rows: TWO_MEASURES }, 1)).toBe('won × Hot deals');
  });

  it('a measure without a label of its own is left out, never said by its machine name', async () => {
    const fields = [{ name: 'deal_count', type: 'number' }, { name: 'hot_count', type: 'number', label: 'hot_count' }];
    expect(await heading({ ...OBJECT, rows: TWO_MEASURES, answer: { fields } })).toBe('won');
    expect(await heading({ ...OBJECT, rows: TWO_MEASURES, answer: { fields } }, 1)).toBe('won');
    expect(await heading({ ...OBJECT, rows: TWO_MEASURES, answer: { fields: undefined } })).toBe('won');
  });

  it('with two groupings it says both groups, as before', async () => {
    expect(await heading({ ...OBJECT, rows: BY_STAGE_AND_OWNER }, 1)).toBe('won × Bo');
  });

  it('an authored title reads the same values as before, and one that comes out blank gives way to the heading', async () => {
    const titled = (title: string): Drawing => ({ schema: { objectName: 'deal', drillDown: { title } } });
    expect(await heading(titled('${event.category} by ${event.series}'))).toBe('won by deal_count');
    expect(await heading(titled('${event.rowLabel}'))).toBe('won');
  });
});

describe('the heading of the drawer of a chart over an object (objectstack#45270)', () => {
  const over = (series: Row[], rows: Row[], schema: Row = {}): Drawing => ({
    rows,
    schema: { dataset: undefined, objectName: 'deal', aggregate: { function: 'count', field: 'deal_count', groupBy: 'stage' }, series, ...schema },
  });
  const ONE: Row[] = [{ stage: 'won', deal_count: 3 }, { stage: null, deal_count: 1 }];

  it('with one measure it says the clicked group only, whether or not the measure has a label', async () => {
    expect(await heading(over([{ dataKey: 'deal_count' }], ONE))).toBe('Won');
    expect(await heading(over([{ dataKey: 'deal_count', label: 'Deals' }], ONE))).toBe('Won');
    expect(await heading({ ...over([{ dataKey: 'deal_count' }], ONE), chartType: 'pie', mark: '.recharts-sector' })).toBe('Won');
  });

  it('names the group without a value', async () => {
    expect(await heading(over([{ dataKey: 'deal_count' }], ONE), 1)).toBe('(None)');
  });

  it('with several measures it says the clicked one by its label, and leaves out one that has none', async () => {
    const series = [{ dataKey: 'deal_count', label: 'Deals' }, { dataKey: 'hot_count' }];
    expect(await heading(over(series, TWO_MEASURES))).toBe('Won × Deals');
    expect(await heading(over(series, TWO_MEASURES), 1)).toBe('Won');
  });

  it('an authored title reads the same values as before', async () => {
    expect(await heading(over([{ dataKey: 'deal_count' }], ONE, { drillDown: { title: 'At ${event.category}${event.categoryLabel}.' } }), 1)).toBe('At .');
    const titled = (title: string) => over([{ dataKey: 'deal_count', label: 'Deals' }], ONE, { drillDown: { title } });
    expect(await heading(titled('${event.category} by ${event.series}'))).toBe('won by deal_count');
    expect(await heading(titled('${event.categoryLabel}: ${event.value}'))).toBe('Won: 3');
  });

  it('a click beside every bar names no group and opens nothing', async () => {
    const { container } = await draw(over([{ dataKey: 'deal_count' }], ONE));
    const surface = container.querySelector('.recharts-wrapper')!;
    fireEvent.mouseMove(surface, { clientX: 1, clientY: 1 });
    await flushFrame();
    fireEvent.click(surface, { clientX: 1, clientY: 1 });
    await flushFrame();
    expect(dialog()).toBeNull();
  });
});

describe('the records a dataset chart without an objectName opens (objectstack#45186)', () => {
  it('lists the object the answer names, with one grouping and with two', async () => {
    await (await draw()).click();
    expect(await opened()).toEqual({ heading: 'won', objectName: 'deal', filter: WON });
    cleanup();
    await (await draw({ rows: BY_STAGE_AND_OWNER })).click();
    expect(await opened()).toEqual({ heading: 'won × Ada', objectName: 'deal', filter: { $and: [WON, { owner: 'Ada' }] } });
  });

  it('an objectName the author wrote still wins', async () => {
    await (await draw({ schema: { objectName: 'opportunity' } })).click();
    expect((await opened()).objectName).toBe('opportunity');
  });

  it('"Open in list" and target: navigate go to that object, and ask about it', async () => {
    const navigation = { openRecordList: vi.fn(), canOpenRecordList: vi.fn(() => true) };
    await (await draw({ navigation })).click();
    await opened();
    fireEvent.click(document.querySelector('[data-testid="drill-open-in-list"]')!);
    expect(navigation.openRecordList).toHaveBeenCalledExactlyOnceWith('deal', WON);
    cleanup();

    navigation.openRecordList.mockClear();
    await (await draw({ navigation, schema: { drillDown: { target: 'navigate' } } })).click();
    await waitFor(() => expect(navigation.openRecordList).toHaveBeenCalledExactlyOnceWith('deal', WON));
    expect(dialog()).toBeNull();
    expect(navigation.canOpenRecordList).toHaveBeenLastCalledWith('deal', WON);
  });

  it('is not offered as clickable, and opens nothing, when the answer names no object', async () => {
    const surface = (container: HTMLElement) => container.querySelector<HTMLElement>('.recharts-wrapper')!.style.cursor;
    expect(surface((await draw()).container)).toBe('pointer');
    cleanup();
    for (const drillDown of [{}, { filter: { phase: '${event.category}' } }]) {
      const { container, click } = await draw({ answer: { object: undefined }, schema: { drillDown } });
      expect(surface(container)).not.toBe('pointer');
      await click();
      expect(dialog()).toBeNull();
      cleanup();
    }
  });
});

describe('a mark of a balance measure (objectstack#46444)', () => {
  it('lists by the range the balance read, without the period of the chart', async () => {
    const { click } = await draw({
      schema: { filter: { day: { $gte: '2026-03-01', $lte: '2026-03-31' }, kind: 'buy' } },
      answer: { balanceDrillRanges: BY_STAGE.map(() => ({ deal_count: { posted: { field: 'day', lt: '2026-03-01' } } })) },
    });
    await click();
    const filter = JSON.stringify((await opened()).filter);
    expect(filter).toContain('"day":{"$lt":"2026-03-01"}');
    expect(filter).toContain('"kind":"buy"');
    expect(filter).toContain('"stage":"won"');
    expect(filter).not.toContain('$gte');
    expect(filter).not.toContain('2026-03-31');
  });

  it('opens nothing for a mark its own row states no range for (objectstack#46472)', async () => {
    const range = { deal_count: { posted: { field: 'day', lt: '2026-03-01' } } };
    const { click } = await draw({
      answer: { balanceDrillRanges: BY_STAGE.map((row) => (row.stage === 'won' ? {} : range)) },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await click();
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('no record list matches')));
    expect(dialog()).toBeNull();
    warn.mockRestore();
  });
});
