---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks)!: saving a webhook asks that the person can read everything the object holds

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is who can save an active sys_webhook row -->

**BREAKING** for a person who saves webhooks and does not read all records of the object. Creating or editing a `sys_webhook` row that stays active, and switching one on, now asks that the person reads every record the object holds in their organization, and every field a delivery carries. A webhook without an object is asked for every app object. A refusal is `403 PERMISSION_DENIED`, names the object, and says "all records" or the number of fields that are missing. Where the server cannot decide, because its security service is missing or cannot answer, the save is refused `503 SERVICE_UNAVAILABLE`.

- **Stored webhooks keep sending**, whoever saved them, and what a webhook sends does not change. The question is asked at the save only.
- **Switching a webhook off and deleting it** are not asked.
- **A webhook declared in code** is not asked, because nobody saves it.
- In a deployment with a single organization, the organization administrator set does not read all records of an object whose records are private, so a platform administrator saves a webhook on such an object.

What to do: have someone who reads all of the object save the webhook, such as a platform administrator, or grant View All on that object to the people who manage webhooks. An app that saves `sys_webhook` rows as a signed-in user needs the same from that user. The [webhook guide](https://docs.objectstack.ai/docs/automation/webhooks#who-can-save-a-webhook) says how.
