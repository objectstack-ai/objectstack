/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { contrastRatio } from '@object-ui/core';
// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../scripts/js-comment-mask.mjs';
import { CalendarView, __resolveEventColorForTest as resolveEventColor } from './CalendarView';

describe('resolveEventColor', () => {
  it('returns default palette entry for null / empty input', () => {
    const expected = 'bg-blue-100 text-blue-900 border border-blue-200';
    expect(resolveEventColor(undefined)).toEqual({ className: expected });
    expect(resolveEventColor(null)).toEqual({ className: expected });
    expect(resolveEventColor('')).toEqual({ className: expected });
  });

  it.each(['#abc', '#1234', '#ff0000', '#11223344', '#AbCd'])('passes the hex color %s through via inline style', (raw) => {
    expect(resolveEventColor(raw)).toEqual({ className: expect.stringMatching(/^text-/), inlineColor: raw });
  });

  it.each(['#12', '#12345', '#1234567', '#112233445', '#12g4'])('%s is no color: the default event color', (raw) => {
    expect(resolveEventColor(raw)).toEqual({ className: 'bg-blue-100 text-blue-900 border border-blue-200' });
  });

  it('passes through Tailwind utility strings unchanged', () => {
    expect(resolveEventColor('bg-red-500 text-white')).toEqual({ className: 'bg-red-500 text-white' });
    expect(resolveEventColor('bg-emerald-600')).toEqual({ className: 'bg-emerald-600' });
  });

  // objectstack#36882 (option A): an event is coloured if and only if a
  // colour was declared for it; no colour is derived from a value.
  it('paints the default event colour for a category label no option colours', () => {
    const expected = 'bg-blue-100 text-blue-900 border border-blue-200';
    for (const c of ['email', 'digital', 'Email', 'Webinar', 'Trade Show', 'Partner', 'Direct Mail', 'Social', '中文', 'open', 'won', 'critical']) {
      expect(resolveEventColor(c)).toEqual({ className: expected });
    }
  });

  it('paints a declared palette family with that family tint', () => {
    expect(resolveEventColor('green')).toEqual({ className: 'bg-green-100 text-green-900 border border-green-200' });
    expect(resolveEventColor('red')).toEqual({ className: 'bg-red-100 text-red-900 border border-red-200' });
    expect(resolveEventColor('blue')).toEqual({ className: 'bg-blue-100 text-blue-900 border border-blue-200' });
  });

  it('an inherited object key is not a palette family', () => {
    expect(resolveEventColor('constructor')).toEqual({ className: 'bg-blue-100 text-blue-900 border border-blue-200' });
  });
});

