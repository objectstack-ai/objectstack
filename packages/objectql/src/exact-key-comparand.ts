// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A comparand that names a RECORD: `id`, or a column holding a related
 * record's id. Every other comparand is a quantity, and reading `"0.1"` as the
 * nearest double is what a number field means. A key names one row, so the
 * nearest double is the wrong row.
 *
 * Measured on SQLite, PostgreSQL 16 and MySQL 8 over a table keyed by a
 * `bigint` holding 9007199254740992 and 9007199254740993: the number arm
 * narrowed `where.id` `"9007199254740993"` to `9007199254740992`, so a GET
 * answered the other row, and a DELETE, a bulk delete and a bulk update reached
 * it and reported success.
 *
 * Two rules, asked before the number arm at each position it judges:
 *
 *  - Text stays the text it is where no number names it exactly
 *    (`exactNumberOf`). Every SQL dialect binds it to the key column exactly;
 *    a backend that stores keys as doubles matches no row, never another one.
 *    An exponent spelling has no exact bind, so it is refused.
 *  - A JavaScript number past 2^53 is refused, under a relation too. More than
 *    one key reads as it, and which one the caller wrote was lost before the
 *    platform saw it (a JSON number is parsed into a double).
 *
 * A `bigint` past 2^53 is the comparand-type door's refusal, one door later.
 */

import { exactNumberOf, isInexactInteger } from '@objectstack/core';
import { ValidationError } from './validation/record-validator.js';

/** A key comparand the door refuses, and what its refusal is written from. */
export interface InexactKeyComparand {
  readonly field: string;
  readonly path: string;
  readonly value: number | string;
}

/** What the key rules answer: keep `value` as written, refuse it, or leave it to the field's own arm. */
export type KeyComparandReading = 'as-written' | 'refused' | 'not-judged';

const PLAIN_DECIMAL = /^-?\d+(?:\.\d+)?$/;

/**
 * @param numeric - whether the column is one the number arm judges, so that
 *   text spelling a number would be narrowed to it.
 */
export function readKeyComparand(comparand: unknown, numeric: boolean): KeyComparandReading {
  if (isInexactInteger(comparand)) return 'refused';
  if (!numeric || typeof comparand !== 'string' || !Number.isFinite(Number(comparand))) return 'not-judged';
  if (exactNumberOf(comparand) !== undefined) return 'not-judged';
  if (PLAIN_DECIMAL.test(comparand)) return 'as-written';
  return /^-?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(comparand) ? 'refused' : 'not-judged';
}

/** `INVALID_FILTER` / 400: which key, why it cannot be matched, and what to send. */
export function inexactKeyComparandMessage(site: InexactKeyComparand, context: string): string {
  const written = typeof site.value === 'number' ? `the number ${site.value}` : JSON.stringify(site.value);
  return (
    `${context}: "${site.field}" names a record, and ${site.path} is ${written}, which is past the integers a ` +
    'JavaScript number holds exactly (2^53). More than one key reads as it, so it could reach another record. ' +
    'Send the key as a string of its digits, the way the record answers it. The filter was NOT applied.'
  );
}

/**
 * Refuse an update whose payload names its row by a JavaScript number past
 * 2^53. With no `where`, that `id` is the only address, and the row it rounds
 * to is the one the statement would write. The data API refuses a numeric id in
 * its request schema, so only an in-process caller reaches this.
 */
export function assertExactPayloadId(object: string, data: unknown): void {
  const id = (data as { id?: unknown } | null | undefined)?.id;
  if (!isInexactInteger(id)) return;
  throw new ValidationError([{
    field: 'id',
    code: 'invalid_type',
    message:
      `update('${object}'): "id" is the number ${id}, which is past the integers a JavaScript number holds ` +
      'exactly (2^53). More than one key reads as it, so it could reach another record. ' +
      'Send the key as a string of its digits, the way the record answers it. Nothing was written.',
  }]);
}
