---
'@objectstack/core': patch
'@objectstack/service-i18n': patch
'@objectstack/cloud-connection': patch
'@objectstack/runtime': patch
---

fix(i18n): a reinstall, upgrade or uninstall of a running package takes its removed translations out at once

Clause-②: no
Metadata-protocol: none

Reinstalling or upgrading a package over a running server (`os package install`, `POST /api/v1/marketplace/install-local`) deep-merged the new version's translations over the old ones, so a key the new version dropped, such as a field's `help`, an option label or a view name, was still served until the runtime restarted. Uninstalling a package left all of its translations served.

Both built-in i18n engines, `FileI18nAdapter` (`@objectstack/service-i18n`) and the core in-memory fallback (`createMemoryI18n`), now have `replacePackageTranslations(packageId, byLocale)`. It takes out every row that package loaded earlier, puts the new ones in, and leaves the rows of other packages and platform plugins as they were. An empty `byLocale` withdraws the package. The install door calls it under the install's id on install, upgrade, reinstall, reseed and the restart rehydrate, also when the new version ships no translations, and calls it with nothing when the package is uninstalled. `AppPlugin` loads a boot-time app's bundles the same way under the app's id, so an app started with the server and then reinstalled over it serves only the new version's text.

A third-party i18n engine without the method keeps today's behaviour: the door loads the bundles with `loadTranslations` and logs one warning that removed keys stay served until a restart. The method is not yet part of `II18nService`; adding it there is #41419.
