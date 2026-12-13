---
'@object-ui/app-shell': patch
---

fix(studio): a new object's record-title field is required, and the field list marks it with a link to where it is changed

Clause-②: no
Metadata-protocol: none

An object created from Studio's New object now declares its `name` field `required: true`, as `os generate object` does. Before, the field was optional: a record saved without it was titled with the object label and its id, and the list's first column, the one that opens the record, read empty.

On the object's Field layout tab, the card of the field that titles the records carries a "Record title" badge (「记录标题」). Clicking it opens the object's Settings tab, where the title field is chosen; it does not select or drag the card. Objects that already exist are not changed.
