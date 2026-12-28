---
"@object-ui/plugin-charts": patch
---

Clause-②: no
Metadata-protocol: none

fix(ui): a dataset chart on a page lists the records the clicked bar counts

A chart on a page that is bound to a dataset with one grouping and opens its own drawer listed every record of the object when it named no `xAxisKey`. With one, the bar without a value, and any grouping whose name differs from its field, listed none. A click now finds the bar's stored value and field in the dataset's answer, as a dashboard does.

Also on a chart split by a second grouping:

- A measure with its own filter, or a dataset with one, lists only the records that measure counts.
- The bar without a date lists the records without a date. Before, the list was refused.
- A chart filter on a field of a related record (`project.name`) reaches the list. Before, the list was refused.
- A bar that no list can match opens nothing and says why in the console. One example is a measure calculated from other measures. Before, it listed records under the bar's name that the bar does not count.

A `drillDown.filter` you wrote is used as before, and a chart over an object without a dataset is unchanged.
