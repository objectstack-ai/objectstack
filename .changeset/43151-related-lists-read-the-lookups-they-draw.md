---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

perf(record-page): a related list with declared columns reads only the lookups those columns show

Clause-②: no
Metadata-protocol: none

When a record page opens, it asks for its related lists' first rows in one request, and names for each list the lookups to resolve. A list that declares its columns (a `relatedLists` entry's `columns`, a field group's `tableColumns`, or the `columns` of a `record:related_list` block) now asks only the lookups among those columns. Before, it asked every lookup the child object declares, so the server read records that no list shows.

A related list also no longer looks up names for the lookups it leaves out. A compact card whose rows are named by a lookup outside its columns still shows that name, after a refresh as well, where it used to show the record's id.

A list that declares no columns asks every lookup, as before. No metadata changed. Nothing to migrate.
