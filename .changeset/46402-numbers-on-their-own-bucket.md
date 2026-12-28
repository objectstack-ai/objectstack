---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a dataset query split by a date that is not in `dimensions` puts each number on its own row

Clause-②: no
Metadata-protocol: none

A `timeDimensions` entry that states its own `granularity` splits the answer by that date, also when the date is not in `dimensions`. Some numbers of such an answer were on the wrong row, with no error.

- **Before:** a measure with its own `filter`, a measure derived from one, and every `compareTo` column were matched to the rows without looking at the date. They all landed on one row of each group, and the other rows read `0`. By machine and month, a machine could read `0` for March where the records say 13. On PostgreSQL the row that got the numbers could change from one run to the next.
- **After:** each row has the numbers of its own bucket, and its comparison is the same bucket of the earlier window. The numbers are the same as when the date is listed in `dimensions`.
- **What you will see change:** answers of the dataset query endpoint and of the `query_dataset` tool for such a selection. The rows and columns stay as they are, except that a `compareTo` query can have a row for a bucket that only the earlier window has records in. Dashboards and reports in the Console do not send this form.
