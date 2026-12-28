---
'@objectstack/service-analytics': patch
---

fix(analytics): a report no longer leaves out records whose related record the reader may not read

Clause-②: no
Metadata-protocol: none

On a SQL database, a dataset query that reads a field of a related record left out every record whose related record the reader may not read, or that has none, as soon as a read rule applied to the related object. So a count was too low, and it changed with the measures beside it. Such a record is now counted, as it already was where the engine runs the query. **A number in an existing report or dashboard can rise.** Nothing of a related record that the reader may not read is shown: grouped by its field, such records stand together under `(restricted)`, with the records that have no related record.

A condition through a lookup that holds several records (`multiple: true`) counted no record on a SQL database. It is now answered by the engine: a record counts when one of its related records satisfies the condition. Grouping by a field of such a relationship, or adding one up, answered no rows or 0 there. It is now refused with `400 INVALID_FIELD`, as it already was on the engine path, and the refusal on both names the field and says why. For a measure it used to send the author to a SQL database, which does not help here.

There is nothing to migrate.
