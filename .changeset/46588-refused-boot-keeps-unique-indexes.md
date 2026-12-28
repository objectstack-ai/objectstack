---
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

fix(metadata-protocol): a boot that refuses to upgrade a 17.x database leaves its unique indexes as they were

Clause-②: yes (widening)
Metadata-protocol: none

A server that refuses a 17.x database (no organization-ownership marker) had already replaced two unique indexes, on `sys_setting` and `sys_notification_preference`, with a form that does not count rows without an organization as equal. An operator who then went back to 17.x ran on a database that admitted the same user setting, or the same notification preference, twice. It happened on MySQL, PostgreSQL and SQLite.

- While `organization_id` still takes NULL and the database carries no ownership marker, the two indexes are left alone until the boot has gone on (`kernel:ready`), which a refused boot never reaches. `os migrate plan` lists no work for them meanwhile.
- Where the index is built over a column that still takes NULL, its key folds an empty organization (`COALESCE(organization_id, '__global__')`), so it refuses every row the index it replaces refused. `os migrate duplicates` lists rows by the same key. On a new database, and after the ownership ceremony, the column takes no NULL and the key is unchanged.
- A database an earlier refused boot already changed gets its guard back at the next boot that goes on; the ownership ceremony followed by a normal start is enough. Rows that repeated meanwhile are named, with their count, and none is deleted: `os migrate duplicates` lists them. Resolve them before the ceremony, which stops on them.
