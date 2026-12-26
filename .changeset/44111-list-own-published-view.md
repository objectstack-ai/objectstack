---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package's own published view of a name another package ships is listed and read under its own package

Clause-②: no
Metadata-protocol: none

Package crm ships a view in code, and package hr, which depends on nothing of crm, publishes its own view of the same name. The list of views naming hr, and the read of that view naming hr, served hr's view with crm's `_packageId`. The list naming no package left hr's view out, so Studio's list page, which filters that list by package, did not show it under hr.

Now hr's view carries hr's `_packageId` in the list naming hr and in the read naming hr, in both registration orders. The list of views naming no package has one entry for each holder of the name: crm's shipped view and hr's own. A view row of crm's customization package, or of a package that depends on crm, is still a customization of crm's view and keeps crm's stamp, and so is a view row bound to the App a shipping module belongs to (or to another package of that App), and a stored view that carries a form, which the stored-form upgrade keeps reading where it read it before. Items only one package holds are answered as before.
