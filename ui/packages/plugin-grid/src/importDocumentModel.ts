/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * A file that brings documents together with their lines (objectstack#44963):
 * each row is one line, and a saved mapping with `children` says which columns
 * name the document. The import door decides which rows are one document, and
 * writes it whole or not at all; its answer gives a verdict per ROW. This module
 * puts those rows back together, so that the wizard can name a refused document.
 *
 * ⛔ For what the wizard shows only. No row is sent, held back or changed by it.
 */

/** The code of a row that is not at fault itself: another row of its document is. */
export const DOCUMENT_REFUSED = 'DOCUMENT_REFUSED';

/** The code of the dry run's note on what only the import itself can check. */
export const JUDGED_ON_IMPORT = 'judged_on_import';

/** One document of the file: its rows, 0-based and next to each other. */
export interface FileDocument {
  first: number;
  last: number;
  /** The cells of its key, or '' where the file names none. */
  key: string;
}

/**
 * Which rows are one document, by the door's rule read on the cells as written:
 * a row with no document cell goes on with the document above, and so does one
 * that repeats its key, or, with no key, each cell it fills.
 *
 * @param keyCols the columns of the document's key; empty when it has none.
 * @param documentCols every column of the document.
 */
export function documentsOfRows(
  rows: ReadonlyArray<readonly string[]>,
  keyCols: readonly number[],
  documentCols: readonly number[],
): FileDocument[] {
  const cell = (row: readonly string[], col: number) => (row[col] ?? '').trim();
  const out: FileDocument[] = [];
  rows.forEach((row, i) => {
    const above = out[out.length - 1];
    const goesOn = above !== undefined && (
      documentCols.every((col) => cell(row, col) === '')
      || (keyCols.length > 0
        ? keyCols.every((col) => cell(row, col) === cell(rows[above.first], col))
        : documentCols.every((col) => cell(row, col) === '' || cell(row, col) === cell(rows[above.first], col)))
    );
    if (goesOn) above.last = i;
    else out.push({ first: i, last: i, key: keyCols.map((col) => cell(row, col)).filter(Boolean).join(' / ') });
  });
  return out;
}

/** One reason a row is refused, with the server's code when it has one. */
export interface RowReason {
  /** 0-based. */
  row: number;
  code?: string;
}

/**
 * The reasons a file is refused for, by document and in the order of the file.
 * A row that only says "another row is at fault" is left out where that row is
 * listed; a capped report may hold no other reason, and then it stays.
 */
export function reasonsByDocument<T extends RowReason>(
  documents: readonly FileDocument[],
  reasons: readonly T[],
): Array<{ document: FileDocument; reasons: T[] }> {
  const byRow: FileDocument[] = [];
  for (const document of documents) for (let row = document.first; row <= document.last; row++) byRow[row] = document;
  const byDocument = new Map<FileDocument, T[]>();
  for (const reason of [...reasons].sort((a, b) => a.row - b.row)) {
    const document = byRow[reason.row];
    if (!document) continue;
    const list = byDocument.get(document);
    if (list) list.push(reason); else byDocument.set(document, [reason]);
  }
  return [...byDocument].map(([document, all]) => {
    const own = all.filter((r) => r.code !== DOCUMENT_REFUSED);
    return { document, reasons: own.length > 0 ? own : all.slice(0, 1) };
  });
}

/**
 * The label of a field a row's error names. The door does not say whether the
 * field is the document's or the line's, so it is told by which of the two the
 * mapping writes; where that leaves both, both are named.
 */
export function documentFieldLabel(
  name: string,
  document: { labels: ReadonlyMap<string, string>; targets: ReadonlySet<string> },
  line: { labels: ReadonlyMap<string, string>; targets: ReadonlySet<string> },
): string | undefined {
  const ofDocument = document.labels.get(name);
  const ofLine = line.labels.get(name);
  if (!ofDocument || !ofLine || ofDocument === ofLine) return ofDocument ?? ofLine;
  if (document.targets.has(name) !== line.targets.has(name)) return document.targets.has(name) ? ofDocument : ofLine;
  return `${ofDocument} / ${ofLine}`;
}
