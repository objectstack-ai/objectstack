---
'@objectstack/service-settings': patch
---

feat(service-settings): export `SettingsCloudManagedError` and `SettingsCloudManagedDetails` from the package entry

Clause-②: yes (widening) — SettingsCloudManagedError and SettingsCloudManagedDetails are exported from the package entry; nothing removed or renamed
Metadata-protocol: none

On a cloud-managed process (`OS_CLOUD_MANAGED=1`), `SettingsService.setMany` (and so `set`, `resetNamespace` and the built-in `reset` action) refuses a write naming a platform-managed key with `SettingsCloudManagedError`. The class and its `details` type are now exported from `@objectstack/service-settings` beside the package's other refusals, so an in-process caller can write `err instanceof SettingsCloudManagedError` and read `err.details.managedBy === 'platform'` instead of matching `err.name`. Nothing else changes: the refusal, its message, its `details` and the `409 RESOURCE_CONFLICT` the settings routes answer are as before.
