# Package Lifecycle — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Package lifecycle response contracts (#12038)

Response payloads for the dispatcher-served `packages.*` lifecycle routes —
the ADR-0067 commit timeline, the ADR-0033 draft batch doors, the ADR-0070
export / adopt / duplicate family — ruled on 2026-08-27 (#12038,
1C · 2C · 3A · 4A · 5A).

Every schema here is a DESCRIBE-ONLY TRANSCRIPTION of the return type its
producer already declares inline (`@objectstack/metadata-protocol`
`protocol.ts`, except where a schema's own docblock says otherwise) —
authoring one changes no wire byte. All of these routes are served by the
runtime dispatcher ONLY (no REST twin — #12038 survey §1b), which answers
through the `{ success, data }` envelope (`http-dispatcher.ts`), so each
schema declares the `data` payload, envelope-free — the same convention as
`PublishPackageDraftsResponseSchema` and its ledger row.

Two pairs are the exception, each with a request half its producer PARSES
rather than a transcription: `ImportUnmanagedPackageRequestSchema` /
`ImportUnmanagedPackageResponseSchema` (ADR-0131 D6) declare a protocol verb
no route serves yet, and `EnsureCustomizationPackageRequestSchema` /
`EnsureCustomizationPackageResponseSchema` (ADR-0146 D3) declare the ensure
door of a base's paired `.custom` package — see their own docblocks. A third
pair, `EnsureOrganizationCustomizationPackageRequestSchema` /
`EnsureOrganizationCustomizationPackageResponseSchema` (ADR-0146 D3, as
amended 2026-12-09), declares the organization customization package's
ensure door, `POST /api/v1/packages/ensure-organization-customization`,
whose producer (`ensureOrganizationCustomizationPackage`,
`@objectstack/metadata-protocol`) parses its request through it.

`packages.publish`'s contract is NOT here: its producer
(`MetadataManager.publishPackage`) already has an exact published schema,
`PackagePublishResultSchema` in `@objectstack/spec/system` — re-exported
below into this `/api` namespace (ruling 5A: re-export, never a second
copy) because the route-ledger resolver looks names up only in the API
protocol's entries — `@objectstack/spec/api`, and `/api-assembled` for the
declarations that embed the assembled package body (#18576).

The retired `PackageRollbackResponseSchema` and its
`PackageApiContracts.rollbackPackage` binding (see `./package-api-assembled.zod.ts`)
declared a VERSION rollback against the live COMMIT-rollback path;
`RollbackToPackageCommitResponseSchema` below is the true contract,
authored after that retirement per the ruling's sequencing (3A).

> **Source:** `packages/spec/src/api/package-lifecycle.zod.ts`

## TypeScript Usage

```typescript
import { CommitRevertConfirmationDetailsSchema, DiscardPackageDraftsResponseSchema, DuplicatePackageResponseSchema, EnsureCustomizationPackageRequestSchema, EnsureCustomizationPackageResponseSchema, EnsureOrganizationCustomizationPackageRequestSchema, EnsureOrganizationCustomizationPackageResponseSchema, GetPackageCustomizationsRequestSchema, GetPackageCustomizationsResponseSchema, ImportUnmanagedPackageRequestSchema, ImportUnmanagedPackageResponseSchema, ListPackageCommitsResponseSchema, MoveIntoPackageItemSchema, MoveIntoPackageMovedItemSchema, MoveIntoPackageRefusedItemSchema, MoveIntoPackageRequestSchema, MoveIntoPackageResponseSchema, PackageExportBundleSchema, PackageExportManifestSchema, PackagePublishResultSchema, RevertPackageCommitRequestSchema, RevertPackageCommitResponseSchema, RollbackToPackageCommitResponseSchema } from '@objectstack/spec/api';
import type { CommitRevertConfirmationDetails, DiscardPackageDraftsResponse, DuplicatePackageResponse, EnsureCustomizationPackageRequest, EnsureCustomizationPackageResponse, EnsureOrganizationCustomizationPackageRequest, EnsureOrganizationCustomizationPackageResponse, GetPackageCustomizationsRequest, GetPackageCustomizationsResponse, ImportUnmanagedPackageRequest, ImportUnmanagedPackageResponse, ListPackageCommitsResponse, MoveIntoPackageItem, MoveIntoPackageMovedItem, MoveIntoPackageRefusedItem, MoveIntoPackageRequest, MoveIntoPackageResponse, PackageExportBundle, PackageExportManifest, PackagePublishResult, RevertPackageCommitRequest, RevertPackageCommitResponse, RollbackToPackageCommitResponse } from '@objectstack/spec/api';

// Validate data
const result = CommitRevertConfirmationDetailsSchema.parse(data);
```

---

## CommitRevertConfirmationDetails

What a refused per-commit revert names: the items changed since, and how to answer.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **commitId** | `string` | ✅ | The commit the revert named. |
| **findings** | `{ type: string; name: string; member?: string; change: Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'>; … }[]` | ✅ | Every item of the commit that was changed since: what, who and when. |
| **findingSet** | `string` | ✅ | The token of this set of findings; send it back as `findingSet` with the choice. |
| **confirmWith** | `'laterEdits'` | ✅ | The request member that answers the refusal. |

### Nested Shape: `CommitRevertConfirmationDetails.findings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the item. |
| **name** | `string` | ✅ | Name of the item. |
| **member** | `string` | optional | The bundle member the item is, for a bundled type; absent otherwise. |
| **change** | `Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'>` | ✅ | What happened to the item since the commit: `edited` (its content is no longer what the commit wrote), `deleted`, `recreated` (deleted and created again, with the same content or another), or `unknown` (the commit does not record the version it wrote, so the revert cannot tell). |
| **by** | `string \| null` | ✅ | User id of whoever made the newest change to the item, `null` when none is recorded. |
| **at** | `string \| null` | ✅ | When that change was made (ISO-8601 string), `null` when none is recorded. |
| **describe** | `string` | ✅ | The finding as one sentence. |


---

## DiscardPackageDraftsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | True exactly when nothing failed. |
| **discardedCount** | `number` | ✅ | How many drafts were discarded. |
| **failedCount** | `number` | ✅ | How many drafts could not be discarded. |
| **discarded** | `{ type: string; name: string }[]` | ✅ | Every draft that was discarded. |
| **failed** | `{ type: string; name: string; error: string; code?: string }[]` | ✅ | Every draft the discard could not remove. |

### Nested Shape: `DiscardPackageDraftsResponse.discarded[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the discarded draft. |
| **name** | `string` | ✅ | Name of the discarded draft. |

### Nested Shape: `DiscardPackageDraftsResponse.failed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the failing draft. |
| **name** | `string` | ✅ | Name of the failing draft. |
| **error** | `string` | ✅ | Why the discard failed. |
| **code** | `string` | optional | Machine-readable failure code, when one was recorded. |


---

## DuplicatePackageResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | The duplicate's own verdict: true exactly when nothing failed AND at least one item was copied. |
| **copiedCount** | `number` | ✅ | How many items were copied. |
| **failedCount** | `number` | ✅ | How many items could not be copied. |
| **targetPackageId** | `string` | ✅ | The new package the base was cloned into. |
| **copied** | `{ type: string; name: string }[]` | ✅ | Every item that was copied. |
| **failed** | `{ type: string; name: string; error: string }[]` | ✅ | Every item the clone could not copy. |
| **notes** | `{ type: string; name: string; label?: string \| Record<string, string>; code: Enum<'form_public_link_removed' \| 'webhook_switched_off' \| 'flow_switched_off' \| …>; … }[]` | optional | What the copy changed in an item it did copy, one entry per item and change, in the order the items were written, and last each unique rule of the copy that is not in force. Every item named here is in `copied`, and a note never makes `success` false. Absent when there is nothing to say. |

### Nested Shape: `DuplicatePackageResponse.copied[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the copied item. |
| **name** | `string` | ✅ | Name of the copied item. |

### Nested Shape: `DuplicatePackageResponse.failed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the failing item. |
| **name** | `string` | ✅ | Name of the failing item. |
| **error** | `string` | ✅ | Why copying it failed. |

### Nested Shape: `DuplicatePackageResponse.notes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the copied item. |
| **name** | `string` | ✅ | Name of the copied item, as `copied` lists it. |
| **label** | `string \| Record<string, string>` | optional | The item's own title as authored, to show in place of its name. Absent when it has none. |
| **code** | `Enum<'form_public_link_removed' \| 'webhook_switched_off' \| 'flow_switched_off' \| …>` | ✅ | What the copy changed, or what does not hold in it. `form_public_link_removed`: the source form names a public address, which one form of a deployment holds, so the copied form has none and is open to no visitor until its author gives it one. A duplicate removes it from every copied form, and the source form keeps its address; an unmanaged install removes it only where another form of the deployment, or an earlier form of the same package, holds the address, and keeps it where the address is free. `webhook_switched_off`: the stored source webhook does not say `isActive: false` and the copy names the same receiver, so the copied webhook is stored with `isActive: false`. Only the stored definitions are judged: where the activation switch holds a choice for a webhook, that choice decides whether it sends, the source and the copy each by its own. The source webhook is unchanged. `flow_switched_off`: the stored source flow starts by itself, on a record or on a schedule, and its `status` does not say off, so the copied flow is stored with `status: 'obsolete'` and does not run, also when another flow or an action calls it, until its author sets it to `active`. What the flow does is not judged. A flow that starts only when it is called is copied as it is. The source flow is unchanged. `job_switched_off`: the stored source job does not say `enabled: false`, so the copied job is stored with `enabled: false` and does not run until its author switches it on, whatever it runs. The source job is unchanged. `unique_rule_not_in_force`: the copied object or object extension declares a unique rule, and the records already in its table repeat a value, so the database does not keep the rule and takes further repeats. The item is copied as it is; correct the repeated records, then save the item again. Answered by a duplicate; an install says it in its `advisories`, as `unique-rule-not-in-force`. |
| **publicLink** | `string` | optional | For `form_public_link_removed`: the link the source form names, which the copied form does not carry. |
| **sharedObject** | `{ name: string; label?: string \| Record<string, string> }` | optional | For `job_switched_off`: the object the copied job writes the same records of as the source job, because the copy did not copy the object. Switched on, both jobs write them. Absent when the copied job writes other records, or none. |
| **uniqueRule** | `{ field?: string; label?: string \| Record<string, string>; message: string }` | optional | For `unique_rule_not_in_force`: the rule. One note per rule. |


---

## EnsureCustomizationPackageRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **basePackageId** | `string` | ✅ | Id of the installed base whose paired customization package is ensured (`com.acme.crm` → `com.acme.crm.custom`). The base must be installed and read-only — a writable base is customized directly — and must not itself be a customization package. |


---

## EnsureCustomizationPackageResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **basePackageId** | `string` | ✅ | The base the pair customizes. |
| **packageId** | `string` | ✅ | The paired customization package: `<basePackageId>.custom`. |
| **namespace** | `string` | ✅ | The pair's namespace: the base's namespace followed by `_custom` (`crm` → `crm_custom`), set explicitly and never derived from the pair's id. A new object authored into the pair is named `<namespace>_<short>`. |
| **dependencyRange** | `string` | ✅ | The range the pair declares on its base in `manifest.dependencies`. A created pair declares `^<major>` of the base's version at creation; an existing pair answers the range it declares, unchanged. |
| **created** | `boolean` | ✅ | True when this call created the pair; false when the pair was already installed and was returned unchanged. |
| **writable** | `boolean` | ✅ | Whether the pair is a writable package — the verdict the package read doors serve as `writable`. A created pair is writable; an existing pair delivered by code or an installed artifact is not, and its items are authored where it is built. |


---

## EnsureOrganizationCustomizationPackageRequest

Request of the organization customization package's ensure door. It takes no input: the package's id, namespace, name and the types it takes are fixed constants of the spec, never requested. Any key is refused.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |


---

## EnsureOrganizationCustomizationPackageResponse

Answer of the organization customization package's ensure door: 201 when this call created it, 200 when it was already installed.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **packageId** | `'com.objectstack.organization-customization'` | ✅ | The organization customization package: `com.objectstack.organization-customization`, one per deployment and never one per organization. |
| **namespace** | `'org_customization'` | ✅ | Its namespace, `org_customization`, declared by its manifest and never derived from its id. An install of this id is admitted only with it. |
| **created** | `boolean` | ✅ | True when this call created the package; false when it was already installed and was returned unchanged. |
| **writable** | `boolean` | ✅ | Whether the package is writable — the verdict the package read doors serve as `writable`. A created package is writable: Setup's creates of positions and permission sets save into it. |


---

## GetPackageCustomizationsRequest

Per-package customization read request: the base package id, no query parameters.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **packageId** | `string` | ✅ | The installed BASE package whose customizations are read (e.g. "com.acme.crm"). A paired `<base>.custom` id is refused `400 VALIDATION_ERROR` with a message naming its base; an id no installed package carries answers `404`. |


---

## GetPackageCustomizationsResponse

Per-package customization read: overrides, extensions, arrangements and switched-off items of one installed base, and the fields, flows and navigation items other packages contribute to it.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **packageId** | `string` | ✅ | The base package the customizations are of (the request's id). |
| **overrides** | `{ type: string; name: string; member?: string; basedOn?: string; … }[]` | ✅ | Every ACTIVE item of the base's paired `<base>.custom` package that declares `overrides.package` = the base and that the effective read serves over the base's item of the same name: the rows the served-override predicate admits (a declaration from any other package, and an undeclared pair item, are not listed), minus the stored rows every read declines (a shipped flow name). Ordered by type, name and member. |
| **extensions** | `{ object: string; kind: Enum<'field' \| 'validation' \| 'index'>; name?: string; fields?: string[] }[]` | ✅ | Every field, validation rule and index the paired `<base>.custom` package declares in an object extension (`objectExtensions`) of an object the base owns, one entry per member, as the extension declares it. Ordered by object, kind and name. |
| **arrangements** | `{ object: string; key: Enum<'fieldGroups' \| 'relatedLists' \| 'actionLayout'> }[]` | ✅ | Every arrangement the paired `<base>.custom` package writes in an object extension of an object the base owns: one entry per object and key the extension carries a value under (an empty list included), whichever of the base's pairs writes it. The extension declares that arrangement whole and it replaces the owner's (ADR-0146 D10); the entry names it and nothing more: its content is the pair's `object_extension` item, and nothing is compared with the base. Ordered by object, then key in the order `fieldGroups`, `relatedLists`, `actionLayout`. |
| **switchedOff** | `{ type: string; name: string }[]` | ✅ | Every activation-ledger row (`sys_metadata_activation`) that records the base as its package and `active: false`: the base's items this deployment switched off. Ordered by type and name. |
| **contributions** | `({ kind: Enum<'field' \| 'flow'>; object: string; name: string; packageId: string } \| { kind: 'nav'; app: string; group?: string; name: string; … })[]` | ✅ | Every field, flow and navigation item another installed package contributes to the base, one entry per item and contributing package: the fields of every object extension of an object the base owns, from any package but the base and its pair (a disabled package's are not listed, as the served object withholds its extension); every flow registered under such a package whose trigger object the base owns (a flow of a disabled package is not served, so not listed); and every navigation item such a package contributes to an app the base owns (a disabled package's are not listed). The entry shape is per `kind`: `object` for `field` and `flow`, `app` and an optional `group` for `nav`. Ordered: the `field` and `flow` entries first, by object, kind, name and package; then the `nav` entries, by app, group (an entry with no group first), name and package. |
| **counts** | `{ overrides: integer; extensions: integer; arrangements: integer; switchedOff: integer; … }` | ✅ | Each list's length, derived from the lists in this same answer. |

### Nested Shape: `GetPackageCustomizationsResponse.overrides[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the overriding item, canonical singular (e.g. `view`). |
| **name** | `string` | ✅ | Name of the item: the base's name it is served under. |
| **member** | `string` | optional | The bundle member, for a metadata type whose identity is a pair (`email_template`, identified by `(name, locale)`): its discriminator value. Absent for a type whose identity is its name alone. |
| **basedOn** | `string` | optional | The base package version the declaration records (`overrides.basedOn`), copied as stored and never judged. Absent when the stored body records none. |
| **version** | `integer` | optional | The overriding item's stored history version, when the row carries one. |

### Nested Shape: `GetPackageCustomizationsResponse.extensions[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The base-owned object the member is added to. |
| **kind** | `Enum<'field' \| 'validation' \| 'index'>` | ✅ | Which collection of the object the member joins. |
| **name** | `string` | optional | The member's declared name: the field name, the validation rule name, the index name. Absent only for an index declared without a name. |
| **fields** | `string[]` | optional | For an index: the fields it covers. Absent for a field or a validation. |

### Nested Shape: `GetPackageCustomizationsResponse.arrangements[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **object** | `string` | ✅ | The base-owned object whose arrangement the pair's extension declares. |
| **key** | `Enum<'fieldGroups' \| 'relatedLists' \| 'actionLayout'>` | ✅ | Which arrangement the extension writes, under its key (`CUSTOM_ARRANGEMENT_KEYS`): `fieldGroups`, the record page's field groups; `relatedLists`, its tab list (order, titles, hidden tabs); `actionLayout`, its action layout. |

### Nested Shape: `GetPackageCustomizationsResponse.switchedOff[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | The ledger row's metadata type (`flow`, `action`, `position`, …). |
| **name** | `string` | ✅ | The switched-off item's name. |

### Nested Shape: `GetPackageCustomizationsResponse.contributions[number][option 1]`

A field or flow another package contributes to one of the base's objects.

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `Enum<'field' \| 'flow'>` | ✅ | What is contributed: `field`, a field another package's object extension (`objectExtensions`) adds to one of the base's objects; `flow`, a flow another package ships whose trigger object (its `start` node's `config.objectName`) is one of the base's objects. |
| **object** | `string` | ✅ | The base-owned object the item is on: the extended object, or the flow's trigger object. |
| **name** | `string` | ✅ | The item's name: the field name as the extension declares it, or the flow's name. |
| **packageId** | `string` | ✅ | The package that contributes the item: the extension's package, or the package the flow is registered under. Never the base and never its `<base>.custom` pair. |

### Nested Shape: `GetPackageCustomizationsResponse.contributions[number][option 2]`

A navigation item another installed package contributes to an app the base owns, one entry per item of the contribution's `items` (a contributed group's children ride inside it and are not entries of their own), read from the same contribution registry the served app's navigation fold reads (ADR-0029 D7). An item that declares no `id` (a separator may omit it) has no `name` to give and is not an entry. A disabled package's contributions are not listed, as the fold drops them.

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'nav'` | ✅ | What is contributed: `nav`, a navigation item another package's `navigationContributions` entry adds to the navigation of an app the base owns. |
| **app** | `string` | ✅ | The base-owned app the item is contributed to: the contribution's `app`. |
| **group** | `string` | optional | The group nav item the contribution targets: its `group`, as the contribution declares it. Absent when the contribution targets the app's top level. A group the app does not declare is still named here, though the served navigation appends those items at the app's top level. |
| **name** | `string` | ✅ | The nav item's id, as the contribution's `items` declare it. |
| **packageId** | `string` | ✅ | The package that contributes the item: the package whose `navigationContributions` declares it. Never the base and never its `<base>.custom` pair. |

### Nested Shape: `GetPackageCustomizationsResponse.counts`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **overrides** | `integer` | ✅ | `overrides.length`. |
| **extensions** | `integer` | ✅ | `extensions.length`: members, not objects. |
| **arrangements** | `integer` | ✅ | `arrangements.length`: object and key pairs, not objects. |
| **switchedOff** | `integer` | ✅ | `switchedOff.length`. |
| **contributions** | `integer` | ✅ | `contributions.length`: items, not packages. |


---

## ImportUnmanagedPackageRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `Record<string, any>` | ✅ | The package to import: ONE package's assembled body, flattened — its manifest fields beside its metadata collections (`objects`, `views`, …), the shape the install door hands the manifest service. An artifact carrying `packages` is refused: import each package body on its own. |
| **targetPackageId** | `string` | optional | Id of the NEW writable base the items are written into, in reverse-domain form. It must differ from the source id and name no installed package. Defaults to `<manifest.id>-copy`. |
| **targetName** | `string` | optional | Display name of the new base. Defaults to the source package's `name`. |
| **targetNamespace** | `string` | optional | The namespace the copy is renamed into: the new base's `namespace`, and the prefix every copied object name takes in place of the source's, with every reference to a renamed name rewritten (the rename `duplicatePackage` applies). Judged by `manifest.namespace`'s own declaration; a platform-reserved namespace (`base`, `system`, `sys`) is refused. Absent, the copy keeps the source package's namespace. |


---

## ImportUnmanagedPackageResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourcePackageId** | `string` | ✅ | The id of the package the items were copied from. |
| **sourceVersion** | `string` | optional | The version the imported body declared, when it declared one. |
| **targetPackageId** | `string` | ✅ | The new writable base that owns every copied item. Nothing is registered under the source id. |
| **namespace** | `string` | ✅ | The base's namespace — the request's `targetNamespace` when it named one, else the SOURCE package's, kept so every copied object name stays valid. |
| **sourceNamespace** | `string` | optional | The SOURCE package's namespace, present when the copy was renamed into `namespace` — the provenance of every copied name. Absent when the copy kept the source's namespace. |
| **copiedCount** | `number` | ✅ | How many items were copied. |
| **copied** | `{ type: string; name: string }[]` | ✅ | Every item that was copied, in the order it was written. |
| **strippedLocks** | `{ type: string; name: string; lock: Enum<'no-overlay' \| 'no-delete' \| 'full'>; reason?: string }[]` | ✅ | Every protection lock the package shipped on a copied item and the copy does not keep, in the order the items were written. Empty when the package locked nothing. |
| **notes** | `{ type: string; name: string; label?: string \| Record<string, string>; code: Enum<'form_public_link_removed' \| 'webhook_switched_off' \| 'flow_switched_off' \| …>; … }[]` | optional | What the install changed in an item it copied, one entry per item and change, in the order the items were written: today a form written without its public link (`form_public_link_removed`), because another form already holds that address. Every item named here is in `copied`. Absent when there is nothing to say. |

### Nested Shape: `ImportUnmanagedPackageResponse.copied[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the copied item. |
| **name** | `string` | ✅ | Name of the copied item. |

### Nested Shape: `ImportUnmanagedPackageResponse.strippedLocks[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the copied item. |
| **name** | `string` | ✅ | Name of the copied item. |
| **lock** | `Enum<'no-overlay' \| 'no-delete' \| 'full'>` | ✅ | The lock the package shipped on the item — its `protection` block's `lock`, else its `_lock`. The copy carries no lock. |
| **reason** | `string` | optional | The reason the package gave for that lock, verbatim. Absent when it gave none. |

### Nested Shape: `ImportUnmanagedPackageResponse.notes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the copied item. |
| **name** | `string` | ✅ | Name of the copied item, as `copied` lists it. |
| **label** | `string \| Record<string, string>` | optional | The item's own title as authored, to show in place of its name. Absent when it has none. |
| **code** | `Enum<'form_public_link_removed' \| 'webhook_switched_off' \| 'flow_switched_off' \| …>` | ✅ | What the copy changed, or what does not hold in it. `form_public_link_removed`: the source form names a public address, which one form of a deployment holds, so the copied form has none and is open to no visitor until its author gives it one. A duplicate removes it from every copied form, and the source form keeps its address; an unmanaged install removes it only where another form of the deployment, or an earlier form of the same package, holds the address, and keeps it where the address is free. `webhook_switched_off`: the stored source webhook does not say `isActive: false` and the copy names the same receiver, so the copied webhook is stored with `isActive: false`. Only the stored definitions are judged: where the activation switch holds a choice for a webhook, that choice decides whether it sends, the source and the copy each by its own. The source webhook is unchanged. `flow_switched_off`: the stored source flow starts by itself, on a record or on a schedule, and its `status` does not say off, so the copied flow is stored with `status: 'obsolete'` and does not run, also when another flow or an action calls it, until its author sets it to `active`. What the flow does is not judged. A flow that starts only when it is called is copied as it is. The source flow is unchanged. `job_switched_off`: the stored source job does not say `enabled: false`, so the copied job is stored with `enabled: false` and does not run until its author switches it on, whatever it runs. The source job is unchanged. `unique_rule_not_in_force`: the copied object or object extension declares a unique rule, and the records already in its table repeat a value, so the database does not keep the rule and takes further repeats. The item is copied as it is; correct the repeated records, then save the item again. Answered by a duplicate; an install says it in its `advisories`, as `unique-rule-not-in-force`. |
| **publicLink** | `string` | optional | For `form_public_link_removed`: the link the source form names, which the copied form does not carry. |
| **sharedObject** | `{ name: string; label?: string \| Record<string, string> }` | optional | For `job_switched_off`: the object the copied job writes the same records of as the source job, because the copy did not copy the object. Switched on, both jobs write them. Absent when the copied job writes other records, or none. |
| **uniqueRule** | `{ field?: string; label?: string \| Record<string, string>; message: string }` | optional | For `unique_rule_not_in_force`: the rule. One note per rule. |


---

## ListPackageCommitsResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **commits** | `{ id: string; operation: Enum<'apply' \| 'revert'>; message?: string; actor?: string; … }[]` | ✅ | The commit timeline, newest first. |

### Nested Shape: `ListPackageCommitsResponse.commits[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Commit id. |
| **operation** | `Enum<'apply' \| 'revert'>` | ✅ | Whether the commit applied changes or reverted an earlier commit. |
| **message** | `string` | optional | Commit message, when one was recorded. |
| **actor** | `string` | optional | Who made the commit, when recorded. |
| **aiModel** | `string` | optional | AI model that authored the change, when recorded. |
| **parentCommitId** | `string` | optional | The commit this one chains from, when recorded. |
| **itemCount** | `number` | ✅ | How many items the commit touched. |
| **items** | `{ type: string; name: string; member?: string; existedBefore: boolean; … }[]` | ✅ | The items the commit touched. |
| **createdAt** | `string` | optional | When the commit was made (ISO-8601 string), when recorded. |


---

## MoveIntoPackageItem

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the loose item (singular, e.g. `flow`, `dataset`, `object`). |
| **name** | `string` | ✅ | Machine name of the loose item. |
| **member** | `string` | optional | The bundle member to move, for a bundled type (an email template's locale). Omitted, the canonical member. |


---

## MoveIntoPackageMovedItem

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the moved item. |
| **name** | `string` | ✅ | Name of the moved item; a move never renames. |
| **member** | `string` | optional | The bundle member moved, for a bundled type. |
| **states** | `Enum<'active' \| 'draft'>[]` | ✅ | Which of the item's rows moved: its published row, its pending draft, or both. |
| **environmentAddress** | `string` | optional | The environment-qualified address the item answered at before the move (`_env/NAME`), present for a type addressed by package (ADR-0150 D5) when the target package declares a namespace. After the move it no longer resolves: the item answers at `qualifiedAddress` and, while it is the only holder of its name, at its bare name. |
| **qualifiedAddress** | `string` | optional | The package-qualified address the item answers at after the move (`NAMESPACE/NAME`), present beside `environmentAddress`. |
| **aiFaceName** | `{ before: string; after: string }` | optional | The AI face name change (ADR-0150 D6), present for a tool, skill, agent or object-less action whose face the move changes. |

### Nested Shape: `MoveIntoPackageMovedItem.aiFaceName`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **before** | `string` | ✅ | The name AI clients listed the item under before the move. |
| **after** | `string` | ✅ | The name AI clients list it under after the move. |


---

## MoveIntoPackageRefusedItem

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the refused item. |
| **name** | `string` | ✅ | Name of the refused item. |
| **member** | `string` | optional | The bundle member, for a bundled type. |
| **code** | `string` | ✅ | The refusal's code: the save door's own (`WRITABLE_PACKAGE_REQUIRED`, `NAMESPACE_PREFIX`, …), `NOT_LOOSE` for an item bound to a package or not found, or `REFERENCE_LEFT_BEHIND` for an item that names a loose item the selection leaves behind. |
| **error** | `string` | ✅ | What refused the item and what to do. |
| **references** | `{ type: string; name: string }[]` | optional | For `REFERENCE_LEFT_BEHIND`: every loose item this item names that the selection leaves behind. Adding them to the selection moves them together. |

### Nested Shape: `MoveIntoPackageRefusedItem.references[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the loose item left behind. |
| **name** | `string` | ✅ | Name of the loose item left behind. |


---

## MoveIntoPackageRequest

Body of `POST /packages/:id/move-in`: the selection of loose items to move into the package the path names.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **items** | `{ type: string; name: string; member?: string }[]` | ✅ | The loose items to move: one, several, or every loose item of a type, across types. Each names an item bound to no package; an item a package holds, a customization pair item and an overlay of a shipped item are not loose and are refused. Listed once each. |
| **dryRun** | `boolean` | optional | Answer what the move would do from the judgement made before any door runs (loose, target, the object judges, the permission-set owner, the set), calling no door and writing nothing. A save-door judge runs only on the real move, so it can still refuse an item a dry run passed. Omitted or false, the move is made. |

### Nested Shape: `MoveIntoPackageRequest.items[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the loose item (singular, e.g. `flow`, `dataset`, `object`). |
| **name** | `string` | ✅ | Machine name of the loose item. |
| **member** | `string` | optional | The bundle member to move, for a bundled type (an email template's locale). Omitted, the canonical member. |


---

## MoveIntoPackageResponse

Answer of the move door: what moved (or would move) and what each moved item's addresses become, or every refusal with every item left loose.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **outcome** | `Enum<'moved' \| 'would_move' \| 'refused'>` | ✅ | `moved`: every item moved. `would_move`: a dry run whose judgement passed every item; no door ran and nothing was written. `refused`: at least one item is refused, so what had moved was moved back and every item is loose, as before. |
| **targetPackageId** | `string` | ✅ | The package the items move into. |
| **moved** | `{ type: string; name: string; member?: string; states: Enum<'active' \| 'draft'>[]; … }[]` | ✅ | Every item, with what the move changes in its addresses. Empty on `refused`. |
| **refused** | `{ type: string; name: string; member?: string; code: string; … }[]` | ✅ | Every refused item, each with its own code. Empty unless `outcome` is `refused`. |
| **commitId** | `string` | optional | The package commit the move recorded (absent on a dry run or a refusal). |

### Nested Shape: `MoveIntoPackageResponse.moved[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the moved item. |
| **name** | `string` | ✅ | Name of the moved item; a move never renames. |
| **member** | `string` | optional | The bundle member moved, for a bundled type. |
| **states** | `Enum<'active' \| 'draft'>[]` | ✅ | Which of the item's rows moved: its published row, its pending draft, or both. |
| **environmentAddress** | `string` | optional | The environment-qualified address the item answered at before the move (`_env/NAME`), present for a type addressed by package (ADR-0150 D5) when the target package declares a namespace. After the move it no longer resolves: the item answers at `qualifiedAddress` and, while it is the only holder of its name, at its bare name. |
| **qualifiedAddress** | `string` | optional | The package-qualified address the item answers at after the move (`NAMESPACE/NAME`), present beside `environmentAddress`. |
| **aiFaceName** | `{ before: string; after: string }` | optional | The AI face name change (ADR-0150 D6), present for a tool, skill, agent or object-less action whose face the move changes. |

### Nested Shape: `MoveIntoPackageResponse.refused[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the refused item. |
| **name** | `string` | ✅ | Name of the refused item. |
| **member** | `string` | optional | The bundle member, for a bundled type. |
| **code** | `string` | ✅ | The refusal's code: the save door's own (`WRITABLE_PACKAGE_REQUIRED`, `NAMESPACE_PREFIX`, …), `NOT_LOOSE` for an item bound to a package or not found, or `REFERENCE_LEFT_BEHIND` for an item that names a loose item the selection leaves behind. |
| **error** | `string` | ✅ | What refused the item and what to do. |
| **references** | `{ type: string; name: string }[]` | optional | For `REFERENCE_LEFT_BEHIND`: every loose item this item names that the selection leaves behind. Adding them to the selection moves them together. |


---

## PackageExportBundle

Whole-deployment export, the answer of `GET /packages/export` (`os package export`): every installed package the deployment's own code does not register (registry `source` other than `code`), as installable packages in dependency order. Carries no credential value and no enabled state. A package whose export cannot be assembled fails the whole read, naming it.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **packages** | `({ id: string; name: string; version: string; namespace?: string; … } & Record<string, any>)[]` | ✅ | Every package whose registry row's `source` is not `code` (the marketplace and authored packages, a `.custom` pair among them), enabled or not, each once and each as `GET /packages/:id/export` answers it, dependencies first: an entry comes after every entry its package's `manifest.dependencies` names, so a `.custom` pair comes after its base. Install the entries in this order; never re-sort them. No entry carries an enabled state, so every entry installs enabled. Empty when every package of the deployment is registered by its own code. |

### Nested Shape: `PackageExportBundle.packages[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The exported package's id. |
| **name** | `string` | ✅ | The exported package's machine name. |
| **version** | `string` | ✅ | The exported package's version. |
| **namespace** | `string` | optional | The namespace the package was installed with, as its registry row's manifest declares it; absent when the row declares none. An install of the export keeps it instead of deriving one from the id, so a `.custom` pair is reinstalled under its own namespace rather than `custom`. |
| **dependencies** | `Record<string, string>` | optional | The packages this package depends on, each id mapped to its version range, as its registry row's manifest declares them; absent when the row declares none. An install of the export orders it after each of them (ADR-0141 D5), and a `.custom` pair keeps the edge to its base that admits its overrides (ADR-0146 D2). |
| **label** | `string` | optional | Display label, when the package declares one. |
| **type** | `Enum<'plugin' \| 'ui' \| 'driver' \| 'server' \| 'app' \| 'theme' \| 'agent' \| 'objectql' \| …>` | optional | The type of the package, as its manifest declares it. An installed package of type `app` is the App that the customizations of its modules belong to. |
| **scope** | `Enum<'cloud' \| 'system' \| 'project'>` | optional | The deployment scope the manifest declares. |
| **description** | `string` | optional | The package's description, when it has one. |
| **defaultDatasource** | `string` | optional | The name of the datasource the package's objects use when they name none, as the manifest declares it. A name only: the datasource itself is never exported. Where no datasource of that name is connected, the objects use the default one. |
| **settings** | `{ label: string; description?: string; icon?: string; specifiers: (object \| object)[] }` | optional | The settings page the package declares: its switches and numbers with their limits and defaults. Never a value an organization saved. |
| **engines** | `{ platform?: string; protocol?: string }` | optional | The protocol and platform versions the package supports, as its manifest declares them. An install checks them before it loads the package. |
| **engine** | `{ objectstack: string }` | optional | The older spelling of `engines`, when the manifest declares it. |
| **installModes** | `Enum<'managed' \| 'unmanaged'>[]` | optional | The install modes the package permits, as its manifest declares them. Absent means `managed` only. |
| **i18n** | `{ defaultLocale: string; supportedLocales: string[]; fallbackLocale?: string; sourceLocale?: string }` | optional | The languages of the package: the default one, by which a managed install picks the starting data, and the one its labels are written in. |
| **contributes** | `{ kinds?: object[] }` | optional | The metadata kinds the package registers. |
| **navigationContributions** | `any[]` | optional | The menu entries the package adds to apps of other packages, as its manifest declares them, pruned to the entries the reading account is served, as an app's own menu is. A managed install adds them to the same apps; an entry for an app that is not installed is kept and does not show. An unmanaged install refuses a package that has them. |
| **withheldMaps** | `{ type: 'connector'; name: string; path: Enum<'providerConfig.headers' \| 'providerConfig.defaultHeaders' \| …> }[]` | optional | Every map the export withheld WHOLE because a served read never carries it: a connector's header and environment-variable maps. The item is written with that map absent, so an import reads this list to tell an incomplete map from one the package never had, and names each one for an operator to re-enter. Positions only: no header or variable name is listed. Absence says nothing about what was withheld when the exporter predates this key; from an exporter that writes it, absence means nothing was withheld. |
| **leftOut** | `{ type: string; count: integer; names?: string[]; reason: Enum<'connection_details' \| 'database_snapshot' \| 'customization_package' \| …> }[]` | optional | What the package holds and this export does not carry, or carries only in part, one entry per metadata type or manifest key and reason. Every other item and key of the package is whole in the export, save the credentials no export carries. An entry never holds a value: no setting, credential, code or record. Business records, users and position assignments are not part of a package and are not listed. An install accepts the key and does not act on it. Absence says nothing about what was left out when the exporter predates this key; from an exporter that writes it, absence means no item was left out. An older exporter names items only, and no manifest key, and does not say which items it carries in part. |


---

## PackageExportManifest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The exported package's id. |
| **name** | `string` | ✅ | The exported package's machine name. |
| **version** | `string` | ✅ | The exported package's version. |
| **namespace** | `string` | optional | The namespace the package was installed with, as its registry row's manifest declares it; absent when the row declares none. An install of the export keeps it instead of deriving one from the id, so a `.custom` pair is reinstalled under its own namespace rather than `custom`. |
| **dependencies** | `Record<string, string>` | optional | The packages this package depends on, each id mapped to its version range, as its registry row's manifest declares them; absent when the row declares none. An install of the export orders it after each of them (ADR-0141 D5), and a `.custom` pair keeps the edge to its base that admits its overrides (ADR-0146 D2). |
| **label** | `string` | optional | Display label, when the package declares one. |
| **type** | `Enum<'plugin' \| 'ui' \| 'driver' \| 'server' \| 'app' \| 'theme' \| 'agent' \| 'objectql' \| 'module' \| 'gateway' \| 'adapter'>` | optional | The type of the package, as its manifest declares it. An installed package of type `app` is the App that the customizations of its modules belong to. |
| **scope** | `Enum<'cloud' \| 'system' \| 'project'>` | optional | The deployment scope the manifest declares. |
| **description** | `string` | optional | The package's description, when it has one. |
| **defaultDatasource** | `string` | optional | The name of the datasource the package's objects use when they name none, as the manifest declares it. A name only: the datasource itself is never exported. Where no datasource of that name is connected, the objects use the default one. |
| **settings** | `{ label: string; description?: string; icon?: string; specifiers: (object \| object)[] }` | optional | The settings page the package declares: its switches and numbers with their limits and defaults. Never a value an organization saved. |
| **engines** | `{ platform?: string; protocol?: string }` | optional | The protocol and platform versions the package supports, as its manifest declares them. An install checks them before it loads the package. |
| **engine** | `{ objectstack: string }` | optional | The older spelling of `engines`, when the manifest declares it. |
| **installModes** | `Enum<'managed' \| 'unmanaged'>[]` | optional | The install modes the package permits, as its manifest declares them. Absent means `managed` only. |
| **i18n** | `{ defaultLocale: string; supportedLocales: string[]; fallbackLocale?: string; sourceLocale?: string }` | optional | The languages of the package: the default one, by which a managed install picks the starting data, and the one its labels are written in. |
| **contributes** | `{ kinds?: object[] }` | optional | The metadata kinds the package registers. |
| **navigationContributions** | `any[]` | optional | The menu entries the package adds to apps of other packages, as its manifest declares them, pruned to the entries the reading account is served, as an app's own menu is. A managed install adds them to the same apps; an entry for an app that is not installed is kept and does not show. An unmanaged install refuses a package that has them. |
| **withheldMaps** | `{ type: 'connector'; name: string; path: Enum<'providerConfig.headers' \| 'providerConfig.defaultHeaders' \| …> }[]` | optional | Every map the export withheld WHOLE because a served read never carries it: a connector's header and environment-variable maps. The item is written with that map absent, so an import reads this list to tell an incomplete map from one the package never had, and names each one for an operator to re-enter. Positions only: no header or variable name is listed. Absence says nothing about what was withheld when the exporter predates this key; from an exporter that writes it, absence means nothing was withheld. |
| **leftOut** | `{ type: string; count: integer; names?: string[]; reason: Enum<'connection_details' \| 'database_snapshot' \| 'customization_package' \| …> }[]` | optional | What the package holds and this export does not carry, or carries only in part, one entry per metadata type or manifest key and reason. Every other item and key of the package is whole in the export, save the credentials no export carries. An entry never holds a value: no setting, credential, code or record. Business records, users and position assignments are not part of a package and are not listed. An install accepts the key and does not act on it. Absence says nothing about what was left out when the exporter predates this key; from an exporter that writes it, absence means no item was left out. An older exporter names items only, and no manifest key, and does not say which items it carries in part. |

### Nested Shape: `PackageExportManifest.settings`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | ✅ | Title of the page |
| **description** | `string` | optional | Short description |
| **icon** | `string` | optional | Icon (Lucide) |
| **specifiers** | `({ type: 'toggle'; key: string; label: string; description?: string; … } \| { type: 'number'; key: string; label: string; description?: string; … })[]` | ✅ | The settings, in the order the page shows them |

### Nested Shape: `PackageExportManifest.engines`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **platform** | `string` | optional | ObjectStack release this package runs on, as a SemVer range (e.g. ">=19.3.0"). Checked at install, minor and patch included; a range that cannot be read is not enforced |
| **protocol** | `string` | optional | Runtime/metadata protocol range, checked first (ADR §3.10 #3) |

### Nested Shape: `PackageExportManifest.engine`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **objectstack** | `string` | ✅ | ObjectStack platform version requirement (SemVer range, e.g. ">=3.0.0") |

### Nested Shape: `PackageExportManifest.i18n`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **defaultLocale** | `string` | ✅ | Default locale (e.g., "en") |
| **supportedLocales** | `string[]` | ✅ | Supported BCP-47 locale codes |
| **fallbackLocale** | `string` | optional | Fallback locale code |
| **sourceLocale** | `string` | optional | Language the inline metadata text (a plain-string label) is written in, when it differs from defaultLocale (e.g. "en" for an English-authored app whose users default to "zh-CN"). Absent, it is defaultLocale. Read by os lint, os i18n check and os i18n extract as the source language; their --default-locale flag overrides it. The serving layer reads it as the authored label's language too: a request in this locale is answered from the inline text. |

### Nested Shape: `PackageExportManifest.contributes`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kinds** | `{ id: string; description?: string }[]` | optional | Metadata kind identifiers this package registers |
| **events** | `never` | optional | [REMOVED] `manifest.contributes.events` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read the list: its only in-repo author already subscribed imperatively in plugin code, so the declaration was decorative. Delete the key. Subscribe to system events in the plugin itself — `ctx.hook('kernel:ready', …)` (or the events service) from `init`/`start` is the enforced channel; record lifecycle hooks register on the data engine. |
| **menus** | `never` | optional | [REMOVED] `manifest.contributes.menus` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — no renderer ever read it; two alias maps already redirected this spelling to `navigation`. Delete the key. Declare navigation in the app's `navigation` tree, or inject items into another package's app via `manifest.navigationContributions` (ADR-0029 D7), which the engine registers. |
| **themes** | `never` | optional | [REMOVED] `manifest.contributes.themes` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: theme registration reaches the registry only through the stack-level `themes` collection (a `ThemeSchema` surface, unrelated to this `{ id, label, path }` shape), never through `contributes.themes`. Delete the key; declare themes in the stack `themes` collection instead. |
| **translations** | `never` | optional | [REMOVED] `manifest.contributes.translations` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — no loader ever read these `{ locale, path }` entries; authoring them registered no translations. Delete the key. Declare translations as `translation` metadata: `defineTranslationBundle({ … })` in the stack's `translations` collection (`defineStack({ translations: […] })`), which the engine registers and the i18n pipeline serves. |
| **actions** | `never` | optional | [REMOVED] `manifest.contributes.actions` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it; actions declared here were never invocable. Delete the key. Declare actions in the stack `actions` collection (registered by the engine) or register imperatively via `engine.registerAction`. |
| **drivers** | `never` | optional | [REMOVED] `manifest.contributes.drivers` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: a storage driver is wired by registering a kernel SERVICE named `driver.*` (the objectql plugin picks it up and calls `registerDriver`), and its only in-repo author was registered that way, not by this declaration. Delete the key. |
| **fieldTypes** | `never` | optional | [REMOVED] `manifest.contributes.fieldTypes` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — there is no `registerFieldType` seam anywhere: the declaration advertised an extension point the platform does not have, so authoring it configured nothing. Delete the key. The field-type vocabulary is the spec `FieldType` enum; extending it is a spec change, not a manifest declaration. |
| **functions** | `never` | optional | [REMOVED] `manifest.contributes.functions` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it; ObjectQL functions declared here were never registered. Delete the key. Declare functions on the stack (`defineStack({ functions: […] })`), which the hook binder registers via `engine.registerFunction`. |
| **routes** | `never` | optional | [REMOVED] `manifest.contributes.routes` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it: the HttpDispatcher never registered a prefix from the declaration, so an entry here parsed cleanly and served nothing while published material kept recommending it. Delete the key. An app does not mount routes on `http.server` — that service is the platform's own door-building primitive, and a code-mounted route gets no caller identity, auth gate, rate limit, namespace carve-out or OpenAPI entry. Declare the endpoint under `defineStack({ apis })` (`type: 'object_operation'` or `'flow'`, ADR-0121), compute in a flow, and register code as a stack function (`defineStack({ functions })`) or a connector. |
| **commands** | `never` | optional | [REMOVED] `manifest.contributes.commands` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — the CLI never resolved commands from this declaration: commands are auto-discovered through oclif's native plugin system (the plugin package declares an `oclif` section in its own `package.json`; see `cli-extension.zod.ts`), and the `objectstack.config.ts` plugins array no longer determines CLI commands. Delete the key. |

### Nested Shape: `PackageExportManifest.withheldMaps[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'connector'` | ✅ | Metadata type of the item whose map was withheld. |
| **name** | `string` | ✅ | Name of the item whose map was withheld. |
| **path** | `Enum<'providerConfig.headers' \| 'providerConfig.defaultHeaders' \| …>` | ✅ | Dot path of the withheld map inside the item. |

### Nested Shape: `PackageExportManifest.leftOut[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | What was left out, or is carried in part: the metadata type of the items, singular (e.g. `datasource`), or the manifest key itself (e.g. `functions`). |
| **count** | `integer` | ✅ | How many items of the type, or entries of the key, were left out, or are carried in part, for this reason. A key that is no list counts as one. |
| **names** | `string[]` | optional | The names of those items. Absent when the reader may not read items of the type, and when no item has a name; an item with no name is counted and not listed. `count` always says how many. For a manifest key, only the names of functions and of platform capabilities are given. |
| **reason** | `Enum<'connection_details' \| 'database_snapshot' \| 'customization_package' \| …>` | ✅ | Why they were left out. `connection_details`: a datasource holds the connection details of this environment, so it is set up again in the target environment. `database_snapshot`: a catalog read from a connected database, read again from the database in the target environment. `customization_package`: an install of a customization package does not accept items of this type, so they are made again in the target environment. `no_language`: a translation that does not say which language it is for. `code`: code, or the description of a file of code; it travels in the build of the package, never in this file. `deployment_settings`: a setting of the server that the package's own project starts, which no install applies; set it on the target server. `not_readable`: the reader may not open these items; an export made by a reader who may carries them. A `seed` listed so is in `data` without its records. `not_supported`: this version of the export cannot carry the type or key, or the value does not match its declaration. `served_in_part`: the items are in the export, each without the parts that the reader is not served, such as the code of an action or the instructions of a skill; an export made by a reader who holds `manage_metadata` carries them whole. An entry says that a part is absent, never what it holds. |


---

## PackagePublishResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Whether the publish succeeded |
| **packageId** | `string` | ✅ | The package ID that was published |
| **version** | `integer` | ✅ | New version number after publish |
| **publishedAt** | `string` | ✅ | Publish timestamp |
| **itemsPublished** | `integer` | ✅ | Total metadata items published |
| **validationErrors** | `{ type: string; name: string; message: string }[]` | optional | Validation errors if publish failed |

### Nested Shape: `PackagePublishResult.validationErrors[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type that failed validation |
| **name** | `string` | ✅ | Item name that failed validation |
| **message** | `string` | ✅ | Validation error message |


---

## RevertPackageCommitRequest

Body of the per-commit revert: the caller's choice for items changed since the commit.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **laterEdits** | `Enum<'keep' \| 'replace'>` | optional | What to do with the items of the commit that were changed since it was made, for the whole revert: `keep` leaves them as they are and reverts the rest, `replace` reverts them too. Omitted, a commit with such an item is refused `409 COMMIT_REVERT_CONFIRMATION_REQUIRED` with nothing written; a commit without one is reverted whatever this says. |
| **findingSet** | `string` | optional | The `findingSet` of the refusal this call answers. When another set of findings stands now (an item was changed once more), the revert is refused again with the new set. Omitted, the choice applies to whatever stands now. |


---

## RevertPackageCommitResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | True exactly when nothing failed and the revert did what was asked: at least one item was reverted, or every item changed since was kept. |
| **revertedCount** | `number` | ✅ | How many items were reverted. |
| **failedCount** | `number` | ✅ | How many items could not be reverted. |
| **reverted** | `{ type: string; name: string; action: Enum<'removed' \| 'restored'> }[]` | ✅ | Every item the revert touched. |
| **failed** | `{ type: string; name: string; error: string; code?: string }[]` | ✅ | Every item the revert could not touch. |
| **kept** | `{ type: string; name: string; member?: string; change: Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'> }[]` | optional | The items changed since the commit that `laterEdits: "keep"` left as they are. Nothing was written for them. Omitted when there is none. |
| **replaced** | `{ type: string; name: string; member?: string; change: Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'> }[]` | optional | The items changed since the commit that `laterEdits: "replace"` reverted with the rest: their later change is in the item's version history. Omitted when there is none. |
| **revertCommitId** | `string` | optional | Id of the commit the revert itself created, when one was written. A revert that kept items and changed no row writes none. |
| **advisories** | `{ rule: string; path: string; where: string; message: string; … }[]` | optional | What the revert did beyond restoring its items, for each object an item restored, in the same element shape and omitted-when-empty discipline as `SaveMetaItemResponseSchema.advisories`. Present ONLY when at least one entry was raised: an empty array is never emitted, so a clean answer's bytes are unchanged and a caller that ignores this key behaves exactly as before. Three rules ride it: `object-storage-sync-refused` (`warning`), the restored object's storage sync was refused; and, per stored computed field (a non-`formula` field declaring `expression`) the restore makes compute something new (added back, turned from a formula or a plain field, or its expression, stored type or scale changed), the fill of the object's existing rows the save door also runs: `stored-expression-filled` (`info`, the rows written) or `stored-expression-fill-incomplete` (`warning`, what is left and how to fill it). The items it names reverted either way. |

### Nested Shape: `RevertPackageCommitResponse.reverted[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the reverted item. |
| **name** | `string` | ✅ | Name of the reverted item. |
| **action** | `Enum<'removed' \| 'restored'>` | ✅ | What the revert did to the item — removed what the commit created, or restored what it overwrote. |

### Nested Shape: `RevertPackageCommitResponse.failed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the failing item. |
| **name** | `string` | ✅ | Name of the failing item. |
| **error** | `string` | ✅ | Why the revert failed for this item. |
| **code** | `string` | optional | Machine-readable failure code, when one was recorded. |

### Nested Shape: `RevertPackageCommitResponse.kept[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the item. |
| **name** | `string` | ✅ | Name of the item. |
| **member** | `string` | optional | The bundle member the item is, for a bundled type; absent otherwise. |
| **change** | `Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'>` | ✅ | What happened to the item since the commit: `edited` (its content is no longer what the commit wrote), `deleted`, `recreated` (deleted and created again, with the same content or another), or `unknown` (the commit does not record the version it wrote, so the revert cannot tell). |

### Nested Shape: `RevertPackageCommitResponse.replaced[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type of the item. |
| **name** | `string` | ✅ | Name of the item. |
| **member** | `string` | optional | The bundle member the item is, for a bundled type; absent otherwise. |
| **change** | `Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'>` | ✅ | What happened to the item since the commit: `edited` (its content is no longer what the commit wrote), `deleted`, `recreated` (deleted and created again, with the same content or another), or `unknown` (the commit does not record the version it wrote, so the revert cannot tell). |

### Nested Shape: `RevertPackageCommitResponse.advisories[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rule** | `string` | ✅ | Stable diagnostic rule id (`flow-multi-write-unfiltered`, `approval-expression-invalid`, …). Machine-readable and stable across releases — the key a renderer groups or suppresses by. |
| **path** | `string` | ✅ | Config path inside the SUBMITTED body (`flows[0].nodes[1].config.multi`), so an editor can jump to the offending key. May be empty when the finding is about the item as a whole. The TOP-LEVEL collection entry follows one rule. The gate evaluates against a private per-write snapshot whose indexes no caller can resolve; a collection-resident write type is one whose collection that snapshot fills with the tenant's other stored items beside the written one, and there the entry is keyed by NAME, never by an array index — for example `objects.acme_invoice.sharingModel` (an `object` write) or `datasets.acme_invoice_metrics.dimensions[0].field` (a `dataset` write). Every other write type is the sole member of its own collection in that snapshot, so its `[0]` IS the written item and stays positional (for example `flows[0]...`). Which write types are collection-resident is derived, never listed: `@objectstack/lint`'s runtime gate computes the set (`NAME_KEYED_STACK_KEYS`) as the collections it carries as resolution context that a gated write type also lands in, so it changes with the gate, not with this text. An entry whose name cannot be spliced into a dotted path keeps its index. Nested positions inside one named item stay positional (`objects.acme_invoice.indexes[1]`): they index the author's own document. |
| **where** | `string` | ✅ | Human-readable location — `flow "leave_approval" · node "approve"`. Prose for a person; use `path` for anything mechanical. |
| **message** | `string` | ✅ | What is wrong, in the rule author's own words. |
| **hint** | `string` | ✅ | How to fix it. |
| **severity** | `Enum<'error' \| 'warning' \| 'info'>` | ✅ | How the gate treated this finding. `error` means the write was REFUSED (these appear on the 422, never on a 2xx); `warning` / `info` are advisory — the write succeeded and the finding is FYI. |
| **userMessage** | `string` | optional | The finding's user-facing sentence, composed by its producer in the request's locale (else the workspace default locale, else `en`) — the same field name and producer-marked meaning as `ApiErrorSchema.userMessage`. Present only when the producer authors a user sentence for this `rule`; absent, a consumer renders `message` as before. Consumers render it as received; `rule` stays the stable id and `message` / `hint` stay the developer-facing text. |


---

## RollbackToPackageCommitResponse

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | True exactly when nothing failed. |
| **revertedCommits** | `string[]` | ✅ | Ids of the commits that were rolled back, in the order they were reverted. |
| **failed** | `{ commitId: string; error: string }[]` | ✅ | Every commit the rollback could not revert. |
| **replaced** | `{ commitId: string; type: string; name: string; member?: string; … }[]` | optional | Every item that was changed after a reverted commit and that the rollback took back with it; a rollback always replaces later edits. Omitted when there is none. |
| **advisories** | `{ rule: string; path: string; where: string; message: string; … }[]` | optional | Every reverted commit's own `advisories` (`RevertPackageCommitResponseSchema.advisories`: a refused storage sync, and the fill of each restored object's changed stored computed fields), in the order the commits were reverted. Present ONLY when at least one step raised one: an empty array is never emitted, so a clean answer's bytes are unchanged. |

### Nested Shape: `RollbackToPackageCommitResponse.failed[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **commitId** | `string` | ✅ | The commit that could not be reverted. |
| **error** | `string` | ✅ | Why reverting it failed. |

### Nested Shape: `RollbackToPackageCommitResponse.replaced[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **commitId** | `string` | ✅ | The reverted commit the item belongs to. |
| **type** | `string` | ✅ | Metadata type of the item. |
| **name** | `string` | ✅ | Name of the item. |
| **member** | `string` | optional | The bundle member the item is, for a bundled type; absent otherwise. |
| **change** | `Enum<'edited' \| 'deleted' \| 'recreated' \| 'unknown'>` | ✅ | What happened to the item since the commit: `edited` (its content is no longer what the commit wrote), `deleted`, `recreated` (deleted and created again, with the same content or another), or `unknown` (the commit does not record the version it wrote, so the revert cannot tell). |

### Nested Shape: `RollbackToPackageCommitResponse.advisories[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **rule** | `string` | ✅ | Stable diagnostic rule id (`flow-multi-write-unfiltered`, `approval-expression-invalid`, …). Machine-readable and stable across releases — the key a renderer groups or suppresses by. |
| **path** | `string` | ✅ | Config path inside the SUBMITTED body (`flows[0].nodes[1].config.multi`), so an editor can jump to the offending key. May be empty when the finding is about the item as a whole. The TOP-LEVEL collection entry follows one rule. The gate evaluates against a private per-write snapshot whose indexes no caller can resolve; a collection-resident write type is one whose collection that snapshot fills with the tenant's other stored items beside the written one, and there the entry is keyed by NAME, never by an array index — for example `objects.acme_invoice.sharingModel` (an `object` write) or `datasets.acme_invoice_metrics.dimensions[0].field` (a `dataset` write). Every other write type is the sole member of its own collection in that snapshot, so its `[0]` IS the written item and stays positional (for example `flows[0]...`). Which write types are collection-resident is derived, never listed: `@objectstack/lint`'s runtime gate computes the set (`NAME_KEYED_STACK_KEYS`) as the collections it carries as resolution context that a gated write type also lands in, so it changes with the gate, not with this text. An entry whose name cannot be spliced into a dotted path keeps its index. Nested positions inside one named item stay positional (`objects.acme_invoice.indexes[1]`): they index the author's own document. |
| **where** | `string` | ✅ | Human-readable location — `flow "leave_approval" · node "approve"`. Prose for a person; use `path` for anything mechanical. |
| **message** | `string` | ✅ | What is wrong, in the rule author's own words. |
| **hint** | `string` | ✅ | How to fix it. |
| **severity** | `Enum<'error' \| 'warning' \| 'info'>` | ✅ | How the gate treated this finding. `error` means the write was REFUSED (these appear on the 422, never on a 2xx); `warning` / `info` are advisory — the write succeeded and the finding is FYI. |
| **userMessage** | `string` | optional | The finding's user-facing sentence, composed by its producer in the request's locale (else the workspace default locale, else `en`) — the same field name and producer-marked meaning as `ApiErrorSchema.userMessage`. Present only when the producer authors a user sentence for this `rule`; absent, a consumer renders `message` as before. Consumers render it as received; `rule` stays the stable id and `message` / `hint` stay the developer-facing text. |


---

