---
'@objectstack/service-analytics': patch
---

perf(service-analytics): on PostgreSQL, a dataset grouped by a lookup and by columns of the record it names adds up before it joins

Clause-②: no
Metadata-protocol: none

A dataset query grouped by a lookup and by a column of the related record (`item` and `item.code`) was one `SELECT` that joined every row and then grouped by both columns. PostgreSQL does not know that the second column follows from the first, expected about as many groups as rows, and added up on one processor.

On PostgreSQL such a query now adds up by the object's own columns in an inner `SELECT` and joins the related records to the groups. The database reads the table in parallel. Measured on PostgreSQL 16 with 4 processors and 10,000,000 rows of 10,000 items: by item and code, about 1.5 s in place of about 6 s; by item, code, warehouse and unit (600,000 groups), about 7 s in place of about 45 s. With 1,000 rows both forms take 1 to 4 ms.

Rows, groups, restricted groups and value types stay as they were. The last digits of a sum of fractional numbers can differ from one run to the next, as they do in every query PostgreSQL reads in parallel.

These queries keep the statement they had: one with a related column whose lookup is not selected beside it, one with a measure or a filter on a related column, one with a `limit` or an `offset` in its statement, and every query on another database. `POST /analytics/sql` shows the statement that runs. No setting needs to be changed.
