---
'@objectstack/objectql': patch
---

fix(objectql): a job's query with a condition through a relation works above 1,000 related records in an organization whose time zone is not UTC

Clause-②: no
Metadata-protocol: none

A query such as `find('order_line', { where: { order: { due: { $lte: '{today}' } } } })` stopped with "matched more than 1000 records of the related object" in a job, and in every other call that runs as the system, when the organization's time zone was not UTC and the condition or one of the two objects named a day. The same query in an action worked. It is now one statement in the database for both, with no limit on how many related records match. The rows it finds do not change.
