---
"@objectstack/cli": patch
---

fix(cli): `os pull` keeps a field changed in the files and a field added below it in Studio, without conflict marks

Clause-②: no
Metadata-protocol: none
Skills-docs: none — the platform skill's sentences on `os pull` and conflict marks stay true

`os pull` merged line by line, as git does, and git takes neighbouring lines for one place. So a label changed in the last field of a file and a field added in Studio, which comes last, ended in a conflict, though no value was changed on both sides. The same held for two values that stand on one line, such as a field's `label` and its `required`.

Where the text merge finds a conflict, the two sides are now compared value by value. When each side changed values of its own, both are written into the file, with its comments and its layout as they are.

Still marked, for a person to decide: one value changed on both sides, something removed on one side and changed on the other, a field or a filter that became another kind of thing (another `type`, `kind`, `language`, `operator` or `reference`), fields or list views moved in two ways, and entries added, removed or moved in one list, such as a menu or a view's columns, on both sides. A file that holds one such conflict is marked as before, its neighbouring changes included.

Nothing to migrate.
