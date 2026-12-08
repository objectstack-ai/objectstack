---
"@object-ui/plugin-report": patch
"@object-ui/core": patch
"@object-ui/plugin-dashboard": patch
---

Clause-②: no
Metadata-protocol: none

A dataset-bound report whose own `runtimeFilter` names a related record's field through a relationship path (`{ 'order.account.status': { $ne: 'cancelled' } }`, served by the dataset's `include`) now drills. The drill writes that key as the nested-relation condition the record list serves (`{ order: { account: { status: { $ne: 'cancelled' } } } }`), on table, matrix and chart drills alike, and beside a relationship-path dimension too. Before, the key reached the list as written and the list refused its own query. A path the nested form cannot say exactly (past the three-hop limit, under `$not`, or compared with a `$field` reference) opens no list, and the browser console names the path (objectstack#40423).

`nestWidgetFilterPaths`, the rewrite the dashboard drill already used, is now exported from `@object-ui/core`, so the dashboard and report drills share one helper. The dashboard drill now reads it from there; its behaviour is unchanged.
