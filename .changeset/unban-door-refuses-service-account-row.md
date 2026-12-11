---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth): an AI service account is resumed only through the door that checks its owner

Clause-②: no (narrowing)
Metadata-protocol: none

`POST /api/v1/auth/admin/unban-user` lifts a person's ban. On an AI service account's own record it now answers `409 RESOURCE_CONFLICT` and changes nothing: such an account is resumed only through `POST /api/v1/auth/service-account/resume`, the door that checks the account's organization and its accountable owner (an AI service account runs only while its accountable owner's account is active, ADR-0151 D6). A platform administrator who unbanned an AI service account this way resumes it with `service-account/resume` instead. When the record cannot be read to tell, the unban answers `503 SERVICE_UNAVAILABLE` and changes nothing.

The Unban User action's AI-facing description says so.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or public export changes; what narrows is one door's answer on an AI service account's record, whose request is made instead at service-account/resume -->
