---
'@objectstack/spec': minor
'@objectstack/service-analytics': minor
'@objectstack/verify': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(spec,service-analytics): a measure that shows a sum with the opposite sign

Clause-②: yes (widening)
Metadata-protocol: added

- A `sum` measure of a dataset takes `reverseSign: true`. Records that add up to -9 are answered as 9, which is what a report
  of goods sold shows from a ledger that stores what goes out below zero:

  ```ts
  { name: 'sold_qty', aggregate: 'sum', field: 'quantity', filter: { reason: 'sale' }, reverseSign: true }
  ```

- Totals, order, a `compareTo` column and a `derived` measure go by the number shown. It combines with a measure `filter`
  and with `balance`. A click opens the records of the sum, which a `derived` measure that turns the sign cannot do.
- Refused with a message: `reverseSign` on another aggregate, on a `derived` or a `duration` measure, and such a measure on a
  query of the cube (`POST /analytics/query`), which would answer the stored sum under the same name.
- Studio's dataset form has it as *Opposite Sign*, `list_datasets` names it, and `os verify --dashboard-windows` judges
  such a measure as it judges a sum.
