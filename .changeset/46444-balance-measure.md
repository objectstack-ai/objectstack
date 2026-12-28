---
'@objectstack/spec': minor
'@objectstack/service-analytics': minor
'@objectstack/metadata-protocol': patch
'@objectstack/platform-objects': patch
'@objectstack/verify': patch
'@object-ui/core': minor
'@object-ui/data-objectstack': minor
'@object-ui/plugin-dashboard': minor
'@object-ui/plugin-report': minor
'@object-ui/plugin-charts': minor
'@object-ui/app-shell': patch
---

feat(spec,service-analytics,ui): a dataset measure can be the balance at the start or the end of the period

A stock report needs three numbers: the quantity at the start of the period, the
movement in it and the quantity at its end. A `sum` or `count` measure now takes
`balance: { at: 'start' | 'end', dimension? }`:

```ts
{ name: 'opening_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'start' } },
{ name: 'moved_qty', aggregate: 'sum', field: 'quantity' },
{ name: 'closing_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'end' } },
```

`start` reads every record before the first day of the period, `end` every record
through its last day, so the opening plus the movement is always the closing. The
period is the reader's: the report's `dateRange`, or the date conditions of the
dashboard and the widget. Totals, `compareTo`, a measure `filter` and `derived`
measures work as for any other measure.

A click on such a number opens the records it read. The dataset answer states
them in a new key, `balanceDrillRanges`, which a host lists by in place of the
row's `drillRanges` on that date.

`POST /analytics/query` does not compute a balance and refuses one with
`400 INVALID_FIELD`. A dataset without `balance` answers as before.

`list_datasets` says which measures are a balance, and at which end. `os verify
--dashboard-windows` leaves a balance out and says so, because it reads records
outside the window on purpose. Publishing does not warn about a tile of opening
balances that reads 0, since no period is chosen at that moment.

Clause-②: yes (widening)
Metadata-protocol: added
