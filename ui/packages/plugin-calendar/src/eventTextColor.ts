/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The text colour of an event that is filled with a colour literal
 * (objectstack#47231). The author chooses the fill and no key chooses the
 * text, so the text is white or black, whichever can be read on that fill.
 *
 * A see-through fill is judged as it is drawn: laid over the cell behind it,
 * once per theme, so it may take black text in the light theme and white text
 * in the dark one.
 */
import { contrastRatio } from '@object-ui/core';

/** WCAG AA for text of this size. White or black always reaches it on an opaque fill. */
const READABLE = 4.5;

const WHITE = '#ffffff';
const BLACK = '#000000';

/**
 * The two ends of what a calendar cell paints behind an event, per theme: the
 * theme's `--background` and its `--muted` (equal to `--accent`). Every cell is
 * one of them or a mix of both: an other-month cell, the all-day row, a cell
 * under the pointer, the `--card` around the calendar.
 */
const LIGHT_CELLS = ['#ffffff', '#ededf2'];
const DARK_CELLS = ['#0e0e10', '#27272b'];

interface Fill { r: number; g: number; b: number; a: number }

const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, v));

/** One argument of a colour function; `percentOf` is what 100% stands for. */
function numberOf(arg: string, percentOf: number): number {
  if (arg === 'none') return 0;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/.exec(arg);
  if (!m) return NaN;
  return m[2] ? (Number(m[1]) / 100) * percentOf : Number(m[1]);
}

const DEGREES_PER: Readonly<Record<string, number>> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

function hueOf(arg: string): number {
  const m = /^(.*?)(deg|grad|rad|turn)?$/.exec(arg);
  if (!m || arg.endsWith('%')) return NaN;
  return numberOf(m[1], 360) * DEGREES_PER[m[2] ?? 'deg'];
}

function hslChannel(h: number, s: number, l: number, n: number): number {
  const k = (((n + h / 30) % 12) + 12) % 12;
  return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
}

/**
 * The channels of a colour literal: the four hex forms, and `rgb()` / `hsl()`
 * with their `a` spellings, with commas or with spaces and a slash. Anything
 * else answers `undefined`.
 */
function parseFill(color: string): Fill | undefined {
  const value = color.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
    const digits = value.length <= 5 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
    const [r, g, b, a = 255] = (digits.match(/../g) ?? []).map((pair) => parseInt(pair, 16));
    return { r, g, b, a: a / 255 };
  }
  const call = /^(rgb|hsl)a?\((.*)\)$/.exec(value);
  if (!call) return undefined;
  const args = call[2].split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3 || args.length > 4) return undefined;
  const a = args.length === 4 ? clamp(numberOf(args[3], 1), 1) : 1;
  let channels: number[];
  if (call[1] === 'rgb') {
    channels = args.slice(0, 3).map((arg) => numberOf(arg, 255));
  } else {
    const h = hueOf(args[0]);
    // `hsl(210 40 50)`: a bare number means the same as the percentage.
    const [s, l] = [args[1], args[2]].map((arg) => clamp(numberOf(arg, 100), 100) / 100);
    channels = [0, 8, 4].map((n) => hslChannel(h, s, l, n));
  }
  if ([...channels, a].some(Number.isNaN)) return undefined;
  const [r, g, b] = channels.map((v) => clamp(v, 255));
  return { r, g, b, a };
}

const hexOf = (channels: readonly number[]): string =>
  '#' + channels.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** What a fill looks like on a cell. A colour that cannot be read as one paints nothing. */
function drawnOn(cell: string, fill: Fill | undefined): string {
  if (!fill) return cell;
  const under = (cell.slice(1).match(/../g) ?? []).map((pair) => parseInt(pair, 16));
  return hexOf([fill.r, fill.g, fill.b].map((v, i) => v * fill.a + under[i] * (1 - fill.a)));
}

/**
 * White where it can be read, which keeps the white text of a dark fill, else
 * the one of the two that reads better on the worst of the cells.
 */
function readsWhite(fill: Fill | undefined, cells: readonly string[]): boolean {
  const worst = (ink: string): number =>
    Math.min(...cells.map((cell) => contrastRatio(ink, drawnOn(cell, fill)) ?? 0));
  const white = worst(WHITE);
  return white >= READABLE || white >= worst(BLACK);
}

/**
 * The text class for an event filled with this colour literal. There is no
 * fourth answer: a fill is never lighter over the dark theme's cells than over
 * the light theme's, so black text in the dark theme means black in both.
 */
export function eventTextClass(color: string): string {
  const fill = parseFill(color);
  if (!readsWhite(fill, DARK_CELLS)) return 'text-black';
  return readsWhite(fill, LIGHT_CELLS) ? 'text-white' : 'text-black dark:text-white';
}
