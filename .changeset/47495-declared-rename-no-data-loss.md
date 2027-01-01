---
"@objectstack/metadata-protocol": patch
---

fix(metadata-protocol): a field renamed with `renamedFrom` is saved without the data loss refusal

Clause-②: no
Metadata-protocol: none

Saving an object answered `409 DESTRUCTIVE_CHANGE` for a field whose new name declares `renamedFrom`, although publishing renames the column and keeps every value. The way on was `force` (`--allow-data-loss` of `os push`), which also lets a real loss of the same object through. The save now asks the database driver which declared renames it carries out, and those are no removal any more. What the carried values would meet, another type or `required` with no default, is still asked about, and a rename the driver cannot carry out is still refused, with its reason. Where a field is removed beside a new one, the refusal says how to declare the rename.
