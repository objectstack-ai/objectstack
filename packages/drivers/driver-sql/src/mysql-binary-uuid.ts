// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43139] A uuid kept in a MySQL or MariaDB `BINARY(16)` column.
 *
 * MySQL has no uuid type, and its manual stores one as the 16 bytes of
 * `UUID_TO_BIN()`. The client answers such a column as a `Buffer` and compares
 * a text with it byte by byte, so an imported table keyed that way was listed
 * with an unusable id, and no id opened, changed or deleted a row.
 *
 * The driver presents the column as lower-case hyphenated uuid text and binds
 * uuid text to it as its 16 bytes, which is what it does for Oracle's `RAW(16)`
 * (`sql-driver-oracle-dialect.ts`, whose text rules are used here).
 *
 * Which columns these are comes from the database's catalog, never from a
 * value: `sql-driver-federated-key-text.ts` reads it, for external tables only.
 * `VARBINARY(16)` is not one of them. It is the usual column for an IP address,
 * and only a fixed width says that every value has 16 bytes.
 *
 * Not told apart: 16 bytes that are no uuid (an MD5 digest), which read as uuid
 * text, and the swapped order of `UUID_TO_BIN(x, 1)`, which reads as the uuid
 * the bytes spell and not as `x`. Either text still names its own row.
 */

import { describeFixedReadLeaf, refuseFixedReadLeafOnce, type ReadableIdsRefusalLog } from '@objectstack/core';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { Knex } from 'knex';
import { ORACLE_UUID_TEXT_PATTERN, isOracleUuidText } from './sql-driver-oracle-dialect.js';

/** Why a value cannot be compared with such a column or written to it. */
export const NOT_A_BINARY_UUID =
  'is not a uuid. The column is a BINARY(16) uuid in the database, and only uuid text ' +
  '(8-4-4-4-12 hexadecimal digits, the form the column reads back as, or the same 32 digits undashed) ' +
  'can be bound to it.';

/** The 16 bytes `value` names, or `undefined` when it names none. Bytes are taken as they are. */
export function binaryUuidBytes(value: unknown): Buffer | undefined {
  if (isOracleUuidText(value)) return Buffer.from(value.replace(/-/g, ''), 'hex');
  return value instanceof Uint8Array && value.length === 16 ? Buffer.from(value) : undefined;
}

/** The bytes to write to `field`: `VALIDATION_ERROR` / 400 where `value` is no uuid, as MySQL would pad or cut it. */
export function writtenUuidBytes(field: string, value: unknown): Buffer {
  const bytes = binaryUuidBytes(value);
  if (bytes !== undefined) return bytes;
  const err = new Error(`The value written to field "${field}" ${NOT_A_BINARY_UUID}`) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  throw err;
}

/**
 * {@link binaryUuidBytes} over a text COLUMN: what a fixed-read leaf's inner
 * read projects when the column it is compared with is `BINARY(16)`
 * (ADR-0155 O2, as `oracleUuidRawProjection` does it for Oracle).
 *
 * A text that is no uuid must fail the statement, as the list refuses it before
 * SQL: read as NULL or as other bytes, it would change the answer of a negated
 * filter without a word. MySQL has no function that raises in a SELECT, so such
 * a text reads a scalar subquery of two rows, which MySQL and MariaDB both
 * refuse (error 1242).
 *
 * `LOWER` because a `_bin` collation matches a pattern by case. The length is
 * asked too because `$` also matches before a final line break.
 */
export function binaryUuidProjection(knex: Knex, column: string): Knex.Raw {
  return knex.raw(
    `CASE WHEN CHAR_LENGTH(??) IN (32, 36) AND LOWER(??) REGEXP '${ORACLE_UUID_TEXT_PATTERN}' ` +
      `THEN UNHEX(REPLACE(??, '-', '')) ELSE (SELECT X'00' UNION SELECT X'01') END`,
    [column, column, column],
  );
}

