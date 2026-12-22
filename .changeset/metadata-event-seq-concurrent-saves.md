---
"@objectstack/metadata-protocol": patch
---

Clause-②: no
Metadata-protocol: none

fix(metadata-protocol): concurrent saves of different metadata items no longer refuse each other on PostgreSQL and MySQL.

The metadata repository numbers its event log (`sys_metadata_history.event_seq`) as the newest number plus one. Two saves of different items running at the same time, each in its own transaction, could read the same newest number; the unique index on `event_seq` then refused the second history row and the whole second save rolled back. Over HTTP that was a `409 UNIQUE_VIOLATION` on about one save in every concurrent pair (and, on MySQL at eight at a time, some `500 DATABASE_ERROR` lock-wait timeouts), live and draft alike.

The number is now read under a lock that lasts until the save's transaction ends: a transaction-scoped advisory lock on PostgreSQL, and a row lock on the log's first numbered row on MySQL (a short session lock takes its place while the log has no numbered row yet, so the first saves of a fresh database take turns too). A second save waits for the first to commit and takes the next number, so event numbers stay unique, gap-free and in commit order. Saves of the same item keep their existing conflict answer. SQLite and connections without transactions are unchanged.

Nothing to do on upgrade.
