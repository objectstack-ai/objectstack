---
"@object-ui/plugin-report": patch
"@object-ui/core": patch
"@object-ui/plugin-dashboard": patch
"@object-ui/app-shell": patch
---

Clause-②: yes (widening) — `@object-ui/core` (published) now exports `nestWidgetFilterPaths` with its types `WidgetFilterDrill` and `WidgetFilterPathUnavailableReason`; the exported `DatasetDrillArgs` of `@object-ui/plugin-report` (published) gains `notice?: 'unavailable'`. No accept set narrows.
Metadata-protocol: none

A dataset-bound report whose own `runtimeFilter` names a related record's field through a relationship path (`{ 'order.account.status': { $ne: 'cancelled' } }`, served by the dataset's `include`) now drills. The drill writes that key as the nested-relation condition the record list serves (`{ order: { account: { status: { $ne: 'cancelled' } } } }`), on table, matrix and chart drills alike, and beside a relationship-path dimension too. Before, the key reached the list as written and the list refused its own query. A path the nested form cannot say exactly (past the three-hop limit, an empty segment, under `$not`, or compared with a `$field` reference) opens the drill dialog on its "can't be listed from here" notice instead of a list, and the browser console names the path (objectstack#40423). A relationship dimension that cannot be resolved, which used to open nothing on a click, now shows the same notice. The drill argument carries this as `notice: 'unavailable'` with no `objectFilter`, and the report page shows the notice rather than a list built from the clicked group alone.

`nestWidgetFilterPaths`, the rewrite the dashboard drill already used, is now exported from `@object-ui/core`, so the dashboard and report drills share one helper. The dashboard drill now reads it from there; its behaviour is unchanged.
