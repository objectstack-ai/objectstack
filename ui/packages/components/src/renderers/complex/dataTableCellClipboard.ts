/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a range of cells is on the clipboard (objectstack#45404).
 *
 * Two forms are written together. The text is the tab-separated table every
 * spreadsheet reads. The HTML is the same table, which spreadsheets prefer,
 * and carries on each cell that needs one a TOKEN: what the host says the
 * cell's value is, for a value its text cannot stand for (a record behind a
 * name). Only a paste into a list of the same site reads a token.
 */

/** One cell on the clipboard. */
export interface ClipboardCell {
  text: string;
  /** The host's own word for the value (`GridCellFacts.toToken`); absent, the text is all there is. */
  token?: string;
}

/** Rows of equal length. */
export type ClipboardTable = ClipboardCell[][];

const TABLE_MARK = 'data-object-grid-cells';
const TOKEN_MARK = 'data-object-grid-value';

/** A cell with a tab, a line break or a leading quote is quoted, its quotes doubled. */
const tsvCell = (text: string): string => (/[\t\r\n]|^"/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** The one cell of a table that is no more than that. */
const onlyCell = (table: ClipboardTable): ClipboardCell | null => (table.length === 1 && table[0].length === 1 ? table[0][0] : null);

/** One cell alone is its text as it is, for a paste outside a table. */
export function clipboardText(table: ClipboardTable): string {
  return onlyCell(table)?.text ??  table.map((row) => row.map((cell) => tsvCell(cell.text)).join('\t')).join('\r\n');
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/**
 * Text a spreadsheet would turn into something else: digits with a leading
 * zero, a number too long to keep every digit, a phone number, a formula. Such
 * a cell is marked as text, so `013800138000` keeps its zero and nothing
 * copied from a list runs as a formula. A negative number stays a number.
 */
const staysText = (text: string): boolean =>
  /^0\d|^\d{12,}$|^[=@]|^\+\S|^-(?!\.?\d[\d.,]*(?:e[+-]?\d+)?%?$)./i.test(text);

/** The table as HTML; `site` names the site a token of it is good for. */
export function clipboardHtml(table: ClipboardTable, site: string): string {
  const rows = table.map((row) => `<tr>${row.map(({ text, token }) => {
    const style = staysText(text) ? ' style="mso-number-format:\'\\@\'"' : '';
    const mark = token === undefined ? '' : ` ${TOKEN_MARK}="${escapeHtml(token)}"`;
    return `<td${style}${mark}>${escapeHtml(text).replace(/\r\n|\r|\n/g, '<br>')}</td>`;
  }).join('')}</tr>`);
  return `<table ${TABLE_MARK}="${escapeHtml(site)}"><tbody>${rows.join('')}</tbody></table>`;
}

/**
 * Tab-separated text as a table. A quoted cell may hold tabs, line breaks and
 * doubled quotes; a quote inside an unquoted cell is itself. The line break a
 * spreadsheet ends the last row with is not a row, and a short row is filled
 * with empty cells.
 */
export function parseClipboardText(text: string): ClipboardTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  let open = true;
  while (open) {
    let cell: string;
    if (text[at] === '"' && closesAt(text, at) >= 0) {
      const end = closesAt(text, at);
      cell = text.slice(at + 1, end).replace(/""/g, '"');
      at = end + 1;
    } else {
      const start = at;
      while (at < text.length && text[at] !== '\t' && text[at] !== '\n' && text[at] !== '\r') at++;
      cell = text.slice(start, at);
    }
    row.push(cell);
    if (text[at] === '\t') { at++; continue; }
    rows.push(row);
    row = [];
    if (at >= text.length) { open = false; continue; }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    if (at >= text.length) open = false;
  }
  const width = rows.reduce((most, r) => Math.max(most, r.length), 0);
  return rows.map((r) => Array.from({ length: width }, (_, i) => ({ text: r[i] ?? '' })));
}

/** Where the quoted cell opened at `start` closes, or -1 when it is not one. */
function closesAt(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] !== '"') continue;
    if (text[i + 1] === '"') { i++; continue; }
    return i + 1 >= text.length || /[\t\r\n]/.test(text[i + 1]) ? i : -1;
  }
  return -1;
}

/**
 * The clipboard as a table. The text always gives the cells; tokens are added
 * from the HTML when a list of this site wrote it and it is the same table.
 * One cell a list copied is the whole text, its line breaks and quotes included.
 */
export function readClipboard(text: string, html: string, site: string): ClipboardTable | null {
  if (text === '') return null;
  const marked = html.includes(TABLE_MARK) && typeof DOMParser !== 'undefined'
    ? new DOMParser().parseFromString(html, 'text/html').querySelector(`table[${TABLE_MARK}]`) : null;
  const table = marked?.querySelectorAll('td').length === 1 ? [[{ text }]] : parseClipboardText(text);
  if (!marked || marked.getAttribute(TABLE_MARK) !== site) return table;
  const rows = Array.from(marked.querySelectorAll('tr'), (tr) => Array.from(tr.querySelectorAll('td')));
  if (rows.length !== table.length || rows.some((cells, i) => cells.length !== table[i].length)) return table;
  return table.map((row, r) => row.map((cell, c) => {
    const token = rows[r][c].getAttribute(TOKEN_MARK);
    return token === null ? cell : { ...cell, token };
  }));
}

/** What this page put on the clipboard last, for a read that answers its text alone. */
let lastCopy: { text: string; table: ClipboardTable } | null = null;

/** The table this page copied last, when `text` is that copy's text. */
export const lastCopiedAs = (text: string): ClipboardTable | null => {
  const lines = (copied: string) => copied.replace(/\r\n/g, '\n');
  return text !== '' && lastCopy !== null && lines(lastCopy.text) === lines(text) ? lastCopy.table : null;
};

/**
 * Put a table on the clipboard, both forms. The copy event is the one way that
 * writes the HTML untouched and asks no permission; where the browser fires
 * none, the clipboard API takes both forms, or the text alone.
 */
export function writeClipboard(table: ClipboardTable, site: string): void {
  const text = clipboardText(table);
  const html = clipboardHtml(table, site);
  lastCopy = { text, table };
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    let written = false;
    const fill = (e: ClipboardEvent) => {
      if (!e.clipboardData) return;
      e.clipboardData.setData('text/plain', text);
      e.clipboardData.setData('text/html', html);
      e.preventDefault();
      e.stopImmediatePropagation();
      written = true;
    };
    document.addEventListener('copy', fill, true);
    try {
      document.execCommand('copy');
    } catch {
      // Refused: the clipboard API below is asked instead.
    } finally {
      document.removeEventListener('copy', fill, true);
    }
    if (written) return;
  }
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  const writeText = () => { clipboard?.writeText?.(text)?.catch(() => {}); };
  if (typeof clipboard?.write === 'function' && typeof ClipboardItem === 'function') {
    clipboard.write([new ClipboardItem({
      'text/plain': new Blob([text], { type: 'text/plain' }),
      'text/html': new Blob([html], { type: 'text/html' }),
    })]).catch(writeText);
    return;
  }
  writeText();
}
