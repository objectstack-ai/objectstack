---
'@objectstack/runtime': patch
'@objectstack/lint': patch
---

fix(runtime)!: the publish-drafts door's own seed apply refuses a seed record that clashes with a package earlier in the environment's load order, naming both packages, and the earlier package's value stays

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered seed-key-repeated-record-refused) the same refusal of the same loader, now also reached from the route-level apply; no authored key, accepted value or stored row changes -->

`POST /packages/:id/publish-drafts` applies the published seeds itself when the host's protocol service does not report `seedApplied`. That apply loaded them without the packages the environment loads ahead of the published one, so an `upsert` or `update` record whose key an earlier package also writes, with a different value for a column both set, was written with the later package's value; the next boot then refused it and wrote the earlier value back. It is refused now, in the words every other seed door uses (install, boot, new organization, hot reload, the shipping protocol's own publish): `seedApplied.errors[]` names both packages, the record is not written, and the earlier package's value stays.

This closes the gap the #42086 note lists as not yet done: the package-apply door (`applyPublishedSeeds`) no longer writes such a record.

- **Who meets it.** Only a host whose protocol service leaves `seedApplied` out of its `publishPackageDrafts` answer. The shipping protocol applies its own seeds and already refused the clash.
- **Masked columns.** A masked column (`secret`, `password`) that both packages set on one record is refused at this door too, whatever the two values are, and is named by its column alone.
- **What stays legal.** A package's own changed seed is never judged against its earlier version on the list, a package behind the published one refuses nothing, and a host with no shared seed list loads as before.
- **A body served without a package stamp** is loaded as the published package's, so the refusal names it.
- **`os explain seed-record-key-repeated`** (`@objectstack/lint`) no longer says that the package-apply door does not refuse the clash yet; every door does.

Fix: one of the two packages stops setting the column on that record, sets the same value (not for a masked column), or makes its dataset `ignore`.
