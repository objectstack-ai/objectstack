---
"@objectstack/objectql": patch
---

fix(objectql): a new line and the roll-up totals of its parents are saved together

Clause-②: no
Metadata-protocol: none

Inserting a line saved the line first and the roll-up totals of its parents after it, in separate transactions. In between, a reader saw the new line beside the old total, and a process that stopped there left the total wrong.

- The insert of one record that names a parent now runs in one transaction with the totals, up the whole chain of parents.
- A total that cannot be saved is answered as before: the line stays, and the insert throws `ERR_SUMMARY_RECOMPUTE` with the totals that failed.
- A hook that throws after the line was written costs nobody the line either, as before. What that hook itself wrote is now undone, and an insert refused before the line is written takes back what its `beforeInsert` hooks wrote.
- The totals are still saved right after the record for a list of records, on a database without transactions (remote libSQL included), and when a parent is stored in another datasource.
- An insert that names no parent with a roll-up is unchanged and sends no further statement.
