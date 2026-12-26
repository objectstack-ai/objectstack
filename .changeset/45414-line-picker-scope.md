---
'@object-ui/plugin-form': patch
'@object-ui/fields': patch
---

fix(ui): a line's lookup and person cells offer what the line's own form offers

Clause-②: no
Metadata-protocol: none

In a line grid, a lookup field with `dependsOn` listed every record, and a `user` field ignored its `lookupFilters`; the full form of the same line applied both. The cells now apply them too, in the entry form, in a table on a record page and in `record:line_items`. A lookup waits for the field it depends on and names it, and only the records that fit are offered.

As on the form, when that field changes to another record the dependent pick on the same line is emptied. A pick that the person may not change on that line stays.

A `dependsOn` that names the line's own header now reads the header's id on a line that is not saved yet. The picker used to wait for a field the line's form does not show, so nothing could be chosen there. Under a header that is not saved yet it still waits.
