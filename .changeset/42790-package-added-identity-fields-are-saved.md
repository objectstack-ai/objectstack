---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): a field that a code package adds to Users or Organizations can be saved, under the standard permissions

Clause-②: yes (widening)
Metadata-protocol: none

A field that an installed code package adds to `sys_user` or `sys_organization` through `objectExtensions` is now saved by the data API. Before, the identity write guard refused it: sent alone it answered `403 PERMISSION_DENIED`, and sent beside `name` it was dropped without a word.

The guard adds no rule about who may write such a field. `readonly`, record access and field permissions decide, as on any other object: by default a person edits the field on their own user row, and an administrator edits it on every user and on the organization.

**If your package already adds a field to one of these objects, check who may edit it.** A person can now edit it on their own user row. To lock it, ship a permission set that makes the field not editable, and a second set that keeps it editable for the people who maintain it. An `isDefault: true` set is only suggested until an administrator accepts it, so the lock is not in force before that, and an accepted everyone set does not reach external members: grant them the set directly. A field declared `readonly: true` stays refused.

The platform's own columns are refused as before, also when an extension declares one of them again, and so are platform column names such as `organization_id`, `owner_id` and `created_by`. A field added through the interface, a field of a disabled package and a field no installed package declares stay refused.

A column the guard refuses is now named to the caller when other fields of the same write are saved: it appears in the response's `droppedFields` with the reason `readonly`, like the read-only fields the engine drops.
