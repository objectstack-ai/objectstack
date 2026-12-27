---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a date that only limits a dataset query no longer splits its rows by month when the query carries `dateGranularity`

Clause-②: no
Metadata-protocol: none

A dataset selection can use a date as a window alone: a `timeDimensions` entry with a `dateRange`, no `granularity`, and the date not in `dimensions`. With `dateGranularity` beside it, the answer was grouped by that date as well, with no error.

- **Before:** a table by machine for March and April had two rows for each machine, one for each month, with no column that told them apart. A measure with its own `filter` and the `compareTo` columns were written on one of those rows and read `0` on the others. A single-number tile read the first month and dropped the rest.
- **After:** the date limits which records are counted and does nothing else. Each group is one row with its full number and its full comparison. A date that is in `dimensions` keeps its buckets, a trend chart with a comparison included.
- **What you will see change:** a dashboard widget that sets `options.dateGranularity`, `compareTo` and a date window and has no date among its `dimensions`.
- **If you call the dataset query endpoint or the `query_dataset` tool:** to get one row for each month, list the date in `dimensions`, or state `granularity` on its `timeDimensions` entry. `dateGranularity` alone no longer adds the date as a column. It is documented as the bucket size of the *selected* date dimensions.
