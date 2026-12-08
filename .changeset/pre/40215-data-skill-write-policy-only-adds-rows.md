---
'@objectstack/skills': patch
---

docs(skills): the data skill says an `update` or `delete` row policy only adds rows, and what a Modify All holder keeps beside it

Clause-②: no
Metadata-protocol: none

No runtime or contract change: the skill now says what the platform already does.

`skills/objectstack-data/rules/security.md` (§ Row-Level Security) said that among the policies that apply, a row none admits is denied, and stopped there. For a write that is not the whole rule, so an author could reach for an `update` policy to stop owners or sharers from editing, which it does not do. The paragraph now says:

- An `update` or `delete` policy only adds rows to those the caller could write without it. On `update` those are the owner, `writeScope` depth, an `edit` share, the record's queue and, on a `public_read_write` object, every internal member; such an update gets no `using` stand-in for a missing `check`.
- On `delete`, and on `update` of a `private` or `public_read` object, `modifyAllRecords` adds no row beside the policy: its holder keeps the rows they own or created, and on `update` an `edit` share or the record's queue admits that holder as it admits any member, with no `using` stand-in (transferring a row only those give them needs `allowTransfer`).
- Such a holder's other updates still get the `using` stand-in: with no declared `check`, the stored row must match a policy's `using` or remain a row the holder owns or created. So a holder who transfers away a row they own and did not create needs a policy whose `using` the new row matches; an owner without `modifyAllRecords` is not held to that check.
- On a `controlled_by_parent` detail the policy bounds every row.
- To restrict edit, choose a tighter `sharingModel` or declare a `check`.
