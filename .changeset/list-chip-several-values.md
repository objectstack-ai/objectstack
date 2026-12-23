---
'@object-ui/plugin-list': patch
---

fix(list): a toolbar filter on a field that holds several values shows the matching records instead of an error

Clause-②: no
Metadata-protocol: none

Picking a person or a record on a list's toolbar filter, on a field that holds several people, records or options, asked the server for "equals". The server refuses that on such a field, so the list showed an error. The list now asks for the records that hold the picked value, or any of the picked values.

A view saved from such a list keeps the condition in that form, shown in its Filter row. A view that already holds "is any of" on such a field opens too, whether the condition is the view's own or a row of its filter panel. Nothing to migrate.
