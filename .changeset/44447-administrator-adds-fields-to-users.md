---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/objectql': minor
'@objectstack/cloud-connection': minor
'@objectstack/plugin-auth': patch
'@objectstack/runtime': patch
---

feat(metadata-protocol): an administrator adds fields to Users and Organizations in the organization customization package

Clause-②: yes (widening)
Metadata-protocol: added

An `object_extension` of `sys_user` or `sys_organization` can be saved into `com.objectstack.organization-customization` (REST, Studio's API, MCP, the in-app AI), published, restored, exported and installed into another environment. Before, the save answered `400 VALIDATION_ERROR` at `extend`.

It takes what the paired `.custom` package of an installed app takes: any field type, a required field, validation rules, and new labels of shipped fields in `fieldPatches`. The names of its fields and rules end in `__c`, and a rule never takes the name of a package's rule. Every other package, and every other kernel object, is refused as before.

- The save, publish and restore doors now ask the sign-up judge of an object extension. A setting that would stop every sign-up, such as `required: true` with no default, is refused `400 VALIDATION_ERROR`, as a draft too. One that may stop only some people is saved, and the answer's `advisories` names it (`extension-sign-up-may-stop`).
- An extension in this package that names a column the platform declares `internal: true`, in a formula, a default or a rule, is refused `400 VALIDATION_ERROR` at that place.
- An install of the package's export writes object extensions first, so a permission set or a view in it may name an added field.
- The package's row serves `admittedTypes: ['position', 'permission', 'view', 'object_extension']`.

Writing a value into such a field follows in the next change; until then the identity write guard refuses it.

New in `@objectstack/spec`: `EXTENSIBLE_IDENTITY_OBJECTS` and `isExtensibleIdentityObject` (`/system`), the one list of the sign-in tables that take added fields, and `isCustomerLayerPackage` (`/kernel`), true for a `.custom` pair and for this package. New in `@objectstack/objectql`: `SchemaRegistry.newRowRefusal`, what an insert of a row would be refused for.
