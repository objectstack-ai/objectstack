---
"@objectstack/objectql": patch
---

fix(recycle-bin): a restored record and the roll-up totals of its parents are saved together

Clause-②: no
Metadata-protocol: none

Restoring a record from the recycle bin saved the record first and the roll-up totals of its parents after it, in separate transactions. In between, a reader saw the record back and the old total, and a process that stopped there left the total wrong.

- The totals are now saved in the restore's own transaction, up the whole chain of parents.
- A total that cannot be saved is answered as before, and as a create answers it: the record stays restored, and the restore throws `ERR_SUMMARY_RECOMPUTE` with the totals that failed.
- On a database without transactions, or when a parent is stored in another datasource, the totals are still saved right after the record.
