---
"@objectstack/service-analytics": patch
---

Clause-②: no
Metadata-protocol: none

A dataset query with totals on PostgreSQL no longer reads the table a second time for a total that is a plain sum of the lines it has just read (#47027). This covers sums and counts, with and without a filter of their own, balances, and what is worked out from them. Averages, distinct counts, least and greatest values, lines cut by a `limit` in the statement, dates grouped by a bucket and every other database are read as before.

Counts and sums of whole numbers are unchanged. A sum of fractions may differ from the earlier total in its last binary digits, as two reads of the same total on PostgreSQL already could.
