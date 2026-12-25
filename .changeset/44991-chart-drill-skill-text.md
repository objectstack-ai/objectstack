---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

docs(skills): the chart block's `drillDown` row says what a split chart filters by and what an authored filter reads

The `drillDown` row of the `<ObjectChart>` block in the `objectstack-ui` skill said a click filters by the clicked category. On a dataset chart split by a second dimension it filters by the category and the series. The row now says so, and says what an authored `filter` reads:

- On a chart over an object and on a split chart, `event.category` is the stored value and `event.categoryLabel` is the name on screen.
- On a split chart, `event.series` and `event.seriesLabel` are the same pair for the second dimension.
- On a split chart, a group with no value gives `{ $null: true }`. So `{ buyer: '${event.series}' }` works there, and `{ buyer: { $in: ['${event.series}'] } }` does not.
- A date group gives its bucket key, not a date. On a dataset chart, leave `filter` out for it.

Only the text changed. No metadata changed, and there is nothing to migrate.
