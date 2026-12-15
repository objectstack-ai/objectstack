// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record highlights component's field limit, as a plain value; the
 * component's props shape is `./component.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * How many of an object's declared `highlightFields` (ADR-0085), after the
 * record's title field leaves the list, a SYNTHESIZED key-field strip draws.
 * The default record page draws no such strip and leaves every highlighted
 * field in its group; the strip is built only for a page that places one in
 * its `highlights` slot, by the record page synthesizer in
 * `@object-ui/plugin-detail`, which cuts the list with this count.
 *
 * Not the bound of an authored `record:highlights` block's `fields`
 * (`RecordHighlightsProps`, `./component.zod.ts`): an authored page writes its own strip.
 */
export const RECORD_HIGHLIGHTS_MAX = 6;
