// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40826] `daysFromNow(record.amount)` / `daysAgo(record.amount)` — a
 * calendar-day function handed a number-valued field — refused at build.
 *
 * `daysFromNow` and `daysAgo` are declared `(int)` (`stdlib.ts`), and the
 * published contract says they take a whole number, so a fraction is refused
 * at build (`packages/spec/src/automation/flow-template-token.ts`). The literal
 * spelling already is (`daysFromNow(1.5)` is `invalid-cel`). A field is not:
 * the type check leaves a number field `dyn` (`toCelFieldTypes` in
 * `validate.ts`), so the call checks clean, while the run hands every
 * number-valued field to the evaluator as a double — a whole value included,
 * since a record is plain JS data and cel-js reads a JS number as a double —
 * and no overload takes one: the call faults with `no matching overload` on
 * every row it is evaluated for. There is no integer field type
 * (`FieldType`), so every number-valued field (`NUMERIC_VALUE_TYPES`) meets it.
 *
 * Refused, by the maintainer's ruling on the card (recorded 2026-12-11), with
 * both spellings that work: `daysFromNow(int(record.amount))`, and
 * `addDays(today(), record.amount)` (`addDays` takes `dyn` and truncates, as
 * `int()` does). One code at every site, and its sentence says what is true at
 * every one of them: the call faults wherever it is evaluated.
 *
 * Judged only where the read is proven to be the typed object's field — the
 * same reach `checkListEquality` (`validate.ts`) takes:
 *  - a `record` site: `record.<field>` / `previous.<field>`;
 *  - a flattened (flow) site whose run binds a row of the typed object
 *    (`faultOutcome: 'run-fails'`): those reads, and the bare `<field>` unless
 *    a flow variable holds the name or a node can bind names no reader sees;
 *  - never where the source compiles to a query filter (`filterCompiled`, a
 *    sharing rule's `condition`): it is never evaluated as CEL there, so the
 *    sentence would be false.
 * A name a comprehension macro binds is the macro's item inside its body, not
 * the field. Only the field read itself is judged as the argument: an
 * expression over one (`daysFromNow(record.amount + 1)`) is not.
 */

import { NUMERIC_VALUE_TYPES } from '@objectstack/spec/data';
import { COMPREHENSION_MACRO_NAMES, type CelAstNode } from './cel-engine';
import { rootMemberOf } from './relationship-traversal';
import type { ExprSchemaHint, ExprValidationError } from './validate';

/** The calendar-day functions declared `(int)`, each with the `addDays` offset sign it shifts by. */
const DAY_OFFSET_FUNCTIONS: ReadonlyMap<string, '' | '-'> = new Map([['daysFromNow', ''], ['daysAgo', '-']]);

/** The roots whose single-segment member read is the typed object's field. */
const FIELD_ROOTS = ['record', 'previous'] as const;

/** What {@link dayOffsetNumberFieldIssue} reports: the refusal's params. */
export interface DayOffsetNumberFieldCall {
  /** The call as written (printed from the AST). */
  readonly call: string;
  /** `daysFromNow` or `daysAgo`. */
  readonly function: string;
  /** The field read as written: `record.amount`, or a bare `amount` at a flow site. */
  readonly reference: string;
  /** The field's declared type (`number`, `currency`, `percent`, …). */
  readonly fieldType: string;
  /** The call with the read wrapped in `int(…)`. */
  readonly rewrite: string;
  /** The same date through `addDays`: `addDays(today(), REF)`, `-REF` for `daysAgo`. */
  readonly alternative: string;
}

/**
 * The first `daysFromNow` / `daysAgo` call in `tree` whose one argument is a
 * read of a number-valued field, or `undefined`. `bareFields`: the bare names
 * that are proven to read the field (a flattened site's), absent at a `record`
 * site.
 */
function firstDayOffsetNumberFieldCall(
  tree: CelAstNode,
  fieldTypes: Readonly<Record<string, string>>,
  bareFields: ReadonlySet<string> | undefined,
): DayOffsetNumberFieldCall | undefined {
  const numberField = (node: unknown, bound: ReadonlySet<string>): { reference: string; fieldType: string } | undefined => {
    const read = rootMemberOf(node, FIELD_ROOTS);
    if (read) {
      const fieldType = fieldTypes[read.field];
      return !bound.has(read.root) && fieldType !== undefined && NUMERIC_VALUE_TYPES.has(fieldType)
        ? { reference: `${read.root}.${read.field}`, fieldType }
        : undefined;
    }
    const { op, args } = (node ?? {}) as { op?: unknown; args?: unknown };
    if (op !== 'id' || typeof args !== 'string' || !bareFields?.has(args) || bound.has(args)) return undefined;
    const fieldType = fieldTypes[args];
    return fieldType !== undefined && NUMERIC_VALUE_TYPES.has(fieldType) ? { reference: args, fieldType } : undefined;
  };
  let found: DayOffsetNumberFieldCall | undefined;
  const walk = (node: unknown, bound: ReadonlySet<string>): void => {
    if (found || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, bound);
      return;
    }
    const { op, args } = node as { op?: unknown; args?: unknown };
    // A comprehension macro (`list.exists(x, …)`): `rcall` [name, receiver,
    // [variable, …body]]; the body reads `x` as the macro's item.
    if (
      op === 'rcall' && Array.isArray(args) && args.length === 3 && Array.isArray(args[2])
      && COMPREHENSION_MACRO_NAMES.has(String(args[0]))
    ) {
      const [variable, ...body] = args[2] as unknown[];
      const { op: vop, args: name } = (variable ?? {}) as { op?: unknown; args?: unknown };
      walk(args[1], bound);
      walk(body, vop === 'id' && typeof name === 'string' ? new Set([...bound, name]) : bound);
      return;
    }
    // A global call: `call` [name, [arg…]].
    if (
      op === 'call' && Array.isArray(args) && typeof args[0] === 'string'
      && DAY_OFFSET_FUNCTIONS.has(args[0]) && Array.isArray(args[1]) && args[1].length === 1
    ) {
      const fn = args[0];
      const read = numberField(args[1][0], bound);
      if (read) {
        found = {
          call: `${fn}(${read.reference})`,
          function: fn,
          reference: read.reference,
          fieldType: read.fieldType,
          rewrite: `${fn}(int(${read.reference}))`,
          alternative: `addDays(today(), ${DAY_OFFSET_FUNCTIONS.get(fn)}${read.reference})`,
        };
        return;
      }
    }
    for (const value of Object.values(node as Record<string, unknown>)) walk(value, bound);
  };
  walk(tree, new Set());
  return found;
}

