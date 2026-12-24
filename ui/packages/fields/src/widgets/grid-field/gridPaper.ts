/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line table on paper: which columns keep their values in one piece, and
 * when (objectstack#44908).
 *
 * The print stylesheet lets every cell wrap, so that a table fits the sheet
 * (`paperFitRules` in `@object-ui/components`). An English number has no place
 * to break. In Chinese and Japanese every character is one, so a date broke
 * after its month and a short heading stood upright, while the longest text
 * took the width.
 *
 * So the columns are told how wide to be: a column of short values (dates,
 * numbers, select values) as wide as its widest value or its heading, and the
 * text columns share the rest. That holds WHILE THE TABLE FITS, which is asked
 * of the frame the table prints in, by a container query: the paper, its
 * margins and any card around the table count without being known here. A frame
 * that is too narrow gives up in steps: the cells stand closer together, then
 * the headings wrap again, then the values.
 *
 * The widths are an estimate from the characters. Nothing forbids a cell to
 * wrap, so a text that is wider than its estimate wraps, or takes room from the
 * other columns; it never pushes the table out of a frame the table fitted
 * before.
 */

import type { GridColumn } from '../GridField.js';

/** The table's own sizes (`text-sm`, `text-xs`, `px-3` in `GridFieldWidget`), in px. */
const CELL_FONT = 14;
const HEAD_FONT = 12;
const CELL_PADDING = 12;
/** The padding of a cell in a table that does not fit with the one above. */
const CLOSE_PADDING = 5;
const ROW_NUMBER_COLUMN = 40;

/** What a text column keeps, in em, before the short values take the rest. */
const TEXT_FLOOR = 5;
/** The most a text column asks for, in em, so that one long text leaves room for the next column. */
const TEXT_MOST = 40;
/** The width given to a cell whose text is not known here (a record's name, a unit's). */
const UNKNOWN_TEXT = 5;

const WHOLE_TYPES: ReadonlySet<string> = new Set(['number', 'currency', 'date', 'datetime', 'time', 'select', 'boolean', 'rating']);

/** Whether the values of `c` stay in one piece: read from the column's field type, never from a text. */
export const staysWhole = (c: GridColumn): boolean => WHOLE_TYPES.has(c.type ?? 'text');

/** A character's width in em, a little on the wide side for the console's font. */
function em(ch: string): number {
  if (/[0-9]/.test(ch)) return 0.65;
  if (/[\s.,:;'|!()[\]/-]/.test(ch)) return 0.35;
  if (/[fijlrtI]/.test(ch)) return 0.38;
  if (/[MWmw%@]/.test(ch)) return 0.95;
  if (/[A-Z]/.test(ch)) return 0.72;
  return ch < '\u0250' ? 0.58 : 1;
}

const widthOf = (text: string): number => [...text].reduce((sum, ch) => sum + em(ch), 0);

/**
 * The widest part of `text` that has no place to break: a word, or one
 * ideograph with the punctuation that may not leave it (`成）`, `（含`).
 */
const PIECE = /[^\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+|[（「『《〈【〔]*[^\s][）」』》〉】〕、。，．：；！？]*/g;
const widestPiece = (text: string): number => Math.max(0, ...(text.match(PIECE) ?? []).map(widthOf));

/** One column of the printed table: its heading and its cells' text, `null` for a text not known here. */
export interface PaperColumn {
  readonly whole: boolean;
  readonly heading: string;
  readonly cells: ReadonlyArray<string | null>;
}

/** The widths, in px, of a table's columns at one step of giving up. */
export interface PaperStep {
  /** The space on each side of a cell. */
  readonly padding: number;
  /** The narrowest frame the step holds for. */
  readonly need: number;
  /** Per column: what it gets there, and the most it takes of a wider frame. */
  readonly columns: ReadonlyArray<{ readonly width: number; readonly most: number }>;
}

/** The three steps, from the one that needs the widest frame: all in one piece, the same with the cells closer together, the values alone. */
export function paperSteps(columns: readonly PaperColumn[]): readonly PaperStep[] {
  const step = (padding: number, headingOf: (text: string) => number): PaperStep => {
    const sized = columns.map(({ whole, heading, cells }) => {
      const widest = Math.max(0, ...cells.map((text) => (text === null ? UNKNOWN_TEXT : widthOf(text))));
      const least = whole
        ? widest
        : Math.max(Math.min(widest, TEXT_FLOOR), ...cells.map((text) => (text === null ? 0 : widestPiece(text))));
      const px = (cell: number) => Math.ceil(Math.max(cell * CELL_FONT, headingOf(heading) * HEAD_FONT)) + 2 * padding;
      return { width: px(least), most: px(Math.max(least, Math.min(widest, TEXT_MOST))) };
    });
    return { padding, need: sized.reduce((sum, c) => sum + c.width, ROW_NUMBER_COLUMN), columns: sized };
  };
  return [step(CELL_PADDING, widthOf), step(CLOSE_PADDING, widthOf), step(CLOSE_PADDING, widestPiece)];
}

/** The attribute that names one table's frame. */
export const PAPER_FRAME_ATTRIBUTE = 'data-print-fit';

/**
 * The rules of one table, for paper alone. `data-print-page` is the print
 * page's mark (`PRINT_PAGE_ATTRIBUTE` in `@object-ui/components`).
 */
export function paperSheet(id: string, columns: readonly PaperColumn[]): string {
  const frame = `[data-print-page] [${PAPER_FRAME_ATTRIBUTE}="${id}"]`;
  const steps = paperSteps(columns);
  const rules = steps.map(({ need, columns: sized }, i) => {
    const wanted = sized.reduce((sum, c) => sum + c.most - c.width, 0);
    const widths = sized.map(({ width, most }, c) => {
      // What the frame has to spare, by what each column still wants.
      const value = most > width
        ? `min(${most}px, calc(${width}px + (100cqw - ${need}px) * ${((most - width) / wanted).toFixed(4)}))`
        : `${width}px`;
      return `${frame} thead th:nth-child(${c + 2}) { width: ${value}; }`;
    });
    const range = i === 0 ? `(width >= ${need}px)` : `(${need}px <= width < ${steps[i - 1].need}px)`;
    return `@container ${range} { ${widths.join(' ')} }`;
  });
  return [
    '@media print {',
    `${frame} { container-type: inline-size; }`,
    `@container (width < ${steps[0].need}px) { ${frame} :is(th, td):not(:first-child) { padding-inline: ${CLOSE_PADDING}px !important; } }`,
    ...rules,
    '}',
  ].join(' ');
}
