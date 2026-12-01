---
'@object-ui/plugin-view': patch
'@object-ui/app-shell': patch
'@objectstack/console': patch
---

perf(plugin-view, app-shell): an object list stops loading the form package before its first screen

Clause-②: no
Metadata-protocol: none

An object list page fetched the whole form package (about 46 KB gzip) before its first screen, though it draws a form only when someone creates or edits a record. Two things did this. The object view imported its create and edit form statically, and the console drew a closed record-form dialog on every object page. Now the object view loads its form the first time one opens, and the console mounts the record-form dialog the first time it opens and keeps it mounted after that, so closing it works as before.

Nothing a user sees or saves changes, apart from a short wait the first time a form opens on a page. Nothing to migrate.