/**
 * The `day-offset-number-field` refusal for `source`, or `null`. `ast` is the
 * caller's shared parse (`validateExpression`'s), taken only when the source
 * names one of the two functions.
 */
export function dayOffsetNumberFieldIssue(
  ast: () => CelAstNode | null,
  source: string,
  schema: ExprSchemaHint | undefined,
): ExprValidationError | null {
  const fieldTypes = schema?.fieldTypes;
  if (!fieldTypes || schema?.filterCompiled === true) return null;
  // CEL has no comments: a source that spells neither name calls neither.
  if (![...DAY_OFFSET_FUNCTIONS.keys()].some((fn) => source.includes(fn))) return null;
  const record = schema?.scope === 'record';
  // A flattened (flow) site binds a row of the typed object only where the
  // caller declares the run's outcome proven (`run-fails`).
  if (!record && schema?.faultOutcome !== 'run-fails') return null;
  const bareFields = !record && !schema?.bareNamesUnproven
    ? new Set(Object.keys(fieldTypes).filter((name) => !(schema?.flowVariables ?? []).includes(name)))
    : undefined;
  const tree = ast();
  if (tree == null) return null;
  const found = firstDayOffsetNumberFieldCall(tree, fieldTypes, bareFields);
  if (!found) return null;
  const message =
    `\`${found.call}\` — \`${found.function}\` takes a whole number of days (an int), and ` +
    `\`${found.reference}\` is a \`${found.fieldType}\` field: the run hands a number-valued field over as a ` +
    `double, a whole value included, and no overload of \`${found.function}\` takes a double, so the call faults ` +
    `on every row it is evaluated for. Write \`${found.rewrite}\`, or \`${found.alternative}\`; both drop any ` +
    'fraction of a day.';
  return { source, message, code: 'day-offset-number-field', params: found } as ExprValidationError;
}
