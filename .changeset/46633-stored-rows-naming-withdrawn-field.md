---
"@objectstack/metadata-core": patch
"@objectstack/metadata-protocol": patch
"@objectstack/objectql": patch
"@objectstack/cli": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

**`os migrate meta --stored` lists the stored row rules, views and flows that still name `owning_business_unit_id`, and a server says at start how many there are.**

The platform no longer adds that field to objects. A stored row rule on it matches no record, so the people it was for no longer see theirs, and nothing said why.

- The report has a new list, `retiredFieldReferences` under `--json` and in the answer of `POST /api/v1/meta/_migrate-stored`. Each entry has the row's `id`, `type`, `name`, `organizationId`, `packageId` and `state`, and the `field`, `path`, `object` and `status` of the place. `status` is `missing` when the object does not have the field and `unread` when the object could not be resolved.
- An object that declares a field of that name itself is never listed.
- No run rewrites these rows. Use the unit field your app declares, or declare the field on the object.
- **A run that was green can now exit `1`**, and `clean` is then `false`, until each listed row is corrected. A flow expression on a record whose object the flow does not name is listed as `unread` and does not count: it may read a payload that carries the name.
- At start, a server logs one warning with the number of places in active rows and the command that lists them. It logs nothing when there are none, and reads nothing more from the database for it.

New exports: `WITHDRAWN_SYSTEM_FIELD_NAMES` from `@objectstack/metadata-core`, the function `retiredFieldReferenceIsOpen` and the type `StoredRetiredFieldReference` from `@objectstack/metadata-protocol`, and the optional `StoredMigrationReport.retiredFieldReferences`.
