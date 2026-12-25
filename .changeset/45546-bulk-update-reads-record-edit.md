---
"@object-ui/plugin-grid": patch
---

fix(plugin-grid): a bulk update is not offered on selected records the person may not edit

Clause-②: yes (widening)
Metadata-protocol: none

A `bulkActionDefs` entry with `operation: 'update'` was offered on any selection as long as the person could
edit the object at all, so a person who may edit only their own records could run it on other people's and have
every record refused. The selection bar and the selection's right-click menu now read the server's answer for
each selected record, the one the row menu's Edit reads: the entry is not shown when none of the selected
records may be edited, and when only some may, it runs on those and the dialog says how many it leaves out.

For a host that draws them itself, `BulkActionBar` and `useBulkActionItems` take a new optional
`recordVerdicts`, and `useBulkActionItems` an optional `allMatchingSelected`. `recordVerdicts` has the new
exported type `BulkRecordVerdicts`: a function `(recordId, 'update') => boolean | undefined`, where `false`
leaves the record out. Left out, a bulk update is offered on every selection, as before.
