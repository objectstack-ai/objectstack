/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47737 — the `bar-chart` block draws in a Recharts container of its
 * own, so it needs the print class of `ChartContainer` itself.
 * `e2e/print-dashboard-47737.spec.ts` measures it in Chromium.
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';

import { CHART_PAPER_CLASS } from './ChartContainerImpl';
import ChartImpl from './ChartImpl';

describe('the bar-chart block on paper (objectstack#47737)', () => {
  it("takes the shared print class on the box around its drawing, beside the author's own", () => {
    const { container } = render(<ChartImpl data={[{ name: 'A', value: 1 }]} className="mt-4" />);
    const box = container.querySelector('.recharts-responsive-container')?.parentElement;
    expect(box).toHaveClass(...CHART_PAPER_CLASS.split(' '), 'mt-4');
  });
});
