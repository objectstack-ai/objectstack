/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The row numbers the import wizard SHOWS (objectstack#47114). The import door
 * counts the data rows it was sent, from 1; the person has the file open in
 * Excel, where the header is a row and so is a blank line. Every row the wizard
 * names goes through here, and nothing it sends or hands to its host does.
 */

/** The number a 0-based data row has in the file. */
export function sheetRowNumber(rowNumbers: readonly number[], rowIdx: number): number {
  // A row the file does not have still counts the header, which is row 1.
  return rowNumbers[rowIdx] ?? rowIdx + 2;
}

/**
 * Where the server's own sentences name rows, by the words around the numbers:
 * the `{{rows}}` sentences of the spec's `BUILTIN_VALIDATION_MESSAGES`, in each
 * of its languages. `importSheetRows.test.ts` renders every one of them, so a
 * reworded or a new sentence fails there. A sentence an app has overridden with
 * its own words is shown as it came.
 */
const ROW_LIST = String.raw`(\d+(?:, \d+)*)`;
const SENTENCES_NAMING_ROWS: readonly RegExp[] = [
  // en
  `^(Rows )${ROW_LIST}(?= of this import have the same match key )`,
  `(, because of row )${ROW_LIST}(?=(?:, …)?: correct it and import the )`,
  `^(Rows )${ROW_LIST}(?= name the same )`,
  `( is in more than one place of the file \\(rows )${ROW_LIST}(?=(?:, …)?, same )`,
  `( is already written from row )${ROW_LIST}(?= of the file )`,
  // zh
  `^(本次导入的第 )${ROW_LIST}(?= 行匹配键)`,
  `(未写入,原因在第 )${ROW_LIST}(?=(?:, …)? 行:)`,
  `^(第 )${ROW_LIST}(?= 行是同一个)`,
  `(出现在文件的不同位置\\(第 )${ROW_LIST}(?=(?:, …)? 行,)`,
  `^(文件第 )${ROW_LIST}(?= 行已写入同一个)`,
  // ja
  `^(このインポートの )${ROW_LIST}(?= 行目は一致キー)`,
  `(は、)${ROW_LIST}(?=(?:, …)? 行目が原因で書き込まれませんでした)`,
  `^()${ROW_LIST}(?= 行目は同じ)`,
  `(がファイル内の離れた場所にあるため\\()${ROW_LIST}(?=(?:, …)? 行目、)`,
  `(はファイルの )${ROW_LIST}(?= 行目からすでに書き込まれるため)`,
  // es
  `^(Las filas )${ROW_LIST}(?= de esta importación tienen la misma clave )`,
  `( no se escribió, a causa de la fila )${ROW_LIST}(?=(?:, …)?: corríjala )`,
  `^(Las filas )${ROW_LIST}(?= nombran el mismo registro de )`,
  `( está en más de un lugar del archivo \\(filas )${ROW_LIST}(?=(?:, …)?, mismo valor en )`,
  `( ya se escribe desde la fila )${ROW_LIST}(?= del archivo )`,
].map((source) => new RegExp(source));

/** A server sentence with the data rows it names put on their numbers in the file. */
export function inSheetRows(sentence: string, sheetRow: (rowIdx: number) => number): string {
  const naming = SENTENCES_NAMING_ROWS.find((re) => re.test(sentence));
  if (!naming) return sentence;
  return sentence.replace(naming, (_match, before: string, list: string) => (
    before + list.split(', ').map((row) => sheetRow(Number(row) - 1)).join(', ')
  ));
}
