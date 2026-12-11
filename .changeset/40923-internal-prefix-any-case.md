---
'@objectstack/service-settings': patch
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(settings): a settings manifest under the reserved `internal:` prefix is refused in any letter case

Clause-②: no
Metadata-protocol: none

`SettingsService.registerManifest` already refused a namespace starting with `internal:`, where the platform keeps the records `recordOnce` writes (such as the API-key policy start date). It now refuses `Internal:`, `INTERNAL:` and every other casing as well. A database whose text comparison ignores case (MySQL's default collation) could otherwise let a manifest spelled `INTERNAL:auth` read and write the `internal:auth` record through the settings API. Shipped manifests are unaffected: the published manifest schema admits no colon in a namespace.

The doc comment on `AuthManagerOptions.apiKeyPolicyStartedAt` now says how the API-key policy start date is recorded: once, by `AuthPlugin`, as an internal record under the `internal:auth` namespace (not a setting), and served as the `auth` setting's declared default.

The `sys_platform_setting` doc comment now says the object also holds that internal record, written once by `SettingsService.recordOnce` under a prefix no settings manifest can register.
