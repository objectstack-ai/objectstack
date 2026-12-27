---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a subtotal that leaves a date out is no longer split by that date's month

Clause-②: no
Metadata-protocol: none

A dataset query that groups by a date in buckets and asks for `totals` gave wrong subtotals, with no error, for every grouping that does not list the date.

- **Before:** the subtotal went on being split by day, week, month, quarter or year. Each group came back as several rows and none of them was the subtotal. A measure with its own `filter`, and a measure derived from one, was written on one of those rows and read `0` on the others.
- **After:** each group is one row with the true subtotal, for every measure and for its `compareTo` column. The date's range still limits which records are counted. A grouping that lists the date keeps its buckets.
- **What you will see change:** a dashboard `pivot` with two or more dimensions, or a `table` with a total row, that sets `options.dateGranularity`, `compareTo` and a date window. Its row, column and grand totals showed one bucket's number and now show the total. A direct call to the dataset query endpoint changes in the same way when a `timeDimensions` entry has a `granularity`, or has only a `dateRange` beside `dateGranularity`. The rows of the main grid do not change. Reports did not send such a query from the Console.
