---
'@objectstack/service-datasource': patch
---

refactor(service-datasource): an internal helper of the datasource door is renamed for what it does

Clause-②: no
Metadata-protocol: none

The Setup datasource door's internal helper that builds what it registers after a save, at each position the save dropped, was called `withoutPositions`. Since a dropped position keeps the served form (a URL with its password stripped stays, only a withheld slot goes), the helper replaces as often as it removes. It is now `withServedFormAt`, and its doc comment and the door's comment say so. The helper is not exported from the package, and behaviour is unchanged.
