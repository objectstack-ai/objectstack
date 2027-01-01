---
"@objectstack/driver-sql": patch
"@objectstack/cli": patch
---

`os migrate plan` lists a PostgreSQL index whose build stopped, and `os migrate apply` builds it again.

Clause-②: no
Metadata-protocol: none

On PostgreSQL an index build that stops halfway leaves an INVALID index behind: no query uses it, and a UNIQUE one does not hold its rule over the rows that are there. The plan took it for a present index and said nothing was missing, and the apply answered "in sync" and left it. Only the next start built it again.

- The plan now lists it as an index to create, says that it is INVALID, and for a UNIQUE one that the uniqueness is not enforced yet. The apply drops it and builds it, and the next plan is empty.
- An index another session is building at that moment (a second replica's start, an operator's `CREATE INDEX CONCURRENTLY`) is neither listed, dropped nor built twice. A line in the log names it. Before, a start that met such a build waited for it, dropped the finished index and built it again.
- An INVALID index under a name you chose yourself (`name` on a declared index) is listed too, with the `DROP INDEX CONCURRENTLY` statement to run first: ObjectStack drops only the names it generates. A start that met such a UNIQUE index failed with PostgreSQL's "index is not valid"; it now carries on and says what to do.