// objectstack#47231: the text of an event is read on the fill its author chose,
// as that fill is drawn over the cells of either theme.
describe('the text of an event filled with a colour literal', () => {
  const TOKENS = { light: /:root\s*\{([^}]*)\}/, dark: /\.dark\s*\{([^}]*)\}/ } as const;
  type ThemeName = keyof typeof TOKENS;
  type Rgb = [number, number, number];
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css: string = stripComments(fs.readFileSync(path.resolve(here, '../../components/src/index.css'), 'utf8'));

  /** A surface token of the shipped theme, from the stylesheet that declares it. */
  function surface(theme: ThemeName, token: 'background' | 'muted' | 'accent'): Rgb {
    const triple = new RegExp(`--${token}:\\s*([\\d.]+) ([\\d.]+)% ([\\d.]+)%`).exec(TOKENS[theme].exec(css)?.[1] ?? '');
    expect(triple, `${theme} --${token}`).not.toBeNull();
    const [h, s, l] = [Number(triple![1]), Number(triple![2]) / 100, Number(triple![3]) / 100];
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [channel(0), channel(8), channel(4)];
  }

  const hex = (rgb: Rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

  /** The lowest contrast of the event's text on any cell of the theme. */
  function contrastIn(theme: ThemeName, className: string, [r, g, b, a]: [...Rgb, number]): number {
    const classes = className.split(' ');
    const dark = theme === 'dark' ? classes.find((c) => c.startsWith('dark:'))?.slice('dark:'.length) : undefined;
    const ink = { 'text-white': '#ffffff', 'text-black': '#000000' }[dark ?? classes[0]];
    expect(ink, className).toBeDefined();
    return Math.min(
      ...(['background', 'muted', 'accent'] as const).map((token) => {
        const under = surface(theme, token);
        return contrastRatio(ink!, hex([r, g, b].map((v, i) => v * a + under[i] * (1 - a)) as Rgb))!;
      }),
    );
  }

  const CASES: Array<[label: string, literals: string[], fill: [...Rgb, number], text: string]> = [
    ['dark', ['#1e3a8a', '#1E3A8AFF', 'rgb(30, 58, 138)', 'rgb(30 58 138 / 100%)'], [30, 58, 138, 1], 'text-white'],
    ['light', ['#ffee88', '#fe8', '#fe8f', 'rgb(255 238 136)', 'rgba(255, 238, 136, 1)'], [255, 238, 136, 1], 'text-black'],
    ['dark and see-through', ['#1155dd44', '#15d4', 'rgba(17, 85, 221, 0.267)', 'rgb(17 85 221 / 26.7%)'], [17, 85, 221, 0.267], 'text-black dark:text-white'],
    ['light and almost opaque', ['#ffee88ee', 'rgb(255 238 136 / .933)'], [255, 238, 136, 0.933], 'text-black'],
    ['fully transparent', ['#0000', 'hsla(0, 0%, 0%, 0)'], [0, 0, 0, 0], 'text-black dark:text-white'],
    ['a mid hue where white falls short', ['#3b82f6', 'rgb(59, 130, 246)'], [59, 130, 246, 1], 'text-black'],
    ['hsl, dark', ['hsl(210, 80%, 25%)', 'hsl(210deg 80% 25%)', 'hsl(210 80 25 / 1)'], [12.75, 63.75, 114.75, 1], 'text-white'],
    ['hsl, light', ['hsl(60 100% 80%)', 'hsla(420, 100%, 80%, 1)', 'hsl(-0.8333333turn 100% 80%)'], [255, 255, 153, 1], 'text-black'],
  ];

  it.each(CASES)('%s: the same text in every spelling, readable in both themes', (_label, literals, fill, text) => {
    for (const literal of literals) {
      const { className, inlineColor } = resolveEventColor(literal);
      expect(inlineColor).toBe(literal);
      expect(className, literal).toBe(text);
      expect(contrastIn('light', className, fill), `${literal} light`).toBeGreaterThanOrEqual(4.5);
      expect(contrastIn('dark', className, fill), `${literal} dark`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a function the browser paints nothing for is read on the cell itself', () => {
    for (const literal of ['rgb(nope)', 'hsl()', 'rgb(1 2)', 'rgb(1 2 3 4 5)']) {
      expect(resolveEventColor(literal).className, literal).toBe('text-black dark:text-white');
    }
  });

  it('the month cell, the all-day row and the time grid all draw it, with the time at full strength', () => {
    const at = new Date(2026, 0, 15, 9);
    const events = [
      { id: 'timed', title: 'Timed', start: at, end: new Date(2026, 0, 15, 11), color: '#ffee88', data: {} },
      { id: 'day', title: 'Whole day', start: at, end: at, allDay: true, color: '#1155dd44', data: {} },
      { id: 'tint', title: 'Tint', start: at, end: new Date(2026, 0, 15, 10), color: 'green', data: {} },
    ];
    for (const view of ['month', 'week'] as const) {
      render(<CalendarView events={events} view={view} currentDate={at} locale="en-US" />);
      expect(screen.getByTitle('Timed')).toHaveClass('text-black');
      expect(screen.getByTitle('Timed')).not.toHaveClass('text-white');
      expect(screen.getByTitle('Whole day')).toHaveClass('text-black', 'dark:text-white');
      if (view === 'week') {
        expect(screen.getByTitle('Timed').lastElementChild).not.toHaveClass('opacity-80');
        expect(screen.getByTitle('Tint').lastElementChild).toHaveClass('opacity-80');
      }
      cleanup();
    }
  });
});
