// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45994] An external column of more than one bit, bound to a field that is no
 * yes/no and no number: its value is the text of its bits, `'00000101'`, with the
 * zeros in front. That is what PostgreSQL's client answers. MySQL's answers the
 * bytes, compares a text with the column as a decimal number and stores the
 * character codes of one, so there this driver does all three.
 *
 * A filter reads the column as that text, on both databases, so every operator
 * answers what it answers over a text column: `'101'` and `'5'` are no value of a
 * `bit(8)`, and match no row. A record's key is compared bare where the record is
 * changed or deleted by it, so its index is used. A read that filters by the key
 * compares the text, as any filter does, and uses no index.
 *
 * [#47867] A write sends the digits, on both databases, and is refused before the
 * statement where it sends anything else: on MySQL here, on PostgreSQL by
 * `assertBitTexts` of `sql-driver-federated-key-text.ts`.
 *
 * A field already declared a boolean or a number over such a column keeps what it
 * did (`sql-driver-federated-key-text.ts`, "A yes/no over a wider bit column").
 *
 * PostgreSQL has no `LIKE` over any type that is no text, a `uuid` among them, and
 * failed the statement. There {@link textOperatorColumn} casts every such column,
 * for the pattern operators alone: an equality keeps its index.
 *
 * Which columns these are comes from the catalog reading of
 * `sql-driver-federated-key-text.ts`. With none, a column is read as it was before.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';
import { isNoTextColumn, takesBits, wideBitsOf, type WideBits } from './sql-driver-federated-key-text.js';
import type { SqlDriver } from './sql-driver.js';

/** What tells how a field of an external object reads its column. */
export interface BitTextHost {
  readonly booleanFields: SqlDriver['booleanFields'];
  readonly numericFields: SqlDriver['numericFields'];
  readonly knex: SqlDriver['knex'];
}

/** The bits column behind `field`, where the field reads it as text. */
export function textBitsOf(host: BitTextHost, object: string | null | undefined, field: string, column: string): WideBits | undefined {
  if (!object) return undefined;
  const bits = wideBitsOf(host.knex.client, object, column);
  if (bits === undefined || host.booleanFields[object]?.includes(field) || host.numericFields[object]?.includes(field)) return undefined;
  return bits;
}

/** The bits `value`, as MySQL answers them, spell in `width` digits. An aggregate answers a number. */
export function presentBits(value: unknown, width: number): unknown {
  if (value instanceof Uint8Array) {
    return [...value].map((byte) => byte.toString(2).padStart(8, '0')).join('').slice(-width).padStart(width, '0');
  }
  return (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) || typeof value === 'bigint'
    ? value.toString(2).padStart(width, '0')
    : value;
}

const isBitsOf = (value: unknown, width: number): value is string =>
  typeof value === 'string' && value.length === width && /^[01]+$/.test(value);

/** The bytes MySQL stores for `value`: `VALIDATION_ERROR` / 400 where it is not `width` binary digits. Bytes are taken as they are. */
export function writtenBits(field: string, value: unknown, width: number): unknown {
  if (value instanceof Uint8Array) return value;
  if (isBitsOf(value, width)) {
    const padded = value.padStart(Math.ceil(width / 8) * 8, '0');
    return Buffer.from(padded.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  }
  const err = new Error(
    `The value written to field "${field}" is not ${width} binary digits. Its database column is a bit(${width}), ` +
      `and it is written the way it reads: as a text of ${width} characters, each 0 or 1.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  throw err;
}

/** A record's key as MySQL compares it with the bare column: the number its bits spell, and no row for a text that is not `width` of them. */
export function bitsComparand(knex: Knex, value: unknown, width: number): unknown {
  return isBitsOf(value, width) ? knex.raw(BigInt(`0b${value}`).toString()) : knex.raw('NULL');
}

/** [#47867] A record's key as PostgreSQL compares it with the bare column: as it is, and no row for a text the column does not hold. */
export function bitsKeyComparand(host: BitTextHost, object: string, field: string, column: string, value: string): unknown {
  const bits = textBitsOf(host, object, field, column);
  return bits === undefined || takesBits(bits, value) ? value : host.knex.raw('NULL');
}

/** `column` read as the text of its bits, as `filterColumnExpr` answers an expression. */
export function bitsTextExpression(host: BitTextHost, object: string | null | undefined, field: string, column: string): { sql: string; bindings: string[] } | null {
  const bits = textBitsOf(host, object, field, column);
  if (bits === undefined) return null;
  if (host.knex.client.dialect !== 'mysql') return { sql: 'CAST(?? AS TEXT)', bindings: [column] };
  return bits.width === undefined ? null : { sql: `LPAD(BIN(??), ${bits.width}, '0')`, bindings: [column] };
}

/**
 * What a text operator matches in place of `column`, which is itself but for a
 * column that is read as text. Typed as the name it stands for: knex binds a raw
 * expression wherever it binds an identifier.
 */
export function textOperatorColumn(host: BitTextHost, object: string | null | undefined, field: string, column: string): string {
  const bits = bitsTextExpression(host, object, field, column);
  if (bits !== null) return host.knex.raw(bits.sql, bits.bindings) as unknown as string;
  if (!object || !isNoTextColumn(host.knex.client, object, column)) return column;
  return host.knex.raw('CAST(?? AS TEXT)', [column]) as unknown as string;
}
