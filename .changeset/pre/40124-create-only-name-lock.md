---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): two saves of one metadata name on PostgreSQL take turns, so a create can no longer land beside a draft or published row saved at the same moment

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: a Studio or API create (`createOnly: true`) racing another save of the same name in the other lifecycle (a draft against a published create, or the reverse) on PostgreSQL.

- **Before:** the create re-read both lifecycles inside its transaction, but at PostgreSQL's default isolation (READ COMMITTED) a row of the other lifecycle committed between that re-read and the insert was not seen. Both saves answered success and both rows stayed: measured on PostgreSQL 16 with two interleaved creates of one name.
- **After:** every put of a name, and a create's check before it reads, first takes a transaction-scoped lock on the name (`pg_advisory_xact_lock`, keyed by type and name). The second writer waits for the first to finish and then sees its row: a create is refused with the existing `409 METADATA_CONFLICT` and its audit row; a plain save lands after it, as it would have in that order. A create of the same name in another package still saves.

The lock ends with its transaction, so nothing is released by hand. SQLite needs none (it serializes writers itself); MySQL is not covered by this change.
