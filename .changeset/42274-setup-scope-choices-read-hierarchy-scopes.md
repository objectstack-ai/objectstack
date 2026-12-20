---
'@object-ui/app-shell': patch
---

feat(app-shell): Setup's permission-set adjust page offers the hierarchy record depths when the server says they are enforced

Clause-②: no
Metadata-protocol: none

While an installed app's permission set is adjusted in Setup, the read-scope and write-scope selects now read `capabilities.hierarchyScopes` from the discovery document the console already holds. When it is `{ enabled: true }` (the server mounts a hierarchy scope resolver), the selects offer every depth: own, own and reports, business unit, business unit and below, organization. When it is `false`, absent, in any other shape, or discovery cannot be read, they keep offering own and organization plus the depth already in force, as before. The read is asked only in adjust mode, so Studio's set editor and viewing a set send no request and are unchanged. Nothing an author can write changes.
