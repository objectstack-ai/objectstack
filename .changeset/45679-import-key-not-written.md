---
'@objectstack/core': patch
---

Clause-②: no
Metadata-protocol: none

An import that finds records by a key no longer writes the key back when it is unchanged (objectstack#45679). A person who may edit some fields of a record but not its key was refused on every row, "not permitted to edit", and can now import those fields. The dry run gives the same answer. A key the record holds in another form, such as another letter case, is still written and judged as any field, and so is the key of a record the import creates.
