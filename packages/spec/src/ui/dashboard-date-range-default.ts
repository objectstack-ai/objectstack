// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The preset a dashboard's `dateRange` falls back to, as a plain value; the
 * `dateRange` shape is `./dashboard.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import type { DateRangePreset } from '../data/date-range-presets';

/**
 * The `defaultRange` a dashboard's `dateRange` carries when it names none:
 * `DashboardSchema` parses `dateRange: { field: 'created_at' }` to this preset
 * (its `.default(...)` reads this constant, one declaration), so a dashboard
 * that declares a date range without a preset is filtered to it, and a
 * renderer reading the document must apply it rather than treat the omission
 * as "no filter".
 */
export const DASHBOARD_DATE_RANGE_DEFAULT_RANGE = 'this_month' as const satisfies DateRangePreset;
