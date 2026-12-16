---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

feat(plugin-auth): a managed host can accept a deactivation as deferred, and the ban door tells the administrator so

Clause-②: yes (widening)
Metadata-protocol: none

An environment-user host's `userDeactivated` may now resolve `{ deferred: true }`: the host accepted the deactivation but delivers it to the hosting organization later, because it cannot reach it now. Before, a host could only return, refuse with `EnvironmentUserHostRefusal`, or throw, so a deactivation the host queued answered the plain "User banned".

- `notifyEnvironmentUserHost` answers `{ notified: true, deferred: true }` for it. Only that exact value defers, and only on the deactivation: any other value a member resolves, and the value of `userDeactivated` when it stands in for `userRemoved`, is read as the plain answer.
- `POST /api/v1/auth/admin/ban-user` lands the ban as before and answers `data.host: { notified: true, deferred: true }` with a top-level `outcome: 'host_deferred'` beside `success` and `data` (exported as `BAN_OUTCOME_HOST_DEFERRED`). Its admin audit row records `hostDeferred: true`.
- The `sys_user` actions on that door, `ban_user` and `deactivate_managed_user`, declare `outcomeMessages.host_deferred` with a `warning` tone: "Deactivated in this system. The cloud organization will be updated when it can be reached." (zh-CN 「已在本系统停用；与云端的同步稍后完成」).

A host that returns nothing, refuses or throws is answered exactly as before. Nothing an author writes changes.