/**
 * [#44884] A column that is compared with a `BINARY(16)` uuid column of another
 * table: its uuid text as the 16 bytes, in every spelling
 * {@link binaryUuidBytes} reads.
 *
 * Unlike {@link binaryUuidProjection}, a text that is no uuid does not fail the
 * statement. It is a stored lookup that names no record, so it is in no list of
 * records, as it is over a text key. It becomes one byte, which equals no
 * 16-byte key, and ⛔ never NULL: under a `NOT` the row would then be left out.
 * An empty lookup stays NULL.
 *
 * A column that is not text (`CHARSET()` answers `binary` for bytes and for
 * numbers) is compared as it is, so a `VARBINARY(16)` lookup whose type was not
 * read keeps its answer. One that was read is not wrapped ({@link binaryUuidLookup}).
 * That arm is also why the text is converted before `REGEXP`: MySQL refuses the
 * operator over bytes when it prepares the statement, whichever arm applies.
 */
export function binaryUuidOperand(knex: Knex, column: string): Knex.Raw {
  const text = 'CONVERT(?? USING utf8mb4)';
  return knex.raw(
    `CASE WHEN CHARSET(??) = 'binary' THEN ?? ` +
      `WHEN CHAR_LENGTH(${text}) IN (32, 36) AND LOWER(${text}) REGEXP '${ORACLE_UUID_TEXT_PATTERN}' ` +
      `THEN UNHEX(REPLACE(${text}, '-', '')) WHEN ?? IS NOT NULL THEN X'00' END`,
    Array<string>(6).fill(column),
  );
}

/** What the catalog says a column holds: a `BINARY(16)` uuid, other bytes, or neither (text, a number, or a column it was not asked about). */
export type BinaryForm = 'uuid' | 'bytes' | undefined;

/**
 * [#44884] The left side of `lookup IN (SELECT key FROM parent …)`. MySQL
 * compares text with bytes one by one, so a uuid kept as text beside one kept
 * as `BINARY(16)` matched no row.
 *
 * The text side is the one converted ({@link binaryUuidOperand}), so the
 * parent's key or the lookup that holds bytes keeps its index. For a text key
 * that means `subquery`'s projection, which is replaced here. A pair of one
 * kind is left as it is, and so is a uuid beside other bytes: the conversion
 * would compare them unchanged, and a wrapped column cannot use its index.
 */
export function binaryUuidLookup(
  knex: Knex,
  lookup: { readonly column: string; readonly form: BinaryForm },
  key: { readonly column: string; readonly form: BinaryForm },
  subquery: Knex.QueryBuilder,
): string | Knex.Raw {
  if (key.form === 'uuid' && lookup.form === undefined) return binaryUuidOperand(knex, lookup.column);
  if (lookup.form !== 'uuid' || key.form !== undefined) return lookup.column;
  subquery.clearSelect().select(binaryUuidOperand(knex, key.column));
  return lookup.column;
}

/** Per knex client: whether {@link refuseUnreadMysqlKey} was logged. */
const unreadLogByClient = new WeakMap<object, { logged: boolean }>();

/**
 * The refusal of a fixed-read leaf compared with a column of an external MySQL
 * table whose types were not read, in the envelope of `refuseFixedReadLeafKey`
 * (`INTERNAL_ERROR` / 500, logged at `error` once per knex client).
 */
export function refuseUnreadMysqlKey(
  evaluator: string,
  leaf: unknown,
  object: string,
  column: string,
  logger: ReadableIdsRefusalLog | undefined,
  client: object,
): Error {
  let state = unreadLogByClient.get(client);
  if (state === undefined) unreadLogByClient.set(client, (state = { logged: false }));
  const message = `${describeFixedReadLeaf(`the $in of column '${column}' of '${object}'`, leaf)}, compared with a column whose type `
    + 'this driver could not read from the MySQL catalog. The statement was NOT run. The next statement reads the catalog again.';
  return refuseFixedReadLeafOnce(evaluator, message, logger, state, object);
}
