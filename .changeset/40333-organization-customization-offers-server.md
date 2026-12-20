---
"@objectstack/spec": minor
"@objectstack/metadata-core": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

The organization customization package (ADR-0146 D3) is offered only for the types it takes, and every door that writes into it now asks the same type gate.

- **Refused creates name it only for a position or a permission set.** A create naming no package is refused `422 WRITABLE_PACKAGE_REQUIRED` with the writable packages it may name (`writablePackages`). The organization customization package is in that list only when the item's type is one it takes, and there it is named first. The MCP `save_metadata_draft` refusal for a missing `package` follows the same rule: it names the organization customization package only for a type it takes, and first. The two answers differ in which other packages they list, in what order and in how many they name.
- **Move-in asks the type gate.** `POST /api/v1/packages/:id/move-in` into the package refuses an item of another type, `422 WRITABLE_PACKAGE_REQUIRED`, in the same judged answer as its other refusals, and moves nothing.
- **Rollback and revert ask it too.** Rolling an item back, or reverting a commit, into the package refuses an item of another type with the same code: "Cannot roll back {type} '{name}' into package … Nothing was restored." Such an item can still be deleted. `organizationCustomizationTypeRefusalMessage` takes the verb `'rollback'`.
- **`admittedTypes` is typed.** The package row's optional `admittedTypes` is an array of metadata type names (`MetadataTypeSchema`), no longer any string.
- **One verdict for every removal door.** The `uninstallable` docblock now says the duplicate-source and manifest-edit doors answer the same verdict as the uninstall door; a test pins all three.
