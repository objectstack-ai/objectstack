---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a record is put back only by the process that owns the put-back, and the sweep reaches every request that an outcome waits for

Clause-②: no
Metadata-protocol: none

A record of an approval that ends with no decision is put back once, on what the record still holds:

- The status is written only while the put-back is the process's own and the field reads what it was judged on.
- Where more requests were sent back than one sweep reads, the sweep walks over all marked requests, a page each sweep, and reads every returned request on their records.
- A returned request counts as open for as long as its revise window is, whatever its run opened since. The outcome of an older approval waits for it, and the record is held, as for any returned request.
- Where the process stopped before the timeline line and the notice of an abandoned approval, the reconciler leaves both.
- A put-back that is tried again leaves the status to another approval only where an outcome of one landed on that field.
