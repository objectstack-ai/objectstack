/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The title on a gantt bar can be read on every fill (objectstack#47267).
 *
 * The bar is drawn from authored items, then its classes are resolved against
 * the palette Tailwind ships: resting and under the pointer, light and dark.
 * A fill or a text colour that changes is measured again, not compared with a
 * copied class name.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { contrastRatio } from '@object-ui/core';
import { TimelineRenderer } from '../renderer';

const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const palette = fs.readFileSync(path.join(uiRoot, 'node_modules/tailwindcss/theme.css'), 'utf8');

/** An `oklch()` colour as the sRGB hex a screen paints. */
function oklchToHex(lightness: number, chroma: number, hue: number): string {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return '#' + [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((linear) => {
    const v = Math.min(1, Math.max(0, linear));
    const channel = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(channel * 255).toString(16).padStart(2, '0');
  }).join('');
}

/** A palette name (`blue-500`, `white`) as hex. */
function colourOf(name: string): string {
  const value = new RegExp(`--color-${name}:\\s*([^;]+);`).exec(palette)?.[1].trim();
  if (value && /^#[0-9a-f]{3}$/.test(value)) return value.replace(/[0-9a-f]/g, '$&$&');
  const oklch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value ?? '');
  if (!oklch) throw new Error(`no palette colour "${name}" (read: ${value})`);
  return oklchToHex(Number(oklch[1]) / 100, Number(oklch[2]), Number(oklch[3]));
}

/** The palette colour `property` takes on `el` in a state, or `undefined` when no class sets one. */
function painted(el: Element, property: 'bg' | 'text', dark: boolean, hover: boolean): string | undefined {
  let winner: { name: string; weight: number } | undefined;
  for (const token of el.classList) {
    const parts = token.split(':');
    const name = new RegExp(`^${property}-(white|black|[a-z]+-\\d+)$`).exec(parts.pop()!)?.[1];
    if (!name) continue;
    const unknown = parts.filter((p) => p !== 'dark' && p !== 'hover');
    if (unknown.length > 0) throw new Error(`this test does not resolve "${token}"`);
    if ((parts.includes('dark') && !dark) || (parts.includes('hover') && !hover)) continue;
    if (!winner || parts.length >= winner.weight) winner = { name, weight: parts.length };
  }
  return winner && colourOf(winner.name);
}

const VARIANTS = ['default', 'success', 'warning', 'danger', 'info'] as const;
const STATES = [
  { theme: 'light', pointer: 'away', dark: false, hover: false },
  { theme: 'light', pointer: 'over the bar', dark: false, hover: true },
  { theme: 'dark', pointer: 'away', dark: true, hover: false },
  { theme: 'dark', pointer: 'over the bar', dark: true, hover: true },
];

function drawBar(variant: string | undefined) {
  render(
    <TimelineRenderer
      schema={{
        type: 'timeline',
        variant: 'gantt',
        items: [{
          label: 'Website',
          items: [{ title: 'Design phase', startDate: '2024-01-01', endDate: '2024-01-31', variant }],
        }],
      } as any}
    />,
  );
  const title = screen.getByText('Design phase');
  return { title, bar: title.parentElement! };
}

describe('the title on a gantt bar (objectstack#47267)', () => {
  describe.each(VARIANTS)('variant %s', (variant) => {
    it.each(STATES)('reads at 4.5:1 in the $theme theme, pointer $pointer', ({ dark, hover }) => {
      const { title, bar } = drawBar(variant);
      const fill = painted(bar, 'bg', dark, hover);
      const text = painted(title, 'text', dark, hover) ?? painted(bar, 'text', dark, hover);
      expect(fill).toBeDefined();
      expect(text).toBeDefined();
      expect(contrastRatio(text!, fill!)).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('draws an item without a variant as the default bar', () => {
    const { bar } = drawBar(undefined);
    expect(bar).toHaveClass('bg-blue-500', 'text-black');
  });
});
