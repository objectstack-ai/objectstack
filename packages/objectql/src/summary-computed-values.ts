// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44307] Which stored computed fields can refuse a value a roll-up passes
 * through on its way (`summary-rule-reads.ts`, class iii).
 *
 * A roll-up's recompute writes the row that holds it, and that write computes
 * and judges every stored computed field of the row (an `expression` on a
 * field that is not a `formula`). One by one each value in between is judged,
 * so such a field counts as reading the roll-up and the recompute is not
 * deferred, unless it is proved here that no value in between can be refused:
 *
 * - **rests**: a `boolean` whose every result is a comparison, a logical
 *   operation, a literal or null; or a `number` / `currency` whose every
 *   result is null, a literal, or `double(round(…))` (`floor`, `ceil`),
 *   divided by literals of 1 or more or not at all. Rounding makes a whole
 *   number or fails, and a failed expression stores null, so what is stored
 *   is finite; with no constraint declared, that is all the write judges.
 * - **converts**: such an amount in the currency its record names
 *   (`currencyMode: 'record'`). Its write can also be refused for its code,
 *   and, with a `homeAmount`, for the home currency, the rate or the document
 *   date. None of those is moved by the roll-up, so once one write of the row
 *   has passed them, every later value passes too, until one of them is
 *   written ({@link conversionsPassed}). Deferred only from then on.
 * - **counts**: everything else. A constraint on the field or on the fields
 *   its conversion fills; an unrounded sum, product or quotient (two finite
 *   numbers can add up past the largest one, and a quotient can divide by
 *   zero); a type with more rules of its own; an expression that reads
 *   anything but its own row, whose value depends on when it is computed.
 *
 * Accepted limit: a proof is about finite numbers, not about the column. An
 * amount past what the database column holds (65 digits on PostgreSQL and
 * MySQL), or a home amount past the largest number, is refused only if it is
 * the last value. The roll-up under it has the same column and is deferred
 * with the same limit.
 */

import { parseCelToAst } from '@objectstack/formula';
import { isValueDomainMember } from '@objectstack/spec/shared';
import { recordCurrencyFieldOf, recordCurrencyPathOf } from './validation/record-currency-code.js';

type Def = Record<string, unknown>;
type Fields = Record<string, Def | null | undefined>;
type Node = { op?: unknown; args?: unknown };

/** A stored computed amount in its record's currency, as {@link conversionsPassed} judges it. */
export interface ConvertingAmount {
  readonly object: string;
  readonly amountField: string;
  /** The field of the same row that holds the ISO 4217 code. */
  readonly codeField: string;
  /** `homeAmount.field`, when it declares one: filled by the conversion. */
  readonly homeField?: string;
  /** The codes for which the expression answers null whatever else the row holds: such a row converts nothing. */
  readonly nullForCode: readonly (null | '')[];
}

/** {@link computedFieldClass}'s answer; see the module header. */
export type ComputedFieldClass = 'counts' | 'rests' | ConvertingAmount;

/** What a write judges a number or a boolean by, beyond its type; `scale` is applied where the value is computed. */
const CONSTRAINT_KEYS = [
  'min', 'max', 'minLength', 'maxLength', 'pattern', 'regex', 'precision', 'unique', 'required',
  'requiredWhen', 'readonlyWhen', 'options', 'valueDomain', 'multiple', 'unitConfig',
] as const;

/** Functions whose answer is their arguments' alone: no clock, user, calendar or translation. */
const PURE_FUNCTIONS = new Set([
  'abs', 'round', 'floor', 'ceil', 'min', 'max', 'double', 'int', 'dyn', 'isBlank', 'coalesce', 'len',
  'upper', 'lower', 'contains', 'startsWith', 'endsWith',
]);

const PURE_OPERATORS = new Set(['?:', '||', '&&', '!_', '==', '!=', '<', '<=', '>', '>=', 'in', '+', '-', '*', '/', '%', '-_', 'list']);
const YES_NO_OPERATORS = new Set(['||', '&&', '!_', '==', '!=', '<', '<=', '>', '>=', 'in']);
const WHOLE_NUMBER_FUNCTIONS = new Set(['round', 'floor', 'ceil']);

