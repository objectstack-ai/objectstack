/**
 * objectstack#44206 — a date token that stands alone as a bound
 * (`{quarter_start}`) is drawn in the words of `dashboard.filters.bound`. The
 * key is a template literal at its call site, so no key scan can see it; this
 * pins the group to the spec's fixed tokens, in every pack.
 *
 * `{today}` and `{yesterday}` are presets, worded by `dashboard.filters.range`,
 * and `{current_week_start}` is `{week_start}` under its long name.
 */
import { describe, expect, it } from 'vitest';
import { DATE_MACRO_TOKENS, isDateRangePresetName } from '@objectstack/spec/data';
import { builtInLocales } from '../locales';

const KEYS = [
  ...new Set(DATE_MACRO_TOKENS.filter((t) => !isDateRangePresetName(t)).map((t) => t.replace(/^current_/, ''))),
].sort();

describe.each(Object.entries(builtInLocales))('dashboard.filters.bound in %s', (_locale, pack) => {
  const bound = ((pack as { dashboard?: { filters?: { bound?: Record<string, unknown> } } }).dashboard?.filters?.bound ??
    {}) as Record<string, string>;

  it('has words for every fixed date token, and for nothing else', () => {
    expect(KEYS).toContain('quarter_start');
    expect(Object.keys(bound).sort()).toEqual(KEYS);
  });

  it('gives each token words of its own', () => {
    const words = Object.values(bound);
    expect(words.filter((w) => !w.trim() || /[{}_]/.test(w))).toEqual([]);
    expect(new Set(words).size).toBe(KEYS.length);
  });
});
