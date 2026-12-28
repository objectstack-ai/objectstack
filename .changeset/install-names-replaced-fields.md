---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): a customization package install names each field it removes or retypes

Clause-②: no
Metadata-protocol: none

Installing an exported customization package saves each object extension whole over the one held here. A field the file does not carry was gone from the screens after the install, and the answer did not say so.

`POST /api/v1/marketplace/install-local` now answers `replacedFields` and `replacedFieldsNote`: per object, each field the file removes, and each one it retypes with both types. The log carries the same sentence. This holds for an app's `.custom` package and for the organization customization package. When an organization customization install stops half way, `error.details` names the fields of the extensions that were already written.

The install still goes ahead without asking. The values already stored stay in the table. A field another package or the object itself still declares is not named, unless its type changes. Both keys are left out when there is nothing to name.
