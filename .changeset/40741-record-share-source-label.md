---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the record-share column that names the sharing rule reads "Granted Via", not "Source ID"

Clause-②: no
Metadata-protocol: none

Since #39706 the `source_id` cell on `sys_record_share` draws the sharing rule behind a rule grant by its name, but the column header still said "Source ID" (「来源 ID」). The field label now reads "Granted Via" (「授予来源」) in every shipped locale. "Granted By" stays the label of `granted_by`, the user behind a manual grant. Label only: the stored values and the column do not change.
