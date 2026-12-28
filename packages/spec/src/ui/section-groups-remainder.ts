// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42813] The remainder section of `record:details`, apart from its schema
 * (`./component.zod.ts`, which re-exports both names): the record page reads it
 * before its first paint. No `zod` may enter this module
 * (`@objectstack/spec/browser-safe` serves it).
 */

/**
 * [#43131] The `group` of a `record:details` section that draws THE REST: every
 * declared field group no other section names, each under its own heading, then
 * the ungrouped fields. A field another section lists by name is not drawn
 * again. [#45872] The other sections are those of every `record:details` block
 * of the page that shows the same record; of several blocks that hold `'*'`, the
 * first in page order (the order in which the metadata lists them, regions
 * included) that is not hidden draws the rest. A `visibleWhen` in front of an
 * earlier one is read where the later one stands: one that needs what only its
 * own place gives (`data` of a container with an API binding, a tab's own row
 * fields, the page's `record` before a block bound to another record) reads as
 * not met there, and both draw the rest; if the later one stands inside a
 * `data` of its own, that one is read, and neither may draw it.
 * The value is what lets an authored page show the fields another package adds
 * to the object, without the page naming them.
 *
 * The spelling and the rules are `relatedLists`' (`RELATED_LISTS_REMAINDER`,
 * #41411): written bare (`{ group: '*' }`, no other key), at most once, at any
 * position, and drawn where it stands. Only `record:details` takes it: a form
 * section's `group` stays `SectionGroupKeySchema`.
 */
export const SECTION_GROUPS_REMAINDER = '*' as const;

/** Is this `record:details` section the remainder section `{ group: '*' }` ({@link SECTION_GROUPS_REMAINDER})? */
export function isSectionGroupsRemainder(section: unknown): boolean {
  return typeof section === 'object' && section !== null
    && (section as { group?: unknown }).group === SECTION_GROUPS_REMAINDER;
}
