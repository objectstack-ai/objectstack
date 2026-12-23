---
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

perf(app-shell,data-objectstack): My approvals reads only the objects its items name

Clause-②: yes (widening)
Metadata-protocol: none

Opening My approvals, one of its items, or an approval request's own page no longer downloads the whole `object`, `page`, `view`, `report` and `dashboard` metadata lists. The page asks for the objects its items name. The child tables and related lists of a record outside the current app are found by asking the server which objects refer to it. The page shows what it showed before.

A server that cannot answer that question, refuses it or does not reply is read as before, from the whole object list, so no child table is lost.

`ObjectStackAdapter` in `@object-ui/data-objectstack` gains `readItemsOfObject(type, objectName)`, which reads the pages or the views of one object.
