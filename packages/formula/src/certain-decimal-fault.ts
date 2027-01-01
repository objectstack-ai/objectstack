// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47061] A whole number written first with a decimal, used where no number fits:
 * `'N-' + 3 * 1.5`, `1 + 2.5 ? 2 : 1`.
 *
 * The compile check types the result of `3 * 1.5` as `dyn`, and it stays so: the evaluation types it
 * so too, and `(1 + 1.5) * 2 == 5` answers because of it (#46986, `registerNumericCoercions`). But
 * `dyn` also passes beside a text and as a condition, where every row faults. So a source that the
 * check accepts is asked once more with that result typed as the decimal it is, and only a fault
 * that no row escapes is taken from the answer:
 *  - an arithmetic or an ordering with a decimal on one side and no number on the other, or a
 *    decimal as the condition of `? :` or under `!`. Never an equality, a list, a branch pair or a call: the
 *    evaluation reads those by value, or as a whole number, and can answer;
 *  - at a place every row computes ({@link everyRowComputes}).
 * The second reading has no answer there either: it takes a whole number for the decimal, and a whole
 * number fits neither place.
 */

import type { Environment } from '@marcbachmann/cel-js';
import type { CelAstNode } from './cel-engine';

type CheckedNode = CelAstNode & { readonly checkedType?: { readonly name: string } };
const isNode = (v: unknown): v is CheckedNode => v !== null && typeof v === 'object' && 'op' in v;

const ARITHMETIC: ReadonlySet<string> = new Set(['+', '-', '*', '/', '%']);

/**
 * An overload fault of an arithmetic or an ordering, with both operand types whole. In
 * `list<double> + list<int>` neither side is a decimal, and the evaluation joins the lists.
 */
const OVERLOAD_FAULT = /^no such overload: (\S.*?) (?:<=|>=|[-+*/%<>]) (\S.*)$/m;
/** A type that holds a number, or can: `dyn` has no type, and `dyn<…>` is one the check only expects. */
const canBeNumber = (type: string): boolean => /^(?:int|uint|double|dyn(?:<.*>)?)$/.test(type);

/** True when a checked source has a whole number written first with a decimal. Without one there is nothing to ask. */
export function holdsWholeThenDecimal(ast: unknown): boolean {
  if (Array.isArray(ast)) return ast.some(holdsWholeThenDecimal);
  if (!isNode(ast)) return false;
  const args = ast.args as unknown;
  if (ARITHMETIC.has(ast.op) && Array.isArray(args) && args.length === 2) {
    const [left, right] = (args as CheckedNode[]).map((side) => side.checkedType?.name);
    if (left === 'int' && right === 'double') return true;
  }
  return holdsWholeThenDecimal(args);
}

/**
 * Let the check pass an equality of two different kinds of number, which the evaluation compares by
 * value, so that it reaches what comes after. The environment is for checking alone.
 */
export function registerNumberEqualities(env: Environment): Environment {
  for (const [a, b] of [['double', 'int'], ['int', 'double']]) {
    try { env.registerOperator(`${a} == ${b}: bool`, () => false); } catch { /* declared already */ }
  }
  return env;
}

/**
 * Whether every row that evaluates `root` computes `target`. Not a branch of `? :`, nor a side of
 * `&&` or `||` (one side can answer for both), nor the body of a macro (the list can be empty), nor
 * what a method is handed (`orValue` may not read it).
 */
function everyRowComputes(root: unknown, target: unknown): boolean {
  if (root === target) return true;
  if (Array.isArray(root)) return root.some((child) => everyRowComputes(child, target));
  if (!isNode(root)) return false;
  const args = root.args as readonly unknown[];
  switch (root.op as string) {
    case '&&': case '||': return false;
    case '?:': return everyRowComputes(args[0], target);
    case 'rcall': return everyRowComputes(args[1], target);
    default: return everyRowComputes(args, target);
  }
}

/**
 * The fault of `source` that no row escapes, in the check's own words, or `null`. `env` types a whole
 * number with a decimal as a decimal.
 */
export function certainDecimalFault(env: Environment, source: string): (Error & { readonly message: string }) | null {
  const program = env.parse(source);
  const result = program.check?.() as { valid?: boolean; error?: Error & { node?: unknown } } | undefined;
  const fault = result?.valid === false ? result.error : undefined;
  if (!fault) return null;
  const overload = OVERLOAD_FAULT.exec(fault.message);
  const certain = overload
    ? (overload[1] === 'double' && !canBeNumber(overload[2])) || (overload[2] === 'double' && !canBeNumber(overload[1]))
    : /^no such overload: !double\b|^Ternary condition must be bool, got 'double'/.test(fault.message);
  return certain && everyRowComputes(program.ast, fault.node) ? fault : null;
}
