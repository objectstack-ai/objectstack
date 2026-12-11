---
'@objectstack/service-settings': patch
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(settings): a settings manifest under the reserved `internal:` prefix is refused in any letter case

Clause-②: no
Metadata-protocol: none

`SettingsService.registerManifest` already refused a namespace starting with `internal:`, where the platform keeps the records `recordOnce` writes (such as the API-key policy start date). It now refuses `Internal:`, `INTERNAL:` and every other casing as well. A database whose text comparison ignores case (MySQL's default collation) could otherwise let a manifest spelled `INTERNAL:auth` read and write the `internal:auth` record through the settings API. Shipped manifests are unaffected: the published manifest schema admits no colon in a namespace.

The `@objectstack/plugin-auth` doc comment on `AuthManagerOptions.apiKeyPolicyStartedAt` now describes how the API-key policy start date is really recorded: once, as the `internal:auth` setting, and served as the declared default.

The `@objectstack/platform-objects` doc comments now say the same: the API-key policy start date is recorded once as the `internal:auth` setting and served as the declared default.
