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
- **An active webhook of before** can no longer be changed by a person who does not read all of its object, its secret included. They can still switch it off.
- **A webhook declared in code** is not asked, because nobody saves it. Declaring one through the metadata doors, and the switch of a declared webhook, ask for the right on metadata instead.
- **A webhook on a platform object that has a read or write rule of its own** is saved by a platform administrator or declared by an app. Those are the feeds (comments, activity, approvals, attachments, the audit log) and others such as settings, metadata, automation runs, position assignments and business unit members.
- **The row judged is the row stored**, for an update by id and by a condition, in the update's own transaction. On a database without row locks (the in-memory driver, MongoDB, a remote Turso database), code or a flow that runs as a person changes webhooks by id; an update by a condition (`multi: true`) can only switch them off there.
- In a deployment with a single organization, the organization administrator set does not read all records of an object whose records are private, so a platform administrator saves a webhook on such an object.

Upgrade `@objectstack/plugin-security` and `@objectstack/plugin-webhooks` together. On a host whose security service does not serve `canReadEveryRecord`, a webhook can only be saved switched off.

What to do: have someone who reads all of the object save the webhook, such as a platform administrator, or grant View All on that object to the people who manage webhooks. An app that saves `sys_webhook` rows as a signed-in user needs the same from that user. The [webhook guide](https://docs.objectstack.ai/docs/automation/webhooks#who-can-save-a-webhook) says how.
