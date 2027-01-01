/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44908 — on a print page the line table's columns are told how wide
 * to be, so that a heading, a date, a number and a select value stay in one
 * piece while the table fits its frame.
 *
 * ⚠️ Neither `@media print` nor `@container` applies under happy-dom, and it
 * lays nothing out, so nothing here shows a rule taking effect. These tests read
 * the rules: which widths they give, from which frame on, and what they never
 * say. The effect is measured on saved PDFs, in the pull request.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import { PrintPageProvider } from '@object-ui/react';
import { LocalizationProvider } from '@object-ui/i18n';
import { GridFieldWidget } from './grid-field/GridFieldWidget';
import { paperSheet, paperSteps, type PaperColumn } from './grid-field/gridPaper';

const COLUMNS = [
  { name: 'item', label: '物料', type: 'text' },
  { name: 'due', label: '交货日期', type: 'date' },
  { name: 'qty', label: '数量', type: 'number' },
  { name: 'state', label: '状态', type: 'select', options: [{ value: 'open', label: '未到货' }] },
  { name: 'amount', label: '金额', type: 'number' },
];
const ROWS = [{ id: '1', item: '2027年1月15日', due: '2027-01-15', qty: 20, state: 'open', amount: 1666 }];

function draw(print: object | null) {
  const { container } = render(
    <LocalizationProvider value={{ locale: 'zh-CN' }}>
      <PrintPageProvider value={print as never}>
        <GridFieldWidget
          value={ROWS}
          onChange={() => {}}
          readonly
          field={{ type: 'grid', name: 'lines', label: 'Lines', columns: COLUMNS, totalField: 'amount' } as never}
        />
      </PrintPageProvider>
    </LocalizationProvider>,
  );
  return container;
}

const column = (whole: boolean, heading: string, ...cells: Array<string | null>): PaperColumn => ({ whole, heading, cells });

describe('the line table on a print page (objectstack#44908)', () => {
  // A date of the current year is drawn without its year, so the clock stands in
  // another year than the row's date (objectstack#47565).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 4, 13, 12) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads which values stay whole from the column’s type and not from a text', () => {
    const container = draw({ paperSize: 'A4' });
    const frame = container.querySelector('[data-print-fit]')!;
    // The item reads like a date, and its column is text.
    expect(frame.querySelector('style')!.textContent).toBe(paperSheet(frame.getAttribute('data-print-fit')!, [
      column(false, '物料', '2027年1月15日'),
      column(true, '交货日期', '2027年1月15日'),
      column(true, '数量', '20'),
      column(true, '状态', '未到货'),
      column(true, '金额', '1,666', '1,666'),
    ]));
  });

  it('changes nothing on the screen: the table is the same, and every rule is for paper, on a print page, in this table', () => {
    const plain = draw(null);
    const print = draw({ paperSize: 'A4' });
    expect(plain.querySelector('[data-testid="line-items-readonly"] table')).not.toBeNull();
    expect(plain.querySelector('style, [data-print-fit]')).toBeNull();

    const frame = print.querySelector('[data-print-fit]')!;
    const id = frame.getAttribute('data-print-fit');
    const css = frame.querySelector('style')!.textContent!;
    // One `@media print` block from the first character to the last.
    expect(css.startsWith('@media print {')).toBe(true);
    let depth = 0;
    const closes = [...css].flatMap((ch, at) => {
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      return ch === '}' && depth === 0 ? [at] : [];
    });
    expect(closes).toEqual([css.length - 1]);
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(([, selector]) => selector.trim());
    expect(selectors.length).toBeGreaterThan(3);
    for (const selector of selectors) expect(selector.startsWith(`[data-print-page] [data-print-fit="${id}"]`)).toBe(true);

    frame.querySelector('style')!.remove();
    frame.removeAttribute('data-print-fit');
    expect(print.innerHTML).toBe(plain.innerHTML);
  });
});

describe('paperSteps', () => {
  const LONG = '请在交货前一天电话联系仓库主管确认到货时间，并在外包装上注明订单号和批次';

  it('keeps room for a short value whole, and for a long text only what a text column keeps', () => {
    const [date] = paperSteps([column(true, '日期', '2027年1月15日')]);
    const [text] = paperSteps([column(false, '说明', LONG)]);
    expect(text.need).toBe(paperSteps([column(false, '说明', LONG.repeat(3))])[0].need);
    expect(date.need).toBeGreaterThan(text.need);
    // A short value takes no more of a wide frame, a text does.
    expect(date.columns[0].most).toBe(date.columns[0].width);
    expect(text.columns[0].most).toBeGreaterThan(text.columns[0].width);
  });

  it('gives up in order: the space between the cells, then the headings, then the values', () => {
    const columns = [column(true, '双方确认的交货日期（含运输时间）', '2027年1月15日'), column(true, '数量', '20')];
    const [roomy, close, values] = paperSteps(columns);
    expect(roomy.padding).toBeGreaterThan(close.padding);
    expect(roomy.need).toBeGreaterThan(close.need);
    expect(close.need).toBeGreaterThan(values.need);
    const css = paperSheet('t', columns);
    expect([...css.matchAll(/@container \(([^)]*)\) \{ [^{]*thead/g)].map(([, range]) => range)).toEqual([
      `width >= ${roomy.need}px`,
      `${close.need}px <= width < ${roomy.need}px`,
      `${values.need}px <= width < ${close.need}px`,
    ]);
  });

  it('keeps an English word whole in a text column: it has no place to break', () => {
    const need = (...cells: string[]) => paperSteps([column(false, 'Item', ...cells)])[2].need;
    expect(need('Polytetrafluoroethylene')).toBe(need('Polytetrafluoroethylene Polytetrafluoroethylene'));
    expect(need('Polytetrafluoroethylene')).toBeGreaterThan(need('聚四氟乙烯聚四氟乙烯'));
  });

  it('a text the estimate gets wrong still wraps: no rule forbids a break or holds a cell wider than the frame', () => {
    // Cuneiform signs are far wider than the estimate counts for one character.
    const columns = [column(true, '交货日期', '2027年1月15日'), column(true, '状态', '𒐫𒐫 已到货'), column(false, '说明', LONG)];
    const css = paperSheet('t', columns);
    expect(css).not.toMatch(/white-space|min-width|overflow|word-break|table-layout/);
    // A width in a table is a wish: the cell still takes no more than its content needs.
    for (const { need, columns: sized } of paperSteps(columns)) {
      expect(40 + sized.reduce((sum, c) => sum + c.width, 0)).toBe(need);
    }
    // And the widths of every step fit the narrowest frame the step holds for.
    for (const [, need, body] of css.matchAll(/@container \((?:width >= )?(\d+)px[^)]*\) \{ ([^@]*)\}/g)) {
      const given = [...body.matchAll(/width: (?:min\(\d+px, calc\()?(\d+)px/g)].reduce((sum, [, px]) => sum + Number(px), 40);
      expect(given).toBeLessThanOrEqual(Number(need));
    }
  });
});
