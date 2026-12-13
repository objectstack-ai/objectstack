---
'@objectstack/plugin-sharing': patch
'@objectstack/spec': patch
---

fix(plugin-sharing): the "In a queue" filter list is worked out from assignment rules only, so `/auth/me/permissions` no longer reads every object that can hold queued records

Clause-②: no
Metadata-protocol: none

`GET /api/v1/auth/me/permissions` carries `objectsUsingQueues`: the objects on which the Console's list toolbar offers the **In a queue** toggle. The Console's first screen waits on this response. It used to name an object when an active assignment rule routes its new records into a queue, or when a record of the object sits in a queue now. The second half cost one query per object that has the platform `queue` column, eight at a time. An organization with queues and 80 such objects paid about 80 extra queries and 10 extra store rounds on every Console load.

The answer now comes from assignment rules only: the organization's own `sys_assignment_rule` rows, and the declared rules the activation ledger leaves on. The two reads it makes run side by side, in one store round, however many objects the stack has.

What changes for users: an object that no assignment rule routes into a queue, and whose records are only moved into a queue by hand, no longer shows the **In a queue** toggle. To get it back, add an active assignment rule that routes the object's records into a queue. The response keeps the same keys and types. `hasAnyQueue` is unchanged.

`@objectstack/spec`: the description of `MePermissionsAuthenticatedResponseSchema.objectsUsingQueues` and the `IOwnershipQueueService.objectsUsingQueues` contract text now state the rules-only answer. No schema shape changes.
