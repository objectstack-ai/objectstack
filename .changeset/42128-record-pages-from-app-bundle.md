---
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

perf(console): opening a record inside an app reads its record page from the app bundle, not the `/meta/page` list

Clause-②: no
Metadata-protocol: none

Opening a record from a list in an app used to wait for the environment's whole page list (`GET /api/v1/meta/page`) before the record page could draw, although the app bundle the console already holds carries every page bound to the objects it holds. For an object the bundle holds, the record route now picks the record page from the bundle and sends no `/meta/page` request; a record of an object outside the bundle still reads the page list, as before. Measured on `examples/app-crm` with a production console under 600 ms latency and 25 KB/s, the record's fields appeared about 0.45 s sooner.

`@object-ui/react`: `MetadataContextValue` gains an optional `readRecordPages(objectName)` member, answering `{ pages, settled }`: the pages bound to that object. `usePageAssignment` reads through it when the provider offers it and skips `ensureType('page')`; a provider without it behaves as before. The hook's `pageName` override keeps its meaning: a name the object's pages do not hold is still answered from the page list.
