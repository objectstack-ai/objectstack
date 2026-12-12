---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth)!: an AI service account is resumed only through the door that checks its owner, whichever door reaches its record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes, the one exported type that tightens (`AdminBanEndpointDeps.getDataEngine`, now required) only states what both doors already required to answer anything but 503, and the stored AI service account rows this release re-judges are healed by a one-time boot step, so no author runs a migration; what narrows is the answer of the ban doors and of any write to an AI service account's ban columns, whose request is made instead at service-account/resume -->

Who sees it: a platform administrator, or a script or AI agent acting as one, acting on an AI service account's own record. An AI service account runs only while its accountable owner's account is active (ADR-0151 D6), and `POST /api/v1/auth/service-account/resume` is the one door that checks that.

**BREAKING** for those requests:

- `POST /api/v1/auth/admin/unban-user` on an AI service account's record answers `409 RESOURCE_CONFLICT` and changes nothing. Resume the account with `service-account/resume` instead.
- `POST /api/v1/auth/admin/ban-user` on an AI service account's record refuses `banExpiresIn` with `400 INVALID_REQUEST`: ban it without an expiry. The ban clears any expiry the record holds, one that has already passed included. A suspension in force that the account's owner, an organization administrator or the owner's leaving, deactivation or ban wrote takes the administrator's reason, as before, so only a platform administrator can resume it. On an account whose suspension is already a platform administrator's it answers `200` with `data.alreadySuspended` and keeps that reason; a suspension carrying an expiry loses only the expiry, and that write is audited.
- Any other write that lifts an AI service account's suspension, gives it an expiry or changes the reason of one in force is refused with `403 PERMISSION_DENIED`, a multi-row update included (each row it matches is judged), and so is an insert that creates an AI service account with a ban expiry. A write that names a ban column in both spellings (`ban_reason` and `banReason`) is judged on each. Resume the account with `service-account/resume` instead.
- Either ban door answers `503 SERVICE_UNAVAILABLE` and changes nothing when the record cannot be read to tell whether it is an AI service account; the message says whether no data engine is composed for the door (a configuration fault) or the read failed (try again). For code that calls `runAdminBanUser` / `runAdminUnbanUser` directly, `AdminBanEndpointDeps.getDataEngine` is now required: pass the data engine (it may answer `undefined`, which the doors answer with that 503).

When an owner is banned or deactivated, or leaves the account's organization, an AI service account whose own ban has expired is suspended, and one whose own ban holds with an expiry keeps its reason and loses the expiry, so it lasts until the account is resumed.

At the first boot of this release, every AI service account stored with a ban of its own that carries an expiry is re-judged: a ban that holds loses its expiry; a ban that has expired is replaced by the owner's suspension when the owner is disabled or holds no membership in the account's organization (the owner's leaving); one whose owner is an active member of that organization is left as it is; a retired account is left as it is. The log names the accounts of each verdict. The pass is recorded in `sys_migration` as `adr-0151-service-account-timed-ban-heal` and then runs once. On a kernel without that ledger (one composed without `PlatformObjectsPlugin`), or where it cannot be read, the pass still runs and only the record is skipped, so it runs at every boot, which changes nothing it already judged. A pass that cannot finish records nothing and runs again at the next boot.

The Unban User action's AI-facing description says what the assistant tells the person on an AI service account's record.
