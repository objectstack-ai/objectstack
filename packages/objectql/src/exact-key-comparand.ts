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
 * Three rules, asked before the number arm at each position it judges:
 *
 *  - The digits of an integer stay the text they are where no number names them
 *    exactly (`exactNumberOf`). Every SQL dialect binds them to the key column
 *    exactly; a backend that stores keys as doubles matches no row, never
 *    another one. One exception, on SQLite: the 1024 integers just below the
 *    smallest 64-bit one (-9223372036854775808) are read as a double and match
 *    a row keyed by it. The engine cannot refuse them by their size, because
 *    another database's key column may be wider than 64 bits.
 *  - Any other spelling no number names exactly is refused: a fraction, an
 *    exponent, a trailing point. The database rounds it to a key. By
 *    `"9007199254740993.0"` SQLite reached row …992, by `"9007199254740993.5"`
 *    SQLite and MySQL reached row …994, and PostgreSQL answered an error.
 *  - A JavaScript number past 2^53 is refused, under a relation too. More than
 *    one key reads as it, and which one the caller wrote was lost before the
 *    platform saw it (a JSON number is parsed into a double).
 *
 * A `bigint` past 2^53 is the comparand-type door's refusal, one door later.
 */

import { exactNumberOf, isInexactInteger } from '@objectstack/core';
import { NUMERIC_VALUE_TYPES } from '@objectstack/spec/data';
import { isFederatedObject } from './federated-object.js';
import { ValidationError } from './validation/record-validator.js';

/** A key comparand the door refuses, and what its refusal is written from. */
export interface InexactKeyComparand {
  readonly field: string;
  readonly path: string;
  readonly value: number | string;
}

/** What the key rules answer: keep `value` as written, refuse it, or leave it to the field's own arm. */
export type KeyComparandReading = 'as-written' | 'refused' | 'not-judged';

const INTEGER_DIGITS = /^-?\d+$/;
/** A number as a database's own text conversion takes one, which is wider than the filter grammar. */
const FRACTION_OR_EXPONENT = /^\s*\+?(-?)(?=\.?\d)(\d*)(?:\.(\d*))?([eE][+-]?\d+)?\s*$/;

/** Whether `text` spells a number with a fraction or an exponent, and no JavaScript number is that value. */
function roundsToAKey(text: string): boolean {
  const parts = FRACTION_OR_EXPONENT.exec(text);
  if (!parts) return false;
  const [, sign, whole, fraction, exponent = ''] = parts;
  if (fraction === undefined && exponent === '') return false;
  return exactNumberOf(`${sign}${whole || '0'}${fraction ? `.${fraction}` : ''}${exponent}`) === undefined;
}

/**
 * Whether the records of `schema` may be keyed by a number, so that a key's
 * text is compared as one. An external object that declares no `id` says
 * nothing about its remote key, so it may be. An `id` declared as text is taken
 * at its word, because `"7e22"` may be a whole text key: over an integer key
 * that leaves a fraction or an exponent for the database to round.
 */
export function mayBeKeyedByNumber(schema: unknown): boolean {
  if (!schema) return false;
  const id = (schema as { fields?: Record<string, { type?: string } | undefined> }).fields?.id;
  return id ? NUMERIC_VALUE_TYPES.has(id.type ?? '') : isFederatedObject(schema);
}

/** @param numberKey - whether the record named may be keyed by a number ({@link mayBeKeyedByNumber}). */
export function readKeyComparand(comparand: unknown, numberKey: boolean): KeyComparandReading {
  if (isInexactInteger(comparand)) return 'refused';
  if (!numberKey || typeof comparand !== 'string') return 'not-judged';
  if (INTEGER_DIGITS.test(comparand)) return exactNumberOf(comparand) === undefined ? 'as-written' : 'not-judged';
  return roundsToAKey(comparand) ? 'refused' : 'not-judged';
}

/**
 * What to do about a refused `value`. A text may be right as it is: an external
 * object that declares no `id` is judged as keyed by a number, and where its
 * table is keyed by text, `"12e45678"` is a whole key that no digits replace.
 */
function remedyFor(value: unknown): string {
  const digits = 'Send the key as a string of its digits, the way the record answers it.';
  return typeof value === 'string'
    ? `${digits} If the table is keyed by text, declare the object's \`id\` with \`type: 'text'\` instead.`
    : digits;
}

/** `INVALID_FILTER` / 400: which key, why it cannot be matched, and what to send. */
export function inexactKeyComparandMessage(site: InexactKeyComparand, context: string): string {
  const why = typeof site.value === 'number'
    ? `the number ${site.value}, which is past the integers a JavaScript number holds exactly (2^53). ` +
      'More than one key reads as it, so it could reach another record. '
    : `${JSON.stringify(site.value)}, a fraction or an exponent that no JavaScript number holds exactly. ` +
      'A database rounds it to a key, so it could reach another record. ';
  return (
    `${context}: "${site.field}" names a record, and ${site.path} is ${why}` +
    `${remedyFor(site.value)} The filter was NOT applied.`
  );
}

/**
 * The refusal of a write whose payload names its row by an `id` no number holds
 * exactly ({@link readKeyComparand}), or `undefined`.
 *
 * On an update with no `where`, that `id` is the only address, and the row it
 * rounds to is the one the statement would write; the data API refuses a
 * numeric id in its update schema, so only an in-process caller reaches this.
 * On an insert (#42994) the row was created under the rounded key and the
 * answer named that key: `POST /data/:object` with a JSON number answered 201.
 */
export function inexactPayloadIdRefusal(
  verb: 'insert' | 'update', object: string, schema: unknown, data: unknown,
): ValidationError | undefined {
  const id = (data as { id?: unknown } | null | undefined)?.id;
  if (readKeyComparand(id, mayBeKeyedByNumber(schema)) !== 'refused') return undefined;
  const why = typeof id === 'number'
    ? `the number ${id}, which is past the integers a JavaScript number holds exactly (2^53). More than one key reads as it`
    : `${JSON.stringify(id)}, a fraction or an exponent that no JavaScript number holds exactly. A database rounds it to a key`;
  return new ValidationError([{
    field: 'id',
    code: 'invalid_type',
    message:
      `${verb}('${object}'): "id" is ${why}, so it could ${verb === 'insert' ? 'name' : 'reach'} another record. ` +
      `${remedyFor(id)} Nothing was written.`,
  }]);
}
