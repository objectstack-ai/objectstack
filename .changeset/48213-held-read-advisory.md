---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
---

feat(metadata-protocol): code that holds records on a database that cannot is named when it is published or installed

Clause-②: yes (widening)
Metadata-protocol: none

- A read with `lockRows: true` in an action or hook body is refused (`501 NOT_IMPLEMENTED`) where the database cannot hold records, and until now that showed at the first run. Saving or publishing an action, a hook or an object with actions now answers a warning for each such body, in `advisories`, under the rule `held-read-unsupported`. It names the object and says what to change. The save goes through.
- `POST /api/v1/marketplace/install-local` answers the same warning for a package, with a `packageId`, also in a dry run and an upgrade. `os package install` prints it. The server logs it at the install and at each start.
- Each read is judged by the database its object is stored in. On PostgreSQL, MySQL and SQLite nothing is said about an object on the default datasource. On Turso's remote transport with `shortTransactions: true`, a body is named when it holds records outside `ctx.api.transaction`, and a `before*` hook always. With that option off, every body that holds records is named.
- `os validate`, `os build` and `os lint` do not know the database. They add one note that names the bodies that hold records (`held-read-needs-database`). `os explain held-read-needs-database` says which databases can.
- `@objectstack/lint` exports the two rule ids, and `@objectstack/lint/runtime` exports the judgement for the two server doors.
