---
'@objectstack/service-settings': patch
---

fix(service-settings)!: on a cloud-managed process, the settings service refuses a write naming a platform-managed key for every caller, the in-process one included

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is SettingsService.setMany's answer to a trusted in-process write of a storage key or a hidden ai key on a process with OS_CLOUD_MANAGED=1, a write with no rewritten form and, measured, no caller -->

**BREAKING** accept-set narrowing of `SettingsService.setMany` (and so `set`, `resetNamespace` and the built-in `reset` action), on a cloud-managed process (`OS_CLOUD_MANAGED=1`) only. A write that names a key the hosting platform manages (all of `storage`, and the provider, model, credential, generation-default and embedder keys of `ai`) is now refused whole (an error named `SettingsCloudManagedError`, which the settings route answers as `409 RESOURCE_CONFLICT`), for a trusted in-process caller as well as for the HTTP route, which already refused it. A clear of such a key is refused too. `SettingsCloudManagedError` and its `SettingsCloudManagedDetails` type are exported from the package entry, so an in-process caller recognises the refusal with `err instanceof SettingsCloudManagedError` and reads `err.details.managedBy === 'platform'`. Nothing is stored and no history row is written: no settings audit row, no `config_change` row, no audit-mirror row, no change event. A self-hosted process answers exactly as before, and a hosted write of the served `ai` keys (titles, observability) is stored as before.

- **Why.** On a hosted environment the platform configures these settings through environment variables, which store no row, so its configuration never enters the environment's audit trail. Refusing at the one write entry every stored value passes makes that hold for any writer added later: such a writer fails loudly instead of recording a platform-managed value where the environment's administrators read the audit trail.
- **Unchanged.** Every reader: the in-process storage and AI services keep reading every value. Rows already stored, including changes an environment's own administrators made before the platform managed these settings, stay in its audit trail as they are; nothing is deleted or filtered.
- **Who is affected.** Only code that runs inside a hosted kernel and writes these keys in process. None does today in either repository (measured); the hosted door already refused the AI service's `ai/reset` action before its handler ran.
