// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42678] Whether a row-level restriction kept anything back from one dataset
 * answer, or may have: the slot `query_dataset` hands to `AnalyticsService.queryDataset`, and the one
 * fact its answer reads back out of it. `provenance.scope` reads the slot, and
 * the answer's `sourceLine` is composed from `provenance`.
 *
 * The service writes it where it resolves the read scopes it runs the query
 * under (`AnalyticsService.callCtx`), so the stated scope and the statement come
 * from one resolution; where only the read can tell, it writes it once the read
 * has answered ({@link RelatedReach}). Judged over the objects the query READS — the base
 * object, every object a named member or filter reaches, every relation a
 * condition nests into — and not over a declared join the query never uses,
 * whose scope no strategy applies.
 *
 * `restricted` is `false` only when the read-scope provider answered nothing
 * for every one of those objects and the engine holds no middleware registered
 * for any of them, one exception aside: an object that only supplies the value
 * of a grouped dimension, where the read itself showed that no related record
 * was kept from the caller. What "nothing" means is the provider's: the security
 * service answers it for "no row restriction", and the plugin's bridge answers it
 * without asking anyone where the host has no security service. An object with
 * a middleware of its own counts as restricted, because a read gate there
 * narrows inside the engine and answers nobody here. The slot stays unset when
 * the service holds no read-scope provider, and an unset slot is read as
 * restricted: the rule `ObjectQuerySourceSchema.scope` states for a producer
 * that obtains no answer. Restricted says that something was kept back or may have
 * been, never how many rows.
 */
export interface RowRestrictionRequest {
  restricted?: boolean;
}

/**
 * [#47765] The grouped dimensions of one query that reach a restricted object
 * and for which the restriction is only a question: no filter, measure or date
 * window of the query reads that object. A rule there leaves every record of
 * the base object in the figures. What it can do is merge the groups of the
 * records it hides into one. Whether it did is known only once the read has
 * run, so the service hands this to the strategy, and the strategy that read
 * the groups answers it.
 *
 * `every` is `true` only when the strategy read every group, before any limit
 * cut them, and each of these dimensions found a readable related record behind
 * each of its keys. Left unset by a strategy that cannot say (a host's own, the
 * in-memory fallback), and an unset answer is read as restricted.
 */
export interface RelatedReach {
  readonly dimensions: ReadonlySet<string>;
  every?: boolean;
}

/**
 * Answer `reach` for the groups a strategy read: `reached` says of one
 * dimension whether each of its keys found a readable related record, and is
 * `undefined` for a dimension the strategy did not look at.
 */
export function answerRelatedReach(reach: RelatedReach | undefined, reached: (dimension: string) => boolean | undefined): void {
  if (reach) reach.every = [...reach.dimensions].every((dimension) => reached(dimension) === true);
}

/**
 * Record one query's verdict. A dataset answer can take several queries (a
 * measure with its own filter, `compareTo`, totals): one restricted query makes
 * the answer restricted, and a later unrestricted one does not take that back.
 */
export function noteRowRestriction(request: RowRestrictionRequest, restricted: boolean): void {
  request.restricted = request.restricted === true || restricted;
}
