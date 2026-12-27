---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks)!: one webhook sends at most 5,000 notices of one kind about one record in 60 minutes

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is how many notices one webhook sends about one record in 60 minutes -->

**BREAKING** for a webhook that sends more than 5,000 notices of one kind of change (created, updated or deleted) about one record in 60 minutes. The next notice is not sent. It is recorded in `sys_http_delivery` with status `dead` (**Given up** in Setup), 0 attempts and an `error` that names the webhook, the record, the limit and what to do. Such a delivery cannot be redelivered.

The change to the record is saved as before, and the webhook stays on. Notices about other records, other kinds of change and other webhooks are still sent. Notices about this record start again by themselves once fewer than 5,000 were sent in the last 60 minutes.

The numbers are fixed and there is no setting. They are counted on the stored deliveries, so servers that share a database share the count, and a restart keeps it. A bulk event, and a delivery whose `dedup_key` is stored as a digest, are not counted.

What to do: a system that receives notices about a record and writes to that record should ignore the changes it wrote itself. The [webhook guide](https://docs.objectstack.ai/docs/automation/webhooks#the-most-notices-about-one-record) says how.
