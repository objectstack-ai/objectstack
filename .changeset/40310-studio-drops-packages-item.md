---
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): Studio's sidebar no longer shows a Package management item

Clause-②: no
Metadata-protocol: none

The Studio app's Overview group no longer ships `nav_packages` (`componentRef: 'developer:packages'`). That item opened the Packages page's development face, which was retired, so clicking it took a Setup administrator out of Studio to Setup → Packages and sent everyone else back to Studio's entry. App Builder, the first item in the same group, already opens the current package's 概览 Overview, and Setup → Packages remains the package list.

The console's sidebar no longer rewrites a Studio `developer:packages` item into a "Package management" link, and the unused `sidebar.packageManagement` string is removed from every locale. The Studio translation bundles drop the `apps.studio.navigation.nav_packages` label. Old `/component/developer/packages` bookmarks still redirect as before.
