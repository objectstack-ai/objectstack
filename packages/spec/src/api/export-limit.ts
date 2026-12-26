// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The size limit of one exported file, as a plain value; the export itself is
 * described in `./export.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The most rows one file of `GET` / `POST /api/v1/data/:object/export` holds.
 *
 * A request without `limit` gets every matching row up to here, and a larger
 * `limit` is read as this one. Two bounds can refuse a file of fewer rows: its
 * size, 150 MB, and the deployment's row budget (`OS_DATA_QUERY_ROW_BUDGET`).
 * A list that offers the export compares it with
 * the number of records it shows, and says so when the file holds fewer.
 */
export const EXPORT_MAX_ROWS = 1_000_000;
