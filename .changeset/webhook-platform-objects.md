---
'@objectstack/plugin-webhooks': patch
---

fix(plugin-webhooks)!: a webhook sends no column the platform restricts, and one without an object sends app records only

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is which record changes a webhook without an object sends, and which columns of a platform object a webhook's body carries -->

**BREAKING** for a webhook without an object, and for a webhook that names a platform object. A platform object is one whose name begins with `sys_` or whose definition says `isSystem: true`. Both rules hold for a `sys_webhook` row and for a webhook declared in code.

- **A webhook without an object sends app records only.** It no longer sends the changes of platform objects, bulk events included. One `info` line in the server log says so for each such webhook.
- **A column the platform restricts is never sent.** A field of a platform object that declares `requiredPermissions` is left out of `after` and `changes`, also when the webhook names the object. The rest of the record is sent as before.

An app object's records are sent as before, a field with `requiredPermissions` included. No stored webhook is changed.

What to do: to go on receiving the changes of a platform object, add a webhook that names it, one for each object. A receiver that needs a restricted column reads it over the data API as a user who holds the permission. The [webhook guide](https://docs.objectstack.ai/docs/automation/webhooks#platform-objects) says how.
