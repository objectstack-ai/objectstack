// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find`'s order on a single-choice field (`select`, `radio`): the
 * order its options are declared in, not the order of the stored codes (ruling
 * 7986059903). The engine hands the codes down on the query; the statement
 * `driver-sql` writes for the same directive is in `sql-driver-option-order.ts`,
 * and the two answer alike.
 *
 * A `find` sorts by stored fields only, so a read that carries the directive
 * runs as a pipeline: match, compute one rank per option-ordered field, sort,
 * page, project. A read without it stays a `find`, which an index can serve.
 */

import type { Document, FindOptions } from 'mongodb';

/** The query key the codes ride on: set by the engine, and a symbol, so no request can carry it. */
export const OPTION_ORDER_DIRECTIVE: unique symbol = Symbol.for('objectstack.driver.find.optionOrder');

/** Each option-ordered field's codes, in the order they are declared. */
export type OptionOrderDirective = ReadonlyMap<string, readonly string[]>;

/** The computed ranks' names: never a document key, and never returned. */
const RANK_PREFIX = '__os_option_rank_';

/**
 * The rank expression of `field`, always sorted ascending: a listed code by its
 * position, reversed for descending, then a value no option lists, then no
 * value (`null` or absent).
 */
function rankOf(field: string, codes: readonly string[], direction: 1 | -1): Document {
  const listed = [...new Set(codes)];
  const stored = '$' + field;
  const position = direction === -1 ? { $subtract: [listed.length - 1, '$$at'] } : '$$at';
  const unlisted = { $cond: [{ $eq: [{ $ifNull: [stored, null] }, null] }, listed.length + 1, listed.length] };
  return {
    $let: {
      vars: { at: { $indexOfArray: [{ $literal: listed }, stored] } },
      in: { $cond: [{ $gte: ['$$at', 0] }, position, unlisted] },
    },
  };
}

/**
 * The pipeline of a read whose sort names an option-ordered field, or
 * `undefined` when it names none and stays a `find`. `filter` and `options` are
 * what that `find` would have been given.
 */
export function optionOrderPipeline(query: object, filter: Document, options: FindOptions): Document[] | undefined {
  const directive = (query as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE] as OptionOrderDirective | undefined;
  const requested = Object.entries((options.sort ?? {}) as Record<string, 1 | -1>);
  if (directive === undefined || !requested.some(([field]) => directive.has(field))) return undefined;

  const ranks: Document = {};
  const sort: Document = {};
  for (const [field, direction] of requested) {
    const codes = directive.get(field);
    if (codes !== undefined) {
      const name = RANK_PREFIX + Object.keys(ranks).length;
      ranks[name] = rankOf(field, codes, direction);
      sort[name] = 1;
    }
    sort[field] = direction;
  }
  const pipeline: Document[] = [{ $match: filter }, { $addFields: ranks }, { $sort: sort }];
  if (options.skip) pipeline.push({ $skip: options.skip });
  if (options.limit !== undefined) pipeline.push({ $limit: options.limit });
  pipeline.push({ $unset: Object.keys(ranks) }, { $project: options.projection as Document });
  return pipeline;
}
