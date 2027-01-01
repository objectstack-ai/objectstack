---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

fix(recycle-bin): two deleted records are linked again whichever of them is restored first

Deleting a customer empties the link of a ticket that names it. When the ticket was deleted after that, and the customer was restored before the ticket, the ticket came back with the link empty, and nothing said so. Restoring the ticket first kept the link.

- The link now comes back in both orders, for an optional `lookup`, also with `multiple: true`, and for a `tree` field, unless somebody changed the field before the ticket was deleted.
- If the customer is deleted again before the ticket is restored, the field comes back empty and is named in `emptied`, as for every link to a record that is gone.
- `relinked` in the answer of a restore still counts live records only.
- The ticket is looked for among the recycle-bin entries the person who restores can see, and in 2,000 of them at most when it went as a line of another record.

Entries whose link was lost in an earlier version are not repaired.
