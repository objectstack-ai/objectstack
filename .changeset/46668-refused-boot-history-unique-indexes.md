---
'@objectstack/objectql': patch
---

fix(objectql): a boot that refuses to upgrade a 17.x database adds no unique index to the metadata history

Clause-②: no
Metadata-protocol: none

A server that refuses a 17.x database (no organization-ownership marker) had already added two unique indexes to `sys_metadata_history`, on `(event_seq)` and on `(type, name, version)`. 17.x numbers both per organization, and the environment's own items apart from them. An operator who then went back to 17.x had saves refused with a 409: with several organizations, a customization in the second one; with a single organization, an environment-wide item such as an object. It happened on MySQL, PostgreSQL and SQLite.

- While a table still carries an `organization_id` its object no longer declares and the database has no ownership marker, a declared unique index the table lacks waits until the boot has gone on (`kernel:ready`), which a refused boot never reaches. Columns, tables and plain indexes are added as before, because the ownership ceremony needs the columns.
- After the ceremony the column is gone, and the next start builds both indexes. A host that composes no ownership guard builds them at `kernel:ready`.
- A database an earlier refused boot already changed keeps the two indexes. Run the ceremony to finish the upgrade. To stay on 17.x instead, drop them by hand: the upgrade guide has the statement for each database, under "Going back to 17.x after a refused start". The first start after a later ceremony builds them again.
