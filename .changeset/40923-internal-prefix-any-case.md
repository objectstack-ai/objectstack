---
'@objectstack/service-settings': patch
---

fix(settings): a settings manifest under the reserved `internal:` prefix is refused in any letter case

Clause-②: no
Metadata-protocol: none

`SettingsService.registerManifest` already refused a namespace starting with `internal:`, where the platform keeps the records `recordOnce` writes (such as the API-key policy start date). It now refuses `Internal:`, `INTERNAL:` and every other casing as well. A database whose text comparison ignores case (MySQL's default collation) could otherwise let a manifest spelled `INTERNAL:auth` read and write the `internal:auth` record through the settings API. Shipped manifests are unaffected: the published manifest schema admits no colon in a namespace.
