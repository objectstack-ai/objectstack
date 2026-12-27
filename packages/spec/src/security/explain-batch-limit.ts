// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The batch explain request's size limit, as a plain value; the request shape
 * that enforces it is `./explain.zod.ts`.
 *
 * Zod-free, so a browser splits its requests by it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * [#8326] Hard cap on `recordIds` per batch explain request. The batch form is
 * a transport amortization of the singular evaluation (a 50-row list page was
 * measured at 2 probes per row = 100 POSTs without it), not a bulk-scan API —
 * the cap keeps one request's evaluation cost bounded, and a consumer with
 * more records paginates under it.
 */
export const EXPLAIN_BATCH_MAX_RECORD_IDS = 200;
