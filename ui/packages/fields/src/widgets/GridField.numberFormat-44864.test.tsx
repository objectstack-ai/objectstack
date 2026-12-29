/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line table writes a number as a list does (objectstack#44864): with the
 * decimals of its field, and a percent with its sign. It used to write every
 * number with three decimals at most and no sign, so a printed order told a
 * supplier another price than the one agreed.
 *
 * The expected text of a cell is the text of the list's own cell renderer for
 * the same field, and is written out once beside it.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { getCellRenderer } from '../index';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';

afterEach(() => cleanup());

const session = (locale: string, node: React.ReactNode) => (
  <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
    <LocalizationProvider value={{ locale }}>{node}</LocalizationProvider>
  </I18nProvider>
);
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\u00a0/g, ' ');

/** `column` over one row holding `value`, as the host hands it over. */
const gridOf = (numberField: object | undefined, value: unknown, extra: Record<string, unknown> = {}) => ({
  value: [{ id: '1', n: value }],
  field: { columns: [{ name: 'n', label: 'N', type: 'number', ...(numberField ? { numberField } : {}), ...extra }] } as never,
});

const CASES: { name: string; field: Record<string, unknown>; value: number; en: string; de: string }[] = [
  { name: 'scale 5', field: { type: 'number', scale: 5 }, value: 1234.56789, en: '1,234.56789', de: '1.234,56789' },
  { name: 'scale 0', field: { type: 'number', scale: 0 }, value: 1234, en: '1234', de: '1234' },
  { name: 'a plain percent', field: { type: 'percent', max: 100, percentDisplay: 'plain' }, value: 2, en: '2%', de: '2 %' },
  { name: 'a percent stored as a share', field: { type: 'percent', scale: 1, percentDisplay: 'plain' }, value: 0.075, en: '7.5%', de: '7,5 %' },
];

describe.each([['en', 'en'], ['de', 'de-DE']] as const)('numbers of a line table in %s', (key, locale) => {
  it.each(CASES)('$name: read-only, in list mode and at rest in an editable cell', ({ field, value, ...expected }) => {
    const Cell = getCellRenderer(field.type as string);
    const list = render(session(locale, <Cell value={value} field={{ name: 'n', ...field } as never} />));
    expect(text(list.container)).toBe(expected[key]);
    cleanup();

    const { value: rows, field: grid } = gridOf(field, value);
    const ro = render(session(locale, <GridField value={rows} onChange={() => {}} field={grid} readonly />));
    expect(text(ro.container.querySelector('tbody td:last-child'))).toBe(expected[key]);
    cleanup();

    render(session(locale, <GridField value={rows} onChange={() => {}} field={grid} displayMode="list" onRowExpand={() => {}} />));
    expect(text(document.body)).toContain(expected[key]);
    cleanup();

    render(session(locale, <GridField value={rows} onChange={() => {}} field={grid} />));
    const box = screen.getByRole<HTMLInputElement>('spinbutton');
    expect(Number(box.value)).toBe(field.type === 'percent' && !field.max ? 7.5 : value);
    expect(text(screen.getByTestId('line-items-number-0-n'))).toBe(expected[key]);
  });
});

describe('a line table number (objectstack#44864)', () => {
  it('a number that declares no scale shows every decimal it holds', () => {
    const { value, field } = gridOf(undefined, 0.123456);
    const { container } = render(session('en', <GridField value={value} onChange={() => {}} field={field} readonly />));
    expect(text(container.querySelector('tbody td:last-child'))).toBe('0.123456');
  });

  it('a result the table computes, and a total it adds, show no binary residue', () => {
    const columns = [
      { name: 'a', type: 'number' },
      { name: 'sum', type: 'number', computed: true, expr: 'record.a * 3' },
    ];
    const rows = [{ id: '1', a: 0.1, sum: 0.1 * 3 }, { id: '2', a: 0.2, sum: 0.2 * 3 }];
    const { container } = render(session('en', <GridField value={rows} onChange={() => {}} field={{ columns, totalField: 'sum' } as never} readonly />));
    expect(text(container)).toContain('0.3');
    expect(text(container)).not.toMatch(/0000000|9999999/);
  });

  it('the total has the decimals of its column', () => {
    const { value, field } = gridOf({ type: 'number', scale: 5 }, 1234.56789);
    const withTotal = { ...(field as object), totalField: 'n' } as never;
    render(session('en', <GridField value={value} onChange={() => {}} field={withTotal} />));
    expect(text(screen.getByTestId('line-items-total'))).toBe('1,234.56789');
  });

  it('a share is typed in points and stored as a share', () => {
    const onChange = vi.fn();
    const { value, field } = gridOf({ type: 'percent' }, 0.07);
    render(session('en', <GridField value={value} onChange={onChange} field={field} />));
    const box = screen.getByRole<HTMLInputElement>('spinbutton');
    expect(box.value).toBe('7');
    fireEvent.change(box, { target: { value: '66.67' } });
    expect(onChange.mock.lastCall![0][0].n).toBe(0.6667);
    fireEvent.change(box, { target: { value: '' } });
    expect(onChange.mock.lastCall![0][0].n).toBeNull();
  });

  it.each([['number', undefined], ['number', { type: 'percent' }], ['currency', undefined]])(
    'a zero after the point stays while a %s is typed (%o), so 1.05 is not 15',
    (type, numberField) => {
      function Host() {
        const [rows, setRows] = React.useState<unknown[]>([{ id: '1', n: null }]);
        const { field } = gridOf(numberField, null, { type });
        return <GridField value={rows as never} onChange={setRows as never} field={field} />;
      }
      render(session('en', <Host />));
      const box = screen.getByRole<HTMLInputElement>('spinbutton');
      for (const typed of ['1', '1.0', '1.05']) {
        fireEvent.change(box, { target: { value: typed } });
        expect(box.value).toBe(typed);
      }
    },
  );

  it('a whole percent and a number are typed as they are stored', () => {
    for (const numberField of [{ type: 'percent', max: 100 }, { type: 'number', scale: 2 }]) {
      const onChange = vi.fn();
      const { value, field } = gridOf(numberField, 2);
      render(session('en', <GridField value={value} onChange={onChange} field={field} />));
      const box = screen.getByRole<HTMLInputElement>('spinbutton');
      expect(box.value).toBe('2');
      fireEvent.change(box, { target: { value: '12.5' } });
      expect(onChange.mock.lastCall![0][0].n).toBe(12.5);
      cleanup();
    }
  });
});
