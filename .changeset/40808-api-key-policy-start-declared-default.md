---
'@objectstack/plugin-auth': patch
'@objectstack/service-settings': patch
---

fix(auth): a fresh install no longer shows the API key policy start date as "modified", and Reset returns to the recorded date

Clause-②: yes (widening)
Metadata-protocol: none

The date the API-key lifecycle policy took effect (the anchor of the one-year grace for keys created with no expiry, and of the inactivity clock for keys never used) is still recorded once, by the first boot that runs the policy. It is now kept in an internal settings record, not on the `auth.api_key_policy_started_at` setting's global rung, and the setting serves it as its default. So on a fresh install Setup → API key policy shows the date with no "modified" badge.

An operator can still save another date, which wins and shows as modified. Resetting the setting now returns to the recorded date. Before, a reset deleted the date, the next boot recorded a new one, and the grace and inactivity dates of older keys moved.

Installs whose first boot already wrote the date onto the global rung keep that row as it is, so their date does not move (the badge stays there); the date is copied into the internal record, so a later reset returns to it.

`SettingsService.recordOnce(namespace, key, value)` is new: it records a deployment-wide value once across restarts and replicas (the `sys_platform_setting` unique index decides a race) and answers the value recorded. Its namespace must start with `internal:`, which no settings manifest can register, so the settings API and Setup can neither list nor write it.
