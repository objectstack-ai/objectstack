/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { __resolveEventColorForTest as resolveEventColor } from './CalendarView';

describe('resolveEventColor', () => {
  it('returns default palette entry for null / empty input', () => {
    const expected = 'bg-blue-100 text-blue-900 border border-blue-200';
    expect(resolveEventColor(undefined)).toEqual({ className: expected });
    expect(resolveEventColor(null)).toEqual({ className: expected });
    expect(resolveEventColor('')).toEqual({ className: expected });
  });

  it.each(['#abc', '#1234', '#ff0000', '#11223344', '#AbCd'])('passes the hex color %s through via inline style', (raw) => {
    expect(resolveEventColor(raw)).toEqual({ className: 'text-white', inlineColor: raw });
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
