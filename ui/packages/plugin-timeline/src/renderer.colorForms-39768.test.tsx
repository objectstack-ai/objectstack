/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39768: the light fill of a marker and of an option chip is made
 * from the stored color. Two digits appended to it are the same color only for
 * `#rrggbb`: `#1574` would become `#157433`, an opaque green.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TimelineRenderer } from './renderer';

const COLORS = ['#157', '#1574', '#1155dd', '#1155dd44', 'rgb(1, 2, 3)'];

// Read from the markup React writes: a test DOM may drop a `color-mix()` it cannot parse.
const drawn = (item: Record<string, unknown>) =>
  renderToStaticMarkup(<TimelineRenderer schema={{ type: 'timeline', items: [{ title: 'Ship it', ...item }] } as never} />);

describe('the color of a timeline entry, in each form a color has', () => {
  it.each(COLORS)('a marker in %s is ringed in it and filled with a light tint of it', (color) => {
    expect(drawn({ color })).toContain(
      `background-color:color-mix(in srgb, ${color} 20%, transparent);border-color:${color}`,
    );
  });

  it.each(COLORS)('a chip in %s has that text and a light tint of it', (color) => {
    expect(drawn({ meta: [{ key: 'status', label: 'Open', color }] })).toContain(
      `background-color:color-mix(in srgb, ${color} 13%, transparent);color:${color};border-color:color-mix(in srgb, ${color} 33%, transparent)`,
    );
  });
});
