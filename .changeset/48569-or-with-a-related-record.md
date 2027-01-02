---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on PostgreSQL, a filter of an own column OR a related record's column comes back when many related records match

Clause-②: no
Metadata-protocol: none

- A filter such as "the subject contains X, or the contact's name contains X" could run for minutes when X was one letter, or a value most related records hold, and some hundred thousand related records matched. The same held for a negated condition on a related record. The list and its count now answer in well under a second at 500,000 related records, and find the same records.
- PostgreSQL may hold the matching ids in more memory than `work_mem` for such a statement: some tens of megabytes at several hundred thousand matches.
- A filter that joins the two with AND, and every other database, run the statements they ran before.
