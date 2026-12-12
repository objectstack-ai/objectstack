---
'@objectstack/metadata': patch
---

fix(metadata): the history drained-keys count no longer refuses a correct page on a linguistic collation

Clause-②: no
Metadata-protocol: none

`scrubHistoryDrainedKeys` reads `sys_metadata_history` in keyset pages, with the database ordering and bounding `id`. It then checked that every row's `id` was greater than the last one in JavaScript code-unit order. On a database whose `id` column uses a linguistic collation, such as Postgres `en_US.utf8` (the official image's default) or MySQL's default collations, mixed-case platform ids sort differently. A correct page failed with "rows out of primary-key order" at the first page boundary.

The count now walks through the shared `keysetWalk` from `@objectstack/types` and compares no ids by order. It still refuses three kinds of reader, because each would make the count wrong: one that returns a row without a string id, one that returns a row the walk has already read, and one whose pages do not advance. What it counts and returns is unchanged.
