---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a chart on a react page is refused when it adds amounts in different currencies or quantities in different units

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered react-chart-record-mode-total-ungrouped-refused -->

**BREAKING** for a page of `kind: 'react'` whose `<ObjectChart objectName aggregate={{…}}>` takes the `sum`, `avg`, `min` or `max` of an amount in each record's own currency (`currencyMode: 'record'`), or of a quantity in each record's own unit (`unitMode: 'record'`), without grouping by the field that holds the code. `os validate`, `os lint` and `os build` now report `measure-record-mode-ungrouped-refused` on it, as they already did on a dataset measure. Before, the page passed every check and the chart failed when someone opened it, because the server refuses that query.

- An amount whose currency follows its parent is refused whatever the chart groups by, as on the server.
- A `count` is not judged, and neither is an amount in one fixed currency.
- Not judged: an aggregate the page computes when it runs, a chart with a `{...spread}`, a chart given `data` or a `dataset`, and an object another package defines.
- A page saved or published on a server is not judged for this, as for the other props of a react page's blocks.

Fix: group by the code field for one bar per currency (`aggregate={{ field: 'total', function: 'sum', groupBy: 'currency_code' }}`), or aggregate the amount's home-currency field to keep another category (`aggregate={{ field: 'total_home', function: 'sum', groupBy: 'status' }}`).
