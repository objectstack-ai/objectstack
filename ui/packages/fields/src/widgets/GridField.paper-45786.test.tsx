/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45786 — a printed order of 60 lines: the names of its lookups were
 * counted at a fixed width and every text at the table's own type, so the column
 * with the longest text got the least room; and the end of the card went over to
 * a sheet of its own.
 *
 * ⚠️ happy-dom lays nothing out and applies no `@media print`. These tests read
 * what is counted and which rules are written; the sheets are measured on saved
 * PDFs, in the pull request.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';
import { PrintPageProvider } from '@object-ui/react';
import { GridFieldWidget } from './grid-field/GridFieldWidget';
import { paperSheet, paperSteps, type PaperColumn, type PaperSizes } from './grid-field/gridPaper';
import { readPaperFace } from './grid-field/paperFace';

const column = (whole: boolean, heading: string, ...cells: Array<string | null>): PaperColumn => ({ whole, heading, cells });
const SMALL: PaperSizes = { cellFont: 10, headFont: 9, padding: 6, rowNumber: 24, closing: 17 };
/** happy-dom answers 0 for every width: a table with none is a table not laid out. */
const layOut = () => vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);

afterEach(() => vi.restoreAllMocks());

/** A table in the boxes a print page draws around it, in the type an author set, inside the table of a running header. */
function page(lines: string[][]) {
  const host = document.createElement('div');
  host.innerHTML = `
    <div style="padding-bottom: 24px"><div data-print-page style="padding-bottom: 24px">
      <table style="display: contents; padding-bottom: 9px"><tbody style="display: contents"><tr style="display: contents"><td style="display: contents">
        <div style="padding-bottom: 12.2px; border-bottom: 1px solid">
          <div style="border-bottom: 1px solid"><table>
            <thead><tr><th style="width: 24px">#</th><th style="font-size: 9px">Item</th><th>Unit</th></tr></thead>
            <tbody>${lines.map((cells, i) => `<tr><td>${i + 1}</td>${cells.map((text) => `<td style="font-size: 10px; padding-left: 6px"> ${text} </td>`).join('')}</tr>`).join('')}</tbody>
          </table></div>
        </div>
      </td></tr></tbody></table>
    </div></div>`;
  document.body.replaceChildren(host);
  return host.querySelector<HTMLTableElement>('table table')!;
}

describe('readPaperFace', () => {
  it('reads the type, the spaces, the texts, and the height of what closes the boxes up to the page', () => {
    layOut();
    expect(readPaperFace(page([['Desk', 'piece'], ['Oil', 'litre']]))).toEqual({
      // 12.2 + 1 + 1: not the page's own space nor the one around it, which the paper does not have, nor the box that is not drawn.
      sizes: { cellFont: 10, headFont: 9, padding: 6, rowNumber: 24, closing: 15 },
      texts: [['Desk', 'piece'], ['Oil', 'litre']],
    });
  });

  it('knows nothing of a table that is not laid out, or has no line', () => {
    expect(readPaperFace(page([['Desk', 'piece']]))).toBeNull();
    layOut();
    expect(readPaperFace(page([]))).toBeNull();
  });
});

describe('the widths of the columns (objectstack#45786)', () => {
  const LONG = 'Oak, oiled, with two drawers on the left side';
  const order = (unit: string | null) => [column(false, 'Description', LONG, ''), column(false, 'Unit', unit, unit), column(true, 'Promised On', 'Jan 15, 2027')];

  it('a short name leaves its room to the longest text', () => {
    const [known] = paperSteps(order('piece'));
    const [unknown] = paperSteps(order(null));
    const spare = unknown.need - known.need;
    expect(spare).toBeGreaterThan(20);
    // In one frame the description gets what the unit does not need.
    expect(known.columns[1].width + spare).toBe(unknown.columns[1].width);
    expect(known.columns[0]).toEqual(unknown.columns[0]);
  });

  it('counts in the type the table is set in: smaller type needs a narrower frame', () => {
    const own = paperSteps(order('piece'));
    const small = paperSteps(order('piece'), SMALL);
    small.forEach((step, i) => expect(step.need).toBeLessThan(own[i].need * 0.85));
    expect(small[0].padding).toBe(6);
    // Closer than the author set the cells, never wider.
    expect(paperSteps(order('piece'), { ...SMALL, padding: 3 }).map((step) => step.padding)).toEqual([3, 3, 3]);
  });

  it('takes the name of a record when it is on the page, also when it comes after the line', async () => {
    layOut();
    let answer: (rows: object[]) => void = () => {};
    const read = new Promise<object[]>((resolve) => { answer = resolve; });
    const dataSource = {
      find: async () => ({ data: await read }),
      findOne: async (_object: string, id: string) => (await read).find((row) => (row as { id: string }).id === id),
      getObjectSchema: async () => ({ name: 'unit', nameField: 'name', fields: { name: { type: 'text' } } }),
    };
    const { SchemaRendererContext } = await import('@object-ui/react');
    const { container } = render(
      <SchemaRendererContext.Provider value={{ dataSource } as never}>
        <PrintPageProvider value={{ paperSize: 'Letter' } as never}>
          <GridFieldWidget
            value={[{ id: '1', unit: 'u1' }]}
            onChange={() => {}}
            readonly
            field={{ type: 'grid', name: 'lines', label: 'Lines', columns: [{ name: 'unit', label: 'U', type: 'lookup', reference: 'unit', displayField: 'name' }] } as never}
          />
        </PrintPageProvider>
      </SchemaRendererContext.Provider>,
    );
    const width = () => Number(container.querySelector('[data-print-fit] style')!.textContent!.match(/nth-child\(2\) \{ width: ([\d.]+)px/)?.[1]);
    const before = width();
    await act(async () => answer([{ id: 'u1', name: 'Polytetrafluoroethylene' }]));
    await waitFor(() => expect(container.querySelector('tbody')!.textContent).toContain('Polytetrafluoroethylene'));
    await waitFor(() => expect(width()).toBeGreaterThan(before));
  });
});

describe('the end of the table (objectstack#45786)', () => {
  const css = paperSheet('t', [column(false, 'Item', 'Desk')], SMALL);
  const frame = '[data-print-page] [data-print-fit="t"]';

  it('the last line holds the height of what closes the boxes, and the table gives it back', () => {
    // Every cell of the line, so that none of them moves against the others.
    expect(css).toContain(`${frame} > table > :last-child > tr:last-child > td::after { content: ''; display: block; height: 17px; }`);
    expect(css).toContain(`${frame} > table { margin-bottom: -17px; }`);
  });

  it('the tint of a row of totals does not cover the lines that close the boxes', () => {
    expect(css).toContain(`${frame} > table > tfoot { clip-path: inset(0 0 18px 0); }`);
  });
});

it('a heading on paper has no help button, which nothing there can open (objectstack#45786)', () => {
  const { container } = render(
    <GridFieldWidget
      value={[{ id: '1', unit: 'piece' }]}
      onChange={() => {}}
      readonly
      columnHelp={{ unit: 'The unit' }}
      field={{ type: 'grid', name: 'lines', label: 'Lines', columns: [{ name: 'unit', label: 'Unit', type: 'text' }] } as never}
    />,
  );
  expect(container.querySelector('[data-testid="line-items-column-help"]')!.classList.contains('print:hidden')).toBe(true);
});