const nodeOf = (value: unknown): Node => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Node : {});
const argsOf = (node: Node): unknown[] => (Array.isArray(node.args) ? node.args : [node.args]);

/** `[name, arguments]` of a plain call, or `undefined`. */
function callOf(node: Node): [string, unknown[]] | undefined {
  const [name, args] = argsOf(node);
  return node.op === 'call' && typeof name === 'string' && Array.isArray(args) ? [name, args] : undefined;
}

/** The parser wraps some results in `dyn(…)`, which changes no value. */
function unwrapped(value: unknown): Node {
  const node = nodeOf(value);
  const call = callOf(node);
  return call?.[0] === 'dyn' && call[1].length === 1 ? unwrapped(call[1][0]) : node;
}

/** `x` when the node is `record.x`. */
function ownFieldOf(node: Node): string | undefined {
  if (node.op !== '.') return undefined;
  const [target, field] = argsOf(node);
  const root = nodeOf(target);
  return root.op === 'id' && root.args === 'record' && typeof field === 'string' ? field : undefined;
}

/** The fields of its own row the expression reads, added to `out`; `false` when it reads or calls anything else. */
function readsOwnRowOnly(value: unknown, out: Set<string>): boolean {
  const node = nodeOf(value);
  if (node.op === 'value') return true;
  const own = ownFieldOf(node);
  if (own !== undefined) { out.add(own); return true; }
  const call = callOf(node);
  if (call) return PURE_FUNCTIONS.has(call[0]) && call[1].every((arg) => readsOwnRowOnly(arg, out));
  return typeof node.op === 'string' && PURE_OPERATORS.has(node.op) && argsOf(node).every((arg) => readsOwnRowOnly(arg, out));
}

const literalNumber = (node: Node): number | undefined =>
  (node.op === 'value' && (typeof node.args === 'number' || typeof node.args === 'bigint') ? Number(node.args) : undefined);

/** Can `value` only be null or a finite number (or fail, which stores null)? */
function finiteOrNull(value: unknown): boolean {
  const node = unwrapped(value);
  if (node.op === '?:') return argsOf(node).slice(1).every(finiteOrNull);
  if (node.op === 'value') return node.args === null || Number.isFinite(literalNumber(node));
  if (node.op === '/') {
    const [left, right] = argsOf(node);
    return (literalNumber(unwrapped(right)) ?? 0) >= 1 && finiteOrNull(left);
  }
  const call = callOf(node);
  if (call?.[0] !== 'double' || call[1].length !== 1) return false;
  return WHOLE_NUMBER_FUNCTIONS.has(callOf(unwrapped(call[1][0]))?.[0] ?? '');
}

/** Can `value` only be null, true or false? */
function yesNoOrNull(value: unknown): boolean {
  const node = unwrapped(value);
  if (node.op === '?:') return argsOf(node).slice(1).every(yesNoOrNull);
  if (node.op === 'value') return node.args === null || typeof node.args === 'boolean';
  return typeof node.op === 'string' && YES_NO_OPERATORS.has(node.op);
}

/** The codes for which `value` is `record.<code> == null || record.<code> == '' ? null : …` and answers null. */
function nullForCodes(value: unknown, codeField: string): (null | '')[] {
  const node = unwrapped(value);
  if (node.op !== '?:') return [];
  const [condition, whenTrue] = argsOf(node);
  const answer = unwrapped(whenTrue);
  if (answer.op !== 'value' || answer.args !== null) return [];
  const out: (null | '')[] = [];
  const visit = (part: unknown): void => {
    const test = unwrapped(part);
    if (test.op === '||') { argsOf(test).forEach(visit); return; }
    if (test.op !== '==') return;
    const [left, right] = argsOf(test).map(unwrapped);
    if (ownFieldOf(left!) === codeField && right!.op === 'value' && (right!.args === null || right!.args === '')) out.push(right!.args);
  };
  visit(condition);
  return out;
}

