---
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

`POST /api/v1/automation/:name/toggle` now refuses a body without `enabled` (an empty object, no body, or `null`) with `400 VALIDATION_FAILED` naming `enabled` (`required`), instead of treating it as "enable" and switching the flow on; send `{ "enabled": true }` or `{ "enabled": false }`, as `client.automation.toggle` already does.
