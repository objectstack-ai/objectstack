---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/service-i18n': patch
'@objectstack/cloud-connection': patch
'@objectstack/runtime': patch
---

feat(spec): `II18nService` declares the whole-set translation replace (`replacePackageTranslations?`, `replaceAuthoredTranslations?`)

Clause-②: yes (widening)
Metadata-protocol: none

`II18nService` (`@objectstack/spec/contracts`) gains two optional methods, both documented as "replace, not merge: a key absent from the new set is removed":

- `replacePackageTranslations?(packageId, bundles)` replaces everything one package contributed to the static translation layer. `bundles` is one `locale → data` record or the package's list of them; an empty set withdraws the package (the uninstall, and a version that ships no translations).
- `replaceAuthoredTranslations?(byLocale)` replaces the whole Studio-authored translation layer, which sits over the static bundles.

Both type methods the built-in engines already have: `FileI18nAdapter.replacePackageTranslations` / `replaceAuthoredTranslations` (`@objectstack/service-i18n`) and the matching members of `createMemoryI18n()` (`@objectstack/core`), the first added in the previous release's install-replace fix. The runtime app plugin, the marketplace install door and the authored-translation sync now call the declared methods instead of probing an undeclared shape. Nothing changes at runtime: a third-party engine without `replacePackageTranslations` still has its package bundles merged through `loadTranslations`, with the one warning that removed keys stay served until a restart, and an engine without `replaceAuthoredTranslations` still serves no Studio-authored layer.
