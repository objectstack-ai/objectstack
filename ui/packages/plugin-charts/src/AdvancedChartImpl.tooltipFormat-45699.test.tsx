/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chart tooltip prints a value in the full format of the measure its series
 * plots, as the table of the same measure does (objectstack#45699): each chart
 * family, each series of a combined chart by its own measure, and a 0 as a
 * value. A measure with no format keeps the plain number.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { formatMeasure } from '@object-ui/core';
import AdvancedChartImpl from './AdvancedChartImpl';
import type { MeasureValueFormat } from './normalizeChartSchema';

const BOX = { width: 520, height: 320 };

vi.mock('recharts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, any>;
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => React.cloneElement(children, { ...BOX, style: BOX }),
  };
});

afterEach(cleanup);

const PERCENT: MeasureValueFormat = { format: '0.0%', percentScale: 'fraction' };
const AMOUNT: MeasureValueFormat = { format: '0,0.00', currency: 'CNY' };
const QUANTITY: MeasureValueFormat = { format: '0,0.000' };

type Series = { dataKey: string; label?: string; measureFormat?: MeasureValueFormat } & Record<string, unknown>;

/** Draw `chartType`, put the pointer on the mark at `selector`, read the tooltip. */
async function tooltipOf(
  chartType: string,
  data: Record<string, unknown>[],
  series: Series[],
  selector: string,
): Promise<string> {
  const { container } = render(
    <AdvancedChartImpl
      {...({
        chartType,
        data,
        xAxisKey: 'stage',
        series,
        config: Object.fromEntries(series.map((s) => [s.dataKey, { label: s.label ?? s.dataKey }])),
        isAnimationActive: false,
      } as any)}
    />,
  );
  const mark = container.querySelector(selector);
  expect(mark, `${chartType} draws ${selector}`).not.toBeNull();
  // A mark with its own hover (a slice, a leaf, a link) takes `mouseOver`; a
  // cartesian chart reads the pointer's place over its surface.
  fireEvent.mouseOver(mark!, { clientX: 230, clientY: 120 });
  fireEvent.mouseMove(mark!, { clientX: 230, clientY: 120 });
  return waitFor(() => {
    const text = container.querySelector('.recharts-tooltip-wrapper')?.textContent;
    expect(text, `the ${chartType} tooltip is open`).toBeTruthy();
    return text!;
  });
}

/** Three categories of one value, so whichever one the pointer meets reads the same. */
const rowsOf = (value: number) => ['Open', 'Won', 'Lost'].map((stage) => ({ stage, value }));

const FAMILIES: Array<[string, string]> = [
  ['bar', '.recharts-wrapper'],
  ['horizontal-bar', '.recharts-wrapper'],
  ['line', '.recharts-wrapper'],
  ['area', '.recharts-wrapper'],
  ['radar', '.recharts-wrapper'],
  ['combo', '.recharts-wrapper'],
  ['pie', '.recharts-pie-sector'],
  ['donut', '.recharts-pie-sector'],
  ['funnel', '.recharts-funnel-trapezoid'],
  ['treemap', '.recharts-treemap-depth-1 rect'],
  ['sankey', '.recharts-sankey-link, .recharts-sankey-links > *'],
];

describe('the tooltip prints a value in its measure’s full format (objectstack#45699)', () => {
  const MEASURES: Array<[string, number, MeasureValueFormat, string]> = [
    ['a percentage', 0.288, PERCENT, '28.8%'],
    ['an amount', 1234567.5, AMOUNT, 'CN¥1,234,567.50'],
    ['a quantity', 1234.5, QUANTITY, '1,234.500'],
  ];
  for (const [family, selector] of FAMILIES) {
    it.each(MEASURES)(`${family}: %s`, async (_name, value, measureFormat, shown) => {
      // The table of the measure prints the same text.
      expect(formatMeasure(value, measureFormat.format, measureFormat.currency, measureFormat.percentScale, 'en-US')).toBe(shown);
      const text = await tooltipOf(family, rowsOf(value), [{ dataKey: 'value', label: 'Value', measureFormat }], selector);
      expect(text).toContain(shown);
    });

    it(`${family}: a measure with no format keeps the plain number`, async () => {
      const text = await tooltipOf(family, rowsOf(0.288), [{ dataKey: 'value', label: 'Value' }], selector);
      expect(text).toContain('0.288');
    });
  }

  it('scatter: the plotted measure in its format, the x position as a plain number', async () => {
    const text = await tooltipOf(
      'scatter',
      [{ stage: 3, value: 0.288 }],
      [{ dataKey: 'value', label: 'Value', measureFormat: PERCENT }],
      '.recharts-scatter-symbol',
    );
    expect(text).toContain('28.8%');
    expect(text).toMatch(/3(?!%)/);
  });

  it('prints each series of a combined chart by its own measure', async () => {
    const text = await tooltipOf(
      'combo',
      [{ stage: 'Open', amount: 1234567.5, rate: 0.288, plain: 1234.5 }],
      [
        { dataKey: 'amount', label: 'Amount', chartType: 'bar', measureFormat: AMOUNT },
        { dataKey: 'rate', label: 'Rate', chartType: 'line', measureFormat: PERCENT },
        { dataKey: 'plain', label: 'Plain', chartType: 'line' },
      ],
      '.recharts-wrapper',
    );
    expect(text).toMatch(/AmountCN¥1,234,567\.50Rate28\.8%Plain1,234\.5$/);
  });

  it('shows a 0 as a value, with a format and without one', async () => {
    const text = await tooltipOf(
      'bar',
      [{ stage: 'Open', rate: 0, plain: 0 }],
      [
        { dataKey: 'rate', label: 'Rate', measureFormat: PERCENT },
        { dataKey: 'plain', label: 'Plain' },
      ],
      '.recharts-wrapper',
    );
    expect(text).toMatch(/Rate0\.0%Plain0$/);
  });

  it.each(['treemap', 'sankey'])('%s with two groups: the measure’s format on each leaf', async (family) => {
    const text = await tooltipOf(
      family,
      [{ stage: 'Open', east: 0.288, west: 0.125 }],
      [
        { dataKey: 'east', label: 'East', measureFormat: PERCENT },
        { dataKey: 'west', label: 'West', measureFormat: PERCENT },
      ],
      family === 'treemap' ? '.recharts-treemap-depth-2 rect' : '.recharts-sankey-link, .recharts-sankey-links > *',
    );
    expect(text).toMatch(/\d\.\d%/);
  });
});
