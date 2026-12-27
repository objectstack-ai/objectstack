// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hole a `record:details` section heading binds, as a plain value; the
 * heading's shape and its judge are in `./component.zod.ts`.
 *
 * Zod-free, so a record page fills the heading without the schema graph
 * (`@objectstack/spec/browser-safe`, #42813).
 */

/**
 * [#23013] The ONE hole a `record:details` section heading binds: `{{ count }}`
 * — the number of values the field named by the section's `count.field` holds
 * on the current record. Inner whitespace is free (`{{count}}` is the same
 * hole), exactly as i18next and the formula template engine both trim a hole's
 * content.
 *
 * Non-global on purpose: a `g` RegExp carries `lastIndex` between calls, so a
 * shared one is a footgun. A renderer filling the hole builds its own global
 * copy from `.source`. Exported so the renderer that fills the hole and the
 * judge (`./component.zod.ts`) that refuses a heading without one read ONE grammar — two
 * readings of a hole is how a heading parses clean and still renders the hole
 * as literal text.
 */
export const SECTION_HEADING_COUNT_HOLE = /\{\{\s*count\s*\}\}/;
