---
'@objectstack/plugin-sharing': patch
'@objectstack/driver-sql': patch
---

fix(plugin-sharing, driver-sql): a stored sharing rule always answers for its name, and `explain` never waits on the caller's own row lock

Clause-②: no
Metadata-protocol: none

- `@objectstack/plugin-sharing`: a sharing rule an application declares is not in force where a stored rule holds its name. The search for those stored rules stopped at 100,000 rows. Past that, the declared rule was served beside the stored one and could grant access the stored rule had switched off. The search now reads every row.
- `@objectstack/driver-sql`: `explain` called with `lockRows` built a locking statement and ran it on a connection of its own. On PostgreSQL it then waited for the caller's transaction when that already held the rows. A plan needs no lock, so `explain` now leaves `lockRows` out, and it no longer refuses `lockRows` without a transaction. `find` is unchanged.
