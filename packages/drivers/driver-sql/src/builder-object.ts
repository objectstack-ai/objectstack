// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43022] The object a query builder was opened for.
 *
 * The filter compiler is handed a builder, and every per-object fact it reads
 * (declared types, `external.columnMap`, what a catalog said of a column) is
 * kept by OBJECT name. For a federated object the builder names the REMOTE
 * table, and one remote table may be bound by several objects, each with its
 * own fields. The table therefore does not name the object: the object bound
 * last answered for all of them.
 *
 * So the builder carries it, in knex's own `queryContext`, which a clone keeps.
 * The key is a symbol, so a host's `wrapIdentifier` or `postProcessResponse`
 * hook, which knex hands the context to, finds no name of this driver in it.
 */

import type { Knex } from 'knex';

const OBJECT = Symbol('objectstack.object');

/** `builder`, carrying the object it was opened for. */
export function forObject<Builder extends Knex.QueryBuilder>(builder: Builder, object: string): Builder {
  return builder.queryContext({ [OBJECT]: object }) as Builder;
}

/** The object {@link forObject} put on `builder`; `undefined` for a builder opened another way. */
export function objectOf(builder: { queryContext?: () => unknown } | null | undefined): string | undefined {
  const context = typeof builder?.queryContext === 'function' ? builder.queryContext() : undefined;
  return (context as { [OBJECT]?: string } | null | undefined)?.[OBJECT];
}
