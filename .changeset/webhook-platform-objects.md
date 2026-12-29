---
'@objectstack/plugin-webhooks': minor
'@objectstack/spec': minor
---

fix(plugin-webhooks)!: a webhook leaves out what the platform restricts, and one without an object sends app records only

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here

<!-- adr-0087: registered webhook-without-an-object-sends-app-records-only -->

**BREAKING** for a webhook without an object, and for a webhook that names a platform object. A platform object is one whose name begins with `sys_`, `cloud_` or `ai_`, or whose definition says `isSystem: true`. The rules hold for a `sys_webhook` row and for a webhook declared in code.

- **A webhook without an object sends app records only.** It no longer sends the changes of platform objects, bulk events included. One `info` line in the server log says so for each such webhook.
- **A column the platform restricts is never sent.** A field of a platform object that declares `requiredPermissions` is left out of `after` and `changes`, also when the webhook names the object. The rest of the record is sent as before.
- **An object the platform restricts as a whole is sent without the record.** Where a platform object itself asks for a permission to be read, the body says which record changed and how, with no `after` and no `changes`, as for a delete. The same holds where the definition of an object with such a name cannot be read, and one `warn` line says so.

The records of app objects are sent as before. No stored webhook is changed.

What to do: to go on receiving the changes of a platform object, add a webhook that names it, one for each object. That includes an app's own object whose name begins with `sys_`, `cloud_` or `ai_`, such as `ai_lab_note`. A receiver that needs a restricted value reads it over the data API as a user who holds the permission. The [webhook guide](https://docs.objectstack.ai/docs/automation/webhooks#platform-objects) says how.
