---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the installed-apps list names the workbench package in the reader's language

Clause-②: no
Metadata-protocol: none

Setup's installed-apps list and Studio's package switcher draw a package by its translated `packages['ID'].name` row, falling back to the manifest's English `name`. The platform translation bundles labelled the workbench app (`apps.workbench.label`, e.g. 工作台) but carried no row for its package, `com.objectstack.workbench`, so a non-English Console listed it as "Workbench". Each of the 11 bundles now names the package by the same word it already uses for the app.
