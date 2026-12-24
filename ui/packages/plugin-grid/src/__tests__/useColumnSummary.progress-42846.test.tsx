// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a `progress` column's footer reads as its cells do.
 *
 * The cells of a `progress` column are drawn by the percent renderer, at whole
 * percentage points. The footer knew only `percent`, so its average read
 * `47` under cells reading `55%`. Each expected text is the text the cell
 * renderer draws for the same number, so the two cannot part.
 */

import { describe, it, expect } from 'vitest';
import * as React from 'react';
import { render, renderHook } from '@testing-library/react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { PercentCellRenderer } from '@object-ui/fields';
import { useColumnSummary, useScopedColumnSummary } from '../useColumnSummary';

const ROWS = [{ done: 55 }, { done: 0 }, { done: 86.5 }];

const wrapper = (locale: string) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <LocalizationProvider value={{ locale }}>{children}</LocalizationProvider>
      </I18nProvider>
    );
  };

/** The number text the column's own cell draws for `value`. */
function cellText(field: Record<string, unknown>, value: number, locale: string): string {
  const { container, unmount } = render(
    <PercentCellRenderer value={value} field={{ name: 'done', ...field } as never} />,
    { wrapper: wrapper(locale) },
  );
  const text = container.textContent ?? '';
  unmount();
  return text;
}

function footer(summary: string, field: Record<string, unknown>, locale = 'en-US'): string | undefined {
  return renderHook(
    () => useColumnSummary([{ field: 'done', summary }] as never, ROWS, { done: field } as never),
    { wrapper: wrapper(locale) },
  ).result.current.summaries.get('done')?.label;
}

const FIGURES: Array<[string, string, number]> = [
  ['sum', 'Sum', 141.5],
  ['avg', 'Avg', 141.5 / 3],
  ['min', 'Min', 0],
  ['max', 'Max', 86.5],
];

describe('the footer of a `progress` column (objectstack#42846)', () => {
  it.each(FIGURES)('%s reads as the cell above it does', (summary, prefix, value) => {
    const field = { type: 'progress', scale: 1 };
    const cell = cellText(field, value, 'en-US');
    expect(cell).toMatch(/%$/);
    expect(footer(summary, field)).toBe(`${prefix}: ${cell}`);
  });

  it('takes the cell\'s width when the field declares none, and the reader\'s locale', () => {
    const field = { type: 'progress' };
    expect(footer('avg', field)).toBe(`Avg: ${cellText(field, 141.5 / 3, 'en-US')}`);
    expect(footer('avg', { ...field, scale: 1 }, 'de-DE')).toBe(`Avg: ${cellText({ ...field, scale: 1 }, 141.5 / 3, 'de-DE')}`);
  });

  it('a figure below one is still points, never a fraction', () => {
    const half = renderHook(
      () => useColumnSummary([{ field: 'done', summary: 'max' }] as never, [{ done: 0.5 }], { done: { type: 'progress', scale: 1 } } as never),
      { wrapper: wrapper('en-US') },
    ).result.current.summaries.get('done')?.label;
    expect(half).toBe('Max: 0.5%');
  });

  it('the whole matched set\'s figure reads the same way', () => {
    const { result } = renderHook(
      () => useScopedColumnSummary(
        [{ field: 'done', summary: 'avg' }] as never,
        ROWS,
        { done: { type: 'progress' } } as never,
        'whole',
        { count: 90, avg_done: 47 } as never,
      ),
      { wrapper: wrapper('en-US') },
    );
    expect(result.current.summaries.get('done')?.label).toBe(`Avg: ${cellText({ type: 'progress' }, 47, 'en-US')}`);
  });

  it('CONTROL: a count over it stays a plain count', () => {
    expect(footer('count', { type: 'progress' })).toBe('Count: 3');
  });
});
