---
'@objectstack/skills': patch
---

docs(skills): the data skill says an `update` or `delete` row policy only adds rows, and what a Modify All holder keeps beside it

Clause-②: no
Metadata-protocol: none

No runtime or contract change: the skill now says what the platform already does.

`skills/objectstack-data/rules/security.md` (§ Row-Level Security) said that among the policies that apply, a row none admits is denied, and stopped there. For a write that is not the whole rule, so an author could reach for an `update` policy to stop owners or sharers from editing, which it does not do. The paragraph now says:

- An `update` or `delete` policy only adds rows to those the caller could write without it. On `update` those are the owner, `writeScope` depth, an `edit` share, the record's queue and, on a `public_read_write` object, every internal member; such an update gets no `using` stand-in for a missing `check`.
- `modifyAllRecords` adds no row beside the policy: its holder keeps the rows they own or created, and an `edit` share or a queue row gives that holder nothing there.
- On a `controlled_by_parent` detail the policy bounds every row.
- To restrict edit, choose a tighter `sharingModel` or declare a `check`.
