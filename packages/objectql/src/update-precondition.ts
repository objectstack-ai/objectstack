// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D4] The CALLER's by-id precondition — `expect` on `update`'s and,
 * since #42745, `delete`'s option bag (`UpdatePreconditionOptions` and
 * `DeletePreconditionOptions` in `@objectstack/spec/contracts`, whose docblocks
 * are the contract). One judge, so the two verbs admit and refuse the same
 * `expect`; each lowers the judged condition to its own driver call.
 *
 * The engine already writes a by-id update under a precondition
 * (`OperationContext.writePrecondition`: the driver's conditional `updateMany`
 * over `{ id, ...expect }`, then a readback; zero rows is
 * `ConcurrentUpdateError`). Until now only the engine's own channel (the
 * assignment cursor) and an enforcement middleware (the claim gate) could set
 * it. This module is the one judge of the caller's spelling of it, so the
 * write path asks one question and gets either the precondition to merge or a
 * refusal before anything runs:
 *
 *  - `expect` absent (or `null`, the withdrawal every option bag reads as
 *    absent) is no precondition;
 *  - on a predicate update (`where` / `multi`) it is refused — that write
 *    states its condition in `where`;
 *  - it must be a plain object with at least one key, each a column the
 *    object stores: a declared field or a platform-provisioned one (`id`,
 *    `created_at`, `updated_at`), never a `formula` (computed on read, no
 *    column to compare). An object with no field map is judged type-blind and
 *    admits any name. Each value is a scalar: equality, never an operator;
 *  - a value on a `datetime` column (the audit timestamps included) is an
 *    instant, compared at the 1 ms grain the read presents: it is lowered to
 *    the half-open range `[t, t + 1 ms)`. PostgreSQL stores microseconds and
 *    the read floors them to the millisecond, so an equality on the presented
 *    string would never match the stored value (#41708 contract review M1);
 *    the range matches it, and nothing outside that millisecond;
 *  - a `secret` / `password` column is judged by the credential guard exactly
 *    as a `where` on it is (ADR-0100), relocated to `expect`.
 *
 * The misuse refusals are plain `Error`s, the class `rejectUnknownEngineOptions`
 * throws for an option bag the engine cannot execute: a programming error of
 * an in-process caller, never a request a person made.
 */

import type { UpdatePreconditionValue } from '@objectstack/spec/contracts';
import { rejectCredentialEvaluation } from './credential-evaluation-guard.js';
import { PLATFORM_PROVISIONED_COLUMNS, selectedStoredColumns } from './declared-read-columns.js';
import { provisionedNoOperatorObjectColumn } from './no-operator-object-door.js';

/**
 * What a judged `expect` hands the write path: the condition to merge into the
 * precondition. An equality value per field, except a `datetime` instant,
 * which is the range `{ $gte, $lt }` of its millisecond.
 */
export type CallerUpdatePrecondition = Readonly<Record<string, unknown>>;

/** The millisecond an instant comparand names, or `undefined` when it names none. */
function instantMillis(value: string | number): number | undefined {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms) : undefined;
}

