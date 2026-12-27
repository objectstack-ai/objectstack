---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a `bit(1)` column drafted as `boolean` reads `false` when it holds 0

Clause-②: no
Metadata-protocol: none

An external table often keeps a yes/no in a `bit(1)` column, and importing the table drafts that column as `boolean`. MySQL's client answers it as bytes and PostgreSQL's as the text `'0'` or `'1'`. A stored 0 read as `true` on MySQL and as the text `'0'` on PostgreSQL, so every record showed Yes. A sync that marks deleted records by such a column marked all of them.

A record now reads `false` for 0 and `true` for 1 on both databases, and the sync marks only the records whose bit is set. On MySQL, `distinct` and a group key read the same way. An object that already has a wider `bit(n)` as `boolean` reads `true` when any bit is set.

After the update, an incremental sync corrects only the records that change at the source. To clear the marks an earlier run set on the others, set `full: true` on the mapping's `datasourceSource`, run it once, and take the setting back out.

Still open on PostgreSQL: `distinct` and a group key answer such a column as text, and a filter with `true` or `false` on it is refused by the database. A real `boolean` column is unchanged.
