---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-report': patch
---

fix(service-analytics): a number filtered through a relationship opens the records it counted

Clause-②: no
Metadata-protocol: none

- A dataset measure with a filter on a field of a related record (`filter: { 'stock_ledger.reason': 'purchase' }`), a
  dataset whose own `filter` does that, and a measure that aggregates a related field now have an entry in the answer's
  `drillScopes`. A report, a dashboard and a chart therefore open the records behind such a number, which they did not
  before.
- The entry holds the path as a nested condition (`{ stock_ledger: { reason: 'purchase' } }`), the form a record list
  serves. The numbers themselves do not change.
- Still left out: a path under `$not`, and one compared with another field (`$field`), because no nested condition says
  the same.
- `@objectstack/spec`: the description of `drillScopes` says so. No key or type changed.
