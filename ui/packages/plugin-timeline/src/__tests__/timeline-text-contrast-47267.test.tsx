/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The text of a timeline can be read in both themes: the title on a gantt bar
 * (objectstack#47267), and the months, row names, times and descriptions
 * around it (objectstack#47967).
 *
 * Each timeline is drawn from authored items, then the classes of a text and of
 * what lies behind it are resolved against the palette Tailwind ships and the
 * theme's own tokens, light and dark. A colour that changes is measured again,
 * not compared with a copied class name.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { contrastRatio } from '@object-ui/core';
import { TimelineRenderer } from '../renderer';

const uiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const themeSheet = fs.readFileSync(path.join(uiRoot, 'packages/components/src/index.css'), 'utf8');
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

type Rgb = [number, number, number];

const rgbOf = (hex: string): Rgb =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hexOf = (rgb: Rgb): string =>
  '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** A theme token (`muted-foreground`) as hex: the `:root` block, or the `.dark` one over it. */
function tokenOf(name: string, dark: boolean): string | undefined {
  const read = (selector: string): string | undefined => {
    const block = new RegExp(`^${selector} \\{([^}]*)\\}`, 'm').exec(themeSheet)?.[1];
    if (!block) throw new Error(`no "${selector}" block in the theme sheet`);
    return new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm').exec(block)?.[1];
  };
  const value = (dark ? read('\\.dark') : undefined) ?? read(':root');
  if (!value) return undefined;
  const hsl = /^([\d.]+) ([\d.]+)% ([\d.]+)%$/.exec(value.trim());
  if (!hsl) throw new Error(`this test does not read "--${name}: ${value}"`);
  const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
  return hexOf([0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  }) as Rgb);
}

/** A palette name (`blue-500`, `white`) as hex. */
function paletteOf(name: string): string | undefined {
  const value = new RegExp(`--color-${name}:\\s*([^;]+);`).exec(palette)?.[1].trim();
  if (!value) return undefined;
  if (/^#[0-9a-f]{3}$/.test(value)) return value.replace(/[0-9a-f]/g, '$&$&');
  const oklch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (!oklch) throw new Error(`this test does not read "--color-${name}: ${value}"`);
  return oklchToHex(Number(oklch[1]) / 100, Number(oklch[2]), Number(oklch[3]));
}

interface State { dark: boolean; hover: boolean }

/** The colour `property` takes on `el` in a state, or `undefined` when no class sets one. */
function painted(el: Element, property: 'bg' | 'text', { dark, hover }: State): { hex: string; alpha: number } | undefined {
  let winner: { hex: string; alpha: number; weight: number } | undefined;
  for (const token of el.classList) {
    const parts = token.split(':');
    const m = new RegExp(`^${property}-([a-z]+(?:-[a-z0-9]+)*)(?:/(\\d+))?$`).exec(parts.pop()!);
    const hex = m && (tokenOf(m[1], dark) ?? paletteOf(m[1]));
    // `text-sm`, `text-center`: a class of the same spelling that is no colour.
    if (!hex) continue;
    const unknown = parts.filter((p) => p !== 'dark' && p !== 'hover');
    if (unknown.length > 0) throw new Error(`this test does not resolve "${token}"`);
    if ((parts.includes('dark') && !dark) || (parts.includes('hover') && !hover)) continue;
    if (!winner || parts.length >= winner.weight) {
      winner = { hex, alpha: m[2] ? Number(m[2]) / 100 : 1, weight: parts.length };
    }
  }
  return winner;
}

const over = (top: { hex: string; alpha: number }, under: string): string => {
  const below = rgbOf(under);
  return hexOf(rgbOf(top.hex).map((v, i) => v * top.alpha + below[i] * (1 - top.alpha)) as Rgb);
};

/** What lies behind `el`: every ground from the page's own up to it. */
function groundOf(el: Element | null, state: State): string {
  if (!el) return tokenOf('background', state.dark)!;
  const own = painted(el, 'bg', state);
  const under = own?.alpha === 1 ? own.hex : groundOf(el.parentElement, state);
  return own ? over(own, under) : under;
}

/** The colour of the text in `el`: its own, or the nearest one it inherits. */
function inkOf(el: Element, state: State): string {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const own = painted(at, 'text', state);
    if (own) return over(own, groundOf(el, state));
  }
  return tokenOf('foreground', state.dark)!;
}

const contrastOf = (el: Element, state: State): number =>
  contrastRatio(inkOf(el, state), groundOf(el, state))!;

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
      expect(painted(bar, 'bg', { dark, hover })).toBeDefined();
      expect(contrastOf(title, { dark, hover })).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('draws an item without a variant as the default bar', () => {
    const { bar } = drawBar(undefined);
    expect(bar).toHaveClass('bg-blue-500', 'text-black');
  });
});

const THEMES = [{ theme: 'light', dark: false }, { theme: 'dark', dark: true }];

const feed = (variant: 'vertical' | 'horizontal') =>
  render(
    <TimelineRenderer
      schema={{
        type: 'timeline',
        variant,
        items: [{ time: '2024-01-15', title: 'Kick-off', description: 'First meeting' }],
      } as any}
    />,
  );

describe('the text around the bars and on the plain timelines (objectstack#47967)', () => {
  describe.each(THEMES)('$theme theme', ({ dark }) => {
    const state = { dark, hover: false };

    it('reads the months and the row names of a gantt', () => {
      const { container } = render(
        <TimelineRenderer
          schema={{
            type: 'timeline',
            variant: 'gantt',
            scale: 'month',
            rowLabel: 'Workstream',
            items: [{
              label: 'Website',
              items: [{ title: 'Design phase', startDate: '2024-01-01', endDate: '2024-01-31' }],
            }],
          } as any}
        />,
      );
      const month = [...container.querySelectorAll('div')].find((el) => el.textContent === 'Jan 2024');
      for (const el of [month!, screen.getByText('Workstream'), screen.getByText('Website')]) {
        expect(contrastOf(el, state), el.textContent!).toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each(['vertical', 'horizontal'] as const)('reads the time and the description of a %s timeline', (variant) => {
      const { container } = feed(variant);
      for (const el of [container.querySelector('time')!, screen.getByText('First meeting')]) {
        expect(contrastOf(el, state), el.textContent!).toBeGreaterThanOrEqual(4.5);
      }
    });
  });

  it.each(THEMES)('reads the end date and the count beside a group name in the $theme theme (objectstack#39768)', ({ dark }) => {
    const { container } = render(
      <TimelineRenderer
        schema={{
          type: 'timeline',
          variant: 'vertical',
          items: [{ startDate: '2024-01-15', endDate: '2024-02-20', title: 'Kick-off', group: 'Website' }],
        } as any}
      />,
    );
    for (const el of [container.querySelector('time')!.lastElementChild!, screen.getByText('1')]) {
      expect(contrastOf(el, { dark, hover: false }), el.textContent!).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the light theme as it was: a white name column under a near-white header', () => {
    drawBar('default');
    const light = { dark: false, hover: false };
    const name = groundOf(screen.getByText('Website'), light);
    expect(name).toBe('#ffffff');
    const header = rgbOf(groundOf(document.querySelector('.border-b')!, light));
    // Tailwind's gray-50, the fixed colour it had.
    rgbOf(paletteOf('gray-50')!).forEach((v, i) => expect(Math.abs(header[i] - v)).toBeLessThanOrEqual(2));
  });
});
