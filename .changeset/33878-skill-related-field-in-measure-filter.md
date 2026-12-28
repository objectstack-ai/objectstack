---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui teaches a filter on a field of the parent record, on one measure too, and says which numbers of a dashboard open their records

Clause-②: no
Metadata-protocol: none

The dashboards rule of `objectstack-ui` told an agent that a filter through a lookup is not reliable in analytics, and sent it to a dimension. The platform answers such a filter on a dashboard and in a report, so the rule now says how to write one: the parent in the dataset's `include`, then a `filter` on the dataset, a widget or one measure, in the nested spelling (`{ movement: { type: 'issue' } }`) or the dotted one (`{ 'movement.type': 'issue' }`). It also says what an author has to know before choosing:

- A row with no parent, or with a parent the reader may not read, is left out, under `$ne` too.
- Negate with `$ne` inside the condition. An outer `$not` counts such rows in the nested spelling, and may be refused in the dotted one.
- A dotted filter on a dataset or a measure ends the click-through of that number. The nested spelling keeps it.
- A direct call to `/analytics/query` may refuse either spelling in a measure's filter.

The Drilldown section of the same rule was wrong and is corrected. It said that a `metric` tile and a chart cannot be clicked, that the records open in a side drawer, and that the drawer has an "Open in list" link. A `metric` tile, a `table` row, a `pivot` cell and a chart's bar, point, slice or flow (not `radar`) open the records behind their number, in a dialog, and the dialog has no such link. A derived measure, and a measure whose own filter or its dataset's is dotted, are not clickable.

The file is the size it was: the shorter Drilldown section pays for the longer rule. One eval case is added (one net number from two measures that differ by a field of the parent). Nothing an author can write changes.
