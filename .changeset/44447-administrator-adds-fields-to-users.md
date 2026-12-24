---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/objectql': minor
'@objectstack/cloud-connection': minor
'@objectstack/plugin-auth': patch
---

feat(metadata-protocol): an administrator adds fields to Users and Organizations in the organization customization package

Clause-②: yes (widening)
Metadata-protocol: added

An `object_extension` of `sys_user` or `sys_organization` can be saved into `com.objectstack.organization-customization` (REST, Studio's API, MCP, the in-app AI), published, restored, exported and installed into another environment. Before, the save answered `400 VALIDATION_ERROR` at `extend`.

It takes what the paired `.custom` package of an installed app takes: any field type, a required field, validation rules, and new labels of shipped fields in `fieldPatches`. The names of its fields and rules end in `__c`, and a rule never takes the name of a package's rule. Into any other package the two objects are refused as before. This package takes them and nothing else: an extension of any other object, a platform object, an app's or one without a package, answers `400 VALIDATION_ERROR` at `extend`, where the package's type list answered `422 WRITABLE_PACKAGE_REQUIRED`.

- The save, publish and restore doors now ask the sign-up judge of an object extension. A setting that would stop every sign-up, such as `required: true` with no default, is refused `400 VALIDATION_ERROR`, as a draft too. One that may stop only some people is saved, and the answer's `advisories` names it (`extension-sign-up-may-stop`).
- A formula, a default or a rule in this package is CEL that names each field it reads, as in `record.email`, and no column declared `internal: true`. Anything else, another dialect, a computed member name or the record used as a value, is refused `400 VALIDATION_ERROR` at that place.
- A roll-up names no column the platform never returns. One that could not be computed (a field or a filter key the child object does not have, a relationship field that does not refer to one record of the extended object, a function that does not take the field's type, an operator there is none of), or that is `unique` on the field or in an index, is refused too: each write of a child record would fail.
- An install of the package's export writes object extensions first, so a permission set or a view in it may name an added field.
- The package's row serves `admittedTypes: ['position', 'permission', 'view', 'object_extension']`.

Writing a value into such a field follows in the next change; until then the identity write guard refuses it.

New in `@objectstack/spec`: `EXTENSIBLE_IDENTITY_OBJECTS` and `isExtensibleIdentityObject` (`/system`), the one list of the sign-in tables that take added fields, and `isCustomerLayerPackage` (`/kernel`), true for a `.custom` pair and for this package. New in `@objectstack/objectql`: `SchemaRegistry.newRowRefusal`, what an insert of a row would be refused for, and `SchemaRegistry.rollUpRefusal`, what a roll-up field would be refused for.
