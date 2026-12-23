---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/cloud-connection': patch
---

perf(install): installing an app with sample data no longer goes over its rows a second time

Clause-②: yes (widening)
Metadata-protocol: none

An install, a reseed and the replay into a new organization used to insert each sample row without an owner and then go over all of them again to write one. The owner and the creator are now written with the row. An app with 619 sample rows installs in a third fewer round trips to the database, which on a remote database is a third less waiting.

The rows end the same: only rows the load creates, only where the seed, a field default, a `beforeInsert` hook or an assignment rule left the owner or the creator empty, and never on a row that was already there. A row that one of your validation rules or unique indexes refuses with an owner is still loaded, without one, as before. It is inserted a second time for that, so its `beforeInsert` hooks and assignment rules run again. A row whose `afterInsert` hook throws is not inserted again; the hook's error is reported, as before.

What you will see differently:

- In the audit trail and the activity feed, the line that says a sample row was created names its owner and its creator. There is no separate line "owner was empty, now X" for each sample row any more.
- A webhook on a created record, and an `afterInsert` hook of the app, see the sample row's owner. Before, they saw it empty. A hook that fills the owner only where it is empty now leaves the installer in it.
- If a load is cut off, the rows already in keep their owner; loading the sample data again adds the rows that are missing. Only a row loaded without an owner, because a rule or a unique index refused it with one, has none. Its creator is written after the load, so a cut-off load leaves that empty too.

`SeedLoaderService` takes a new option, `ownerUserId`, for a host that loads seeds on a person's behalf, and `insertsWithoutOwner()` names the rows of the last load that still lack an owner or a creator.
