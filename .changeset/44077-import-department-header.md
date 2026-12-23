---
'@object-ui/plugin-grid': patch
---

feat(plugin-grid): an import file's department column is matched to a business unit or department field

Clause-②: yes (widening)
Metadata-protocol: none

The import wizard's automatic mapping now reads the headers `Department`, `Dept`, `Business Unit`, `部门`, `所属部门` and `业务单元` as one meaning, so a file with one of them is matched to a field named with another. The person importing can still change the mapping.