/** The CEL AST of a stored computed field's expression, or `null`. */
function astOf(def: Def | null | undefined): unknown {
  const expression = def?.expression;
  const { dialect, source } = (typeof expression === 'string' ? { source: expression } : expression ?? {}) as { dialect?: unknown; source?: unknown };
  return (dialect === undefined || dialect === 'cel') && typeof source === 'string' ? parseCelToAst(source) : null;
}

/** Is the field's database column NOT NULL (`storage.notNull`)? It refuses the null a failed expression, or an aggregate over no rows, stores. */
export const refusesNull = (def: Def): boolean => (def.storage as { notNull?: unknown } | null | undefined)?.notNull === true;

/** Does a declaration, a unique index or its database column limit what `name` may hold? */
const isConstrained = (name: string, def: Def, indexed: ReadonlySet<string>): boolean =>
  indexed.has(name) || refusesNull(def) || CONSTRAINT_KEYS.some((key) => def[key] !== undefined && def[key] !== null && def[key] !== false);

/** The home and rate fields every `homeAmount` of `fields` fills, by the amount they are converted from. */
export function convertedFields(fields: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [amountField, def] of Object.entries((fields ?? {}) as Fields)) {
    const home = (def as { currencyConfig?: { homeAmount?: unknown } } | null | undefined)?.currencyConfig?.homeAmount;
    if (home === null || typeof home !== 'object') continue;
    const { field, rateField } = home as { field?: unknown; rateField?: unknown };
    out.set(amountField, [field, rateField].filter((name): name is string => typeof name === 'string'));
  }
  return out;
}

/**
 * Can a write of `object` refuse a value `field`, a stored computed field,
 * takes on the way? `indexed` holds the fields a unique index names. See the
 * module header.
 */
export function computedFieldClass(object: string, field: string, fields: Fields, indexed: ReadonlySet<string>): ComputedFieldClass {
  const def = fields[field];
  const ast = astOf(def);
  if (!def || !ast || isConstrained(field, def, indexed)) return 'counts';
  const yesNo = def.type === 'boolean';
  if (!(yesNo ? yesNoOrNull(ast) : (def.type === 'number' || def.type === 'currency') && finiteOrNull(ast))) return 'counts';

  const reads = new Set<string>();
  if (!readsOwnRowOnly(ast, reads)) return 'counts';
  const converted = convertedFields(fields);
  const filled = new Set([...converted.values()].flat());
  const declared = Object.keys(fields);
  for (const name of reads) {
    const read = fields[name];
    // A conversion fills its fields after the expressions ran, so an
    // expression reads what the write before stored.
    if (!read || read.type === 'formula' || filled.has(name)) return 'counts';
    if (read.expression === undefined || read.expression === null) continue;
    // Not judged, which is always safe: a read of a field declared later. So a circle of reads ends here.
    if (declared.indexOf(name) >= declared.indexOf(field)) return 'counts';
    if (computedFieldClass(object, name, fields, indexed) === 'counts') return 'counts';
  }

  const codeField = recordCurrencyFieldOf(def);
  if (codeField === undefined) return 'rests';
  // The code of an amount that follows its parent's is on another row.
  if (recordCurrencyPathOf(codeField, fields) || !fields[codeField] || astOf(fields[codeField])) return 'counts';
  const targets = converted.get(field) ?? [];
  if (targets.some((name) => !fields[name] || isConstrained(name, fields[name]!, indexed))) return 'counts';
  return { object, amountField: field, codeField, homeField: targets[0], nullForCode: nullForCodes(ast, codeField) };
}

/**
 * Did the write that stored `image` pass every check `amount`'s conversion
 * makes, so that a later value of the amount passes them too? `converted` is
 * what this very write's conversion filled: a home amount merely found on the
 * row says nothing about today's rate.
 */
export function conversionsPassed(amount: ConvertingAmount, image: Record<string, unknown>, converted: Record<string, unknown>): boolean {
  const code = image[amount.codeField];
  if (code === null || code === '') return amount.nullForCode.includes(code);
  if (typeof code !== 'string' || !isValueDomainMember('iso_4217_currency', code.trim())) return false;
  return amount.homeField === undefined || typeof converted[amount.homeField] === 'number';
}
