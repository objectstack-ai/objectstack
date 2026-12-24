---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/plugin-security': patch
---

fix(security): the permission map withholds what an object's `requiredPermissions` refuse the caller

An object can require a capability on top of the object grant (`requiredPermissions`). The data door asks it before it reads any grant, but `/auth/me/permissions` and `current_user.can()` were built from the grants alone. A member was told it may read `sys_sso_provider` while every read of it answered `403 PERMISSION_DENIED`, and an organization administrator was told the same for the platform's own tables.

Both now withhold the verbs the capability gate refuses that caller: the `allow*` bits, `viewAllRecords` / `modifyAllRecords` where they would grant a refused verb, and the matching `apiOperations`. A list gates every operation. A per-operation map gates the operations it names, and a refused read also refuses update and delete, as the door does. A caller who holds the capability sees no change.

None of the platform's own doors serves or refuses anything it did not before, the recycle bin's included. `manageRecycleBin` is a grant of its own: it lists an object's bin and restores another person's entry, and neither asks the delete capability. So a refused `delete` leaves it in the map and withholds only `purge` from `apiOperations`. A refused `read` withholds it from the map, because the bin shows record data; the bin's listing, restore and overview still decide on the grant alone, as before. An expression you wrote that asks `current_user.can()` about such an object (an option's `visibleWhen`, a default value, a formula) now gets the capability-aware answer.

The access-change preview (`POST /security/access-impact`) follows each person's own map: granting a read on such an object to someone without the capability is no longer reported as a gain, and taking the capability away names the objects it closes. A Modify All grant lowered to the cells it still gives is reported as the loss of Modify All alone.

The position and permission-set access pages still state what the sets grant.

`@objectstack/core`, all optional, and a caller that leaves them out gets the same answer as before: `buildEffectiveObjectPermissions` takes `heldCapabilities` on its source, its `schemaOf` may answer an object's `requiredPermissions`, and `annotateEffectiveApiOperations` takes a fourth parameter, `isCapabilityRefused`.

`@objectstack/objectql`: the resolver handed to `registerEffectiveObjectPermissionsResolver` may take a second argument, `{ grantsOnly }`, which the recycle-bin doors pass to ask for the grants before the capability step. A resolver that ignores it keeps working.

Clause-②: yes (widening)
Metadata-protocol: none
