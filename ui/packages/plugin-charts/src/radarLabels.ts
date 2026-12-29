/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { useChartWidth, usePlotArea } from 'recharts';

/**
 * Room for a radar's category names.
 *
 * Recharts draws a radar at 80% of the largest circle that fits and prints each
 * name outside it, reserving nothing for the text, so on a narrow card the names
 * at the sides ran past the drawing and were cut. Here the circle gives way
 * first, down to {@link MIN_RADIUS_SHARE} of its usual size, and a name that
 * still does not fit ends in an ellipsis.
 */

/** Recharts' default `outerRadius` of a radar, as a share of the largest circle that fits. */
const DEFAULT_RADIUS_SHARE = 0.8;

/** The smallest a radar is drawn to make room for its names, as a share of its usual radius. */
const MIN_RADIUS_SHARE = 0.5;

/** How far outside the circle recharts starts a name: its angle axis's default tick size. */
const LABEL_GAP_PX = 8;

/** Below this cosine recharts centres a name on its spoke instead of running it outwards. */
const VERTICAL_SPOKE_EPSILON = 1e-5;

/** The size a radar is laid out in. */
export interface RadarBox {
  width: number;
  /** The radius of the largest circle that fits beside the margins and the legend. */
  maxRadius: number;
}

/** How far a spoke at `angle` degrees leans sideways, from 0 (vertical) to 1. */
const sidewaysOf = (angle: number): number => {
  const cos = Math.abs(Math.cos((angle * Math.PI) / 180));
  return cos < VERTICAL_SPOKE_EPSILON ? 0 : cos;
};

/**
 * The outer radius at which every name fits, or `undefined` where the usual one
 * already leaves room. Spokes are spread evenly from the top, one per name.
 */
export function radarOuterRadius(
  box: RadarBox,
  labels: readonly string[],
  widthOf: (label: string) => number,
): number | undefined {
  const usual = box.maxRadius * DEFAULT_RADIUS_SHARE;
  let radius = usual;
  labels.forEach((label, index) => {
    const sideways = sidewaysOf(90 - (360 * index) / labels.length);
    if (sideways === 0) return;
    radius = Math.min(radius, (box.width / 2 - widthOf(label)) / sideways - LABEL_GAP_PX);
  });
  return radius < usual ? Math.max(radius, usual * MIN_RADIUS_SHARE) : undefined;
}

/** `label` whole, or cut to end in an ellipsis where the spoke at `angle` leaves less room than it needs. */
export function fitRadarLabel(
  label: string,
  angle: number,
  box: RadarBox,
  outerRadius: number | undefined,
  widthOf: (label: string) => number,
): string {
  const sideways = sidewaysOf(angle);
  const radius = outerRadius ?? box.maxRadius * DEFAULT_RADIUS_SHARE;
  const room = sideways === 0 ? box.width : box.width / 2 - (radius + LABEL_GAP_PX) * sideways;
  if (widthOf(label) <= room) return label;
  const glyphs = Array.from(label);
  while (glyphs.length > 0 && widthOf(`${glyphs.join('')}…`) > room) glyphs.pop();
  return `${glyphs.join('').trimEnd()}…`;
}

/**
 * Reports the box the radar around it is laid out in, before the browser paints.
 * Rendered as a child of the chart, because the size is only readable there. It
 * draws nothing. The radius it leads to moves neither the box nor the legend,
 * so a report never causes another.
 */
export function RadarBoxReporter({
  onBox,
}: {
  onBox: React.Dispatch<React.SetStateAction<RadarBox | undefined>>;
}) {
  const width = useChartWidth();
  const plot = usePlotArea();
  const maxRadius = plot ? Math.min(plot.width, plot.height) / 2 : undefined;

  React.useLayoutEffect(() => {
    if (!width || !maxRadius) return;
    onBox((previous) =>
      previous?.width === width && previous.maxRadius === maxRadius ? previous : { width, maxRadius });
  }, [width, maxRadius, onBox]);

  return null;
}
