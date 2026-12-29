---
'@objectstack/service-analytics': patch
---

fix(service-analytics): on PostgreSQL, a dashboard or report comes back for a person with very many shared records

Clause-②: no
Metadata-protocol: none

On PostgreSQL at the default `work_mem` (4 MB), once a person held more than about 170,000 shares on one object, a dashboard or report over that object did not come back: the database walked the whole list of shared record ids for every record instead of looking each one up in a hash table. Lists and their counts had the same defect and were corrected earlier; dashboards and reports write this part of their statement themselves.

The condition that leaves blank record ids out of the shared set is now written on PostgreSQL as `NULLIF(record_id, '') = record_id` in place of `record_id <> ''`, as lists already write it. It is true for the same rows, and the database keeps the hash table. The rows a person sees do not change, and neither does the SQL on any other database. No setting needs to be changed.

Where the ids are many but stayed under the old line, a total is slower than before, because PostgreSQL no longer reads the records in parallel there. Measured over a million records: for a person with 160,000 shares, about 330 ms in place of about 180 ms; for a person whose business unit holds 500,000 shares, about 740 ms in place of about 490 ms. For a person with up to 50,000 shares it takes the same time as before.
