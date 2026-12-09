---
"@object-ui/plugin-dashboard": patch
---

Clause-②: no
Metadata-protocol: none

A dashboard tile whose own `filter` names a related record's field through a relationship path (`{ 'parent.order.status': { $ne: 'cancelled' } }`, served by the dataset's `include`) now drills. The drill writes that key as the nested-relation condition the record list serves (`{ parent: { order: { status: { $ne: 'cancelled' } } } }`), the same way it already wrote a relationship-path dimension, on chart, table and cross-tab drills and on the KPI tile's drill alike. Before, the key reached the list as written and the drill dialog showed the list refusing its own query. A path the nested form cannot say exactly (past the three-hop limit, under `$not`, or compared with a `$field` reference) opens the localized "can't be listed from here" notice instead of a refused list (objectstack#40381).
