// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] A read sorted by a single-choice field (`select`, `radio`) comes
 * back in the order its options are declared, for every caller of `find` and
 * `findOne` (ruling 7986059903): ascending is the order of the dropdown,
 * descending its reverse, and a value the options no longer list, then an
 * empty one, come last in both.
 *
 * The column stores the option's code, which says nothing about that order, and
 * a driver holds no option lists. So the engine, which holds the served object
 * (a picklist-bound field carries its resolved options there), hands the
 * declared codes down on the query, and each driver ranks by them in its own
 * statement; a plugin driver's rows are ranked by the engine
 * (`external-driver-floor.ts`).
 *
 * Attached to the FINAL query, after the doors, the middleware chain and
 * `beforeFind`, so a sort any of them added is ordered the same way. The key is
 * a `Symbol.for` one: no request can carry it, and the drivers read it without
 * importing this package.
 *
 * The groups of an ordered aggregate that asks for it are ranked by the same
 * codes ({@link groupKeyOptionCodes}, `aggregate-order-cut.ts`).
 *
 * Not covered: a multi-value field, which stores a list. `$gt` and `$lt` go on
 * comparing the stored code, so a caller pages such a sort by offset.
 */

import { SINGLE_OPTION_TYPES, isMultiValueField } from '@objectstack/spec/data';

/** The query key every driver's `find` reads the declared codes from. */
export const OPTION_ORDER_DIRECTIVE: unique symbol = Symbol.for('objectstack.driver.find.optionOrder');

/** The codes of `def`'s options as declared, or `undefined` when it is no single-choice field or lists none. */
function declaredCodes(def: unknown): string[] | undefined {
  const field = def as { type?: unknown; multiple?: unknown; options?: unknown } | null | undefined;
  const type = field?.type;
  if (typeof type !== 'string' || !SINGLE_OPTION_TYPES.has(type)) return undefined;
  if (isMultiValueField({ type, multiple: field?.multiple === true }) || !Array.isArray(field?.options)) return undefined;
  const codes = (field.options as Array<{ value?: unknown } | null | undefined>)
    .map((option) => option?.value)
    .filter((value) => value !== undefined && value !== null)
    .map(String);
  return codes.length > 0 ? codes : undefined;
}

/**
 * `ast` with the declared codes of each single-choice field its `orderBy`
 * names, or `ast` itself when it names none. `windowOrder` is the order that
 * picks each group's row in a latest-per read (`latest-per.ts`), which follows
 * the declared order as the list does.
 */
export function withDeclaredOptionOrder<T extends { orderBy?: unknown }>(
  ast: T,
  schema: unknown,
  windowOrder: readonly { readonly field: string }[] = [],
): T {
  const fields = (schema as { fields?: Record<string, unknown> } | null | undefined)?.fields;
  if (!fields) return ast;
  const keys = [...(Array.isArray(ast.orderBy) ? ast.orderBy : []), ...windowOrder];
  const order = new Map<string, readonly string[]>();
  for (const key of keys as Array<{ field?: unknown } | null | undefined>) {
    const name = key?.field;
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(fields, name)) continue;
    const codes = declaredCodes(fields[name]);
    if (codes !== undefined) order.set(name, codes);
  }
  return order.size > 0 ? { ...ast, [OPTION_ORDER_DIRECTIVE]: order } : ast;
}

/**
 * The declared codes of each group key that groups by a single-choice field's
 * own value, under the column the aggregated row answers it as
 * (`alias ?? field`). A date bucket is a period, never an option.
 */
export function groupKeyOptionCodes(groupBy: unknown, schema: unknown): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  const fields = (schema as { fields?: Record<string, unknown> } | null | undefined)?.fields;
  if (!fields || !Array.isArray(groupBy)) return out;
  for (const entry of groupBy as Array<string | { field?: unknown; alias?: unknown; dateGranularity?: unknown } | null | undefined>) {
    const item = typeof entry === 'string' ? { field: entry } : entry;
    const name = item?.field;
    if (typeof name !== 'string' || (item as { dateGranularity?: unknown }).dateGranularity !== undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(fields, name)) continue;
    const codes = declaredCodes(fields[name]);
    const alias = (item as { alias?: unknown }).alias;
    if (codes !== undefined) out.set(typeof alias === 'string' ? alias : name, [...new Set(codes)]);
  }
  return out;
}
