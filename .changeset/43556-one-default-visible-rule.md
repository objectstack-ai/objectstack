---
'@object-ui/layout': patch
---

fix(layout): an app shell without a visibility evaluator hides a menu entry whose API data source nobody reads

Clause-②: no
Metadata-protocol: none

`AppSchemaRenderer` drew a navigation entry that declares an API `dataSource` when the host passed no `evaluateVisibility`, although nothing had read the value the entry's `visible` rule is about. `NavigationRenderer` hides that entry. `AppSchemaRenderer` now uses `NavigationRenderer`'s own defaults, so the area list, the sidebar and the mobile tab bar hide the entry too, and an area that holds only such entries is not listed. A host that passes `evaluateVisibility` sees no change: it is still handed each entry and decides.
