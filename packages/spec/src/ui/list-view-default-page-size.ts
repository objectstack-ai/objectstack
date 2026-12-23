// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page size a list view shows when it declares none, as a plain value; the
 * `pagination` shape is `./view.zod.ts`.
 *
 * Zod-free, so a list reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The `pageSize` a list view's `pagination` carries when it names none: the
 * platform's display page size. `PaginationConfigSchema`'s `.default(...)`
 * reads this constant, so there is one declaration of the number.
 */
export const LIST_VIEW_DEFAULT_PAGE_SIZE = 50;
