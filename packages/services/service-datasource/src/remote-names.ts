// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an imported table and its columns are called here: the machine name and
 * the label a draft derives from the remote spelling.
 *
 * ## The two rules
 *
 * A name that is ASCII, or holds enough ASCII to be a name, is spelled by
 * {@link toFieldName}: itself when it is already a field name, else its
 * snake_case.
 *
 * A name with Chinese in it is romanised first and slugged, by the one
 * derivation the Console's create doors run (`@objectstack/types/slug-han`):
 * `客户名称` is `kehu_mingcheng` whether a person types that label into Studio
 * or a table brings it. ⛔ Never a second romaniser here, and never a setting in
 * front of it: a name that depended on `OS_SEARCH_PINYIN_ENABLED` would differ
 * between two deployments reading one database.
 *
 * ## Where nothing can be spelled
 *
 * The Console leaves the identifier empty for kana, Cyrillic, Arabic or bare
 * symbols, and asks the person. An import cannot stop and ask, and every such
 * column used to become `_`, `__2`, `__3`. So a column is named by its position
 * in the whole table (`column_7`), and a table, whose position among the others
 * moves as tables come and go, by a digest of its own name (`table_1c9e6b0f`).
 * Neither can be read, so the draft's review asks for a better one.
 *
 * ## The same name on every run
 *
 * A name derived here is settled over the WHOLE table, never over the columns
 * a caller included, so an import of three columns names them as an import of
 * all of them does. It also gives way to every name the first rule produces: a
 * column that already is `kehu` keeps it, wherever it stands in the table.
 *
 * Two things outside this file could still move a Chinese spelling. The
 * dictionary's readings change between versions, so this package's `pinyin-pro`
 * is one exact version. ⛔ Never a `^` range: a bump is a decision to rename the
 * tables whose reading it changes. Where a word ends is `Intl.Segmenter`'s answer,
 * from the ICU data of the running Node, and a Node upgrade can move it
 * (`dingdan_biao`, `dingdanbiao`). A column is safe from both, since an import
 * repeated keeps its stored field by the remote column. A table is not: its
 * object is found by name, so after such a move the caller names the object.
 */

import { createHash } from 'node:crypto';
import { needsRomanizer, romanizeHan, slugify, SLUG_MAX_LENGTH, type PinyinFn } from '@objectstack/types/slug-han';

/** The field-name grammar `ObjectSchema` admits (a snake_case machine name). */
const FIELD_NAME = /^[a-z_][a-z0-9_]*$/;

/** A word boundary a snake_case spelling puts a `_` at: `customerID` → `customer ID`. */
function splitWords(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

/** The snake_case of a name's ASCII letters and digits; `''` when it has none. */
function asciiName(name: string): string {
  if (FIELD_NAME.test(name)) return name;
  const snake = splitWords(name)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return /^[0-9]/.test(snake) ? `_${snake}` : snake;
}

/**
 * A remote name's ASCII spelling: the name itself when it is already a field
 * name (the SQL path, unchanged), else its snake_case — `CustomerID` →
 * `customer_id`, `Products` → `products`. An OData property is PascalCase by
 * convention, and `ObjectSchema` refuses a field key that is not snake_case, so
 * a draft that kept the remote spelling could not be saved. The remote name
 * survives in `external.columnMap`.
 */
export function toFieldName(name: string): string {
  return asciiName(name) || '_';
}

/** snake_case → Title Case label. */
export function toLabel(name: string): string {
  return name
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Anything a snake_case spelling loses, and so anything a label made from one would lose too. */
const NON_ASCII = /\P{ASCII}/u;

/**
 * The label of a table or a column: its own name where the machine name cannot
 * carry it (`客户名称`, `Größe`, `%`), else the machine name as words.
 */
export function labelOfRemote(remoteName: string, name: string): string {
  const own = remoteName.trim();
  return own && (NON_ASCII.test(own) || !asciiName(own)) ? own : toLabel(name);
}

/** `pinyin-pro`, loaded when the first of `names` holds Chinese and never otherwise. */
async function readings(names: readonly string[]): Promise<PinyinFn | undefined> {
  if (!names.some(needsRomanizer)) return undefined;
  return (await import('pinyin-pro')).pinyin as unknown as PinyinFn;
}

/**
 * The slug of a name {@link toFieldName} would lose part of: one with Chinese
 * in it, or one with no ASCII at all (`ＩＤ` still reads as `id`). `undefined`
 * for every other name; `''` where nothing in it can be spelled.
 */
function spelled(name: string, pinyin: PinyinFn | undefined): string | undefined {
  const romanised = pinyin ? romanizeHan(name, pinyin) : name;
  if (romanised === name && asciiName(name)) return undefined;
  return slugify(splitWords(romanised));
}

/** The name a column takes here in place of its ASCII spelling. */
export interface RemoteColumnName {
  name: string;
  /** What the reader is asked to look at, when the name is not a plain reading of the column's. */
  note?: string;
}

/**
 * The columns of a table that {@link toFieldName} cannot name, each with the
 * name it takes instead. Every other column is absent and keeps its rule.
 *
 * @param columns every column of the table, in the table's own order.
 * @param reserved names no column may be given.
 */
export async function remoteColumnNames(
  columns: readonly string[],
  reserved: Iterable<string> = [],
): Promise<Map<string, RemoteColumnName>> {
  const pinyin = await readings(columns);
  const spellings = new Map(columns.map((column) => [column, spelled(column, pinyin)]));
  const taken = new Set<string>(reserved);
  for (const column of columns) if (spellings.get(column) === undefined) taken.add(toFieldName(column));

  const names = new Map<string, RemoteColumnName>();
  columns.forEach((column, index) => {
    const spelling = spellings.get(column);
    if (spelling === undefined) return;
    const base = spelling || `column_${index + 1}`;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) {
      const suffix = `_${n}`;
      name = `${base.slice(0, SLUG_MAX_LENGTH - suffix.length)}${suffix}`;
    }
    taken.add(name);
    const note = !spelling
      ? `its name has nothing a field name can be made from — named '${name}' by its place in the table, rename it`
      : name !== base
        ? `its field name '${base}' is taken by another column — named '${name}', rename it`
        : undefined;
    names.set(column, { name, ...(note ? { note } : {}) });
  });
  return names;
}

/** The object name a remote table's own name gives, before any package prefix. */
export async function remoteTableName(table: string): Promise<RemoteColumnName> {
  const spelling = spelled(table, await readings([table]));
  if (spelling === undefined) return { name: toFieldName(table) };
  if (spelling) return { name: spelling };
  const name = `table_${createHash('sha256').update(table).digest('hex').slice(0, 8)}`;
  return { name, note: `its name has nothing an object name can be made from — named '${name}', rename it` };
}
