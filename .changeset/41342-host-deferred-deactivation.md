---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

feat(plugin-auth): a managed host can accept a deactivation as deferred, and the ban door tells the administrator so

Clause-②: yes
Metadata-protocol: none

An environment-user host's `userDeactivated` may now resolve `{ deferred: true }`: the host accepted the deactivation but delivers it to the hosting organization later, because it cannot reach it now. Before, a host could only return, refuse with `EnvironmentUserHostRefusal`, or throw, so a deactivation the host queued answered the plain "User banned". A host defers only after it has itself settled that the person is not one it would refuse (an organization owner or admin): a deferred answer lets the ban through, and the door cannot check that itself. A host that cannot settle it throws, and the door refuses with `503` as before.

- `notifyEnvironmentUserHost` answers `{ notified: true, deferred: true }` for it. Only that exact value defers, and only on the deactivation: any other value a member resolves, and the value of `userDeactivated` when it stands in for `userRemoved`, is read as the plain answer.
- `POST /api/v1/auth/admin/ban-user` lands the ban as before, and its `data` carries `host: { notified: true, deferred: true }` and `outcome: 'host_deferred'` (exported as `BAN_OUTCOME_HOST_DEFERRED`). The outcome is inside `data` because the action door, the console and the agent's action tool all read the result from `data`. Its admin audit row records `hostDeferred: true`.
- The `sys_user` actions on that door, `ban_user` and `deactivate_managed_user`, declare `outcomeMessages.host_deferred` with a `warning` tone: "Deactivated in this system. The cloud organization will be updated when it can be reached." (zh-CN 「已在本系统停用；与云端的同步稍后完成」).

A host that returns nothing, refuses or throws is answered exactly as before. Nothing an author writes changes.
