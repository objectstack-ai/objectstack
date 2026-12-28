---
'@objectstack/plugin-pinyin-search': patch
---

fix(plugin-pinyin-search): after a restart, filling the search column of a large table on PostgreSQL no longer reads the whole table for every 1,000 rows

Clause-②: no
Metadata-protocol: none

After a start the plugin looks at the rows written since its last completed walk that have no pinyin search value yet. On PostgreSQL each page of that walk could read the whole table, because no index serves its filter and the database misjudges how many of the newest rows match. With a million rows in `sys_activity` the walk ran for minutes beside the first writes.

- On PostgreSQL the walk now reads those rows by `created_at`, through the index every table already has, and then the older rows that were written since. Other databases keep the walk by `id`.
- On every database a walk that is cut off by a restart goes on from the place it reached, the first full walk included. The place is kept in the plugin's row of `sys_migration`.

No index is added, and nothing stored in `__search` changes. A receipt written by an earlier release is used as it is, so the upgrade does not start a full walk.
