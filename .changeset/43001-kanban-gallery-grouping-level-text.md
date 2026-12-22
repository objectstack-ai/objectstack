---
'@object-ui/core': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/types': patch
'@objectstack/spec': patch
---

fix(ui): kanban swimlanes and gallery sections draw a grouping level's own heading and empty-group word

Clause-②: yes (widening)
Metadata-protocol: none

A `grouping.fields[]` entry's `label` and `nullLabel` were drawn by the grid only. A kanban now draws `label` beside each swimlane's title and `nullLabel` as the title of the swimlane of cards with no value, and a gallery draws both in its section headers, each level its own. Both take a string or an inline locale map. For example `{ field: 'client_id', label: 'OAuth client', nullLabel: 'No client' }`. A view that sets neither key looks as it did: the value alone, "Uncategorized" on a kanban and "(empty)" in a gallery. The groups, their order and their counts do not change.

`@object-ui/core` exports the resolver the three surfaces share: `groupingLevelLabel`, `groupingLevelEmptyLabel`, `groupingLevelOf` and the type `GroupingLevelText`.
