---
"@object-ui/plugin-charts": patch
---

Clause-②: no
Metadata-protocol: none

fix(ui): the drawer of a dataset chart on a page is headed by the clicked group, and opens without an `objectName`

On a page, a click on a chart bound to a dataset with one grouping opened a drawer headed with the measure's machine name, such as "Backlog × task_count". It now says "Backlog", as on a dashboard. When the chart draws several measures, the heading adds the label of the clicked one.

A dataset chart that names no `objectName` now opens the records of the dataset's own object. Before, a click opened nothing. An `objectName` you wrote still wins. When the dataset's answer names no object, the chart is no longer shown as clickable.

A `drillDown.title` you wrote reads the same values as before, and a chart over an object without a dataset is unchanged.
