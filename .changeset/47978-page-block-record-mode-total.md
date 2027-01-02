---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a chart, metric or number block on a page is refused when it adds amounts in different currencies or quantities in different units

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered page-block-record-mode-total-ungrouped-refused -->

**BREAKING** for a page with an `object-chart`, `object-metric` or `element:number` block that takes the `sum`, `avg`, `min` or `max` of an amount in each record's own currency (`currencyMode: 'record'`), or of a quantity in each record's own unit (`unitMode: 'record'`), without grouping by the field that holds the code. `os validate`, `os lint`, `os build` and the save or publish of the page now report `measure-record-mode-ungrouped-refused` on it, as they already did on a dataset measure. Before, the page passed every check and the block showed an error when someone opened it, because the server refuses that query.

- An amount whose currency follows its parent is refused whatever the block groups by, as on the server.
- A `count` is not judged, and neither is an amount in one fixed currency.
- Not judged: a chart bound to a `dataset` or given rows of its own, a field reached by a path, and an object another package defines.
- Stored pages keep loading. Only the next save or publish of such a page is refused.

Fix: for one total, aggregate the amount's home-currency field, FROM `aggregate: { function: 'sum', field: 'total' }` TO `aggregate: { function: 'sum', field: 'total_home' }`. For one figure per currency, use an `object-chart` with `groupBy: 'currency_code'`.

Two corrections to the same check on a dataset measure and on the `<ObjectChart>` of a react page:

- For a total over a formula field the advice now says to store the amount first. It used to say only to group by the code, which the server refuses too.
- An `<ObjectChart>` whose `groupBy` is an object and whose field is not a `currency` or a roll-up, such as a `number` with a record currency, is no longer refused: the server answers it.

New exports of `@objectstack/lint`: `validatePageRecordModeTotals` and the type `PageRecordModeTotalFinding`.
