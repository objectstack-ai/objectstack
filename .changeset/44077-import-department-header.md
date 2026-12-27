---
'@object-ui/plugin-grid': patch
---

feat(plugin-grid): an import file's department column is matched to a business unit or department field

Clause-②: yes (widening)
Metadata-protocol: none

The import wizard's automatic mapping now reads the headers `Department`, `Dept`, `Business Unit`, `部门`, `所属部门`, `部門`, `所屬部門` and `业务单元` as one meaning, so a file with one of them is matched to a field named with another. The person importing can still change the mapping.

A field passed to the wizard can carry `wholeHeaderOnly: true`: it is then matched by itself only to a header that is its name, its label or a synonym. The user import sets it on **Business Unit**, so a `Business Address` column stays unmapped.
