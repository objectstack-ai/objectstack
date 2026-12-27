// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `required` on a stored field whose `expression` reads the record number
 * (#45535).
 *
 * An insert validates each row before it issues the row's number, so that a
 * write refused in validation draws none, and computes the fields that read
 * the number again right after it is issued (`recomputeAutonumberReaders`,
 * #25073). At validation such a field still holds the value computed WITHOUT
 * the number, usually `null`, so `required` refused every create for a value
 * the engine itself was about to store.
 *
 * Here `required` alone is taken out of the validation of those fields, on a
 * row that still waits for its number, and is judged on the value the row
 * stores: after the number is issued, and again when a collided number is
 * issued anew. The refusal is the validator's own (`VALIDATION_FAILED`, code
 * `required`). It costs the number, because nothing before the number can say
 * whether the field will be empty. Everything else about the field, and every
 * other field, is judged at validation as before.
 *
 * Not set aside, so judged at validation as before:
 *  - a row that brings its own number: nothing computes its readers again;
 *  - any row on a driver that issues the number only inside `create()`: the
 *    engine never sees it and stores the reader without it
 *    (`warnAutonumberReadersUnserved`), so an empty one is an empty column.
 *
 * A requirement with a condition (the field's own `visibleWhen`, or
 * `requiredWhen`) is set aside when its condition refuses the row at
 * validation; the condition keeps that verdict, only the emptiness is judged
 * again. A condition that cannot be evaluated is refused where it always was.
 */

import { isEmptyForRequired } from '@objectstack/core';
import { awaitsRecordNumber } from './autonumber-reader-faults.js';
import type { FormulaPlanEntry } from './engine-top-level.js';
import { autonumberFieldNames, storedExpressionsReading } from './engine-top-level.js';
import { ValidationError, buildFieldError, requiredWhenShown, validateRecordInScope } from './validation/record-validator.js';
import type { ValidateRecordOptions } from './validation/record-validator.js';

type Row = Record<string, unknown>;
type Fields = Record<string, any>;

/** The fields `judge` refuses as `required`. Any other refusal is not this module's to read. */
function requiredBy(judge: () => unknown): string[] {
  try {
    judge();
    return [];
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e;
    // adr0112-ok: D6 — the validator's field-addressed code, never an `error.code`
    return e.fields.filter((f) => f.code === 'required').map((f) => f.field);
  }
}

/** One insert's required readers of a record number. See the module header. */
export class AwaitedRequirements {
  /** The fields set aside on each row, by the row object the driver is handed. */
  private readonly heldByRow = new WeakMap<object, Set<string>>();

  private constructor(
    private readonly schema: { fields: Fields },
    private readonly numbers: ReadonlySet<string>,
    /** The readers `required` binds with no condition, and the schema that leaves it out. */
    private readonly always: readonly string[],
    private readonly schemaWithoutAlways: { fields: Fields },
    /** The readers a condition may require, and the schema that judges those conditions and nothing else. */
    private readonly conditional: readonly string[],
    private readonly conditionsOnly: { fields: Fields },
    private readonly messages: ValidateRecordOptions['messages'],
  ) {}

  /** `undefined` when no field of the object is affected, or no pass will compute the readers again. */
  static of(
    schema: unknown,
    plan: FormulaPlanEntry[],
    numberIssuedBeforeWrite: boolean,
    messages: ValidateRecordOptions['messages'],
  ): AwaitedRequirements | undefined {
    if (!numberIssuedBeforeWrite) return undefined;
    const numbers = autonumberFieldNames(schema);
    const readers = storedExpressionsReading(plan, numbers).map((entry) => entry.name);
    if (readers.length === 0) return undefined;
    const declared = schema as { fields: Fields };
    // Asked of the validator, over a row that holds nothing: which readers does it require?
    const always = requiredBy(() => validateRecordInScope(
      { fields: Object.fromEntries(readers.map((name) => [name, declared.fields[name]])) }, {}, 'insert', 'include', {}, 'deferred',
    ));
    const conditional = readers.filter((name) => declared.fields[name].requiredWhen || requiredWhenShown(declared.fields[name]));
    if (always.length === 0 && conditional.length === 0) return undefined;
    const conditionsOnly = {
      fields: Object.fromEntries(Object.entries(declared.fields).map(([name, def]) => [
        name,
        { ...def, options: undefined, ...(conditional.includes(name) ? {} : { required: false, requiredWhen: undefined }) },
      ])),
    };
    return new AwaitedRequirements(
      declared, numbers, always, withoutRequired(declared, always), conditional, conditionsOnly, messages,
    );
  }

  /** A row that is no record holds no number to wait for: the validator's own answer for it stands. */
  private awaitsNumber(row: Row): boolean {
    return row !== null && typeof row === 'object' && awaitsRecordNumber(this.numbers, row);
  }

  /** The schema the record validator judges `row` by. */
  recordSchema(row: Row): { fields: Fields } {
    if (this.always.length === 0 || !this.awaitsNumber(row)) return this.schema;
    this.heldByRow.set(row, new Set(this.always));
    return this.schemaWithoutAlways;
  }

  /** The schema the validation rules judge `row` by. `judge` runs them over the row, logging nothing unless handed a logger. */
  ruleSchema(row: Row, judge: (schema: unknown) => unknown): { fields: Fields } {
    if (this.conditional.length === 0 || !this.awaitsNumber(row)) return this.schema;
    // Silent: whatever is not set aside is judged, and logged, by the caller.
    const refused = requiredBy(() => judge(this.conditionsOnly));
    if (refused.length === 0) return this.schema;
    this.heldByRow.set(row, new Set([...(this.heldByRow.get(row) ?? []), ...refused]));
    return withoutRequired(this.schema, refused);
  }

  /** Throws the validator's refusal when a field set aside on `row` is still empty. Asked once the row carries its number. */
  judge(row: Row): void {
    const held = this.heldByRow.get(row);
    if (!held) return;
    const empty = Object.keys(this.schema.fields)
      .filter((name) => held.has(name) && isEmptyForRequired(this.schema.fields[name], row[name]));
    if (empty.length === 0) return;
    throw new ValidationError(empty.map((name) =>
      buildFieldError({ field: name, code: 'required', def: this.schema.fields[name] }, this.messages)));
  }
}

/** `schema` with `names` not required, whether by `required` or by `requiredWhen`. */
function withoutRequired(schema: { fields: Fields }, names: readonly string[]): { fields: Fields } {
  const fields = { ...schema.fields };
  for (const name of names) fields[name] = { ...fields[name], required: false, requiredWhen: undefined };
  return { ...schema, fields };
}