function isScalarPreconditionValue(value: unknown): value is UpdatePreconditionValue {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Judge the caller's `expect` on one `update` or `delete` call. Returns the
 * precondition to put on the by-id statement (`update` merges it into
 * `OperationContext.writePrecondition`), or `undefined` when the call carries
 * none; throws on every misuse, before any hook, middleware or driver runs.
 */
export function judgeCallerUpdatePrecondition(
  object: string,
  expect: unknown,
  byId: boolean,
  schema: unknown,
  context: { isSystem?: boolean } | undefined,
  schemaOf: (name: string) => unknown,
  verb: 'update' | 'delete' = 'update',
): CallerUpdatePrecondition | undefined {
  if (expect === undefined || expect === null) return undefined;
  const refuse = (why: string): never => {
    throw new Error(`${verb}('${object}') option 'expect' ${why}`);
  };
  if (!byId) {
    refuse(
      `is a by-id precondition, and this ${verb} addresses rows by a predicate: `
        + 'state the condition in `where` instead, or address one record by id.',
    );
  }
  if (typeof expect !== 'object' || Array.isArray(expect) || Object.getPrototypeOf(expect) !== Object.prototype) {
    refuse('must be a plain object of `{ <field>: <value as read> }`.');
  }
  const entries = Object.entries(expect as Record<string, unknown>);
  if (entries.length === 0) {
    refuse('is empty: name at least one field and the value it was read with, or omit `expect`.');
  }
  const fields = (schema as { fields?: unknown } | undefined)?.fields;
  const declared = fields !== null && typeof fields === 'object' && !Array.isArray(fields)
    ? (fields as Record<string, { type?: unknown } | null | undefined>)
    : undefined;
  const isDeclared = (k: string) => Object.prototype.hasOwnProperty.call(declared, k)
    || (PLATFORM_PROVISIONED_COLUMNS as readonly string[]).includes(k);
  const undeclared = declared ? entries.map(([k]) => k).filter((k) => !isDeclared(k)) : [];
  if (undeclared.length > 0) {
    refuse(`names ${undeclared.map((k) => `'${k}'`).join(', ')}, which '${object}' does not declare.`);
  }
  // A declared field with no column (a `formula`, computed on read; an
  // injected column the object's table does not provision) has nothing a
  // conditional write can compare: refuse it here, before any hook runs,
  // rather than let the driver answer with a raw error after they ran.
  const stored = declared ? selectedStoredColumns(schema as { fields?: unknown }, undefined) : undefined;
  const unstored = stored ? entries.map(([k]) => k).filter((k) => !stored.has(k)) : [];
  if (unstored.length > 0) {
    refuse(
      `names ${unstored.map((k) => `'${k}'`).join(', ')}, which ${unstored.length > 1 ? 'have' : 'has'} no stored `
        + 'column to compare (a formula is computed on read): name a stored field.',
    );
  }
  const notScalar = entries.filter(([, v]) => !isScalarPreconditionValue(v)).map(([k]) => k);
  if (notScalar.length > 0) {
    refuse(
      `compares by equality only: ${notScalar.map((k) => `'${k}'`).join(', ')} `
        + `${notScalar.length > 1 ? 'are' : 'is'} not a string, finite number, boolean or null `
        + '(an operator, an array, a Date or undefined). Pass the value an engine read of the record returned.',
    );
  }
  try {
    rejectCredentialEvaluation(object, verb, { where: expect as Record<string, unknown> }, context, schemaOf);
  } catch (e) {
    // The guard locates its refusal at `where`; this condition was written in `expect`.
    const err = e as Error & { param?: string };
    if (err?.param === 'where') {
      err.param = 'expect';
      err.message = err.message.replace(" at 'where' ", " at 'expect' ");
    }
    throw err;
  }
  // A declared field by its declared type; a provisioned column the object does
  // not declare by the type the platform stores it as (the audit timestamps are
  // `datetime`), the same one list the filter door judges them by.
  const isInstantColumn = (k: string) => (declared && Object.prototype.hasOwnProperty.call(declared, k)
    ? declared[k]?.type
    : provisionedNoOperatorObjectColumn(k)?.type) === 'datetime';
  const judged: Record<string, unknown> = {};
  const notInstant: string[] = [];
  for (const [k, v] of entries as Array<[string, UpdatePreconditionValue]>) {
    if (v === null || typeof v === 'boolean' || !isInstantColumn(k)) {
      judged[k] = v;
      continue;
    }
    const ms = instantMillis(v);
    if (ms === undefined) {
      notInstant.push(k);
      continue;
    }
    judged[k] = { $gte: new Date(ms).toISOString(), $lt: new Date(ms + 1).toISOString() };
  }
  if (notInstant.length > 0) {
    refuse(
      `compares an instant on ${notInstant.map((k) => `'${k}'`).join(', ')}, and the value given names none: `
        + 'pass the ISO string an engine read of the record returned.',
    );
  }
  return judged;
}
