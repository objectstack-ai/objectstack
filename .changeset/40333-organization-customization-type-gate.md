---
"@objectstack/spec": minor
"@objectstack/metadata-core": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/cloud-connection": minor
"@objectstack/cli": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

The organization customization package (ADR-0146 D3) now takes only what it is for, and moves between environments through the doors every package uses.

- **Its type gate.** The package takes positions and permission sets only. A save into it of any other type, as a draft or published, is refused `422 WRITABLE_PACKAGE_REQUIRED` with a sentence naming the type, the item and the two types it takes. So is the publish of such a draft, and a save that names no package but would extend another type's rows already bound to it. Studio, Setup, the CLI, MCP, the in-app AI and move-in all reach this one gate in the save door. Items of another type already in the package can still be deleted.
- **The types it takes are served.** Package rows (`GET /packages`, `GET /packages/:id`) carry an optional `admittedTypes` on a package that restricts its types: `['position', 'permission']` on the organization customization package, absent on every other row. A create offers a package for a type only where it admits it.
- **Its export installs.** `POST /api/v1/marketplace/install-local` (and `os package install`) now admits the package's export and writes its permission sets and positions, through the save door, into the target deployment's own organization customization package, created by its ensure door when absent. It is never registered as code. An item the target package holds that the body does not carry is kept, and a body carrying any other type is refused whole (`422`) before anything is written. Every item is asked of the save door before the first is written: if any is refused, one `422 INVALID_METADATA` lists each refused item with the save's own code (`details.refused`) and no item is written, and a write that fails after that check answers failure with the save's own code. The package is kept, never deleted. An unmanaged copy, a dry run and a multi-package artifact carrying the package are refused. The manifest judge accepts the export's own shape (no `type`, no `scope`), and refuses any other name, version, dependency or describing key. `os package install` prints the package its items went into.
- **The install primitive holds the manifest too.** `installPackage` refuses an admitted install over the installed package (`409`, a manifest edit) and any manifest but the one the ensure door writes (`400`), as `POST /api/v1/packages` already did. `@objectstack/metadata-core` exports `ORGANIZATION_CUSTOMIZATION_ENSURED_VERSION` and `organizationCustomizationTypeRefusalMessage`, and `organizationCustomizationManifestRefusal` takes `{ shape: 'export' }`.
