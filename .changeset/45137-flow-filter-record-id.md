---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the filter of a Get, Update or Delete record step offers the record's ID, and typing `id` picks it

Clause-②: yes (widening)
Metadata-protocol: none

In a flow's Get record, Update record and Delete record steps, the filter's field box never listed the record's own ID. Typing `id` and pressing Enter took the first field whose name contains the text, Organization on an ordinary object, and the step then found no record. The box now lists **Record ID** first, with `id` beside it, and `id` + Enter stores `id`. The field values of Create record and Update record do not list it; an `id` that the object itself declares is taken there when it is typed in full.

In the Studio pickers that share this box (fields, objects, relationships, a page block's type), a name typed in full now picks the entry of that name, also when an earlier entry has the same text as its label.
