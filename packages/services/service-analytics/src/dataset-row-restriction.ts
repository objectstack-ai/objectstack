// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42678] Whether a row-level restriction applied to one dataset answer: the
 * slot `query_dataset` hands to `AnalyticsService.queryDataset`, and the one
 * fact its `sourceLine` reads back out of it.
 *
 * The service writes it where it resolves the read scopes it runs the query
 * under (`AnalyticsService.callCtx`), so the sentence and the statement come
 * from one resolution. Judged over the objects the query READS — the base
 * object, every object a named member or filter reaches, every relation a
 * condition nests into — and not over a declared join the query never uses,
 * whose scope no strategy applies.
 *
 * `restricted` is `false` only when every one of those objects was asked and
 * answered "no row restriction" (`ISecurityService.getReadFilter` resolved to
 * `undefined`). It stays unset when nothing could be asked (no read-scope
 * provider), and an unset slot is read as restricted: the rule
 * `ObjectQuerySourceSchema.scope` states for a producer that obtains no answer.
 * It says that a restriction applied, never how many rows it left out.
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
