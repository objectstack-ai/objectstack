// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42678] Whether a row-level restriction applied to one dataset answer: the
 * slot `query_dataset` hands to `AnalyticsService.queryDataset`, and the one
 * fact its answer reads back out of it. `provenance.scope` reads the slot, and
 * the answer's `sourceLine` is composed from `provenance`.
 *
 * The service writes it where it resolves the read scopes it runs the query
 * under (`AnalyticsService.callCtx`), so the stated scope and the statement come
 * from one resolution. Judged over the objects the query READS — the base
 * object, every object a named member or filter reaches, every relation a
 * condition nests into — and not over a declared join the query never uses,
 * whose scope no strategy applies.
 *
 * `restricted` is `false` only when the read-scope provider answered nothing
 * for every one of those objects and the engine holds no middleware registered
 * for any of them. What "nothing" means is the provider's: the security service
 * answers it for "no row restriction", and the plugin's bridge answers it
 * without asking anyone where the host has no security service. An object with
 * a middleware of its own counts as restricted, because a read gate there
 * narrows inside the engine and answers nobody here. The slot stays unset when
 * the service holds no read-scope provider, and an unset slot is read as
 * restricted: the rule `ObjectQuerySourceSchema.scope` states for a producer
 * that obtains no answer. It says that a restriction applied or may have, never
 * how many rows it left out.
 */
export interface RowRestrictionRequest {
  restricted?: boolean;
}

/**
 * Record one query's verdict. A dataset answer can take several queries (a
 * measure with its own filter, `compareTo`, totals): one restricted query makes
 * the answer restricted, and a later unrestricted one does not take that back.
 */
export function noteRowRestriction(request: RowRestrictionRequest, restricted: boolean): void {
  request.restricted = request.restricted === true || restricted;
}
