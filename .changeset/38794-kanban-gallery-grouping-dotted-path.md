---
'@objectstack/lint': minor
'@objectstack/spec': patch
'@object-ui/plugin-list': patch
---

fix(lint)!: refuse a kanban or gallery list view grouped by a dotted path

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md

<!-- adr-0087: registered publish-refuses-kanban-gallery-grouping-by-a-dotted-path -->

`list-view-field-dotted` now also judges a `kanban` list view's first grouping level (its swimlane) and every grouping level of a `gallery` list view, in `os validate` / `build` and at the runtime publish gate. Both views read the grouping name as a flat key of each fetched record, so a dotted name such as `account.name` dropped every card into one "Uncategorized" swimlane or one "(empty)" group, with no warning. A grid of the same grouping was already refused (#38654); the three kinds now agree. Group by the lookup itself (`account`) instead.

A grouping name with an empty head (`.name`) is now refused on a grid too, as the engine already refused it.

A gallery grouped by a lookup now names each group by the referenced record (and keys it by the record's id) instead of drawing one "[object Object]" group.
