// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dataset query batch's size limit, as a plain value; the batch request
 * shape that enforces it is `./analytics.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The most dataset queries one batch may carry.
 *
 * Why a bound, and why this one: a batch is one HTTP request that the server
 * answers by running every query in it, so an unbounded list is unbounded
 * executor work behind one request and one timeout. The batch exists for one
 * dashboard render — 9 queries on Delivery Operations and 18 on Chart Gallery,
 * one per widget — so 50 holds the largest dashboard measured with room to
 * spare, and it is the bound the record-page payload already puts on the
 * related lists one request may name (`RECORD_PAGE_MAX_RELATED`). A render with
 * more queries than this sends them in consecutive batches of at most this
 * many.
 *
 * Exported so the server that enforces it and the client that splits by it
 * read the one number. Declared in a module `./analytics.zod.ts` imports, so it is
 * bound before the schema factory runs at module evaluation under
 * `OS_EAGER_SCHEMAS=1` (`gen:schema`).
 */
export const DATASET_QUERY_BATCH_MAX_QUERIES = 50;
