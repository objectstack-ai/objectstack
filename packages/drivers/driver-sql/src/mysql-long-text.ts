// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MySQL's `TEXT` holds 65,535 bytes, where Postgres' and SQLite's hold any
 * string the platform stores. So a text column whose field declares a length
 * `TEXT` cannot hold is `LONGTEXT` there (up to 4 GB): the emitter builds it
 * so, and the differ reports an older `TEXT` column under such a field as
 * `widen_text_to_longtext`, which loses nothing.
 *
 * Only a DECLARED length asks for it. A text field with no `maxLength` stays
 * `TEXT`: changing the type rewrites the table, and every text column of every
 * application would be listed for it.
 */

/** The characters every `TEXT` value of a utf8mb4 column can hold: 65,535 bytes at four bytes each. */
export const MYSQL_TEXT_MAX_CHARS = 16_383;

/** Whether `field` declares a `maxLength` a MySQL `TEXT` column cannot hold. */
export function declaresMysqlLongText(field: unknown): boolean {
  const declared = (field as { maxLength?: unknown } | null | undefined)?.maxLength;
  return typeof declared === 'number' && Number.isInteger(declared) && declared > MYSQL_TEXT_MAX_CHARS;
}

/** The characters each shorter type of the family is sure to hold, at four bytes each. */
const SHORTER_TEXT_CHARS: Readonly<Record<string, number>> = { tinytext: 63, text: MYSQL_TEXT_MAX_CHARS, mediumtext: 4_194_303 };

/** Whether a physical column of type `type` is a text column that cannot hold what `field` declares. */
export function needsMysqlLongText(field: unknown, type: string | undefined): boolean {
  const holds = SHORTER_TEXT_CHARS[String(type ?? '').trim().toLowerCase()];
  return holds !== undefined && declaresMysqlLongText(field) && (field as { maxLength: number }).maxLength > holds;
}
