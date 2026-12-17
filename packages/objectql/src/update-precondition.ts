// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D4] The CALLER's by-id precondition — `expect` on `update`'s
 * option bag (`UpdatePreconditionOptions` in `@objectstack/spec/contracts`,
 * whose docblock is the contract).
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
 *  - it must be a plain object with at least one key, each a field the object
 *    declares (an object with no field map is judged type-blind and admits any
 *    name), each value a scalar: equality, never an operator;
 *  - a `secret` / `password` column is judged by the credential guard exactly
 *    as a `where` on it is (ADR-0100), relocated to `expect`.
 *
 * The misuse refusals are plain `Error`s, the class `rejectUnknownEngineOptions`
 * throws for an option bag the engine cannot execute: a programming error of
 * an in-process caller, never a request a person made.
 */

import type { UpdatePreconditionValue } from '@objectstack/spec/contracts';
import { rejectCredentialEvaluation } from './credential-evaluation-guard.js';

/** What a judged `expect` hands the write path: the equality map to merge into the precondition. */
export type CallerUpdatePrecondition = Readonly<Record<string, UpdatePreconditionValue>>;

function isScalarPreconditionValue(value: unknown): value is UpdatePreconditionValue {
  return value === null || typeof value === 'string' || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Judge the caller's `expect` on one `update` call. Returns the precondition to
 * merge into `OperationContext.writePrecondition`, or `undefined` when the
 * call carries none; throws on every misuse, before any hook, middleware or
 * driver runs.
 */
export function judgeCallerUpdatePrecondition(
  object: string,
  expect: unknown,
  byId: boolean,
  schema: unknown,
  context: { isSystem?: boolean } | undefined,
  schemaOf: (name: string) => unknown,
): CallerUpdatePrecondition | undefined {
  if (expect === undefined || expect === null) return undefined;
  const refuse = (why: string): never => {
    throw new Error(`update('${object}') option 'expect' ${why}`);
  };
  if (!byId) {
    refuse(
      'is a by-id precondition, and this update addresses rows by a predicate: '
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
  const declared = fields !== null && typeof fields === 'object' ? (fields as Record<string, unknown>) : undefined;
  const undeclared = declared
    ? entries.map(([k]) => k).filter((k) => !Object.prototype.hasOwnProperty.call(declared, k))
    : [];
  if (undeclared.length > 0) {
    refuse(`names ${undeclared.map((k) => `'${k}'`).join(', ')}, which '${object}' does not declare.`);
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
    rejectCredentialEvaluation(object, 'update', { where: expect as Record<string, unknown> }, context, schemaOf);
  } catch (e) {
    // The guard locates its refusal at `where`; this condition was written in `expect`.
    const err = e as Error & { param?: string };
    if (err?.param === 'where') {
      err.param = 'expect';
      err.message = err.message.replace(" at 'where' ", " at 'expect' ");
    }
    throw err;
  }
  return { ...(expect as Record<string, UpdatePreconditionValue>) };
}
