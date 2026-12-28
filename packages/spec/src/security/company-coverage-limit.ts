// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The company-coverage request's size limit, as a plain value; the request
 * shape that enforces it is `./company-coverage.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/** The most ids one company-coverage request names, of each kind. */
export const COMPANY_COVERAGE_MAX_IDS = 200;
