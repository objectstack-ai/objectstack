---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a read scope with a list of more than 1,000 values no longer runs into the database's parameter limit on PostgreSQL and SQLite

Clause-②: no
Metadata-protocol: none

The condition that limits a report to the records a person may read can carry a very long list of ids or business units. A list of more than 1,000 values is now sent as one value on PostgreSQL and SQLite, by the same rule as the SQL driver, so the report answers instead of failing with a database error. The rows are the same. Shorter lists and the other databases are unchanged.
