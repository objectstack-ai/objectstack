---
'@objectstack/service-analytics': patch
---

docs(analytics): two comments of the dataset executor say what it does

Clause-②: no
Metadata-protocol: none

A comment said that a query for filtered measures selects one measure, and
another that the described columns follow the selection as a whole. Since
measures with one filter share a query, it selects all of those, and the columns
come by kind, each kind in the order of the selection. No behaviour changes.
