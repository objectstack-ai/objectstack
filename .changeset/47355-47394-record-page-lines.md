---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/react': patch
---

fix(record page): a child list offers only what the reader may do, and keeps its authored columns

Clause-②: no
Metadata-protocol: none

- On a record the user may read and not edit, a master-detail list whose rows are written by the right to the record (`sharingModel: 'controlled_by_parent'`) no longer offers New, Import, Add, Edit or Delete. The server refused each of them. A list whose rows have rights of their own is unchanged, and so are the object's `writeRequiresMasterRead` and `ownerMayEdit` settings.
- A column named in `tableColumns`, a related list's `columns` or a named view is now always shown. It used to disappear, header included, while no row had a value in it. Columns the platform chooses itself are still left out when empty.
- `RelatedRecordHandlers` gains the optional `addWithheld` and `rowEditWithheld`, with which a host tells a list to draw no picker and no in-place cell edit.
