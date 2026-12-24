---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/components': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-detail': patch
---

fix(ui): a table that sorts the rows it holds sorts a select or radio column in the order of its options

Clause-②: yes (widening)
Metadata-protocol: none

The server sorts a `select` or `radio` field in the order its options are declared. The console still sorted by the stored code wherever it orders rows it already holds, so one priority column could read Low, Medium, High, Urgent on a list and High, Low, Medium, Urgent on a dashboard table.

These now follow the declared order too, reversed when descending, with a value the options no longer list and then an empty one last in both directions:

- a table over rows it holds: a grid with inline rows or with groups it builds itself, and the dashboard's `object-data-table`;
- a related list that is not read page by page;
- the sections of a gallery grouped by such a field.

A `data-table` column that lists `options` sorts in the order of that list. Other columns sort as before.

New public surface, all additive: `@object-ui/core` exports `compareByOptionOrder`, `optionRanksOf`, `singleChoiceOptions` and the type `OptionRanks`.
