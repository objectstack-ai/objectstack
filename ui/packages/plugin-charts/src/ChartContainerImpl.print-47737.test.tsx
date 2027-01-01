/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47737 — a printed chart kept the pixel width it was drawn at on
 * screen. happy-dom runs no print media, so this pins the classes that undo it,
 * and that they apply to paper alone; `e2e/print-dashboard-47737.spec.ts`
 * measures the drawing in Chromium.
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';

import { CHART_PAPER_CLASS, ChartContainer } from './ChartContainerImpl';

describe('ChartContainer on paper (objectstack#47737)', () => {
  it('gives the boxes Recharts sized in pixels the size of their place, in print only', () => {
    const { container } = render(
      <ChartContainer config={{}} className="h-full">
        <div />
      </ChartContainer>,
    );
    const classes = (container.querySelector('[data-slot="chart"]')?.getAttribute('class') ?? '').split(/\s+/);
    const recharts = classes.filter((name) => /recharts-(responsive|wrapper|legend|tooltip)/.test(name));

    expect(recharts).toEqual([
      'print:[&_.recharts-responsive-container>div]:size-full!',
      'print:[&_.recharts-wrapper]:size-full!',
      'print:[&_.recharts-wrapper>svg]:size-full!',
      'print:[&_.recharts-legend-wrapper]:inset-x-0!',
      'print:[&_.recharts-legend-wrapper]:w-auto!',
      'print:[&_:is(.recharts-tooltip-wrapper,.recharts-tooltip-cursor)]:hidden!',
    ]);
    expect(recharts.join(' ')).toBe(CHART_PAPER_CLASS);
    // The console's print sheet sets `height: auto` on every `h-full` box under
    // `main`; a print class spelled with it would undo the chart's own height.
    expect(recharts.filter((name) => name.includes('h-full'))).toEqual([]);
  });
});
