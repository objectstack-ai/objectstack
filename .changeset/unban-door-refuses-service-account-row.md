---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth)!: an AI service account is resumed only through the door that checks its owner, whichever door reaches its record

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or public export changes; what narrows is the answer of the ban doors and of any write to an AI service account's ban columns, whose request is made instead at service-account/resume -->

Who sees it: a platform administrator, or a script or AI agent acting as one, acting on an AI service account's own record. An AI service account runs only while its accountable owner's account is active (ADR-0151 D6), and `POST /api/v1/auth/service-account/resume` is the one door that checks that.

**BREAKING** for those requests:

- `POST /api/v1/auth/admin/unban-user` on an AI service account's record answers `409 RESOURCE_CONFLICT` and changes nothing. Resume the account with `service-account/resume` instead.
- `POST /api/v1/auth/admin/ban-user` on an AI service account's record refuses `banExpiresIn` with `400 INVALID_REQUEST`: ban it without an expiry. On an account already suspended it answers `200` with `data.alreadySuspended` and keeps the suspension's reason; a suspension carrying an expiry loses only the expiry.
- Any other write that lifts an AI service account's suspension, gives it an expiry or changes the reason of one in force is refused with `403 PERMISSION_DENIED`. Resume the account with `service-account/resume` instead.
- Either ban door answers `503 SERVICE_UNAVAILABLE` and changes nothing when the record cannot be read to tell whether it is an AI service account, including when no data engine is wired.

When an owner is banned or deactivated, an AI service account whose own ban has expired is suspended, and one whose own ban holds with an expiry keeps its reason and loses the expiry, so it lasts until the account is resumed.

The Unban User action's AI-facing description says what the assistant tells the person on an AI service account's record.
