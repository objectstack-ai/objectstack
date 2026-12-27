---
'@objectstack/spec': minor
'@objectstack/objectql': patch
'@objectstack/plugin-webhooks': patch
'@object-ui/core': patch
---

feat(plugin-webhooks): a webhook can be limited to one company, and its body names the company of the record

Clause-②: yes (widening)
Metadata-protocol: added (`DataEvent.owningCompanyId`, an optional key of the record event)

**A webhook for one company.** A webhook created in Setup or through the API (`sys_webhook`) has a new optional field, Company (`record_company_id`). With it set, the webhook sends only the changes of records that belong to exactly that company (`owning_company_id`), not to the companies below it. Left empty, it sends what it always sent, so every existing webhook works as before. The field shows in Setup once the organization has a second company. A department, the top unit of a group and a unit of another organization are refused at save. So is an object whose records belong to no company, on which the webhook would never send. A company with a bulk trigger is refused too, because a bulk event names no company. A company cannot be deleted while a webhook is limited to it.

**The body names the company.** The body about a record that belongs to a company carries two more top-level keys, so a receiver such as an ERP can route the message without a second call: `owningCompanyId`, the id of the business unit of kind `company`, and `owningCompanyName`, its name. A create, an update and a delete carry them. Until now a delete said nothing about the company, and no body gave its name.

- **Nothing a receiver reads today moves.** `after.owning_company_id` stays where it is.
- **A record without a company sends the body it always sent**, with neither key, and nothing extra is read. An organization without companies sees no difference in what is sent.
- **A record moved to another company** is sent to the webhook of the company it moved to. A webhook limited to the company it left receives nothing about the move. To notice a move, use a webhook without a company and compare `owningCompanyId`.
- **Route on the id.** The name can change, and it is absent where it cannot be read or the record belongs to no organization.
- The id is on the engine's record event itself (`DataEvent.owningCompanyId`), so any other subscriber gets it too. A bulk event names no company.

The company says whose record it is and which messages a webhook sends. It is not a permission: who may read a record does not change.
