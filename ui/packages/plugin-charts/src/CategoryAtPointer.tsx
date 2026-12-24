/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { getRelativeCoordinate, usePlotArea, useXAxisScale, useYAxisScale } from 'recharts';

/**
 * The index in the chart's `data` of the category under a pointer event the
 * chart itself handed over, or `undefined` where the event is over none.
 */
export type LocateCategory = (event: React.MouseEvent<HTMLElement>) => number | undefined;

/**
 * Whether a chart-level callback was handed an event with a position in it.
 * Its `currentTarget` is the chart's wrapper, which the position is relative to.
 */
export function hasPointerPosition(event: unknown): event is React.MouseEvent<HTMLElement> {
  const e = event as Partial<React.MouseEvent<HTMLElement>> | null | undefined;
  return e != null && typeof e === 'object' && typeof e.clientX === 'number' && e.currentTarget != null;
}

/**
 * Answers which category a click landed on from the click's own position.
 *
 * Recharts reports the chart's ACTIVE category with a click, and moves that on
 * the animation frame after a pointer move. A tap sends its move and its click
 * together, so there the active category is still the one tapped before, or
 * none. The rule here is the one recharts picks its active category by: inside
 * the plot area, the category whose centre is nearest.
 *
 * Rendered as a child of a cartesian chart, because the scales are only
 * readable there. It draws nothing.
 */
export function CategoryAtPointer({
  locateRef,
  axisValues,
  categoriesRunDown,
}: {
  locateRef: React.Ref<LocateCategory>;
  /** The category-axis value of every row, in `data` order. */
  axisValues: readonly unknown[];
  categoriesRunDown: boolean;
}) {
  const xScale = useXAxisScale();
  const yScale = useYAxisScale();
  const plot = usePlotArea();
  const scale = categoriesRunDown ? yScale : xScale;

  React.useImperativeHandle(
    locateRef,
    () => (event) => {
      if (!scale || !plot) return undefined;
      const { relativeX, relativeY } = getRelativeCoordinate(event);
      const inPlot =
        relativeX >= plot.x && relativeX <= plot.x + plot.width &&
        relativeY >= plot.y && relativeY <= plot.y + plot.height;
      if (!inPlot) return undefined;
      const position = categoriesRunDown ? relativeY : relativeX;
      let nearest: number | undefined;
      let nearestDistance = Infinity;
      axisValues.forEach((value, index) => {
        // A row the axis does not show (outside a brushed range) has no place.
        const centre = scale(value, { position: 'middle' });
        if (centre == null) return;
        const distance = Math.abs(centre - position);
        if (distance < nearestDistance) {
          nearest = index;
          nearestDistance = distance;
        }
      });
      return nearest;
    },
    [scale, plot, axisValues, categoriesRunDown],
  );

  return null;
}
