---
'@objectstack/driver-sql': patch
'@objectstack/objectql': patch
'@objectstack/core': patch
'@objectstack/cli': patch
---

fix(driver-sql, objectql, core, cli): a start that builds an index on a large PostgreSQL table comes up instead of ending after 120 seconds

Clause-②: no
Metadata-protocol: none

When an update adds an index to a table that already holds rows, the first start builds it. On PostgreSQL:

- **A long build no longer ends the start.** The start used to end after 120 seconds with `start timeout after 120000ms`, whatever it was doing. The time PostgreSQL spends building an index does not count against that limit now, for as long as the build moves. The server answers requests once the builds are done, so give the start-up probe of a supervisor or a container platform enough time.
- **An open transaction delays the start by about 30 seconds, not 120.** PostgreSQL finishes such a build only when every older transaction has ended, a backup for example. A start now waits 30 seconds for one, puts the missing indexes off and comes up. The next start builds them, or `os migrate apply` does. Until then a unique index that was put off is not enforced, and the log says so. A start on a pinned artifact (`OS_ARTIFACT_URL`) does the same: its migration step does not try such an index a second time, and prints a line for each index it put off. `os migrate apply` still waits 120 seconds and refuses.
- **The log says what is happening.** A build that takes longer than a second is named with its index and its table, and again every 30 seconds with the phase it is in. When it waits, the log names the PostgreSQL session it waits for.

A start that is stuck still ends with the timeout: a build in which PostgreSQL shows no movement for two minutes counts against the limit again, and so does everything that is not an index build. When the connection pool has no second connection to spare, the build cannot be followed and the limit applies as before. MySQL, SQLite and Turso start as they did.

A plugin may raise its own `startupTimeout` while its `start()` runs: the kernel reads it again before it ends the start.
