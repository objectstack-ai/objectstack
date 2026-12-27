---
'@objectstack/driver-sql': patch
---

fix(driver-sql): `explain` shows the plan of the statement `find` runs

Clause-②: no
Metadata-protocol: none

`explain` built its own copy of the query and left out part of the ORDER BY: the id that a sorted or paged read is ordered by last, and on PostgreSQL the way a page sorted by a date-time field is read since the last releases. Whoever tuned a slow list read the plan of a query the product does not run.

Both now take the statement from one place, so for the same query, tenant and options they send the same SQL with the same parameters.
