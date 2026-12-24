---
'@objectstack/core': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/plugin-security': patch
---

fix(security): the permission map withholds what an object's `requiredPermissions` refuse the caller

An object can require a capability on top of the object grant (`requiredPermissions`). The data door asks it before it reads any grant, but `/auth/me/permissions` and `current_user.can()` were built from the grants alone. A member was told it may read `sys_sso_provider` while every read of it answered `403 PERMISSION_DENIED`, and an organization administrator was told the same for the platform's own tables.

Both now withhold every verb the capability gate refuses that caller: the `allow*` bits, `viewAllRecords` / `modifyAllRecords` where they would grant a refused verb, and the matching `apiOperations`. A list gates every operation. A per-operation map gates the operations it names, and a refused read also refuses update and delete, as the door does. A caller who holds the capability sees no change, and what the data door serves or refuses is unchanged.

The position and permission-set access pages still state what the sets grant.

`@objectstack/core`: `buildEffectiveObjectPermissions` takes an optional `heldCapabilities` on its source. A caller that leaves it out gets the same map as before.

Clause-②: yes (widening)
Metadata-protocol: none
