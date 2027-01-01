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
  // zh-Hant
  `^(本次匯入的第 )${ROW_LIST}(?= 行匹配鍵)`,
  `(沒有寫入，原因出在第 )${ROW_LIST}(?=(?:, …)? 行：)`,
  `^(第 )${ROW_LIST}(?= 行屬於同一個)`,
  `(出現在檔案的不同位置（第 )${ROW_LIST}(?=(?:, …)? 行，)`,
  `^(檔案的第 )${ROW_LIST}(?= 行已寫入這個)`,
  // ar
  `^(للصفوف )${ROW_LIST}(?= من هذا الاستيراد مفتاح المطابقة نفسه )`,
  `( الذي ينتمي إليه هذا الصف، بسبب الصف )${ROW_LIST}(?=(?:, …)?: صحّحه )`,
  `^(تشير الصفوف )${ROW_LIST}(?= إلى سجل )`,
  `( نفسه في أكثر من موضع في الملف \\(الصفوف )${ROW_LIST}(?=(?:, …)?، والقيمة نفسها في )`,
  `( من الصف )${ROW_LIST}(?= في الملف \\(القيمة نفسها في )`,
  // fr
  `^(Les lignes )${ROW_LIST}(?= de cet import ont la même clé )`,
  `( n’a pas été écrit, à cause de la ligne )${ROW_LIST}(?=(?:, …)? : corrigez-la )`,
  `^(Les lignes )${ROW_LIST}(?= désignent le même enregistrement )`,
  `( figure à plusieurs endroits du fichier \\(lignes )${ROW_LIST}(?=(?:, …)?, même valeur pour )`,
  `( est déjà écrit à partir de la ligne )${ROW_LIST}(?= du fichier )`,
  // pt-BR
  `^(As linhas )${ROW_LIST}(?= desta importação têm a mesma chave )`,
  `( não foi gravado, por causa da linha )${ROW_LIST}(?=(?:, …)?: corrija-a )`,
  `^(As linhas )${ROW_LIST}(?= indicam o mesmo registro de )`,
  `( está em mais de um lugar do arquivo \\(linhas )${ROW_LIST}(?=(?:, …)?, mesmo valor em )`,
  `( já foi gravado a partir da linha )${ROW_LIST}(?= do arquivo )`,
  // ru
  `^(У строк )${ROW_LIST}(?= этого импорта одинаковый ключ )`,
  `( не записана из-за строки )${ROW_LIST}(?=(?:, …)?: исправьте её )`,
  `^(Строки )${ROW_LIST}(?= указывают на одну и ту же запись )`,
  `( находится в нескольких местах файла \\(строки )${ROW_LIST}(?=(?:, …)?, одинаковое значение )`,
  `( уже записана из строки )${ROW_LIST}(?= файла )`,
  // de
  `^(Die Zeilen )${ROW_LIST}(?= dieses Imports haben denselben Abgleichsschlüssel )`,
  `(, zu dem diese Zeile gehört, wurde wegen Zeile )${ROW_LIST}(?=(?:, …)? nicht geschrieben: )`,
  `^(Die Zeilen )${ROW_LIST}(?= nennen denselben Datensatz )`,
  `( steht an mehreren Stellen der Datei \\(Zeilen )${ROW_LIST}(?=(?:, …)?, gleicher Wert für )`,
  `( wird bereits aus Zeile )${ROW_LIST}(?= der Datei geschrieben )`,
  // ko
  `^(이 가져오기의 )${ROW_LIST}(?=행은 일치 키)`,
  `^()${ROW_LIST}(?=(?:, …)?행 때문에 이 행이 속한 )`,
  `^()${ROW_LIST}(?=행은 같은 )`,
  `( 레코드가 파일의 여러 곳에 있어\\()${ROW_LIST}(?=(?:, …)?행, )`,
  `( 레코드는 파일의 )${ROW_LIST}(?=행에서 이미 기록되어)`,
].map((source) => new RegExp(source));

/** A server sentence with the data rows it names put on their numbers in the file. */
export function inSheetRows(sentence: string, sheetRow: (rowIdx: number) => number): string {
  const naming = SENTENCES_NAMING_ROWS.find((re) => re.test(sentence));
  if (!naming) return sentence;
  return sentence.replace(naming, (_match, before: string, list: string) => (
    before + list.split(', ').map((row) => sheetRow(Number(row) - 1)).join(', ')
  ));
}
