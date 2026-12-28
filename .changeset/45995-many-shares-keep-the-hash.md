---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on PostgreSQL, a list and its count come back for a person with very many shared records

Clause-②: no
Metadata-protocol: none

On PostgreSQL at the default `work_mem` (4 MB), once a person held more than about 170,000 shares on one object, the planner expected the shared record ids not to fit in memory. It stopped looking each record up in a hash table of them and walked the whole list of ids for every record instead, so a list with its count did not come back within minutes.

The condition that leaves blank record ids out of the shared set is now written on PostgreSQL as `NULLIF(record_id, '') = record_id` in place of `record_id <> ''`. It is true for the same rows, and the planner keeps the hash table, by calculation up to about 35 million shares for one person. The rows a person sees do not change, and neither does the SQL on any other database. No setting needs to be changed. The hash table is built in memory whatever `work_mem` says, as it was for smaller sets: about 350 MB was measured for one list page of a person with 500,000 shares of their own and 500,000 through a business unit.

A count for a person with between 3 and 300 shares takes up to 9 ms longer for each million records of the object, which is what it already took with 1,000 shares.
