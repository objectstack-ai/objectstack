---
'@objectstack/service-analytics': patch
---

fix(analytics): a report filter on a formula field is refused with a reason, not answered with an error or an empty result

Clause-②: no
Metadata-protocol: none

A formula field is computed when a record is read, so the database has no column to filter on. A dataset query that filtered on one answered `500 DATABASE_ERROR`, or no rows at all on some SQLite builds, and the draft preview showed no rows or a total of `0`. It now answers `400 INVALID_FIELD` and says why, in the words the data API already uses for such a filter.

It covers the filter of a query (`runtimeFilter`, which carries a widget's filter and a dashboard's filters), a dataset's own `filter`, a measure's `filter`, and a path to a formula field of a related object (`batch.title`).

When a dimension of the dataset has the same name as the formula field, the message says so and names the two ways to filter by the dimension: write its path (`batch.expires_on`), or rename the dimension and filter by the new name. To filter by the formula itself, store the value on a field of the object and filter that.

No query that answered correctly before is refused.
