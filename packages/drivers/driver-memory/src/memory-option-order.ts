// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find`'s order on a single-choice field (`select`, `radio`): the
 * order its options are declared in, not the order of the stored codes (ruling
 * 7986059903). The engine hands the codes down on the query; the statement
 * `driver-sql` writes for the same directive is in `sql-driver-option-order.ts`,
 * and the two answer alike.
 */

/** The query key the codes ride on: set by the engine, and a symbol, so no request can carry it. */
export const OPTION_ORDER_DIRECTIVE: unique symbol = Symbol.for('objectstack.driver.find.optionOrder');

/** Each option-ordered field's codes, in the order they are declared. */
export type OptionOrderDirective = ReadonlyMap<string, readonly string[]>;

/** The directive on `query`, or `undefined` when none rides there. */
export function optionOrderDirectiveOf(query: object): OptionOrderDirective | undefined {
  return (query as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE] as OptionOrderDirective | undefined;
}

/**
 * The rank `value` sorts by, always ascending: a listed code by its position,
 * reversed for `desc`, then a value no option lists, then no value. Values of
 * one rank are ordered by the caller, as stored.
 */
export function declaredOptionRank(value: unknown, codes: readonly string[], direction: 'asc' | 'desc'): number {
  if (value === null || value === undefined) return codes.length + 1;
  const at = codes.indexOf(String(value));
  if (at === -1) return codes.length;
  return direction === 'desc' ? codes.length - 1 - at : at;
}
