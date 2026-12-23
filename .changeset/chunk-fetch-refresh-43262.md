---
'@object-ui/react': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

A component whose code-split chunk failed to load now offers Refresh instead of Retry. `SchemaErrorBoundary` recognises the failed chunk with the new shared `isChunkFetchError` and offers a page reload, run only when clicked, since Retry would throw the same error at once; any other error keeps Retry. The app-shell `ErrorBoundary` uses the same recogniser when no `reloadFor` is given, and the console's `/studio` recovery imports it instead of keeping its own copy.
