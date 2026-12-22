---
'@objectstack/spec': minor
'@object-ui/plugin-grid': minor
'@object-ui/plugin-charts': minor
---

feat: a grid grouping level can name its own heading and empty-group word; an object-bound count chart draws whole-number ticks

Clause-②: yes (widening)
Metadata-protocol: added

`grouping.fields[]` entries (`GroupingFieldSchema`) accept two optional, presentation-only keys, each a string or an inline locale map: `label`, the level's heading shown beside each group's value (default: the field's label), and `nullLabel`, the heading of the level's empty group (default: the grid's own empty word, "Empty"). Use them when one field means something narrower in one grid than its label says, for example `{ field: 'client_id', label: 'OAuth client', nullLabel: 'No client' }`. The groups, their order and their counts are unchanged. The grid draws both, whether it groups the rows in hand or the server groups them; a kanban or gallery view ignores them for now. Nothing an author already wrote needs a change.

A chart bound to an object through `aggregate: { function: 'count' }` now draws its value axis in whole numbers (0, 1, 2, 3), as a dataset-bound count chart already did. Before, a small daily count read 0, 0.75, 1.5, 2.25, 3. A `sum`, `avg`, `min` or `max` chart keeps its decimal ticks.
