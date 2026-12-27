---
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/plugin-webhooks': patch
---

feat(plugin-webhooks): a webhook body names the company the record belongs to

Clause-②: yes (widening)
Metadata-protocol: added (`DataEventSchema.owningCompanyId`, a key of the record event)

A webhook about a record that belongs to a company (`owning_company_id`) now carries two more top-level keys, so a receiver such as an ERP can route the message without a second call: `owningCompanyId`, the id of the business unit of kind `company`, and `owningCompanyName`, its name. A create, an update and a delete carry them. Until now a delete said nothing about the company, and no body gave its name.

- **Nothing a receiver reads today moves.** `after.owning_company_id` stays where it is.
- **A record without a company sends the body it always sent**, with neither key, and nothing extra is read. An organization without companies sees no difference.
- **Route on the id.** The name can change, and it is absent where it cannot be read or the record belongs to no organization.
- The id is on the engine's record event itself (`DataEvent.owningCompanyId`), so any other subscriber gets it too. A bulk event names no company.

The company says whose record it is. It is not a permission: who receives which record does not change.
