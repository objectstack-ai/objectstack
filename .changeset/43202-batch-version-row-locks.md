---
'@objectstack/rest': patch
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

fix(rest): two batches that hold the same version of a record no longer both commit

Clause-②: no
Metadata-protocol: none

The cross-object batch (`POST /api/v1/batch`) judged each operation's `expectedVersion` with a plain read before its first write, so two batches sent at the same moment with the same version could both pass, and the later one overwrote the earlier with a 200. The batch now locks every record it judges that the caller can read (`SELECT … FOR UPDATE`) before the first comparison and holds the locks until it commits: one batch commits, and the other waits for it, then answers `409 CONCURRENT_UPDATE` with the version and record the first one left. The records are locked in one fixed order whatever order the operations came in, so two batches that both carry a version for the same records do not deadlock. A record that one batch versions and another writes without a version can still be part of a deadlock, and the write that loses it answers `409 LOCK_CONFLICT`. Measured on PostgreSQL and MySQL.

Operations without `expectedVersion` take no lock and run as before. On a driver that does not declare `supports.lockRows` (the in-memory and MongoDB drivers) the comparison is still only a read. The `expectedVersion` description in the published schema and reference says so.
