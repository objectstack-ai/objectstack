---
'@objectstack/skills': patch
---

docs(skills): the data skill says an `edit` share or the record's queue admits a Modify All holder on `update` beside a row policy

Clause-②: no
Metadata-protocol: none

No runtime or contract change: the skill now says what #40230 shipped for #40216.

`skills/objectstack-data/rules/security.md` (§ Row-Level Security) still said that beside an `update` row policy an `edit` share or the queue gives a `modifyAllRecords` holder nothing. The paragraph now says:

- On `update` of a `private` or `public_read` object, an `edit` share or the record's queue admits a `modifyAllRecords` holder as it admits any member; such an update gets no `using` stand-in for a missing `check`.
- Transferring a row only the share or the queue gives the holder needs `allowTransfer`, as for the member.
- The holder's other updates still get the stand-in: the stored row must match a policy's `using` or remain a row the holder owns or created.
- Unchanged: on `delete`, and on `update` of those objects, `modifyAllRecords` itself adds no row beside the policy, and the holder keeps the rows they own or created.
