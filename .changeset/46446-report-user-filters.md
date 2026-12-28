---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
'@object-ui/plugin-report': minor
'@object-ui/core': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(report): a report can let its reader filter it by record (`userFilters`)

Clause-②: yes (widening)
Metadata-protocol: added

A report names the dimensions of its dataset that the reader may filter by. Each one is a record picker above the report:

```ts
{
  name: 'stock_on_hand',
  type: 'summary',
  dataset: 'stock_ledger',
  rows: ['item'],
  values: ['quantity'],
  userFilters: { dimensions: ['warehouse', 'item', 'item_group'] },
}
```

- A dimension need not be in `rows` or `columns`. Its field must point to records: a lookup, a master-detail, a tree or a user field. `os lint` and `os validate` refuse an unknown dimension and one with no records to pick from, the record's own `id` included (`report-user-filter-dimension-unknown`, `report-user-filter-dimension-not-reference`).
- Several records in one picker mean any of them; two pickers filter together. The table, its totals, the chart, the comparison with the previous period, the export and the records behind a number all follow the choice.
- When the records form a tree (the object has a `tree` field), a choice includes everything below it, and the picker says so. A choice that covers more than 1,000 records shows a message in place of the numbers; the list is never cut short. Every other picker says that a choice counts only the chosen records. A reader who may not read the `tree` field gets that one. An object with several `tree` fields is followed by the first one the reader may read, so there two readers may get different numbers for one choice.
- The choice belongs to the reader. It is not saved, and it only lists records the reader may open.
- A bare list, and `fields` in place of `dimensions`, are refused with the right form. A joined report and its blocks do not take the key.

`@object-ui/core` exports `treeParentFieldOf`, `readTreeDescendants` and `TREE_DESCENDANT_LIMIT`. A report without `userFilters` is unchanged.
