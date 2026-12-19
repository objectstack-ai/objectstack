# @objectstack/client

## 19.1.0

### Minor Changes

- a844a80: feat(spec,client): the AI conversation schemas and `client.ai.conversations` carry the app a conversation was started in (`packageId`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The hosted AI service records the app a conversation is started in and lists conversations by app, and now the contract declares it. `AiConversationSchema`, `CreateAiConversationRequestSchema` and `ListAiConversationsRequestSchema` each gain an optional `packageId`:
  
  - On a conversation row it is the package id of the app the conversation was started in. It is absent, never null, when no app was recorded.
  - On `POST /api/v1/ai/conversations` it names that app. Omitted, null or an empty string records no app, and a value that is not a package id is refused with 400 `VALIDATION_ERROR`. A well-formed value is recorded only when it is the package of an app the caller can see; otherwise it is dropped without an error and the conversation is created with no app. The response is the stored row, so read its `packageId` to know whether the app was recorded.
  - On `GET /api/v1/ai/conversations` it lists only the caller's conversations started in that app. Omitted, every conversation is listed.
  
  `@objectstack/client`: `ai.conversations.create({ packageId })` sends it in the body, `ai.conversations.list({ packageId })` sends it as the `packageId` query parameter, and the returned rows carry it in their type. Every key is optional, so existing calls are unchanged.
- e4763ed: Clause-②: yes (widening)
  Metadata-protocol: added
  
  The deployment's one organization customization package (ADR-0146 D3) can now be created, and is held as the ADR says.
  
  - **Its ensure door.** `POST /api/v1/packages/ensure-organization-customization` creates the package on the first ask (`201`, `created: true`) and answers it unchanged after (`200`): id `com.objectstack.organization-customization`, namespace `org_customization` (declared, never derived), name "Organization customization", a writable, authored package in the registry and in `sys_packages`. The door reads no body and no query. It is gated like the install door: `manage_metadata`, and under a wall the platform operator alone. A package already installed under the id with another namespace is refused `409` and never adopted. The namespace held by another package is refused `422 NAMESPACE_CONFLICT`. The protocol verb is `ensureOrganizationCustomizationPackage` (`@objectstack/metadata-protocol`), and the SDK method is `client.packages.ensureOrganizationCustomization()`.
  - **Five refused acts.** The package is never disabled, never uninstalled or deleted, never the source of a duplicate, its manifest is never edited over the API, and it is never installed disabled. Each door refuses the act `409 RESOURCE_CONFLICT` before anything is written. The protocol's uninstall guards and the install primitive refuse it too, and a durable disable record for it is not replayed at boot.
  - **A third served verdict.** Package rows (`GET /packages`, `GET /packages/:id`) now carry `uninstallable` beside `writable` and `disableable`. It is the uninstall door's own verdict: `true` for a writable package, and `false` for a read-only one and for the organization customization package, which is writable. Offer Delete from `uninstallable`, never from `writable`. `disableable` is now `false` for that package.
  - **Which doors admit its id.** `POST /api/v1/packages`, the ensure door and the `sys_packages` boot hydration admit the id under `com.objectstack.` only with the namespace `org_customization`. `POST /api/v1/packages` also takes only the manifest the ensure door writes, unchanged: any other name, version, type, dependency or key is refused `400`, and an install over an installed package under the id (`overwrite: true`) is refused `409` as a manifest edit. The marketplace's local install admits it too, writing an export of the package into the deployment's own (see the type-gate changeset). The publish doors, `os doctor`, a duplicate's target and the unmanaged import still refuse it, and their refusal names the ensure door. `@objectstack/metadata-core` exports the predicates (`isOrganizationCustomizationManifest`, `isInstalledOrganizationCustomizationPackage`) and the refusal sentences. The reserved-marker predicate takes `admitOrganizationCustomization`.
  
  "The package" always means the id AND the namespace. A package installed by hand under the id with any other namespace keeps every act it had.

### Patch Changes

- 564d8c1: perf(client, console): the remaining api answer schemas and the realtime event schemas load when they are needed, so `@objectstack/spec/api` leaves the console's first load
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/client` realtime.** The metadata, data and bulk data event schemas load with the first subscription instead of with the SDK. The poll holds buffered events until they have loaded, so every payload is still parsed by the same schema before any callback sees it, and nothing is dropped while they load. A failed load is logged and asked for again on the next tick.
  - **The data adapter.** The dropped-fields reasons and the dataset query batch limit come from `@objectstack/spec/browser-safe`. The validate-data issue schema loads only when a write answer carries warnings; if it cannot load, the warnings are skipped with a console warning and the write still succeeds.
  - **Draft pins in the console.** The readers of a draft's version pin (`draftPinOf`, `publishedPinOf`, `pinOfConflict` and their wrappers) take the loaded schemas as their first parameter, from `loadDraftPinSchemas()`. Called without them, they throw a `TypeError` that names `loadDraftPinSchemas`, so no pin is ever read unchecked.
  - **Package customization and record stage reads** load their answer schemas with `import()` at the parse, through the same small per-package modules that only `import()` reaches.
  - No schema, parse, accepted value, default or refusal text changes.
- d4ff527: perf(ui): the console's first load reads the `system` and `kernel` names and the client's value imports through `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`system/i18n-resolver.ts` is zod-free.** Its page-component walk now reads `PAGE_COMPONENT_SLOT_POSITIONS`, a frozen list in the new `ui/page-component-slot-positions.ts` that a test pins equal to `pageComponentSlotPositions()` (the zod derivation stays the authority; `conversions/walk.ts` reads the same list). The resolver's first-load names (`translateFlow`, `resolveMetadataFormLabels`, `resolveBundleLocale`, `resolveLocaleAmong`, `resolveFlowApprovalStepLabel`, `resolveFlowScreenFieldOptions`, `FLOW_SCREEN_FIELD_COPY_KEYS`, `TRANSLATABLE_METADATA_TYPES`, with the `FlowScreenFieldLike` and `FlowScreenFieldOptionLike` types) are re-exported on `./browser-safe`.
  - **Kernel names on `./browser-safe`:** the address grammar (`ENVIRONMENT_ADDRESS_SEGMENT`, `NAMESPACE_PATTERN`, `NAMESPACE_POSITION_LITERALS`), `customizationNamespace`, `isOverridableMetadataType`, `FIELD_SUMMARY_WITHOUT_OPERATIONS`, `checkFieldCompleteness`, `listMetadataCreateSeedTypes`, and three new zod-free names: `isManifestPackageId` (the manifest `id` pattern as a predicate, pinned to `ManifestSchema.shape.id` over a corpus), and `METADATA_PROTECTION_FIELD_KEYS` / `OVERRIDE_DECLARATION_FIELD_KEYS` (frozen key lists, each pinned equal to its zod shape's keys).
  - **`WELL_KNOWN_CAPABILITY_KEYS`** now lives in the zod-free `api/well-known-capability-keys.ts` (pinned to `WellKnownCapabilitiesSchema.shape`); `./api` re-exports the same object, and `./browser-safe` serves it too.
  - **`@objectstack/client`** takes its spec values (`isFilterAST`, `WELL_KNOWN_CAPABILITY_KEYS`, the address grammar, the data-event type lists) from `./browser-safe`; its other spec imports are `import type`. The realtime event schemas stay a static `./api` import for now.
  - **ui:** first-load readers of `./system` and `./kernel` take those values from `./browser-safe`. The override-declaration parse in the Studio loads `OverrideDeclarationSchema` on demand, so `overrideDraftBody` and the in-place metadata save body are now async (every caller awaits them).
  - No schema, parse, accepted value, default or refusal text changes.
- d6ea164: feat(console): members delete their own tasks and notes through the owner's delete doors
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A member holds no delete permission on tasks and notes, so the console offered them no Delete on a task or note they wrote. It now offers Delete on the member's own tasks and notes and sends it to the owner's delete door, `DELETE /api/v1/work/tasks/:id` or `/api/v1/work/notes/:id`. This applies to the record page's menu, a list row's menu and the list's selection. Another member's row still offers no Delete, and the door refuses it if it is asked anyway. A caller who has the delete permission deletes through the data door as before, and so does everyone on any other object. The confirmation says the delete cannot be undone, which is true: these rows never enter the recycle bin.
  
  What is added, with nothing existing removed or re-typed:
  
  - `@objectstack/client`: `client.work.tasks.delete(id)` and `client.work.notes.delete(id)`. Each resolves to `{ id, deleted: true }`. A refusal rejects with the door's `code` and `httpStatus`: `PERMISSION_DENIED` / 403 for another member's row, and `RECORD_NOT_FOUND` / 404 for a row the caller cannot read. The `WorkApi`, `WorkOwnRowDoor` and `WorkRowDeleteResult` types are exported.
  - `@object-ui/core`: the affordance-to-grant map adds the rows `recordDeleteOwn`, `rowDeleteOwn` and `listBulkDeleteOwn`, each asked of the create grant. It also adds `OWN_ROW_DELETE_DOORS`, `resolveOwnRowDelete` and `ownsOwnRowDoorRow`. `recordDelete.run` takes an optional `deleteOwn` dependency, which sends every row of the request through the door.
  - `@object-ui/app-shell`, `@object-ui/plugin-grid` and `@object-ui/plugin-list` read these rows; their public exports do not change.
- 43d8b41: feat(security): Setup's position page shows what holders of the position can do, per object, computed by the server
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A position's 能做什么 / "What they can do" tab in Setup now lists, for each object, whether its holders can read, create, edit, delete, export and transfer records, the record scope for viewing and for editing, and which permission sets each grant comes from. A 「包含全体成员的权限」 / "Include what every member has" checkbox adds the sets bound to everyone and the member baseline, marked as such.
  
  The numbers come from one new server read, so the page and the access overview that follows it cannot disagree:
  
  - **`ISecurityService.describePositionObjectAccess(position, { includeEveryone? }, context?)`** (optional member, `@objectstack/spec/contracts`, with the `PositionObjectAccess` types). It takes the position's sets in force exactly as `describePositionGrants` lists them, runs them through the one effective object-permission merge (`buildEffectiveObjectPermissions`, the map `/auth/me/permissions` serves), and reads the record depth and the per-set attribution from the permission evaluator, as `explain` does. Nothing in it is a second copy of an authorization rule, and nothing about who holds the position is read.
  - **`GET /api/v1/security/positions/:name/object-access`**, closed query set `includeEveryone` (`true` / `false`; anything else is `400 VALIDATION_ERROR`). It admits only callers holding `studio.access`, the capability the Setup access pages already ask; anyone else, an organization administrator with `setup.access` alone included, is refused `403 PERMISSION_DENIED`, because the answer lists objects a caller's own registry read may withhold. It answers `501` when the security service lacks the member.
  - **`client.security.describePositionObjectAccess(position, { includeEveryone })`** in `@objectstack/client`.
  
  A record scope no permission set declares reads 「按对象默认」 / "Object default": the object's own default record visibility decides. The department levels carry a note that they need the enterprise edition's hierarchy resolver.
- a509018: feat(setup): permission sets get their own list and editor in Setup
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Setup → 访问 → 权限集 now opens a searchable list and a page for each set, in place of the generic list and Studio's matrix.
  
  - **List.** Each set shows its source, the positions that use it, how many people it reaches and how many hold it as a personal exception. Sets that hold system functions, view all or modify all, delete, transfer or export carry a 高权限 tag.
  - **Set page.** It has tabs for object permissions (with record scopes and per-field limits), system functions, record access rules, app visibility and usage. An app's set is read-only and offers 新建相似, which saves an editable copy in the app's customization package (`<app>.custom`), where Studio's 另存为新权限集 puts it too. Your own sets are edited in place. One save bar covers every tab, says how many people the change reaches at once, and asks before you leave with unsaved changes.
  - **High-privilege guard.** A set that 全体成员 or 访客 holds cannot be saved with something that audience may not have, and the bar says what to remove. Before, such a save went through and the runtime dropped the forbidden part with only a server warning.
  - **Server.** `GET /meta/permission?include=usage` adds `_usedByPositions`, `_holderCount` and `_directHolderCount` to each set. The positions and people are counted where the authorization resolver counts them, and the counts are `null` for a caller who may not read who holds what. `ISecurityService.describePermissionSetUsage` is a new optional member. `@objectstack/spec/security` adds `highPrivilegeBitOf`, `anchorForbiddenBitOf` and `describeAnchorBit`, which return which bit made a set high privilege. The existing `describe…` functions still return the same English sentences.
  - **Clone door.** `POST /security/permission-sets/:name/clone` accepts an optional `description` for the copy. An empty string leaves the copy with none.
  
  Studio's copy flow (objectstack#41215):
  
  - 另存为新权限集 asks for a description, so a copy no longer carries the source's description untranslated.
  - The menu count now includes the items the customization package adds.
  - An open customization package is named after its app, for example 「入门应用（定制）」.
  - The lock and copy hints are rewritten for admins, without ADR numbers, HTTP statuses or key names.
- 7a1efc8: feat(security): Setup's access overview shows, per object, who can use it and who sees its records by default
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A new Setup page, 访问总览 / "Access Overview", first under Access & Sharing, lists every object with the positions whose holders can read it (each with its people count), how many other people read it through a personal exception (「另有 N 人（个人例外）」), and its default record visibility, read-only. Objects no position reads are marked 「仅管理员」 / "Admins only" and have their own filter; what every member reads of the platform folds under 「另有 N 个系统对象」. 「按岗位查看」 and each position chip open that position's 能做什么 tab, with a crumb back to the overview, and 「查某个人能否访问」 opens the existing explain panel. The entry needs `studio.access`, as the positions directory does.
  
  The chips and counts come from one new server read, built on the computation behind the position page's tab, so a chip and the tab it opens cannot disagree:
  
  - **`ISecurityService.describeAccessOverview(context?)`** (optional member, `@objectstack/spec/contracts`, with the `AccessOverview` types). Each position's objects are `describePositionObjectAccess`'s `allowRead` rows for it. The holder counts are `describePositionGrants`' counts, served only to a caller who may read `sys_user_position`. The exception count covers people whose personal exceptions read the object while they hold none of its listed positions: the same hand-given grants the permission-set list's `directHolderCount` counts, by the same one rule (`isSystemPermissionSetGrant`), so a grant the platform maintains is in neither count. Members of the organization only, platform administrators and AI service accounts excluded, served only to a caller who may read `sys_user_permission_set`. Any count the caller may not see, or that could not be read whole, is `null`, never `0`.
  - **`GET /api/v1/security/access-overview`**, with an empty closed query set. It admits only callers holding `studio.access`, as the per-position read does; anyone else, an organization administrator with `setup.access` alone included, is refused `403 PERMISSION_DENIED`. Each count is further served only to a caller who may read the rows it counts. It answers `501` when the security service lacks the member.
  - **`client.security.describeAccessOverview()`** in `@objectstack/client`.
  - **`describePermissionSetReach(ql, tenantId, { exceptionPeople: true })`** in `@objectstack/core` also answers, per person its `directHolders` counts who is a member, neither an AI service account nor a platform administrator, the positions they hold and the sets their personal exceptions confer, read for the whole organization in a fixed number of reads. The overview groups people by their exceptions and resolves each combination once.
- 7a981f7: fix(recycle-bin): a record deleted while its approval was in progress is refused on restore with `409 RESTORE_APPROVAL_CANCELLED`
  
  Clause-②: yes
  Metadata-protocol: none
  
  A record can be deleted while its approval is pending; the approvals plugin then cancels the request with reason `record_deleted`. Restoring that record from the recycle bin brought it back still reading the in-approval status (for example `approval_status: 'pending'`), with no request left for anyone to decide, so the record could never leave that status through approval.
  
  The restore (`POST /api/v1/data/OBJECT/recycle-bin/ENTRY/restore`, `ObjectQL.restore`) now refuses such an entry with `409 RESTORE_APPROVAL_CANCELLED` and writes nothing; the entry stays in the bin. The refusal's `details` name the row (`object`, `recordId`), the approval's status field (`field`) and the entry (`entryId`). Every row of the entry is judged, so a detail row with its own approval refuses its master's entry too, and the Console's sentence names the record the restore would bring back. A delete that lands between two steps of an approval whose object closes on its outcome, where the decision is held back and the status still reads pending, is refused the same way. The Console shows the reason in the user's language.
  
  A recycle-bin entry's `deleted_at` is now the instant the delete started, before its cascade walk, rather than the instant the entry was written after the walk; `purge_after` follows it. The two differ by the walk's duration. An entry written before this release keeps the later instant, so on such an entry a cascade member whose approval the walk ended can read as ended before the delete and is not refused; the entry's root row is judged as above, and the gap closes as those entries are purged.
  
  Only a row that would come back reading `pending` in the status field the approval's node names (`approvalStatusField`) is refused: the platform judges only the status it writes. An approval whose node names no `approvalStatusField` is not judged, and its record restores as the delete left it. An app that keeps the approval's status in a field it writes itself leaves the record true before the delete starts, writing it back to a value that holds without the approval, such as Draft, in the `beforeDelete` of the record the delete names: the record's own when it is deleted itself; when it leaves through a cascade, the hook of the record that delete names, however many levels above it, because the recycle bin snapshots every cascade member before any member's own `beforeDelete` runs. A record the app wrote back to a non-approval value before the delete restores as before, and so does a record whose request was cancelled by an earlier delete of the same id. With no approvals plugin in the composition there is no such refusal.
  
  `RESTORE_APPROVAL_CANCELLED` is a new member of `RECYCLE_BIN_RESTORE_REFUSAL_CODES` and of the error-code ledger under `@objectstack/objectql`. A client that branches on the restore refusal codes adds one case; a client that does not know it treats it as one more 409 refusal. Nothing to migrate. The `@objectstack/client` `restore` JSDoc now names `RESTORE_APPROVAL_CANCELLED` among the refusal codes.
- 099fb6a: feat(setup): "Check if someone can access" offers Export, and a personal exception shows when it ends
  
  Clause-②: yes
  Metadata-protocol: added
  
  Setup's "Check if someone can access" dialog now offers a fifth operation, Export (导出), after Delete. A personal exception in the answer now says when it ends: 「个人例外（至 2027-01-15）」, or 「个人例外（长期）」 when the grant has no end date. The day is the grant's last day in the organization's calendar, as the permission set's personal-exceptions list shows it.
  
  The explain response (`POST /api/v1/security/explain`) gains one optional, read-only output field, `layers[].contributors[].source.until`, on a `direct` source only. It is the end (`valid_until`, the exclusive bound, as an ISO-8601 instant) of the user's own window-active grant rows that confer the set in the organization explained, counted as the resolver counts them. When several rows confer the set, it is the latest end, and it is `null` when any of those rows is open-ended. It is left out when the engine did not read the user's grant rows (a principal explaining itself), could not read a bound from them, or holds the set through no row of that organization (the Default Organization's platform-standing anchor). No authorization path, no `allowed` verdict and no existing field changes.
  
  `client.security.explain` now types `operation` as the spec's `ExplainOperation`, so `export` type-checks. The server already accepted it.
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [1d6694e]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [e4a88c2]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [62c7d13]
- Updated dependencies [1645420]
- Updated dependencies [a844a80]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [e4763ed]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [877dec7]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [17268d4]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [ead82c3]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [e01dbc4]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [2db81e2]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [dd3c79a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [7097146]
- Updated dependencies [c245405]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [7658dc8]
- Updated dependencies [660744d]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [1061c61]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [8654050]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [bbc8b00]
- Updated dependencies [a9cdefb]
- Updated dependencies [4b50c2e]
- Updated dependencies [73cc7be]
- Updated dependencies [13d304a]
- Updated dependencies [33e8b13]
- Updated dependencies [f740ce0]
- Updated dependencies [a8c5383]
- Updated dependencies [90a72b3]
- Updated dependencies [6f97086]
- Updated dependencies [93c070a]
- Updated dependencies [df50f34]
- Updated dependencies [0186f13]
- Updated dependencies [2a60d89]
- Updated dependencies [5b83b84]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
  - @objectstack/spec@19.1.0
  - @objectstack/core@19.1.0

## 19.0.0

### Minor Changes

- 61722e9: feat: Change Owner cascade — a relationship declares `transferBehavior: 'cascade'`, and the Change Owner dialog offers it as a tick
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #36713
  
  A Change Owner can now move related records along with the record, relationship by relationship.
  
  - **The declaration.** A `lookup` or `master_detail` field takes `transferBehavior: 'none' | 'cascade'`, beside `deleteBehavior` (omitted means `'none'`). `'cascade'` on the child's reference field to a parent says: when the parent's owner changes, the child records that point at it and are owned by the parent's previous owner may move to the new owner too. No other child records move; there is no filter key.
  - **Refused where it could never act.** The key is refused on any other field type, `'cascade'` is refused on a reference to a `sys_` object and on a multi-value reference (`multiple: true`), and `'cascade'` is refused on a field of an object that does not offer Change Owner itself: one that is not structurally eligible (no reassignable owner), a `controlled_by_parent` detail (its access already follows its master), or one whose `userActions.transfer` is off. Each refusal names the field and the fix.
  - **The request.** `POST /api/v1/data/:object/:id/change-owner` and `POST /api/v1/data/:object/change-owner` take an optional `cascade: [{ object, field }]` naming the relationships to move along (`data.changeOwner` / `data.changeOwnerMany` in `@objectstack/client`). A relationship that does not declare `'cascade'`, or whose child does not offer Change Owner, is refused `400 VALIDATION_ERROR` before anything is written; so is a cascade with a queue target. Each cascaded record is updated as the caller, so it needs the caller's own transfer grant on the child object. Each relationship's outcome in the answer's `cascade[]` lists every record the caller's write refused, with its id, code and sentence: a related record whose `owner_id` is locked on it (read-only, or under a `readonlyWhen` that holds) is refused `FIELD_NOT_ACCESSIBLE` and keeps its owner, as the record itself would be, while the record's own move stands. One call moves at most 500 related records; the records past that limit are counted in `remaining`, still with the previous owner, not listed. When a relationship's records could not be read, its outcome carries `readFailure` and none of them moved.
  - **The candidates.** `GET /api/v1/data/:object/change-owner/cascades` (`data.changeOwnerCascades`) lists the relationships declared to an object whose child offers Change Owner. A child whose declared API exposure does not serve `update` is left out, and so is a child of a disabled package.
  - **The Studio.** The field form and the object form's field rows offer `transferBehavior` beside `deleteBehavior`, on `lookup` and `master_detail` fields; the row's label and help text ship in the metadata-forms locale packs of `@objectstack/platform-objects`.
  - **The dialog.** For a person target, the Change Owner dialog lists those relationships on which the explain engine allows the caller the `transfer` operation, one tick each, sends the ticked ones, and draws each relationship's outcome, every record it did not move included.
  
  A plain `owner_id` update is unchanged: the declaration is read only by the Change Owner action.
- bfd1049: fix(core, console): a banned user's hand-over follows each object's Change Owner switch, and the ban dialog says why a record stays
  
  Clause-②: no
  Metadata-protocol: semantic
  
  An object's Change Owner switch (`userActions.transfer`) now also decides whether the offboarding hand-over (`POST /api/v1/security/users/USER_ID/assigned-work/transfer`) moves the object's `owner_id`, and how the count (`GET /api/v1/security/users/USER_ID/assigned-work`) reports it. The hand-over reads the same resolution the Change Owner action refuses by (`resolveUserActionTransfer`), so the two never disagree:
  
  - An object that turns the switch off keeps its records' owners where they are. Before, the hand-over moved them.
  - A `controlled_by_parent` detail that leaves the switch out keeps its owner (the default is off there), as before. A detail that sets `userActions.transfer: true` now has its owner handed over like any other object. Before, every detail's owner was skipped.
  - The object's own user fields (an approver, an assignee) are handed over whatever the switch says.
  
  A kept owner is still counted. Before, a detail's owner was left out of the count; now its row answers `transferable: false` with `reason: 'transfer_off'`. A multi-valued user field answers `reason: 'multi_valued'`. `reason` is a new optional member of each `objects[]` row in `security.assignedWork.count`'s answer (`UserAssignedWorkSummary` in `@objectstack/client`, `UserAssignedWorkHoldReason` in `@objectstack/core`). It is present exactly when `transferable` is false.
  
  The ban dialog words each kept row by its reason. A kept owner reads "Not handed over: this object keeps the owner of each record (Change Owner is off for it)." (zh: 不会交接：该对象的记录负责人保持不变（该对象已关闭“更改负责人”）。). A multi-valued row keeps its own sentence ("Lists several people, so it cannot be handed over here."), and a kept owner never shows it. The new `console.assignedWork.ownerKept` key is in all eleven UI locales.
  
  To keep the old hand-over of an object you switched off, set `userActions.transfer` back on for it. Before this change the switch gated only the Change Owner action; it now gates that action and the hand-over, and nothing else: a plain `owner_id` write (an import, a hook, a `PATCH`) still needs only the transfer grant.
- a549983: feat(metadata-protocol)!: the kernel refuses a package-less create; `POST /api/v1/automation` is retired; a flow saved through `/meta` is refused for a `notify` channel no plugin registers
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: updated here — content/docs/permissions/permission-sets.mdx (a clone with no package to land in is refused, and the Console's "New similar" offers the writable packages; skills/** teach no package-less create, `POST /api/v1/automation` or `client.automation.create`)
  
  <!-- adr-0087: registered packageless-create-refused -->
  
  **BREAKING** accept-set narrowing (ADR-0070 D1; ruling 7184753035; Q-g C, ruling 7234518908).
  
  - **A package-less create is refused.** FROM a metadata save naming no package, of an item no package holds and no stored loose row carries, answering `200` and storing a new package-less ("loose") row, TO `422 WRITABLE_PACKAGE_REQUIRED` naming the writable packages, nothing stored. It holds on every door that reaches the kernel save: `PUT /api/v1/meta/{type}/{name}` publish and `?mode=draft`, `os meta register` (non-zero exit, the server's sentence printed), `client.meta.saveItem`, the MCP and AI authoring doors, the automation definition door, and the permission-set clone door (a copy with no package to land in; its sentence names the body's `package`). An `action` is keyed by its object (ADR-0150 D4): a package-less save of an action whose holders all bind other objects is the environment's new item and is refused the same way. In publish mode a package's draft of the name does not hold it, so a publish-mode save of a name only a package's draft carries is refused too.
  - **Not reached.** An in-place save, draft save, delete and per-item publish of an existing package-less item; a package-less save of an item a package holds (ADR-0150 D4: for an action, a holder at the body's object), and a draft-mode save of a name a package's draft holds (the draft address binds it into that package, as before); the five named exemptions: the kernel-item overlay, the external-datasource import, the binding-preserving migrations (`os migrate meta --stored`, the flow-credential move), platform registration at boot, and (ruling 7380917604) `os migrate organization-ownership --apply`'s conversions of rows stored before the upgrade (an organization's authored positions and permission sets, a promoted email template), which land loose under a server-stated provenance only the create judgment reads, every other save gate still judging them, and the ceremony's report lists them and names the move door (`POST /api/v1/packages/:id/move-in`). There is no flag or environment switch. Sharing rules, queues and assignment rules are data rows (Q-d A) and are not reached.
  - **`POST /api/v1/automation` is retired** with `client.automation.create`, `AutomationApiContracts.createFlow`, `CreateFlowRequestSchema` and `CreateFlowResponseSchema`. The door held no package, so it is retired rather than given one. `PUT /api/v1/automation/{name}` still updates a flow that exists; for a new name it answers `422 WRITABLE_PACKAGE_REQUIRED` naming the metadata door.
  - **The clone door lands a kernel source's copy in a named package (widening).** `POST /api/v1/security/permission-sets/{name}/clone` with `package` naming a writable package, for a set a kernel package ships (`member_default`), was refused `409 RESOURCE_CONFLICT` because no such package declares a dependency on the kernel package; it now lands there (a kernel package is in every resolution closure, ADR-0150 D3), and the objects the set grants on are still judged against the target's closure.
  - **One notify-channel judge on both flow doors.** A flow written through the metadata save (`PUT /api/v1/meta/flow/{name}`, and every other caller of the runtime publish gate: a runtime package install, the MCP and AI doors) whose `notify` node names a channel no plugin registers was stored and armed (the `/automation` door refused it). The runtime publish gate now refuses it too (rule `flow-notify-channel-unregistered`), once the boot has settled; both doors ask the one predicate `unregisteredNotifyChannels` (`@objectstack/lint`).
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `PUT /api/v1/meta/view/my_grid` (new name, no package) | `PUT /api/v1/meta/view/my_grid?package=my_pkg` |
  | `os meta register view --data v.json` (new item) | `os meta register view --data v.json --package my_pkg` |
  | `client.meta.saveItem('view', 'my_grid', body)` (new item) | `client.meta.saveItem('view', 'my_grid', body, { packageId: 'my_pkg' })` |
  | `POST /api/v1/automation` / `client.automation.create('f', def)` | `PUT /api/v1/meta/flow/f?package=my_pkg` / `client.meta.saveItem('flow', 'f', def, { packageId: 'my_pkg' })` |
  
  One-line fix: name the package a new item belongs to. A flow triggered on an object another package ships needs a package that declares that package as a dependency. Existing package-less items keep saving in place, and Studio's "move into package" moves them.
- 77d1564: feat(spec,rest): the record page payload answers the data lock read, so a record page learns a closed record in its one request
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Widened: `RecordPageRequestSchema` gains an optional `dataLock: boolean`, and `RecordPageResponseSchema` an optional `dataLock` part: the record's lock exactly as `GET /api/v1/data/{object}/{id}/lock` answers the caller (`RecordLockSchema`: `locked`, and on a locked record `lockSource` and `lockReason`, ADR-0162 D9), or that read's refusal as a part error. `POST /api/v1/data/{object}/{id}/page` (`@objectstack/rest`) answers it from the data protocol's `getRecordLock`, served through the lock door's own projection, so nothing about the state field or value rides along; a deployment whose data engine has no lock read answers the part `501 NOT_IMPLEMENTED`, never "unlocked". A body that does not ask gets no part and the read is not asked. The approval part's own `lock` is the approvals-family read and is unchanged. `client.data.recordPage` takes and returns the new part through the spec types. Nothing an author writes in metadata changes.
- c385d91: feat(metadata): a save can say it is a create (`createOnly`), and the door refuses it over an item of that name in the package, published or draft
  
  Clause-②: yes
  Metadata-protocol: added
  
  Who sees it: anyone creating an item in App Studio, and any client of `PUT /api/v1/meta/:type/:name` that creates.
  
  - **Before:** a create sent the first-write pin (`If-None-Match: *`), which the door refuses only when a row of the SAME lifecycle is there. A create saves a draft, so a published item of the same name with no pending draft passed it, and the publish that followed replaced the live item. A permission set's holders lost their grants at once, with no notice.
  - **Now:** `SaveMetaItemRequestSchema` has an optional `createOnly` key. With `createOnly: true` the save is refused `409 METADATA_CONFLICT` (the existing conflict envelope, with the held row's `currentVersion`), and nothing is written, when the name already has a row in the target package in either lifecycle: the published item or a pending draft. A same-named item in ANOTHER package is not judged by this check (ADR-0150 D2/D9); other gates may still refuse that create. The write is pinned as a first write, so a row of the same lifecycle stored between the check and the write is refused by the store's own lock. The check also runs again inside the write's transaction, which refuses a row of the other lifecycle stored in between when the database isolates that transaction serializably; under a weaker isolation level (PostgreSQL's default READ COMMITTED) a row of the other lifecycle committed between that re-read and the insert is not seen. Beside a string `parentVersion` a create is refused `409` either way: by this check when the name has a row, otherwise by the ordinary version conflict.
  - **On the wire:** `?createOnly=true` on `PUT /api/v1/meta/:type/:name`, on `RestServer` and on the runtime dispatcher alike. It takes `true` or `false`, exactly; any other value is refused `400 VALIDATION_ERROR`, never read as either. `@objectstack/client`'s `meta.saveItem` options and `@object-ui/data-objectstack`'s `MetadataClientSaveOptions` carry it as `createOnly`. The Studio create page and the object and flow create dialogs send it.
  - **Unchanged:** without `createOnly` (or with `false`) a save behaves exactly as before. `If-None-Match: *` still means "no row of this lifecycle", so an edit's first draft over a published item still saves.

### Patch Changes

- 3b900a8: feat(client): `ai.savedQuestions` and `ai.answers`, the SDK methods for the AI answer follow-up routes
  
  Clause-②: yes
  Metadata-protocol: none
  
  The client now calls the eight routes `@objectstack/spec/api` declares in `ai-answer.zod.ts`, typed from those spec shapes only:
  
  - `ai.savedQuestions.list()`, `create(request)`, `delete(id)` and `run(id)`: `GET`/`POST /api/v1/ai/saved-questions`, `DELETE /api/v1/ai/saved-questions/:id` and `POST /api/v1/ai/saved-questions/:id/run`.
  - `ai.answers.createArtifact(conversationId, turnId, request)`: `POST /api/v1/ai/conversations/:id/turns/:turnId/artifact`, answering a list view, a report draft or a one-widget dashboard draft, discriminated by `kind`.
  - `ai.answers.getFeedback`, `setFeedback` and `deleteFeedback(conversationId, turnId, …)`: `GET`/`POST`/`DELETE /api/v1/ai/conversations/:id/turns/:turnId/feedback`.
  
  Each method resolves to the route's `data` payload; the two deletes resolve `undefined` on the route's 204. A refusal throws the usual transport error, with the route's code on `err.code` and the status on `err.httpStatus`. The request and response types are re-exported from `@objectstack/client`. The routes are served by the AI service; check `discovery.services` first, as for the rest of `ai.*`.
- f5b2eea: feat(client): `meta.getItem` reads a pending draft with `state: 'draft'`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `meta.getItem(type, name, { packageId, state: 'draft' })` sends `?state=draft` beside `?package=`, on the unscoped client and on the environment-scoped twin. It is the strict draft read the REST door already serves: the answer is the draft row, and its `item._diagnostics` carries the publish verdict (what publishing that draft would refuse). `'active'` is the default said out loud and sends nothing, so a call without the member is the request it always was. A caller the door does not admit to drafts is answered with the published item, so compare the answer's `version` with the draft's before reading it as the draft.
- 16a96ac: feat(rest): Change Owner endpoint — hand one record or a list of records to another owner, on objects that offer the action
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Two new doors under the data surface, both run as the caller:
  
  - `POST /api/v1/data/:object/:id/change-owner` with `{ ownerId | queue, notify? }` hands one record to a person or moves it to an ownership queue (ADR-0142), and answers the record's new owner.
  - `POST /api/v1/data/:object/change-owner` with `{ ids, ownerId | queue, notify? }` does the same for up to 500 records, one update per record, and answers a per-row report that lists every record that did not move with its code and sentence.
  
  An object offers Change Owner when the platform gives it a reassignable owner and its `userActions.transfer` switch is on (on by default, off on a `controlled_by_parent` detail). Any other object is refused as a whole, `403 CHANGE_OWNER_DISABLED`, whoever asks — a holder of `modifyAllRecords` included. The switch gates this action only: a plain `owner_id` update still needs the transfer grant and nothing else, so imports and hooks are unaffected. On an object that offers it, each record moves through the ordinary write path, so the caller needs edit on the record and the transfer grant (`allowTransfer` or `modifyAllRecords`); without the grant the record keeps its owner and the answer is the data door's own `403 PERMISSION_DENIED`. `notify: true` sends the new owner one notification under the `record.owner_changed` topic, its title keyed so it renders in the new owner's own language (English when no entry renders).
  
  `@objectstack/core` exports `changeRecordOwner`, `changeRecordsOwner`, `changeOwnerOffReason`, `changeOwnerOffRefusal`, `CHANGE_OWNER_DISABLED`, `CHANGE_OWNER_NOTIFICATION_TOPIC`, `CHANGE_OWNER_NOTIFICATION_TEXT` and `assertAssignableUser` (the assigned-work hand-over's target check, now shared). That check now reads the target user the way the write path reads a user reference: a user the caller cannot read answers as one that does not exist (`404`, `reference_not_found`), on Change Owner and on the hand-over alike. `@objectstack/client` adds `data.changeOwner` and `data.changeOwnerMany`. `@objectstack/spec` registers `CHANGE_OWNER_DISABLED` in the error-code ledger, and the `userActions.transfer` liveness row is now `live`. `@objectstack/service-messaging` lists `record.owner_changed` among the platform's notification topics and carries the notice's title in every shipped locale (`messages.recordOwnerChangedTitle`, `messages.recordsOwnerChangedTitle`).
- dab4712: feat(console): the 「All documentation」 page has the console's top bar, groups its books by app, and searches every article
  
  Clause-②: yes (widening) — @objectstack/client `meta.getItems` takes an optional `include` (`'content' | 'grants'`, sent as `?include=`) and exports its options type `MetaItemsListOptions`; @object-ui/i18n adds nine help.* keys (two of them plural, with their per-locale forms); nothing removed
  Metadata-protocol: none
  
  - **The console's top bar on every portal page.** `/docs`, a book (`/docs/<book>`) and an article (`/docs/<book>/<article>`) are drawn in Home's frame, whose bar reads 「<product> / Documentation」 (the crumb links to the portal's index) and carries the search, the inbox, the assistant and the avatar menu, so the reader can go back to any app. The portal's own 「Documentation / <title>」 strip is gone.
  - **Books grouped by app.** The page lists each app's books under the app's name, as the launcher names it: a book goes under the first app whose navigation links to it (a module's navigation contributions included), else under its package's app; books no app carries are listed last under 「Other documentation」. No card shows a package id; a package's docs with no authored book are named by their app. A platform package's books (`com.objectstack.*`, such as Setup's) are listed only under an app in the member's list that carries them, never under 「Other documentation」, so they are not listed for a member whose app list has no such app. This is what the page lists, not who may read a doc: the server's audience gate decides that, as before.
  - **The subtitle and the counts read the session language** (「9 篇」, not 「9 articles」).
  - **「Search all documentation」.** A search field on the page searches every listed article's title, summary and body, and lists the matches with the words marked in context; each opens the article in its own book. The bodies are asked once, the first time the reader searches (`GET /meta/doc?include=content`, through the same audience gate as the list). The query stays in the URL (`?q=`).
  - **A hand-typed article URL whose book does not hold the article** (`/docs/<book A>/<article of book B>`) now opens the article in its own book; with no book that holds it, the article draws no previous/next pager instead of showing both ends at once. Inside an app, an article whose book is in no package now keeps its 「← Back to <app>」 link.
  
  `@objectstack/client`: `client.meta.getItems(type, { include })` and the environment-scoped `meta.getItems` send `?include=`; leaving it out sends nothing, as before. `@object-ui/app-shell`: `AppHeader` takes a `docs` variant and `DefaultHomeLayout` a `variant` prop for it.
- d9be915: fix(client): `client.approvals.reject` requires the decision and its `comment`
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No spec key or authored value changes. What moves is the parameter type of one SDK method: the decision argument and its comment member become required, matching the approvals route, which now refuses a reject without a reason. No stored row changes, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** for TypeScript callers of `client.approvals.reject(requestId)` or `client.approvals.reject(requestId, { actorId })`: the decision argument and its `comment` are now required, so those calls no longer compile. At runtime the approvals route refuses a reject without a non-blank reason with `400 VALIDATION_ERROR`. It ships `patch` because it is a non-protocol breaking change (AGENTS.md Post-Task Checklist step 3). `client.approvals.approve` is unchanged; its comment stays optional.
  
  Fix for a caller: pass the reason, `client.approvals.reject(requestId, { comment: 'Over budget.' })`.
- 40e22f1: fix(approvals, list): a list cell no longer opens an editor before it knows the record's approval lock, and the list reads the locks of a page in one request
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  **What a list user sees.** On a list that edits in place, a double-click, Enter, F2 or a typed key on a cell whose record's approval lock or edit permission is still being read no longer opens an editor that the server would then refuse on save. The cell says "Checking whether this record can be edited…", and when the answer arrives the same edit goes ahead by itself (with the typed key), or the cell says why it does not: the record is locked while it is in approval, or the reader has no permission to edit it. Selecting another cell in the meantime drops the wait. Moving the selection with the arrow keys no longer sends a lock request per row: the first cell selected on a page asks the locks of every row on it at once.
  
  **New route.** `POST /api/v1/approvals/records/:object/locks` with the body `{ "recordIds": ["<id>", ...] }` (at least one id, at most `APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS`, 200) answers `{ success: true, data: { records: [{ recordId, locked }] } }`, one entry per id in order. `locked` is what `GET /api/v1/approvals/records/:object/:recordId/lock` answers for that id, and `null` where that route answers 404: a record the caller cannot read and one that does not exist answer alike. Any other body (a key other than `recordIds`, an empty list, a non-string or blank id, more ids than the cap) and any query parameter are refused whole with `400 VALIDATION_ERROR`, never trimmed. A deployment whose approvals service does not implement the read answers `501`.
  
  **Contract and SDK.** `IApprovalService` gains the optional member `getRecordLocks(object, recordIds, context)`, entry `i` answering `recordIds[i]` exactly as `getRecordLock` does; the approvals plugin implements it in two reads whatever the page size (the caller's read of the ids, then one pending-request lookup judged by the record-lock hook's own judgement). `@objectstack/spec/contracts` exports `APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS`. `@objectstack/client` gains `client.approvals.getRecordLocks(object, recordIds)`.
  
  **Components.** `GridCellFacts` (the select-first table's per-cell facts) gains the optional `checking: { text, settled }`: while present, an edit asked on the cell shows `text` and is asked again when `settled` settles; a toggle, paste or clear shows `text` and writes nothing. A host that sets no `checking` sees no change.
- c261a7c: feat(automation): `POST /api/v1/automation/_record-starts` answers which flows a proposed update of one record would start
  
  Clause-②: yes (widening) — one new public read: the route `POST /api/v1/automation/_record-starts` (`automation.listRecordUpdateStarts` in the API contract and in `@objectstack/client`); `@objectstack/spec/api` adds `RecordUpdateStartsRequestSchema`, `RecordUpdateStartSchema`, `RecordUpdateStartsResponseSchema` and their types; `@objectstack/spec/contracts` adds `RecordUpdateStartsInput` and the optional `IAutomationService.listRecordUpdateStarts`; `@objectstack/spec/automation` adds `recordChangeTriggerHookEvents` and `recordChangeTriggerFiresOnUpdate`; `_record-starts` joins the `/automation` domain's reserved position literals. Nothing existing is removed or re-typed.
  Metadata-protocol: added — the three new `@objectstack/spec/api` schemas enter the `api` authorable-surface shard (10 keys: `RecordUpdateStart:name/label/startsApproval`, `RecordUpdateStartsRequest:object/recordId/changes`, `RecordUpdateStartsResponse:success/data/error/meta`); no flow or other metadata key is added
  Skills-docs: none — no skill under `skills/**` teaches the console's stage confirms; `content/docs/automation/flows.mdx` gains the read in this change.
  
  The console's stage confirms now name the flows a move would start (objectstack#35928, ruling record 7073655354). They ask the server:
  
  - **Request** `{ object, recordId, changes }`; **response** `{ success, data: { flows: [{ name, label, startsApproval }] } }`.
  - **Who is answered:** a signed-in caller who can read the record. The record is read as the caller through the `/data` door's own `get`, so a record they cannot read answers `404 RECORD_NOT_FOUND` exactly as an absent one, and the engine is never asked. Anonymous `401`; a malformed body `400 VALIDATION_FAILED`; a `changes` key that is not a declared field of the object `400 VALIDATION_FAILED` on that key, the engine never asked; a read that answers no record `404 RECORD_NOT_FOUND`; any query parameter `400 VALIDATION_ERROR`; an engine without the read `501`.
  - **Which flows:** enabled `record_change` flows of the object, armed on their trigger, whose `triggerType` binds an update, and whose start condition holds for the record read with `changes` applied (`previous` is the record read). The condition goes through the engine's one start-condition gate, the one every run passes; the token grammar `@objectstack/trigger-record-change` binds hooks by moved into the spec (`recordChangeTriggerHookEvents`) so the preview reads the same rule, with no second copy. A condition that cannot be evaluated against the record is not listed. Hooks are never listed.
  - **Per flow:** `name`, the authored `label` (a client translates it by name) and `startsApproval`, true for a flow holding an `approval` node (ADR-0019). No description, condition or nodes.
- fd462c5: feat(plugin-approvals): the record lock reads say whether a row is held by its own approval or by its master's
  
  Clause-②: yes (widening: both lock doors' published entry gains a field)
  Metadata-protocol: none
  
  Both approval lock reads (`IApprovalService.getRecordLock` and `getRecordLocks`, and their REST doors `GET /api/v1/approvals/records/:object/:recordId/lock` and `POST /api/v1/approvals/records/:object/locks`) now answer a locked record with `lockSource`, which approval holds it:
  
  - `'record'`: a pending request on the record itself, from a node whose `lockRecord` is not `false`. Deleting the record still goes through and cancels the request.
  - `'master'`: the record is a `master_detail` line of a record so held. The server refuses the line's insert, update and delete with `409 RECORD_LOCKED`.
  
  When both hold (a line with a pending request of its own, under a held master), the answer is `'master'`, because that is the delete the server refuses. An unlocked record still answers `{ locked: false }`, with no `lockSource`, and `null` (`404 RECORD_NOT_FOUND` at the single door, `locked: null` in the batch door) still means unreadable or missing, never told apart. No request id, node, approvers or `pending` flag is served. A list can now hide Delete on a line whose master is under approval instead of offering a delete the server refuses.
  
  The `IApprovalService` return types gain the optional `lockSource?: 'record' | 'master'`, so an implementation may omit it on a locked answer and still satisfies the contract; the REST doors then serve `{ locked: true }` without a kind.
  
  Which rows count as readable is unchanged at both doors. The two doors keep different readability anchors on purpose: the single door counts any returned row, the batch door only the row whose id is the asked id; aligning them would narrow a published answer (seat ruling 7152650156 on #37151). So an id the database matches only under another spelling (a different letter case, `07` for a numeric `7`) answers `null` in the batch door. The single-record door counts the row it finds as readable and judges it, as before: a line of a held master answers `'master'`, because that check reads the row found, but a record's own request is looked up by the id as asked, so a record held by its own request may answer `{ locked: false }` under another spelling. A client asking with the ids the server gave it gets the same answer from both doors.
  
  `@objectstack/client`: `client.approvals.getRecordLock` and `getRecordLocks` type the answer with the optional `lockSource?: 'record' | 'master'`.
- 6cb7440: fix(client, app-shell): every draft-then-publish Save publishes only the draft it wrote
  
  Clause-②: yes (widening: `@objectstack/client` `meta.publishItem` accepts `draftVersion` and `parentVersion` beside `message` and `packageId`)
  Metadata-protocol: none
  
  `client.meta.publishItem(type, name, opts)` takes two optional pins. `draftVersion` (sent in the publish body beside `message`) names the pending draft the publish means to promote: pass your own draft save's receipt `version`, and a draft another writer changed after it is refused `409 METADATA_CONFLICT` with nothing published. `parentVersion` names the live row the publish means to replace (sent as `If-Match`; `null` asserts that no live row is stored, sent as `If-None-Match: *`). Omitted, the request is byte-identical to before and the publish is unpinned.
  
  In the console, every Save that writes a draft and publishes it at once now pins that publish to the draft its own write returned: the Studio top bar's Save (objects, object extensions, flows and their on/off switch, hooks, an installed object's actions, permission sets, a new app, a new object or flow), the item page's Save, each row of the package's sharing-defaults table, 「Configure tabs」, an installed object's field arrangement, the design mode's header pins, menu and menu labels. When someone else's draft write lands on the same item between that draft write and the publish, nothing is published and the draft, which now holds their change, is kept pending instead of discarded; the Save says a draft is pending (the next Studio Save asks to reload or overwrite). The take-back of a refused Save's own draft is pinned to the same version, so it never removes a draft someone else changed. Against a server whose draft save returns no version, all of these publish unpinned, as before.
- 94843b8: fix(app-shell): the view settings draft bar publishes the reloaded draft after a conflict is resolved with "reload"
  
  When a view settings Save was refused because the draft moved and the author chose "reload" in the conflict dialog, the panel re-read the stored view but the draft bar kept the draft version it had read before the reload. Its Publish was then pinned to a draft that no longer existed and was refused until the panel was reopened. The panel now hands the bar the version its reload read found (`RuntimeDraftBar`'s new `reloadedSignal`, `reloadedDraftVersion` and `reloadedHasDraft`), so the Publish promotes the draft now shown, and a reload that found no pending draft takes the bar's indicator down. A reload whose read fails hands the bar nothing, so its Publish stays pinned and is refused rather than sent unpinned.
  
  `client.meta.publishItem`'s `parentVersion` JSDoc now says an empty string pins nothing and is not sent, as `draftVersion`'s does, and the client SDK page shows a publish pinned with `draftVersion` and `parentVersion`.
- 7b68db9: feat(data): one record lock read, for closed states and approvals
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An app can now ask whether a record is locked, and by which lock, in one read that covers both locks a record can be under: a declared closed state (an object's `closedStates`, or a `master_detail` line of a closed record) and an approval. Before this, a client could only ask the approvals read, which knows nothing of closed states, so a closed invoice looked editable until the save was refused.
  
  - `GET /api/v1/data/{object}/{id}/lock` answers one record: `{ locked, lockSource?, lockReason? }`. `lockReason` is `closed_state` or `approval`, `lockSource` is `record` or `master`, and both are present exactly when `locked` is true. A record the caller cannot read, or that does not exist, answers 404.
  - `POST /api/v1/data/{object}/locks` answers a page of up to 200 records, body `{ "recordIds": [...] }`; a record the caller cannot read answers `locked: null`. A longer list is refused whole with 400.
  - `client.data.getRecordLock(object, id)` and `client.data.getRecordLocks(object, recordIds)` call them. The shapes are `RecordLockSchema`, `GetRecordLocksRequestSchema` and `GetRecordLocksResponseSchema` in `@objectstack/spec/api`.
  
  Every user who can read the record is told, even when field permissions hide the state field. The answer never names the field, the value, the approval request or its participants. The read works without the approvals plugin; then only closed states lock.
  
  The upload-link door now asks this read before it issues a file-field link: a closed record is refused with "the record is closed, so no file can be added to it", a record an approval holds with the existing approval sentence.
  
  Nothing existing changes: the approvals read (`/api/v1/approvals/records/...`), its SDK methods and service members answer exactly as before.
- c665d05: feat(runtime)!: `POST /api/v1/packages/:id/adopt-orphans` is retired; loose items move by an explicit selection through `POST /api/v1/packages/:id/move-in`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered packages-adopt-orphans-door-retired -->
  
  **BREAKING.** The all-at-once adoption of every loose (package-less) item into one package is gone, with every surface that reached it. It rebound rows with a bare storage update and asked none of the save door's questions, so it could adopt into a package nothing installed, adopt an object its target's namespace prefix refuses, and leave the runtime serving the old address until a restart (#37468). ADR-0084's amendment of 2026-11-26 replaces it with one door that moves a selection, each item through the save door: `POST /api/v1/packages/:id/move-in`, shipped in the same release.
  
  What is removed:
  
  - the route `POST /api/v1/packages/:id/adopt-orphans` (it answers `404` now), and its route-ledger row;
  - the client method `packages.adoptOrphans(id)` of `@objectstack/client`;
  - the protocol method `reassignOrphanedMetadata` of `@objectstack/metadata-protocol`'s `ObjectStackProtocolImplementation`;
  - `ReassignOrphanedMetadataResponseSchema` and its `ReassignOrphanedMetadataResponse` / `ReassignOrphanedMetadataResponseParsed` types from `@objectstack/spec/api`, and the published JSON schema `api/ReassignOrphanedMetadataResponse.json`;
  - the operation-message key `packages_orphan_adoption_unsupported` (four locales);
  - in the console, the Packages page's "Adopt loose items" button and its dialog, and the matching item of Studio's 「⋯」 package menu, with the `engine.packages.detail.adopt*` keys of `@object-ui/i18n`'s studio namespace (`adoptOrphans`, `adopting`, `adoptTitle`, `adoptDescription`, `adoptedOne`, `adoptedOther`). The console's door to move loose items is the move-in confirm step on Studio's cross-package list (`?source=loose`), which ships in the same release.
  
  How to move:
  
  | before | after |
  |:--|:--|
  | `POST /api/v1/packages/:id/adopt-orphans` | `POST /api/v1/packages/:id/move-in` with `{ "items": [{ "type": "flow", "name": "…" }, …] }` |
  | `client.packages.adoptOrphans(id)` | `client.packages.moveIn(id, { items })` |
  | `protocol.reassignOrphanedMetadata({ targetPackageId })` | `protocol.moveIntoPackage({ targetPackageId, items })` |
  | `ReassignOrphanedMetadataResponseSchema` | `MoveIntoPackageResponseSchema` |
  
  The fix in one line: name the loose items to move; to move them all, list them and pass every one. The move is whole or nothing, and `dryRun: true` answers what it would do without writing.
- d95948d: feat(runtime): `POST /api/v1/packages/:id/move-in` moves a selection of loose items into one package, each through the save door
  
  Clause-②: yes (widening)
  Metadata-protocol: added — the five new `@objectstack/spec/api` MoveIntoPackage* schemas enter the `api` authorable-surface shard (23 keys); no metadata key an author writes is added
  
  The door ADR-0084's amendment of 2026-11-26 names ("Loose items stay where they are, and one door moves them"; ruling 7184753035, question 3). It takes a selection, never "everything loose": `{ items: [{ type, name, member? }], dryRun? }` (`MoveIntoPackageRequestSchema`, strict). New in the public surface: the route, `MoveIntoPackageRequestSchema`, `MoveIntoPackageResponseSchema` and their item schemas and types in `@objectstack/spec/api`, the protocol method `moveIntoPackage`, the SDK method `client.packages.moveIn(id, request)`, and the message key `packages_move_in_unsupported` (four locales). Nothing an author writes into metadata changes.
  
  What a move does:
  
  - Only an item bound to no package moves. An overlay of a shipped item and a `.custom` pair item are not loose and are refused `NOT_LOOSE`.
  - The target is judged by the save door's own predicates: an uninstalled package is refused `422 WRITABLE_PACKAGE_REQUIRED`, and a package the deployment ships is refused as every package write door refuses it.
  - An object is judged against the target by the save door's object judges: the namespace prefix (`NAMESPACE_PREFIX`), the namespace clash (`NAMESPACE_CONFLICT`), the package that owns the name (`OBJECT_OVERLAY_PACKAGE_MISMATCH`) and the `__c` reservation.
  - The selection is judged as a set (ADR-0150 D3 (a)): a moved item that names a loose item of a package-scoped type the selection leaves behind is refused `REFERENCE_LEFT_BEHIND`, with the names in `references`.
  - Each selected item's type is judged as a write of that type: moving a `datasource` needs the platform-settings capability and moving a `knowledge_source` needs the knowledge-source capability and passes that source's own admission, as saving one does (`403`).
  - Then every item goes through the delete door (storage kept, naming the version the judgement read, so a save in between answers `409 METADATA_CONFLICT`) and the save door into the target, so every other save-door judge runs too, and each type writes through to the registry at once: a moved flow and dataset are read at the package's address with no restart. Items other than objects and the package commit (`operation: 'apply'`) run in one transaction. Objects move just before it, outside it, because an object's save syncs its storage, and that DDL waits forever on the lock a SQLite transaction holds. A later refusal undoes them.
  - Whole or nothing: any refusal answers `422` with the first item's code in `error.code` and the whole answer (`outcome: 'refused'`, every item's refusal) in `error.details`. What had moved is moved back, with the registry and the mutation signal replayed at both addresses, so every item is loose and resolves as before. A failure that is not a refusal answers `500`, every item loose as before; if moving an item back fails, the `500` names the items that did not go back.
  - `dryRun: true` answers `outcome: 'would_move'` with what each item's addresses become from the judgement made before any door runs (loose, target, the object judges, the set). It calls no door and writes nothing, so a save-door judge that runs only on the real move can still refuse an item a dry run passed.
  - `client.packages.moveIn` resolves the answer for `moved` and `would_move`. A refusal, a refused dry run included, rejects with the first item's code as `code` and the whole answer as `details`.
  
  Measured on this door: after a move, `_env/NAME` answers `409 RESOURCE_CONFLICT` naming the package that now holds the item, and the bare name and `NAMESPACE/NAME` answer `200`.
  
  `POST /packages/:id/adopt-orphans` is unchanged here. Its retirement is the second half of #38150 and ships in the same release.
- 0c45d66: feat(plugin-audit,spec,client): one read returns the comment threads on the records a list filter selects, as the caller
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Widened: a new route, `POST /api/v1/comments/threads/query`, mounted by plugin-audit's comment registrar beside the resolution and own-comment delete doors. The body (`CommentThreadsQueryRequestSchema`, strict) names an object and carries a list's filter in the `GET /data/{object}` syntax, with `showResolved`, `onlyMine`, `limit` (1 to `COMMENT_THREADS_MAX_LIMIT`, default `COMMENT_THREADS_DEFAULT_LIMIT`) and an opaque keyset `cursor`; the answer (`CommentThreadsQueryResponseSchema`) is one page of the object's top-level comments on the records the filter selects and the caller may read, newest first, each with its record's id and display name, its reply count at any depth and its latest three distinct repliers, and the next page's cursor. Every step runs as the caller: the engine plans the caller's read of the object with the filter (`ObjectQL#planReadScope`) and places it in the comment read as one subquery, so a view past the 1,000-id cap is answered in full; its refusals are the answer (`PERMISSION_DENIED` for a caller with no read on the object or a filter on a field the caller cannot read, `INVALID_FILTER` on MongoDB and OData). A query parameter, an unknown body key, a `limit` out of range or a cursor the read did not issue is `400 VALIDATION_ERROR` before anything is read, and a filter the list read cannot lower is `400 INVALID_FILTER`, as `GET /data/{object}` answers it, never dropped; an object with `enable.feeds: false` is `403 FEEDS_DISABLED`. The read is served on a kernel with an HTTP server; the hosted dispatcher's `/comments` domain does not claim it. `client.comments.queryThreads` is its SDK method. `@objectstack/objectql` exports the `PlanReadScopeOptions` and `ReadScopeComparand` types. No new error code. `Metadata-protocol: added`: the request and response schemas enter the `api` authorable-surface shard, which the level axis reads as added keys, so `@objectstack/spec` is a `minor`; nothing an author writes in an object, view or app definition changes.
- 93a189f: feat(runtime, plugin-audit): a hosted kernel serves the comment threads read
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `POST /api/v1/comments/threads/query`, the read behind the list page's comment panel, now answers on a kernel with no HTTP server of its own (a hosted tenant kernel), as it already did on a self-hosted one:
  
  - the dispatcher's `/comments` domain claims it beside the three comment doors and forwards the request, body and query string unread, to the `comments` service;
  - the service runs the same registration the self-hosted mount runs, so the caller, the strict body, the refusal of any query parameter and the read's own refusals (`400`, `401 UNAUTHENTICATED`, `403 FEEDS_DISABLED`, `403 PERMISSION_DENIED`, `404 OBJECT_NOT_FOUND`) are the same bytes on both shapes;
  - on the hosted shape the dispatcher's two preamble gates run before the service: a signed-in caller who is not a member of the request's environment is refused `403 PROJECT_MEMBERSHIP_REQUIRED`, which the self-hosted mount does not answer, and a session that still owes a sign-in step is refused `403` with the authentication policy's own code by the dispatcher's gate instead of by the read. Stricter than the self-hosted mount, never looser;
  - the same holds on a host composed as `objectstack serve` / `objectstack dev` composes one, through the dispatcher plugin's fallback;
  - a hosted kernel without `@objectstack/plugin-audit` answers `501 NOT_IMPLEMENTED`, never a route miss.
  
  Before, a hosted kernel answered the read `404 ROUTE_NOT_FOUND` and its boot log said the read was not served there; that clause is gone. `client.comments.queryThreads` is unchanged and now reaches both shapes; its JSDoc names both.
- 4b7826d: feat(recycle-bin): an overview of every deleted record whose recycle bin the admin manages, newest first, with per-object counts
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an administrator opening Setup → Recycle bin. The page used to open empty until an object was picked; it now opens on the deleted records of every object whose recycle bin the administrator manages, with each object's count beside it in the list. The boundary is the maintainer's ruling: only objects whose bin the admin manages, unreadable objects omitted, field-level masking applied, no purge-all.
  
  - `@objectstack/objectql`: `ObjectQL.listRecycleBinOverview({ context, limit, offset, object, admit })` answers one page of the entries of every object whose `manageRecycleBin` the caller holds (read bounds it, `modifyAllRecords` implies it), newest first, and each object's entry count, in the caller's organization. The object set is built from the caller's effective permissions before any bin read, and both reads name exactly that set; no permission resolver, or one that throws, is refused `403 PERMISSION_DENIED`. `object` narrows the entries, never the counts; `admit` narrows the set, never widens it. Served unmasked, as `listRecycleBin`. New exported types `RecycleBinOverviewOptions`, `RecycleBinOverviewResult`, `RecycleBinObjectCount`.
  - `@objectstack/rest`: `GET {data}/recycle-bin` serves it, with the closed query set `limit`, `offset`, `object`. Each object's API exposure narrows the set as the per-object listing gates it (`restore`), and every snapshot row is masked by its own object's queryable fields. It is the only new door: restore, purge and empty stay per object, and there is no cross-object empty. An engine without the overview answers `501`.
  - `@objectstack/client`: `recycleBin.overview({ limit, offset, object })`.
  - `@object-ui/app-shell`: the Recycle bin page opens on the overview (an Object column, Restore per entry under its own object, Load more, no Empty), shows each object's count in the list, and keeps the per-object page with its Empty when an object is picked. `CatalogAssignmentPage` takes two optional props, `renderUnpicked` and `entryBadge`; a page that passes neither renders as before.
  - `@object-ui/i18n`: `recycleBin.page.allTitle`, `colObject`, `overviewEmpty`, `overviewLoadFailed` and the `entryCount` count family in every pack; `recycleBin.page.subtitle` now says the page opens on every managed object's records.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [8e46424]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [8856afc]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [53c9575]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [7c122ff]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [abf1eeb]
- Updated dependencies [ec545de]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [7501d0c]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [6b7b305]
- Updated dependencies [91875c7]
- Updated dependencies [520cf3f]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [8071f35]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [d085e6c]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [e542b7b]
- Updated dependencies [0d68ce2]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [011532e]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [3adf532]
- Updated dependencies [d99b3da]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
- Updated dependencies [91734b2]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [df8a1b8]
- Updated dependencies [75925e1]
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @objectstack/core@19.0.0

## 18.6.0

### Patch Changes

- 24b6ae5: docs: deciding an in-app AI pending action is the person's own act, on their signed-in session
  
  Clause-②: no
  Metadata-protocol: none
  
  The `objectstack-ai` skill, the client SDK page, the actions-as-tools page and the `client.ai.pendingActions` docblock now say what the confirmation rule says for the in-app assistant door (`in-app-pending-action-decided-by-person`): only the person the assistant call ran as approves or rejects their item, in the app on their signed-in session. Another user's `ai:approve` does not decide it, and an API key or token is refused, even the person's own, and so is an AI identity. A client on a token can still list and get the queue. The door enforces this from the runtime release that carries the in-app door, not from this package release. Docs and docblock text only: no export, type, route or behaviour changes in these packages. The skill gains one eval case (an operator script on an API token asked to approve the queue).
- e61af97: feat: the list toolbar offers the "In a queue" toggle only on objects that actually use queues
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Until now the toggle appeared on every list of an object with a user owner as soon as the organization had a single queue, although on most of those objects no record ever sits in a queue, so it could only return an empty list. It now appears only on an object where a queue can hold something:
  
  - a record of the object sits in a queue now (no owner, a queue set), or
  - an active assignment rule routes the object's new records into a queue: one of the organization's own rules, or a rule an installed package declares that is not switched off.
  
  Nothing is authored for this. The server works it out from the rules and the records.
  
  `GET /auth/me/permissions` carries the answer as a new field beside `hasAnyQueue`: `objectsUsingQueues`, a list of object names, declared in `MePermissionsAuthenticatedResponseSchema`. It names only objects the caller may read, and never a queue name or a count. It is empty when the organization has no queue, when no ownership-queue service is registered, and on the closed body. The ownership-queue service contract gains the optional method `objectsUsingQueues(organizationId)`, implemented by `@objectstack/plugin-sharing`. The method checks each owned object for one sitting record (`limit 1`) and reads the routing rules once. The route asks only when `hasAnyQueue` is true, so an organization with no queue pays nothing extra.
  
  **Migration.** `objectsUsingQueues` is required on the strict `MePermissionsAuthenticatedResponseSchema`. Code that builds a `MePermissionsAuthenticatedResponse` (a test fixture, a stub server) adds `objectsUsingQueues: []` beside `hasAnyQueue`. Code that parses a body from a server older than this release with the schema gets a parse failure for the missing key: parse with `.partial({ objectsUsingQueues: true })` or default it to `[]` until the server is upgraded. The console does not parse; it reads the field and treats its absence as "no object".
  
  The console reads the field from the payload it already loads once per session. A record that starts sitting in a queue on an object not listed yet shows the toggle from the next time the permissions are read. An answer without the field is treated as "no", the same way an unknown `hasAnyQueue` is.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [bb3c163]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [2487242]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0
  - @objectstack/core@18.6.0

## 18.5.0

### Patch Changes

- d4fbb4d: fix(deps)!: hono moves to ^4.13.16 and @hono/node-server to ^2.1.6, the releases that fix seven public advisories; a request path holding a backslash is answered 400
  
  Clause-②: yes (narrowing) — `@hono/node-server` 2.1.6 answers `400 Bad Request` to a request whose path (the part before `?`) holds a backslash, before any route runs. Up to 2.1.5 the backslash was rewritten to `/` and the request reached the route that path names. A backslash after `?` is query data and answers as before. One more edge moves in the same transport: a streamed response whose body stream errors within its first two reads used to be sent as a truncated `200`, and is now a `500` (`text/plain`) with the socket closed. Of ours, only a raw stream passthrough (the AI and MCP stream results) can meet it; the SSE path and the adapter's stream writer never error their stream. No other status, header, body or error text of ours moves; the request-body limit (`413 PAYLOAD_TOO_LARGE`) answers as before.
  Metadata-protocol: none
  Skills-docs: none — no skill under `skills/**` and no page under `content/docs/**` teaches request-path spelling at the HTTP door; the moved answer is the transport refusing a malformed request line.
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value, metadata type, stored row or export is added, removed, renamed or re-shaped. What moves is the Node transport refusing a request line whose path holds a backslash, so there is nothing for an author or an operator to migrate. -->
  
  **BREAKING** for a client that sends a backslash inside a URL path, such as `GET /api/v1/data\account`: the Node server now answers `400 Bad Request` where it used to route the request as `/api/v1/data/account`. Browsers and WHATWG-URL clients (`fetch`, undici) already turn a backslash into `/` before sending; other clients, `curl` among them, send it as written and meet this. Send the path with `/`.
  
  The fixed advisories: `hono` GHSA-3gg2-335m-rxc6, GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v, GHSA-4m76-xfj5-7975 and GHSA-h7mg-cq63-vhpq (fixed in 4.13.16); `@hono/node-server` GHSA-jpvv-r467-5p4w and GHSA-qv5m-9pm6-hqp3 (fixed in 2.1.6). The declared ranges move so that a downstream install, which never sees this workspace's overrides, lands on the fixed releases too. The `@objectstack/hono` peer range on `hono` stays `^4.12.8`.
- 8f9eb3d: feat(metadata-protocol, spec): a package publish whose runtime registry refused an object answers `published_unregistered` and names the object, instead of `published`
  
  Clause-②: yes (widening) — `PublishPackageDraftsResponseSchema.outcome` gains the value `published_unregistered`, and the response gains the optional member `unregistered[]`. Every other answer is byte-identical: a publish the registry takes whole still answers `published` with `success: true` and no `unregistered` key.
  Metadata-protocol: semantic
  
  The authorable-surface shard gains `api/PublishPackageDraftsResponse:unregistered`, and the same server event answers `outcome` / `success` differently; ADR-0087 entry `18.publish-drafts-outcome-published-unregistered`.
  
  **What answers differently.** `POST /api/v1/packages/:id/publish-drafts` (and the protocol's `publishPackageDrafts`, and `client.packages.publishDrafts()`) used to answer `outcome: 'published'` and `success: true` when the runtime registry refused one of the objects it had just made live. The object carried the `object-registry-refused` warning on its `published[]` element, but a caller that read `success` or `outcome` saw a clean publish, and a seed load or data read right after it answered `OBJECT_NOT_FOUND`. The same publish now answers:
  
  - `outcome: 'published_unregistered'` and `success: false` (`success` is still exactly `outcome === 'published'`);
  - `unregistered: [{ type: 'object', name, rule: 'object-registry-refused' }]`, one entry per refused object, in publish order;
  - everything else as before: the drafts landed and stay live, so every object is still in `published[]` (the refused one still carries its warning), `failed[]` is empty, and the commit, seeds, probes and receipts are as they were.
  
  **What to do.** Handle the new value wherever you branch on the batch publish answer. Do not treat it as "nothing landed": the metadata is live. Do not seed or read an object `unregistered[]` names until it is registered: publish it again, which re-runs the registration, or restart, which registers every stored object.
  
  **The console.** Studio's publish, the package sheet, Home's *Publish all* and the AI chat card read `published_unregistered` as they read the `published` answer the server gave for this before: the refused object's warning reaches the author through the client, and none of them reports the publish as failed.
  
  **Unchanged on purpose.** The REST door's app visibility flip (ADR-0045 §3) still runs after this outcome, as it ran after the `published` answer this used to be. The single-item doors (`publishMetaItem`, a publish-mode save) still answer success with the warning on their `advisories`.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [a1604ce]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @objectstack/core@18.5.0

## 18.4.0

### Patch Changes

- c17719d: feat(rest)!: the metadata list reads several items by name in one request (`?names=a,b,c`), and refuses a query parameter it does not read
  
  Clause-②: yes (narrowing) — `GET /api/v1/meta/:type` (and its environment-scoped twin, on both the REST server and the runtime dispatcher) declares its closed query-parameter set, `package`, `preview`, `object`, `include`, `id`, `names` and `locale`, and refuses any other name with `400 VALIDATION_ERROR`, where it ignored it and answered the whole list with `200`. The widening half: `?names=a,b,c` narrows every type's list but `package`'s to the items of those names, `@objectstack/client`'s `meta.getItems(type, { names })` sends it, and `@objectstack/rest` exports three new names, the list's query decision that both transports ask: `META_LIST_QUERY_PARAMS`, `metaListQueryRefusal` and `metaListNames`. Ruling 6580261740 assigns both halves to this one server change.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: `GetMetaItemsRequestSchema.names` was already declared, and only its description loses the planned marker. What moves is the list route's answer to a query-string name it never read, and nothing at rest records that answer, so there is nothing for a migration to rewrite. -->
  
  **The batch by-names read.** `GET /api/v1/meta/:type?names=a,b,c` answers only the items of those names, among the items the list would answer without it, on every metadata type except `package`, whose items are keyed by id and carry no `name`: the `package` list refuses `?names=` with `400 VALIDATION_ERROR`. One comma-separated value, as the data routes spell `fields`; each name is trimmed and repeats count once. A name that matches no item is simply absent from the answer (no `404`). The names are handed to the store read (`GetMetaItemsRequest.names`), so `@objectstack/metadata-protocol`'s `getMetaItems` filters before it computes locks, governance and diagnostics, and the list's per-caller gate, object field mask and translation run on the named items only. A value that names no item (`?names=`, `?names=,`) is refused with `400 VALIDATION_ERROR` rather than read as every item; leave the key out to list every item. A repeated `?names=` is refused like the list's other single-valued parameters. Before, `?names=` was ignored, so a client that needed several objects paid one by-name request for each.
  
  **BREAKING** accept-set narrowing at the metadata list (`@objectstack/rest`, `@objectstack/runtime`): a query parameter the list does not read is refused instead of ignored.
  
  - **Before.** `GET /meta/object?name=account`, `?ids=a,b` or `?filter=x` answered `200` with every object, which reads the same as a filter that matched everything.
  - **Now.** A name outside `package`, `preview`, `object`, `include`, `id`, `names`, `locale` is refused with `400` and the nested `{ "error": { "code": "VALIDATION_ERROR", "message" } }` body; the message names the parameter and lists the supported ones, and nothing is read. A bracketed `?package[]=`, and `?id[]=` on the app list or `?object[]=` on the view list, keep their own located refusal; any other bracketed key (`?names[]=`) is refused as a name the list does not read.
  - **Who moves.** The Console and the client SDK send only declared names. A script that sends another name gets the 400.
  
  **The remedy.** Drop the parameter, or spell it as one of the supported names: `?names=a,b` for several items by name, `?id=APP` for one app, `?object=OBJECT` for one object's views, `?package=ID` for one package.
- 2046d21: feat(objectql,rest)!: a new assignment to a banned user is refused, and a banned user's records can be counted and handed over in bulk (#30205)
  
  Clause-②: yes (narrowing) — the published `FieldErrorCode` enum gains the member `reference_user_banned`. A non-system create or update that sets a user field (the owner field, a `user` field, or a `lookup` to `sys_user`) to a user whose ban is in force is refused `400 VALIDATION_FAILED` with that field code, a write that answered `201` / `200` before. A value the row already stores is not judged, so a record that already holds the banned user stays editable. The two new routes and SDK methods are additions.
  Metadata-protocol: none
  Skills-docs: no move in `skills/**`, which teaches no user-assignment verdict; `content/docs/permissions/administrator-guide.mdx` gains "Handing over a banned user's work" and its offboarding quick path points at it.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authorable schema is added, removed, renamed or re-shaped. What moves is the answer a data write gets when it names a banned user, and a record that already holds one is not judged, so nothing at rest needs rewriting. The new field code is a member of the response vocabulary FieldErrorCode, not of anything an author writes. -->
  
  **BREAKING** accept-set narrowing at every data write door (`POST` / `PATCH /api/v1/data/OBJECT`, batch, import, and a flow's elevated record write, which keeps the reference check): banning a user signs them out, but the records they own and are assigned stay where they were, and new work could still be handed to them.
  
  - **Before.** The Console's person picker hid a banned user, but `POST /api/v1/data/OBJECT` with `assignee` set to that user answered `201`, so new work landed on someone who cannot sign in.
  - **Now.** The write-time reference check also asks whether a referenced user's ban is in force (`banned` is true and `ban_expires` is empty or still ahead) and refuses such a value with `reference_user_banned`, beside `reference_not_found`. It is read the way the existence probe reads, so a caller who cannot read the user object is refused the same way. A ban whose expiry has passed is not in force.
  - **Unchanged.** A value every row of the write already stores (an edit form carries the whole record back), a system write the reference check already exempts (seed, install, restore), and a missing user (still `reference_not_found`).
  - **New: the count.** `GET /api/v1/security/users/ID/assigned-work` (`client.security.assignedWork.count`) answers, per object and user field, how many records hold the user, counted under the caller's own context. Platform tables (`sys_*`), `managedBy` objects and `readonly` / `system` fields such as `created_by` are not counted; objects the caller cannot read are listed in `unreadable`; at most 200 fields are counted (`truncated`).
  - **New: the hand-over.** `POST /api/v1/security/users/ID/assigned-work/transfer` (`client.security.assignedWork.transfer`) with `{ toUserId, objects? }` moves up to 500 records per call to an active user, each as an ordinary update under the caller's context, and answers per field what moved and what failed, plus how many remain. A banned, unknown or identical `toUserId` is refused before any write. Multi-valued user fields are counted but not transferred. Neither route touches the ban.
  - **`@objectstack/spec`.** `FieldErrorCode` gains `reference_user_banned`, with its message in `en`, `zh-CN`, `ja-JP` and `es-ES`.
  
  **For a caller.** A write that names a banned user in a user field names an active one instead; the refusal names the field and the user. No stored metadata or row changes, so there is nothing for `objectstack migrate meta` to rewrite. An integration that reassigns work after a ban can call the transfer route and repeat it while `remaining` is above 0.
- d4a8439: feat(rest): the recycle bin has REST doors: list an object's entries, restore one, purge one, and empty the object's bin; a delete answer names the entry to undo
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: follow-up #30847
  
  The recycle bin (ADR-0148) is now reachable over HTTP, one object at a time, under the data surface:
  
  - **`GET /api/v1/data/:object/recycle-bin`** lists the object's entries, newest first (`limit` 1 to 200, default 50; `offset`). It is the recycle-bin manager's: a caller without `manageRecycleBin` on the object is refused `403`. Each entry's rows carry only the fields the caller may see on their object; a field the caller sees masked is left out.
  - **`POST /api/v1/data/:object/recycle-bin/:entryId/restore`** writes one entry back. A member restores the entries they deleted (`allowRestoreOwnDeleted`); another member's entry needs `manageRecycleBin`. The four `409` refusals carry the entry, row and parent they name, so a client can restore a parent entry first.
  - **`DELETE /api/v1/data/:object/recycle-bin/:entryId`** purges one entry, and **`DELETE /api/v1/data/:object/recycle-bin`** empties the object's bin. Both need `manageRecycleBin`.
  
  An entry addressed under an object it does not belong to answers `404`. Each door refuses an unknown or repeated query parameter `400`. An object whose API exposure withholds `delete` withholds the four doors too (`405`): the API derivation now derives `restore` and `purge` from `delete`.
  
  `DELETE /api/v1/data/:object/:id` answers `recycleBinEntryId` (optional on `DeleteDataResponseSchema`) when the delete wrote a recycle-bin entry, so a client can offer an undo. The engine's by-id `delete` tells an `onRecycleBinEntry` callback (`RecycleBinDeleteObservability`, exported by `@objectstack/objectql` beside `EngineDeleteOptions`, as update's `WriteObservabilityOptions` are) the entry it wrote, once the driver reports the row removed.
  
  The engine gains `ObjectQL.listRecycleBin(object, { context, limit, offset })`, refused unless the caller manages the object's bin (fail closed when no permission resolver answers), and `restore` / `purge` take an optional `object` that an entry must belong to. `@objectstack/client` gains `client.recycleBin.list / restore / purge / empty`, and `DeleteDataResult` gains `recycleBinEntryId`.
- 0cba0ce: feat(rest, client): a tenant-admin REST door for the record-currency code backfill
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An organization admin with no shell on the deployment can now run the record-currency code backfill (`os migrate record-currency-codes`) over HTTP: `POST /api/v1/meta/_migrate-record-currency-codes` with `{ object, field, code, apply? }`, or `client.meta.migrateRecordCurrencyCodes(...)` from the SDK.
  
  - It fills the codeless rows of **the caller's current organization only**. There is no environment-wide form, and the body takes no organization: `organizationId`, `allOrganizations` or any other key outside the four is refused with `VALIDATION_ERROR` / 400. A request with no current organization is refused `403 FORBIDDEN`.
  - It requires `setup.write` in that organization (`403 FORBIDDEN` otherwise), and it is mounted behind `metadata.endpoints.maintenance` with the other maintenance routes.
  - Preview unless `apply` is `true`. The answer is the report the CLI prints under `--json`, and the code, field and object refusals are the CLI's.
  - The SDK method answers `unknown`: the report's named type lives in `@objectstack/objectql`.
  - The 409 `destructive_change` finding `currency_mode_to_record` now names this route beside the CLI command.
  - `@objectstack/objectql` now exports `RecordCurrencyBackfillOrganization` and `RecordCurrencyBackfillOrganizationsRefusal` from its entry.
  - A backfill walk stopped by `--max-records` no longer prints "nothing to backfill" for rows it did not examine. It says the walk is incomplete, and an unscoped run says its organization check saw only the rows examined.
  - A backfill row whose write a sandboxed hook refused now reports the hook's own sentence, not the `hook '<name>' threw:` debug wrapper, and a crashed hook's row reports the write doors' withheld fault sentence. The operator's log line keeps the whole text.
- 6bd00d2: feat(client): `client.oauth.authorizedClients.list()` and `.listForUser(userId)` read the AI assistants a person has authorized and when each was last used
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `list()` calls `GET /api/v1/auth/authorized-clients` with no parameter: the caller's own grants. `listForUser(userId)` calls `GET /api/v1/auth/admin/authorized-clients?userId=...` and is answered for a platform administrator only. Both unwrap the `{ success, data }` envelope to the new exported `AuthorizedClientsList` type, `{ clients: AuthorizedClient[]; truncated: boolean }`. `AuthorizedClient.lastUsedAt` is an hour start, `null` when no use has been recorded. A refusal throws, as every other method does. Nothing existing changes.
- e11a575: feat(auth): withdraw an authorized AI assistant, for the person themself and for a platform administrator
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Two new routes beside the authorized-clients reads, each keyed by the consent `id` those reads answer on every row:
  
  - `POST /api/v1/auth/authorized-clients/withdraw` with `{ "id": "…" }` withdraws one of the signed-in person's own authorized assistants. Only that person's grant is withdrawn: an id that names someone else's grant answers `404 RESOURCE_NOT_FOUND`, byte for byte the same as an id that names nothing, and leaves it in place.
  - `POST /api/v1/auth/admin/authorized-clients/withdraw` with `{ "userId": "…", "id": "…" }` does the same for a person a platform administrator manages, behind the same gate as `GET /api/v1/auth/admin/authorized-clients`: anyone else is refused once (`401` anonymous, `403 PERMISSION_DENIED` otherwise), whoever the body names and whether or not the person or the grant exists.
  
  A withdraw revokes the grant the way `/oauth2/revoke` does: the consent row, then the client's refresh tokens. The assistant's token is refused on its next MCP call, and it must be authorized again to reconnect. Both routes take a closed body (an unknown key, or a missing or empty value, is `400 VALIDATION_ERROR`) and no query parameter, and answer `{ success: true, data: { id } }` with `Cache-Control: no-store`.
  
  `@objectstack/client` adds `oauth.authorizedClients.withdraw(id)` and `oauth.authorizedClients.withdrawForUser(userId, id)`, both answering `AuthorizedClientWithdrawal` (`{ id }`).
  
  better-auth's own `POST /api/v1/auth/oauth2/delete-consent` is unchanged and stays outside the SDK: it answers an unknown id and another person's id differently, and leaves the refresh tokens behind. Use the new routes instead.
- e735425: feat(security): read one user's effective permission sets, each with where it comes from
  
  Clause-②: yes
  Metadata-protocol: none
  
  A user page could list only the permission sets stored as that user's own grant rows. Sets that arrive through the `everyone` default binding or through a held position were never rows, so a user who holds plenty of access through defaults and positions showed none. Now one read lists them all, each with its origins.
  
  - **`GET /api/v1/security/users/:id/effective-access`** (`@objectstack/rest`, beside `security/explain`) answers the spec's `EffectiveAccess`: the user, the organization it was resolved in, the positions held there, and the permission sets in force, each listed once with every origin it arrives through (`direct`, `position` with the position's name, `default`, or `derived` with its standing). It takes no query parameter: one is refused `400 VALIDATION_ERROR` naming it. A deployment whose security service does not serve the read answers `501`.
  - **Who may read whom is explain's caller gate**, now one function both reads call (`mayDescribeAnotherUser` in `@objectstack/plugin-security`): your own access always; someone else's with `manage_users`, as the organization administrator of an organization they belong to, or with a delegated `adminScope` covering them. An id no user has is refused with the same `403 PERMISSION_DENIED`, word for word, as a user you may not manage, for every caller. This is where the read differs from `security/explain`, which answers an admitted caller `404` for an unknown id.
  - **`ISecurityService.describeEffectiveAccess`** is served by `@objectstack/plugin-security`. The origins come from the resolver itself: `resolveUserAuthzGrants` (`@objectstack/core`) takes a new `withPermissionOrigins` option and returns `permissionOrigins`, recorded where each name is derived. Asking for it is a fresh resolution, like explain's. A resolution that does not ask returns the same envelope as before, from the same reads.
  - **`client.security.describeEffectiveAccess(userId)`** (`@objectstack/client`) returns `EffectiveAccess`.
- 0c0ede0: fix(client): `subscribeData` delivers `data.record.restored`, reading its event types from the spec
  
  Clause-②: yes (widening) — `RealtimeAPI.subscribeData` now delivers every per-record event type the spec's `DataEventType` declares, which adds `data.record.restored` (a row restored from the recycle bin) to the created / updated / deleted it delivered before. `subscribeBulkData` reads `BulkDataEventType` the same way; its two types are unchanged.
  Metadata-protocol: none
  
  `subscribeData` asked for a hand-written list of created / updated / deleted, so when `data.record.restored` joined `DataEventType` the subscription filtered it out, and a subscriber's live list never saw a restored row come back. Both data subscriptions now take their event types from the spec enums (`DataEventType.options`, `BulkDataEventType.options`), so a type the spec adds later reaches subscribers without a client edit. A callback that switches on `event.type` will now also see `data.record.restored`, whose payload carries the restored row in `after`.
- 22ee4c4: fix(rest)!: `GET /api/v1/meta/_drafts` scopes by `?package=`, like every other metadata read, and refuses a query parameter it does not read
  
  Clause-②: yes (narrowing) — `GET /api/v1/meta/_drafts` (on the REST server and the runtime dispatcher) declares its closed query-parameter set, `package` and `type`, and refuses any other name, the retired `packageId` among them, with `400 VALIDATION_ERROR`, where it ignored it and answered the drafts of every package with `200`. The widening half: `@objectstack/rest` exports two new names, the door's query decision that both transports ask: `META_DRAFTS_QUERY_PARAMS` and `metaDraftsQueryRefusal`.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: the protocol's ListDraftsRequest keeps its packageId field, and the SDK options keep their names. What moves is the drafts route's query-string spelling, and nothing at rest records it, so there is nothing for a migration to rewrite. -->
  
  **The package filter.** `GET /api/v1/meta/_drafts?package=ID` lists only that package's pending drafts. It reads the value the way `GET /meta/:type` and `GET /meta/diagnostics` read it: `?package=all` lists every package, and a package that is neither installed nor bound to a pending draft is refused with `400 INVALID_REQUEST`. Before, the door read only `?packageId=`, so `?package=ID` was dropped and every package's drafts came back with `200`.
  
  **BREAKING** accept-set narrowing at the drafts list (`@objectstack/rest`, `@objectstack/runtime`): a query parameter the door does not read is refused instead of ignored, and `?packageId=` is retired.
  
  - **Before.** `GET /meta/_drafts?packageId=ID` narrowed to one package. `?package=ID`, `?typ=view` or any other name was ignored, and the drafts of every package (or every type) came back with `200`.
  - **Now.** Only `package` and `type` are read. Any other name, `packageId` included, is refused with `400` and the nested `{ "error": { "code": "VALIDATION_ERROR", "message" } }` body, whose message names the parameter and lists the supported ones; nothing is read. A bracketed `?package[]=` or `?type[]=` keeps its own located refusal.
  - **Who moves.** `@objectstack/client`'s `meta.listDrafts({ packageId })` and `@object-ui/data-objectstack`'s `MetadataClient.listDrafts({ packageId })` keep their option name and now send `?package=`, as does the Console. A script that sends `?packageId=` gets the 400.
  
  **The remedy.** FROM `GET /api/v1/meta/_drafts?packageId=ID` TO `GET /api/v1/meta/_drafts?package=ID`. Upgrade `@objectstack/client` and `@object-ui/data-objectstack` together with the server.
- f9eaba2: feat(client): `automation.*`, `actions.invoke` and `meta.getItem` take an optional `namespace` and send the qualified address (ADR-0150 D5)
  
  Clause-②: yes (widening) — the by-name calls of `@objectstack/client` gain an optional `namespace` (the holding package's manifest `namespace`, or `'_env'` for an item authored in the environment) and build the qualified path the server's doors already read: `/automation/:ns/:name[/…]`, `/automation/trigger/:ns/:name`, `/actions/:ns/:object/:action` and `/meta/:type/:ns/:name`. The package entry exports the `QualifiedAddressOptions` and `ActionInvokeResult` types. Without a namespace every call sends exactly the request it sent before.
  Metadata-protocol: none
  
  **Addressing an item by its package.** When two installed packages ship a flow, an action or a metadata item under the same name, the bare call is refused by the server, and these calls can now name the package that holds it:
  
  - `automation.trigger`, `get`, `update`, `delete`, `toggle`, `clone`, `runs.get`, `getFlow`, `execute`, `getRun`, `resume` and `getScreen` take a trailing `{ namespace }`; `runs.list` and `listRuns` take `namespace` beside `limit`.
  - `actions.invoke` and `actions.invokeGlobal` take `namespace` beside `recordId` and `params`.
  - `meta.getItem` takes `namespace` beside `packageId`.
  - The twins on `client.environment(id)` (`meta.getItem`, `automation.getFlow`, `execute`, `listRuns`, `getRun`, `resume`, `getScreen`) take the same.
  
  **A `409` keeps its candidates.** The server picks no holder: a name it cannot resolve to one item is answered `409 RESOURCE_CONFLICT`. The `automation.*` and `meta.getItem` calls reject with it, and the error's `details.candidates` lists every holder (`{ kind: 'package', packageId }`). `actions.invoke` and `invokeGlobal`, which return their failures instead of throwing, now carry those candidates on the result as `candidates`.
  
  **Addresses with no qualified path are refused before sending.** The server reads the segment after each door in a fixed order (the door's literals, then `_env`, then an installed namespace, else the bare address), so some pairs would be read as another request: a namespace outside the package-namespace grammar, a namespace that spells a door literal (`trigger` on `/automation`, `global` on `/actions`), a flow named like a flow sub-resource (`runs`, `toggle`, `clone`, `trigger`) under a package namespace, a flow named like a door literal under any namespace, and a metadata item named like a `/meta` sub-resource (`history`, `tree`, …). Each is refused with `code: 'VALIDATION_ERROR'` and `httpStatus: 400` (on `actions.*`, as `success: false`) and nothing is sent. Call such a flow bare, and read such a metadata item with `packageId`.
  
  `meta.getHistory`, `getReferences`, `getAudit` and `diffItem` take no `namespace`: their server routes read no package.
- 732def5: docs(client, cli): `environments.activate` and `os environments switch` no longer say the server writes the session's active environment
  
  Clause-②: no
  Metadata-protocol: none
  
  The control plane's `POST /api/v1/cloud/environments/:id/activate` reads the environment, confirms the caller is a member of it and writes no server state (it answers `sessionUpdated: false`). The SDK's `environments.activate` jsdoc, the environments endpoint list, the comments of `os environments switch` and `os environments create`, and the `--remote` flag description of `os environments switch` all said it updated the server-side session. They now say what happens: the call confirms access, and the active environment lives only in the CLI's local credentials (`~/.objectstack/credentials.json`, and `~/.objectstack/cloud.json` where that control plane is the one recorded there). `os environments switch --no-remote` now prints `(local only — /activate was not called)` in place of `(local only — server session unchanged)`. No behaviour changes.
- eefda1a: feat(rest, client): `POST /analytics/dataset/query/batch` answers several dataset queries in one request, each judged by the single dataset door as the same caller (#32200)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: none in this change — `content/docs/data-modeling/analytics.mdx` ("How it runs") gains the batch paragraph; no page under `skills/**` documents the dataset query door.
  
  A dashboard render used to send one `POST /analytics/dataset/query` per widget (18 on Chart Gallery). The new batch door takes `{ queries: [...] }` (the contract `DatasetQueryBatchRequest` from `@objectstack/spec/api`, at most 50) and answers `{ success: true, data: { results } }`, one entry per query in request order: `{ data }` for an answered query, `{ status, error }` for a refused one, the refusal mapped into the house error envelope. One refused query never fails the others.
  
  - Each query is judged by the single door's own judgment, now one shared function: the same body checks, the same dataset resolution by package (a name two packages hold answers that query's `409 RESOURCE_CONFLICT` naming both), the same per-caller draft admission and the same error classification. `?package=` and `?preview=draft` on the batch URL apply to every query; a repeated one refuses the batch.
  - A malformed batch is refused whole with `400 VALIDATION_FAILED` and nothing runs. A refusal that depends on no query (not authenticated, no analytics service) answers the whole request with the single door's status, in the house error envelope.
  - Queries run at most six at a time; the answer's order does not depend on it.
  - `@objectstack/client` adds `client.analytics.queryDatasetBatch(queries)`, typed with the single door's body (`DatasetQueryBody`, now exported and also the parameter type of `queryDataset`). It resolves to `{ results }` and throws when the whole batch is refused.
  
  The single dataset door's answers do not change: every arm was measured byte for byte before and after the move.
- 3191e00: fix(runtime, rest): the `/meta` door's `409 RESOURCE_CONFLICT` carries `details.candidates`, as `/automation` and `/actions` do (ADR-0150 D5)
  
  Clause-②: yes (widening) — an additive `details.candidates` member on an existing refusal; no answer that succeeds changes, and the message is the one it was.
  Metadata-protocol: none
  
  When a by-name metadata read names no one item (a bare name two packages hold, `?package=` of a package that holds none of it while another does, `/meta/:type/:ns/:name` under such a namespace or a shareable namespace both owners hold, `/meta/:type/_env/:name` for a name only packages hold), the `409 RESOURCE_CONFLICT` now lists every holder as `details.candidates`: the `PackageScopedHolder` list (`{ kind: 'package', packageId }`, `{ kind: 'environment' }`, `{ kind: 'platform' }`) the `/automation` and `/actions` doors already answer. Both transports answer it: the runtime dispatcher's `/meta` domain in its nested envelope (`error.details.candidates`), and `RestServer` beside its flat body's `error` and `code` (`details.candidates`). Before, the holders were named in the message only.
  
  `client.meta.getItem` rejects with them on `err.details.candidates`, so a console or an integration can retry with the holder it means instead of parsing the sentence. The holders are the ones the message already named; a caller the type-level read admission refuses is still answered `403` before any address is read.
- 36f0c6a: docs(client): the `automation.trigger` / `execute` docblocks no longer promise `422 FLOW_NO_START_NODE` for a stored flow with no `start` node. Registration refuses such a flow (`400 VALIDATION_FAILED` at the save), a stored one is never armed, and its trigger answers `404` (#32288)
- 3c1b8c7: feat(metadata-protocol, rest, runtime, client)!: the dataset query doors (single and batch) and `/meta/dataset` take the reader's package (`?callerPackage=`) and resolve the name by ADR-0150 D3
  
  Clause-②: yes (narrowing) — `POST /api/v1/analytics/dataset/query?callerPackage=PACKAGE_ID` and `POST /api/v1/analytics/dataset/query/batch?callerPackage=PACKAGE_ID` accepted the parameter and ignored it (`200`, the bare read's dataset); each now resolves the name from that package and answers `409 RESOURCE_CONFLICT` when the name is ambiguous in the package's closure or held only outside it (on the batch, as that query's entry), and `400 VALIDATION_ERROR` beside `?package=`, when blank, `all`, not a string or repeated (on the batch, for the whole request). First-party senders of `?callerPackage=` before this change: 0 on either door, repo-wide with `ui/` included. The widening half: `GET /api/v1/meta/dataset/:name?callerPackage=` (both transports), which refused the name with `400` as a parameter it does not read, now resolves by the same rule, and `@objectstack/client`'s `analytics.queryDataset(payload, { callerPackage })`, `analytics.queryDatasetBatch(queries, { callerPackage })` and `meta.getItem(type, name, { callerPackage })` send it.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any schema, stored row or registered node type is added, removed or re-shaped: what moves is which saved dataset a by-name read answers when the request names the reader's package, and nothing at rest records that answer, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  Skills-docs: none — `skills/**` teaches neither the dataset query door nor `?callerPackage=`; its one `?package=` passage is about reading an installed package's overrides, which this change does not touch. `content/docs/data-modeling/analytics.mdx` gains the paragraph that teaches the new parameter beside `?package=`.
  
  **The caller arm.** `?package=ID` names the package that HOLDS the dataset: it is an exact qualifier, and it refuses a name that package does not hold. `?callerPackage=ID` names the package that READS it, and the server resolves the name for that reader the way a package's own metadata resolves a bare dataset name (ADR-0150 D3): the reader's own dataset first, then the one holder among the packages the reader declares in `dependencies` (transitively) plus `sys`, then a refusal. Two holders in the closure answer `409 RESOURCE_CONFLICT` naming both (`ambiguous-in-closure`); a holder outside the closure, or a dataset only the environment authored, answers `409 RESOURCE_CONFLICT` naming it (`outside-closure`). The resolved holder is then read exactly as `?package=HOLDER` reads it, so admission, the dataset parse and every answer after resolution are the qualified read's. A reader that is not an installed package gets the answer `?package=` gives for that id (`409` naming the holders, `404` when nothing holds the name) and never falls back to the bare read; `all`, which `?package=` reads as naming no package, is refused. The parameter is read only from the query string, never from a header or the session.
  
  The arm is refused, `400 VALIDATION_ERROR` naming both parameters, when it is sent with `?package=`, on the qualified path `/meta/dataset/NAMESPACE/:name`, on any `/meta` type other than `dataset` (also beside `?layers=` and `?member=`), with a blank, `all` or non-string value, or more than once. A well-formed arm beside an inline `dataset` body on the query doors is not read, as `?package=` is not; a malformed one is refused, inline body or not.
  
  On the batch door the arm is read once, from the batch URL, for every query: a malformed arm refuses the whole batch before any query runs, and each query's name resolves from the package on its own, so a name that cannot be resolved is that query's `409` or `404` entry and never fails the others.
  
  **BREAKING** accept-set narrowing at `POST /api/v1/analytics/dataset/query` and `POST /api/v1/analytics/dataset/query/batch` (`@objectstack/rest`):
  
  - **Before.** `?callerPackage=` was not read on either door: each answered `200` with the dataset the bare `datasetName` resolves to, whatever the value (on the batch, for every query).
  - **Now.**
    1. The name resolves from that package. A name ambiguous in, or held only outside, the package's closure is `409 RESOURCE_CONFLICT` (on the batch, that query's entry). A name the package itself holds, or the one holder in its closure holds, is answered as `?package=HOLDER` answers it.
    2. `?callerPackage=` beside `?package=`, blank, `all`, repeated, or not a string (`?callerPackage[x]=`) is `400 VALIDATION_ERROR`, and nothing runs (on the batch, the whole request).
    3. A package id that is not installed gets the `?package=` answer for that id: `409` naming the holders, `404` when nothing holds the name.
    4. A deployment whose composed metadata protocol has a by-name read (`getMetaItem`) but no caller resolution (`resolveCallerPackageAddress`), or whose engine registry lacks the package-scoped reads the exact qualifier judges with, answers a `datasetName` sent with the arm `503 SERVICE_UNAVAILABLE` (on the batch, that query's entry), and runs nothing, where it answered `200` with the bare read. `@objectstack/metadata-protocol`'s protocol on an ObjectQL engine has both.
  - **Who moves.** Nothing first-party sent the parameter to either door. A script that sent it and relied on the bare read gets the reader's resolution. **Corrected by #32929:** once the console sends it (`32311-dataset-caller-package-ui`), one first-party app is refused — HotCRM's CRM Overview dashboard, in its app package `app.objectstack.hotcrm`, binds the dataset `product_metrics` that its module package `app.objectstack.hotcrm.revenue` holds; the module depends on the app, not the app on the module, so once the console sends the reader's package the tile answers `409 RESOURCE_CONFLICT` (`outside-closure`) where it drew on 18.3.0, and declaring the module from the app would be a dependency cycle the kernel refuses at boot. HotCRM fixes it in its own release, by moving the dashboard into the module or the dataset into the app package; the HotCRM lane chooses (#32929). Other first-party apps outside this repository: not measured.
  
  **The remedy.** Drop `?callerPackage=` for the bare read, send `?package=HOLDER` to read one holder's dataset, or add the holder to the reading package's `dependencies`.
- bb47215: fix(plugin-auth)!: an account with an enrolled second factor is signed in by no one-time code or sign-in link alone
  
  Clause-②: no (narrowing) — the one-time-code and link doors (`/phone-number/verify`, `/magic-link/verify`, and `/verify-email` when it signs the user in) answer an account with an enrolled second factor with the two-factor challenge password sign-in gives, and issue its session only after the second factor. No request, response or metadata shape is added, removed or re-shaped; an account with no enrolled factor signs in at these doors exactly as before.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes. What moves is which answer an enrolled account gets at three sign-in doors, the existing two-factor challenge, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** sign-in narrowing at the one-time-code and link doors (`@objectstack/plugin-auth`): a code or link door asks an enrolled account for its second factor, as password sign-in does.
  
  - **Now.** For an account with an enrolled second factor, `POST /phone-number/verify`, `GET /magic-link/verify` and `GET /verify-email` (with `emailVerification.autoSignInAfterVerification`) answer `{ "twoFactorRedirect": true, "twoFactorMethods": [...] }` with the pending two-factor cookie and no session, as `POST /sign-in/email` does; on the link doors' `callbackURL` redirect lane no session is issued either. The session is issued by `/two-factor/verify-totp`, `/two-factor/verify-otp` or `/two-factor/verify-backup-code`, and a valid trust-device cookie skips the challenge as it does at password sign-in. A call that issues no new session is unchanged: `/phone-number/verify` with `disableSession: true` or `updatePhoneNumber: true`, and `/verify-email` for a caller already holding the session it answers with.
  - **Who moves.** A client of a code or link door that signs in an account with an enrolled second factor: it now completes the two-factor challenge (read `twoFactorRedirect`, then verify the second factor) before it holds a session. Accounts with no enrolled factor, and deployments with two-factor off, change nothing.
  
  `@objectstack/client`: the `AuthEmailVerificationResult.status` documentation now says a `/verify-email` request that would sign in an enrolled account answers the two-factor challenge instead of the receipt; no type changes.
  
  **Fails closed on vendor drift.** Building the auth instance throws when the installed two-factor plugin no longer exposes the password sign-in challenge these doors reuse, rather than starting with the doors open to a code or link alone.
- f127b04: fix(plugin-auth)!: under invite_only, a self-serve sign-up is admitted only by the invitation it presents
  
  Clause-②: yes (narrowing) — under the `invite_only` audience posture an email-and-password sign-up for an invited address is admitted only when it presents that invitation's id as `invitationId`, and the address alone is refused `SELF_REGISTRATION_CLOSED`; a social OAuth creation is admitted by an invitation only when its identity provider verified the address. The sign-up request widens: `RegisterRequestSchema` and `RegisterRequest` gain `invitationId`, `SignUpData`, `RegisterForm` and the auth context's `signUp` gain it, and `os register` gains `--invitation`.
  Metadata-protocol: added — RegisterRequest gains the optional invitationId key (packages/spec/authorable-surface/api.json)
  
  <!-- adr-0087: not-required (no-migration-prescription) No key is removed, renamed or re-shaped and no stored row is rewritten: RegisterRequest gains an optional key, and a sign-up under invite_only that does not present its invitation is refused with the posture's existing code and message. -->
  
  **BREAKING** accept-set narrowing at the email-and-password sign-up door (`@objectstack/plugin-auth`), under the `invite_only` audience posture, the default.
  
  A sign-up under `invite_only` presents the invitation it is admitted by: the invitation's id, the last segment of the `/accept-invitation/` link the invitation mail carries, sent in the `/sign-up/email` body as `invitationId` beside `email`, `password` and `name`. The invitation must be pending, unexpired and addressed to that email. Anything else is refused `403 SELF_REGISTRATION_CLOSED` with the same message an uninvited sign-up gets, and nothing is written.
  
  **Upgrading.** A client that signs an invitee up sends `invitationId` beside the `email`, `password` and `name` it already sends. The one-line fix: send the id the invitation link carries as `invitationId`.
  
  **Who moves.** Nothing in this repository: the Console, the SDK, the CLI, the `@objectstack/verify` harness and the test fixtures all present the id; a client outside it that signs invitees up under `invite_only`, such as a custom front-end or a script, sends the accept link's last path segment as `invitationId`.
  
  **Operators.** Deploy the Console bundle together with the server; on a deployment with no mail transport, hand the invitee the link with the invitation's **Copy Invite Link** action; give an out-of-band recovery invitation row an `id` of your own, which the sign-up sends; and review accounts created before the upgrade that are unverified and hold or accepted an invitation.
  
  - **Unchanged:** the first account of a new deployment, and the operator's own provisioning (admin create, SCIM, the boot command's seed), need no invitation. The `open` and `email_domain` postures match an invitation by address as before. A magic-link or email-OTP creation, whose own flow answers from the mailbox, matches by address; an SSO provider's creation is unchanged.
  - **Social OAuth under `invite_only`:** a creation through a social provider is admitted by an invitation only when the provider verified the address; otherwise it is refused with the same code as an uninvited sign-up.
  - **No mail transport:** hand the invitee the link with the invitation's **Copy Invite Link** action; it carries the id.
  - `@objectstack/spec`: `RegisterRequestSchema` declares the optional `invitationId`.
  - `@objectstack/client`: `auth.register()` sends it through, typed by the widened `RegisterRequest`.
  - `@objectstack/cli`: `os register --invitation ID`.
  - `@objectstack/verify`: the harness's `signUp` presents the invitation it seeds.
  - `@object-ui/auth`: `SignUpData.invitationId`, `RegisterForm`'s `invitationId` prop and the sixth argument of the context's `signUp` send it.
  - `@object-ui/console`: `/register` opened from an invitation link sends that link's id with the sign-up; so does `@object-ui/app-shell`'s `DefaultRegisterPage`, whose package now also exports `invitationIdOf`.
- Updated dependencies [7d0b47c]
- Updated dependencies [f6a429b]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [771b2db]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [25fea77]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [f7afab8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [badf24d]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [90457e7]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [59630d9]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [3487ccc]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
- Updated dependencies [450bfb6]
- Updated dependencies [5defbfe]
- Updated dependencies [f56354c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5f84ef0]
- Updated dependencies [36a8700]
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [fb94249]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [8fca8f7]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [d9f626b]
- Updated dependencies [1a66fcf]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [f00fb1b]
- Updated dependencies [c655af8]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [9bff554]
- Updated dependencies [1368536]
- Updated dependencies [7aab601]
- Updated dependencies [c419609]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [1e474e3]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [de6d893]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [3c18783]
- Updated dependencies [e336a33]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [d4b14a8]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [5d4f2aa]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f4cd4ec]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [e542831]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0
  - @objectstack/core@18.4.0

## 18.3.0

### Minor Changes

- f9f27a0: feat(client): `data.fieldAccess(object, id)` reads the field projection of one record
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `client.data.fieldAccess(object, id)` calls `GET /data/:object/:id/field-access` and resolves to `GetRecordFieldAccessResponse`: the fields the caller may read, and the fields the write gate admits on an update of that stored row. A field permission whose `when` names only some rows is unlocked on the rows it does not name. A row that is absent or unreadable rejects with the record read's 404.
- 8441a01: feat(rest): `GET /api/v1/meta/app/{appId}/bundle` answers an app's metadata in one request, per caller, with an ETag (#27627)
  
  Clause-②: yes (widening: a new route and its response shape; no existing route, key or answer changes)
  Metadata-protocol: added
  
  A console working inside one app used to read the app, then one `GET /meta/object/{name}` per object it opened, then the views, pages and dashboards those draw, each as its own request. The new route answers them together (`AppMetadataBundleResponseSchema`, `@objectstack/spec/api`):
  
  - **What is in it**: the app with its navigation; every object its navigation reaches (top-level, area and nested entries) and every object with a lookup or master-detail field referencing one of those; the views the navigation names or that bind to a bundled object; the pages the navigation names or that bind to a bundled object; the dashboards the navigation names.
  - **Every member is the item read it replaces, as the same caller**: the app is `GET /meta/app/{appId}`, and each entry is `GET /meta/{type}/{name}`, envelope included. Audience gates, list-view and dashboard permissions, the field-visibility mask, the translation to the request locale and `sortability` apply exactly as they apply to those reads. An item the caller may not read is absent from the bundle. An app the caller may not read refuses the whole request with the app read's own answer.
  - **Cached per caller**: a weak `ETag` over the body served to this caller (the `/meta` reads' shared rule), `Cache-Control: private, no-cache`, `Vary: Accept-Language`, and `If-None-Match` answered `304`. Two callers share a validator only when they are served the same body. A member whose field visibility could not be determined serves the bundle `private, no-store` with no `ETag`.
  - **Server-Timing**: the bundle's metadata reads are timed as a `meta` span beside `db` and `total`, under the existing gate (`OS_SERVER_TIMING=true`, or `X-OS-Debug-Timing: 1` from an admin).
  - The query-parameter set is closed and empty.
  - `@objectstack/client` gains `meta.getAppBundle(appId, { ifNoneMatch })`, conditional in `meta.getCached`'s spelling: it answers `{ notModified: false, data, etag }` on a `200` and `{ notModified: true, etag }` on a `304`, and a `304` is not thrown as a failed request.
  - `meta.getCached` now answers a matching `If-None-Match` / `If-Modified-Since` with `{ notModified: true }` through the same opt-in. Before, the transport threw on the `304` before the method's own `304` branch could run.
- 0027c4a: feat(rest): `POST /api/v1/data/{object}/{id}/page` answers everything a record page asks when it opens, in one request (#27627)
  
  Clause-②: yes (widening: a new route and its request and response shapes; no existing route, key or answer changes)
  Metadata-protocol: added
  
  A record page used to open in two or three stages of requests: the record, the approval list, the access verdicts and each related list's definition first, then the approval lock and one count probe per related list. The new route answers all of it from one request:
  
  - **The request names the parts** (`RecordPageRequestSchema`, `@objectstack/spec/api`): `expand` (the record's lookups to resolve), `related` (each related list the page draws: the child object, its relationship field to this record, an optional declared `filter`, `top` first rows, an optional `sort`), `explain` (`update` / `delete` / `transfer`), `fieldAccess` and `approvals`. The body is strict and the query-parameter set is closed and empty.
  - **Every part is the read it replaces, as the same caller** (`RecordPageResponseSchema`): the record is `GET /data/{object}/{id}`; a related list is `GET /data/{child}` with the parent condition AND the declared filter, and `$count`; `fieldAccess` is `GET /data/{object}/{id}/field-access`; a verdict is `POST /security/explain` with the record id; `approvals` is `GET /approvals/requests` for the record (the pending row enriched as `GET /approvals/requests/{id}`) and the record lock. Object permissions, row-level security, sharing and field-level security therefore apply exactly as they apply to those reads.
  - **A refusal stays where it belongs.** A record the caller cannot read refuses the whole request with the record read's own answer. A part whose read refuses carries that refusal (`{ code, status, message }`) in place of its answer, and the other parts are answered; a related list the caller may not read carries neither a count nor rows.
  - **A related entry must be a relationship to this record**: a lookup or master-detail field of the child that references the page's object, or the request is a located `400` before anything is read.
  - **Server-Timing**: the route's metadata reads are timed as a `meta` span beside `db` and `total`, under the existing gate (`OS_SERVER_TIMING=true`, or `X-OS-Debug-Timing: 1` from an admin).
  - `@objectstack/client` gains `data.recordPage(object, id, request)`.
- 7811c3f: feat(spec): a comment's author is told which @mentioned users will not be notified, and a mention added by editing is notified
  
  Clause-②: yes
  Metadata-protocol: added
  
  The `@mention` recipient gate withholds a notification from a mentioned user who cannot read the comment or its record. Until now it only logged that, so the author believed the person had been told. The comment still saves with every mention; now the requester's own answer says who will not be notified.
  
  - **Spec.** `CreateDataResponseSchema` and `UpdateDataResponseSchema` declare an optional, response-only `withheldMentions`: the ids of the users this write @mentioned whose notification the mention gate withheld. Ids only, never the reason. Only a `sys_comment` write fills it, only on the requester's own answer to that request, and the key is omitted when nobody was withheld. It is not a field of `sys_comment` and is never stored, since a stored member would tell every reader who cannot read the thread. `WriteObservabilityOptions` declares the in-process listener that carries it, `onMentionsWithheld(userIds)`, beside `onFieldsDropped` and `onValidationAdvisory`. Like them it never crosses the wire.
  - **plugin-audit.** The mention writer reports the gate's own verdict to that listener, which it reads off its hook's `ctx.input.options` (the write's own options bag). Readability is not derived a second time, and who the gate admits is unchanged. The writer now also runs on `sys_comment` `afterUpdate`, so a mention added by editing a comment is judged and notified like one written with it. An edit judges only the mentions it added; a mention the comment already carried is not judged or notified again. The editor, who may be a parent-record editor rather than the author, is the actor of an edit's notifications: they are named in the title and never notified themselves. `MentionGateInput` takes an optional `onWithheld(userId)` callback.
  - **metadata-protocol.** `createData` and `updateData` pass the listener and answer the ids as `withheldMentions`. A nested write that a hook or a flow makes inside this one carries its own options, so its verdicts never reach this answer.
  - **client.** `CreateDataResult` and `UpdateDataResult` declare `withheldMentions?: string[]`, mirroring the two schemas.
  - **objectql.** `engine.update` accepts the `onMentionsWithheld` option. The engine never calls it; it carries it to the `after*` hooks with the rest of the caller's bag.
  
  Nothing to do for existing clients: a client that does not read `withheldMentions` sees the same answer as before.
- e26cf9a: feat(spec): a hook can tell the person who saved a record what the save set in motion
  
  Clause-②: yes
  Metadata-protocol: added
  
  A `beforeInsert` / `beforeUpdate` / `afterInsert` / `afterUpdate` hook had no way to tell the person saving what the save started, such as sending a deal for approval. The single-record write answer carried `warnings` (advisory validation-rule hits) and nothing else a save could say. Now a hook can attach one message to the save's answer.
  
  - **Spec.** `CreateDataResponseSchema` and `UpdateDataResponseSchema` declare an optional, response-only `notice`: one author-written message, info severity, separate from `warnings`. When more than one call sets it, the last one wins. The key is omitted when no hook set one, and it is never stored on the record. `WriteObservabilityOptions` declares the in-process listener a hook calls to set it, `onNotice(message)`, beside `onFieldsDropped`, `onValidationAdvisory` and `onMentionsWithheld`. Like them it never crosses the wire.
  - **metadata-protocol.** `createData` and `updateData` pass the listener and answer the last non-empty message as `notice`. A nested write that a hook or a flow makes inside this one carries its own options, so its notice never reaches this answer.
  - **client.** `CreateDataResult` and `UpdateDataResult` declare `notice?: string`, mirroring the two schemas.
  - **objectql.** `engine.update` accepts the `onNotice` option. The engine never calls it; it carries it to the hooks with the rest of the caller's bag.
  
  How a hook sets it: read the write's own options bag off `ctx.input.options` and call the listener when it is there.
  
  ```ts
  const opts = ctx.input.options as WriteObservabilityOptions | undefined;
  opts?.onNotice?.('Sent to your manager for approval');
  ```
  
  A hook whose handler runs as code in the server process (registered with `registerHook`, or a declarative `handler` bound as a function) can call it today. A hook that runs in the sandbox (a `body`, including a `handler` the build lowers into one) cannot yet, and neither can a record-triggered flow: both are follow-up work.
  
  Nothing to do for existing clients: a client that does not read `notice` sees the same answer as before.
- 519089e: feat(runtime): `GET /packages/:id/customizations` answers what this deployment changed on an installed base, in one read
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  ADR-0146 D8 item 4. For an installed base package (HotCRM), one read answers "what did we change on it": the items its paired `<base>.custom` package overrides, the fields, validation rules and indexes that package adds to the base's objects, and the base's items switched off in this deployment, with each list's length. Upgrade reviews, the Studio landing's "n customized, m switched off" line and Studio's "only customizations" filter read it from the server instead of piecing it together in the browser.
  
  - **`@objectstack/spec`**: `GetPackageCustomizationsRequestSchema` and `GetPackageCustomizationsResponseSchema` (with their types) in `@objectstack/spec/api`. The response is strict at every level; its counts are non-negative integers derived from the lists in the same answer.
  - **`@objectstack/runtime`**: the route. Overrides are the pair's active rows that the served-override predicate admits (the one the effective read serves by), so a declaration from any other package and an undeclared pair item are not listed. Extensions are the pair's `extend` contributions to objects the base owns, as declared. Switched-off items are the base's `active: false` activation-ledger rows. The read gate and the 404 wording are `GET /packages/:id`'s; the query set is closed; a `.custom` id is refused `400 VALIDATION_ERROR` naming its base; a base with no pair answers empty lists, and the read never creates the pair. No diff against the base and no `basedOn` verdict: `basedOn` is reported as recorded.
  - **`@objectstack/client`**: `client.packages.customizations(id)`.
  - **`@objectstack/metadata-protocol`**: `listServedOverrides({ packageId })` on the protocol implementation, and the `ServedOverrideEntry` type.
  - **`@objectstack/core`**: `listPackageMetadataActivations(engine, packageId)` reads one package's activation-ledger rows across types through the same read and row parse the per-type store uses; `ObjectStoreMetadataActivationStore.list()` now calls that shared read and answers exactly as before.

### Patch Changes

- 7bb8084: fix(client): `data.find` refuses a `select` that names no field before the request, with the list door's own answer, instead of sending `?select=`
  
  Clause-②: no — the calls refused are exactly the ones the list door already refuses (`400 VALIDATION_ERROR`); the caller gets the same `code`, `httpStatus` and message, only without the round trip. Nothing is widened and no call that was served is refused.
  Metadata-protocol: none
  
  An empty array is truthy, so `client.data.find(object, { select: [] })` (or `{ fields: [] }`) put `?select=` on the wire and came back as a `400 VALIDATION_ERROR` from a door the caller cannot see. Both `ObjectStackClient.data.find` and `environment(id).data.find` now refuse that call, and a `select` whose every member is blank, before any request:
  
  - The error carries `code: 'VALIDATION_ERROR'`, `httpStatus: 400` and the door's sentence (`Query parameter 'select' names no field; …`), so an existing `err.code` branch fires the same way.
  - The parameter is never dropped: an absent projection reads every column, which is the widening the door refuses.
  - A `select` naming at least one field is sent exactly as before, blank members included (the door keeps the named ones).
- efdf11a: feat(security): a dismissed or revoked suggested audience binding can be re-opened, back to pending
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Once an admin dismissed a pending audience-binding suggestion, or revoked an accepted one, the row stayed `dismissed` and nothing in the product could take that "no" back: `confirm` accepts only pending rows, and the reconciliation never moves a dismissed row. A new door re-opens it:
  
  - **`POST /api/v1/security/suggested-bindings/:id/reopen`** moves a `dismissed` row back to `pending`, exactly as if it had never been answered (`deployment_decision` false, `resolved_by` / `resolved_at` cleared). It is served by both mounts of the family: the REST route and the dispatcher's `/security` domain.
  - **Re-opening grants nothing.** A pending row is not an acceptance, so a revoked set stays out of the `everyone` anchor's definition until `POST …/:id/confirm` accepts it again, and that accept runs the ADR-0090 D7 high-risk gate like any other.
  - **Refusals.** The same authority as the other doors (`manage_metadata`; under a walled posture, the platform operator; `403` otherwise), the same walled-host refusal naming `acceptedDefaultPermissionSets` (`409`), `404` for an unknown id, and `409 SUGGESTION_STATE` for a row that is not `dismissed` (the message names its status) or whose set its package no longer suggests. The last keeps the decision on record: a re-opened row with no declaration would be pruned by the next reconciliation.
  - **Contract.** `ISecurityService` gains the OPTIONAL member `reopenAudienceBindingSuggestion(callerContext, id)`. A security service without it still satisfies the contract; both routes answer `501 NOT_IMPLEMENTED` naming the door, and every dismissal stands. plugin-security serves it and exports `reopenAudienceBindingSuggestion`.
  - **SDK.** `client.security.suggestedBindings.reopen(id)`.
- b6db369: fix(deps): `@hono/node-server` goes to `^2.1.3`, the first release with the GHSA-rmxm-3fg6-px4f fix (#27921)
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/plugin-hono-server` declares `@hono/node-server` as a runtime dependency, so a downstream install now resolves the patched line instead of an affected `2.1.1`. `@objectstack/client` declares the same range as a devDependency and moves in lockstep. No API, behaviour or export changes.
- f23e051: feat(runtime)!: the flow clone door is "new similar" — the copy lands switched off in a writable package, by default the source's paired `<base>.custom`, never package-less (#28149)
  
  Clause-②: yes (narrowing) — `POST /api/v1/automation/:name/clone` accepts a new optional `package` member and answers a new `packageId` member (the copy's package, beside `flow` and `notice`), and a request it accepted before is now refused: a clone of a flow no read-only package ships, sent with no `package`, is refused `400` where it was written package-less.
  Metadata-protocol: added — `CloneFlowRequestSchema` and `CloneFlowResponseSchema` are new authorable API schemas in `@objectstack/spec/api` (the `authorable-surface/api.json` shard gains them), and the request's `package` member is a new key a caller can write. No existing key is removed, refused or changed in meaning.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any existing schema is removed, renamed or re-shaped and no stored metadata changes: the door's request body gains one optional member and its answer one, and a copy written before this change stays where it is. The remedy for the newly refused request is the request's own (name the writable package with `package`), so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** request narrowing at the flow clone door (`@objectstack/runtime`'s `/automation` domain), per ADR-0146 D3/D4.
  
  - **Before.** The clone door wrote the copy as a package-less environment row with `status: 'draft'`, which the engine arms like `active`, so a copy of a record-triggered flow ran beside its source as soon as it was saved.
  - **Now.** The copy lands in a writable package and is written switched off (`status: 'obsolete'`, the value Studio's Enabled switch writes for Off). With no `package`, the target is the source package's paired customization package `<base>.custom`, ensured through the protocol's ensure door (the one creation path of the pair). With `package`, the target must be installed and writable (`422 WRITABLE_PACKAGE_REQUIRED` otherwise) and depend on the source's package (`409 RESOURCE_CONFLICT` otherwise). Every refusal is answered before anything is written. The save is a first write, so a name the target package already holds is refused `409 RESOURCE_CONFLICT` instead of overwriting it. The answer is `{ flow, packageId, notice }`, and the notice says the copy is switched off.
  - **Unchanged.** The whole-definition copy, the mandatory new name and label, the credential refusal, the walled-environment refusal and the absence of clone lineage.
  - **New surface.** `CloneFlowRequestSchema` and `CloneFlowResponseSchema` (`@objectstack/spec/api`), the SDK's `client.automation.clone(name, { name, label, package? })`, and the route ledger row now `sdk` with both schemas named. Setup's "Open the clone in Studio" link opens the copy in the package the answer names.
  - **Who sees it.** A client that clones a flow authored in the deployment (or in a writable package) without naming a package; and anything that read the copy's `status` as `draft`.
  
  **The remedy.** Name the writable package the copy lands in with `package`. To have the copy run, switch it on (`POST /api/v1/automation/:name/toggle`, body `{enabled: true}`).
- 01178c0: fix(client): `storage.upload` sends `application/octet-stream` for a file of unknown type instead of an empty `mimeType` the presigned door refuses
  
  Clause-②: no
  Metadata-protocol: none
  
  A browser `File` whose type the browser does not know carries `type === ''`. `storage.upload(file)` sent that empty string as the presigned request's `mimeType`, and `POST /storage/upload/presigned` refuses an empty `mimeType` with `400 INVALID_REQUEST`, so such a file could not be attached at all. The helper now sends `application/octet-stream` when the file has no type; a typed file keeps its own type. The door is unchanged.
- a8d2fd7: feat(runtime,metadata-protocol,client,console): Studio's publish takes a change note, every history row it writes carries it, and the item history names the person who changed it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  **The note reaches each item's history.** `POST /packages/:id/publish-drafts` now forwards a string `message` from its body. `publishPackageDrafts` already wrote that note into the package commit; it now also passes it to each item's promote, so every `sys_metadata_history` row the publish writes stores it as `change_note` (the history read returns it as each event's `message`). A publish with no note, or an empty one, keeps the sentence the rows carried before, `publish app package 'PACKAGE_ID'`. The SDK's `packages.publishDrafts(id, opts)` accepts `opts.message`, and the console's `MetadataClient.publishPackageDrafts` sends it only when given, so a caller that names no note sends the same `{}` body as before.
  
  **Who published is the signed-in caller.** The door used to record `body.actor` as the publisher, so a caller holding `manage_metadata` could put any name on every history row and on the commit. It now records the user id of the request's authorized execution context, the rule the single-item `/meta` publish door follows, and ignores a body `actor`. A caller with no user id (a system context) records no actor (`NULL`), never the body's. The SDK keeps `opts.actor` in its type, marked deprecated, so existing callers still compile; the door ignores it. The other package write doors (discard, revert, rollback and the rest) are unchanged here.
  
  **In Studio.** The publish review (the pending-changes sheet's footer) offers an optional **Change note** where it publishes one package as a batch; the note is sent trimmed, and an empty one sends nothing. The item history panel shows each event's actor by the user's name, read from `sys_user` once per set of ids. An id with no user row behind it (a deleted user), or a directory the viewer cannot read, is shown as the id marked "unresolved user". A write no person made shows no actor. Each event's change note is shown under its row. English and Chinese strings are added to the console i18n bundles (the publish-review strings in all ten locale packs, as the key-parity suite requires).
- 0ecc2c4: feat(metadata-protocol): an ensure door for a base's paired customization package (ADR-0146 D3)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: added
  
  The new route `POST /api/v1/packages/:id/ensure-customization`, with its request and response schemas (`EnsureCustomizationPackageRequestSchema`, `EnsureCustomizationPackageResponseSchema`), widens the surface, and `POST /api/v1/packages` and the duplicate door's target narrow theirs: a package id shaped like a pair (`<base>.custom`) is refused unless its manifest carries what the ensure door writes.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/metadata-protocol/src/protocol.ts#ObjectStackProtocolImplementation) The narrowing is a refusal added to the install primitive and the duplicate verb of this runtime class, and to the HTTP install door that fronts them: an install whose id is a paired customization package id must declare the explicit pair namespace and a dependency on the base. No Zod schema, spec contract or stored metadata shape changes, and no stored row is reread differently: a pair already in `sys_packages` replays at boot as stored. So `objectstack migrate meta` has nothing to rewrite. -->
  
  **What it does.** The paired customization package of a read-only base holds the changes a customer makes to that base. `POST /api/v1/packages/:id/ensure-customization` answers that pair, `<base>.custom`, and creates it when it is absent. It is created through the same install primitive `POST /api/v1/packages` uses, with an explicit namespace (the base's namespace followed by `_custom`, so `crm` gives `crm_custom`), a dependency on the base at the major of the base's version (`^3` for `3.4.1`), version `0.1.0` and type `module`. The answer names the base, the pair, its namespace, its dependency range, whether this call created it (`201` when created, `200` when it was already there) and whether it is writable. Asking again changes nothing. Two calls at once leave one pair, and a call that arrives while another is creating the pair waits for it and answers from what it left.
  
  **What it refuses, leaving nothing behind.** A base that is not installed (`404`). A base that is writable, because it is customized directly, a base that declares no namespace, a base whose namespace is too long to take the `_custom` suffix (nothing is truncated or hashed), and a base whose version is not SemVer (`409`). A base that is itself a pair (`400`). A pair namespace another package already owns (`422 NAMESPACE_CONFLICT`, the code the registry stamps for the same condition). An installed `<base>.custom` that lacks the namespace or the dependency (`409`): it is never adopted or rewritten. The caller is judged as at the install door: `manage_metadata` under `single`, and under `isolated` or `group` only the platform operator, so a tenant administrator gets `403`.
  
  **The narrowing.** `POST /api/v1/packages`, the install primitive and the duplicate door now refuse, with `400`, a package whose id is a pair id but whose manifest lacks the explicit pair namespace or a dependency on the base. The refusal names the ensure door. An exported pair that declares both still installs, and the dependency check then judges its range against the base installed there.
  
  **SDK.** `client.packages.ensureCustomization(baseId)` returns `EnsureCustomizationPackageResponse`.
  
  What to do: nothing for an existing stack. A pair is created through the ensure door, or installed from an export that declares both its namespace and its dependency on the base.
- 58cb05d: fix(runtime): the package doors record the signed-in caller in metadata history, never a name the request body supplies
  
  Clause-②: no
  Metadata-protocol: none
  
  Metadata history and package commits are what an administrator reads to decide what to roll back and whom to ask. Five package doors — `POST /packages/:id/discard-drafts`, `POST /packages/:id/commits/:commitId/revert`, `POST /packages/:id/rollback`, `POST /packages/:id/adopt-orphans` and `POST /packages/:id/duplicate` — and the app re-save that `POST /packages/:id/publish-drafts` performs to unhide a package's apps used to record whatever `actor` the request body named, so any caller allowed to manage metadata could make a change look as if someone else made it.
  
  They now record the request's authenticated user, the same identity the single-item metadata doors record. A body `actor` is ignored, not refused: a client that still sends one keeps working and is recorded as itself. A system call with no user keeps recording no actor (`null`), as before.
  
  In `@objectstack/client`, the `actor` option of `packages.discardDrafts`, `packages.revertCommit`, `packages.rollback`, `packages.adoptOrphans` and `packages.duplicate` is marked deprecated: the server ignores it. Drop it from your calls; nothing else changes.
- 8afaf12: feat(client): `client.auth.mePermissions()` reads the caller's effective permissions, typed `MePermissionsResponse`
  
  Clause-②: yes (widening) — one new SDK method over an existing route; no wire change and no new route.
  
  Metadata-protocol: none
  
  - **Before.** `GET /auth/me/permissions` had a strict response contract in `@objectstack/spec/api` (`MePermissionsResponseSchema`) but no client method, so a consumer fetched the route by hand and typed the body itself.
  - **Now.** `client.auth.mePermissions()` GETs `/api/v1/auth/me/permissions` and resolves `MePermissionsResponse`. Discriminate on `authenticated`: a signed-out caller resolves `{ authenticated: false }` instead of throwing, unlike `client.auth.me()`.
- b3d1415: feat(runtime,client,cli): export a deployment's whole ontology as installable packages in one read (`GET /packages/export`, `os package export`)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A tenant could take its ontology out of a deployment only one package at a time (`GET /packages/:id/export`). The whole-deployment export declared in `@objectstack/spec` (`PackageExportBundleSchema`) is now served.
  
  - **`@objectstack/runtime`**: `GET /api/v1/packages/export` answers `{ packages }`: every installed package whose registry row's `source` is not `code` (the marketplace and authored packages, each base's `.custom` pair among them), disabled ones included, each exactly as `GET /packages/:id/export` answers it, dependencies first, so a pair follows its base. It reads with the per-package export's gate (`studio.access` or `setup.access`), refuses any query parameter `400 VALIDATION_ERROR` naming it, and is whole or absent: a package whose export cannot be assembled fails the read, naming that package. No credential value is carried: credential positions are withheld as on every served metadata read, and a connector's `credentialRef` stays a reference.
  - **`@objectstack/client`**: `client.packages.exportAll()` calls it.
  - **`@objectstack/cli`**: `os package export [--out DIR]` writes one directory per package, numbered in install order (`DIR/01-ID/objectstack.json`), each installable with `os package install`. A refusal is printed with its status and code and nothing is written; an `--out` directory that already holds files is refused.
  - **`@objectstack/spec`**: the `[PLANNED — not yet served]` marker comes off `PackageExportBundleSchema`'s description, which now names the route and the command.
- 078e581: fix(rest): every 2xx write answer whose body reports `droppedFields` also sends the `X-ObjectStack-Dropped-Fields` header
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Single `POST /data/:object` and `PATCH /data/:object/:id` advertise a legal write strip (a static `readonly` or a true `readonlyWhen` field) in the body and in the `X-ObjectStack-Dropped-Fields` header. The other write doors reported the same strip in the body only, so a caller that reads the header was told nothing. They now send the header too, through the same `applyDroppedFieldsHeader` seam and in the same `field;reason=REASON` format:
  
  - **Clone** (`POST /data/:object/:id/clone`): the clone's own strips.
  - **createMany** (`POST /data/:object/createMany`): the body's `droppedFields` is already the union of the rows' strips (its answer has no per-row slot), and the header names that union.
  - **Per-row bulk doors**: the per-object `POST /data/:object/batch`, `POST /data/:object/updateMany` and an import commit (`POST /data/:object/import`) report each row's strips in `results[i].droppedFields`. The header names their union.
  - **Cross-object `POST /batch`**: its body reports one event per op, with the op's `index`. The header names their union.
  
  The header has one token per field and reason, so it cannot say which row, op or object dropped a field. On a bulk door it names the union, each token once, and the body keeps the per-row report. A field one row strips and another does not is still named once. The stale roll-up answer (`201` over a write that landed) of clone and createMany carries the header as their success answers do. Each door sends no header when nothing was stripped, and an import dry run sends none: it writes nothing, though its rows preview the strip in the body. Response bodies and statuses are unchanged.
  
  The spec's `.describe()` text on the clone, createMany and batch-row `droppedFields`, and the client's `CloneDataResult` docblock, stop saying that these answers carry no header.
- 7b55ea9: feat(notifications): the push device registry is served: `sys_user_device`, `POST /api/v1/notifications/devices` and `DELETE /api/v1/notifications/devices/:deviceId`, and the client's `notifications.registerDevice` / `unregisterDevice` (ADR-0012 §6)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Nothing a client or an operator sends today is refused, and no metadata an author writes changes: the routes and the client methods are new, and the spec change is two catalog rows and description text.
  
  - **`@objectstack/service-messaging`** registers `sys_user_device` (one row per user and app install: `device_id`, `user_id`, `vendor`, `token`, `platform`, `app_id`, `locale`, `name`, `enabled`, `invalidated_at`, `last_seen_at`) and implements `INotificationService`'s four device members on `MessagingService`. The table is system-owned: the generic data API neither reads nor writes it (`apiEnabled: false`), and it has no organization column, because a device belongs to its user. `registerDevice` refreshes a device id the user already holds, mints one when the request carries none, and moves a token another device holds to the registering device (the previous holder's row is removed, so a push meant for a phone's previous user never reaches its new one). A token has one holder: a unique index on `token` refuses a second one, and a registration that loses a race re-reads and moves the token. `invalidateDeviceToken` keeps the row with `enabled: false` and `invalidated_at`, and the device's next registration re-enables it. A `web` registration without `vendor` is refused `400 VALIDATION_FAILED`.
  - **`@objectstack/runtime`** serves `POST /api/v1/notifications/devices` (body: `RegisterDeviceRequestSchema`; answers `{ deviceId, success }`) and `DELETE /api/v1/notifications/devices/:deviceId` (the caller's own device; another user's or an unknown id answers `404 NOT_FOUND` and nothing is removed), behind the domain's anonymous floor (`401 UNAUTHENTICATED`). A notification service without the device members answers `501`. The standalone server mounts both, with the other verbs on the two paths mounted refusal-only like the inbox faces.
  - **`@objectstack/client`**: `client.notifications.registerDevice(request)` and `client.notifications.unregisterDevice(deviceId)`, removed earlier because no server served them, are back.
  - **`@objectstack/spec`**: `DEFAULT_NOTIFICATION_ROUTES` lists the two device routes again, and the `[PLANNED — not yet served]` markers come off the four device registration schemas and `UserDeviceSchema`.
- 5d759b1: fix(rest)!: the REST email send door requires a send capability and bounds the sender, the custom headers, the organization and identity mail
  
  Clause-②: yes (narrowing) — the REST send door refuses callers and bodies it admitted (the breaking half), and the published `IEmailService` contract gains an optional `getDefaultFrom()` (a widening, the same move as `isConfigured()` on the same interface). No spec key, export or config field is removed or renamed.
  Metadata-protocol: none
  Skills-docs: none — no file under `skills/**` teaches `POST /api/v1/email/send`, `client.email.send` or `IEmailService` (a `git grep` of `skills/` for each names nothing), so no skill line changes. The runtime-services page, `content/docs/kernel/runtime-services/email-service.mdx` ("Over HTTP"), states the four bounds in this change.
  
  <!-- adr-0087: not-required (no-migration-prescription) A runtime authorization narrowing at one REST door, not a metadata change. No spec key, export, option, config field, response field or stored shape is removed, renamed or re-shaped: SendEmailInput keeps every member, and a caller the bounds admit receives the same answer as before. There is no tombstone and nothing for `objectstack migrate meta` to rewrite. What narrows is which HTTP callers and bodies the door serves. The other categories are closed on facts: the four packages publish (not unpublished); no ADR-0087 id covers this door and this diff adds none (not registered or already-registered); and IEmailService, the one published interface that moves, gains an optional member and is referenced in code across the workspace (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing of `POST /api/v1/email/send`), shipped as `patch` because no metadata protocol moves.
  
  `POST /api/v1/email/send` (and its environment-scoped twin) now applies four bounds after the authentication floor and before anything is sent. Each refusal is `403 PERMISSION_DENIED` in the nested `{ error: { code, message } }` envelope, and the mail service is not called:
  
  - **Capability.** The caller must hold `manage_platform_settings`, the capability that already governs the mail settings namespace, the `sys_identity_email` log and the two body columns of `sys_email`. An authenticated caller without it is refused. The check runs before the provider lookup, so a refused caller gets `403` whether or not mail is wired.
  - **Attribution.** `sentBy` is always the authenticated caller. A body that names another user is refused. A body that names the caller, or names no one, is stamped with the caller.
  - **Sender.** The envelope sender is the deployment's configured sender (the Mail settings' From address, or `defaultFrom`). A `from` naming any other address is refused. A `from` naming the configured address is accepted, and the configured value is sent in its place. `headers` is accepted only as the contract's `Record<string, string>`: a plain object whose every key is a header field name and whose every value is a single-line string. Any other shape is refused, and so are custom `From`, `Sender` and `Return-Path` headers.
  - **Organization.** The message is recorded under the caller's active organization: the door sets `organizationId` from the caller's execution context, and the service stamps it onto `sys_email.organization_id`. A body naming another organization is refused, and so is a body naming one when the caller has no active organization. `identityMail` is refused (any value but `false`): identity mail is sent by the server itself. `replyTo` is unchanged; it is the caller's Reply-To address and makes no claim about the sender.
  
  Server-internal sends (flows, notifications, auth mail) call `IEmailService.send` directly and are unchanged.
  
  `IEmailService` gains an optional `getDefaultFrom()` that returns the configured sender, and plugin-email's `EmailService` implements it. A service that does not implement it still sends through the door, but a caller `from` is refused because the sender cannot be checked.
  
  plugin-email's SMTP transport now hands nodemailer custom headers as an explicit list of name/value entries, one per key of the headers map, so every key is read as exactly one header name. A well-formed headers map puts the same headers on the wire as before.
  
  What changes for you: an integration that sends through the REST door needs a credential holding `manage_platform_settings`, and should leave `from`, `sentBy`, `organizationId` and `identityMail` out of the body, since the door supplies each of them. Custom headers are sent as a plain object of string values.
- Updated dependencies [ea025d3]
- Updated dependencies [2f21b48]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a98693d]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [5aad4e0]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [d4ff1a0]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [7739573]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
- Updated dependencies [aad9ad5]
- Updated dependencies [e0aed00]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [60d8522]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [92b7bbd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [d0df873]
- Updated dependencies [462b4f9]
- Updated dependencies [9a0c622]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [4df6292]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [85f7a0d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [4138ce8]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [bd68248]
- Updated dependencies [f72bc9e]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [8209a2f]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [4b8cbe2]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [601832b]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [04b1402]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @objectstack/core@18.3.0

## 18.2.0

### Patch Changes

- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 6a2866a: feat(plugin-approvals,rest,client): a record-anchored approval lock read, `{ locked }` for every caller who can read the record
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A member who could read and edit a record but was not on its approval was offered an edit the server then refused with `409 RECORD_LOCKED`. The lock's only carrier was the request row's `lock_record`, and that row is rightly not served to a non-participant unless the object turns on `approvalsVisibleToReaders`. The lock now has a carrier of its own.
  
  - **`@objectstack/spec`.** `IApprovalService` gains the optional member `getRecordLock(object, recordId, context)`, which answers `{ locked: boolean }`, or `null` when the caller cannot read the record. No exported schema or type is added.
  - **`@objectstack/plugin-approvals`.** `ApprovalService.getRecordLock` reads the record as the caller. A record the caller cannot read answers `null`, the same answer as an id that does not exist. A caller with no read on the object is refused for every id, whether it exists or not. `locked` is `true` while a pending request's node has `lockRecord` other than `false`. The lock judgement is now one function, `nodeConfigLocksRecord` (not exported from the package), and the record-lock hook, the request row's `lock_record` and the new read all call it. Request content stays behind `approvalsVisibleToReaders`: the answer carries no request id, node, approvers or `pending` flag.
  - **`@objectstack/rest`.** New route `GET /api/v1/approvals/records/:object/:recordId/lock`. It answers `{ success: true, data: { locked } }`. A `null` answers `404 RECORD_NOT_FOUND` with one body, whether the record is unreadable or missing. A service without the member answers `501`. The route's closed query-parameter set is empty, so any query parameter is refused with a `400`. The route is ledgered as `sdk`.
  - **`@objectstack/client`.** `client.approvals.getRecordLock(object, recordId)` calls that route.
- Updated dependencies [733b3c8]
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [65145d3]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [876aa27]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/core@18.2.0
  - @objectstack/spec@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [448374d]
- Updated dependencies [94842ba]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [de9cd1f]
- Updated dependencies [925fd07]
- Updated dependencies [e7befa7]
- Updated dependencies [55d7aab]
- Updated dependencies [644e4b2]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [2069b81]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [dfe60e3]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [386f60f]
- Updated dependencies [28c9a2c]
- Updated dependencies [2354058]
- Updated dependencies [edcc8ce]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [02ad31a]
- Updated dependencies [03966ce]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [8dfd126]
- Updated dependencies [bda53bb]
- Updated dependencies [b964ea1]
- Updated dependencies [4395cbc]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [d196748]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [303aef0]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0

## 18.0.0

### Minor Changes

- 6a3fe25: feat(spec,service-storage,client)!: one upload-scope list — the upload requests' `scope` and the SDK's `storage.upload` close to the new `UploadScope` enum, the `sys_file` scope select is built from it, and the upload doors answer any other scope with `400` naming the allowed values instead of `500 INTERNAL` (#22470)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered upload-request-scope-closed -->
  
  **BREAKING** — an accept-set narrowing on a published request contract and on the SDK method that sends it, shipped as `minor` under the launch-window convention for accept-set narrowings, plus one new export.
  
  The presigned and chunked upload requests declared `scope` an open string, while the stored file record (`sys_file.scope`, a closed select) only ever took `user`, `tenant`, `private`, `temp` and `attachments`. Any other value reached the `sys_file` insert, the data engine refused it as an invalid option, and the upload door answered that caller error as `500 INTERNAL`, with a message telling the operator to restore the data engine.
  
  ### What changes
  
  - **`UploadScopeSchema` / `UploadScope`** (`@objectstack/spec`, new, exported from `@objectstack/spec/api`): the upload-scope vocabulary, declared once — `user`, `tenant`, `private`, `temp`, `attachments`. It is a different list from `StorageScopeSchema`, which classifies a storage configuration and is not read by any upload.
  - **`GetPresignedUrlRequestSchema.scope` and `InitiateChunkedUploadRequestSchema.scope`** read it. The default stays `user`. A literal outside the list fails `tsc`, and a parse refuses it on the `scope` key.
  - **`client.storage.upload(file, scope)`** (`@objectstack/client`): the `scope` parameter is typed `UploadScope` instead of `string`, default `user` unchanged, so a scope outside the list fails `tsc` at the SDK call. `client.storage.getPresignedUrl` and `client.storage.initChunkedUpload` take the request types above and narrow with them.
  - **The `sys_file` scope select** (`@objectstack/service-storage`) takes its options from the enum, in its order, with the same labels. The stored values do not change.
  - **The presigned upload door and the chunked upload door** answer a scope outside the list — any string, a case variant, `null`, a number — with `400 INVALID_REQUEST`, naming the allowed values, before a file record, a session record, an upload URL or a backend upload exists. `public` is refused by the same gate and keeps its remedy (`acl: 'public_read'` on the stored file record). An omitted scope is the default `user`, as before. A real data-engine fault still answers `500`.
  
  ### FROM → TO
  
  | before | what to write instead |
  | --- | --- |
  | an upload naming a scope outside the list (a key prefix such as `avatars`, a folder, a record path) | one of `user`, `tenant`, `private`, `temp`, `attachments`, or no `scope` for the default `user` |
  | `client.storage.upload(file, scope)` called with a `scope` typed `string` (`@objectstack/client`) | pass one of the five, or type the value `UploadScope` (`import type { UploadScope } from '@objectstack/spec/api'`) |
  | a caller passing a scope typed `string` into either upload request | type it `UploadScope` |
  
  **The one-line fix: send one of the five upload scopes, or none.** `attachments` is for a file whose referrers are record attachment rows (it is what orphan tombstoning reads); `temp` for a scratch file; otherwise `user` or `tenant`.
  
  **No stored file record moves**: no upload naming another scope ever succeeded, so no stored record carries one.
  
  ### The kit
  
  - **D3 entry `upload-request-scope-closed`** carries the judgement no rewrite can make: which scope a file that was sent under a free name really belongs under. No D2 conversion: no metadata type carries the upload request, so `os migrate meta` has no authored source to rewrite.
  - **Liveness.** No ledger row: the liveness ledger walks metadata types, and no metadata type carries the upload request.
- 490cb6d: A write answer now carries the advisory validation-rule hits of that write as `warnings`
  
  Clause-②: yes (widening)
  
  A `severity: 'warning'` or `'info'` validation rule never blocks a write. Until now its hit was only logged on the server, so no client could show the person who saved what the rule says. A create, an update or a clone now answers the hits of that one write, and the validate-only preview reports the same entries.
  
  - **Write answers.** `CreateDataResponseSchema`, `UpdateDataResponseSchema` and `CloneDataResponseSchema` declare an optional `warnings`: one entry per advisory rule hit, carrying the rule's `name` as `rule`, its `severity`, the `field` it is about, the finding `code` and the author-written `message`. The key is absent when there is no hit, so an existing client's reading of the answer does not move. REST relays it in the response body unchanged. The write's status and record are unchanged, and an `error` rule still refuses the write.
  - **One element, shared with the preview.** `ValidateDataIssueSchema` gains optional `rule` and `severity`, set only on an advisory rule hit. It is the element of the new `warnings`. `validateData` appends the advisory hits of the same evaluation to each accepted row's existing `results[].warnings`, after the value-shape findings the deployment admits. An import's dry run copies that array to the row verbatim, as before.
  - **Engine.** `WriteObservabilityOptions` gains `onValidationAdvisory`, an in-process listener beside `onFieldsDropped`, with its event schema `ValidationAdvisoryEventSchema`. The engine calls it once per advisory hit on the write it was passed to: per row on `insert`, and on `update` by id and per matched row of a `multi` update. A nested write a hook or a flow makes inside that write carries its own options, so its hits never reach the outer write's listener or answer. `evaluateValidationRules` returns its advisory hits (an empty array when there are none) instead of `void`.
  - **Unchanged.** Rule semantics, the per-write `warn` log line and the seed and boot load's one summary line per rule are all as before. No authorable key is added: `ValidationRuleSchema` is untouched. A rule whose condition could not be evaluated is not a hit. Its fault text is for the operator, so it stays in the server log only.
  - **Client.** `CreateDataResult`, `UpdateDataResult` and `CloneDataResult` declare `warnings?: ValidateDataIssue[]`.
  
  **For authors.** Nothing to change in metadata. Write each advisory rule's `message` for the person saving the record, because a client can now show it to them.
- 4f1e435: feat(client): `meta.deleteItem` can name the package whose row it removes (`packageId`, sent as `?package=`), so a caller can follow the `409 RESOURCE_CONFLICT` remedy the reset door prescribes for an item two packages hold (#23293)
  
  Clause-②: yes (widening)
  
  **What is new.** `DeleteMetaItemOptions` gains `packageId?: string`. Both `deleteItem` declarations take it, the unscoped `ObjectStackClient.meta` and the environment-scoped `client.environment(id).meta`, and send it as `?package=<id>` through the one query builder they share. The name, the query key and the omission rule are the ones `saveItem`'s `packageId` already uses: only a non-empty id reaches the wire, and `undefined` and `''` send nothing.
  
  **Why.** A metadata item can hold one row per package (ADR-0048). The REST reset door `DELETE /api/v1/meta/:type/:name` reads `?package=` and refuses a delete that names no package of an item two or more packages hold, with `409 RESOURCE_CONFLICT`. The refusal names the packages and the remedy, which is to name one with `?package=`. This client had no option for it, so an SDK caller (an agent, the CLI, an app) could not do what the refusal said.
  
  FROM → TO:
  
  ```ts
  // FROM: refused 409 RESOURCE_CONFLICT when two packages hold the item, with no way to name one
  await client.meta.deleteItem('view', 'shared_grid');
  
  // TO: removes com.acme.crm's row of the item and no other package's row
  await client.meta.deleteItem('view', 'shared_grid', { packageId: 'com.acme.crm' });
  ```
  
  **Unchanged.** A delete without `packageId` sends the same request as before: no query string unless `state: 'draft'` is set, and no header unless `ifMatch` is set. `packageId` combines with `ifMatch` and `state` (`?state=draft&package=<id>`). `?dropStorage` is still not an option.
- 361a1c4: feat(client): `meta.publishItem` can name the package whose pending draft it promotes (`packageId`, sent as `?package=`), so a caller can follow the `?package=` remedy the per-item publish door prescribes when it refuses a publish that names no package (#23658)
  
  Clause-②: yes (widening)
  
  **What is new.** `meta.publishItem`'s options gain `packageId?: string`, sent as `?package=<id>` on `POST /api/v1/meta/:type/:name/publish`. The name, the query key and the omission rule are the ones `saveItem`'s and `deleteItem`'s `packageId` already use: only a non-empty id reaches the wire, and `undefined` and `''` send nothing.
  
  **Why.** A metadata item can hold one row per package (ADR-0048). A per-item publish that names no package promotes the draft a draft save naming no package writes, and the door refuses it in two states, each with `?package=` as the remedy and nothing published: `409 RESOURCE_CONFLICT` when two or more packages hold the item, and `404 NO_DRAFT` when the item's one package holds no draft and another package's draft is stored. This client had no option for it, so an SDK caller (an agent, the CLI, an app) could not do what the refusal said.
  
  FROM → TO:
  
  ```ts
  // FROM: refused 409 RESOURCE_CONFLICT when two packages hold the item, with no way to name one
  await client.meta.publishItem('view', 'shared_grid');
  
  // TO: promotes com.acme.crm's pending draft into com.acme.crm's active row, and no other package's draft
  await client.meta.publishItem('view', 'shared_grid', { packageId: 'com.acme.crm' });
  ```
  
  **Unchanged.** A publish without `packageId` sends the same request as before: no query string, and the body `{ message }` when a message is given, `{}` otherwise. `packageId` combines with `message`, which still rides the body. The environment-scoped `client.environment(id).meta` declares no `publishItem`, and this release adds none.
- 1e001c7: feat(client): `packages.publishDrafts(id, { backfill })` sends the opt-in backfill of new fields' defaults
  
  Clause-②: yes (widening)
  
  - `opts.backfill?: Array<{ object, field }>` is sent in the publish body; the response's `backfillApplied` reports the rows written per field. A field the publish does not add, or one without a literal `defaultValue`, refuses the whole request with a `400` before anything is published.

### Patch Changes

- d112087: docs: the suggested-binding acceptance is deployment-level and takes effect
  
  Clause-②: no
  
  Text only. These are the published sentences that describe what confirming a package's `isDefault` suggestion does. They now match the behaviour `@objectstack/plugin-security` ships in this release.
  
  - `@objectstack/spec`: `ISecurityService.listAudienceBindingSuggestions`, `confirmAudienceBindingSuggestion` and `dismissAudienceBindingSuggestion` keep "writes the binding" for the confirm. The text now also says what that means: a `manage_metadata` holder accepts once for the deployment, `everyone`'s definition is derived again, and a dismiss on an accepted suggestion revokes it. The package-level `isDefault` note keeps "an admin confirms in Setup" and adds who that admin is.
  - `@objectstack/client`: the `security.suggestedBindings.confirm` and `.dismiss` TSDoc.
  - `@objectstack/rest`: the route summaries of the confirm and dismiss routes. Paths and envelopes are unchanged.
  - `@objectstack/cli`: the ownership-inventory citation for `sys_audience_binding_suggestion` now says the record is deployment-level and owned by the Default Organization.
- a1285f2: feat(cli): `os meta delete` and `os meta register` take `--package <id>`, so a CLI user can follow the `409 RESOURCE_CONFLICT` remedy the metadata doors prescribe for an item two packages hold (#23350)
  
  Clause-②: yes (widening)
  
  **What is new.** Both commands declare an optional `--package` flag, a package id such as `com.acme.crm`, and forward it verbatim as the SDK's `packageId`, sent as `?package=<id>`:
  
  ```bash
  os meta delete view shared_grid --package com.acme.crm              # removes com.acme.crm's row of the item, no other package's row
  os meta register view --data view-def.json --package com.acme.crm   # writes com.acme.crm's row of the item
  ```
  
  **Why.** A metadata item can hold one row per package (ADR-0048). When two or more packages hold an item, the reset door `DELETE /api/v1/meta/:type/:name` and the save door `PUT /api/v1/meta/:type/:name` both refuse a request that names no package, with `409 RESOURCE_CONFLICT`. The refusal names the packages and prescribes `?package=`. Neither command could send it, so a CLI user was told to do something the CLI could not do.
  
  **Unchanged.** Without `--package`, both commands send the same request as before: `os meta delete` adds no query string unless `--draft` is given, and `os meta register` saves active with no query string. `--package` combines with `--draft` and `--if-match` on `os meta delete`. An empty `--package` (for example `--package "$PKG"` with `PKG` unset) is refused before anything is sent, as an empty `--if-match` already is, because a package-less request is not always refused: the server may resolve it to a row the operator did not mean.
  
  **`@objectstack/client` (patch).** The `DeleteMetaItemOptions` docblock now names the reset door's carriers (`If-Match`, `state`, `package`, `dropStorage`, `member`) instead of stating a count that had gone stale. No type or behavior changes.
- 6d1660d: Clause-②: no
  
  fix(client): `client.automation.getRuntimeStatus()` types its rows as the declared contract `FlowRuntimeState` (#23859)
  
  **What was wrong.** The method declared its answer as `{ flows: Array<{ name, enabled, bound }>; total }`. `GET /automation/_status` serves the automation engine's `getFlowRuntimeStates()` rows unchanged, and each row is the contract `FlowRuntimeState` from `@objectstack/spec/contracts`. The SDK's type therefore hid five optional fields the wire already carries: `status`, `triggerType`, `object`, `reason` (one sentence saying why an enabled, triggered flow is not armed) and `unboundCause` (which of the closed `FLOW_UNBOUND_CAUSES` that sentence describes). A caller that read `row.reason` or `row.unboundCause` got a type error and either cast past it or concluded the field did not exist.
  
  **What changes.** The return type is now `Promise<{ flows: FlowRuntimeState[]; total: number }>`. `name`, `enabled` and `bound` stay required, so existing callers compile unchanged. Read `row.unboundCause` to classify an unarmed flow, and render `row.reason` without parsing it. The request, the route and the values on the wire are unchanged.
- 66d2757: feat(spec)!: every installed-package row declares where it came from, a closed `source: 'code' | 'marketplace' | 'authored'`, and the `GET /packages` rows declare the `writable` verdict they already served (#23972)
  
  Clause-②: yes (narrowing — the served row gains two declared keys, and the record schema, the served-row union and the registry's installPackage signature each refuse what they accepted before)
  
  **BREAKING** — three published accept sets narrow. `InstalledPackageSchema` refuses a row without `source`, or with a value outside `code` / `marketplace` / `authored`. The served-row union `InstalledPackageAtEitherStageSchema` refuses a row without a boolean `writable`. `SchemaRegistry.installPackage` and `EngineSchemaRegistryView.installPackage` take `source` as their second argument and refuse a call without it. The migration is below. None of it is mechanically convertible, because only the door that registers a package knows where it came from.
  
  **What is new on the wire.** `GET /api/v1/packages` and `GET /api/v1/packages/:id` serve two declared keys on every row:
  
  - `source` names the package's origin. `code` means the deployment's own code registered it (a `defineStack()` host, a plugin's bundled manifest, a platform package). `marketplace` means the marketplace install-local plugin installed it, and that holds after a restart too, when the plugin rehydrates it from its ledger. `authored` means it is a database-authored package (a Studio base, a duplicate, an HTTP install), including after the restart that rehydrates it from `sys_packages`. The door that registers the package stamps the value. No reader derives it.
  - `writable` is the server's own writability verdict (ADR-0070 D2), served on these rows since #14375 and now declared. It is computed per read and never stored, so it is declared on the served row (`InstalledPackageAtEitherStageSchema`) and not on the registry record.
  
  FROM → TO for a reader of these rows:
  
  | you did | do instead |
  | --- | --- |
  | treated `writable: true` as authored, and looked up each non-writable row in the marketplace's installed list (the control plane's, else install-local's) to tell marketplace from code | read `row.source` |
  | read the undeclared `writable` | read the declared `writable` (unchanged value) |
  
  The two keys are separate statements: `source` says where the package came from, and `writable` says what this server lets an org do to it.
  
  **`InstalledPackageSchema` requires `source`.** It is `InstalledPackageSourceSchema`, exported from `@objectstack/spec/kernel`. A row without it, or with a value outside the closed set, is refused at the `source` key.
  
  **API change for code that registers packages (`@objectstack/objectql`).** The registry records the origin and never infers it:
  
  | you wrote | write instead |
  | --- | --- |
  | `registry.installPackage(manifest)` | `registry.installPackage(manifest, 'code')` (or `'marketplace'` / `'authored'`, whichever is where the package came from) |
  | `registry.installPackage(manifest, settings, scope)` | `registry.installPackage(manifest, source, settings, scope)` |
  | `ctx.getService('manifest').register(artifact)` for a marketplace install | `ctx.getService('manifest').register(artifact, { source: 'marketplace' })` |
  
  `SchemaRegistry.installPackage` throws a `TypeError` naming the closed set when `source` is missing or unknown, before anything is recorded. `ObjectQL.registerApp(body, scope?, source?)` and the `manifest` service record `'code'` when no source is given. They accept `'code'` or `'marketplace'` and refuse `'authored'`. The `IObjectQLEngine` registry contract (`@objectstack/spec/contracts`) declares the same `installPackage(manifest, source, settings?)`.
  
  **The one-line fix:** pass the package's origin as `installPackage`'s second argument.
  
  Readers: objectui's Setup → Packages Source column and its `?source=` filter (it switches from the two-read join to `source` in its own follow-up), and the client SDK's `packages.list()` / `packages.get()` row types.
  
  <!-- adr-0087: registered installed-package-row-source-required, registry-install-package-source-argument -->
- b7a688e: Clause-②: no
  
  fix(client,platform-objects): the `ai.models()` TSDoc and the translated permission-set `packageId` help say "this system", as the spec now does
  
  - **What changed.** Inside the running system, published copy names the system the reader is in as "this system", and a permission set made here, not shipped by a package, is "authored in this system". `@objectstack/spec` already says both (`AiModelsResponse.models`, the permission set's `packageId` help text); this follows it in two more places.
    - The TSDoc of `client.ai.models()` now reads "Models this system offers in the chat model picker (cloud ADR-0028)". The citation is qualified as `cloud ADR-0028`: the AI service that serves this list is a cloud package, and this repository's ADR-0028 is about metadata naming.
    - The zh-CN, ja-JP and es-ES values of the permission set's `packageId` help text in the Setup forms bundle now say 本系统 / このシステム / este sistema where they said 本环境 / この環境 / este entorno, matching the English text "Leave empty for a set authored in this system."
  - **Unchanged.** Every method, route, type, form field, key and behaviour. No translation key is added or removed.
- Updated dependencies [5a871e4]
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [14ccb1d]
- Updated dependencies [c0803b0]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [3983965]
- Updated dependencies [0c910d5]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [7958bdf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [87e902d]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [60f9baf]
- Updated dependencies [f5ef054]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [086fa46]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [a35f7a6]
- Updated dependencies [daafae6]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [ee0e115]
- Updated dependencies [4feb2d0]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [23d0bc7]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [325a92e]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/core@18.0.0
  - @objectstack/spec@18.0.0

## 18.0.0-next.5

### Patch Changes

- b7a688e: Clause-②: no
  
  fix(client,platform-objects): the `ai.models()` TSDoc and the translated permission-set `packageId` help say "this system", as the spec now does
  
  - **What changed.** Inside the running system, published copy names the system the reader is in as "this system", and a permission set made here, not shipped by a package, is "authored in this system". `@objectstack/spec` already says both (`AiModelsResponse.models`, the permission set's `packageId` help text); this follows it in two more places.
    - The TSDoc of `client.ai.models()` now reads "Models this system offers in the chat model picker (cloud ADR-0028)". The citation is qualified as `cloud ADR-0028`: the AI service that serves this list is a cloud package, and this repository's ADR-0028 is about metadata naming.
    - The zh-CN, ja-JP and es-ES values of the permission set's `packageId` help text in the Setup forms bundle now say 本系统 / このシステム / este sistema where they said 本环境 / この環境 / este entorno, matching the English text "Leave empty for a set authored in this system."
  - **Unchanged.** Every method, route, type, form field, key and behaviour. No translation key is added or removed.
- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [94e60c0]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
  - @objectstack/spec@18.0.0-next.5
  - @objectstack/core@18.0.0-next.5

## 18.0.0-next.4

### Minor Changes

- 1e001c7: feat(client): `packages.publishDrafts(id, { backfill })` sends the opt-in backfill of new fields' defaults
  
  Clause-②: yes (widening)
  
  - `opts.backfill?: Array<{ object, field }>` is sent in the publish body; the response's `backfillApplied` reports the rows written per field. A field the publish does not add, or one without a literal `defaultValue`, refuses the whole request with a `400` before anything is published.

### Patch Changes

- Updated dependencies [b2e7870]
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [f5ef054]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- 6d1660d: Clause-②: no
  
  fix(client): `client.automation.getRuntimeStatus()` types its rows as the declared contract `FlowRuntimeState` (#23859)
  
  **What was wrong.** The method declared its answer as `{ flows: Array<{ name, enabled, bound }>; total }`. `GET /automation/_status` serves the automation engine's `getFlowRuntimeStates()` rows unchanged, and each row is the contract `FlowRuntimeState` from `@objectstack/spec/contracts`. The SDK's type therefore hid five optional fields the wire already carries: `status`, `triggerType`, `object`, `reason` (one sentence saying why an enabled, triggered flow is not armed) and `unboundCause` (which of the closed `FLOW_UNBOUND_CAUSES` that sentence describes). A caller that read `row.reason` or `row.unboundCause` got a type error and either cast past it or concluded the field did not exist.
  
  **What changes.** The return type is now `Promise<{ flows: FlowRuntimeState[]; total: number }>`. `name`, `enabled` and `bound` stay required, so existing callers compile unchanged. Read `row.unboundCause` to classify an unarmed flow, and render `row.reason` without parsing it. The request, the route and the values on the wire are unchanged.
- 66d2757: feat(spec)!: every installed-package row declares where it came from, a closed `source: 'code' | 'marketplace' | 'authored'`, and the `GET /packages` rows declare the `writable` verdict they already served (#23972)
  
  Clause-②: yes (narrowing — the served row gains two declared keys, and the record schema, the served-row union and the registry's installPackage signature each refuse what they accepted before)
  
  **BREAKING** — three published accept sets narrow. `InstalledPackageSchema` refuses a row without `source`, or with a value outside `code` / `marketplace` / `authored`. The served-row union `InstalledPackageAtEitherStageSchema` refuses a row without a boolean `writable`. `SchemaRegistry.installPackage` and `EngineSchemaRegistryView.installPackage` take `source` as their second argument and refuse a call without it. The migration is below. None of it is mechanically convertible, because only the door that registers a package knows where it came from.
  
  **What is new on the wire.** `GET /api/v1/packages` and `GET /api/v1/packages/:id` serve two declared keys on every row:
  
  - `source` names the package's origin. `code` means the deployment's own code registered it (a `defineStack()` host, a plugin's bundled manifest, a platform package). `marketplace` means the marketplace install-local plugin installed it, and that holds after a restart too, when the plugin rehydrates it from its ledger. `authored` means it is a database-authored package (a Studio base, a duplicate, an HTTP install), including after the restart that rehydrates it from `sys_packages`. The door that registers the package stamps the value. No reader derives it.
  - `writable` is the server's own writability verdict (ADR-0070 D2), served on these rows since #14375 and now declared. It is computed per read and never stored, so it is declared on the served row (`InstalledPackageAtEitherStageSchema`) and not on the registry record.
  
  FROM → TO for a reader of these rows:
  
  | you did | do instead |
  | --- | --- |
  | treated `writable: true` as authored, and looked up each non-writable row in the marketplace's installed list (the control plane's, else install-local's) to tell marketplace from code | read `row.source` |
  | read the undeclared `writable` | read the declared `writable` (unchanged value) |
  
  The two keys are separate statements: `source` says where the package came from, and `writable` says what this server lets an org do to it.
  
  **`InstalledPackageSchema` requires `source`.** It is `InstalledPackageSourceSchema`, exported from `@objectstack/spec/kernel`. A row without it, or with a value outside the closed set, is refused at the `source` key.
  
  **API change for code that registers packages (`@objectstack/objectql`).** The registry records the origin and never infers it:
  
  | you wrote | write instead |
  | --- | --- |
  | `registry.installPackage(manifest)` | `registry.installPackage(manifest, 'code')` (or `'marketplace'` / `'authored'`, whichever is where the package came from) |
  | `registry.installPackage(manifest, settings, scope)` | `registry.installPackage(manifest, source, settings, scope)` |
  | `ctx.getService('manifest').register(artifact)` for a marketplace install | `ctx.getService('manifest').register(artifact, { source: 'marketplace' })` |
  
  `SchemaRegistry.installPackage` throws a `TypeError` naming the closed set when `source` is missing or unknown, before anything is recorded. `ObjectQL.registerApp(body, scope?, source?)` and the `manifest` service record `'code'` when no source is given. They accept `'code'` or `'marketplace'` and refuse `'authored'`. The `IObjectQLEngine` registry contract (`@objectstack/spec/contracts`) declares the same `installPackage(manifest, source, settings?)`.
  
  **The one-line fix:** pass the package's origin as `installPackage`'s second argument.
  
  Readers: objectui's Setup → Packages Source column and its `?source=` filter (it switches from the two-read join to `source` in its own follow-up), and the client SDK's `packages.list()` / `packages.get()` row types.
  
  <!-- adr-0087: registered installed-package-row-source-required, registry-install-package-source-argument -->
- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- 361a1c4: feat(client): `meta.publishItem` can name the package whose pending draft it promotes (`packageId`, sent as `?package=`), so a caller can follow the `?package=` remedy the per-item publish door prescribes when it refuses a publish that names no package (#23658)
  
  Clause-②: yes (widening)
  
  **What is new.** `meta.publishItem`'s options gain `packageId?: string`, sent as `?package=<id>` on `POST /api/v1/meta/:type/:name/publish`. The name, the query key and the omission rule are the ones `saveItem`'s and `deleteItem`'s `packageId` already use: only a non-empty id reaches the wire, and `undefined` and `''` send nothing.
  
  **Why.** A metadata item can hold one row per package (ADR-0048). A per-item publish that names no package promotes the draft a draft save naming no package writes, and the door refuses it in two states, each with `?package=` as the remedy and nothing published: `409 RESOURCE_CONFLICT` when two or more packages hold the item, and `404 NO_DRAFT` when the item's one package holds no draft and another package's draft is stored. This client had no option for it, so an SDK caller (an agent, the CLI, an app) could not do what the refusal said.
  
  FROM → TO:
  
  ```ts
  // FROM: refused 409 RESOURCE_CONFLICT when two packages hold the item, with no way to name one
  await client.meta.publishItem('view', 'shared_grid');
  
  // TO: promotes com.acme.crm's pending draft into com.acme.crm's active row, and no other package's draft
  await client.meta.publishItem('view', 'shared_grid', { packageId: 'com.acme.crm' });
  ```
  
  **Unchanged.** A publish without `packageId` sends the same request as before: no query string, and the body `{ message }` when a message is given, `{}` otherwise. `packageId` combines with `message`, which still rides the body. The environment-scoped `client.environment(id).meta` declares no `publishItem`, and this release adds none.

### Patch Changes

- a1285f2: feat(cli): `os meta delete` and `os meta register` take `--package <id>`, so a CLI user can follow the `409 RESOURCE_CONFLICT` remedy the metadata doors prescribe for an item two packages hold (#23350)
  
  Clause-②: yes (widening)
  
  **What is new.** Both commands declare an optional `--package` flag, a package id such as `com.acme.crm`, and forward it verbatim as the SDK's `packageId`, sent as `?package=<id>`:
  
  ```bash
  os meta delete view shared_grid --package com.acme.crm              # removes com.acme.crm's row of the item, no other package's row
  os meta register view --data view-def.json --package com.acme.crm   # writes com.acme.crm's row of the item
  ```
  
  **Why.** A metadata item can hold one row per package (ADR-0048). When two or more packages hold an item, the reset door `DELETE /api/v1/meta/:type/:name` and the save door `PUT /api/v1/meta/:type/:name` both refuse a request that names no package, with `409 RESOURCE_CONFLICT`. The refusal names the packages and prescribes `?package=`. Neither command could send it, so a CLI user was told to do something the CLI could not do.
  
  **Unchanged.** Without `--package`, both commands send the same request as before: `os meta delete` adds no query string unless `--draft` is given, and `os meta register` saves active with no query string. `--package` combines with `--draft` and `--if-match` on `os meta delete`. An empty `--package` (for example `--package "$PKG"` with `PKG` unset) is refused before anything is sent, as an empty `--if-match` already is, because a package-less request is not always refused: the server may resolve it to a row the operator did not mean.
  
  **`@objectstack/client` (patch).** The `DeleteMetaItemOptions` docblock now names the reset door's carriers (`If-Match`, `state`, `package`, `dropStorage`, `member`) instead of stating a count that had gone stale. No type or behavior changes.
- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [086fa46]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [daafae6]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [4feb2d0]
- Updated dependencies [1ac24f2]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [c03077e]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2

## 18.0.0-next.1

### Minor Changes

- 4f1e435: feat(client): `meta.deleteItem` can name the package whose row it removes (`packageId`, sent as `?package=`), so a caller can follow the `409 RESOURCE_CONFLICT` remedy the reset door prescribes for an item two packages hold (#23293)
  
  Clause-②: yes (widening)
  
  **What is new.** `DeleteMetaItemOptions` gains `packageId?: string`. Both `deleteItem` declarations take it, the unscoped `ObjectStackClient.meta` and the environment-scoped `client.environment(id).meta`, and send it as `?package=<id>` through the one query builder they share. The name, the query key and the omission rule are the ones `saveItem`'s `packageId` already uses: only a non-empty id reaches the wire, and `undefined` and `''` send nothing.
  
  **Why.** A metadata item can hold one row per package (ADR-0048). The REST reset door `DELETE /api/v1/meta/:type/:name` reads `?package=` and refuses a delete that names no package of an item two or more packages hold, with `409 RESOURCE_CONFLICT`. The refusal names the packages and the remedy, which is to name one with `?package=`. This client had no option for it, so an SDK caller (an agent, the CLI, an app) could not do what the refusal said.
  
  FROM → TO:
  
  ```ts
  // FROM: refused 409 RESOURCE_CONFLICT when two packages hold the item, with no way to name one
  await client.meta.deleteItem('view', 'shared_grid');
  
  // TO: removes com.acme.crm's row of the item and no other package's row
  await client.meta.deleteItem('view', 'shared_grid', { packageId: 'com.acme.crm' });
  ```
  
  **Unchanged.** A delete without `packageId` sends the same request as before: no query string unless `state: 'draft'` is set, and no header unless `ifMatch` is set. `packageId` combines with `ifMatch` and `state` (`?state=draft&package=<id>`). `?dropStorage` is still not an option.

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [87e902d]
- Updated dependencies [777eed2]
- Updated dependencies [ed03834]
- Updated dependencies [5f37d36]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 6a3fe25: feat(spec,service-storage,client)!: one upload-scope list — the upload requests' `scope` and the SDK's `storage.upload` close to the new `UploadScope` enum, the `sys_file` scope select is built from it, and the upload doors answer any other scope with `400` naming the allowed values instead of `500 INTERNAL` (#22470)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered upload-request-scope-closed -->
  
  **BREAKING** — an accept-set narrowing on a published request contract and on the SDK method that sends it, shipped as `minor` under the launch-window convention for accept-set narrowings, plus one new export.
  
  The presigned and chunked upload requests declared `scope` an open string, while the stored file record (`sys_file.scope`, a closed select) only ever took `user`, `tenant`, `private`, `temp` and `attachments`. Any other value reached the `sys_file` insert, the data engine refused it as an invalid option, and the upload door answered that caller error as `500 INTERNAL`, with a message telling the operator to restore the data engine.
  
  ### What changes
  
  - **`UploadScopeSchema` / `UploadScope`** (`@objectstack/spec`, new, exported from `@objectstack/spec/api`): the upload-scope vocabulary, declared once — `user`, `tenant`, `private`, `temp`, `attachments`. It is a different list from `StorageScopeSchema`, which classifies a storage configuration and is not read by any upload.
  - **`GetPresignedUrlRequestSchema.scope` and `InitiateChunkedUploadRequestSchema.scope`** read it. The default stays `user`. A literal outside the list fails `tsc`, and a parse refuses it on the `scope` key.
  - **`client.storage.upload(file, scope)`** (`@objectstack/client`): the `scope` parameter is typed `UploadScope` instead of `string`, default `user` unchanged, so a scope outside the list fails `tsc` at the SDK call. `client.storage.getPresignedUrl` and `client.storage.initChunkedUpload` take the request types above and narrow with them.
  - **The `sys_file` scope select** (`@objectstack/service-storage`) takes its options from the enum, in its order, with the same labels. The stored values do not change.
  - **The presigned upload door and the chunked upload door** answer a scope outside the list — any string, a case variant, `null`, a number — with `400 INVALID_REQUEST`, naming the allowed values, before a file record, a session record, an upload URL or a backend upload exists. `public` is refused by the same gate and keeps its remedy (`acl: 'public_read'` on the stored file record). An omitted scope is the default `user`, as before. A real data-engine fault still answers `500`.
  
  ### FROM → TO
  
  | before | what to write instead |
  | --- | --- |
  | an upload naming a scope outside the list (a key prefix such as `avatars`, a folder, a record path) | one of `user`, `tenant`, `private`, `temp`, `attachments`, or no `scope` for the default `user` |
  | `client.storage.upload(file, scope)` called with a `scope` typed `string` (`@objectstack/client`) | pass one of the five, or type the value `UploadScope` (`import type { UploadScope } from '@objectstack/spec/api'`) |
  | a caller passing a scope typed `string` into either upload request | type it `UploadScope` |
  
  **The one-line fix: send one of the five upload scopes, or none.** `attachments` is for a file whose referrers are record attachment rows (it is what orphan tombstoning reads); `temp` for a scratch file; otherwise `user` or `tenant`.
  
  **No stored file record moves**: no upload naming another scope ever succeeded, so no stored record carries one.
  
  ### The kit
  
  - **D3 entry `upload-request-scope-closed`** carries the judgement no rewrite can make: which scope a file that was sent under a free name really belongs under. No D2 conversion: no metadata type carries the upload request, so `os migrate meta` has no authored source to rewrite.
  - **Liveness.** No ledger row: the liveness ledger walks metadata types, and no metadata type carries the upload request.
- 490cb6d: A write answer now carries the advisory validation-rule hits of that write as `warnings`
  
  Clause-②: yes (widening)
  
  A `severity: 'warning'` or `'info'` validation rule never blocks a write. Until now its hit was only logged on the server, so no client could show the person who saved what the rule says. A create, an update or a clone now answers the hits of that one write, and the validate-only preview reports the same entries.
  
  - **Write answers.** `CreateDataResponseSchema`, `UpdateDataResponseSchema` and `CloneDataResponseSchema` declare an optional `warnings`: one entry per advisory rule hit, carrying the rule's `name` as `rule`, its `severity`, the `field` it is about, the finding `code` and the author-written `message`. The key is absent when there is no hit, so an existing client's reading of the answer does not move. REST relays it in the response body unchanged. The write's status and record are unchanged, and an `error` rule still refuses the write.
  - **One element, shared with the preview.** `ValidateDataIssueSchema` gains optional `rule` and `severity`, set only on an advisory rule hit. It is the element of the new `warnings`. `validateData` appends the advisory hits of the same evaluation to each accepted row's existing `results[].warnings`, after the value-shape findings the deployment admits. An import's dry run copies that array to the row verbatim, as before.
  - **Engine.** `WriteObservabilityOptions` gains `onValidationAdvisory`, an in-process listener beside `onFieldsDropped`, with its event schema `ValidationAdvisoryEventSchema`. The engine calls it once per advisory hit on the write it was passed to: per row on `insert`, and on `update` by id and per matched row of a `multi` update. A nested write a hook or a flow makes inside that write carries its own options, so its hits never reach the outer write's listener or answer. `evaluateValidationRules` returns its advisory hits (an empty array when there are none) instead of `void`.
  - **Unchanged.** Rule semantics, the per-write `warn` log line and the seed and boot load's one summary line per rule are all as before. No authorable key is added: `ValidationRuleSchema` is untouched. A rule whose condition could not be evaluated is not a hit. Its fault text is for the operator, so it stays in the server log only.
  - **Client.** `CreateDataResult`, `UpdateDataResult` and `CloneDataResult` declare `warnings?: ValidateDataIssue[]`.
  
  **For authors.** Nothing to change in metadata. Write each advisory rule's `message` for the person saving the record, because a client can now show it to them.

### Patch Changes

- d112087: docs: the suggested-binding acceptance is deployment-level and takes effect
  
  Clause-②: no
  
  Text only. These are the published sentences that describe what confirming a package's `isDefault` suggestion does. They now match the behaviour `@objectstack/plugin-security` ships in this release.
  
  - `@objectstack/spec`: `ISecurityService.listAudienceBindingSuggestions`, `confirmAudienceBindingSuggestion` and `dismissAudienceBindingSuggestion` keep "writes the binding" for the confirm. The text now also says what that means: a `manage_metadata` holder accepts once for the deployment, `everyone`'s definition is derived again, and a dismiss on an accepted suggestion revokes it. The package-level `isDefault` note keeps "an admin confirms in Setup" and adds who that admin is.
  - `@objectstack/client`: the `security.suggestedBindings.confirm` and `.dismiss` TSDoc.
  - `@objectstack/rest`: the route summaries of the confirm and dismiss routes. Paths and envelopes are unchanged.
  - `@objectstack/cli`: the ownership-inventory citation for `sys_audience_binding_suggestion` now says the record is deployment-level and owned by the Default Organization.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [f6e1d49]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [e5f9f01]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/spec@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0

## 17.7.0

### Patch Changes

- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [9b7a0ef]
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [1c52a5e]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [16eefc6]
- Updated dependencies [6e33b67]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [9f13c94]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [45efcfa]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
- Updated dependencies [72217cd]
- Updated dependencies [72af58c]
- Updated dependencies [1289925]
- Updated dependencies [958cfe2]
- Updated dependencies [ced3e1a]
- Updated dependencies [7d674df]
- Updated dependencies [3f1bc81]
- Updated dependencies [72f3c74]
- Updated dependencies [529d971]
- Updated dependencies [16d241a]
- Updated dependencies [4331a6b]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
- Updated dependencies [9e9d693]
- Updated dependencies [6ec54f0]
- Updated dependencies [98eb3b9]
- Updated dependencies [a2aadab]
- Updated dependencies [fe10172]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [045f764]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [a0176ef]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [d16b9fb]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0
  - @objectstack/core@17.7.0

## 17.6.0

### Minor Changes

- 12fbb2f: fix(cli)!: `os environments create` no longer takes `--clone-from`, and the client's `environments.create` request no longer declares `clone_from_environment_id` (#21028)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata changes shape and nothing an author wrote in a stack is renamed or removed, so `objectstack migrate meta` has nothing to rewrite. What goes is a CLI flag and one optional key on an SDK request type, both of which the control plane ignored. -->
  
  **BREAKING for scripts that pass `--clone-from`, and for TypeScript callers that pass `clone_from_environment_id`.**
  
  **What changed.** `os environments create --clone-from <id>` used to be accepted. It
  sent `clone_from_environment_id` on the create request, and the control plane never
  read that key: its create schema does not declare it, and an undeclared key is
  stripped unread. So the command answered success and created an EMPTY environment,
  with nothing saying the clone had not happened. Cloning an environment is not
  implemented, so the flag is gone, and so is the key on the request type.
  
  - `os environments create --clone-from <id>` (also spelled `--clone-from=<id>`) is
    now refused by the argument parser (`Nonexistent flag: --clone-from`, exit 2) before
    any request is made. Before, it created an empty environment and exited 0.
  - A create without the flag is unchanged: the request body never carried the key.
  - `@objectstack/client`: `client.environments.create({ … })` no longer types
    `clone_from_environment_id`, so a call that passes it fails to compile, naming the
    key. At runtime the request was never different, because the server dropped it.
  
  **The one-line fix.** Remove `--clone-from <id>` from the command, or
  `clone_from_environment_id` from the object you pass to `client.environments.create`.
  The environment it creates is the same empty one the old call created.
  
  **What is not affected.** Every other flag of `os environments create`, and every
  other field of `client.environments.create`. Starter content is still installed into
  a new environment afterwards, from the App Marketplace (`os package install`).
- d6d6e87: feat(spec,client)!: `ActionSchema` gains `outcomeMessages` — success copy per closed handler `outcome`, interpolating `${result.*}` — and `client.environments.delete` no longer guarantees `message` on its archive answer (#21095)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (runtime-interface-only packages/client/src/index.ts#ObjectStackClient) the one narrowing in this changeset is the declared RETURN type of `ObjectStackClient.environments.delete`, a published SDK method of an exported class: its archive answer's `message` becomes optional, beside a new optional `outcome`. That class is not a Zod schema, not a spec contract, not an object definition and not referenced by one, so `objectstack migrate meta` has nothing to rewrite, and the compiler at the consumer's own read is the channel that reaches every affected consumer. The spec half is a widening only (a new optional key, refused solely where it would be inert), so no stored metadata changes meaning and no ADR-0087 entry is owed for it. The other categories are closed on facts: all three packages publish (not `unpublished`); no ADR-0087 id covers a client return type and this diff adds none (not `registered` / `already-registered`); and the diff touches `packages/spec`, which `type-surface-only` refuses. -->
  
  **BREAKING for TypeScript readers of `client.environments.delete`'s archive answer**: `message` is now `message?: string`. Code that assigns it to a `string` stops compiling at that read. Nothing else in the SDK changes, and the request is unchanged.
  
  **`ActionSchema.outcomeMessages`** (`@objectstack/spec/ui`). A server-executing action can succeed in more than one way: an environment delete archives, finds the environment already archived, defers a purge, or destroys it. One static `successMessage` cannot say which of these happened. The handler now reports a closed `outcome` fact in its success payload, and the action declares the copy for each outcome:
  
  ```ts
  outcomeMessages: {
    archived: 'Environment ${result.environmentId} archived.',
    already_archived: 'Environment ${result.environmentId} was already archived.',
  }
  ```
  
  - Keys are snake_case outcome names; values are `I18nLabel`s. A key that is not snake_case is refused at its own path (`invalid_key`).
  - The key is valid on `type: 'api'` and `type: 'script'` actions only, the two types with a success payload that can carry an `outcome`. It is refused with a prescription on `url` / `modal` / `flow` / `form`, beside `resultDialog` (which suppresses the success toast), and beside `operation: 'update'` (no handler, so no outcome).
  - `successMessage` and each outcome message may interpolate `${result.*}`, the server-response scope `onSuccess.navigate` already declares. This is not a new dialect.
  - The console picks `outcomeMessages[result.outcome]`, falls back to `successMessage`, and then to its default text. The console does not read it yet. Until it does, the key is accepted, validated, translated and extracted, and the liveness ledger grades it `planned`, so `os lint` tells an author who writes it that it is not shown yet.
  
  **Translation.** `TranslationData` carries the copy beside `successMessage`: `objects.OBJECT._actions.ACTION.outcomeMessages.OUTCOME` and `globalActions.ACTION.outcomeMessages.OUTCOME`. Outcome keys there are snake_case too. `translateAction` overlays them per outcome (object-scoped first, then global) and only for outcomes the action declares. `os i18n extract` emits one key per declared outcome.
  
  **`client.environments.delete`** (`@objectstack/client`). The control plane is replacing its English `message` with the closed `outcome` fact: the server returns facts, and the console composes the message in the user's locale. The archive answer declares `outcome?: 'archived' | 'already_archived' | 'purge_deferred'`, and the teardown answer declares `outcome?: 'destroyed'`. Both `outcome` and `message` are optional, because a 200 may carry either one or both depending on which control-plane release answers. To learn what happened, read `deleted` and `purgeDeferred`, which every answer still carries, or `outcome` when it is present.

### Patch Changes

- c8111a5: docs(client): `automation.toggle` says it switches packaged flows only, and names a customer flow's switch (#20726)
  
  `client.automation.toggle` had no docblock of its own: its one line had drifted above an unrelated member. It now says that it switches packaged flows only, and that a flow authored in the deployment is refused with 409 `RESOURCE_CONFLICT`. Such a flow's switch is its `status`, sent with the complete definition through `automation.update`. This is prose only: the method's signature and behaviour are unchanged.
- e4e5222: Provenance comments in `@objectstack/client` were re-anchored
  
  Comment and docblock lines under `src/` that cited tracker numbers which no
  longer resolve on GitHub now cite the commit in this repository's history that
  decided the matter, and say in their own words what was decided. Comments
  only: no request, route, error code, type, export or runtime behaviour changes.
- Updated dependencies [e5c7d07]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
- Updated dependencies [05a7547]
- Updated dependencies [0efbdc3]
- Updated dependencies [c8dd8dd]
- Updated dependencies [03cdb9a]
- Updated dependencies [15b586d]
- Updated dependencies [542670d]
- Updated dependencies [e73ee2d]
- Updated dependencies [92fe081]
- Updated dependencies [c4c68ca]
- Updated dependencies [d78a0bd]
- Updated dependencies [5363e2d]
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [3fbf3ca]
- Updated dependencies [24d521e]
- Updated dependencies [b785c3b]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [ace770d]
- Updated dependencies [ed54768]
- Updated dependencies [99786f9]
- Updated dependencies [63bfe69]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [c8111a5]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [d1633f3]
- Updated dependencies [32d3b3c]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [58a77db]
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [a11faee]
- Updated dependencies [2c1cef3]
- Updated dependencies [27c0cf3]
- Updated dependencies [097ef80]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
- Updated dependencies [682873d]
- Updated dependencies [1bd14c9]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [336e191]
- Updated dependencies [9bdc6d3]
- Updated dependencies [24c554d]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [d2bc644]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [1741c5d]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
  - @objectstack/spec@17.6.0
  - @objectstack/core@17.6.0

## 17.5.0

### Minor Changes

- 6b2ec3b: fix(client): `oauth.applications.register` declares `redirect_uris` optional, matching the body schema of the route it posts to (#17215)
  
  `ObjectStackClient.oauth.applications.register` declared `redirect_uris` **required**. `POST /api/v1/auth/oauth2/create-client` is mounted verbatim from `@better-auth/oauth-provider`, and that route's body schema declares the member **optional** — so a request the route accepts had no spelling through this SDK. The caller never got a wrong answer; they got a call they could not write.
  
  ## What changes for a caller
  
  Nothing they have to do. Every existing call still compiles — this only *adds* spellings:
  
  ```ts
  // now expressible, and accepted by the route:
  await client.oauth.applications.register({ client_name: 'My App' });
  
  // unchanged, and still the right call when you have redirect URIs:
  await client.oauth.applications.register({
    client_name: 'My App',
    redirect_uris: ['https://app.example.com/cb'],
  });
  ```
  
  ⛔ Not breaking in this direction — relaxing a required member to optional keeps every existing call valid. Tightening it back later would be breaking, which is why the parity is now pinned.
  
  ## Measured at runtime, not read off a `.d.ts`
  
  The vendor body schema was re-introspected the way the card's original measurement was taken: instantiate `oauthProvider()`, walk `endpoints`, find the endpoint whose `path` is `/oauth2/create-client`, read `options.body`. At the installed **1.7.3** (the card measured 1.7.2; the package has since moved) the object still declares **21 members and every one of them is optional**, and `body.safeParse({ client_name: '…' })` succeeds with `redirect_uris` absent.
  
  ⚠️ Optional does **not** mean an empty array will do: the vendor refuses `[]`, so when the member is present it must be non-empty. Omitting it and passing `[]` are different requests and only the first is legal. Nor does it mean a client registered without redirect URIs is *usable* — it cannot complete an `authorization_code` flow. The type states what the route accepts, never that every accepted call yields a client fit for every grant; the docblock now says both.
  
  ## Why it was required, for the record
  
  Not as a guard. It is residue from the method's first commit, which declared `client_name` required too; the same-day follow-up relaxed `client_name` and left this one behind. No comment, test, ADR or review thread ever asserted a reason for it — which is exactly why it read as a defect to the next auditor.
  
  Nothing else on the signature moves: the other ten members are byte-identical.
- cb04f45: fix(client): `organizations.invitations.resend` forwards `teamId`, so resending a team invitation keeps its team (#17274)
  
  `resend` has declared `teamId?: string | null` since the `organizations.*` family's first commit and has never forwarded it. The re-invite it issues carried `email`, `role` and `organizationId` only, so a caller resending a TEAM invitation passed the team, the compiler accepted it, the request succeeded — and the invitation landed with no team. Nothing refused, nothing warned, and the success path carried no trace of the loss. The published type is the contract a caller reads, and it promised a placement the call could not make.
  
  **Which of the two repairs this is, and what decided it.** The card left the direction open between forwarding the member and deleting it, and required the endpoint to be DRIVEN rather than read off the vendor's types. Driven — a real `AuthManager` (better-auth 1.7.3, organization plugin, `teams: { enabled: true }`, the posture `auth-manager.ts` hard-wires) over a real `SqliteWasmDriver`, with the SDK's own `fetch` handing each `Request` to `AuthManager.handleRequest`:
  
  | body sent to `POST /organization/invite-member` | answer |
  |:--|:--|
  | `{ …, teamId: '<a real team>' }` | `200`, and the invitation's `teamId` is that team |
  | `{ …, teamId: 'team_does_not_exist' }` | `400` `Team not found` (`TEAM_NOT_FOUND`) |
  | `{ …, teamId: null }` | `400` `[body.teamId] Invalid input` (`VALIDATION_ERROR`) |
  | `{ … }` — no `teamId` member | `200`, and the invitation's `teamId` is `null` |
  
  Row 1 settles it: the endpoint accepts a team on this call, the placement is stored on the invitation row and read back by `invitations.list`. Deleting the member would therefore have removed a capability the wire really has, so it is forwarded.
  
  **It is not forwarded verbatim, and rows 3 and 4 are why.** `null` is this SDK's own spelling of "no team" — `invitations.list` answers `teamId: string | null`, and handing that object straight back to `resend` is the ordinary way to resend. The vendor's spelling of the same fact is ABSENCE. A bare spread would put `teamId: null` on the wire and convert today's silent drop into a `400` for every round-tripping caller: a second defect wearing the fix's clothes. So `invite` lifts `teamId` out of the spread and sends it only when it is a string; `null` and an omitted member both send no `teamId` at all. ⛔ Nothing else is normalised — an unknown id keeps reaching the vendor, because `TEAM_NOT_FOUND` is the loud refusal that replaces the silent drop.
  
  **`organizations.invite` gains the same `teamId?: string | null` member.** It is the only route `resend` has to the wire, and declaring the member is what lets the placement be typed rather than smuggled. Purely additive on a published request type: every existing call compiles and sends byte-identical requests, which the sibling byte pins on `invite` assert unchanged.
  
  `resend` also stops spelling its own `role ?? 'member'` and takes `invite`'s default instead — one family, one substitution, no second copy to drift. Behaviour-neutral: an omitted or explicitly-`undefined` `role` still reaches the wire as `'member'`, in the same position, and a caller-named role still survives.
  
  Pinned in `packages/client/src/organization-invitation-resend-team-placement.test.ts`: the placement over the real vendor, its read-back through `list()`, the `TEAM_NOT_FOUND` refusal, the `null` round trip that fails on the verbatim forward, and full-string equality on the request bytes for both methods.
- be7382d: fix(client): the four `packages` READ members declare the stage their door is declared at (#17536)
  
  Clause-②: yes
  
  **BREAKING** for TypeScript consumers — a published TYPE-surface WIDENING, shipped as `minor` under the launch-window convention (`check-changeset-no-major` refuses `major` until GA; breaking-ness is carried by this banner and the ADR-0087 disposition below, never by the level). No runtime behaviour changes, and none is possible here: only a declaration moved, and the values these four methods resolve to are the values they have always resolved to.
  
  `ObjectStackClient.packages.list` / `.get` and their `ScopedEnvironmentClient` twins returned `InstalledPackage` — the AUTHORING manifest stage, imported from `@objectstack/spec/kernel`. Since PR #17517 both read doors have been declared at EITHER stage: `ListInstalledPackagesResponseSchema.packages` is `z.array(InstalledPackageAtEitherStageSchema)` and `GetInstalledPackageResponseSchema.data` is that same schema. ⇒ A response the server is declared able to send was one this SDK's own types said could not arrive.
  
  `packages/spec` is the one contract between producers and consumers, and `packages/client` is a consumer of it, so the consumer's declaration is what moves. All four now declare `InstalledPackageAtEitherStage` from `@objectstack/spec/api`.
  
  **What the union is.** It is a union over the two manifest stages — `InstalledPackageSchema` and `AssembledInstalledPackageSchema` — which differ in exactly one key, `manifest`. Every other member of the row (`id`, `name`, `version`, `status`, `enabled`, `installedAt`, …) is common to both branches and reads exactly as it did, so code that reads only those members needs no change at all.
  
  **Where the RUNTIME and the TYPE disagree, measured at this head.** The runtime schema is the strict half: `InstalledPackageAtEitherStageSchema.safeParse(row)` answers `success: false` for a row whose `manifest` belongs to neither stage — measured on a `{ bogus: 1, objects: 'not-even-an-array' }` manifest and on an empty `{}` one. The published TYPE is NOT that strict: on the assembled branch `manifest` is declared `Record<string, unknown>`, so both of those same rows COMPILE against the declared return type. ⛔ Do not read this widening as a type-level guarantee about `manifest` — the guarantee is the parse's. The type-level tolerance is a known gap, tracked as **#19324**; its root cause is the deliberate `z.ZodType<Record<string, unknown>, …>` annotation at `packages/spec/src/stack.zod.ts:1283` (#14513 — TS7056 and a declaration-chunk ceiling), and it is ⛔ not this change's to fix. It is recorded as a pin in `packages/client/src/return-type-precision.test.ts`, which reddens the day the gap closes.
  
  **What a consumer does, concretely.** A member read off `manifest` on the union arrives as `unknown` (measured: `pkg.manifest.objects` is `unknown`). ⇒ a caller that reaches INTO `manifest` narrows by PARSING the row with a `packages/spec` schema and reading the parse's output:
  
  ```ts
  import { AssembledInstalledPackageSchema } from '@objectstack/spec/api';
  import { InstalledPackageSchema } from '@objectstack/spec/kernel';
  
  const row = await client.packages.get(id);
  const parsed = AssembledInstalledPackageSchema.safeParse(row);
  if (parsed.success) {
    // parsed.data.manifest — the ASSEMBLED stage, object definitions
  } else {
    const authoring = InstalledPackageSchema.parse(row);
    // authoring.manifest.objects — the AUTHORING stage, glob strings
  }
  ```
  
  ⛔ Do NOT narrow with `Array.isArray(pkg.manifest.objects)`, or with any other structural guess. It separates the stages on NEITHER level: at the type level `pkg.manifest` is the same union inside both branches of that `if`, and at runtime BOTH stages' `objects` are arrays — `z.array(z.string())` at the authoring stage against `z.array(ObjectSchema)` at the assembled one. (Measured: a row carrying no `objects` at all parses as either stage, which is the right answer for it — the key such a guess would read is not there.)
  
  In this repository the whole consumer cost is zero sites outside `packages/client` itself: no other workspace package calls either read member.
  
  **The WRITE members did not move** and stay declared at the authoring stage — all four of them: `install`, `enable`, `disable`, `update` still answer `Promise<InstalledPackage>`. `install` answers the row its own request contract produced (`PackageInstallRequestSchema` declares `manifest: ManifestSchema`), and PR #17517 moved the read doors alone. That asymmetry is the measurement, not an oversight, and it is pinned.
  
  The type is reached the same way `InstalledPackage` always was, from `@objectstack/spec` rather than re-exported here: this SDK has never re-exported the package row, and this change does not start.
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable moves. No metadata key, no authored property, no config field, no accepted request shape and no stored artifact changes spelling or shape: the edit is four declared RETURN TYPES on one SDK class pair plus their docblocks, so `objectstack migrate meta` has nothing to rewrite, `spec-changes.json` has nothing to project and the upgrade guide has no row to gain. The party addressed is a TYPESCRIPT CONSUMER and the delivery channel is the compiler at their own call site — the audience the ADR-0087 ledger explicitly does not serve. The "what a consumer does" paragraph above is a source-code statement about narrowing a union, not a stored-metadata rewrite, which is the distinction #13080 records this refusal cannot make on its own.
       `type-surface-only` is NOT claimed here, and it is unavailable on the merits rather than on a resolution defect — measured by driving the gate, not assumed. That category was added for a published TYPE-surface NARROWING, and its predicate 4 (`narrowed-from-erased`) reads the base annotation through `isErasedType`, whose line is "the type IS `any` / `unknown`". At the merge base all four members carried a CONCRETE annotation (`Promise<InstalledPackage>`, `Promise<{ packages: InstalledPackage[]; total: number }>`), so nothing moved off an erased type; and this change runs in the opposite direction from the one the category names. The **BREAKING** banner is carried rather than dropped — that erosion is exactly what #13080 was filed about. -->
- 62a6dc3: **BREAKING** — `client.environments.updateVisibility(id, visibility)` is REMOVED from the published SDK surface.
  
  Clause-②: no
  
  A `major`-class change, recorded as `minor` under the launch-window convention. Director-seat decision batch #132 item 1, maintainer 「同意」, 2026-09-13; ADR-0049 enforce-or-remove.
  
  **Why.** The method's only behaviour was a write the control plane refuses. It PATCHed the generic `/api/v1/cloud/environments/:id` route with `{ visibility }`, and `visibility` is one of the server-owned columns that route rejects — the same accept-set (`display_name`, `is_default`, `metadata`) the `update` docblock already records. Its own docblock described a whole capability ("`public` lists the environment and freely exposes all revisions") that does not exist. The 2026-09-12 maintainer ruling keeps `visibility` server-owned and forced to `private` until the public-listing feature ships, at which point that capability arrives on its **own** endpoint rather than on this generic update — so this method was never going to be its carrier, even once it lands. A published method that is known never to be implemented is removed rather than left throwing forever.
  
  ## No FROM → TO mapping, and why this section is not one
  
  There is no replacement to rewrite a call into, and stating one would be false. **Delete the call.** No behaviour is lost: the write it issued was already refused. The channel that reaches every affected consumer is the compiler, at their own call site — strictly more precise than any prose here. When the public-listing endpoint ships, a NEW method is written against it; ⛔ restoring this signature would re-declare the refused generic-update write.
  
  `objectstack migrate meta` has nothing to reach: an SDK call site is source code, not stored metadata, so no ADR-0087 conversion entry and no migration-chain step can act on it.
  
  Also in the same change: `packages/runtime/src/http-dispatcher.ts` loses an orphaned control-plane route-table docblock that documented routes that file does not serve — `/cloud/*` is skipped there, and the table repeated the corrected accept-set. Comment-only; no runtime byte moves.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/client/src/index.ts#ObjectStackClient) the removed member is a published runtime SDK method with no metadata surface — no Zod schema, no `packages/spec` declaration, no stored representation — so `objectstack migrate meta` has nothing to rewrite and the compiler is the notification channel; the retirement's structured TODO (surface, reason, acceptance) is left at the removal site in `packages/client/src/index.ts` -->
- e6c34f6: The identity read routes now serve what `@objectstack/spec/identity` declares: `metadata` arrives DECODED on every organization route that reads the row back, and `updatedAt` is declared optional on `Organization` / `Member` / `Invitation` — the shape better-auth's own serializer documents (#18728).
  
  Clause-②: yes (widening) — `updatedAt` moves from required to optional on three published schemas, so the set a consumer may hand to `OrganizationSchema` / `MemberSchema` / `InvitationSchema` grows by exactly one shape: the key being absent. Nothing previously admitted is refused, nothing is renamed, and no producer is required to write it. Contract-review tier.
  
  Three published schemas could not parse a served response. `OrganizationSchema` declared `updatedAt` required and `metadata` an object; the four organization read routes (`setActive`, `get`, `delete`, `list`) carried no `updatedAt` at all and served `metadata` as the stored JSON text. `@objectstack/client` had recorded that as three 「not relayed」 notes rather than as a defect, and with zero in-repo consumers nothing went red — the audience was entirely external. Maintainer ruling C (batch #158 item 4) fixed the producer and made the one remaining key conditional on a measurement, which is what decided each half:
  
  - **`metadata` is decoded at the producer, unconditionally** — it is our column. plugin-auth's data adapter decodes `sys_organization.metadata` out of its stored JSON text on its READ verbs, so all four routes serve the object the spec declares, and an unset column is OMITTED rather than sent as `null`. ⛔ The write verbs are deliberately untouched: better-auth's own organization adapter decodes the `create` / `update` echoes itself and discriminates on the value still being a string, so decoding there would fold the create echo's `metadata` to `undefined`. Both directions are pinned.
  - **`updatedAt` aligns to the documented wire** — ruling C's own fallback A, and its two conditions were measured against the installed better-auth 1.7.3 rather than assumed. The routes are better-auth's endpoints mounted through a single catch-all, each answering `ctx.json(...)` with no ObjectStack post-processing; and the vendor's `organization`, `member` and `invitation` models declare no `updatedAt` field, while its adapter factory's output transform iterates the declared fields only, so an undeclared column is dropped before any route sees it. Control, in the same file: the vendor's `team` and `organizationRole` models DO declare `updatedAt`, so the absence is a reading. For `member` and `invitation` there is additionally no column to serve — `sys_member` and `sys_invitation` are `managedBy: 'better-auth'`, the one disposition under which the platform injects no audit family, and neither declares `updated_at` itself.
  - **`@objectstack/client` relays the schemas.** `OrganizationWire` is the spec's `Organization`, `OrganizationMemberWire` is `Member`, and `OrganizationInvitationWire` is `Invitation` with `status` narrowed per route plus the three members the platform adds on top (`teamId` and the two ADR-0105 D8 placement fields, which the non-strict schema strips). The three 「not relayed」 notes are gone.
  - **The negative controls are the point.** "The client relays the spec schemas" and "the client stopped validating" look identical from a green positive test, so every accepted body is paired with a refused one — a required field genuinely missing, `metadata` still arriving as the stored JSON TEXT, and a `createdAt` or `updatedAt` present but not a datetime. `.optional()` widened the accept set by absence ONLY; a value that is there is still held to `z.string().datetime()`.
  
  **Not declared breaking, and the reason is the repo's own criterion** rather than the level being convenient. AGENTS.md binds the breaking class to removing or renaming something an author can write, and to the `(narrowing)` arm of the clause-② pair. Neither holds here: nothing is removed, renamed or retired; the one `packages/spec` edit only widens an accept set; and the `metadata` half is a producer brought into line with a contract this package has published all along — `OrganizationSchema.metadata` has declared an object since it was written, and the client's own comment called the served text 「not relayed」 rather than a shape anyone was promised. No ADR-0087 disposition is claimed because no breaking change is declared: no authored metadata moves, so `objectstack migrate meta` has nothing to visit, `spec-changes.json` has nothing to project and the upgrade guide has no row to gain. These three schemas are not metadata types — not in `DEFAULT_METADATA_TYPE_REGISTRY`, no authorable surface. ⚠️ Stated here rather than assumed silently, because it is the one judgement in this diff that the contract review the `Clause-②: yes` declaration commissions should confirm.
  
  **What a consumer notices**, and where it is delivered: `organization.metadata` was the stored JSON text and is now the decoded object, so a caller that decoded it itself drops that step.
  
  ```ts
  // before — the caller decoded what the route sent
  const meta = JSON.parse(org.metadata ?? '{}');
  // after — the producer decoded it; the key is ABSENT when unset
  const meta = org.metadata ?? {};
  ```
  
  The channel that reaches that caller is the compiler, on the line that used to work: `JSON.parse` no longer accepts the value. `updatedAt` needs nothing in either direction — it was never on this family's wire, so no caller can have been reading a value, and the declaration now says so out loud instead of promising one.
- 0b4022b: feat(automation): `GET /automation/:name/runs` retires `cursor` and computes `hasMore` (#19543)
  
  This door declared a pagination parameter it never spent and then reported, as a
  literal, that there was nothing more to fetch. Both halves are closed here, per
  the maintainer-approved ruling of 2026-09-21 (decision batch #204 item 2,
  letter C of three).
  
  **BREAKING** — `cursor` no longer parses on `ListRunsRequestSchema`, its slot
  is gone from `IAutomationService.listRuns`, and `@objectstack/client` no longer
  declares or sends it on any of the three run-list surfaces
  (`automation.runs.list`, `automation.listRuns`,
  `client.environment(id).automation.listRuns`). It was declared on the wire,
  *validated* at the boundary, forwarded into the service contract, appended by
  the SDK, and read by no implementation. No emit site has ever written the
  response half `nextCursor`, and the only ordering this door has is a required
  but non-unique `startedAt` timestamp that nothing ever minted a resume point
  from — so a caller looping "until the cursor runs out" re-read the first and
  only window forever, with no error.
  
  ```
  FROM  ListRunsRequestSchema.parse({ name: 'f', cursor: 'n_007' })
        -> { name: 'f', limit: 20, cursor: 'n_007' }   // forwarded, then dropped
  
  TO    ListRunsRequestSchema.parse({ name: 'f', cursor: 'n_007' })
        -> throws: '`cursor` was removed from GET /api/v1/automation/:name/runs in
                    @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) …'
  ```
  
  `cursor` is a `retiredKey()` tombstone rather than a deletion: the request
  schema is not `.strict()`, so a bare deletion would have made Zod silently strip
  whatever a generated client kept sending — a clean parse and a parameter that
  never takes effect, which is this defect re-created one layer down (ADR-0104).
  Writing the key is now a `tsc` error and a parse error carrying the
  prescription.
  
  **The SDK is retired in the same stroke, and that is what makes the sentence
  above true.** Retiring the key in the schema alone would have left the one
  generated client this repo ships typing it `string` and sending it into a route
  that no longer reads it — the exact ADR-0104 shape the tombstone exists to
  prevent, re-created one layer down, for the channel most callers actually reach
  this door through. So the option is gone from all three surfaces and no
  `?cursor=` is appended on any of them; an untyped caller cannot smuggle it past
  the retired schema either, which is pinned. Same call as when #6361 retired the
  notifications `cursor`: the client dropped the option and recorded the removal
  in its docblock.
  
  ```
  FROM  client.automation.runs.list('f', { limit: 5, cursor: 'abc' })
        -> GET …/automation/f/runs?limit=5&cursor=abc   // the key is dropped server-side
  
  TO    client.automation.runs.list('f', { limit: 5 })
        -> GET …/automation/f/runs?limit=5
        // `{ cursor }` is now a TS2353 excess-property error; widen `limit`
        // (1..100) and read `hasMore` instead.
  ```
  
  **⛔ `limit` is NOT retired, and its `.default(20)` stays.** The sibling
  `/packages` door retired *its* `limit` alongside `cursor` (#17667) because
  nothing read it. That does not transfer, and the ruling says so explicitly: here
  `limit` is read end to end — the HTTP boundary enforces the declared `1..100`
  range read off the schema itself, the service takes it as an option, and the
  engine spends it as the run store's history window. Retiring it would have been
  a regression, not a narrowing.
  
  **`hasMore` is now computed, and this is a behaviour change callers can see.**
  The door shipped `{ runs, hasMore: false }` with the `false` written as a
  literal, beside a list the engine had already cut with `.slice(0, limit)`. A
  caller asking for one row of a thousand was handed one row and told that was all
  of them. A request whose window is shorter than the matching run set now
  receives `hasMore: true` where it previously received `false`; a caller that
  read `false` as "this is the whole history" was always wrong and is now told so.
  `nextCursor` stays absent — nothing mints one.
  
  Read the new `false` with **one qualification**: unfiltered it is exact, but
  under `?status=` it means "no further match inside the window that was scanned"
  rather than "none exists", because the durable history source has no status slot
  and the window is taken before the filter is applied. Pushing the filter down is
  a `RunStore` contract change this card did not scope. The published
  `RunListResult.hasMore` docblock and the response schema's own description both
  carry that qualification, so a consumer meets it where they meet the field.
  
  **How truncation is established, because the obvious signal is wrong.**
  `runs.length === limit` cannot tell a flow holding exactly `limit` runs from one
  holding ten thousand; the two windows are byte-identical. So
  `AutomationEngine` over-reads its history source by exactly one row and compares
  the merged, filtered, ordered set against the caller's window.
  `RunStore.listHistory`'s signature is deliberately unchanged — over-reading is
  expressible in the `limit` it already takes.
  
  **New:** `IAutomationService.listRunsPage`, an optional member returning
  `{ runs, hasMore }` (the shape `IExportService.listExportJobs` already uses,
  minus the cursor nothing mints), plus the exported `RunListResult`. The engine
  implements it and `listRuns` is its `runs` half, so there is one implementation
  and no second copy to rot. A deployment whose automation service does not
  implement it answers `501` naming the member, never a `200` carrying a guessed
  `hasMore`.
  
  **One strictness regression, stated because it reverses a recorded decision.**
  `?cursor=a&cursor=b` used to answer `400 VALIDATION_FAILED` and now answers
  `200` with the key ignored, like any other unrecognised query name. #7300
  validated the key rather than deciding it, so that a future cursor
  implementation would not be the one to discover the type was unenforced; this
  ruling decides it instead — there will be no cursor implementation on this
  door — so the refusal would be validating a key the contract no longer has.
  This route declares no closed query-parameter set, so an unrecognised name has
  never been refused here on its own account.
  
  Clause-②: yes
  
  <!-- adr-0087: registered automation-runs-cursor-retired -->
- 3875ae6: feat!: retire the `GET /api/v1/automation` flow list in favour of `GET /api/v1/meta/flow`; `ListAiConversationsResponse` declares `hasMore` (#19543)
  
  **BREAKING** — two sibling list doors that declared paging nobody honoured.
  
  **The flow list is retired, with no alias and no transition window** (maintainer
  ruling: 「退役，统一走 /meta/flow」). Its contract described a capability no build
  ever delivered: the request declared `status`, `type`, `limit` (default 50) and
  `cursor`, and the route read none of them; the response declared `FlowSummary`
  rows with `total`, `nextCursor` and `hasMore`, and the route answered bare flow
  names beside a literal `hasMore: false`. Measured before removal on the main branch
  of this repository and cloud, and on objectui at its pinned commit and at main:
  zero callers of the route or of `client.automation.list` outside their own tests,
  while the Console flow-runs page and the Setup packaged-automation page already
  read `GET /api/v1/meta/flow`.
  
  FROM → TO, per surface:
  
  - `GET /api/v1/automation` (and its environment-scoped twin) → no longer mounted
    for `GET`. `POST /api/v1/automation` (create a flow) still lives at that path, so
    on the default Hono host a `GET` there answers the host's standard method
    mismatch — `405 METHOD_NOT_ALLOWED` with `Allow: POST` — the same answer any
    POST-only path gets. A transport that forwards every automation path to the
    dispatcher (the `@objectstack/hono` catch-all) is told the domain does not handle
    it and answers its own not-found `404`. Fix: read `GET /api/v1/meta/flow`;
    flows are metadata (ADR-0106), and it answers full definitions, so map each item
    to its `name` if you only need names. Per-flow runtime enablement and trigger
    binding is `GET /api/v1/automation/_status`, unchanged.
  - `client.automation.list` (`@objectstack/client`) → removed; calling it is a
    compile error. Fix: `client.meta.getItems('flow')`, or
    `client.automation.getRuntimeStatus()` for the enabled/bound state.
  - `ListFlowsRequestSchema`, `ListFlowsResponseSchema`, `FlowSummarySchema` and the
    types `ListFlowsRequest`, `ListFlowsRequestParsed`, `ListFlowsResponse`,
    `ListFlowsResponseParsed`, `FlowSummary` (`@objectstack/spec/api`) → removed,
    no replacement export (TS2305 on import). Fix: delete the import; the flow
    definition type is `Flow` from `@objectstack/spec/automation`.
  - `AutomationApiContracts.listFlows` → removed; the map has eight entries, none of
    them a `GET` at the bare path. Every other automation route is unchanged.
  
  **`ListAiConversationsResponseSchema` gains a required `hasMore`** (the spec half
  of the same card; the server half is objectstack-ai/cloud#2426). The list is
  declared **newest first** and pages by keyset: `cursor` is the `id` of the last
  conversation the caller already holds, and `hasMore` says whether another page
  follows. `hasMore` is required rather than optional so a server that does not
  compute it is off-contract instead of silently spec-valid; no `nextCursor` is
  declared, because the next cursor is the last conversation's id, already on the
  page. Who notices: code that constructs a `ListAiConversationsResponse` must now
  set `hasMore`, and a response parsed with the schema is refused without it.
  `client.ai.conversations.list()` is unchanged — it still resolves to the
  conversation array.
  
  Breaking ships as `minor` per the launch-window convention
  (`scripts/check-changeset-no-major.mjs`).
  
  **Clause-②: yes (narrowing)** — the conversation list's response surface gains a
  declared `hasMore`; a route, an SDK method, three published schemas with their five
  types and a contract entry are removed, and a conversation-list response without
  `hasMore` is now refused.
  
  <!-- adr-0087: registered automation-flow-list-route-retired -->
- b76aad5: fix(client)!: every `limit` query-parameter emitter sends what the caller wrote, so `{ limit: 0 }` is no longer silently swapped for the server's default window on three methods (#19567)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) a runtime behaviour change in the SDK's query-string building: no spec key, export, type or stored shape is added, removed or renamed, so objectstack migrate meta has nothing to rewrite, and the one caller-side adjustment is to leave limit out rather than pass 0 or null -->
  
  **BREAKING** — a narrowing, shipped as `minor` under the launch-window convention
  (`check-changeset-no-major` refuses `major` until GA; the breaking-ness is carried by
  this banner and the ADR-0087 disposition above, not by the level). A call that used
  to answer `200` can now answer `400`.
  
  **What changed.** The SDK set the `limit` query parameter behind three different
  guards, so one input got a different answer depending on the method. Seven methods
  already sent every value except `undefined`. Three used a truthy test, so `0` and
  `NaN` never left the client and the server answered `200` with its default window —
  rows the caller did not ask for. Four used `!= null`, which dropped an untyped `null`
  as the truthy three did, while the seven others sent it as the text `null`. All
  fourteen emitters now leave only an absent (`undefined`) `limit` off the wire and send
  everything else as written; the door that declares the bound decides. The SDK itself
  still does not validate `limit`.
  
  | method | what changes on the wire |
  |:--|:--|
  | `automation.runs.list` | `0`, `NaN` and `null` are now sent; the door declares `1..100` and refuses all three with `400 VALIDATION_FAILED` |
  | `notifications.list` | `0`, `NaN` and `null` are now sent; the inbox clamps `0` to one row (its declared clamp into `1..200`) and refuses `NaN` / `null` with `400` |
  | `environments.listRevisions` | `0`, `NaN` and `null` are now sent to the control-plane door |
  | `automation.listRuns`, `environment(id).automation.listRuns` | an untyped `null` is now sent and refused with `400` (`0` and `NaN` were already sent) |
  | `data.listImportJobs`, `environment(id).data.listImportJobs` | an untyped `null` is now sent; the door reads it as its default of 50, so the answer does not move |
  
  `meta.getHistory`, `meta.getAudit`, `search`, `ai.conversations.list`,
  `ai.pendingActions.list`, `data.export` and `environment(id).meta.getHistory`
  already sent every value except `undefined`, and are unchanged.
  
  **If you relied on the old behaviour:** a call that passed `limit: 0` (or `null`) to
  mean "the server's default window" should leave `limit` out instead. Every `limit`
  here is typed `number | undefined`, so `null` only reaches these methods through an
  untyped caller.
- 8d1f7ab: feat!: retire the saved-report stack — `sys_saved_report` / `sys_report_schedule`, `/api/v1/reports`, `client.reports`, `IReportService`, the `reports` capability and `@objectstack/plugin-reports` (#20102)
  
  **BREAKING** — the saved-report stack is removed whole, with no deprecation window
  (maintainer ruling 2026-09-25, 「A. 退役」). It persisted a raw object query
  (`object_name` + `{ filter, fields, orderBy, limit, groupBy }`) with a render format
  and an owner, and could e-mail it on a schedule. Measured on the main branch of this
  repository, objectui and cloud before removal: zero callers of the routes, the SDK
  namespace or the service contract outside their own tests, and no app declaring the
  capability.
  
  **NOT affected: the `report` metadata kind.** `ReportSchema`, `defineReport`,
  `/meta/report`, datasets and the analytics service are unchanged. The two shared the
  word "report" and nothing else.
  
  FROM → TO, per surface:
  
  - `requires: ['reports']` → **refused** by `defineStack` (`STACK_CAPABILITY_UNKNOWN`,
    422) with the prescription "requires: 'reports' was removed in @objectstack/spec
    17.5.0 … Delete the token." Fix: delete the token. `os serve` on an older artifact
    that still carries it warns with the same prescription and ignores it; `os validate`
    and `os build` over a plain-object config (no `defineStack` call, so no parse-time
    vocabulary check) report it as a non-fatal capability advisory carrying the same
    prescription, never "check for a typo". The token is
    gone from `PLATFORM_CAPABILITY_TOKENS` and `PLATFORM_CAPABILITY_PROVIDERS`; the new
    `RETIRED_PLATFORM_CAPABILITY_GUIDANCE` (`@objectstack/spec/kernel`) carries the
    prescription.
  - `IReportService`, `SavedReport`, `ReportSchedule`, `ReportQuery`, `ReportFormat`,
    `ReportRunResult`, `SaveReportInput`, `ScheduleReportInput`
    (`@objectstack/spec/contracts`) → removed, no replacement export. Fix: delete the
    import.
  - `SysSavedReport`, `SysReportSchedule` (`@objectstack/platform-objects/audit`) and
    the names `sys_saved_report` / `sys_report_schedule` in
    `PLATFORM_PROVIDED_OBJECT_NAMES` → removed. A stack referencing either name is now
    flagged as a probable typo instead of resolving.
  - `GET|POST /api/v1/reports`, `GET|DELETE /api/v1/reports/:id`,
    `POST /api/v1/reports/:id/run`, `POST /api/v1/reports/:id/schedule`,
    `GET /api/v1/reports/:id/schedules`, `DELETE /api/v1/reports/schedules/:scheduleId`
    → unmounted: each answers the standard unmatched-route `404`, byte-identical to a
    path that never existed. Their nine error codes (`REPORTS_LIST_FAILED`,
    `REPORT_DELETE_FAILED`, `REPORT_GET_FAILED`, `REPORT_NOT_FOUND`,
    `REPORT_RUN_FAILED`, `REPORT_SAVE_FAILED`, `REPORT_SCHEDULE_FAILED`,
    `SCHEDULES_LIST_FAILED`, `SCHEDULE_DELETE_FAILED`) leave `ERROR_CODE_LEDGER` with
    their only emitter.
  - `client.reports.*` (`list`, `save`, `get`, `delete`, `run`, `schedule`,
    `listSchedules`, `unschedule`) → removed. Fix: delete the call. A report is `report`
    metadata, read through `meta.*` and queried through `analytics.*`; a saved ad-hoc
    object query is a ListView on that object.
  - `RestServer`'s constructor keeps the position of the retired saved-report provider,
    typed `undefined`, so no later positional argument re-binds. Pass `undefined` there;
    passing a provider is a compile error.
  - `@objectstack/plugin-reports` → no longer built or published from this repository,
    and `@objectstack/cli` no longer depends on it or mounts it. Fix: remove the
    dependency. There is no successor package and no scheduled-delivery replacement.
  
  **Existing databases.** `sys_saved_report` / `sys_report_schedule` tables in a deployed
  database are left in place, untouched — no backfill, no reaper, no drop — under the
  repository's convention for a retired platform object: the platform never drops a
  table that metadata stops declaring, and `os migrate plan` lists such a table in its
  informational unmanaged-tables section so an operator can decide.
  
  `@objectstack/metadata-protocol` (patch): the `INVALID_SORT` hint for a sort node
  spelled `{ field, direction }` no longer names the retired saved-report contract as
  the source of that vocabulary; it names the better-auth adapter's `sortBy`, which
  still uses it. Code and status are unchanged.
  
  Breaking ships as `minor` per the launch-window convention
  (`scripts/check-changeset-no-major.mjs`).
  
  **Clause-②: yes (narrowing)** — a published capability token, a service contract and
  its types, two platform objects, eight routes, nine registered error codes and an SDK
  namespace are removed; nothing previously refused is now accepted.
  
  <!-- adr-0087: registered saved-report-stack-retired -->
- d61139f: feat(client): a bearer-mode `ObjectStackClient` keeps the session the server rotates it onto (#16534)
  
  Three better-auth routes ROTATE the caller's session on success — they mint a new session, install it in `Set-Cookie` (and, through `bearer()`, in the `set-auth-token` response header), and DELETE the row the caller was presenting:
  
  | route | where the new credential is |
  | --- | --- |
  | `auth.twoFactor.verifyTotp()` on the enrolment lane | body — `token`, and it is the LIVE one (plugin-auth's `two-factor-rotated-token-echo` repairs the vendor's stale echo) |
  | `auth.changePassword({ revokeOtherSessions: true })` | body — `token` |
  | `auth.twoFactor.disable()` | **response header only** — the body is `{ status: true }` |
  
  A browser is carried across all three by its own cookie. A bearer client — this SDK's own mode — kept presenting the DELETED session's token, so its very next call answered `401 UNAUTHORIZED`. Measured against a real `AuthManager` (better-auth 1.7.2) over a real driver, driven through the real `ObjectStackClient`, `login → enable → verifyTotp → disable → deleteUser` could not run to the end without the caller re-seating `client.token` by hand between the steps.
  
  The three methods now adopt the rotated credential themselves, the way `login()` already adopts the token it is handed. The `token` members stay on the wire and stay declared, so a caller that keeps its own credential store is unaffected; what changes is that it no longer has to.
  
  **No public surface moves.** No new export, no new option or flag, no new key on any declared request or response type — the SDK stores a token the server already sends and this package already declares. Graded `minor` rather than `patch` because the published runtime behaviour of three methods moves for existing callers.
  
  ## What does NOT change, deliberately
  
  The adoption is on those three routes only, never in the shared `fetch` wrapper. `set-auth-token` rides **every** response that stages a session cookie — `POST /update-user` stages one to carry the updated user without rotating anything — and it carries the SIGNED `<token>.<sig>` spelling while every JSON `token` echo carries the UNSIGNED one. A wrapper-level read would therefore rewrite the stored credential into a different spelling of the SAME session on ordinary traffic. `auth.me()`, `auth.sessions.list()`, `auth.updateUser()` and `auth.twoFactor.verifyBackupCode()` (which does not rotate — the vendor echoes the session it resolved at entry) all leave the stored credential byte-identical, and that is pinned.
  
  A cookie-only deployment sends no `set-auth-token`; there is then nothing to adopt and `twoFactor.disable()` leaves the stored credential exactly as it was. `changePassword` without `revokeOtherSessions` answers `token: null` and likewise stores nothing.
  
  The three TSDoc warnings that told bearer callers "this SDK does not store it" are updated in the same change.
- 1c4270f: feat(client): `environments.delete` gains `purge` and documents the hosted control plane's two-step delete (#17636)
  
  The hosted control plane's `DELETE /api/v1/cloud/environments/:id` follows cloud ADR-0014: a live environment is **archived**, and only a second call with `?purge=1` on the now-archived environment tears it down. `?force=1` confirms a production environment and is never a purge. The SDK sent `force` only, so an SDK caller could archive an environment but never purge one.
  
  - `opts.purge?: boolean` sends `?purge=1`. It combines with `force`: a production environment is torn down with `{ force: true }`, then `{ force: true, purge: true }`. Calls that pass no options, or `force` alone, build exactly the URL they built before.
  - The return type declares the two answers the route actually sends, discriminated by `deleted`:
    - archive: `{ environmentId, deleted: false, archived: true, purgeDeferred, retentionDays, warnings, message }`
    - teardown: `{ environmentId, deleted: true, purged: true, warnings }`
  
    Both members carry every key the old declaration named (`deleted`, `environmentId`, `warnings`), so existing reads still compile.
  - The JSDoc no longer describes a one-call cascade delete: a live environment is archived, `purge` acts only on an archived environment, `force` is the production confirmation, and a `failed` environment is torn down in one call.
  - `organizations.delete`'s JSDoc no longer claims that server-side hooks tear down the organization's environments. No hook does; delete each environment first.
  
  Graded `minor`: a purely additive widening of a published method's accepted options and declared answer (the "WHICH LEVEL" rule in `.github/workflows/pr-automation.yml`). Nothing is removed or renamed.
- f904e61: fix(client): `organizations.getActiveMember(organizationId)` answers the organisation the caller NAMES, not whichever one the session has active (#16568)
  
  **BREAKING** — the answer this published method gives moves for existing inputs. The signature, the declared return type and the export are byte-identical; what changes is the response an existing call observes, stated below as a before/after pair per input.
  
  The method built `GET /organization/get-active-member?organizationId=…`, and better-auth 1.7.2's handler for that path reads `session.session.activeOrganizationId` and never looks at `ctx.query`. The query string was dead on arrival: a client doing a permission check for organisation B while A was active got **A's** membership row back, with a 200 and no diagnostic — the wrong-but-plausible answer, silently. The SDK's own JSDoc promised "the calling user's membership row in the given organisation", so this was a declared capability the runtime did not deliver.
  
  It now asks the question honestly, in two requests:
  
  1. `GET /get-session` — the caller's own user id;
  2. `GET /organization/list-members?organizationId=…&filterField=userId&filterValue=<the caller>&limit=1` — the row, unwrapped from the one-entry page.
  
  `list-members` reads `ctx.query.organizationId`, and its rows carry the identical shape (`OrganizationMemberWithUserWire`, user projection included), so the signature and the declared return type are unchanged and no caller's types move.
  
  ## What an existing call observes, before and after
  
  Everything here is measured against a real `AuthManager` (better-auth 1.7.2, organization plugin) over a real `SqlDriver`. Each bullet is one input, with the response it drew before and the response it draws now.
  
  - **An organisation id other than the session's active one.** Before: a 200 carrying the **active** organisation's membership row, whatever id was named. After: a 200 carrying the **named** organisation's row. An input that named the active organisation's own id drew that organisation's row before and draws the same row after — `auth.me()` is where that id is readable, on `session.activeOrganizationId`.
  - **An organisation the caller is not a member of.** Before: the named organisation was never consulted, so the answer was about the **active** one — a 200 carrying the active organisation's row, or `400 MEMBER_NOT_FOUND` when the caller had no row there either. After: `403 YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION`, the server's own refusal, about the organisation that was actually named.
  - **Any id, on a session with no active organisation.** Before: `400 NO_ACTIVE_ORGANIZATION`. After: a 200 carrying the caller's row in the named organisation. `setActive` has stopped being a precondition, which is the point of naming the organisation.
  - **An empty `organizationId`.** Before: a 200 carrying the **active** organisation's row — better-auth resolves `ctx.query.organizationId || session.activeOrganizationId`, so an empty string fell through to session state and the wrong-but-plausible answer survived on that one input. After: the SDK refuses it before the wire, with a thrown `[ObjectStack] organizations.getActiveMember: organizationId is required`.
  
  Two things do not move: an anonymous caller still draws `401 UNAUTHORIZED`, thrown by the same session middleware that guarded the old route; and the row's shape is the same on both sides. The method now makes two HTTP requests where it made one.
  
  Graded `minor` rather than `patch`: the method's published behaviour moves for existing callers, which is the same clause-② judgement this PR declares, and the maintainer's ruling of 2026-09-04 (decision batch #35) holds that a change to a published package's public surface takes at least `minor` — a commit type may raise a bump, never lower it below what the act requires. The banner above carries the breaking-ness that the level cannot, per the ruling recorded on #16568 on 2026-09-08.
  
  The auth route ledger's `GET /api/v1/auth/organization/get-active-member` row is rebooked from `sdk` to `server-only` in the same change: `sdk` means "expressed by the SDK", and no SDK method builds that URL any more. The `get-session` and `list-members` rows gain the method in their notes, since it now builds both. Ledger-internal, nothing published moves with it.
  
  <!-- adr-0087: not-required (no-migration-prescription) SDK call-site change, no metadata conversion -->
- fb6a2de: fix(client): `packages.get` binds the bare `InstalledPackage` row on both the global and the environment-scoped client, replacing a `{ package }` envelope no surface emits (#12034)
  
  `client.packages.get(id)` and `ScopedEnvironmentClient.packages.get(id)` now resolve to **`InstalledPackage`** — the row itself — instead of an object wrapping it.
  
  **Migration — read the row directly, not `.package`:**
  
  ```ts
  // before
  const { package: pkg } = await client.packages.get('com.acme.crm');
  const pkg2 = (await scoped.packages.get('com.acme.crm')).package;
  
  // after
  const pkg = await client.packages.get('com.acme.crm');
  const pkg2 = await scoped.packages.get('com.acme.crm');
  ```
  
  FROM `{ package: any }` (global) and `{ package: InstalledPackage }` (scoped) TO `InstalledPackage` on both.
  
  This is a **narrowing**: a `.package` read compiles today and stops compiling after this change. That is the point of the change rather than a side effect of it — the wrapper was never what the wire sent, so every one of those reads was already `undefined` at runtime, and on the global method the `any` member is what kept the falsehood invisible. Nothing about the request or the wire changes; only the declaration moves to match what the server has been sending.
  
  Why it can be bound now, when #11925 deliberately left it erased: this route used to be served by two implementations that disagreed — the runtime dispatcher sent the bare row, the `@objectstack/rest` registrar sent `{ package }` — so no declaration was true on both. The registrar's read routes were removed in #16628, leaving the dispatcher's `/packages` domain as the single implementation. It builds the detail body with the same expression it maps over every `list` row, which is why this type now agrees with the `InstalledPackage[]` that `packages.list` has already declared, and with `GetInstalledPackageResponseSchema` in `@objectstack/spec`, which has declared `data: InstalledPackageSchema` all along.
  
  The environment-scoped method is the sharper half of the change: its member was a real `InstalledPackage`, not `any`, so `.package` reads there looked type-safe while returning `undefined` against every surface that has served that path since #16628.
- bccf311: fix(client): `oauth.applications.register` declares only the members `/oauth2/create-client` accepts — `name`, `scopes` and `metadata` are removed (#15447)
  
  **BREAKING** — three members leave a published request type. A caller who sets one compiles today and gets a type error after this release. That is the point: the route never honoured any of them, so what the compiler now refuses is code that was already having its value thrown away.
  
  ## What a caller passing these members should do instead
  
  | you were passing | pass instead | why |
  |---|---|---|
  | `name: 'My App'` | `client_name: 'My App'` | same `string`, and `client_name` is the member the route reads |
  | `scopes: ['openid', 'profile']` | `scope: ['openid', 'profile'].join(' ')` | ⚠️ **not** a rename — `scope` is one space-delimited string; posting an array is refused with `400 [body.scope] Invalid input: expected string, received array` |
  | `metadata: { tenant: 'acme' }` | nothing — delete the member | no door this SDK can reach accepts it (see below) |
  
  ## ⚠️ These were the vendor's RECORD vocabulary, not typos
  
  `client_name` writes the DB column literally named **`name`**; `scope` writes the DB column literally named **`scopes`**, as a JSON array. The removed members were the *column* names offered next to the *wire* names in the same declared type — an author picking the adjacent one of two got a success receipt and no value. Treating them as misspellings would be the wrong reading of what they were; the prescription above is still the wire member either way.
  
  ## Why they had to go rather than be honoured here
  
  `POST /api/v1/auth/oauth2/create-client` is mounted verbatim from `@better-auth/oauth-provider@1.7.2`. Its body schema declares 21 members and sets no `catchall`, so it is zod's default **strip**: an unknown key is dropped, not refused, and the caller gets **HTTP 201 and a client that quietly does not have the value**. Driven end to end against a real `betterAuth` + `oauthProvider` over a real ObjectQL engine on a real socket, through this client: each of the three came back absent from the response, absent from `oauth.applications.get`, absent from `oauth.applications.list`, and `null` in the `sys_oauth_application` row.
  
  A second, independent barrier stands behind that strip — the handler funnels the parsed remainder into the opaque-metadata envelope, and all three names sit in `OPAQUE_METADATA_RESERVED_FIELDS` — so no amount of loosening on the SDK side could ever have made them arrive. `metadata` in particular is honoured only by `PATCH /admin/oauth2/update-client`, which is `SERVER_ONLY` and therefore not an HTTP route at all: over the wire it answers 404 with a zero-byte body.
  
  Nothing else on the method moves. The two members the route does honour, `client_name` and `scope`, are declared exactly as before and still reach the server byte for byte; the method's return type, its URL and its request-building step are unchanged.
  
  Graded `minor` rather than `patch` because a published package's public surface moves, per the maintainer's ruling of 2026-09-04 (decision batch #35) that such a change takes at least `minor`; the banner above carries the breaking-ness the level cannot.
  
  <!-- adr-0087: not-required (no-migration-prescription) Claimed on a POSITIVE argument rather than on the detector finding nothing. Stated plainly: the table above IS a prescription, and it is addressed to a TYPESCRIPT CONSUMER at their own call site, delivered by the compiler — the audience ADR-0087's D8 addendum says the ledger explicitly does not serve. Nothing authorable moves: no spec key, no Zod schema, no object definition, no config field and no stored representation changes spelling or shape, so `objectstack migrate meta` has nothing to visit, `spec-changes.json` has nothing to project and the upgrade guide has no row to gain. Minting a ledger id here would put a prescription in the one ledger this gate keeps true that none of its three consumers can project. The other four categories are closed on facts: `@objectstack/client` publishes to npm (not `unpublished`); no id pre-dates the base (not `already-registered`); no named symbol is a non-metadata runtime interface whose members moved (not `runtime-interface-only`); and `type-surface-only` fails its predicate 4 (`narrowed-from-erased`), because the request type was concretely declared at the merge base rather than `any` — this narrowing removes members from a concrete type instead of replacing an erased one. ⚠️ Residual declared rather than hidden: the vocabulary still has no category for a source-author prescription the ledger must not carry, which is D8's blind spot reached from a third direction; raised for the maintainer in the PR report rather than resolved by dropping the BREAKING banner. -->
- 9bd4344: feat(auth)!: adopt better-auth's account-issuer rollback — drop `sys_account.issuer`, retire the backfill, lift the `@better-auth/*` family to an exact `1.7.3` (#17440)
  
  <!-- adr-0087: registered sys-account-issuer-retired -->
  
  **BREAKING** — a platform object drops a declared field and `@objectstack/plugin-auth`
  drops six published symbols. Shipped as `minor` under the launch-window convention
  (`major` is refused by `check-changeset-no-major`; breaking-ness is carried by this
  banner plus the ADR-0087 disposition above). The hand-migration prescription is
  registered under protocol major 18 as `sys-account-issuer-retired`.
  
  better-auth `1.7.3` removed the issuer-scoped account identity outright
  (`better-auth/better-auth#10909`): `createLocalAccountIssuer` is deleted,
  `accountSchema.issuer` is gone, `AccountKey` is `(providerId, accountId)` again, and the
  `account.issuer` column and its unique index are gone from `get-tables`. There is no
  drop-in replacement. `#16186` pinned the family at an exact `1.7.2` as a stopgap; this is
  the durable half, per the maintainer ruling of 2026-09-10 on `#16629`.
  
  ## 迁移:FROM → TO
  
  | FROM | TO | the one-line fix |
  |:--|:--|:--|
  | `sys_account.issuer` (column + `{ fields: ['issuer','account_id'], unique: true }`) | — | nothing replaces it; identity is `(provider_id, account_id)`, declared UNIQUE on `sys_account` since the object was created |
  | reading `account.issuer` off a row or off `client.accounts.list()` | `sys_sso_provider.issuer`, resolved through the account's `provider_id` | `provider_id` is unique per environment, so it names the authority on its own |
  | `backfillAccountIssuer(ql, …)` | — | delete the call; there is no successor pass |
  | `CREDENTIAL_ISSUER` / `oauthIssuerFor(id)` | — | drop the argument; `internalAdapter.createAccount({ userId, providerId, accountId, password })` takes no `issuer` |
  | `ResolvedSocialProvider`, `BackfillAccountIssuerOptions`, `BackfillAccountIssuerResult` | — | delete the import; the compiler names every site |
  | `@better-auth/*` at an exact `1.7.2` (eleven members) | an exact `1.7.3` (eleven members) | the family moves as ONE line — `@better-auth/core@1.7.2` and `@better-auth/kysely-adapter@1.7.3` are mutually incompatible in both directions |
  
  ## ⭐ Existing deployments: run the pre-flight BEFORE the column is dropped
  
  Uniqueness moves from `(issuer, account_id)` to `(provider_id, account_id)` — a
  **narrower** key. Two rows sharing `provider_id` + `account_id` and differing only in
  `issuer` are legal under the old key and are ONE account under the new one.
  
  ```
  os migrate account-issuer          # read-only; exits non-zero when the drop must not proceed
  # … take a backup (the operator's act, and the apply step's precondition) …
  os migrate apply --allow-destructive
  os migrate account-issuer          # post-check: reads zero
  ```
  
  The pre-flight reads **rows**, never the index declaration. `syncDeclaredIndexes` logs a
  plain UNIQUE whose CREATE failed on existing duplicates onto the durability channel and
  lets the boot continue (`#14902` / `#15479`), so a database can carry the declaration
  without the constraint — and on such a database the drop does not fail loudly, it
  degrades silently: the rows become indistinguishable and a sign-in can resolve onto the
  wrong user's account. `os migrate apply --allow-destructive` re-runs the same pre-flight
  and refuses the drop before writing any DDL. A read that throws, or a scan that
  truncates, refuses too — an unread table is not a clean one.
  
  ⛔ Colliding rows are never merged or dropped for you: which row survives is application
  knowledge, and two different people can be behind one colliding key. Keep the row whose
  provider account is live, delete the rest so a fresh sign-in re-links, and re-run.
  
  The boot refusal is unchanged and needs no new machinery: a runtime already refuses to
  start against unapplied destructive drift, naming the command to run, and never
  auto-migrates.
  
  ## ⚠️ A `provider_id` re-pointed at a different IdP must have its bindings REBUILT
  
  This is the one case `issuer` still discriminated. After the drop no column records which
  IdP vouched for a row, so if a re-pointed provider's new IdP mints a subject the old one
  had already issued to somebody else, the key resolves that sign-in onto the other
  person's account. Under the old key that failed loudly (`unable_to_link_account`); under
  the new one it is silent.
  
  ⇒ `sys_sso_provider` now **refuses an `issuer` change while `sys_account` rows are still
  bound to that `provider_id`** (`RESOURCE_CONFLICT` / 409). Delete the provider's account
  bindings first; each user re-links on their next sign-in.
  
  ## Why the column was a liability, not an asset
  
  A credential row whose `issuer` was not the local credential issuer was invisible to
  `findAccountByKey`, so sign-in failed `INVALID_EMAIL_OR_PASSWORD` behind a "User not
  found" warn pointing at the `sys_user` row rather than at the account. **Four checklist
  items had that recorded as a knownGap, each rediscovering it.** Its discriminating power
  here was near zero anyway: `sys_sso_provider` declares `{ fields: ['provider_id'], unique:
  true }`, so `provider_id → issuer` is a function within an environment.
  
  ## Also in this change
  
  `pnpm check:vendor-export-contract` (from `#16186`) keeps its exactness requirement and
  still resolves every named symbol — its self-test re-anchors from the now-retired
  `@better-auth/core/db` specimen onto a live edge, and gains a case asserting the two
  deleted names are imported nowhere. `#11627`'s hash-shadow-key machinery is untouched: it
  is a generic driver capability serving five UNIQUE members of the >768-char class.

### Patch Changes

- 3c86008: `client.ai`'s docblock says the AI slot answers 501, names the 401-first and `GET /ai/agents` arms, and stops promising a 404
  
  The `ai` namespace docblock described the pre-`capabilityUnavailable`
  behaviour: that this repo's dispatcher *"404s `AI service is not configured`
  when the service is absent (the open-source default)"*. The dispatcher has
  answered **501** since the shared exit landed. `/ai/*` is registered
  **unconditionally** (`createAiDomain`, plus the host wildcard across four
  methods in every branch of the scoping conditional), so a request reaches a
  handler with nothing behind it — which is 501 Not Implemented, not 404.
  `packages/runtime/src/domains/unavailable.ts` exists to draw exactly that line:
  404 means *the route is not there*, and for `/ai/*` that is false.
  
  **Why the replacement is narrower than "`/ai/*` answers 501".** That sentence
  is not true either, and a caller branching on status needs both exceptions.
  Verified against the unserveable-slot branch in
  `packages/runtime/src/domains/ai.ts`, in its own evaluation order:
  
  ```
  FROM  any /ai/* with no AI service  ->  404 `AI service is not configured`
  
  TO    anonymous caller              ->  401  (ANONYMOUS_DENY_STATUS; the 501 and
                                                the courtesy below are capability
                                                disclosures, owed to nobody who has
                                                not authenticated)
        GET /ai/agents                ->  200  { agents: [] } under the envelope's
                                                `data` — a console polls it on every
                                                navigation to decide whether to show
                                                AI affordances
        every other /ai/* route       ->  501  serviceUnavailableMessage('ai')
  ```
  
  All three arms are already test-pinned in
  `domains/ai-anonymous-deny-ordering.test.ts` — this changeset moves no
  behaviour, only the sentence describing it.
  
  **The `GET /ai/agents` courtesy was mentioned nowhere in this docblock**, which
  is the one an SDK reader actually opens, so it is added rather than merely
  corrected. Also stated now: the 501 body is not a local string — it comes from
  the shared `serviceUnavailableMessage`, the same sentence
  `discovery.services.ai` reports for the slot, so the two cannot drift into
  naming different remedies.
  
  ⛔ No behaviour changes. This is a docblock; no export, authorable key, accept
  set or response byte moves.
  
  **This is shipped, which is why it carries a changeset rather than
  `skip-changeset`.** `@objectstack/client`'s published `files[]` ships `dist`,
  and this TSDoc is emitted into all four built artifacts — `dist/index.d.ts`,
  `dist/index.d.mts`, `dist/index.js` and `dist/index.mjs` — measured on the
  built tree, with the stale `AI service is not configured` sentence absent from
  every built file afterwards and the docblock's own neighbouring sentence
  present as the lit control. The declarations are what a consumer's editor shows
  on hover and what an upgrading agent greps, and they change.
  
  The two sibling corrections in the same change do **not** publish and are not
  named here: `packages/runtime/src/route-ledger.ts` is a CI-audit ledger that is
  not exported from the runtime entry (`ROUTE_LEDGER` is absent from
  `packages/runtime/dist` entirely), and the `domains/ai.ts` implementation
  comment is not emitted — three pre-existing comments from that same file were
  probed as controls and none appears in the built output.
- 7baf04a: `oauth.applications.register`'s docblock says where a plain `name` IS honoured, and that it is not this route
  
  A caller who wants to name an OAuth client reaches for `name`. On the route this
  method posts — the provider's `/oauth2/create-client` — that member is not in
  the body schema and is stripped: driven on a real socket, the call answered
  **201** and the value was absent from the response, from `applications.get`,
  from `applications.list`, and `null` in the `sys_oauth_application` row's `name`
  column. Nothing in the answer says so.
  
  The spelling is not wrong everywhere, which is what made it worth writing down:
  `POST /api/v1/auth/sys-oauth-application/register` — the session-required
  ObjectStack mount behind the Console's *Setup → OAuth Applications* form —
  answered **200** to the same body, mapped `name` onto `client_name`, and set
  that column. That mount is `disposition: 'server-only'` in the auth route ledger
  and objectstack#17210 ruled it stays that way, so no SDK method builds its URL.
  
  The docblock now states both halves where the caller reads them: post
  `client_name` to name a client from here, and `redirect_uris` must arrive
  pre-split — the newline-separated-textarea split is the Console wrapper's, not
  this route's.
  
  Docblock only. No method is added, no request or response type changes, and the
  ledger row is untouched — but the text ships inside `dist/*.d.ts` as editor
  hover, so it is a `patch` rather than a no-publish change.
- 400167a: `environments.update`'s JSDoc no longer advertises writes the control plane refuses, and `environments.updateVisibility` carries a current-state note.
  
  The `update` comment listed `display_name, plan, status, is_default, metadata` as the updatable set, and the namespace route table listed `plan` and `status` too. `plan` and `status` are read-only columns on the control plane; the generic `PATCH /api/v1/cloud/environments/:id` route answers an unknown or read-only key with a **400** rather than dropping it, so the comment was actively teaching a call that fails. The same prose implied `visibility` was writable while it is server-owned.
  
  Three prose sites move, all in `packages/client/src/index.ts`:
  
  - **The namespace route-table docblock.** The PATCH accept-set now reads `display_name, is_default, metadata`, with the redirects stated: plan changes go through the billing routes, status changes through the lifecycle actions (archive / restore / suspend / resume), and `visibility` is server-owned.
  - **`update`'s JSDoc.** The same accept-set with per-field detail, and — the sentence that matters most to a caller — that an unknown or read-only key is answered with a 400 and is **not** dropped silently. Silent-drop is the assumption a caller reasonably makes today, and it is the wrong one.
  - **`updateVisibility`'s JSDoc.** A note that the call is refused today, so the paragraph describing what `public` does describes a capability that does not exist yet. The 2026-09-12 maintainer ruling keeps `visibility` server-owned and forced to `private` until the public-listing feature ships, at which point it gets its own endpoint rather than this generic update.
  
  ⛔ **No signature, type or runtime byte moves.** `patch` stays `Record<string, unknown>` and `updateVisibility`'s signature and body are byte-for-byte unchanged (verified by hash, before and after). Narrowing a published accept-set is as much a breaking change as widening one, and retiring, re-signing or throwing from a published SDK method is a maintainer ruling — neither is a doc fix's to make. What reaches consumers is the hover text in `dist/index.d.ts`.
  
  ⚠️ The 400 is an **inherited reading**, not one measured from this repo: `/api/v1/cloud/*` is served by `objectstack-ai/cloud`, which is not readable from here, so no gate here can check it. The comments say so at the point of the claim rather than leaving a later reader to try.
- 156792e: The package-install request contract now names the door that actually serves it, declares the two body forms that door accepts, and the door honours `enableOnInstall` instead of ignoring it (#18058).
  
  `PackageInstallRequestSchema` was declared, published and bound to `POST /api/v1/packages/install` — a path the composed runtime mounts nowhere: the dispatcher answers `handled=false` and `@objectstack/rest`'s registrar mounts only `POST /api/v1/packages/publish`. Meanwhile `POST /api/v1/packages`, the door that answers `201`, had no declared request contract at all, so the read contract was strictly more truthful than the write contract producing the rows it describes.
  
  Clause-②: yes (widening)
  
  **What moved on the published surface**
  
  - `PackageApiContracts.installPackage.path` — `'/api/v1/packages/install'` → `'/api/v1/packages'`. A caller that read the constant to build a URL was building one nothing serves; a caller that hard-coded the old string gets a `404` today and should send `POST /api/v1/packages`. The method (`POST`) is unchanged and is what distinguishes this entry from `listPackages`.
  - `PackageApiContracts.installPackage.input` — `PackageInstallRequestSchema` → the new `PackageInstallBodySchema`. The wrapped schema is still exported and still parses the wrapped form; the new export is a union that also parses a bare manifest.
  - `PackageInstallRequestSchema` gains **`overwrite?: boolean`**. This is a declaration of behaviour that already shipped: the door reads `overwrite` from the body (or `?overwrite=true`) to opt back in to replacing an already-installed id instead of answering `409 Conflict`, the first-party SDK sends it, and no schema declared it — so any parse at that door would have silently stripped it and turned a deliberate re-install into a conflict.
  - **`PackageInstallBodySchema`** / `PackageInstallBody` / `PackageInstallBodyParsed` are new. The door reads `body.manifest || body`, and first-party callers really do post a bare manifest as the whole body, so the contract declares both forms as a union — every parse is a full parse of one coherent form, never a tolerant shape. The two branches are disjoint, but only the BARE one is CLOSED: `PackageInstallRequestSchema` is a plain `z.object`, so an unknown key on the wrapped form is DROPPED (`{ manifest, bogus: 1 }` parses and `bogus` is gone) while the same key on a bare manifest is refused by name. That asymmetry matches the door, which reads four keys off the wrapper and ignores the rest — closing the wrapped branch would refuse bodies the door answers `201` to. The bare form carries no install options: `settings`, `enableOnInstall` and `overwrite` are not manifest keys and the manifest surface is closed, so a bare-form caller reaches `overwrite` through the query string alone.
  
  **What moved at the runtime**
  
  `POST /api/v1/packages` now honours `enableOnInstall: false` in the wrapped body: the package installs `disabled`, through the same registry flip and durable state write `PATCH /packages/:id/disable` uses, so a restart does not re-enable what the caller switched off. `true` and absent install enabled, which is the declared default. Previously the key was declared in three schemas, sent by the SDK, and read by no handler at all.
  
  The durable write happens on **both** arms, not just the disable. `POST /packages` is a create that an already-installed id reaches through `overwrite`, and `DELETE /packages/:id` does not clear this record either, so an install could answer `201` with `enabled: true` while the state file still listed the id as disabled — and `SchemaRegistry.installPackage` reads that file at boot, re-installing the package DISABLED one restart later with nothing red in between. The mirror of that risk is why the write follows the ROW this door returned rather than the request's intent: `SchemaRegistry.installPackage` lands an id in the boot-seeded `initialDisabledPackageIds` DISABLED whatever the request says, and `enableOnInstall` defaults to `true`, so persisting the request would clear an operator's earlier disable off disk on the SDK's default call while the row being served says `enabled: false`. A flag-absent install of a seeded id therefore answers `enabled: false` and records it disabled — wire, registry and disk agree, and the next boot reads the same. Every install now persists the state it returned.
  
  **What the declaration does NOT cover — the measured residual**
  
  This is a subset description of the live door, deliberately, and it is recorded rather than implied. Measured through `HttpDispatcher.handlePackages`, the door also answers `201` to: a manifest missing `type` and/or `version` (both of the runtime's own door drives post one); unknown keys on either form (refused by name on the bare branch, dropped on the wrapped one, `201` either way); a string-typed `enableOnInstall` / `overwrite`, which is compared against `true`/`false`/`'true'` and therefore treated as absent — `enableOnInstall: 'false'` installs ENABLED; and install options spelled on the bare form, which are ignored. In the opposite direction the door answers `400` to a whitespace-only `id` this declaration admits. `ManifestSchema` is not relaxed to close any of that.
  
  **Documentation**
  
  `packages/client`'s README install example could not parse against the manifest contract — no `id`, no `type`, and a `label` key the closed manifest surface refuses by name — and the live door answered it `400 Package id is required`. It is now a manifest that parses, and the example names the `overwrite` opt-in beside it.
- d6137fd: `auth.me()` and the `/auth/*` wire table say what `/get-session` answers an anonymous caller TODAY: `401 UNAUTHENTICATED`, not `200 null`
  
  objectstack#17881 (`374d9d3afa`) landed `plugin-auth`'s
  `refuseAnonymousSession`, which converts better-auth's `200` + the literal JSON
  `null` on `GET /api/v1/auth/get-session` into the declared ADR-0112 refusal
  envelope — HTTP `401`, `code: UNAUTHENTICATED` — before it leaves the process.
  `@objectstack/client` reaches the server over the wire, so that is exactly what
  it sees. Three present-tense statements in the SDK still described the retired
  shape, none of them carrying a rev or a date, so none of them read as history.
  
  **FROM → TO for a caller.** An anonymous `auth.me()` no longer RESOLVES with
  the literal `null`; it REJECTS. The SDK's shared `fetch` wrapper throws on the
  non-2xx, so:
  
  | you wrote | write instead |
  |:--|:--|
  | `const s = await client.auth.me(); if (s === null) …` | `try { await client.auth.me() } catch (e) { if (e.code === 'UNAUTHENTICATED') … }` |
  
  That is the behaviour objectstack#17881 shipped; what moves here is only the
  SDK's description of it. A reader coding against the old table wrote a `null`
  branch that can never be taken and omitted the rejection branch that now fires.
  
  **What changed**
  
  - `normalizeSessionResponse`'s `/auth/*` transcript no longer lists the
    anonymous `200 null` row among the bodies that helper is handed — it is not
    handed that body at all, because the rejection happens one frame out. The
    current answer is stated separately, anchored to the producer.
  - The closing `!body`-guard paragraph no longer claims that guard carries the
    anonymous answer, and no longer says closing the gap needs the published
    return annotation to widen. objectstack#17238 ruled the opposite: the
    producer moved and `SessionResponseSchema` is untouched.
  - `auth.me()`'s docblock says the anonymous call rejects rather than resolving
    outside its declared type.
  
  ⛔ No behaviour changes. `SessionResponseSchema`, every published return
  annotation and the `!body` guard's own code are byte-identical; only what the
  SDK says about them moves.
  
  **This is shipped, which is why it carries a changeset rather than
  `skip-changeset`.** `@objectstack/client`'s published `files[]` is
  `["dist","README.md","CHANGELOG.md"]`, and `auth.me()` is a member of the
  exported `ObjectStackClient`, so its TSDoc is emitted into the shipped
  declarations — measured on the built artifact: the corrected sentence is
  present in `dist/index.d.ts`, `dist/index.d.mts`, `dist/index.js` and
  `dist/index.mjs`, the retired sentence is absent from `dist` afterwards, and
  `getActiveMember` was carried as the lit control, found in the same four files.
  
  Clause-②: no — no schema key moves, no accept set widens or narrows, no export
  changes, and `ERROR_CODE_LEDGER` / `StandardErrorCode` are untouched
  (`UNAUTHENTICATED` is an existing standard member that objectstack#17881
  already derives via `standardErrorCodeForHttpStatus`). The direction is a
  pull-back: the runtime already answers 401 and the SDK's self-description was
  lagging.
- be7aeb8: fix(client): `normalizeSessionResponse`'s JSDoc records the `data.user.image` gap as closed, not as tracked (#18510)
  
  Clause-②: no
  
  No declaration, accept set, export or runtime behaviour moves. What moves is one
  sentence of developer commentary and the pin that now holds it honest.
  
  The block above `normalizeSessionResponse` says what the lift compensates for,
  so it names the cards that opened and closed each compensation. One clause was
  still in the present tense:
  
  > … with one gap that is NOT this: `data.user.image` served `null` against a
  > declared `string | undefined` (#17235, tracked separately).
  
  Both halves went false when `SessionUserSchema.image` widened to
  `z.string().nullish()` and #17235 closed — the sentence described a live gap
  that no longer existed and pointed the next reader at a closed card as somewhere
  to go look. It now reads in the past tense, naming the widening that closed it
  and the residue list in `auth-login-register-envelope.test.ts` that is pinned
  empty. Nothing else in the block moves.
  
  **Why this is a `patch` and not `skip-changeset`, measured rather than
  assumed.** "Only comments changed" is not "nothing published moves", and on this
  package the two answers differ. `@objectstack/client` ships `dist`, `README.md`
  and `CHANGELOG.md`; `dist` is six files (`index.js`, `index.mjs`, `index.d.ts`,
  `index.d.mts` and a `.map` beside each of the two bundles — this package emits no
  `*.cjs` and no `*.d.cts`). Built from the same tree before and after the change:
  
  - the comment text reaches **none** of the six (`no longer residue`,
    `data.user.image` and `tracked separately` each 0 hits), while the positive
    controls land — `{@link normalizeSessionResponse}` appears 3× in each bundle
    and 3× in each `.d.ts`, carried there by the JSDoc of the **exported**
    `auth.login` / `auth.register` / `auth.me` that link to it, and `set-auth-token`
    4× / 3×. So comment text from this file does reach the published types; this
    block's own text does not, because the function it documents is not exported;
  - `index.js`, `index.mjs`, `index.d.ts` and `index.d.mts` are **byte-identical**
    across the change (sha256, same build, reproducibility control re-run);
  - both `.map` files **differ**. Neither carries `sourcesContent`, so no comment
    text ships inside them either — the position table shifts because the rewritten
    comment is two lines longer than the one it replaced.
  
  So the published tarball's bytes do move, and a released package whose shipped
  bytes move takes a changeset.
- c23cfb3: fix(client): take `InstalledPackageAtEitherStage` from `@objectstack/spec/api-assembled` (#18576)
  
  `@objectstack/spec` moved the declarations that embed the assembled package body — `InstalledPackageAtEitherStage` among them — off `@objectstack/spec/api` into the new `@objectstack/spec/api-assembled` entry. The client's `packages.list` / `packages.get` return types (and their scoped twins) name that type, so the published declarations now import it from the new entry. The return types are the same type as before; nothing a caller writes changes. It is a type-only import, erased from the client's bundle.
- be7763a: docs(client): the published README's `packages.install` example is a manifest `ManifestSchema` actually accepts (#18607)
  
  The example shipped in the `@objectstack/client` npm tarball was refused on three
  counts when parsed against the contract its own call site declares
  (`PackageInstallRequestSchema`, whose `manifest` key is `ManifestSchema`):
  `invalid_type` at `[manifest, id]`, `invalid_value` at `[manifest, type]` — both
  required and absent — and `unrecognized_keys` at `[manifest]` for a `label` key
  that `ManifestSchema`'s `strictObject` close refuses by name.
  
  ```diff
   await client.packages.install({
  -  name: 'vendor_plugin',
  -  label: 'Vendor Plugin',
  +  id: 'com.vendor.plugin',
  +  type: 'plugin',
  +  name: 'Vendor Plugin',
     version: '1.0.0',
   });
  ```
  
  `label` is not a root manifest key and never was: the root shape declares `name`
  for the human-readable string (measured — `ManifestSchema` declares 25 root keys
  and `label` is not among them), so the example's `label` value moves to `name`
  and the machine identifier becomes the reverse-domain `id` the key documents.
  `type: 'plugin'` is the enum member the example's own subject names — a
  general-purpose functionality extension, not the consumer-installable `app`
  bundle. Required root keys, read off the schema rather than the prose: `id`,
  `name`, `type`, `version`.
  
  Nothing parses that contract at the install door today, so the example "worked"
  by being posted unvalidated — which is what made it a timed charge rather than a
  live outage: closing the door turns a silently-wrong published example into a
  loudly-broken one for every reader who copied it.
  
  Pinned in `packages/client/src/readme-package-install-example.test.ts`, which
  parses every `packages.install` manifest literal in this README against that
  schema and fails if the corpus is ever empty.
  
  Clause-②: no
  
  No schema, export, type or runtime behaviour changes. It ships because the README
  is listed in this package's `files[]` and is the first thing a new integrator
  copies.
- 55523fd: `organizations.getActiveMember`'s own prose says what an anonymous caller gets TODAY: `401 UNAUTHENTICATED` on request ONE — not `200 null` and then a `401 UNAUTHORIZED` from `list-members`
  
  objectstack#17881 (`374d9d3afa`) landed `plugin-auth`'s
  `refuseAnonymousSession`, which converts better-auth's `200` + the literal JSON
  `null` on `GET /api/v1/auth/get-session` into the declared ADR-0112 refusal
  envelope — HTTP `401`, `code: UNAUTHENTICATED` — before it leaves the process.
  `@objectstack/client` reaches the server over the wire, so that is what it
  sees. Three present-tense statements in and around `getActiveMember` still
  described the retired shape, and they were wrong on two axes at once: the CODE
  (`UNAUTHORIZED` vs `UNAUTHENTICATED`) and the REQUEST the refusal arrives on
  (the second one, `list-members`, vs the first, `/get-session` itself).
  
  **FROM → TO for a caller.** `getActiveMember` makes two requests for a
  signed-in caller. For an anonymous one it now makes ONE, and rejects:
  
  | you wrote | write instead |
  |:--|:--|
  | `try { await c.organizations.getActiveMember(id) } catch (e) { if (e.code === 'UNAUTHORIZED') … }` | `… catch (e) { if (e.code === 'UNAUTHENTICATED') … }` |
  
  The behaviour is objectstack#17881's and shipped then; what moves here is only
  the SDK's description of it. A reader coding against the old prose caught the
  wrong code, and expected the refusal on a request that is never put on the
  wire.
  
  **What changed**
  
  - Step 1 of the two-request list no longer says `/get-session` serves "the
    literal `null` for an anonymous one". The signed-in arm keeps its
    `(measured)` tag, which is still the 2026-09-09 drive's; the anonymous
    answer is stated separately and anchored to the producer, including that
    step 2 never reaches the wire.
  - The anonymous bullet of that drive's delta list no longer says an anonymous
    caller "still gets `401 UNAUTHORIZED`, thrown from the `list-members`
    request". It is RE-ANCHORED rather than restamped — the drive's own row is
    kept in the past tense and today's answer is stated from the producer, the
    same disposition objectstack#18642 used on this family's sibling statements.
  - The inline comment on the `userId` read no longer says `Anonymous → null`.
    It says an anonymous caller never reaches that line, and says why the
    `| null` annotation and the `?? ''` fallback stay as the defensive branch
    they always were.
  
  ⛔ No behaviour changes. `packages/client/src/index.ts` changes COMMENTS ONLY —
  verified mechanically: of every line the diff touches in that file, zero are
  outside a comment.
  
  **This is shipped, which is why it carries a changeset rather than
  `skip-changeset`.** `@objectstack/client`'s published `files[]` is
  `["dist","README.md","CHANGELOG.md"]` and `getActiveMember` is a member of the
  exported `ObjectStackClient`, so its TSDoc is emitted into the shipped
  artifacts. Measured on the built `dist` at `13e09a5e3c`: the corrected sentence
  is present exactly once in `dist/index.d.ts`, `dist/index.d.mts`,
  `dist/index.js` and `dist/index.mjs`; the retired sentence is absent from all
  four; and `getActiveMember` was carried as the lit control, found in every one
  of them. ⚠️ This package emits no `.d.cts` and no `.cjs` — its CJS pair is
  `index.js` + `index.d.ts` and its ESM pair is `index.mjs` + `index.d.mts`, so
  a `*.d.cts` check here would have measured an absent file.
  
  Clause-②: no — no schema key moves, no closed set gains or loses a member, no
  published export changes and no registry row is touched. `UNAUTHENTICATED` is
  an existing `StandardErrorCode` that objectstack#17881 already derives through
  `standardErrorCodeForHttpStatus(401)`; nothing is minted here. The direction is
  a pull-back: the runtime has answered `401` since objectstack#17881 and the
  SDK's self-description was lagging.
- a484966: The TypeScript examples in these packages' **published** `README.md` now compile against the package they document — 43 of the 44 blocks the `measure-markdown-ts-blocks` census reported as syntactically valid and wrong, in documents that ship inside the npm tarball.
  
  `README.md` is listed in every one of these packages' `files[]`, so these bytes are the artefact a consumer — or a consumer's AI — reads and copies. What the census counted was not style: the examples named options the packages no longer accept, chained a method that returns a promise, and implemented interfaces they never imported.
  
  The corrections, by class:
  
  - **Legacy option vocabulary.** `@objectstack/client-react`'s hooks take `fields` / `orderBy` / `limit` / `where`, not `select` / `sort` / `top` / `filters`, and `PaginatedResult` carries `records`, not `value`. `@objectstack/service-job` takes `timeoutMs`, `@objectstack/service-queue` takes `maxAttempts`, and `IDataEngine.find` takes `where`.
  - **Async registration used synchronously.** `ObjectKernel.use()` returns `Promise<this>`, so `kernel.use(a).use(b)` does not chain; the examples now `await` each registration. `ObjectKernelConfig` has no `plugins` member.
  - **Interfaces implemented but never imported.** Several plugin examples wrote `implements Plugin` with no import, which bound to the DOM's `Plugin`; they now import `Plugin` / `PluginContext` and declare the required `init`. `PluginContext.getService<T>()` has no default type argument, so the examples that read a service now name its contract.
  - **Removed or never-existing API.** `@objectstack/driver-memory`'s default export is a legacy `onEnable` object that `kernel.use()` refuses — the quick start now registers through `DriverPlugin`; its persistence adapters take an options bag under `persistence.adapter`. `defineStack` has no `driver` key. `@objectstack/rest`'s `RestServer` takes the host `IHttpServer` first and `registerRoutes()` takes no arguments; `RouteManager` is constructed on a server. `@objectstack/spec`'s `ObjectSchema.parse()` returns the value — the `{ success, data }` envelope is `safeParse`'s. `useMutation` has no `onMutate` / mutation context.
  
  No runtime code changed and no gate was added (#18715 ruling F). One block is deliberately left: `@objectstack/knowledge-ragflow`'s README writes `source.options.datasetId`, which is what the shipped adapter reads and what `KnowledgeSourceSchema` does not declare — correcting the document either way would contradict one of the two, so the conflict is reported rather than papered over.
- 6cc8dcd: `RecordStagePackageBodySchema`, `AssembledInstalledPackageSchema` and `ObjectStackClient.packages.list` now say, in their published docblocks, that `manifest`'s static type is deliberately an index signature and that the runtime schema is the enforced contract (#19324)
  
  Clause-②: no
  
  `AssembledInstalledPackage['manifest']` is `RecordStagePackageBodySchema`, declared `z.ZodType<Record<string, unknown>, Record<string, unknown>>`. So its published type is an index signature: an authoring-stage `InstalledPackage` assigns to `AssembledInstalledPackage`, and a row whose `manifest` belongs to neither stage type-checks as an `InstalledPackageAtEitherStage`. The maintainer ruled that this is the accepted static contract (#19324, letter 丙). The three declarations now say so where a TypeScript reader meets them:
  
  - **The runtime schema is the enforced contract.** `InstalledPackageAtEitherStageSchema.safeParse()` refuses a `manifest` that belongs to neither stage. Tell the two stages apart by parsing, never by the static type.
  - **Why the type is not inferred.** `tsc` refuses to print the whole metadata vocabulary into the declarations that embed it (TS7056). Dropping the record and artifact stages' annotations and the `ZodRawShape` cast fails the declaration build with TS7056 at `PackageApiContracts`. A named alias would turn `stack.zod` into a shared declaration chunk, the heap failure #14513 recorded.
  - **The precise form, if the schema depth ever allows it,** is the one #19324 measured as A2, with its cost recorded at `RecordStagePackageBodySchema`.
  
  **`@objectstack/client`**: the `packages.list` TSDoc used to call this asymmetry "a KNOWN GAP rather than a design", tracked on #19324, and cited a `stack.zod.ts` line number. It now calls it the accepted static contract, cites `RecordStagePackageBodySchema` by name, and keeps its advice unchanged: narrow a row by parsing it with a `@objectstack/spec` schema, and never by `Array.isArray(pkg.manifest.objects)`.
  
  This settles what the `@objectstack/client` read-door changeset (#17536) calls "a known gap, tracked as #19324". The gap is not closing under #19324: it is the accepted static contract, and the client pin that records it stays.
  
  ⛔ No behaviour changes. No type, schema, accept set, authorable key or export moves. Only TSDoc and source comments change, and they ship:
  
  - `@objectstack/spec`'s published `files[]` carries `dist`, where the TSDoc is emitted into the `.d.ts` / `.d.mts` declarations, and `src/**/*.zod.ts`, so both edited files also ship as source.
  - `@objectstack/client`'s published `files[]` carries `dist`, where the rewritten paragraph lands in `index.d.ts`, `index.d.mts`, `index.js` and `index.mjs`.
- 7ffddfa: `ObjectStackClient.environments` — the docblock that licenses the namespace's erased `any` now names where the family is enumerated, and the enumeration exists (#19383).
  
  Fourteen methods on `environments.*` and the nested `environments.packages.*` return types that **contain** `any` and carry **no return annotation**. They are deliberate: the `/api/v1/cloud/*` control plane speaks snake_case, its row contracts left this repo with `@objectstack/spec/cloud`, and binding them here would typecheck and be false. Nothing mechanical held the family, though — `check:exported-any-returns` asks whether an awaited return type **IS** `any` and never whether it **CONTAINS** one (a documented scope that buys the gate zero false positives), and with no annotation on any signature line there is no text for a search to find. A 15th such method landed silently green under a paragraph that licensed it in advance.
  
  - **What changed for a consumer**: one paragraph of published TSDoc on `environments`. It bounds the licence — the family is enumerated by name in the package's own `environments-any-family.pin.test.ts`, and a method that pin does not list is not covered by the paragraph. No export, signature, envelope key or runtime behaviour moves; the emitted declarations are otherwise byte-identical.
  - **Pinned by membership, not by a CONTAINS-any detector.** A `ts.createProgram` + `TypeChecker` census over the SDK surface shows CONTAINS-any has no canonical boundary here: the population is a function of how many hops the walk is allowed (24 at three, 43 at four, 57 at five and six), an unbounded walk does not terminate, and 144 callables are still unexplored at six hops — so such a gate's green would mean "no `any` within N hops", never "no `any`".
  - **And a package-wide rule would refuse the protected class.** The only other unannotated `any`-containing sites on the surface are `organizations.list` (better-auth organisation `metadata`) and `oauth.applications.list` (`Record<string, any>[]`), which is precisely the caller-shaped class the ratchet's ledger protects by name.
- 1c8b320: `publishItem`'s JSDoc, which ships into `dist/index.d.ts`, is corrected to the refusal spelling the runtime has emitted since PR #19683 (#16245): 404 `NO_DRAFT` on the `code` axis, instead of the retired bracketed lowercase opener `[no_draft]` that PR removed from the message. No behaviour change — the SDK method, its request and its return type are untouched; only the doc comment's stale prose is corrected (#19704).
- 01388fe: `auth.login` and `auth.register` now deliver the `SessionResponse` envelope they declare.
  
  Both methods annotate their return as `SessionResponse`, whose base `BaseResponseSchema` declares
  `success` as a required boolean. Both carried an inline lift that filled `data` and never wrote
  `success`, so neither delivered the type it advertises and every consumer keying on the envelope
  flag — `ObjectStackClient.unwrapResponse` keys on exactly this — read `undefined` rather than
  `true` or `false`. They now run the same lift `auth.me` / `auth.refreshToken` use, so the family
  cannot deliver two different envelopes again.
  
  The credential is unchanged: `data.token` is still the token the route puts in the response body,
  byte-identical, and `login` / `register` still arm the client's bearer token from it.
  
  Known residue, unchanged by this release: `data.session` is still absent from what these two
  methods return. `POST /sign-in/email` and `POST /sign-up/email` serve no session object, id or
  expiry in the body or in any header, so the member is not obtainable without a second
  `GET /get-session` call — read it from `auth.me()`. Nothing is synthesized in its place.
- 5de9372: fix(client): `auth.me` / `auth.refreshToken` deliver the `SessionResponse` envelope they declare, and `refreshToken` reads the token the route actually serves (#16760)
  
  Both methods annotate their return as `SessionResponse` — ObjectStack's REST
  `{ success, data }` envelope — for `GET /api/v1/auth/get-session`. better-auth
  owns those bytes and answers **bare**. Measured against a real `AuthManager`
  (better-auth 1.7.2, organization plugin) over a real driver:
  
  ```
  GET /api/v1/auth/get-session  (signed in) -> 200 {"user":{…},"session":{…,"token":"…"}}
  GET /api/v1/auth/get-session  (anonymous) -> 200 null
  ```
  
  So `(await client.auth.me()).data.user` type-checked and was `undefined` at
  runtime, while `.user` — the real payload — did not type-check. The annotation
  pointed every caller at the wrong key.
  
  ## What changed
  
  - The bare answer is now lifted into the declared envelope, the same lift
    `auth.login` has always carried for `/sign-in/email`. `SessionResponse` is
    **unchanged** and so is each method's published return annotation: the fix is
    in what the methods produce, not in what they promise.
  - The lift fills `success` as well as `data`. `SessionResponseSchema` is
    `BaseResponseSchema.extend(…)` and that base declares `success` as a required
    boolean, so a body carrying `data` alone still would not parse as the declared
    type.
  - The raw `.user` / `.session` keys are **kept** alongside `data`. They are what
    callers were pushed onto while the declared shape was unreachable; dropping
    them would trade one silent breakage for another.
  - `auth.refreshToken` now reads `data.session.token`. It used to read
    `data.data?.token` — a field this route does not produce at any nesting, so
    the method returned successfully having captured nothing. A bearer-mode client
    calling it to refresh kept whatever credential it already had, silently.
  
  ## The read was not a consequence of the envelope
  
  Worth stating because the reverse is the natural assumption: enveloping the body
  does **not** put a token at `data.token`, because the route serves no top-level
  `token` to lift. The only credential in the body is `session.token`, and that is
  now the read. Fixing the shape alone would have left `refreshToken` exactly as
  inert as it was.
  
  ## FROM → TO
  
  | you wrote | write instead |
  |:--|:--|
  | `(await client.auth.me()).user` | still works — kept deliberately |
  | `(await client.auth.me()).data.user` | now populated (was `undefined`) |
  | `(await client.auth.refreshToken(t)).data.token` | `.data.session.token` |
  
  `refreshToken` stores the **unsigned** session token, which is the spelling
  `/get-session` serves; `bearer()` accepts it and the signed
  `token.signature` form interchangeably, so a client that held the signed form
  stays signed in across the call.
  
  Three answers sat outside the declared type when this change was written and
  are **not** addressed by it. Each has since been answered on its own card, so a
  caller reading this entry does not have to code around any of them:
  
  - the **anonymous** `/get-session` answer, recorded above as `200 null`. It no
    longer needs the published return annotation to widen, because the producer
    moved instead: since #17881 `plugin-auth`'s `refuseAnonymousSession` converts
    better-auth's `200` plus the literal JSON `null` into the declared ADR-0112
    refusal — HTTP `401` with `code: UNAUTHENTICATED` — before it leaves the
    process. The SDK's shared `fetch` wrapper throws on any non-2xx, so an
    anonymous `auth.me()` **rejects** rather than resolving outside its own type.
    Ruled by #17238: the producer moved and `SessionResponseSchema` is untouched.
  - `SessionUser.image`, then declared `z.string().optional()` against a route
    that serves `null` (#17235). It is now declared `z.string().nullish()`, so
    the `"image": null` every `/auth/*` session body carries parses.
  - the sibling `auth.login` / `auth.register`, which then normalized into `data`
    but set no `success` (#17234). They now run this entry's own lift, which
    fills `success` as well as `data`.
- f8fea00: fix(client): `organizations.invite` defaults `role` to `'member'`, so the shorter call it declares actually works (#16582)
  
  `organizations.invite` declares `role?` as **optional** and forwarded the caller's object to better-auth verbatim. better-auth 1.7.2's body schema for `POST /organization/invite-member` makes `role` **required**, so the documented-looking minimal call was refused before it reached any ObjectStack code:
  
  ```
  client.organizations.invite({ email, organizationId })   ->  400  [body.role] Invalid input   (VALIDATION_ERROR)
  ```
  
  Omitting `role` now sends `'member'`. **No published type moves** — `role` stays optional, and a caller who names a role still gets exactly that role on the wire (including `role: undefined`, which is treated as omission rather than dropped).
  
  The default is `'member'` because the sibling `organizations.invitations.resend` has always substituted exactly that over the **same** vendor endpoint. That asymmetry is why the gap stayed invisible: one member of the family papered over the vendor's requirement and the other did not, so only the shorter form ever failed. It is also the least-privileged name in the closed membership vocabulary (ADR-0108 D1 — `orgRoleGrade` floors at `member` and rises only for `owner`/`admin`), and an invitation is a pending row the invitee must still accept, so the implicit choice cannot confer reach the caller did not ask for.
  
  Measured against a real `AuthManager` (better-auth 1.7.2, organization plugin, `teams: { enabled: true }`) over a real `SqlDriver` (better-sqlite3), before and after:
  
  ```
  before:  POST /organization/invite-member  ->  400  {"message":"[body.role] Invalid input","code":"VALIDATION_ERROR"}
  after:   POST /organization/invite-member  ->  200  {"role":"member","status":"pending", ...}
  ```
  
  No caller had to change: the census found no in-repo or Console caller using the two-argument form, so this repairs a path that was declared and unreachable rather than one that was in use.
- 032452a: fix(client): the scoped SDK reads `metadata.prefix` off the advertised routes instead of restating `/meta`
  
  `metadata.prefix` is a live `RestServerConfig` key: REST mounts every metadata
  route under `metaPath = ${basePath}${metadata.prefix}` and the discovery handler
  advertises the same value as `routes.metadata = ${realBase}${metadata.prefix}`.
  Three surfaces describe one set of paths — the mounts, the discovery document,
  and this SDK.
  
  `ScopedEnvironmentClient` restated `/meta` as a literal in all six of its
  metadata methods — `getTypes`, `getItems`, `getItem`, `saveItem`, `deleteItem`,
  `getHistory` — so on a deployment that moved the prefix, every one of them
  called a path the server does not mount. The unscoped twin of each method was
  already correct (it builds `${baseUrl}${getRoute('metadata')}`), so one SDK
  disagreed with itself: the unscoped half read the advertised value while the
  scoped half guessed. Measured on a live server booted at
  `metadata: { prefix: '/metadata' }`, all six went to
  `/api/v1/environments/<id>/meta`, which that deployment answers 404.
  
  The six now build through `metaUrl()`, which takes its base from `_apiBase()`
  and its prefix from the new `_metaPrefix()` — the exact sibling of the
  `_dataPrefix()` derivation that fixed `crud.dataPrefix`, fallback discipline
  included. `_metaPrefix()` prefers the advertised `routes.metadata`, recovers the
  prefix from `routes.data` as a second equation over the same `realBase` when the
  advertised value is not the conventional one, and **declines to `/meta`**
  whenever the document does not determine the answer: an SDK must not become
  unusable because a server's discovery document is missing a key.
  
  Deployments on the default prefix are unaffected, by construction and by
  measurement: the conventional-suffix rule is taken first, so a default
  deployment is answered from `routes.metadata` alone, and a client that never
  connected never reaches a rule at all. The pinned negative control asserts the
  six request URLs of a default deployment byte for byte, for a connected client
  and for an unconnected one, and that the unconnected client puts no discovery
  request on the wire.
  
  The unscoped metadata methods are untouched.
- ab1c585: `POST /two-factor/verify-totp` and `/two-factor/verify-otp` now echo the user row as it stands when the response is written, instead of the pre-rotation snapshot the vendor closes over.
  
  On the enrolment lane — a signed-in caller confirming a new factor — better-auth writes `twoFactorEnabled: true`, rotates the session, and only then calls the `valid(ctx)` closure it built at entry. That closure still holds the pre-rotation session, so a successful verification answered `user.twoFactorEnabled: false` to the very caller who had just switched 2FA on. An account portal reading that body renders the factor as still OFF right after enrolment, and a bearer client that caches the echoed user carries the wrong flag until its next `get-session`.
  
  `two-factor-rotated-token-echo` already repaired the body's other stale member, `token`, on exactly these routes and on exactly this predicate — the response staged a session cookie whose token differs from the one echoed. The `user` member is stale for the same reason, so it is repaired under the same predicate rather than a new one.
  
  - **Two narrowings, both load-bearing.** Only the members the vendor already echoed are written, so the published payload shape (`AuthWireUser`) cannot widen — better-auth's own output filter is a deny-list, and forwarding a raw row would put every column it happens to carry on the wire. And the row is re-read through `internalAdapter` by the id the response itself published, so the repair travels the same output transform that produced the echo (a driver that stores booleans as `1`/`0` cannot change a member's wire type) and can never substitute a different principal into a response.
  - **`/two-factor/verify-backup-code` is untouched.** It does not rotate and already echoed the live row; it is in neither path list, its row is not read, and it is pinned as a negative control on both the in-memory engine and a real `SqlDriver` — an unconditional re-read would have "fixed" the broken lane and quietly rewritten one that was already right.
  - **The failure posture is inherited.** A row read that throws or answers nothing degrades to the vendor's own echo, never to a failed verification and never to a lost `token` repair, which is written first for that reason.
  
  `@objectstack/client` drops the `AuthTwoFactorVerificationResult.user` warning that told callers to re-read the session for the live flag; the wire shape it declares is unchanged.
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [7843663]
- Updated dependencies [ce57857]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [7a25a3e]
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
- Updated dependencies [88a072e]
- Updated dependencies [d4a1a28]
- Updated dependencies [baf9745]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [aaacf1d]
- Updated dependencies [6548118]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
- Updated dependencies [ada2869]
- Updated dependencies [d88a47d]
- Updated dependencies [2f1a6f6]
- Updated dependencies [23fc5d6]
- Updated dependencies [2d34f32]
- Updated dependencies [7b1e4a4]
- Updated dependencies [d7c0241]
- Updated dependencies [9e3c485]
- Updated dependencies [e1796ad]
- Updated dependencies [8271c81]
- Updated dependencies [c9eb773]
- Updated dependencies [fbc12be]
- Updated dependencies [ec2ede0]
- Updated dependencies [4342c99]
- Updated dependencies [132dd13]
- Updated dependencies [d285bf0]
- Updated dependencies [dfeba25]
- Updated dependencies [9059a94]
- Updated dependencies [0a88a80]
- Updated dependencies [2c1011b]
- Updated dependencies [12bb672]
- Updated dependencies [97233b9]
- Updated dependencies [c199772]
- Updated dependencies [f5a7250]
- Updated dependencies [1a2bb9e]
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [6d2571f]
- Updated dependencies [2bf6ef1]
- Updated dependencies [092d460]
- Updated dependencies [09e16a5]
- Updated dependencies [98bd798]
- Updated dependencies [cbcae14]
- Updated dependencies [8261ff7]
- Updated dependencies [24489f1]
- Updated dependencies [fc28c1d]
- Updated dependencies [6d64785]
- Updated dependencies [00c332b]
- Updated dependencies [b3b43b6]
- Updated dependencies [d93400f]
- Updated dependencies [b1d3945]
- Updated dependencies [134b410]
- Updated dependencies [84e6b05]
- Updated dependencies [cb1f274]
- Updated dependencies [5c28cc7]
- Updated dependencies [b0eb9a5]
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [abb01f1]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
- Updated dependencies [66abef3]
- Updated dependencies [25c9a83]
- Updated dependencies [ee5812a]
- Updated dependencies [68fea8b]
- Updated dependencies [c049e74]
- Updated dependencies [bb9794a]
- Updated dependencies [d402e32]
- Updated dependencies [63a8eb4]
- Updated dependencies [9a910c4]
- Updated dependencies [adabccf]
- Updated dependencies [340b6dc]
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [74832b6]
- Updated dependencies [1aa5026]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [0b31d90]
- Updated dependencies [4b58dcf]
- Updated dependencies [c23cfb3]
- Updated dependencies [559041d]
- Updated dependencies [e0d0553]
- Updated dependencies [5100c42]
- Updated dependencies [596090e]
- Updated dependencies [5380daa]
- Updated dependencies [00b38d7]
- Updated dependencies [47a9002]
- Updated dependencies [7056ca5]
- Updated dependencies [731f020]
- Updated dependencies [5eebc9e]
- Updated dependencies [72c1640]
- Updated dependencies [5e5ec9f]
- Updated dependencies [170fd83]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [0318faf]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [b971924]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [5c5b67f]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [ecf90b2]
- Updated dependencies [90ff10a]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [6aa3188]
- Updated dependencies [ae7a35a]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [a9fb83e]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [172b4cf]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [e7f69db]
- Updated dependencies [84156c7]
- Updated dependencies [e0f17a3]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8a44ce7]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [fe677ae]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [e5cf27d]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [615c468]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [89f87f2]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [3062e50]
- Updated dependencies [40b315b]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [2d91c9a]
- Updated dependencies [b285508]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [de8c973]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [e967cbd]
- Updated dependencies [8255a51]
- Updated dependencies [d1c01ff]
- Updated dependencies [9e1689f]
- Updated dependencies [b057434]
- Updated dependencies [f6ceddc]
- Updated dependencies [4c42fd1]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [bc2ec80]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [f03f6c7]
- Updated dependencies [b8ec127]
- Updated dependencies [cf79182]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [80aef80]
- Updated dependencies [65ad77d]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [71629a1]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [96451ec]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [5f9f846]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [d2badf7]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
- Updated dependencies [db76982]
- Updated dependencies [5cf58eb]
- Updated dependencies [66e266c]
- Updated dependencies [3b1dab9]
- Updated dependencies [7607076]
- Updated dependencies [1555ed4]
- Updated dependencies [776d64c]
- Updated dependencies [03b19d9]
- Updated dependencies [6154165]
- Updated dependencies [199002b]
- Updated dependencies [ab450f4]
- Updated dependencies [21ab410]
- Updated dependencies [025588a]
- Updated dependencies [a49e8ae]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [51efbf1]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [7cd5874]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0
  - @objectstack/core@17.5.0

## 17.4.0

### Minor Changes

- 68437d4: The automation resume route's `400 FLOW_FAILED` now says whether the run is stranded.
  
  `POST /api/v1/automation/:name/runs/:runId/resume` answers a run that consumed its pause and then failed with `400 FLOW_FAILED`, and until now its `error.details` carried the run's two artefacts only (`errorMessage`, `summary`). The engine's own verdict was dropped at the door: `AutomationResult.status: 'stranded'` — a run that is terminally failed *but* repairable by an explicit operator verb, because the pause a durable decision was waiting on is gone with the failure — reached the wire as the same `400` a plain terminal failure does, so an HTTP-only caller could not tell "beyond reach" from "repair waiting".
  
  - **`@objectstack/spec`** declares `ResumeFailureDetailsSchema` (`@objectstack/spec/api`): `{ runId, status?: 'failed' | 'stranded', repairable }` — the machine-readable shape of a resume failure told to the caller, declared once so every carrier of the family ruling spells the same members.
  - **`@objectstack/runtime`**: the resume door's `400 FLOW_FAILED` details now carry that structure beside `errorMessage` / `summary`. `runId` is the run the resume was addressed to; `status` is the engine's own stamp, forwarded verbatim when it set one and never synthesised (the subflow-child-failed exit stamps none today); `repairable` is `status === 'stranded'` and is **always present on this arm** — present-and-false on a plain terminal failure, deliberately, so an absent member reads as an older server rather than as "not repairable". The code stays `FLOW_FAILED` (no `FLOW_STRANDED` sibling is minted), so a client that treats it as terminal keeps working and one that wants to offer a repair branches on `details.repairable`, never on the message text. The trigger door and `/actions` are unchanged: they never resume, so the member is absent there and absent means "not a resume".
  - **`@objectstack/client`**: `automation.resume` documents the new members.
- b1b978c: fix(client)!: the `auth.*` family declares the wire shapes better-auth actually sends — thirteen published `Promise< any >` returns narrowed (#14313)
  
  **BREAKING** for a typed caller, and it breaks nothing that ever worked at runtime. No request bytes, no URL and no response handling change: this is a declaration catching up with what the routes have always answered. It ships as `minor` under the lockstep launch-window convention (`scripts/check-changeset-no-major.mjs`) — the version number is not the migration signal here, this entry is.
  
  <!-- adr-0087: not-required (type-surface-only packages/client/src/index.ts#auth.updateUser, packages/client/src/index.ts#auth.changePassword, packages/client/src/index.ts#auth.setInitialPassword, packages/client/src/index.ts#auth.changeEmail, packages/client/src/index.ts#auth.sendVerificationEmail, packages/client/src/index.ts#auth.verifyEmail, packages/client/src/index.ts#auth.sessions.revoke, packages/client/src/index.ts#auth.sessions.revokeOthers, packages/client/src/index.ts#auth.sessions.revokeAll, packages/client/src/index.ts#auth.twoFactor.verifyTotp, packages/client/src/index.ts#auth.twoFactor.disable, packages/client/src/index.ts#auth.twoFactor.verifyBackupCode, packages/client/src/index.ts#auth.accounts.unlink) A published TYPE-SURFACE narrowing. Each of the thirteen members was UNANNOTATED at the merge base, so lib.dom's `Response.json()` published it as an erased `any`; each now declares the shape its route already answered, read off the wire against a real server. No method body changed, so no request or response byte moves, and the diff touches no `packages/spec` path and no ADR-0087 shape surface. The affected party is a TypeScript consumer and the compiler delivers the break at their own call site; `objectstack migrate meta`, `spec-changes.json` and the upgrade guide have nothing to rewrite, so a ledger entry would be false data in the one ledger this gate keeps true. The fourteenth member, `auth.deleteUser`, is deliberately left unannotated and is not named here. -->
  
  Card 2 of 3 of the #12104 family, under the maintainer's 2026-08-31 ruling: the wire contract is the only source of truth, better-auth's own `Date`-typed fields are the pre-serialization SERVER shape, and every timestamp is declared as the ISO-8601 `string` the wire carries — no `Date`, no revival layer.
  
  ## What changed
  
  Thirteen `auth.*` methods ended `return res.json()` with no return annotation, so `lib.dom`'s `Response.json(): Promise< any >` was their published type. Each now declares the shape its route serves, and its `exported-any-returns.json` entry is deleted in the same change (35 entries before, 22 after):
  
  | method | resolved to (before) | resolves to (now) |
  |:--|:--|:--|
  | `client.auth.updateUser(data)` | `any` | `AuthStatusReceipt` |
  | `client.auth.changePassword(req)` | `any` | `AuthPasswordChangeResult` |
  | `client.auth.setInitialPassword(req)` | `any` | `AuthSetInitialPasswordResult` |
  | `client.auth.changeEmail(req)` | `any` | `AuthStatusReceipt` |
  | `client.auth.sendVerificationEmail(req)` | `any` | `AuthStatusReceipt` |
  | `client.auth.verifyEmail(params)` | `any` | `AuthEmailVerificationResult` |
  | `client.auth.sessions.revoke(token)` | `any` | `AuthStatusReceipt` |
  | `client.auth.sessions.revokeOthers()` | `any` | `AuthStatusReceipt` |
  | `client.auth.sessions.revokeAll()` | `any` | `AuthStatusReceipt` |
  | `client.auth.twoFactor.verifyTotp(req)` | `any` | `AuthTwoFactorVerificationResult` |
  | `client.auth.twoFactor.disable(req)` | `any` | `AuthStatusReceipt` |
  | `client.auth.twoFactor.verifyBackupCode(req)` | `any` | `AuthTwoFactorVerificationResult` |
  | `client.auth.accounts.unlink(req)` | `any` | `AuthStatusReceipt` |
  
  `AuthWireUser`, `AuthStatusReceipt`, `AuthPasswordChangeResult`, `AuthEmailVerificationResult`, `AuthTwoFactorVerificationResult` and `AuthSetInitialPasswordResult` are newly exported from `@objectstack/client`. Twelve of these routes are served BARE by better-auth (`auth-route-ledger.ts` records them `source: 'better-auth'`) — there is no `{ success, data }` envelope to unwrap and none is introduced; `setInitialPassword` is ObjectStack's own mount and answers the platform's `{ success: true }` envelope.
  
  ## The exact reads that stop compiling
  
  Everything below compiled before only because `any` is assignable to, and indexable by, everything.
  
  ```ts
  const r = await client.auth.updateUser({ name: 'Ada' });
  r.user;                       // now TS2339 — the route answers `{ status: true }`, NOT the updated user
  r.data;                       // now TS2339 — these routes carry NO envelope
  
  const cp = await client.auth.changePassword({ currentPassword, newPassword });
  cp.user.createdAt.getTime();  // now TS2339 — the wire sends an ISO-8601 STRING, not a Date
  new Date(cp.user.createdAt);  // the correct rewrite
  cp.token.length;              // now TS18047 — `token` is `string | null` (null unless other sessions were revoked)
  
  const v = await client.auth.verifyEmail({ token });
  v.user.email;                 // now TS18047 — `user` is `AuthWireUser | null` (null on a plain verification)
  
  const ok = await client.auth.setInitialPassword({ newPassword });
  ok.status;                    // now TS2339 — ObjectStack's mount answers `{ success: true }`, not `{ status }`
  
  const t = await client.auth.twoFactor.verifyTotp({ code });
  t.user.locale;                // now TS2339 — ObjectStack's own sys_user columns are not on better-auth's wire user
  ```
  
  A caller that only read `status`, `success`, `token` (guarding `null`) or the base user columns needs no change.
  
  ## Timestamps: ISO-8601 `string`, never `Date`
  
  `AuthWireUser.createdAt` / `updatedAt` (and `banExpires`) are the vendor's `Date`-typed fields. The adapter is declared `supportsDates: false`, better-auth revives the stored string into a `Date` server-side, and `JSON.stringify` puts an ISO-8601 string back on the wire — measured `"createdAt":"2026-09-07T07:02:20.593Z"` on a real SQL driver. They are declared `string`, a type-level pin holds them there, and no revival layer exists in the SDK.
  
  ## Where the vendor's own declarations were the wrong answer
  
  - `updateUser`'s OpenAPI stub promises `{ user }`; its handler answers `{ status: true }` and puts the new fields into the session cookie. The receipt is what is declared.
  - `verifyEmail`'s stub declares `user` required; the handler answers `user: null` on a plain verification and the updated user only on a change-email verification.
  - A nullable column (`image`, `banReason`, `banExpires`) arrives as `null` on the SQL drivers and as an ABSENT key on a store that does not materialise unset columns — both measured — so each is `?: … | null`.
  
  ## `auth.deleteUser` is deliberately NOT bound
  
  The fourteenth method keeps its `Promise< any >` and its ledger entry. Its route is switched off by maintainer ruling (2026-08-12 on #7735; `auth-route-ledger.ts` books it `disabled`), and measured against a real server it answers HTTP 404 with a ZERO-BYTE body once the last-local-credential guard is satisfied — so `this.fetch` throws before `res.json()` ever runs and the method has no success path a caller can observe. No declared return type can be honest for a value the runtime never delivers. That the shrink-only ledger still carries exactly this one `auth.*` entry is the mechanism working.
- 7beaaa3: fix(client)!: `oauth.applications.delete` resolves on the zero-byte 200 its route answers, instead of rejecting on every successful delete (#15451)
  
  **BREAKING** on two independent axes, and it makes a published method usable for the first time. Before this change `client.oauth.applications.delete(id)` **rejected on every successful delete** — there was no success path a caller could observe. It ships as `minor` under the lockstep launch-window convention (`scripts/check-changeset-no-major.mjs`); the version number is not the migration signal here, this entry is.
  
  <!-- adr-0087: registered client-oauth-applications-delete-void -->
  
  The fifth and last method of the `oauth.*` family, and the one #14312 / PR #15445 deliberately could not close: its ruling fenced that card to *narrowing published return types*, and no declared return type could be true while the `res.json()` call stood.
  
  ## The defect, measured end to end
  
  Real `betterAuth` + real `@better-auth/oauth-provider` over the real ObjectQL adapter on real SQLite, a real signed-up user and a real session, driven through the **real** `ObjectStackClient` with only the socket stood in for:
  
  ```
  POST /api/v1/auth/oauth2/delete-client  ->  200 · 0 bytes
                                              content-type: application/json
                                              content-length: (absent)
  through the client, BEFORE  ->  REJECTED: SyntaxError | Unexpected end of JSON input
  the row, server-side        ->  ALREADY GONE (get-client answers 404 not_found)
  through the client, AFTER   ->  RESOLVED | undefined
  ```
  
  The handler returns nothing and the vendor declares the endpoint `void`. `res.json()` had nothing to parse, so the method rejected — *after* the delete had committed. A caller who did the obvious thing saw a failure, retried, and the retry failed **differently**, because the row no longer existed.
  
  ## What changes for a caller
  
  | | before | now |
  |:--|:--|:--|
  | a successful delete | rejects `SyntaxError` | resolves |
  | the resolved value | `any` (unreachable — the promise never resolved) | `void` |
  | deleting a client that is not there | rejects `not_found` | rejects `not_found` — unchanged |
  | a malformed non-empty body | rejects `SyntaxError` | rejects `SyntaxError` — unchanged |
  
  ⚠️ **The `catch` you wrote around this call stops firing on success.** Code shaped like
  
  ```ts
  try { await client.oauth.applications.delete(id); }
  catch { /* the delete probably worked anyway */ }
  ```
  
  still compiles and still runs, but its catch block was executing on **every** successful delete and now executes only on a real failure. Any workaround that lived in there is now inert and can be deleted. And because the promise never used to resolve, a read off its resolved value — `(await …delete(id)).deleted` — was dead code that has never executed; it now stops compiling (TS2339), which is the compiler delivering the change at the call site.
  
  ## Why `void`, and not `{ deleted: boolean }`
  
  "Deleted" and "was already gone" **are** distinguished by the route, but on the error channel: a missing client answers 404 `{ error: 'not_found' }`, which the client already raises as a throw. The 200 answer carries zero bytes and therefore zero information, so a synthesised `{ deleted: true }` would be a shape the wire never sends and strictly less informative than the 404 a caller already receives.
  
  ## Why the emptiness is detected by reading the body
  
  Both shortcuts were measured against the real route and both are unusable: the status is **200**, not the `204` five other delete surfaces in this client key off, and the response carries **no `content-length` header at all** — so a header test would never fire and would leave the defect in place while looking like a fix. The body itself is the only thing that answers.
  
  A non-empty body is still parsed and its failure still thrown, so **the only behaviour this change moves is the zero-byte case**: a malformed response stays loud, and the day this route grows a payload, surfacing it is a deliberate widening of the return type rather than a silent change of shape.
  
  `packages/client/exported-any-returns.json` loses this method's entry in the same change — the ledger is shrink-only, so the entry goes **with** the binding. Its last `oauth.*` entry is now gone; 35 sites remain open.
- e944fdb: fix(client)!: the `oauth.*` family declares the wire shapes better-auth actually sends — four published `Promise< any >` returns narrowed (#14312)
  
  **BREAKING** for a typed caller, and it breaks nothing that ever worked at runtime. No request bytes, no URL and no response handling change: this is a declaration catching up with what the routes have always answered. It ships as `minor` under the lockstep launch-window convention (`scripts/check-changeset-no-major.mjs`) — the version number is not the migration signal here, this entry is.
  
  <!-- adr-0087: not-required (type-surface-only packages/client/src/index.ts#register, packages/client/src/index.ts#getPublic, packages/client/src/index.ts#consent) A published TYPE-SURFACE narrowing. Each member was UNANNOTATED at the merge base, so lib.dom's `Response.json()` published it as an erased `any`; each now declares the shape its route already answered. No method body changed, so no request or response byte moves, and the diff touches no `packages/spec` path and no ADR-0087 shape surface. The affected party is a TypeScript consumer and the compiler delivers the break at their own call site; `objectstack migrate meta`, `spec-changes.json` and the upgrade guide have nothing to rewrite, so a ledger entry would be false data in the one ledger this gate keeps true. DISCLOSURE, not an omission: the fourth narrowed member of this changeset is `oauth.applications.get` (index.ts line 3184; unannotated at base, `Promise` of `OAuthApplication` at HEAD). It satisfies this same predicate on a direct reading, but it is deliberately NOT named above, because the reference `packages/client/src/index.ts#get` does not address it: this file declares 13 members named `get`, predicate 4 reads the FIRST one (line 1928), and that member is unrelated and unannotated at both revs. Naming it would assert a verified fact about the wrong member; the ambiguity is filed as its own card. -->
  
  Card 1 of 3 of the #12104 family, under the maintainer's 2026-08-31 ruling: the wire contract is the only source of truth, and better-auth's own `Date`-typed fields are the pre-serialization SERVER shape, not the wire fact.
  
  ## What changed
  
  Four methods ended `return res.json()` with no return annotation, so `lib.dom`'s `Response.json(): Promise< any >` was their published type. Each now declares the shape its route serves, and its `exported-any-returns.json` entry is deleted in the same change:
  
  | method | resolved to (before) | resolves to (now) |
  |:--|:--|:--|
  | `client.oauth.applications.register(req)` | `any` | `OAuthApplicationRegistration` |
  | `client.oauth.applications.get(id)` | `any` | `OAuthApplication` |
  | `client.oauth.applications.getPublic(id)` | `any` | `OAuthApplicationPublic` |
  | `client.oauth.consent(req)` | `any` | `OAuthConsentResult` |
  
  `OAuthApplication`, `OAuthApplicationRegistration`, `OAuthApplicationPublic` and `OAuthConsentResult` are newly exported from `@objectstack/client`. These four routes are served BARE by better-auth (`auth-route-ledger.ts` records them `source: 'better-auth'`) — there is no `{ success, data }` envelope to unwrap, and none is introduced.
  
  ## The exact reads that stop compiling
  
  Everything below compiled before only because `any` is assignable to, and indexable by, everything.
  
  ```ts
  const app = await client.oauth.applications.get('c_1');
  app.data;                     // was fine; now TS2339 — these routes carry NO envelope
  app.anythingAtAll;            // was fine; now TS2339
  
  const pub = await client.oauth.applications.getPublic('c_1');
  pub.client_secret;            // now TS2339 — the public projection hand-picks 7 columns
  pub.grant_types;              // now TS2339 — same reason
  pub.disabled;                 // now TS2339 — same reason
  
  const decision = await client.oauth.consent({ accept: true });
  decision.client_id;           // now TS2339 — consent answers `{ redirect, url }`
  
  // Timestamps are RFC 7591 NUMBERS (Unix epoch seconds), so a caller that
  // guessed `Date` or ISO `string` now fails:
  new Date(app.client_id_issued_at!).toISOString();   // TS2769: number is not a Date arg
  app.client_id_issued_at!.slice(0, 10);              // TS2339: not a string
  new Date(app.client_id_issued_at! * 1000);          // the correct rewrite
  ```
  
  A caller that only read `client_id`, `client_secret`, `redirect_uris` or `url` needs no change.
  
  ## Timestamps: `number`, not `Date` and not ISO-8601
  
  The ruling ordered every `Date`-typed field declared as an ISO `string` and forbade both a `Date` declaration and a runtime revival layer. **This family has no `Date` field to convert.** RFC 7591 carries `client_id_issued_at` and `client_secret_expires_at` as Unix-epoch SECONDS, and the provider converts its stored `Date` to a number before serialising, so the wire sends neither a `Date` nor an ISO string. Both are declared `number`, and a type-level pin holds them there. The ruling's prohibitions are satisfied: nothing declares a `Date`, and no revival layer exists.
  
  ## Two places better-auth's own types were the wrong answer
  
  Read off the wire against a real server, not off the vendor's `.d.ts`:
  
  - `getPublic` is declared `OAuthClient` — the full row — but its handler hand-picks seven columns. `OAuthApplicationPublic` is that projection, derived with `Pick` so it cannot drift from its parent. Its `redirect_uris` is always `[]` on this route and carries no information.
  - `user_id` and `application_type` are declared nullable by the vendor, but the serialiser folds a null column to `undefined`, so `null` is unreachable and is not declared.
  
  ## `oauth.applications.delete` is deliberately NOT bound
  
  The fifth method of the family keeps its `Promise< any >` and its ledger entry. Its route answers HTTP 200 with a zero-byte body, so its `res.json()` rejects with a `SyntaxError` on every successful delete. No annotation can be honest while that call stands, and binding it needs a behaviour change — a decision beyond this card's type-narrowing scope. That the shrink-only ledger still carries exactly this one entry is the mechanism working.
- 7092d63: fix(client)!: the `organizations.*` family declares the wire shapes better-auth actually sends — nineteen published `Promise< any >` returns narrowed, twenty ledger entries closed (#14314)
  
  **BREAKING** for a typed caller, and it breaks nothing that ever worked at runtime. No request bytes, no URL and no response handling change: this is a declaration catching up with what the routes have always answered. It ships as `minor` under the lockstep launch-window convention (`scripts/check-changeset-no-major.mjs`) — the version number is not the migration signal here, this entry is.
  
  <!-- adr-0087: not-required (type-surface-only packages/client/src/index.ts#organizations.setActive, packages/client/src/index.ts#organizations.get, packages/client/src/index.ts#organizations.invite, packages/client/src/index.ts#organizations.leave, packages/client/src/index.ts#organizations.updateMemberRole, packages/client/src/index.ts#organizations.getActiveMember, packages/client/src/index.ts#organizations.invitations.cancel, packages/client/src/index.ts#organizations.invitations.accept, packages/client/src/index.ts#organizations.invitations.reject, packages/client/src/index.ts#organizations.teams.create, packages/client/src/index.ts#organizations.teams.update, packages/client/src/index.ts#organizations.teams.delete, packages/client/src/index.ts#organizations.teams.addMember, packages/client/src/index.ts#organizations.teams.removeMember) A published TYPE-SURFACE narrowing. Each of the nineteen members was UNANNOTATED at the merge base, so lib.dom's `Response.json()` published it as an erased `any`; each now declares the shape its route already answered, read off the wire against a real server. The fourteen refs above are the ones the dotted-path walker can resolve. The other FIVE members narrowed by this same change — organizations.create, organizations.update, organizations.listMembers, organizations.delete and organizations.removeMember — are direct members of `organizations` whose names recur inside its nested `teams` / `invitations` literals, and the walker counts nested same-named definitions inside the region, so they have no resolvable spelling today (filed as #16571); they carry the same annotation change, are pinned by the same type-level test and are judged by check:exported-any-returns on the built dist. No method body changed, so no request or response byte moves, and the diff touches no `packages/spec` path and no ADR-0087 shape surface. The affected party is a TypeScript consumer and the compiler delivers the break at their own call site; `objectstack migrate meta`, `spec-changes.json` and the upgrade guide have nothing to rewrite, so a ledger entry would be false data in the one ledger this gate keeps true. The twentieth ledger entry, `organizations.invitations.resend`, carries no annotation of its own and closes because it delegates to the now-bound `invite`; it is not named here because its site is unchanged. -->
  
  Card 3 of 3 of the #12104 family, under the maintainer's 2026-08-31 ruling: the wire contract is the only source of truth, better-auth's own `Date`-typed fields are the pre-serialization SERVER shape, and every timestamp is declared as the ISO-8601 `string` the wire carries — no `Date`, no revival layer.
  
  ## What changed
  
  Nineteen `organizations.*` methods ended `return res.json()` with no return annotation, so `lib.dom`'s `Response.json(): Promise< any >` was their published type. Each now declares the shape its route serves, and its `exported-any-returns.json` entry is deleted in the same change — together with the entry for `organizations.invitations.resend`, which has no annotation of its own and inherits `invite`'s (22 entries before, 2 after):
  
  | method | resolved to (before) | resolves to (now) |
  |:--|:--|:--|
  | `client.organizations.create(req)` | `any` | `OrganizationCreateResult` |
  | `client.organizations.update(id, data)` | `any` | `OrganizationEchoWire` |
  | `client.organizations.setActive(id)` | `any` | `OrganizationWire \| null` |
  | `client.organizations.get(id)` | `any` | `OrganizationFullWire \| null` |
  | `client.organizations.listMembers(id)` | `any` | `OrganizationMembersPage` |
  | `client.organizations.invite(req)` | `any` | `OrganizationInvitationWire<'pending'>` |
  | `client.organizations.leave(id)` | `any` | `OrganizationMemberWithUserWire` |
  | `client.organizations.delete(id)` | `any` | `OrganizationWire` |
  | `client.organizations.removeMember(id, params)` | `any` | `OrganizationRemoveMemberResult` |
  | `client.organizations.updateMemberRole(id, params)` | `any` | `OrganizationMemberWire` |
  | `client.organizations.getActiveMember(id)` | `any` | `OrganizationMemberWithUserWire` |
  | `client.organizations.invitations.cancel(id)` | `any` | `OrganizationInvitationWire<'canceled'>` |
  | `client.organizations.invitations.accept(id)` | `any` | `OrganizationInvitationAcceptResult` |
  | `client.organizations.invitations.reject(id)` | `any` | `OrganizationInvitationRejectResult` |
  | `client.organizations.invitations.resend(inv)` | `any` (inherited) | `OrganizationInvitationWire<'pending'>` (inherited from `invite`) |
  | `client.organizations.teams.create(req)` | `any` | `OrganizationTeamWire` |
  | `client.organizations.teams.update(params)` | `any` | `OrganizationTeamWire` |
  | `client.organizations.teams.delete(params)` | `any` | `OrganizationTeamRemovedReceipt` |
  | `client.organizations.teams.addMember(params)` | `any` | `OrganizationTeamMemberWire` |
  | `client.organizations.teams.removeMember(params)` | `any` | `OrganizationTeamMemberRemovedReceipt` |
  
  `OrganizationWire`, `OrganizationEchoWire`, `OrganizationCreateResult`, `OrganizationFullWire`, `OrganizationMemberWire`, `OrganizationMemberUserWire`, `OrganizationMemberWithUserWire`, `OrganizationMembersPage`, `OrganizationRemoveMemberResult`, `OrganizationInvitationWire`, `OrganizationInvitationAcceptResult`, `OrganizationInvitationRejectResult`, `OrganizationTeamWire`, `OrganizationFullTeamWire`, `OrganizationTeamMemberWire`, `OrganizationTeamRemovedReceipt` and `OrganizationTeamMemberRemovedReceipt` are newly exported from `@objectstack/client`. Every one of these routes is served BARE by better-auth (`auth-route-ledger.ts` records them `source: 'better-auth'`) — there is no `{ success, data }` envelope to unwrap and none is introduced. `@objectstack/spec/identity`'s `Organization` / `Member` / `Invitation` are deliberately NOT relayed: each declares `updatedAt` required, and the wire never carries it (the adapter's output transform walks better-auth's own schema, which has no such column); `InvitationStatus` IS relayed, narrowed to the literal each handler pins.
  
  ## The exact reads that stop compiling
  
  Everything below compiled before only because `any` is assignable to, and indexable by, everything.
  
  ```ts
  const org = await client.organizations.setActive(id);
  org.id;                          // now TS18047 — `setActive` (and `get`) answer `null` for an empty id with no active organization
  if (org?.metadata) JSON.parse(org.metadata);   // fine — on the READ routes `metadata` is the stored JSON text, `null`/absent when unset
  (await client.organizations.get(id))!.metadata.plan;   // now TS2339 — it is a string here, not an object
  
  const echo = await client.organizations.update(id, { metadata: { plan: 'pro' } });
  JSON.parse(echo.metadata);       // now TS2345 — the two WRITE routes (`create`, `update`) echo `metadata` already decoded
  
  const deleted = await client.organizations.delete(id);
  deleted.length;                  // now TS2339 — the route answers the organization ROW, not the id string the vendor's OpenAPI stub declares
  deleted.updatedAt;               // now TS2339 — `sys_organization.updated_at` never reaches the wire
  deleted.createdAt.getTime();     // now TS2339 — ISO-8601 STRING, not a Date; `new Date(deleted.createdAt)` is the rewrite
  
  const m = await client.organizations.updateMemberRole(id, { memberId, role: 'admin' });
  m.member.role;                   // now TS2339 — the row is answered BARE, not as `{ member }` (the vendor's stub is wrong)
  
  const removed = await client.organizations.removeMember(id, { memberIdOrEmail });
  removed.member.user.email;       // now TS18048 — `user` is joined on ONLY when the member was addressed by email
  
  const inv = await client.organizations.invite({ email, organizationId: id });
  if (inv.status === 'accepted') { /* now TS2367 — `invite` answers the literal `'pending'` */ }
  
  (await client.organizations.listMembers(id)).data;   // now TS2339 — no envelope on any route of this family
  ```
  
  A caller that read `id`, `name`, `slug`, `role`, `email`, `members`, `total` or `message` off these values, or narrowed `null` where it can arrive, needs no change.
  
  ## Timestamps: ISO-8601 `string`, never `Date`
  
  `createdAt` on every row type, `updatedAt` on teams and `expiresAt` on invitations are the vendor's `Date`-typed fields. The adapter is declared `supportsDates: false`, better-auth revives the stored string into a `Date` server-side, and `JSON.stringify` puts an ISO-8601 string back on the wire — measured `"createdAt":"2026-09-07T09:27:01.545Z"` on a real SQL driver. They are declared `string`, a type-level pin holds them there, and no revival layer exists in the SDK.
  
  ## Where the vendor's own declarations were the wrong answer
  
  - `delete`'s OpenAPI stub declares the deleted id as a `string`; the handler answers the organization row.
  - `updateMemberRole`'s stub declares `{ member }`; the handler answers the membership row bare, without `user`.
  - `metadata` is one column with two wire forms: `create` and `update` decode it, every read route answers the stored JSON text (`setActive`, `get`, `delete`, `list`).
  - `removeMember` joins `user` on only when the member was addressed by email; the by-id path strips it.
  - Inside `get(...).teams` the vendor's `memberCount` is NOT stripped (it is on `teams.create` / `teams.update`). `teams.update` writes no timestamp of its own — `updatedAt` there comes from better-auth's team schema (`onUpdate` default, applied on every update) with the platform's `sys_team.updated_at` stamping behind it, measured on a real SQL driver; the default team minted at organization creation is written without `updatedAt` by the vendor and carries the platform's stamp, so `get(...).teams[].updatedAt` is declared optional as the safe direction.
  
  ## Not a behaviour change
  
  `getActiveMember(organizationId)` keeps sending its query parameter; the measured fact that the server ignores it and answers the session's ACTIVE organization is recorded in the method's JSDoc and filed separately — a body change is outside this family's ruled narrowing scope.
- e08892d: `cloneData` reports `droppedFields` like every other create face: `CloneDataResponseSchema` (`@objectstack/spec/api`) gains an optional `droppedFields` member of the same shape as `CreateDataResponseSchema`'s, and the `POST /data/:object/:id/clone` 201 body carries it whenever the engine stripped a static `readonly` column from the clone.
  
  A clone IS a create, and it is the one create shape that can carry a read-only column without the caller typing it: the source row is copied whole (`approval_status: 'approved'` included), `overrides` are applied on top, and the copy is inserted. Since the create-side strip moved into `engine.insert` that column has been stripped and logged at `warn` — but the 201 body said nothing, so a caller that cloned an approved record and read `record.approval_status: 'draft'` back had no field in the response telling it why, while `createData`, `createManyData`, `insertManyData` and every `batchData` row that created already answered on the wire. Maintainer ruling 2026-09-08 (option 1 on #15703): report it, the same way.
  
  - **`@objectstack/spec`** — `CloneDataResponseSchema.droppedFields`: `DroppedFieldsEvent[]`, optional, omit-when-empty — present ONLY when ≥1 field was dropped, and the clone still succeeded without them (status unchanged). The schema is declared AS PRODUCED, so the member and the producer land in one change. Additive: a client that reads only `object` / `id` / `sourceId` / `record` sees no difference.
  - **`@objectstack/metadata-protocol`** — `cloneData` passes the engine the same `onFieldsDropped` listener `createData` wires and spreads the collected events onto its return as `droppedFields`. The strip itself is unchanged and still the engine's (`isSystem`-gated, `defaultValue` re-derived); what is new is that a copied-in or overridden readonly key is now named in the body instead of only in the server log.
  - **`@objectstack/client`** — `CloneDataResult` (the declared mirror of `CloneDataResponseSchema`, the return type of `client.data.clone`) gains the same optional `droppedFields?: DroppedFieldsEvent[]`, so a TypeScript caller reads the member without a cast; its docblock no longer states that the clone producer emits no write-observability event.
  
  Body only, deliberately: the clone route relays the producer verbatim and sets no `X-ObjectStack-Dropped-Fields` header (the single-record `POST /data/:object` and `PATCH /data/:object/:id` mounts do); the schema's `.describe()` says so rather than promising a header the route does not send.
- 61b4eb3: `client.meta.getHistory` answers the published `HistoryMetaItemResponse` on **both** of its exits, and the route ledger names the schema.
  
  **BREAKING (types):** the unscoped `client.meta.getHistory` declared a hand-written inline shape whose `actor` member was `string`. The door answers `null` there for every system-initiated write — boot sync, migration, a scheduled job — and the published schema declares it "never a sentinel string", so consumers that resolve the actor against `sys_user` must be able to tell "nobody" from "a user id". Reading `actor` without a null check compiled against a promise the door has never made; it no longer compiles. The same rebind closes the vocabulary of `op` (the ADR-0008 §2.4 change-log verbs, previously a plain `string`).
  
  Three members the inline shape omitted become reachable in the same move: `version` (the per-`(org,type,name)` lineage counter that `rollbackItem({ toVersion })` pins against), `previousName` (set on `op: "rename"`), and `ref.version`. `ref.org` was declared optional and is now what the producer always writes.
  
  The scoped twin — `client.environments.use(id).meta.getHistory` — carried no declaration at all: no return annotation, and the SDK's internal unwrap called with no type argument, so the published method resolved to `Promise<unknown>` and every caller had to narrow by hand against nothing. It is the SAME mount as the unscoped exit, replayed against `/environments/:environmentId`, so it answers a byte-identical body; the two now name one type. Binding only one exit would have relocated that divergence rather than removed it, and the equality of the two declared types is pinned rather than left to review.
  
  `@objectstack/rest` is `patch`: the route-ledger row for `GET /api/v1/meta/:type/:name/history` now names `HistoryMetaItemResponseSchema`. Data only, in a package-internal module — no route, handler or emitted byte changes. The row could not name the schema before because the declaration (#12005) landed after the row was written.
  
  No wire byte moves anywhere in this change. `HistoryMetaItemResponseSchema` is a describe-only transcription of what `historyMetaItem` already returned, and the SDK's runtime path is untouched — only what the compiler knows about it.
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing here is reachable by `objectstack migrate meta`: no spec property, metadata key, accepted value or exported symbol is retired, `packages/spec` is not touched at all, and no stored metadata changes shape. The affected party is a TypeScript consumer and the delivery channel is the compiler at their own call site; the remedy is a null check on `actor`, which is application code rather than a metadata migration. `type-surface-only` is deliberately NOT claimed: its predicate 4 admits a narrowing that starts from `any`, `unknown` or no annotation, and while the scoped exit is exactly that case, the unscoped exit starts from a CONCRETE inline object type whose members change — the case that category's header names as outside its class. -->

### Patch Changes

- cf74a11: The client SDK reads the CRUD data prefix off the discovery document instead of restating `/data` as a literal, so a deployment that sets a non-default `crud.dataPrefix` is reachable through the scoped surface.
  
  `crud.dataPrefix` moves two things together: REST mounts every CRUD route under `${basePath}${crud.dataPrefix}`, and the discovery handler advertises the same value as `routes.data = ${realBase}${crud.dataPrefix}`. The SDK is the third surface describing those same paths, and its scoped half was not reading the value — it wrote `/data` into all seventeen of its data methods. On a deployment that moved the prefix, that half called paths the server does not mount, while the unscoped half of the *same* SDK called the right ones: the unscoped methods build `${baseUrl}${getRoute('data')}` and `routes.data` already carries the prefix. One SDK disagreed with itself about where the data routes are.
  
  - **`_dataPrefix()` recovers the prefix from the advertised routes.** `routes.data` is one string carrying two unknowns (`{realBase}{dataPrefix}`) and no discovery key carries either half alone, so the split is recovered in two steps. A value that already ends with the conventional `/data` *is* the default prefix — taken first, which is what makes the change unable to regress any deployment that works today: every later rule can only run in the branch where the previous single-literal code was already wrong. Otherwise `routes.metadata` supplies the missing equation, being `{realBase}{metadata.prefix}` over the same base, so the two advertised routes share exactly `realBase` plus whatever their prefixes share; cutting that common run back to its last `/` lands on the boundary. This also covers a document served from the environment-scoped mount, where both routes carry the same `/environments/{id}` segment.
  - **It declines rather than guess.** Where the document does not determine the split — no advertised routes, no `routes.metadata`, or a derived prefix of `/` or empty — the derivation returns the conventional `/data`, which is byte-identical to the previous behaviour. This follows the rule the neighbouring `_apiBase()` already sets in this file, and it is why an unconnected client is unaffected.
  - **`_apiBase()` strips the advertised prefix instead of the literal `/data`.** It previously declined whenever the prefix was non-default, because the only suffix it knew how to strip was `/data`. It now strips whatever `_dataPrefix()` read, so the base and the prefix are derived by one rule and cannot disagree. On every default-prefix deployment the result is unchanged.
  
  No new client option and no new configuration: the value is read from the server that already publishes it. A client that never calls `connect()` builds exactly the URLs it built before.
- 92dc937: The README's analytics and automation examples read the resolved payload.
  
  `client.analytics.query` / `analytics.meta` and `client.automation.trigger` stopped handing back the dispatcher's `{ success, data }` envelope in 17.0.0: each resolves to the payload itself. The README's namespace tour still showed all three as bare `await` calls with nothing reading the resolved value, so the package's own front page taught nothing about which shape comes back — neither wrong nor useful. Each of the three now assigns its result and reads one member of it: `report.rows` / `report.fields[0].name` (`AnalyticsResult`), `cubes[0].name` (the bare `CubeMeta[]`), `run.status` (`AutomationResult`) — the members those contracts actually declare, read off the payload rather than off a `data` wrapper.
  
  No behaviour changes; this is the README that ships inside the package. The docs site's Client SDK and Data API pages take the same treatment in the same PR.
- 31e7542: The README's namespace tour calls `approvals.approve` / `approvals.reject` with the decision object they declare, and `auth.register` with the field its schema requires.
  
  `approve` and `reject` take `(requestId: string, decision?: { actorId?: string; comment?: string; attachments?: string[] })`. The tour passed the comment as a bare string — `approve(requestId, 'LGTM')` — which a TypeScript reader hits as `TS2559` and a JavaScript reader does not hit at all: the string goes out as the request body where the route reads the decision object's fields, so the approval is recorded and its **reason is silently dropped**. In an approvals surface a lost reason is not a typo. The calls now read `{ comment: 'LGTM' }` / `{ comment: 'Incomplete' }`, the spelling the docs site's Client SDK page already carried.
  
  Type-checking the whole fence against the package's own built `dist/index.d.ts` found one more call in the same defect class — a live method given the wrong argument shape. `auth.register` takes `RegisterRequest`, whose schema declares `name: z.string()` as required (and pins the rejection of a request without it); the tour passed only `{ email, password }`, failing `TS2345`. It now passes `name` as well, again matching the Client SDK page. All 35 calls in the fence type-check clean against the built declarations after this change.
  
  No behaviour changes and no source change: this is the README, and `files` ships `README.md` inside the tarball, so correcting it moves what `@objectstack/client` publishes — it is the package's npm front page.
- 29bef09: The README's namespace tour documents the `ai` surface that exists, not the three methods v17 removed.
  
  `client.ai.nlq` / `.suggest` / `.insights` were deleted in 17.0.0 (#3718) — and no server in any repo ever mounted `/api/v1/ai/{nlq,suggest,insights}`, so they 404ed for the whole life of the namespace. The README's "AI Services" example still showed all three. Because `files` ships `README.md` inside the tarball, that example is the package's npm front page: a TypeScript reader copying it gets TS2339 on three properties that are not on `client.ai`, and a JavaScript reader gets a runtime `TypeError`.
  
  The block now shows the surface the client really exposes — `ai.chat` (with a read of `answer.content` / `answer.usage`), `ai.complete`, `ai.models`, `ai.conversations.list`, `ai.agents.chat`, `ai.pendingActions.list` — every call type-checked against the package's own published `dist/index.d.ts`. It also names the condition a reader will otherwise hit unexplained: the AI routes are served by `service-ai` (a Cloud/EE package), and an environment without it answers 501 rather than 404, with the remedy discovery reports under `services.ai`.
  
  No behaviour changes. `patch` rather than no changeset because the README is a published file of this package, so correcting it changes what `@objectstack/client` ships; the docs site's Client SDK page already carried this correction and is untouched here.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
- Updated dependencies [2ed6be6]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [07f40e5]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [8f404a5]
- Updated dependencies [68437d4]
- Updated dependencies [abb140c]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [d5d8d50]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [b0529e1]
- Updated dependencies [66dc6ab]
- Updated dependencies [6f94458]
- Updated dependencies [6e67b86]
- Updated dependencies [132742f]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [6491463]
- Updated dependencies [89cf4d6]
- Updated dependencies [21c5dcb]
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [2025b1f]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [a84e1ce]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [f502898]
- Updated dependencies [51ae731]
- Updated dependencies [af7edfe]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [c677cda]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [cc00df2]
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [4771bd9]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [0db2947]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [094b8fd]
- Updated dependencies [c7aca0d]
- Updated dependencies [c1d8f98]
- Updated dependencies [8e0b297]
- Updated dependencies [d4f9b2a]
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
- Updated dependencies [a727043]
- Updated dependencies [c5d6803]
- Updated dependencies [10d05bb]
- Updated dependencies [69602e5]
- Updated dependencies [c3ce76c]
- Updated dependencies [7936b29]
- Updated dependencies [46803fa]
- Updated dependencies [c2a336c]
- Updated dependencies [9f890d3]
- Updated dependencies [0bb2318]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [9408b7f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [f89812e]
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0
  - @objectstack/core@17.4.0

## 17.3.0

### Minor Changes

- 87042b5: feat(client,cli)!: `client.projects.*` becomes `client.environments.*`, the scoped sub-client becomes `ScopedEnvironmentClient`, and the unwrap keys follow the wire (#12866, #12882, ADR-0006 D2)
  
  <!-- adr-0087: not-required (runtime-interface-only packages/client/src/index.ts#ObjectStackClient) The renamed surface is a member of a published runtime TypeScript class and the response-key shapes it declares inline. There is no Zod schema, no `packages/spec` declaration, no authorable key and no stored representation behind either half — measured 2026-08-28: zero `projects` envelope contracts anywhere in `packages/spec/src`, positive control being that `environments` hits do exist there. So `objectstack migrate meta` has nothing to visit and there is no tombstone to mint. The channel that reaches every affected consumer is the COMPILER, at the call site, which is strictly more precise than a ledger line; the wire half is carried by the paired control-plane release in the same coordinated window. MEASURED CAVEAT, recorded here rather than worked around: this claim is REFUSED by check-adr-0087-registration at step 4, because `packages/spec/src/api/contract.zod.ts` names `ObjectStackClient` in a JSDoc PROSE comment (line 164, describing what `unwrapResponse` keys on) while neither declaring nor importing it, and the predicate does not strip comments before scanning a metadata surface for references. Steps 1-3 pass. The disposition is left stated rather than swapped for `no-migration-prescription`, which would mechanically pass only through a detector blind spot while contradicting the migration table below it — the exact anti-pattern this gate's own header records as #8299. -->
  
  
  **BREAKING** public-API rename on `@objectstack/client`, and a breaking change to
  the `--format json` payload of the `os environments` command family. It lands
  after the v17.0.0 cut, so the lockstep launch-window convention ships it as
  `minor` (`scripts/check-changeset-no-major.mjs`); the version number is not the
  migration signal here, this entry is.
  
  This is the **SDK half** of one coordinated cross-repo rename. The **producer
  half** is the cloud control plane, which renames the same field keys on the same
  endpoints. Neither half ships alone: shipping the SDK half by itself is
  ADR-0006 D3, permanently declined, as is any mapping layer between the two
  spellings.
  
  ## Migration
  
  **No aliases exist.** The old namespace is gone, not deprecated — there is no
  `client.projects` getter, no `res.project ?? res.environment` hedge, and none is
  coming (ADR-0006 D3 declined a mapping layer with reasons; the v5.0 rename rule
  「no aliases」 is the standing one). Every call site moves in one edit.
  
  ### Method namespace
  
  | before | after |
  | --- | --- |
  | `client.projects.list(…)` | `client.environments.list(…)` |
  | `client.projects.get(id)` | `client.environments.get(id)` |
  | `client.projects.create(req)` | `client.environments.create(req)` |
  | `client.projects.update(id, patch)` | `client.environments.update(id, patch)` |
  | `client.projects.delete(id, opts)` | `client.environments.delete(id, opts)` |
  | `client.projects.activate(id)` | `client.environments.activate(id)` |
  | `client.projects.rotateCredential(…)` | `client.environments.rotateCredential(…)` |
  | `client.projects.updateHostname(…)` | `client.environments.updateHostname(…)` |
  | `client.projects.updateVisibility(…)` | `client.environments.updateVisibility(…)` |
  | `client.projects.listRevisions(…)` | `client.environments.listRevisions(…)` |
  | `client.projects.listBranches(id)` | `client.environments.listBranches(id)` |
  | `client.projects.renameBranch(…)` | `client.environments.renameBranch(…)` |
  | `client.projects.deleteBranch(…)` | `client.environments.deleteBranch(…)` |
  | `client.projects.retryProvisioning(id)` | `client.environments.retryProvisioning(id)` |
  | `client.projects.listDrivers()` | `client.environments.listDrivers()` |
  | `client.projects.packages.*` | `client.environments.packages.*` |
  
  The URL paths are unchanged — they were already on the `environments` spelling
  (`/api/v1/cloud/environments/…`). Only the method namespace and the response
  field keys move.
  
  ### Response keys
  
  | before | after | where |
  | --- | --- | --- |
  | `res.projects` | `res.environments` | `list` (the `total` key is unchanged) |
  | `res.project` | `res.environment` | `get`, `update`, `activate`, `updateHostname`, `updateVisibility`, `retryProvisioning` |
  
  The joined blocks on `get` (`database`, `credential`, `membership`,
  `organization`) keep their names, as do every `packages.*` key, the
  `delete`/`listBranches`/`renameBranch`/`deleteBranch` payloads (already
  `environmentId`-keyed), and `listRevisions`.
  
  ### Two declarations that were false before this change
  
  Measured 2026-08-28 against the cloud repo's `main`, and corrected here rather
  than carried forward under a new spelling:
  
  - **`create` never answered a `project` key at all.** `POST /api/v1/cloud/environments`
    has always answered `{ environment, warnings, durationMs, hostnameAssignment? }`.
    The old `{ project: any; database: any }` declaration was not merely
    pre-rename, it was wrong against the running control plane — and
    `os environments create` read `res.project.id` through it, so the default
    `--activate` silently never activated and the table output printed
    `undefined`. Both are fixed by this rename.
  - **`create` declares no `database` key.** That route does not send one; the key
    was declared NON-optional, so `res.database.driver` typechecked and threw. The
    method that really answers a `database` block is `get`, which keeps it.
  
  The keys `create` does send beside `environment` (`warnings`, `durationMs`,
  `hostnameAssignment`) are deliberately still undeclared — adding them is new
  published surface and a separate decision.
  
  ### The environment-scoped sub-client (#12882)
  
  The fourth `project`-spelled surface on the same class, folded in by the same
  maintainer ruling. ADR-0006's D1 census named three surfaces and missed this one;
  it was an oversight, not a deliberate retention.
  
  | before | after |
  | --- | --- |
  | `client.project(id)` | `client.environment(id)` |
  | `ScopedProjectClient` (exported class) | `ScopedEnvironmentClient` |
  
  Same no-alias rule: neither old spelling survives. `client.project(id)` is not a
  deprecated method, it is gone, and the exported class is gone under its old name
  — a `import { ScopedProjectClient }` fails at the import line, which is the
  loudest and most precise channel this change has.
  
  Nothing about the behaviour moves: the scoped client still prefixes
  `/api/v1/environments/:environmentId/...`, still exposes the same `data` / `meta`
  / `batch` / `packages` shape, and the thrown guard message becomes
  `[ObjectStack] environment(id): environmentId is required`.
  
  **Deliberately NOT renamed, because each is a different surface needing its own
  decision:** `setProjectId` / `getProjectId` on the client — `getProjectId` is a
  cross-package protocol contract that `packages/runtime` and
  `packages/metadata-protocol` both speak, so it is a coordinated rename, not a
  local one — and the REST API config keys `enableProjectScoping` /
  `projectResolution`, which are live keys read by `packages/cli/src/commands/serve.ts`.
  The docblocks that name them are worded so they stay true.
  
  Note for whoever compiles the release notes: four other pending changesets in
  this release describe methods on `ScopedProjectClient` under its old name
  (`client-unannotated-return-erasure`, `client-saveitem-ifmatch-header`,
  `client-meta-saveitem-query-options`, `client-precise-sdk-return-types`). They
  were accurate when written and are deliberately left alone; this entry is the one
  that renames the class.
  
  ### JSDoc
  
  The `create` docblock claimed the server delegates to
  `ProjectProvisioningService.provisionProject`. That spelling has zero hits in the
  control plane (measured 2026-08-28). Both this SDK's docblock and
  `os environments create`'s now name the **endpoint** instead, which is the one
  identifier an in-repo reader can verify — the class lives in a repo this one
  never compiles against, so no gate here could ever have caught the rot.
  
  ## CLI
  
  `os environments list | show | create | switch | bind` follow the same rename.
  No flag, argument, exit code or command id changes. `--format json` / `--format yaml`
  payloads are `formatOutput(res, …)` straight from the control-plane response, so
  their top-level keys change with the wire: a script reading `.projects` or
  `.project` from those payloads reads `.environments` / `.environment` instead.
- 803eaab: Automation write doors answer the canonicalized (parsed) flow (#12206, Option A — maintainer ruling 2026-08-26).
  
  `POST /api/v1/automation` and `PUT /api/v1/automation/:name` now answer the canonicalized, parsed flow the engine stored — the same shape `GET /api/v1/automation/:name` already answers — instead of echoing the caller's own pre-parse request bytes. `IAutomationService.registerFlow` returns that `FlowParsed` (previously `void`), and the SDK's `client.automation.create` / `client.automation.update` bind `Promise<FlowParsed>` (previously deliberate `Promise<any>`). `CreateFlowResponseSchema` / `UpdateFlowResponseSchema` are now conformant with the real wire body, and `UpdateFlowRequestSchema.definition` requires the complete flow definition the engine actually requires (its former `.partial()` declared a partial-update capability nothing implements; a real partial update would be its own feature).
  
  **Migration note (behaviour change on a published SDK surface).** A caller that read the write response back gets the canonicalized flow rather than its own bytes: schema defaults are materialized (`version`, `status`, `runAs`, per-edge `type` / `isDefault`), keys re-emit in schema order, and the PUT answer always carries `name`. The #12206 consumer survey measured zero non-test consumers of the old echo across objectstack and objectui. The one residual risk, named verbatim from that survey: "One real TYPE change — the only shape-breaking difference in the whole measurement": a string `edge.condition` becomes the lowered CEL envelope — the `edge.condition` string → `{dialect, source}` type change, zero measured consumers. A consumer doing `typeof edge.condition === 'string'` on the write response would break; per the survey no such consumer exists in either repo (the cloud repo was not measurable and is the declared gap). Implementers of `IAutomationService.registerFlow` must now return the stored parsed flow.
- d3bee87: **SDK:** `auth.setInitialPassword` binds the already-mounted `POST /api/v1/auth/set-initial-password` route, which had no client method.
  
  `AuthPlugin` has mounted this route on the raw Hono app for as long as the SSO-onboarding flow has existed, but `packages/client/src` built the URL nowhere — measured zero for both `setInitialPassword` and `set-initial-password`, against four sibling auth members returning non-zero on the same corpus, so the absence was an absence and not a broken search. Its only caller was `@object-ui/auth`'s `createAuthClient`, whose three other auth URLs (`/config`, `/get-session`, `/list-accounts`) are all expressed on `ObjectStackClient`, and whose sibling branch in the very same Console password card — `changePassword` — has been ledgered `sdk` throughout.
  
  The method is shaped exactly like its namespace siblings (`this.getRoute('auth')` + `this.fetch`, `POST` with a JSON body, returning the parsed envelope), because the difference between it and `changePassword` is a **server-side** one and belongs there: better-auth registers `setPassword` with no HTTP path of its own (server-only `auth.api.setPassword`), so ObjectStack wraps it in an authenticated mount that requires a session and refuses with 409 `PASSWORD_ALREADY_SET` when a credential already exists. Callers that already have a password use `changePassword`, which verifies the current one.
  
  **Nothing about the route's behaviour moves.** Its accept/reject logic, its admit set and its server-side guards are untouched — this is a client binding to an existing mount, not a widening of what the mount allows.
  
  **Its `AUTH_ROUTE_LEDGER` row lands with it**, because the two halves are one statement and neither is true alone. `plugin-auth` gains `{ route: 'POST /api/v1/auth/set-initial-password', family: 'objectstack-mount', source: 'objectstack', disposition: 'sdk', client: 'auth.setInitialPassword' }` — the ninth mount of the #10534 census, whose disposition was escalated rather than guessed and which the maintainer ruled `sdk` (option C, 2026-08-22) and then ruled should land in one PR (2026-08-23). Without the row, the method's URL matched only the dispatcher's `* /auth/**` prefix family, and `client-url-conformance.test.ts` bounds wildcard-only matches at zero on purpose; with it, the same URL resolves to an enumerated route. The row also brings the `check:auth-mount-ledger` pending-disposition entry down — the exemption that carried this route while the question was open is deleted, which is that ratchet working rather than being relaxed.
- db16b94: feat(client)!: `analytics.query` / `analytics.meta` / `analytics.explain` and `automation.trigger` resolve to the payload — the dispatcher envelope is unwrapped, as on every other SDK method (#13079)
  
  <!-- adr-0087: registered client-envelope-convergence-analytics-automation -->
  
  **BREAKING** — a runtime change to what four published SDK methods resolve to. It ships as `minor` under the lockstep launch-window convention (`scripts/check-changeset-no-major.mjs`): the version number is not the migration signal here, this entry is.
  
  Maintainer ruling on #13079 (2026-08-31, verbatim): 「裁决:A,cloud 未测量照裁」 — 「四方法(`analytics.query` / `analytics.meta` / `analytics.explain` / `automation.trigger`)收敛 `unwrapResponse`,SDK 一套读法。」
  
  ## What changed
  
  `ObjectStackClient` had two response readers. `unwrapResponse` strips the runtime dispatcher's `{ success, data }` envelope and hands back `data` — every other dispatcher-served method uses it, and every return type bound since #8140 is that post-unwrap payload. These four ended `return res.json()`, which strips nothing, so their callers alone had to read `.data`; the sharpest case was `automation.trigger` and `automation.execute` answering two shapes for one handler. All four now end `return this.unwrapResponse(res)`, and their return declarations are the payload types, derived from the route's declared `data` member where the spec already transcribes it.
  
  ## Migration
  
  | method | resolved to (before) | resolves to (now) | rewrite |
  |:--|:--|:--|:--|
  | `client.analytics.query(q)` | `{ success, data: AnalyticsResult, meta? }` | `AnalyticsResult` | `r.data.rows` → `r.rows` |
  | `client.analytics.meta(cube?)` | `AnalyticsMetadataResponse` — `{ success, data: CubeMeta[], meta? }` | `AnalyticsMetadataResponse['data']` — the bare cube list | `r.data[0].name` → `r[0].name` |
  | `client.analytics.explain(q)` | `AnalyticsSqlResponse` — `{ success, data: { sql, params }, meta? }` | `AnalyticsSqlResponse['data']` — `{ sql, params }` | `r.data.sql` → `r.sql` |
  | `client.automation.trigger(name, payload)` | `{ success, data: AutomationResult, meta? }` | `AutomationResult` — the same value `client.automation.execute` resolves to | `r.data.status` → `r.status`, `r.data.runId` → `r.runId` |
  
  Before / after, per method:
  
  ```ts
  const r1 = await client.analytics.query({ cube: 'crm_account', measures: ['account_count'] });
  r1.data.rows;        // before
  r1.rows;             // now
  
  const r2 = await client.analytics.meta();
  r2.data[0].name;     // before
  r2[0].name;          // now
  
  const r3 = await client.analytics.explain({ cube: 'crm_account', measures: ['account_count'] });
  r3.data.sql;         // before
  r3.sql;              // now
  
  const r4 = await client.automation.trigger('approve_account', {});
  r4.data.status;      // before  ('paused' | 'completed' | 'failed')
  r4.status;           // now — exactly what `client.automation.execute` already answered
  ```
  
  For the three analytics methods every old read is a compile error under the new declarations (`Property 'data' does not exist on type …`, TS2339), so a TypeScript consumer finds each site at build time. `client.automation.trigger` is the exception: `r.data.…` is a compile error there too, but `r.success` and `r.error` compile before AND after, because `AutomationResult` itself declares `success: boolean` and `error?: string` (`packages/spec/src/contracts/automation-service.ts`). Their MEANING moves: before, `r.success` was the envelope's flag — always `true` on a resolved call — and `r.error` was never set on a 2xx; now they are the run's own — `success: false` / `error: string` on a refusal the door does not classify as 400/409/422 and answers 200. A consumer branching on `r.success` or `r.error` off `trigger` must re-read that branch by hand; the compiler will not point at it. A JavaScript consumer reads `undefined` from `.data` and has to search for the four spellings.
  
  ### The failure path — read this before touching a `catch`
  
  Nothing changes there, and it is stated per door because a convergence on `unwrapResponse` could be misread as "errors now throw":
  
  - **Non-2xx answers threw before and throw now.** `ObjectStackClient.fetch` rejects on every non-2xx status BEFORE either reader runs, carrying the ADR-0112 envelope on the error (`err.code`, `err.httpStatus`, `err.message`, `err.details`). A failed `trigger` run has been a thrown `400 FLOW_FAILED` since #9378 (`409 FLOW_DISABLED` / `422 FLOW_NO_START_NODE` since #9415); a query the analytics service refuses is a thrown 4xx. Your `catch` blocks are unchanged.
  - **`unwrapResponse` never throws.** A 2xx body with a boolean `success` and a `data` key resolves to `data`. A 2xx body with no `data` key resolves unchanged (pass-through) — and no dispatcher door behind these four routes sends a 2xx without `data`, so at the ENVELOPE level a resolved `{ success: false, error }` is not a value you will receive from them. ⚠️ The PAYLOAD level differs on one door: `client.automation.trigger` can resolve to an `AutomationResult` whose own `success` is `false` (with `error` set) — a run the door does not classify as 400 `FLOW_FAILED` / 409 `FLOW_DISABLED` / 422 `FLOW_NO_START_NODE` is answered 200 through `deps.success(result)` (`respondToFlowTrigger` in `packages/runtime/src/domains/automation.ts`; the classification table is `classifyFlowRefusal` in `packages/runtime/src/flow-dispatch-status.ts`), exactly as `client.automation.execute` already does for the same handler. Before this change that run reached you as `{ success: true, data: { success: false, error } }`; now it reaches you as the inner object.
  - **What you lose.** The envelope's `success` flag — always `true` on a resolved call — is no longer on the resolved value. Its `meta` slot is gone too, but these four doors never populated it: each answers `deps.success(result)` with no meta argument and JSON serialisation drops the `undefined`, so there was never a `meta.requestId` to read here. Neither key was ever on any other SDK method's value.
  
  ### Not changed
  
  - `client.analytics.queryDataset(...)` — served by `@objectstack/rest` with no envelope at all; it resolved to the bare `AnalyticsResult` before and still does (ruling item 1: protected, not converted).
  - The wire. Every route answers exactly the body it answered before; a raw-HTTP caller is unaffected.
  - `client.automation.execute`, `client.automation.resume` and every other method that already used `unwrapResponse`.
  
  ### Populations measured, and the one ruled NOT MEASURED
  
  `packages/client/src/envelope-caller-census.test.ts` (PR #13647) measured the callers: in this repo, zero production call sites and 13 loud test pins — this change's own diff — and in objectui one production site whose row-extraction chain accepts both spellings today (objectui#7028 tightens it to the post-unwrap spelling after this lands). `objectstack-ai/cloud` was not measured (ruling item 4); the census file carries `CLOUD_CENSUS_COMMAND`, and a `.data` read on any of these four there is a runtime break after this change.
- b15d260: fix(client): bind the five in-repo `return res.json()` methods, whose published type was `Promise< any >` (part of #12104)
  
  **Return-type narrowing on a published SDK (clause-②).** No runtime change: the
  value each method resolves to is byte-identical before and after. Only the
  DECLARED type moved, off `any` — which is exactly why a runtime test cannot
  observe it and the pins for it are type-level.
  
  > ⓘ Angle brackets are spaced throughout (`Promise< any >`) on purpose —
  > GitHub's body sanitizer strips tag-shaped spans, backticks and fenced code
  > included.
  
  Each of the five carried no return annotation and ended `return res.json()`, so
  its published type was `Promise< any >`, inherited from `lib.dom`'s
  `Response.json(): Promise< any >`. The method text names neither `any` nor
  `Promise` nor `unwrapResponse`, which is why the class was invisible to the
  greps two earlier censuses used.
  
  ## What each method declares now
  
  | method | declared before | declares now | why |
  |---|---|---|---|
  | `client.analytics.query` | `any` | `BaseResponse & { data: AnalyticsResult }` | dispatcher-served; `deps.success(v)` wraps and `res.json()` strips nothing |
  | `client.analytics.meta` | `any` | `AnalyticsMetadataResponse` | same envelope; `data` is the bare `CubeMeta[]` projection |
  | `client.analytics.explain` | `any` | `AnalyticsSqlResponse` | same envelope; `data` is `{ sql, params }` |
  | `client.automation.trigger` | `any` | `BaseResponse & { data: AutomationResult }` | same envelope, over the payload its sibling `automation.execute` unwraps |
  | `client.analytics.queryDataset` | `any` | `AnalyticsResult` | served by `@objectstack/rest`, which ends `res.json(result)` — no envelope |
  
  `any` is assignable to everything and admits every property read, so a
  consumer's code can stop compiling where it previously did not. Concretely:
  
  - **Reading a payload key off one of the four ENVELOPED results.**
    `(await client.analytics.query(q)).rows` compiled and was `undefined` at
    runtime; the read the wire always required is `.data.rows`. Same for
    `.data` on `meta` / `explain`, and `.data.runId` / `.data.screen` on
    `automation.trigger`.
  - **Reading `.data` off `queryDataset`**, which is served bare — likewise
    `undefined` today, likewise refused now.
  - Assigning any of the five results to an unrelated annotation, or forwarding
    one to a differently-typed parameter.
  
  That break is the point: those call sites are already wrong at runtime and the
  `any` is what hid it. The compiler is the channel that reaches every affected
  consumer, and it is strictly more precise than a release note.
  
  ## How the shapes were established
  
  By DRIVING the real producers — a real `AnalyticsService`, a real
  `AutomationEngine`, the real `HttpDispatcher` and the real `RestServer`, with
  only the socket stood in for — not by reading source and not by asserting
  against a mock. Two spec response types that look like the right binding are
  NARROWER than the contract their route relays
  (`AnalyticsResultResponseSchema.data.fields` and
  `TriggerFlowResponseSchema.data`), so those two annotations bind the producer's
  contract instead; the near-miss is pinned so a later sweep cannot retarget them.
  
  ## Scope
  
  The five families whose producers live in this repo. The 38 better-auth-backed
  `auth.*` / `organizations.*` / `oauth.*` methods of the same class are untouched
  and keep their erased `any` — they are exactly as permissive as before, and no
  consumer loses anything by that.
  
  No ADR-0087 ledger entry: nothing here is a metadata surface. No Zod schema, no
  `packages/spec` declaration and no stored representation changed — the erasure
  lived only in a TypeScript return annotation — so `objectstack migrate meta` has
  nothing to rewrite and an entry would have no artifact to project into. This is
  the disposition #8140, #11925 and #12034 recorded for the same class of SDK
  return-type narrowing.
- 887b97d: `meta.saveItem` accepts the query-string options bag its route already reads —
  `force`, `packageId`, `mode` — on both clients
  
  The Phase 3a-destructive gate refuses a metadata save with
  `409 DESTRUCTIVE_CHANGE` and ends the message `— re-submit with ?force=true to
  proceed.` Both REST `PUT` doors read `?force` off the query string and thread
  it, so that sentence is true of an HTTP caller. It was **false of a
  first-party SDK caller**: `meta.saveItem(type, name, item)` built a bare path
  and a body and sent no query string at all, on either declaration. A caller
  who did literally what the refusal prescribed got the identical refusal back,
  and the only way to act on it was to abandon `@objectstack/client` for raw
  `fetch`.
  
  Three parameters are newly reachable, and they are exactly the three
  `PUT /api/v1/meta/:type/:name` reads:
  
  - **`force?: boolean`** — `?force=true`, the destructive-change opt-in the 409
    message names. Only the opt-IN is spelled on the wire: `false` and
    `undefined` both omit the parameter rather than sending `?force=false`.
    That is a hazard avoided, not tidiness — the door refuses a *repeated*
    `force` because a repeated value arrives as an array and a non-empty array
    is truthy, so an opt-OUT that reached the wire twice would switch the guard
    ON.
  - **`packageId?: string`** — `?package=<id>`, binding the saved row to a
    software package (`sys_metadata.package_id`). Named `packageId` to match the
    sibling `getItem` / `getItems` options on the same object.
  - **`mode?: 'draft' | 'publish'`** — `?mode=draft`, staging the write as a
    pending draft. `'publish'` is the default said out loud and deliberately
    sends nothing, since the door acts on `mode=draft` alone.
  
  **Backward compatible.** The bag is optional and an options-less call builds a
  byte-identical URL to before — `''`, not a trailing `?`. Existing
  three-argument callers are unaffected, and pins measure that rather than
  assuming it.
  
  Both declarations move together — the unscoped `ObjectStackClient.meta` and
  the environment-scoped `ScopedProjectClient.meta` — sharing ONE exported
  `SaveMetaItemOptions` type and ONE query builder rather than a literal copied
  into each. They are the same method on two clients reaching one pair of routes
  (the scoped mount is the same route registration replayed under
  `/environments/:environmentId`, so it reads the same three parameters), and
  every divergence measured between these twins so far has been closed as a
  defect. A bag spelled twice is the next one waiting to be introduced.
  
  The branch was selected by measurement, not preference: the SDK is the real
  metadata-write path for both surfaces the ruling named. The CLI's `os meta
  register` goes through `client.meta.saveItem` and the CLI has no raw-HTTP
  metadata-save path at all; Studio reaches it from 21 production call sites
  across `@object-ui/app-shell`, `plugin-designer`, `data-objectstack` and the
  console app — including the object and field designers, where dropping a field
  and saving is precisely what raises the destructive 409.
- d9aa041: fix(client): `packages.install` / `enable` / `disable` declare the bare `InstalledPackage` row the only serving surface actually sends (#12034)
  
  **Accept-set narrowing on a published SDK (clause-②), and a false declaration
  deleted.** No runtime change: the value each method resolves to is
  byte-identical before and after. What moved is the DECLARED type — and unlike
  its #11925 siblings this one was not merely erased, it was **wrong**.
  
  FROM → TO, all three methods:
  
  | method | declared before | declares now |
  |---|---|---|
  | `client.packages.install(manifest, opts?)` | `{ package: any; message?: string }` | `InstalledPackage` |
  | `client.packages.enable(id)` | `{ package: any; message?: string }` | `InstalledPackage` |
  | `client.packages.disable(id)` | `{ package: any; message?: string }` | `InstalledPackage` |
  
  No surface has ever emitted `{ package, message }` for these three. Each is
  served by exactly one implementation — `runtime`'s `/packages` dispatcher domain
  — and it answers `success(pkg)`, i.e. `{ success: true, data: <row> }`, which
  `unwrapResponse` strips to the bare row. `@objectstack/rest`'s registrar mounts
  no twin for any of them (it mounts only `POST /packages/publish`,
  `GET /packages`, `GET /packages/:id`, `DELETE /packages/:id`), so there was
  never a question of which surface to match.
  
  **Migration — read the row, not `.package`.** Because the member was `any`,
  the false read compiled and silently produced `undefined` at runtime:
  
  ```ts
  // BEFORE — compiled, and `pkg` was `undefined` at runtime
  const pkg = (await client.packages.enable(id)).package;
  const note = (await client.packages.install(manifest)).message;
  
  // AFTER — the response IS the row
  const pkg = await client.packages.enable(id);
  pkg.enabled;          // the state the verb just changed
  pkg.manifest.version;
  ```
  
  A consumer stops compiling where it reads `.package` or `.message` off these
  three results, or assigns the result somewhere `InstalledPackage` does not fit.
  That break is the point: those call sites are already broken at runtime today
  and the `any` is what hid it. The compiler is the channel that reaches every
  affected consumer, and it is strictly more precise than a release note.
  
  **What deliberately did NOT change: `client.packages.get`.** It keeps
  `{ package: any }`. That route is a real fork — the dispatcher answers the bare
  row while the REST registrar answers `{ package: { ...row, source } }`, both
  measured by driving each registrar — so no declaration is true on both surfaces.
  Binding either member would harden a falsehood, which is the defect this change
  removes for its neighbours. Making `get` bindable requires converging the two
  PRODUCERS, a wire-behaviour change to two mounted surfaces; the measured
  convergence cost is recorded on #12034 for that ruling.
  
  No ADR-0087 ledger entry: nothing here is a metadata surface. No Zod schema, no
  `packages/spec` declaration and no stored representation changed — the phantom
  members existed only in a TypeScript return annotation — so `objectstack migrate
  meta` has nothing to rewrite. This is the disposition #11925 and #8140 recorded
  for the same class of SDK return-type narrowing.
- 7899f57: Bind the SDK's erased return types to the `@objectstack/spec` contracts the package already depends on
  
  **This is a NARROWING of published return types.** 41 methods that resolved to `any` (or to an
  envelope carrying an `any[]`) now resolve to the contract type the route actually answers, and 12
  fixed-shape `automation.*` methods gain a constrained generic in place of `<T = any>`. Nothing
  changes at runtime — no request, response, unwrapping or error path is touched — but code that
  compiles today against these methods can stop compiling. `any` is assignable to everything and
  admits every property read, so the previous declaration accepted assignments, property reads and
  parameter forwarding that a precise type refuses.
  
  What a consumer could stop compiling against, per family:
  
  - **`automation`** — `get`/`getFlow` are `FlowParsed`; `runs.get`/`getRun` are `ExecutionLog`;
    `runs.list`/`listRuns` are `{ runs: ExecutionLog[]; hasMore: boolean }`; `execute` and `resume`
    are `AutomationResult`; `getScreen` is `{ runId: string; screen: ScreenSpec }`; `listActions` and
    `listConnectors` carry `ActionDescriptor[]` / `ConnectorDescriptor[]` instead of `any[]`. ⚠️ The
    biggest practical break is `AutomationResult.screen`, `.runId`, `.status` and `.summary` being
    **optional**: a completed run carries no screen, so `result.screen.nodeId` must become
    `result.screen?.nodeId`. The six flat aliases and their `ScopedProjectClient` mirrors move
    together. ⚠️ `<T = any>` became `<T extends X = X>` on those twelve: an explicit type argument
    still works when it narrows the platform shape (`getFlow<FlowParsed & { name: 'onboarding' }>`),
    but one naming an unrelated type is now refused — including where TypeScript used to infer it
    from the assignment's own annotation.
  - **`approvals`** — `recall` / `revise` / `resubmit` are `ApprovalRecallResult` /
    `ApprovalSendBackResult` / `ApprovalResubmitResult`; `remind` is
    `{ request: ApprovalRequestRow; notified: number }`; `requestInfo` and `comment` are
    `{ request: ApprovalRequestRow }`. These join `reassign` and `listActions`, which were already
    typed this way beside them.
  - **`shares` / `shareLinks`** — `shares.list` is `RecordShare[]`, `shares.grant` is `RecordShare`;
    `shares.rules.list` / `save` / `get` are `SharingRuleRow`(`[]`) and `rules.evaluate` is
    `SharingRuleEvaluationResult`; `shareLinks.create` / `list` are `ShareLink`(`[]`).
  - **`reports`** — `list` / `save` / `get` are `SavedReport`(`[]`), `run` is `ReportRunResult`,
    `schedule` / `listSchedules` are `ReportSchedule`(`[]`).
  - **`security`** — `describeDelegableScope` is `DelegableScope`; `explain` is `ExplainDecision` (the
    `z.input` form `ISecurityService.explain` declares and the route relays verbatim — **not** the
    post-parse `ExplainDecisionParsed`, since no parse runs on that path); the three
    `suggestedBindings` methods carry their `{ suggestion, … }` / `{ suggestions, synced }` envelopes.
    The suggestion ROW stays `Record<string, unknown>` by contract, but `bindingCreated` and
    `synced.{created,confirmedObserved,pruned}` stop being erased.
  - **`email` / `datasources.external`** — `email.send` is `SendEmailResult` (branch on `status`).
    ⚠️ The four federation methods are **envelope-wrapped** and the obvious binding is the wrong one:
    `listTables` answers `{ tables: RemoteTable[] }`, not `RemoteTable[]`; likewise
    `{ draft: ObjectDraft }`, `{ object: ImportObjectResult }`, `{ catalog: ExternalCatalog }`.
    `validate` is a bare `SchemaValidationReport`.
  - **`ScopedProjectClient.packages.list`** — `{ packages: InstalledPackage[]; total: number }`.
  
  Four methods deliberately keep `Promise<any>` and say so in their docblocks: `automation.create` /
  `automation.update` echo an unvalidated request body, and `search` / `data.clone` answer shapes
  declared inline in the implementation rather than in `@objectstack/spec`. Those are missing
  *contracts*, not missing annotations, and authoring them belongs to the spec package. The
  caller-supplied generics on `data.*` and `actions.*` are unchanged — there the payload really is
  the caller's.
- 6274a1a: feat(client): `meta.saveItem` can send the `If-Match` OCC header it already told callers to send (#11713)
  
  `saveItem`'s own docstring has always named the ADR-0008 optimistic-concurrency
  protocol: the resolved `version` is the token, echo it back as the `If-Match`
  request header on the next write to the same item, and a concurrent edit is
  reported as `409 METADATA_CONFLICT` instead of silently overwriting. Both REST
  `PUT` doors read `if-match` and thread it as `parentVersion`, so that sentence
  was true of a raw-HTTP caller. It was **false** of a first-party SDK caller:
  neither `saveItem` declaration accepted a header, an `ifMatch`, or anything
  that became one — so an SDK caller who did exactly what the docstring said had
  nowhere to put the token and their concurrent edit overwrote anyway, answered
  `200`. Declared, not enforced, with no signal at the call site.
  
  **What is new:** `ifMatch?: string` joins the `SaveMetaItemOptions` bag that
  `#11391` landed, on **both** `saveItem` declarations — the unscoped
  `ObjectStackClient.meta` and the environment-scoped
  `ScopedProjectClient.meta` — wired to the `If-Match` request header through a
  single shared builder, the same way the three query parameters go through one
  shared query builder. The twins cannot drift.
  
  ```ts
  const saved = await client.meta.saveItem('object', 'customer', doc);
  // …later, guarded against a concurrent edit:
  await client.meta.saveItem('object', 'customer', next, { ifMatch: saved.version });
  // a stale token now answers 409 METADATA_CONFLICT instead of overwriting
  ```
  
  Purely additive and opt-in. Only a non-empty token reaches the wire:
  `undefined` and `''` both omit the header entirely — the `init` handed to
  `fetch` carries no `headers` key at all — so every existing call is
  byte-identical and last-write-wins remains the default, on the wire and on the
  door. Unlike the bag's `mode`, `ifMatch` reaches **both** save doors: the
  compound-name twin `PUT /meta/:type/:section/:name` reads `if-match` and strips
  ETag-style quotes exactly as the single-segment door does.
  
  Aligned deliberately with the other first-party client: the same member name,
  the same header, and the same truthy guard as `MetadataClient.save` in
  `@object-ui/data-objectstack` — two first-party clients, one behaviour.
- 22c42c9: fix(client): bind the three verifiable methods of the unannotated return-type erasure population to their spec contracts (#11925)
  
  **Return-type narrowing on a published SDK.** No runtime change — the value each
  method resolves to is byte-identical before and after. Only the DECLARED type
  moved, off `any`, which is precisely why a runtime test cannot observe it and
  the pins for it are type-level.
  
  `any` is assignable to everything and admits every property read, so for each
  method below a consumer's code could stop compiling where it previously did
  not: assigning the result to an unrelated annotation, reading a property the
  bound type does not declare, or forwarding the value to a differently-typed
  parameter.
  
  ## What changed, per family
  
  **`client.packages.list` → `{ packages: InstalledPackage[]; total: number }`**
  (was `{ packages: any[]; total: number }`). A consumer stops compiling if it
  reads any key off a row that `InstalledPackage` does not declare. Note in
  particular `source` (`'database' | 'registry' | 'both'`): the REST surface
  spreads it onto each row, the dispatcher surface does not, and it is therefore
  deliberately NOT declared — code reading `pkg.source` off this result compiles
  today and will not after. `total` and the array envelope are unchanged.
  
  **`client.packages.update` → `InstalledPackage`** (was `any`). This method
  declared no envelope before, so nothing about the shape claim changed; a
  consumer stops compiling if it reads an undeclared key off the returned row, or
  assigns the result somewhere `InstalledPackage` does not fit.
  
  **`ScopedProjectClient.packages.get` → `{ package: InstalledPackage }`** (was
  `{ package: any }`). The `{ package }` envelope is unchanged; only the member
  narrowed. A consumer stops compiling if it reads a key off `.package` that
  `InstalledPackage` does not declare — again including `source`, which this
  route does send and which stays undeclared for consistency with its already
  bound `list` sibling.
  
  ## What deliberately did NOT change
  
  The other 36 methods in the measured population keep their erased `any`, each
  with a docblock stating why and pointing at the issue that carries it:
  `meta.*` history/diagnostics (9) and eight `packages.*` routes have no published
  response contract to bind to (#12038); `client.packages.get` has two mounted
  surfaces that emit different envelopes and `install`/`enable`/`disable` declare
  an envelope no surface emits (#12034); the 15 cloud `projects.*` methods call a
  control plane that speaks snake_case while the `@objectstack/spec/cloud` rows are
  camelCase, so binding to them would compile and be false (#12036).
  
  No consumer loses anything by those staying `any` — they are exactly as
  permissive as before.
- daae7aa: Declare the `search` and `data.clone` route response contracts, and bind the SDK to them (#11924)
  
  Two of the four SDK routes #8140 had to leave as deliberate `Promise<any>` holes now have real
  contracts. Their shapes were always stable and server-produced — they were declared inline on the
  implementation (`@objectstack/metadata-protocol`'s `searchAll` / `cloneData`), reachable from no
  spec export — and per the maintainer ruling on #11924 they are now declared in `@objectstack/spec`
  exactly as produced, with conformance coverage on both the producer and the mounted route (#3877:
  no route-ledger `responseSchema` row is filled without conformance coverage; both rows are filled
  as part of this change).
  
  **`@objectstack/spec` (additive):**
  
  - `SearchAllResponseSchema` / `SearchAllHitSchema` (+ `SearchAllResponse` / `SearchAllHit` types,
    `@objectstack/spec/api`) — the WHOLE body of `GET /api/v1/search`, answered bare:
    `{ query, hits, totalObjects, totalHits, truncated }` with hits of
    `{ object, id, title, snippet?, record }`. ⚠️ Deliberately distinct from `SearchResult` /
    `SearchHit` in `@objectstack/spec/contracts`, which type the per-object `ISearchService.search`
    (hits of `score` / `document`) — reaching for that same-named neighbour was the near-miss trap
    #8140 left a compile-time guard against, and the guard stands unchanged.
  - `CloneDataResponseSchema` (+ `CloneDataResponse`, `@objectstack/spec/api`) — the whole 201 body
    of `POST /data/:object/:id/clone`: `{ object, id, sourceId, record }`, `CreateDataResponse`'s
    structural sibling plus `sourceId` (`id` is the NEW record's, `sourceId` the copied record's).
    No `droppedFields` member — unlike `createData`, the clone producer emits none.
  
  **`@objectstack/client` (return-type narrowing, same nature as the #8140 batch):** `search` is
  now `Promise<SearchAllResponse>` and `data.clone` is `clone<T = any>(…): Promise<CloneDataResult<T>>`
  (a new exported interface mirroring `CloneDataResponseSchema`, beside `CreateDataResult`). Nothing
  changes at runtime — no request, response, unwrapping or error path is touched — but code that
  compiled against the previous `any` returns (arbitrary property reads, assignments to unrelated
  types) can stop compiling; in particular a result assigned to the per-object `SearchResult` is now
  refused at compile time, which is the trap the erasure used to hide.
  
  The `automation.create` / `automation.update` pair is explicitly NOT declared here — it returns to
  the decision inbox with a consumer-survey reading per the same ruling.
- 247933f: feat(client): `environments.create()` declares the three response keys the control plane really sends — `warnings`, `durationMs`, and a conditional `hostnameAssignment` (#12883)
  
  `client.environments.create()` declared its unwrap shape as the single key
  `environment`, while `POST /api/v1/cloud/environments` answers `201` with three
  more. `warnings` in particular is the channel a partially-degraded provision
  uses to report what it could not do, and no SDK caller could reach it without
  an `as any`.
  
  This is **additive**: `environment` keeps its shape and every existing call site
  keeps compiling. What changes is that three previously-erased keys are now
  declared and reachable.
  
  ```ts
  const res = await client.environments.create({ organization_id, display_name });
  
  res.warnings;             // string[]  — partial-degradation channel, no cast needed
  res.durationMs;           // number
  res.hostnameAssignment;   // optional — present ONLY when the control plane
                            // renamed a colliding hostname; absence stays absence
  ```
  
  Per the 2026-08-29 maintainer ruling (verbatim 「同意」, option 甲) the three keys
  are typed as the **inline wire shape** and are deliberately **not** bound to
  `@objectstack/spec/cloud`'s `ProvisionEnvironmentResponseSchema`: those are
  camelCase row contracts, and the `/api/v1/cloud/*` control plane this namespace
  calls speaks snake_case — the constraint already recorded on the namespace
  docblock. Binding them would typecheck and be false.
  
  The request side of the same method is untouched and remains a separate card.
- cf71d73: feat(client): `meta.deleteItem` can pin a reset (`If-Match`) and discard only the pending draft (`?state=draft`) (#12181)
  
  Accept-set widening on a published SDK surface: both `deleteItem` declarations
  — the unscoped `ObjectStackClient.meta` and the environment-scoped
  `ScopedEnvironmentClient.meta` twin — take a third, optional
  `DeleteMetaItemOptions` argument. Existing calls are unchanged: with the bag
  omitted, the request is byte-identical to what this method has always sent
  (no header key, no query string).
  
  FROM → TO:
  
  ```ts
  // FROM — the only reset a first-party SDK caller could express
  await client.meta.deleteItem('view', 'shared_grid');
  
  // TO — pin the reset against the version you read (ADR-0008 OCC)
  const saved = await client.meta.saveItem('view', 'shared_grid', spec);
  await client.meta.deleteItem('view', 'shared_grid', { ifMatch: saved.version });
  //   concurrent edit  →  409 metadata_conflict, instead of silently resetting it
  
  // TO — discard ONLY the pending draft; the published overlay keeps serving
  await client.meta.deleteItem('view', 'shared_grid', { state: 'draft' });
  ```
  
  Why it matters: `DELETE /meta/:type/:name` has always read the `If-Match`
  header and threaded it as `parentVersion` (the spec's own
  `DeleteMetaItemRequest.parentVersion` describes the pin), and the sibling
  first-party client `@object-ui/data-objectstack` `MetadataClient.reset`
  already sent it — but this client had no argument for it, so every SDK reset
  was last-write-wins on the one verb whose whole job is destroying an overlay
  row. `state: 'draft'` reaches the NARROWER reset; without it the only
  reachable reset was the full one, which drops the published overlay too.
  
  ⛔ `?dropStorage=true` is deliberately NOT part of this bag. It is the one
  carrier the reset door reads that ADDS destructive reach — it drops the
  object's physical table — no caller was measured needing it from this client,
  and the door's repeated-parameter refusal exists because of that
  destructiveness. A caller that needs it is a separate, separately reviewable
  widening.
  
  `state: 'active'` is the explicit spelling of the default and deliberately
  sends nothing; an empty `ifMatch` (`''`) omits the header rather than pinning
  against the empty string.
- 426ad58: fix(client)!: `meta.deleteItem` declares the response the reset door actually sends (#13023)
  
  **BREAKING** for a typed caller, and it breaks nothing that ever worked. Both
  `deleteItem` declarations — the unscoped `ObjectStackClient.meta` and the
  environment-scoped `ScopedEnvironmentClient.meta` twin — declared
  `Promise<{ type: string; name: string; deleted: boolean }>`. That shape is not
  merely imprecise, it is **uninhabited**: `DELETE /meta/:type/:name` ends in
  `res.json(result)` with `deleteMetaItem`'s return, and not one of that method's
  four return branches carries `type`, `name` or `deleted`. Both twins now declare
  `DeleteMetaItemResponse` — the type `@objectstack/spec` already exported.
  
  ### Migration: FROM → TO
  
  ```ts
  const r = await client.meta.deleteItem('view', 'shared_grid');
  
  // FROM — compiled, and read `undefined` on EVERY reset, including the ones
  //        that really deleted an overlay row. The branch was never taken.
  if (r.deleted) { invalidateCache(); }
  
  // TO — the truthful flag, and it tells the two successes apart
  if (r.reset) { invalidateCache(); }   // an overlay row was deleted
  else { /* none existed — already at the artifact default */ }
  ```
  
  `r.type` / `r.name` have no replacement: the door never echoed them, and the
  caller already holds both — it passed them in.
  
  ⛔ Do not write `r.reset ?? r.deleted`. There is one producer shape, and a
  consumer accepting two spellings is what contract-first exists to prevent. No
  deprecated `deleted?: boolean` transition key ships either: a transition period
  is for keys that *worked*, and this one never did.
  
  ⚠️ The real work is behavioural, not textual. Every `if (r.deleted)` has been
  false since it was written, so re-read what each of those branches was supposed
  to do — cache invalidation, registry refreshes and UI reloads guarded that way
  have **never run**, and moving to `r.reset` turns them on for the first time.
  Note also that `r.reset` and `r.success` are different questions: `success` asks
  whether the call was accepted, `reset` whether a row actually went away.
  
  The type name is reachable without a new export from this package —
  `import type { DeleteMetaItemResponse } from '@objectstack/spec/api'` — which is
  also why no member list is transcribed here. A hand-written local copy of the
  schema's members is the very defect this change removes.
  
  ### `os meta delete`
  
  The CLI read the phantom key too: its `--format json` / `--format yaml` payload
  carried `deleted: result.deleted`, which evaluated to `undefined`, and both
  `JSON.stringify` and `yaml.stringify` drop undefined values — so the `deleted`
  key this command has always declared **never appeared in a single run**. It now
  carries `result.reset`, the door's own verdict. Observable change: `os meta
  delete --format json` gains `deleted: true` (YAML likewise) when an overlay row
  was removed, and `deleted: false` when the item was already at its artifact
  default. The key name stays `deleted` deliberately — it is the CLI's output key,
  not the protocol's, and the payload's top-level `success` already means
  something different (the CLI envelope's "the command completed"). Same treatment
  `os data delete` received one door over.
  
  ⛔ The wire is untouched: neither `deleteMetaItem` nor
  `DeleteMetaItemResponseSchema` changes. Reality is the contract.
  
  <!-- adr-0087: registered client-meta-reset-result-reset -->
- 3519f8d: fix(client,rest): state `SaveReportInput`'s requirements at the `reports.save` door (#11926)
  
  **BREAKING** accept-set narrowing on `POST /api/v1/reports` and on the
  `client.reports.save` parameter type, shipped as `minor` under the repo's
  launch-window convention for breaking changes.
  
  `IReportService.saveReport` takes a `SaveReportInput`, on which `name`, `object`
  and `query` are all required. Nothing on the path said so. The SDK method
  declared its parameter `any`, and the route forwarded `req.body ?? {}` straight
  through, so the requirement held only as far as each reports implementation
  chose to re-derive it privately — the bundled `@objectstack/plugin-reports` does
  re-derive all three, but a third-party implementation need not, and a caller
  could not tell which one it was talking to. This is the ADR-0078
  declared-but-unenforced shape arriving at an authoring surface: the producer
  accepted off-spec input and handed it to a service that requires more.
  
  Both halves now state the contract:
  
  - **`client.reports.save(report)`** takes `SaveReportInput` instead of `any`.
    Omitting `query` (or `name`, or `object`) is now a compile error at the call
    site rather than a surprise from whichever implementation is mounted. The SDK
    remains a transport and adds no runtime validation — it is not a second
    validator.
  - **`POST /api/v1/reports`** refuses a body missing any of the three required
    keys, and a `query` that is not a `ReportQuery` envelope (a scalar or an
    array), with `400` / `VALIDATION_FAILED` — the same envelope the route
    already produced for a service-raised validation error (ADR-0112). A
    JavaScript or `curl` caller that never sees the TypeScript type is refused
    too. The refusal is ordered **after** the existing `501` for an unmounted
    reports service: "no reports service on this deployment" is a deployment fact
    and outranks anything about the body. An empty `query: {}` stays legal —
    every field on `ReportQuery` is optional — and is pinned as such.
  
  **Migration.** A caller that omitted `query` was already relying on
  implementation-specific behaviour; supply the `ReportQuery` envelope the report
  should run (`{}` for "no filters"). Callers already sending a complete
  definition are unaffected, and the bundled reports implementation already
  refused all three omissions, so no deployment running it changes behaviour —
  only the layer that produces the refusal moves, from the service to the door.
  
  <!-- adr-0087: not-required (no-migration-prescription) A validity narrowing over keys that already exist and are already required by the service contract: no key is removed, renamed or re-shaped, so there is no tombstone and nothing mechanical for `objectstack migrate meta` to rewrite. `SaveReportInput` is a cross-package TS contract with no spec schema and no stored-metadata form, so no authored artifact at rest carries the affected shape. What a query-less report definition was *meant* to query is authoring intent no migration entry can supply on an upgrader's behalf; the 400 at the door is the channel that reaches the author, naming the missing keys. Mirrors the disposition of the #11519 and #11842 accept-set narrowings. -->
- 7986d97: Retire compound-name metadata addressing (`/meta/:type/:section/:name`)
  
  Stage 3 of the maintainer-ruled retirement of slash-bearing metadata item names.
  Stage 1 declared the item-name grammar and refuses every slash-bearing name at
  the publish door, so the routes removed here addressed only names that can no
  longer be created.
  
  **BREAKING — three public REST routes stop answering:**
  
  | stops answering | use instead |
  | :-- | :-- |
  | `GET /api/v1/meta/:type/:section/:name` | `GET /api/v1/meta/:type/:name` |
  | `PUT /api/v1/meta/:type/:section/:name` | `PUT /api/v1/meta/:type/:name` |
  | `GET /api/v1/meta/:type/:section/:name/published` | `GET /api/v1/meta/:type/:name/published` |
  
  Each retired route folded its `:section` and `:name` segments back into one
  slash-bearing key (`views/all_leads`) that the protocol layer then treated as a
  single opaque string — the section half was never stored, filtered or
  enumerated. A request to a retired path now answers `404 ROUTE_NOT_FOUND`.
  
  The `@objectstack/runtime` dispatcher stops folding in the same way: its
  `/meta` handler requires exactly two path segments for an item and three for
  `…/published`, instead of re-joining every trailing segment. A `/meta` path
  that matches no route now answers a located `404 ROUTE_NOT_FOUND` rather than
  falling through to the adapter's anonymous 404.
  
  **FROM → TO for callers.** Address every item through the single-segment route
  and percent-encode the name:
  
  ```
  GET /api/v1/meta/lead/views/all_leads     →  GET /api/v1/meta/lead/views%2Fall_leads
  ```
  
  `@objectstack/client` now calls `encodeURIComponent` on every `/meta` item
  address, so SDK callers need no change: the SDK already sends the new spelling.
  Encoding is a **no-op** for every name the item-name grammar admits (lowercase
  snake_case segments, optionally dot-qualified), so the bytes on the wire are
  unchanged for every name that can be written today.
  
  A pre-grammar **residue** row whose stored name contains a slash remains
  readable, writable and deletable: `%2F` matches the single-segment pattern and
  the parameter is decoded back to the stored spelling before the handler runs.
  Nothing that could be stored has become unaddressable.
  
  Two SDK doc comments that promised "compound names pass through unencoded"
  (`meta.getPublished`, `meta.publishItem`) are corrected, and the
  `SaveMetaItemOptions.mode` carve-out — `{ mode: 'draft' }` was silently ignored
  at the compound door and published live — is closed at the source: there is one
  door, and it reads every member of the options bag.
  
  <!-- adr-0087: not-required (already-registered metadata-item-name-grammar-enforced) the stage-1 semantic entry already names this exact surface — "the compound `:type/:section/:name` fold" — and carries the re-authoring prescription (dot-qualified, or flattened with an underscore). This stage removes the routes that fold; it adds no new authorable shape and no second migration prescription. -->
- dc75ba8: feat(spec,client): bind published response contracts for the 17 unbound client-SDK methods; retire the false `PackageRollbackResponseSchema` (#12038, ruling 1C · 2C · 3A · 4A · 5A)
  
  <!-- adr-0087: registered package-rollback-response-retired -->
  
  **BREAKING** export removal, landing after the v17.0.0 cut (the lockstep
  launch-window convention ships it as `minor`; the prescription is registered
  under protocol major 18 — `RETIRED_DEFS_BY_MAJOR[18]` `api/PackageRollbackResponse`
  plus the D3 semantic entry `package-rollback-response-retired` — where
  `os migrate meta` users will look).
  
  FROM → TO:
  
  - `PackageRollbackResponseSchema` / `PackageRollbackResponse` /
    `PackageRollbackResponseParsed` → `RollbackToPackageCommitResponseSchema` /
    `RollbackToPackageCommitResponse` (`@objectstack/spec/api`). The retired
    schema declared a VERSION rollback (`{ success, restoredVersion?,
    message? }`) while the live `POST /packages/:id/rollback` route posts
    `{ commitId }` and answers the ADR-0067 COMMIT rollback —
    `{ success, revertedCommits: string[], failed: [{ commitId, error }] }`.
    Read `revertedCommits` / `failed`; there is no `restoredVersion`.
  - `PackageApiContracts.rollbackPackage` → *(removed)* — it bound the
    wrong-operation schema to the exact live path. No route registration or
    SDK generation ever consumed it (zero consumers measured across
    objectstack, objectui and cloud; only its own unit test and the #11925
    compile-time guard, both updated in this PR).
  
  One-line fix: replace any import of `PackageRollbackResponse(Schema)` with
  `RollbackToPackageCommitResponse(Schema)` and read `revertedCommits` /
  `failed` instead of `restoredVersion`. `PackageRollbackRequestSchema` stays
  published (ruled out of the retirement), bound to no route.
  
  The rest of the change is additive — the recorded five-part maintainer
  ruling (2026-08-27) for the 17 client-SDK methods that had no published
  response contract:
  
  - **12 describe-only transcriptions** into `@objectstack/spec/api`, each
    from the return type its producer already declares inline (no wire byte
    changes): `ListDraftsResponseSchema`, `GetMetaDiagnosticsResponseSchema`,
    `FindReferencesToMetaResponseSchema`, `RollbackMetaItemResponseSchema`,
    `DiffMetaItemResponseSchema`, `ResolvedBookSchema` (authored beside its
    interfaces in `system/book.zod.ts`), `DiscardPackageDraftsResponseSchema`,
    `ListPackageCommitsResponseSchema` (the `{ commits }` wrapper declared as
    the handler's own), `RevertPackageCommitResponseSchema`,
    `RollbackToPackageCommitResponseSchema`,
    `ReassignOrphanedMetadataResponseSchema`, `DuplicatePackageResponseSchema`.
  - **Ruling 1C**: `GetPublishedMetaItemResponseSchema` is deliberately opaque
    (`z.unknown()`) — the route answers an arbitrary metadata item body, never
    a union frozen against the type registry.
  - **Ruling 2C**: `meta.migrateStored` stays UNBOUND, documented at its two
    ledger rows and in the SDK — `StoredMigrationReport` lives in
    `@objectstack/metadata-protocol`, and a second declaration would drift.
  - **Ruling 4A**: `PackageExportManifestSchema` pins the four fixed keys
    (`id`, `name`, `version`, `label?`) and stays honestly open for the
    registry-derived plural keys.
  - **Ruling 5A**: `PackagePublishResultSchema` and the `ResolvedBook` family
    are re-exported into `@objectstack/spec/api` (the namespace the
    route-ledger resolver searches) — never a second copy.
  - The 18 boundable route-ledger rows in `@objectstack/runtime` and
    `@objectstack/rest` now name their `responseSchema`, each stating which
    surface's envelope it describes; every named schema carries conformance
    coverage (the #3877 rule).
  - The client SDK binds 16 of the 17 methods to the published payload types,
    replaces four invented test mocks with producer-true shapes, and pins the
    `unwrapResponse` mis-unwrap hazard so no bound payload can declare both a
    boolean `success` and a `data` key.

### Patch Changes

- 1fa05a6: fix(client-react): correct two broken TSDoc `@example` blocks the SDK docs shipped verbatim (#10969)
  
  TSDoc `@example` blocks are preserved into the published `dist/*.d.ts` (confirmed by
  building and reading the emitted declarations), so they reach consumers directly in their
  editor's hover tooltip — copying one is the intended usage. Two were actively wrong:
  
  - `useAutoRefresh`'s example read `data.map(...)`. `data` is a `PaginatedResult` (or
    `null`), which has no `.map` — copied verbatim, this throws once the query resolves.
    Fixed to `data?.records.map(...)`.
  - `useMetadata`'s example called `client.meta.getObject(...)`, a method that does not
    exist on the client (only `getItem`/`getItems`/`getView` do). Fixed to the real
    `client.meta.getItem('object', ...)`, matching `useObject`'s own implementation.
  
  While in there: every other `@example` on this surface (18 more, across
  `client-react`'s `data-hooks.tsx`/`metadata-hooks.tsx`/`realtime-hooks.tsx`/`context.tsx`
  and `client`'s `index.ts`) is now genuinely self-contained and copy-paste-able — each
  previously omitted the `import` for the hook or type it demonstrated, and three
  `realtime-hooks.tsx` examples wrote a literal `useQuery(...)` (three dots) as a prose
  placeholder, a syntax error once copied.
  
  **`@objectstack/spec`: dev tooling only, nothing published changes.** The gate that now
  type-checks the surface above (`check:skill-examples`, `packages/spec/scripts/`) lives in
  this package but is not part of it — `scripts/` is outside `@objectstack/spec`'s publish
  `files` allowlist (confirmed via `check:published-files`), so no consumer-visible surface
  moves. Named here only because the fixed-version group requires every package with a
  source diff to be covered by a changeset; the actual version bump is a byproduct of the
  group moving together, not a claim that spec shipped something new.
  
  No exported type, function signature, or runtime behaviour changed on any of the three — patch.
- e22158f: Widen two route response schemas to parity with the producer contracts their routes relay. `AnalyticsResultResponseSchema.data` now declares everything `AnalyticsResult` declares — `fields[].label` / `format` / `currency` / `percentScale` (the renderer chains) and `totals` (the marginal-aggregate channel) — and `TriggerFlowResponseSchema.data` now declares everything `AutomationResult` declares, including the paused screen-flow state (`status` / `runId` / `screen`), the closed `code` classification, the friendly terminal messages and the run `summary`. Both parities are pinned schema ≡ contract at compile time, so the two sources can no longer drift apart silently. `AnalyticsResultResponse` / `AnalyticsResultResponseParsed` are now exported: the schema previously had no nameable response type at all. This is an accept-set widening with zero wire change — every payload that parsed before still parses, and the served keys the schemas used to silently strip (a paused run's `runId` and `screen`, a measure's `label`) now survive a parse. The client SDK's `analytics.query` / `automation.trigger` docblocks are refreshed to record the new state; their bindings still target the producer contracts and are unchanged.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [e27583e]
- Updated dependencies [4bd6faa]
- Updated dependencies [86cbe37]
- Updated dependencies [6a180e4]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [983edf1]
- Updated dependencies [eae824e]
- Updated dependencies [f6fa22c]
- Updated dependencies [8a483b3]
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [93809a3]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [c09451b]
- Updated dependencies [ba64877]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [8ab926b]
- Updated dependencies [7317cf2]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [03bf7b1]
- Updated dependencies [f90e820]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [2d5cee3]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
- Updated dependencies [af56546]
- Updated dependencies [6acb11a]
- Updated dependencies [33c5fd3]
- Updated dependencies [20b0fdb]
- Updated dependencies [905019b]
- Updated dependencies [a286411]
- Updated dependencies [98c0d33]
- Updated dependencies [368a82e]
- Updated dependencies [a3d5724]
- Updated dependencies [93ea19b]
- Updated dependencies [9ee2dcf]
- Updated dependencies [8cb96ec]
- Updated dependencies [8f10a79]
- Updated dependencies [6269a55]
- Updated dependencies [a17da05]
- Updated dependencies [a8c00e2]
- Updated dependencies [0fb8760]
- Updated dependencies [e5ce2ed]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [d63b014]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [311433f]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [ce7e497]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [89eb997]
- Updated dependencies [7131f12]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [a65db76]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [8af88dd]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [33184fd]
- Updated dependencies [7c41693]
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
- Updated dependencies [9688f58]
- Updated dependencies [556ebc1]
- Updated dependencies [177ebdc]
- Updated dependencies [8d237b4]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [1a6a19c]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [74a7804]
- Updated dependencies [53d3689]
- Updated dependencies [b3a63d3]
- Updated dependencies [49f0dcf]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [e9b377e]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [dc75ba8]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [add4360]
- Updated dependencies [fc9ba76]
- Updated dependencies [0f94cc7]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
- Updated dependencies [fa8715a]
- Updated dependencies [a933ed7]
- Updated dependencies [b3ca463]
- Updated dependencies [a933ed7]
- Updated dependencies [0d4a6a8]
- Updated dependencies [518d5e5]
- Updated dependencies [6643ba1]
- Updated dependencies [eeba2ef]
- Updated dependencies [ec4c4d2]
- Updated dependencies [424f73c]
- Updated dependencies [cccbe51]
- Updated dependencies [a8d6b1d]
- Updated dependencies [e4a7695]
- Updated dependencies [87075b1]
- Updated dependencies [fc58a99]
- Updated dependencies [14cfc00]
- Updated dependencies [1c6f7b4]
- Updated dependencies [e854a53]
- Updated dependencies [dfebfc8]
- Updated dependencies [d028b37]
- Updated dependencies [f7b25c5]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [c41b42e]
- Updated dependencies [c4db311]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [a5ef1d8]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [d2b5ba8]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
  - @objectstack/spec@17.3.0
  - @objectstack/core@17.3.0

## 17.2.0

### Minor Changes

- 67630c4: The `/meta` FSM state route is singular: `meta.getLegalNextStates` moves, the plural registration is retired (#10077)
  
  Step 2 of the #9180 ruling — the `/meta` type segment is always singular, no
  exception and no tolerated plural alias. Maintainer re-weigh, 2026-08-17,
  verbatim: 「② 照原样做；只需要修正 objectstack objectui cloud 中错误的写法。」
  
  - `client.meta.getLegalNextStates(object, field, from?)` now requests
    `GET /api/v1/meta/object/:name/state/:field`. Same method, same arguments,
    same response body — only the path segment changes.
  - `GET /api/v1/meta/objects/:name/state/:field` is **no longer registered**.
    The singular twin has been mounted alongside it since #7526, so the
    migration for a hand-rolled HTTP caller is to drop the `s`. A request to the
    retired spelling now gets the transport 404, which is the loud answer; the
    one shape that changes hands rather than 404ing is a field literally named
    `published`, which the compound `/:type/:section/:name/published` route
    picks up.
  - The two route ledgers follow what is mounted and what the SDK calls: the
    plural row is deleted from `rest-route-ledger.ts` and the dispatcher ledger's
    mirror row is respelled.
  
  **What this does not change.** The boundary fold `META_URL_TO_SINGULAR` is
  untouched, so no `/meta/:type/...` spelling that is accepted today becomes
  refused: the retired route matched a **literal** path segment and never
  consulted the fold. The 2026-08-17 re-weigh (item 3) defers that break with no
  scheduled window. The legacy dispatcher branch in `runtime/src/domains/meta.ts`
  also still matches both literals; narrowing it is not part of this step.

### Patch Changes

- 59eb04d: Stop documenting bare `POST /api/v1/ai/chat` as agent-resolved (#10510). Two
  shipped docblocks described a resolution step the route does not perform:
  `client.ai.agents` claimed `/ai/chat` "talks to the environment's default
  agent", and `App.defaultAgent` claimed that endpoint auto-resolves the app's
  agent from `context.appName`. The bare route loads no agent and never reads
  `context.appName`; the default-agent chain (explicit > `defaultAgent` of the
  named app > first active) is driven by the assistant chat endpoint,
  `POST /api/v1/ai/assistant/chat`, and `client.ai.agents.chat()` is the only SDK
  method that reaches an agent at all.
  
  Both sites read as a security-relevant scoping guarantee — an agent-resolved
  endpoint would have its tool offer scoped by that agent's skills (ADR-0063
  §1/§5) — so a reader auditing "which endpoints are surface-scoped?" from these
  declarations got the wrong answer at both. Documentation text only: no schema
  key, no parse behaviour and no runtime path changes.
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [3b2af5e]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [ee2ff45]
- Updated dependencies [47cd3ec]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [9d7d2de]
- Updated dependencies [c815c50]
- Updated dependencies [795ea05]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [504c8d5]
- Updated dependencies [a037f7c]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [6ceaa4b]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [923c424]
- Updated dependencies [1ec36b7]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [f34f56b]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/spec@17.2.0
  - @objectstack/core@17.2.0

## 17.1.0

### Minor Changes

- bc6434b: **BREAKING** — `POST /api/v1/automation/:name/runs/:runId/resume` answers real HTTP
  status codes for a failed run instead of HTTP 200 wrapping an inner `{success: false}`.
  
  Until now a screen flow driven to a server-side node failure answered:
  
  ```
  HTTP 200
  {"success":true,"data":{"success":false,"error":"Node 'create_opportunity' failed: …"}}
  ```
  
  The run genuinely failed; the transport reported success. A scripted or integration
  caller that branches on the HTTP status alone read a failed run as a successful one.
  This applies to the resume route the ruling for `/actions` (business failures must not
  ride HTTP 200 inside a double envelope), which every other automation refusal on this
  route already followed.
  
  What changes on the wire:
  
  - **A run that resumed and then failed ⇒ `400` with `error.code: 'FLOW_FAILED'`.** The
    node failure stays the human-readable `error.message`. The flow author's own
    `errorMessage` travels in `error.details.errorMessage` — one documented location, the
    same one the console reads — and the run's per-node `summary` in
    `error.details.summary`. `durationMs` is no longer carried on this response.
  - **A stale suspension ⇒ `404`.** The flow the run belongs to was deregistered, or the
    node it was parked on was edited away under a live pause. Nothing ran and the pause can
    never continue, so this is reported as terminal rather than as a business rejection.
    The engine now classifies both cases as `RUN_NOT_FOUND`; the message names which one.
  - **Unchanged:** every refusal that leaves the suspension intact keeps its own code and
    stays retryable — `PERMISSION_DENIED` (403), `INVALID_SIGNAL` /
    `INVALID_SCREEN_INPUT` (400), `RESUME_IN_PROGRESS` (409), `STORE_UNAVAILABLE` (503) —
    and a resume that pauses again still answers 200 with the next screen.
  
  **`@objectstack/client`:** `client.automation.resume()` and
  `client.project(id).automation.resume()` now **reject** on a failed run instead of
  resolving with `{success: false, error, summary}` — the SDK throws on every non-2xx
  before unwrapping. Callers that inspected the resolved value must move to a `catch`:
  
  ```ts
  try {
    await client.automation.resume(flow, runId, { inputs });
  } catch (err: any) {
    err.code;                   // 'FLOW_FAILED' (400) — the run ran and failed
    err.httpStatus;             // 400 | 404 | 403 | 409 | 503
    err.message;                // the node failure, verbatim
    err.details?.errorMessage;  // the flow author's own message, when the flow declares one
  }
  ```
  
  Raw-HTTP callers that treated `2xx` as success and never opened the inner envelope now
  see the failure they were already being told about, one level up.
  
  <!-- adr-0087: not-required (no-migration-prescription) retires no metadata surface: no Zod schema, no authorable key, no stored sys_metadata row changes shape, so `objectstack migrate meta` has nothing to rewrite and no ledger entry can be written for it. What changes is an HTTP status plus an SDK method's promise contract, and the only channel that reaches those consumers is this changeset itself. -->
- 9aa8890: **BREAKING** — the automation `trigger` routes now answer **409** for a disabled
  flow and **422** for a flow whose definition has no start node, instead of HTTP
  200 wrapping an inner `{success: false}`.
  
  This finishes the migration the previous release started. That changeset flipped
  two of the four outcomes and said of the other two:
  
  > **Also unchanged, pending a ruling:** a DISABLED flow and one with no start
  > node still answer 200 with the inner failure. Both are exits that never
  > dispatched anything, and telling them apart needs a producer-side
  > classification the closed `AutomationResult.code` union cannot yet express.
  
  That is the paragraph this change resolves. The union was widened deliberately —
  two new members, with measured need — rather than the transport guessing from
  message text or re-implementing the engine's enable-state policy.
  
  `POST /api/v1/automation/:name/trigger` and the legacy
  `POST /api/v1/automation/trigger/:name` now answer, in full:
  
  | Status | `error.code` | The run |
  |:---|:---|:---|
  | `404` | — | never dispatched: no such flow |
  | `409` | `FLOW_DISABLED` | never dispatched: the flow is switched off |
  | `422` | `FLOW_NO_START_NODE` | never dispatched: the definition has no `start` node |
  | `400` | `FLOW_FAILED` | RAN, and was rejected |
  | `200` | — | succeeded, or PAUSED at a screen node — a pause is not a failure |
  
  The three refusals report no run because none exists: no node executed and
  nothing was written. Only `400` describes a run, and only it carries
  `error.details.summary` / `error.details.errorMessage`.
  
  Why two statuses and not one: a disabled flow is reversible operational state —
  enable it and the identical request succeeds, which is what `409` means. A flow
  with no start node cannot be executed as stored, and no retry helps, which is
  what `422` means. Collapsing them would tell an operator to flip a switch that
  will not help.
  
  **`@objectstack/spec`:** `AutomationResult.code` gains `'FLOW_DISABLED'` and
  `'FLOW_NO_START_NODE'`. The union stays closed; these are trigger-time refusals
  classified *before* dispatch, documented as a group distinct from the existing
  resume-refusal members. Both are registered in the ADR-0112 error-code ledger.
  
  **`@objectstack/service-automation`:** `execute()` stamps the matching `code` on
  its disabled-flow and no-start-node exits. They continue to carry **no**
  `status` — that absence is what lets a transport tell a never-dispatched exit
  from a run that dispatched and failed (`status: 'failed'`) without inspecting
  `summary`, `durationMs` or the message.
  
  **`@objectstack/client`:** `client.automation.trigger()`, `.execute()` and
  `client.project(id).automation.execute()` already rejected on a failed run;
  they now reject with these two additional classifications, so a caller can tell
  "enable the flow and retry" from "the flow definition is broken":
  
  ```ts
  try {
    await client.automation.execute(flow, { params });
  } catch (err: any) {
    err.httpStatus;   // 409 | 422 | 400 | 404
    err.code;         // 'FLOW_DISABLED' | 'FLOW_NO_START_NODE' | 'FLOW_FAILED'
  }
  ```
  
  Callers that branch only on `FLOW_FAILED` keep working for the case they
  handle, but will no longer see these two refusals under it — they arrive with
  their own codes, which is the point.
  
  Not affected, and deliberately so: `POST /api/v1/actions/...` with a
  `type: 'flow'` action, and metadata-declared `type: 'flow'` endpoints. Both
  dispatch the same flow through a different door with its own response
  conventions, and whether they should inherit this table is tracked separately.
  
  <!-- adr-0087: not-required (no-migration-prescription) retires no metadata surface: no Zod schema, no authorable key, and no stored sys_metadata row changes shape, so `objectstack migrate meta` has nothing to rewrite and no ledger entry could be written for it. What changes is an HTTP status plus two new members of a runtime result type, and the channel that reaches those consumers is this changeset plus the compiler. -->
- 48032c9: **BREAKING** — both automation `trigger` routes answer real HTTP status codes for a flow
  that ran and failed, instead of HTTP 200 wrapping an inner `{success: false}`.
  
  This is the second and wider half of the migration the resume route shipped in the same
  release (#8684, merged 2026-08-17): one SDK-visible behaviour change, one migration note.
  The resume flip touched the screen-flow runner; this one touches the door every app
  dispatches flows through.
  
  Until now a flow driven to a node failure answered:
  
  ```
  HTTP 200
  {"success":true,"data":{"success":false,"error":"Node 'create_opportunity' failed: …"}}
  ```
  
  The run genuinely failed; the transport reported success. A scripted or integration caller
  that branches on the HTTP status alone read a failed run as a successful one. This applies
  the `/actions` ruling (business failures must not ride HTTP 200 inside a double envelope)
  to `POST /api/v1/automation/:name/trigger` and to the legacy
  `POST /api/v1/automation/trigger/:name` — the shape `client.automation.trigger()` calls.
  Both doors answer through one mapper, so they cannot drift.
  
  What changes on the wire:
  
  - **A flow that ran and then failed ⇒ `400` with `error.code: 'FLOW_FAILED'`.** The node
    failure stays the human-readable `error.message`. The flow author's own `errorMessage`
    travels in `error.details.errorMessage` — one documented location, the same one the
    console reads — and the run's per-node accounting in `error.details.summary`. A flow
    whose `errorHandling.strategy` is `retry` answers the same way once its attempts are
    exhausted. `durationMs` is no longer carried on this response.
  - **A flow name the deployment does not hold ⇒ `404`,** answered before anything is
    dispatched, through the same registry probe `POST /:name/toggle` and `GET /:name` use.
  - **Unchanged:** a successful run still answers 200 with its result, and a run that PAUSED
    at a `screen` node still answers 200 with the next screen — a pause is not a failure.
  - **Also unchanged, pending a ruling:** a DISABLED flow and one with no start node still
    answer 200 with the inner failure. Both are exits that never dispatched anything, and
    telling them apart needs a producer-side classification the closed
    `AutomationResult.code` union cannot yet express. Tracked on #9378.
  
  **`@objectstack/service-automation`:** `execute()` now stamps `status: 'failed'` on the
  results of runs that dispatched and were rejected — the same lifecycle verdict it already
  writes to the run log. Its never-dispatched exits carry no `status`, which is what lets a
  transport answer the two classes differently without inspecting the result's internals.
  
  **`@objectstack/client`:** `client.automation.trigger()`, `client.automation.execute()` and
  `client.project(id).automation.execute()` now **reject** on a failed run instead of
  resolving with `{ success: false, error }` — the SDK throws on every non-2xx before
  unwrapping. Callers that inspected the resolved value must move to a `catch`:
  
  ```ts
  try {
    await client.automation.execute(flow, { params });
  } catch (err: any) {
    err.code;                   // 'FLOW_FAILED' (400) — the run ran and failed
    err.httpStatus;             // 400 | 404
    err.message;                // the node failure, verbatim
    err.details?.errorMessage;  // the flow author's own message, when the flow declares one
    err.details?.summary;       // which node failed
  }
  ```
  
  Raw-HTTP callers that treated `2xx` as success and never opened the inner envelope now see
  the failure they were already being told about, one level up.
  
  <!-- adr-0087: not-required (no-migration-prescription) retires no metadata surface: no Zod schema, no authorable key, no stored sys_metadata row changes shape, so `objectstack migrate meta` has nothing to rewrite and no ledger entry can be written for it. What changes is an HTTP status plus an SDK method's promise contract, and the only channel that reaches those consumers is this changeset itself. -->
- 7c9c1dd: The batch publish response is declared (#9406). `POST /packages/:id/publish-drafts` (Studio's "publish whole app") now has a spec contract behind it: `PublishPackageDraftsResponseSchema` in `@objectstack/spec/api` declares the full wire payload — `success` / `publishedCount` / `failedCount` / `published[]` (each element with its ADR-0008 `version` OCC token and the optional omitted-when-empty `advisories` from #9343) / `failed[]` / `seedApplied` / `materializeApplied` / `commitId`, plus the REST door's own receipts (`unhiddenApps` / `unhideError` / `rebindError`) — the #5745/#7294 "declared = returned" discipline carried to the batch door, with the two pin suites mirroring the single door's pair (spec-side declaration pins plus producer- and route-side conformance gates). `probes` is deliberately opaque in the declaration per the #9406 ruling: the key is declared and carried through verbatim, but its inner `BuildProbeReport` shape is staged until a consumer needs a field of it. `@objectstack/client`'s `packages.publishDrafts` now resolves `PublishPackageDraftsResponse` instead of `any`, and the runtime route ledger names the schema. Additive declaration of an existing wire face — no response bytes change.
- caaae2c: feat(client): `security.explain()` accepts the `recordIds` batch spelling (#8480)
  
  The typed `security.explain()` request now declares the optional
  `recordIds?: string[]` field alongside the existing `recordId?: string`, so a
  typed-client consumer can reach the batch record-grained explain form added
  server-side by #8326 without a cast. Type-level and TSDoc only — the method
  still forwards the request body verbatim over POST; the 200-id cap and the
  `recordId`/`recordIds` mutual exclusion are validated server-side by
  `ExplainRequestSchema` (`@objectstack/spec`), unchanged.

### Patch Changes

- 03520eb: deps(auth): the better-auth family moves off the `1.7.0-rc.2` prerelease onto stable `^1.7.1` (#3002)
  
  `@objectstack/plugin-auth` shipped with **exact pins on a release candidate** —
  `better-auth`, `@better-auth/core`, `@better-auth/oauth-provider` and
  `@better-auth/sso` all at `1.7.0-rc.2`. That pin was never housekeeping debt: it was
  the remediation for **GHSA-p2fr-6hmx-4528** (`@better-auth/oauth-provider`) and
  **GHSA-j8v8-g9cx-5qf4** (`@better-auth/scim`, high — account/provider takeover), both
  patched only in `>=1.7.0-beta.4`, so there was no stable line to move to. Upstream has
  now shipped one: `npm view <pkg> dist-tags` reports `latest: 1.7.1` for every family
  member. The declarations become `^1.7.1`, which is what a downstream
  `npx create-objectstack` install now resolves.
  
  **`@better-auth/scim` deliberately stays at `1.7.0-rc.1`.** Measured against the
  published stable tarball rather than assumed: `@better-auth/scim@1.7.1` ships the rc.2
  **rewrite** — no `scimProvider` model, no generate-token endpoint, and six replacement
  models (`scimUser`, `scimGroup`, `scimGroupMember`, `scimSubject`,
  `scimConnectionBinding`, `scimIdentityTombstone`). Adopting it is a feature migration
  (ADR-0071, tracked separately), not a version bump. The hold stays security-clean: rc.1
  is above the advisory's fix floor, `pnpm audit --audit-level=high` is green, and rc.1's
  peer ranges accept the stable 1.7.1 core the rest of the family resolves to.
  
  **Three pieces of upstream drift are absorbed here, and one of them was a live
  sign-in outage waiting to happen.**
  
  `1.7.0-rc.2` renamed the account model's `accountId` field to `providerAccountId`;
  **stable 1.7.0/1.7.1 renamed it back to `accountId`**, keeping the new required
  `issuer`. Carrying the rc.2 spelling into the stable line left the field unmapped, so
  better-auth's adapter asked for a column named `accountId` and **every sign-up answered
  500** — `Unknown field 'accountId' on object 'sys_account'`. The `account_id` column
  itself never changed and no data moves; only the camelCase key does. The same rename
  reaches `@objectstack/client`: `auth.accounts.list()` (better-auth's `/list-accounts`)
  returns `accountId`, and its declared response type said `providerAccountId`. If you
  read that field off the client's typed response, rename it.
  
  `@better-auth/oauth-provider` 1.7.1's client model writes three fields the platform
  object did not answer for. `applicationType` is the OIDC spelling of what rc.2 called
  `type`, so it maps onto the **existing** `type` column and no data moves;
  `clientDiscoveryId` and `clientCredentialsScopes` are genuinely new and are now
  declared on `sys_oauth_application` as `client_discovery_id` and
  `client_credentials_scopes`. Without them, dynamic client registration
  (`POST /oauth2/register`) fails at the driver.
  
  Two endpoints are newly mounted by the auth catch-all and are now ledgered:
  `POST /oauth2/end-session` and `POST /oauth2/end-session/confirm` — the POST form of
  OIDC RP-initiated logout, whose `GET` counterpart was already published.
  
  **Nothing here needs an action on upgrade.** The new columns are additive and optional,
  and the field rename is internal to how the plugin talks to better-auth — with the one
  exception of the `@objectstack/client` response type named above.
- 79c46da: feat(contract): a hook refusal can mark its message user-facing — `userMessage`, the producer-side opt-in channel (#9934, producer half of objectui#5210)
  
  <!-- adr-0087: not-required (no-migration-prescription) Purely additive: one
  new OPTIONAL field on the two error-envelope schemas, a new shared reader in
  @objectstack/types, and passthrough plumbing at the boundaries. Nothing
  authorable is renamed, retired, aliased or tombstoned, so there is no
  conversion to register. Unmarked errors produce byte-identical wire bodies. -->
  
  The console form deliberately discards the server `message` on 403 and
  substitutes a generic string — the recorded #3821 fix for platform diagnostics
  leaking to end users. That substitution also suppressed every deliberate,
  localized refusal an application hook author wrote (11 real hook guards in the
  objectui#5210 report), and incentivized misusing 400 for permission refusals.
  The maintainer-accepted ruling (2026-08-19, option 1): give the AUTHOR a
  producer-side way to mark a refusal message user-facing, once, at the contract
  level — status-agnostic, with #3821 preserved by construction for everything
  unmarked.
  
  **The marking**: set `userMessage` (non-empty string) on the thrown error at
  throw time. It is a text-carrying field, not a boolean beside `message` — the
  mark and the marked text are one value, so no boundary that rewraps or
  substitutes `message` can promote platform prose into the marked channel, and
  platform/driver code never sets it.
  
  - `@objectstack/spec`: `ApiErrorSchema.userMessage` and
    `EnhancedApiErrorSchema.userMessage` (optional, additive).
  - `@objectstack/types`: `declaredUserMessage(error)` — the ONE "is this
    marked?" read (non-empty string, nothing invented) — and
    `ThrownHttpError.userMessage` on `resolveThrownHttpError`.
  - `@objectstack/rest`: `mapDataError` / `resolveErrorResponse` ride a declared
    marking onto whatever envelope classification chose (flat body top-level
    `userMessage`, truncated at the same #5423 bound as the 4xx message).
  - `@objectstack/runtime`: the QuickJS side-channel carries `userMessage`
    across the sandbox boundary (both directions, joining `code`/`fields`/
    `status`), and the dispatcher door emits it as a declared sibling in the
    nested envelope.
  - `@objectstack/client`: the SDK attaches `err.userMessage` from both wire
    dialects, so a UI renders it verbatim when present and keeps its generic
    substitution when absent.
  
  The consumer half — the console form rendering a marked message instead of the
  generic `form.noPermissionToSave` — is objectui#5210.
- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
- Updated dependencies [9aa8890]
- Updated dependencies [7c9c1dd]
- Updated dependencies [75b7c24]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [8640fb2]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [420804d]
- Updated dependencies [716ac9b]
- Updated dependencies [a38408a]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [5f5e234]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [42b05af]
- Updated dependencies [2b292ce]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [79c46da]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [24173e9]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [f8eb736]
- Updated dependencies [11b779e]
- Updated dependencies [739fe5b]
- Updated dependencies [4bfe1a5]
- Updated dependencies [2065e31]
- Updated dependencies [b69d0f5]
- Updated dependencies [4d47afe]
- Updated dependencies [e4e5c6e]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [e2899f6]
- Updated dependencies [3851f87]
- Updated dependencies [2a29caa]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [cd455c8]
- Updated dependencies [e1bb0ca]
- Updated dependencies [30d3752]
- Updated dependencies [c80e7ae]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [30b1c63]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [402c125]
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0
  - @objectstack/core@17.1.0

## 17.0.0

### Major Changes

- 8b9d71e: feat(client,spec)!: the SDK's `ai` namespace now expresses the AI surface that exists (#3718)

  `client.ai` and the AI service were **disjoint sets**. The namespace held three
  methods — `nlq`, `suggest`, `insights` — whose URLs no repo has ever mounted
  (removed in v17), while `service-ai` mounted 12 routes the SDK could not reach
  at all. v17 closed the first half by deleting the dead methods. This closes the
  second: the SDK now reaches every route that is meant to be tenant API surface.

  | SDK                                                         | Route                                                                             |
  | ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
  | `ai.chat(request)`                                          | `POST /api/v1/ai/chat` — forces `stream: false`, so the JSON mode is what you get |
  | `ai.chatStream(request)`                                    | `POST /api/v1/ai/chat` — `AsyncIterable` of UI Message Stream frames              |
  | `ai.complete(request)`                                      | `POST /api/v1/ai/complete`                                                        |
  | `ai.models()`                                               | `GET /api/v1/ai/models` — the ADR-0028 plan-filtered picker list                  |
  | `ai.conversations.create/list/get/update/delete/addMessage` | the six `/api/v1/ai/conversations` routes                                         |

  `ai.chatStream` returns a promise for an async iterable rather than being an
  async generator, so the request is issued — and an HTTP error thrown — when you
  call it, not when you first iterate.

  **Where the server is.** `service-ai` is a Cloud/EE package in the `cloud`
  repo; this repo only proxies `/api/v1/ai/**` and 404s `AI service is not
configured` without it. Check `discovery.services` before calling, exactly as
  for any other plugin-provided namespace. For a React chat UI, `useChat()`
  (`@ai-sdk/react`) is still the better client — it speaks the same protocol
  `ai.chatStream` parses and owns message state; these methods are for callers
  that are not components.

  **Breaking — the spec's dead AI declarations are retired.** All three had no
  implementation anywhere and no runtime consumer:

  - `Ai{Nlq,Suggest,Insights}{Request,Response}[Schema]` → replaced by the wire
    shapes of the real routes: `AiChat{Request,Response}`, `AiStreamChunk`,
    `AiCompleteRequest`, `AiModelsResponse`, `AiConversation`, `AiMessage`,
    `{Create,List,Update}AiConversation*`. The six retired JSON Schemas are
    dropped from `json-schema.manifest.json` (deliberate retirement, #2978).
  - `DEFAULT_AI_ROUTES` → deleted, and `getDefaultRouteRegistrations()` returns 8
    groups instead of 9. It declared the three phantom endpoints and had no
    runtime consumer; re-declaring the real ones here would recreate the same
    illusion, since they are mounted from another repo.
  - `AiProtocol` (`aiNlq?` / `aiSuggest?` / `aiInsights?`) → deleted. Nothing
    implemented it and nothing dispatched through it. The real server contract is
    `IAIService` + `IAIConversationService` in `@objectstack/spec/contracts`.

  **The guard.** `/api/v1/ai/` becomes a bounded prefix exemption in the capstone
  (#3642) alongside the control plane — bounded from both ends: only `ai.*` may
  use it, and the namespace must still be reaching it. That is not a
  wave-through. The reachability check lives where the routes are:
  `cloud`'s `packages/service-ai/src/ai-route-ledger.conformance.test.ts` reads
  the table `buildAIRoutes()` returns and drives this SDK against it, so an
  `ai.*` URL that stops resolving fails a test in the repo that mounts it. The
  wildcard-only bound stays **0** — these URLs never touch the `* /ai/**` row,
  which is what certified three dead methods for years.

  The four replaced client tests are worth naming: they mocked `fetch` and
  asserted the URL the client _built_, never that anything answered it, and
  passed for years against endpoints that did not exist. The new ones assert only
  what this repo can honestly know — verb, path, and the body decisions the SDK
  makes for you (`stream: false` on `chat`, the 204 on `delete`, SSE frame
  parsing) — and leave "does it resolve" to the ledger next to the routes.

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- aa25a81: fix(client)!: `DeleteDataResult` declares the schema it names — `success`, not `deleted` (#5638)

  `DeleteDataResult` — the return type of `client.data.delete()` and of the
  project-scoped `client.project(id).data.delete()` — carried the comment
  `Spec: DeleteDataResponseSchema` above a declaration that contradicted it:

  ```ts
  /** Spec: DeleteDataResponseSchema */
  export interface DeleteDataResult {
    object: string;
    id: string;
    deleted: boolean; // ← the schema declares `success`
  }
  ```

  `DeleteDataResponseSchema` (`packages/spec/src/api/protocol.zod.ts`) declares
  `{ object, id, success }`. `deleted` has never been declared by any schema, and
  no server path has ever returned it on `/data/:object/:id`.

  **The old key was never readable at runtime — this rename reveals a defect, it
  does not break working code.** Both `delete` surfaces are pure `unwrapResponse`
  / `_unwrap` passthroughs: the SDK returns the server's body untouched, so this
  interface is a _claim_ about the wire, never a rewrite of it. The claim was
  false in the one direction that matters — the compiler endorsed the wrong
  spelling:

  ```ts
  const r = await client.data.delete('task', id);
  if (r.deleted) { … }   // compiled; `undefined` at runtime; branch never taken
  if (r.success) { … }   // rejected by the compiler; correct on the wire
  ```

  ## What to change

  `r.deleted` → `r.success`. That is the whole migration. Nothing about the
  request, the route, the status codes or the error shapes changes, and no server
  needs upgrading: the value you are now allowed to read is the one that was
  already arriving.

  ⛔ **Do not write `r.success ?? r.deleted`.** There is one producer shape, and a
  consumer that accepts two spellings is the shape contract-first exists to
  prevent — the same ruling #5581 applied on the producer side. No deprecated
  `deleted?: boolean` transition key ships for the same reason; a transition
  period is for keys that _worked_, and this one never did.

  ## Why the type was wrong on every deployment, not just some

  The protocol path (`deleteData`) has always answered `success`. #5581 / PR
  #5641 brought the ObjectQL fallback — the path a slim assembly without
  `MetadataPlugin` takes — to the same shape. So before that fix the declaration
  was wrong on ordinary deployments and accidentally right on slim ones; after
  it, both paths answer `{ object, id, success }` and the declaration was simply
  wrong everywhere. The consumer-side correction had to follow the producer, not
  lead it.

  ## `os data delete` was reading the phantom key too

  `packages/cli/src/commands/data/delete.ts` built its `--format json` / `--format
yaml` payload with `deleted: result.deleted`. That evaluated to `undefined`, and
  `JSON.stringify` drops undefined values — so the `deleted` key the command has
  always declared **never appeared in a single run**. It now carries
  `result.success`, the server's own verdict.

  Observable change: `os data delete --format json` gains `deleted: true` (YAML
  likewise) on a successful delete. The key name stays `deleted` deliberately —
  it is the CLI's output key, not the protocol's, and the payload's top-level
  `success` already means something different (the CLI envelope's "the command
  completed"). Conflating the two is the hazard #5641 called out when it noted
  that `body.success` and `body.data.success` are different facts. Scripts
  reading `.deleted` from this command were reading `undefined` before and get a
  boolean now; nothing that worked stops working.

  ## Downstream

  `objectui`'s `ObjectStackDataSource.delete()` is a live victim of the old
  declaration — it guards `emitMutation` on `result.deleted`, so the delete
  mutation event has never fired against a real server and the method returns
  `undefined` where it declares `boolean`. Its own suite stayed green because the
  fixture mocks `{ deleted: true }`, a body no server produces. Filed as
  objectstack-ai/objectui#3412, which is blocked on this package publishing —
  its fix is a type unblock, not a behaviour change, since `success` is already
  what arrives.

  ## Pins

  `packages/client/src/data-delete-result-shape.test.ts` asserts mutual
  assignability between `DeleteDataResult` and the spec's `DeleteDataResponse`,
  so a rename on either side (or a re-added optional `deleted`) fails
  `check:test-typecheck`. `client.hono.test.ts` gains the delete case this live
  server suite never had: a real DELETE over HTTP whose body is read as
  `deleted.success` and whose key set is asserted literally — `z.object` strips
  unknown keys, so a passing parse alone cannot prove no stray `deleted` rode
  along.

  <!-- adr-0087: registered client-delete-result-success -->

- 90bbf25: refactor(spec,client)!: retire the `cursor` half of `GET /api/v1/notifications` and stop declaring a `limit` default nothing applied (#6361, ADR-0049)

  `GET /api/v1/notifications` declared `cursor` on **both** halves of its contract
  and honoured it on neither. The dispatcher domain reads `read` / `type` / `limit`
  and nothing else, and no emit site has ever written the response key — so a
  caller paginating by the published contract re-read the first window forever,
  with no error and no 400. Measured over a real boot with 60 unread before the
  removal: `page2 === page1`, and **both pages parsed green** against the response
  schema, which is why no conformance gate could see it.

  It was worse than inert, because it had a shipped **producer**: the SDK appended
  `cursor` to the query string, so the dead parameter was reachable from ordinary
  typed code. That is `data.query.cursor` (#4286, `query-cursor-retired`) one layer
  up, with the same verdict for the same reason — down to deleting the SDK
  producer alongside the key.

  Ruled jointly with #6363 (maintainer ruling 2026-08-07, Option A): one
  capability's two halves are never half-deleted. #6363 made its declaration
  **true** (`unreadCount` really is the total); this one removes a declaration
  there was no implementation to make true **about**. Opposite repairs, one rule.

  ### Migration: FROM → TO

  | FROM                                            | TO                                                                        |
  | :---------------------------------------------- | :------------------------------------------------------------------------ |
  | `client.notifications.list({ cursor })`         | `client.notifications.list({ limit })` — ask for a bigger window          |
  | reading `response.cursor`                       | nothing; it was never emitted, so it always read `undefined`              |
  | relying on the declared `limit` default of `20` | send `limit: 20` explicitly, or omit `limit` and take the server's window |

  **One-line fix:** delete the `cursor` argument. This route is **not paginated** —
  it answers the newest `limit` notifications and stops, so a larger `limit` is the
  only way to see further back. There is no continuation token to carry over, and
  nothing ever minted one, so no caller holds a value that needs migrating.

  `cursor` is **tombstoned rather than deleted** on both schemas: neither is
  `.strict()`, so a bare deletion would have made Zod silently strip whatever a
  caller kept sending — a clean parse and a parameter that never takes effect,
  which is this very defect re-created one layer down (#3733, ADR-0104). Writing
  it is now a `tsc` error (TS2353) and a parse-time rejection carrying the fix.

  ### `limit`: the default is dropped, not re-spelled

  The ruling allowed either declaring the real server default (50) or dropping it
  and describing the window as server-decided. The **second** is taken, because the
  fiction was the _mechanism_ and not the number: nothing parses this query string
  through the schema (#3899 wired the route catalog's `requestSchema` to the real
  entry for **bodies** only), so `.default(20)` never stamped anything onto
  anything. Re-spelling it `50` would have kept a declaration that does not execute
  and merely made it coincide with the implementation until someone moved the
  clamp. `limit` is now plainly `.optional()`, with the server's behaviour
  described as the server's: the platform inbox answers **50** and clamps any
  requested value into **1..200**.

  No `.int()`, `.positive()` or `.max(200)` constraint is declared either — the
  service _clamps_ an out-of-range limit rather than refusing it, and declaring a
  rejection the wire does not perform is the same declared-not-enforced defect
  mirrored.

  ### Behaviour on the wire is UNCHANGED

  Deliberately, and worth stating because a removal invites the opposite
  assumption: a request still carrying `?cursor=` is **ignored, not refused**. The
  route reads three named query keys and validates no query against a schema, so an
  unknown key never produced a 400 and does not start now. A caller that omitted
  `limit` receives the same 50 rows it always received. What changed is the
  contract, which stopped promising what the wire never delivered. `unreadCount` is
  #6363's landed business and is untouched.

  <!-- adr-0087: registered notification-list-cursor-retired -->

- b09d8d9: refactor(data)!: `query.cursor` is removed — no driver ever implemented keyset pagination (#4286 step 4)

  `cursor` promised keyset pagination and nothing served it: the key was accepted
  and ignored, so every page came back identical — a caller looping "until
  `hasMore` is false" never terminated. It was Tier A of the #4286 inventory: a
  shipped public producer (`QueryBuilder.cursor()`) minting a key no executor
  read.

  **FROM → TO**

  | Was                                       | Now                                                                        |
  | :---------------------------------------- | :------------------------------------------------------------------------- |
  | `cursor: { created_at: last.created_at }` | `where: { created_at: { $gt: last.created_at } }` + the matching `orderBy` |
  | `QueryBuilder.cursor({...})`              | `.where({ created_at: { $gt: ... } }).orderBy('created_at')`               |

  The one-line fix: **delete the key and seek with `where` on your sort key** —
  every driver already executes that, with canonicalised temporal comparands.

  Mechanics: `retiredKey()` tombstones on both declaration sites
  (`QuerySchema.cursor` and `EngineQueryOptionsSchema.cursor`, one shared
  prescription), so authoring the key fails `tsc` and a query still carrying it
  fails to parse with the fix. `QueryBuilder.cursor()` is deleted. Registered as
  the protocol-17 semantic migration `query-cursor-retired` (request surface —
  nothing stored to rewrite). The caller-built `Record<string, unknown>` shape
  would not survive a real keyset design anyway: a first-class cursor, if ever
  built, will be a response-minted opaque token (the pattern the
  metadata-revision / flow-run / notification list endpoints already use — those
  `cursor` params are unrelated and unchanged).

- b09d8d9: refactor(data)!: `query.distinct` is removed, and with it the mis-wired REST count suppression (#4286 step 4)

  `distinct` promised `SELECT DISTINCT` and no driver ever rendered it — but it
  was **mis-wired rather than merely dead** (#4286 finding 2, the harsher
  ADR-0078 class): its only observable effect platform-wide was that the REST
  list path treated a distinct query as _not countable_, silently degrading
  `total`/`hasMore` to a page-local estimate while still returning duplicate
  rows. A caller — or a self-verifying agent — saw the response change and
  concluded the flag worked. It had a shipped public producer
  (`QueryBuilder.distinct()`).

  **FROM → TO**

  | Was                                      | Now                                                                               |
  | :--------------------------------------- | :-------------------------------------------------------------------------------- |
  | `distinct: true` for unique combinations | `groupBy: ['category']`                                                           |
  | `distinct: true` + count                 | `aggregations: [{ function: 'count_distinct', field: 'category', alias: '...' }]` |
  | one column's distinct values             | the SQL/memory drivers' `distinct(object, field)` door (driver-level)             |

  The one-line fix: **delete the key**; deduplicate with `groupBy` /
  `count_distinct`.

  Mechanics: `retiredKey()` tombstones on both declaration sites
  (`QuerySchema.distinct` and `EngineQueryOptionsSchema.distinct`, one shared
  prescription); `QueryBuilder.distinct()` is deleted; registered as the
  protocol-17 semantic migration `query-distinct-retired`. **Observable REST
  change (`@objectstack/metadata-protocol`):** the count-suppression branch is
  deleted — a list request that used to carry `distinct` now gets a real
  `total`/`hasMore` again (that restoration is the point, not a side effect).
  The per-aggregation `distinct` flag (`AggregationNode.distinct`) is a
  different, live member and is untouched.

- a137bbc: feat(client)!: remove the `ai` namespace — three methods, none of which ever worked (#3718)

  `client.ai` held exactly three methods, and **no server in any repo has ever
  mounted the URLs they build**:

  | Removed              | Built                      | Why it 404ed                                                                                                                                                   |
  | -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `client.ai.nlq`      | `POST /api/v1/ai/nlq`      | declared in `DEFAULT_AI_ROUTES`, which has no runtime consumer — only the spec's own test reads it; `aiNlq?` is an optional protocol method nothing implements |
  | `client.ai.suggest`  | `POST /api/v1/ai/suggest`  | same                                                                                                                                                           |
  | `client.ai.insights` | `POST /api/v1/ai/insights` | same                                                                                                                                                           |

  Found by the AI route ledger (#3718, in `cloud`, where `service-ai` lives),
  which enumerates the table `buildAIRoutes()` returns and matches the SDK's URLs
  against it. The two sets are **disjoint**: the real AI surface is 12 routes —
  `chat`, `chat/stream`, `complete`, `models`, `status`, `effective-model` and six
  `conversations` routes — and the SDK expressed none of them.

  **Removed, not deprecated.** A typed method that always throws is worse than no
  method: it costs a runtime round-trip to discover, where absence is a compile
  error. No working code can break, because there was no working behaviour. This
  lands in the v17 major `@objectstack/client` is already taking, which is the
  right window for a breaking removal rather than a reason to defer one.

  Expressing the real surface is tracked on #3718 as **new** API, not a rename of
  what was removed. For chat, `useChat()` (`@ai-sdk/react`) already speaks the
  Data Stream Protocol `POST /api/v1/ai/chat` serves.

  Also removed: the `AI_PLANE` exemption added to the capstone hours earlier
  (#3727). With no method targeting `/api/v1/ai/`, an exemption there is a hole
  with nothing to cover — the wildcard-only bound stays `0` and now reaches 0
  with nothing exempted to get there.

  The four AI tests in `client.test.ts` are **replaced, not deleted**. They were
  the exact shape this audit keeps finding behind green suites: mock `fetch`,
  assert the URL the client _built_, never assert that anything answered it. They
  passed for years against three endpoints that did not exist. The replacement
  asserts the one thing worth defending — the namespace is gone and must not
  return without a route behind it.

  `Ai{Nlq,Suggest,Insights}{Request,Response}` are still re-exported straight
  from `@objectstack/spec/api`, so anyone holding those types keeps them.
  Retiring the spec-side declarations is a separate change.

  Docs corrected: `client-sdk.mdx` carried three copy-pasteable examples that
  404ed, and `plugin-endpoints.mdx` had the AI surface **inverted** — it tabled
  the three phantom routes and explicitly denied `/ai/chat`, which is mounted. It
  now lists the 12 real ones.

- def5919: refactor(client)!: `subscribeMetadata` 的 `type` 收窄为 `MetadataEventSubject`，订阅一个合同上永远不会来的事件改为编译报错 (#4627)

  `MetadataEventType` 是一个封闭枚举：13 个 metadata 类型 × 3 个动作。#4602 已经把生产端钉成 declared = enforced —— 枚举外的类型（`translation`、`datasource`、`page`、`hook`、`trigger`、`validation` 等，全都是 `DEFAULT_METADATA_TYPE_REGISTRY` 里可注册的真实类型）**不发布**任何 realtime 事件，因为不存在能合法交付给 `(event: MetadataEvent) => void` 回调的事件形状。

  消费端却一直是宽的 `string`。于是 `client.events.subscribeMetadata('translation', cb)` 编译全绿、运行永盲：回调永远不会被调用，而类型系统一个字都没说。这正是 AI 写订阅代码最容易踩的形状 —— 它看起来订阅上了。

  本次把消费端也钉上，两端对齐后这种代码写不出来。

  **新增导出**：`@objectstack/spec/api` 的 `MetadataEventSubject` —— `metadata.{type}.{action}` 的 `{type}` 半边，`'object' | 'field' | 'view' | …`。它是从 `MetadataEventType` **派生**的（模板字面量 + 分发式条件类型），不是在旁边重抄一份，所以两者不可能各说各话：枚举加一个成员，这个联合自动跟着长。`check:api-surface` 记录为 0 breaking / 1 added。

  **签名收窄**（三处，全部只是把 `string` 换成这个联合）：

  - `@objectstack/client` 的 `RealtimeAPI.subscribeMetadata(type, …)`
  - `@objectstack/client-react` 的 `useMetadataSubscription(type, …)`
  - `@objectstack/client-react` 的 `useMetadataSubscriptionCallback(type, …)`

  **FROM → TO —— 原来传 `string` 的代码怎么改**

  枚举内的字面量一个字都不用动，本仓 6 处调用点（`'object'`）零迁移：

  ```ts
  // 照常编译，没有变化
  client.events.subscribeMetadata("object", onEvent);
  useMetadataSubscription("view");
  ```

  真正被拒绝的只有两种写法，各有各的一行修复：

  ```ts
  // FROM —— 变量声明成了宽的 string
  const type: string = route.params.metaType;
  client.events.subscribeMetadata(type, onEvent); // TS2345

  // TO —— 把变量（或 state、或路由参数）的类型改成这个联合
  import type { MetadataEventSubject } from "@objectstack/spec/api";
  const type: MetadataEventSubject = "object";
  client.events.subscribeMetadata(type, onEvent);
  ```

  ```ts
  // FROM —— 订阅一个没有 realtime 合同的类型
  client.events.subscribeMetadata("translation", onEvent); // TS2345

  // TO —— 删掉它。这段代码从 #4602 起就收不到任何事件，
  //       编译器现在说的是它一直以来的运行时事实，不是新增的限制。
  ```

  编译器会把每一处指出来，错误码都是 **TS2345**（`Argument of type '"translation"' is not assignable to parameter of type 'MetadataEventSubject'`）。**运行时行为零变化** —— 被拒绝的调用本来就收不到事件，标 major 是因为这是源码级破坏性变更（#5181 的同一条先例：源码级破坏、运行时不变，仍走 major）。

  **本次不做、也不预答的**：哪些可注册类型「应该」有 realtime 事件，是 #4627 的轴 2 —— 一个由真实需求驱动的产品覆盖面问题（例如 #4426 的 flow/workflow i18n 若落地会把 `translation` 推上来）。枚举没有动一个成员。派生关系保证了这件事将来只需要改一处：枚举加三个名字，两端同时跟上。

- f549a0d: refactor(spec,client)!: retire `ViewProtocol`'s five viewId-addressed methods and their ten schemas (#6239)

  `listViews`, `getView`, `createView`, `updateView` and `deleteView` — the
  `ViewProtocol` interface and `ListViews`/`GetView`/`CreateView`/`UpdateView`/`DeleteView`
  Request+Response schemas in `api/protocol.zod.ts` — are REMOVED under ADR-0049
  enforce-or-remove (maintainer ruling 2026-08-07). `@objectstack/client` drops the
  five response types it re-exported.

  Measured on `origin/main` immediately before the removal, the surface had none of
  the three things a protocol method needs:

  - **no implementation** — `packages/metadata-protocol/src/protocol.ts` declares no
    `listViews`/`getView`/`createView`/`updateView`/`deleteView`; its only view
    resolver is `getUiView`;
  - **no route** — `packages/rest/src/rest-server.ts` never mentions `viewId`, so
    nothing viewId-addressed was reachable over HTTP at all;
  - **no caller** — the only `ViewProtocol` mention outside its own file was
    `content/docs/kernel/services-checklist.mdx`, which already recorded the five as
    declared-and-unrouted.

  FROM → TO — both replacements are surfaces that were always the live ones:

  | removed                                                                                   | use instead                                                                                                                                                |
  | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `listViews` / `getView` / `createView` / `updateView` / `deleteView` (+ their 10 schemas) | the generic metadata methods with `type: 'view'` — `getMetaItem` / `getMetaItems` / `saveMetaItem` / `deleteMetaItem`, served at `/api/v1/meta/view/:name` |
  | `GetViewResponse` as "the shape of the resolved view"                                     | `GetUiViewResponse` — `getUiView`, served at `GET /api/v1/ui/view/:object/:type`                                                                           |

  **The fix:** delete the import and address views by NAME through the metadata API
  (`view` is a metadata type), or by object+type through `getUiView`. Nothing
  addressed a view by `viewId` before this change either; that is the finding.

  **Why a removal rather than a note.** The declared surface is name-identical and
  semantics-adjacent to a real one, which makes it an attractive nuisance in every
  grep — and it has already mis-directed a decision: **#5948's issue body AND its
  2026-08-07 maintainer ruling both read `GetViewResponseSchema` (zero
  implementations) as the contract of `GET /ui/view/:object/:type`**, whose declared
  response is `GetUiViewResponseSchema`, 250 lines up and one word different. That
  ruling's reasoning happened to survive the mix-up; this removal stops relying on
  that luck.

  The retirement kit — route 3: **no tombstone and no D2 conversion** (none of the ten
  was a key on an authorable shape, and nothing parsed them, so there is no source or
  `sys_metadata` row to rewrite). `RETIRED_DEFS_BY_MAJOR[17]` (10 defs) plus the D3
  `SemanticMigration` `view-management-protocol-retired` are the declaration; the
  generated baselines and reference docs lose their entries in the same change.

  If "read and write ONE view by id" becomes a real requirement, it returns
  implementation-first.

  <!-- adr-0087: registered view-management-protocol-retired -->

- dadb43f: refactor(spec,client,metadata-protocol,runtime)!: retire the workflow service slot — declared end to end, implemented nowhere (#4451)

  The `workflow` slot was ADR-0078's silently-inert declaration at every layer at
  once: a `CoreServiceName` nothing ever registered or resolved (ADR-0115
  Evidence 5 — "no code in this repository resolves either slot", verified across
  both repositories), an `IWorkflowService` contract with zero implementations, a
  `WorkflowProtocol` whose three methods no code ever provided, a discovery
  `routes.workflow` field no builder could truthfully populate, and a
  `/api/v1/workflow` advertisement for a path no host ever mounted (the
  pre-#3586 `DEFAULT_DISPATCHER_ROUTES` already listed it among routes that
  never existed). The capability it promised is live elsewhere and has been for
  majors: record state machines are enforced by the `state_machine` validation
  rule, approvals are first-class flow nodes on the approvals runtime
  (ADR-0019), and record-triggered automation is lifecycle hooks +
  `record_change` flows (`service-automation`).

  FROM → TO:

  - `CoreServiceName 'workflow'` / `ServiceRequirementDef.workflow` /
    `CORE_SERVICE_PROVIDER['workflow']` → removed; there is no slot to fill.
  - `IWorkflowService` (`@objectstack/spec/contracts`) → removed; no
    implementation ever existed. Register nothing — use the mechanisms above.
  - `WorkflowProtocol` + `GetWorkflowConfigRequest/Response`,
    `WorkflowState`, `GetWorkflowStateRequest/Response`,
    `WorkflowTransitionRequest/Response` (`@objectstack/spec/api`) → removed,
    along with the seven published JSON schemas. Delete the import; nothing
    ever answered these shapes.
  - Discovery `routes.workflow` / `services.workflow` / `features.workflow`
    (metadata-protocol + runtime builders) → absent. A reader keying on them
    only ever saw `unavailable` / `false`; delete the read.
  - `RouterConfig.mounts.workflow` → removed; there was never a surface to
    mount at it.
  - `RestApiRouteCategory 'workflow'` → removed; categorize automation-adjacent
    routes as `'automation'`.
  - `@objectstack/client` re-exports of the four workflow types → removed with
    their source. (The `client.workflow.*` methods were already removed earlier
    in the v17 cycle — this retires the types they returned.)
  - Also removed: the stray `graphql` entry in `CORE_SERVICE_PROVIDER` and the
    `graphql: { route: '/graphql' }` discovery entry — `graphql` was never a
    `CoreServiceName`, and the dispatcher had already dropped `/graphql` as out
    of the product plan (#2462 follow-on).

  The retirement kit: the `workflow-service-slot-retired` semantic migration
  (major 17) carries this prescription into `spec-changes.json`, the generated
  upgrade guide and the `spec_changes` MCP tool. These are TS/API surfaces and a
  discovery response field — never stored in stack metadata — so there is no
  load-path conversion and nothing for `os migrate meta` to rewrite; the
  21 `authorable-surface.json` baseline lines and 7 `json-schema.manifest.json`
  entries for the deleted schemas are dropped deliberately in the same change
  (the plugin-runtime precedent: a prescription nobody can receive is noise —
  nothing parses these shapes any more).

### Minor Changes

- 195ad76: fix(actions)!: failures speak HTTP — business rejections are 400, success is a single wrap (#3962)

  **BREAKING (raw-HTTP callers of `POST /api/v1/actions/...` only).** The
  200-with-inner-envelope wire was never a designed contract: no ADR or doc ever
  specified it, it originated as the route's catch block reusing
  `deps.success()`, and `/actions` was the only route of 12 that double-wrapped.
  #3962 classifies it as a bug. Five defects traced back to that one extra layer
  (the console's green toast on failed actions, `redirectUrl` never firing, a
  marketplace install reported as installed when it failed, the client-envelope
  divergence #3927 papered over, and crashes invisible to monitoring).

  The contract now, identical to `/data`:

  | Outcome                                                        |         HTTP          | Body                                                                  |
  | :------------------------------------------------------------- | :-------------------: | :-------------------------------------------------------------------- |
  | Ran, returned                                                  |        **200**        | `{success: true, data: <handler return value>}` — single wrap         |
  | Ran, rejected (business rule / validation)                     |        **400**        | `{success: false, error: {message, code, details: {code?, fields?}}}` |
  | Never dispatched (unknown / denied / wrong type / unavailable) | 404 / 403 / 400 / 503 | unchanged (#3930/#3951)                                               |
  | Crashed (`TypeError`, driver class, sandbox timeout)           |        **500**        | unchanged (#3951)                                                     |

  A validation rejection carries `details.code: 'VALIDATION_FAILED'` and
  `details.fields[]` — the exact payload #3937 fought for, now on the same wire
  shape `/data` has always used, which `@objectstack/client` normalizes to
  `err.code` / `err.fields` (#3927). A rejected flow is a 400 with
  `details.code: 'FLOW_FAILED'`. The crash-vs-rejection discriminator (#3951,
  error `name`) now selects 400 vs 500.

  `client.actions.invoke` / `invokeGlobal` still never throw: they fold every
  failure status into `{success: false, error}`, read the single wrap on
  success, and keep a NARROW legacy heuristic so a current SDK talking to a
  pre-#3962 server still folds the old double-wrapped 200s correctly.

  **Migration for raw-HTTP third parties:** branch on the HTTP status — a
  non-2xx is the failure, `error.message` / `error.details` carry the detail; on
  a 200, `data` is the handler's return value directly (one level less than
  before). Callers using `@objectstack/client` need no change.

- c2bbd97: fix(actions): reach global actions at their real registration key, and 404 an action that never dispatched (#3913)

  **1 — the registration key and the lookup key disagreed.** Both writers
  register an objectName-less action under the literal `'global'`: `AppPlugin`
  (`action.object || 'global'`) and `ObjectQLPlugin.actionObjectKey`. The REST
  route's fallback probed `'*'`, and `engine.executeAction` is an exact-string
  `Map` lookup with no wildcard semantics — so the probe could only ever miss:

  ```
  Action 'log_call' on object '*' not found
  ```

  `POST /api/v1/actions/global/log_call` worked by **accident** (the path segment
  happened to spell the registration key); `POST /api/v1/actions//log_call` never
  worked at all, and neither did falling back from an object-scoped route to a
  global handler. `'global'` is now the canonical key
  (`GLOBAL_ACTION_OBJECT_KEY`), the probe order is
  `[<routed object>, 'global', '*']` for both the REST route and the MCP
  `run_action` bridge (`actionHandlerObjectKeys` — one list, two surfaces), and a
  single-segment path (`/actions//:action`) routes at `'global'` instead of
  400-ing. A handler registered directly under `'*'` still resolves; the doc
  comments that called `'global'` a "wildcard" are corrected at every site.

  **2 — "no such action" was reported as a success.** The not-found exit called
  `deps.success(...)`, which always emits `{status: 200, body: {success: true,
data}}`, so a request naming an action that does not exist came back as:

  ```json
  {
    "success": true,
    "data": {
      "success": false,
      "error": "Action 'log_call' on object '*' not found"
    }
  }
  ```

  Every caller that did not hand-unwrap the INNER envelope read the outer
  `success: true` and reported a success that never happened — including the
  shipped console, which showed a green toast (fixed on that side in
  objectui#2963). Nothing **dispatched** there, so it is a **404** now, joining
  the answers this route already gives a status: 403 denied, 400 wrong action
  type, 503 unavailable. The miss also names the **routed** object rather than
  whichever probe ran last (the old fallback said `on object '*'`, an object the
  caller never asked for).

  A handler that **ran and rejected** is unchanged: HTTP 200 with
  `data: {success: false, error, code?, fields?}`. That is a business outcome,
  not a transport error, and #3937 pins it. The line is "did a handler run" —
  below it the payload, above it the status.

  `client.actions.invoke` / `invokeGlobal` still do **not** throw. `client.fetch`
  throws on every non-2xx, so `invoke` now catches and folds a dispatch failure
  into the same `{ success, data?, error? }` result with `error` as a plain
  string — otherwise the routes that just gained a status would have started
  propagating exceptions into callers that only ever checked `result.success`.

- 6fdc5c6: feat(client,spec): `ai.agents.*` and `ai.pendingActions.*` — the AI routes the SDK could not reach (#3718)

  #3718 deleted three `client.ai.*` methods whose URLs no route had ever mounted,
  then expressed the surface that does exist. It expressed **one** builder's worth
  of it. `service-ai` mounts seven; the audit that widened its ledger
  (objectstack-ai/cloud#903) counted **ten** routes the SDK cannot reach, nine of
  which had simply never been counted.

  This closes the six with the strongest evidence: `objectui` already ships
  product on them, over URLs it builds by hand because there was nothing to call.

  **`ai.agents`** — `/ai/chat` talks to the environment's default agent; these
  talk to one you name.

  - `agents.list()` — the agents this CALLER may chat with. The route filters by
    the caller's permissions (ADR-0049), so an empty list is a legitimate answer
    for a seat-less user, not an error to retry.
  - `agents.chat(name, request)` / `agents.chatStream(name, request)` — one route,
    two methods, mirroring `ai.chat` / `ai.chatStream` rather than inventing a
    third shape for the same endpoint. `chat` forces `stream: false` for the same
    reason `ai.chat` does: the route streams by default, so leaving the flag to
    the caller means the JSON path is the one you have to remember.

  **`ai.pendingActions`** — the human-in-the-loop approval queue. When a tool call
  needs a human decision the turn parks an action instead of executing it, and an
  app embedding the chat has to render and resolve that queue.

  - `pendingActions.list(options?)` — `status`, `conversationId` and `limit` only.
    `AIService.listPendingActions` also accepts `objectName`, but the route never
    forwards it; typing it here would offer a filter that silently does nothing.
  - `pendingActions.get(id)`
  - `pendingActions.approve(id)` — approves **and executes**. Check the returned
    `status`: a tool that fails after approval comes back
    `{ status: 'failed', error }` with HTTP 200, because the approval succeeded
    even though the execution did not. Code that reads only `res.ok` reports a
    failed write as a success.
  - `pendingActions.reject(id, reason?)` — executes nothing.

  Reads and decisions are separately permissioned server-side (`ai:read` vs
  `ai:approve`), so a caller that can list the queue may still be refused on
  approve. Handle the 403; one does not imply the other.

  **Typed from what the routes return**, not from what a client might like them
  to — the failure #3718 exists to punish. The pending-action shape is the
  persisted row, `snake_case` on the wire because that is what it is. Agent rows
  require `capabilities`, because that object is what tells a UI which
  affordances to render.

  The capstone (#3642) exempts `/api/v1/ai/` by prefix and says the evidence lives
  on the other side of the repo boundary. It does: cloud's ledger drives every
  `ai.*` method against the tables its builders really return — and since #903
  that means all seven builders, which is what makes these six routes checkable
  at all. Their routes come from `buildAgentRoutes()` and
  `buildPendingActionRoutes()`, neither of which the ledger could see when the
  exemption was written.

- 0cdb57a: feat(client): `automation.resume()` / `automation.getScreen()` — finish a paused screen flow from the SDK (#3528)

  A `type: 'screen'` flow suspends when it reaches a `screen` node: `execute()`
  returns `{ status: 'paused', runId, screen }` and the run waits for input. The
  second half of that contract — `POST /automation/:flow/runs/:runId/resume` —
  has shipped in the dispatcher since ADR-0019, but the client SDK's automation
  surface stopped at `getFlow` / `execute` / `listRuns` / `getRun`. Anything built
  on the SDK could therefore _start_ a screen flow and never finish it: the run
  stayed suspended and the only way out was hand-rolling the HTTP call. That gap
  is what stranded the Console's developer "Flow Runs" test runner, where every
  test run of a screen flow orphaned a `paused` row.

  - **`automation.resume(flowName, runId, signal?)`** — posts the collected screen
    values as `inputs` (applied as bare flow variables), plus the approval-style
    `output` / `branchLabel` the dispatcher already accepts. Returns the next
    `{ status: 'paused', screen }` of a multi-step wizard, or the terminal
    `AutomationResult`.
  - **`automation.getScreen(flowName, runId)`** — the screen a paused run is
    waiting on, so a client that did not launch the run (a page reload, another
    tab, an inbox) can render the pending step before resuming.
  - Both are available on the environment-scoped client
    (`client.project(id).automation.*`) as well as the unscoped one.

  Also covers the two dispatcher routes with tests — the resume and screen paths
  had none, including the ordering guard that keeps `/runs/:runId/screen` from
  being swallowed by the `/runs/:runId` run lookup.

- f2445c9: feat(spec,objectql,client,plugin-webhooks): predicate writes get an honest bulk event contract (#4639)

  A `multi: true` update/delete reaches `IDataDriver.updateMany` / `deleteMany`,
  which are contracted to resolve an affected row COUNT and nothing else. That
  satisfies neither `DataEvent.recordId` (required) nor `before` / `after` /
  `changes`, so before #4626 the engine fabricated a per-record event with
  `recordId: ''` and `after: <count>` — an event every schema-compliant consumer
  must reject, and one the webhook enqueuer's `?? 'unknown'` fallback turned into
  a real delivery naming an unidentifiable record. #4626 removed the fabrication
  and published nothing instead: honest, but it left webhooks, knowledge sync and
  `subscribeData` silent for every predicate write.

  Bulk writes now get their **own** contract rather than impersonating a
  per-record one or going dark:

  - **New `BulkDataEvent`** (`@objectstack/spec/api`): `data.records.updated` /
    `data.records.deleted` — note the plural — carrying `id`, `type`, `object`,
    `matched`, `userId?`, `timestamp`. Deliberately a separate schema from
    `DataEvent`, not a widened one: a consumer that receives
    `data.records.updated` knows from the type alone that no `recordId` is
    coming, instead of discovering an empty string at runtime.
  - **Engine** publishes it from the `multi: true` branches of `update()` /
    `delete()`, validated with `BulkDataEventSchema.parse` before publish. A
    predicate that matched **zero** rows publishes nothing (no data changed — this
    is what keeps an idle background sweep from becoming an hourly "0 records"
    delivery), and a driver that resolves a non-count publishes nothing and warns
    rather than asserting a number it cannot verify. Per-record writes are
    untouched, including a scalar `where.id` with `multi: true`, which is still a
    single-record target and still emits `data.record.deleted`.
  - **Webhooks**: two new opt-in triggers, `bulk_update` and `bulk_delete`
    (`WebhookTriggerType`, and the `sys_webhook.triggers` multi-select). They are
    **not** extra sources for `create` / `update` / `delete`: the delivered body
    has no `recordId` and no record, so routing it to existing per-record
    subscribers would hand them a payload missing every field they read — the
    same class of breakage as the old `recordId: ''`, from the other direction. A
    webhook that wants both subscribes to both. Bulk deliveries dedup on the
    producer's event uuid, since two sweeps in the same millisecond are genuinely
    different events that a timestamp-based key would collapse.
  - **Client SDK**: new `client.events.subscribeBulkData(object, cb)`, with the
    same loud boundary validation as `subscribeData`. Kept a separate method for
    the same reason — delivering a `BulkDataEvent` to a `(event: DataEvent) =>
void` callback would recreate exactly the "typed field, `undefined` at
    runtime" defect #4626 removed. `subscribeData`'s own guard was also tightened
    from `data.` to `data.record.`, so an aggregate event is ignored rather than
    rejected as off-contract.
  - **Knowledge sync** now says out loud that a predicate write leaves its index
    stale. A knowledge index is a per-record projection and `matched: 40` names no
    record, so no event shape could drive it — the durable fix is reconciliation,
    tracked in #4672.

  The event carries no `where` predicate. The only one available at publish time
  is the middleware-composed AST, whose filter embeds the security layer's
  injected row scoping (RLS, sharing) — publishing it would ship tenant scoping
  internals to whatever external URL a webhook points at.

  Also pays off a measurement debt from #4655, which claimed the write-path cost
  of event publishing had been measured but never published the numbers:
  `packages/objectql/src/engine-data-events.bench.ts` measures it. Against an
  in-memory driver, publishing costs ~7–9µs per event (insert 0.021ms vs 0.012ms,
  single-id update 0.013ms vs 0.007ms). A bulk write pays that **once** regardless
  of how many rows matched (0.040ms vs 0.034ms over a 100-row match set), so its
  relative cost shrinks as the match set grows.

- d3f2ff6: feat(client): `actions` surface — the SDK path to server-registered actions (#3563 PR-2)

  `client.actions.invoke(object, action, { recordId, params })` and
  `client.actions.invokeGlobal(action, opts)` dispatch handlers registered via
  `engine.registerAction` (`POST /api/v1/actions/...`). This closes the largest
  gap in the #3563 route audit: the whole `/actions` domain — the documented way
  to expose custom server-side operations — was unreachable from the SDK, and
  every console hand-rolled `fetch` for it. The record id travels in the body,
  which both server URL shapes honor; the handler's own business failure comes
  back as `{ success: false, error }` rather than a thrown exception.

  The route ledger flips all three `/actions` rows to `sdk` and the gap ratchet
  drops 27 → 24. Also takes the documentation-drift findings from the audit:
  the client README no longer documents six methods that do not exist,
  `CLIENT_SPEC_COMPLIANCE.md` is retired to a tombstone pointing at the
  CI-enforced ledger (its "FULLY COMPLIANT" verdict was measured against a
  route table nothing consumes), and the docs-site SDK page documents the new
  surface.

- b7550d6: feat(client): `keys`, `shareLinks`, and `security` surfaces (#3563 PR-3)

  Three more domains the route audit found with zero SDK expression:

  - `client.keys.create({ name?, expiresAt? })` — mints a `sys_api_key`
    (`POST /api/v1/keys`). The raw secret comes back exactly once; `user_id`
    is pinned server-side. There was previously no SDK path to create an API
    key at all.
  - `client.shareLinks.create / list / revoke` — authenticated management of
    record share links. Listing is server-constrained to the caller's own
    links; the public token-consumption routes stay browser-only by design.
  - `client.security.suggestedBindings.list / confirm / dismiss` — the
    ADR-0090 admin surface for package audience-binding suggestions.

  The route ledger flips all seven rows to `sdk` and the gap ratchet drops
  24 → 17.

- 0164f40: feat(client): the final six route-audit gaps — meta drafts/published/FSM + automation descriptors (#3563 PR-5)

  - `meta.getPublished(type, name)` — the published version of a metadata item
    (ADR-0033; compound names pass through unencoded, matching `getItem`).
  - `meta.listDrafts({ packageId?, type? })` — pending drafts the active-only
    lists hide.
  - `meta.getLegalNextStates(object, field, from?)` — ADR-0020 FSM
    introspection ("from here, where can this record go?").
  - `automation.listActions({ paradigm?, source?, category? })` /
    `automation.listConnectors({ type? })` — the ADR-0018/0022 descriptor
    registries backing the Studio designer's pickers.
  - `automation.getRuntimeStatus()` — per-flow enabled/bound engine state.

  With these, the #3563 gap ratchet reaches **0** (from 27): every dispatcher
  route that should be SDK-expressible is, and the conformance guard keeps it
  that way.

- e295ad1: feat(client): the eleven package-lifecycle methods (#3563 PR-4)

  `client.packages` grows from install/enable to the full lifecycle the server
  has shipped for three ADR generations: `update` (manifest edit),
  `publish`, `publishDrafts` / `discardDrafts` (ADR-0033 whole-app draft
  promotion), `listCommits` / `revertCommit` / `rollback` (ADR-0067 commit
  timeline), `revert`, `export`, `adoptOrphans`, `duplicate` (ADR-0070
  portability). All eleven routes existed with no SDK expression — Studio
  reached them via raw fetch.

  The route ledger flips all eleven rows to `sdk` and the gap ratchet drops
  17 → 6 (from 27 at the start of the audit).

- 0c4f5b2: `err.code` no longer falls back to the pre-#3842 parking spot (`error.details.code`). The "newer SDK, older server" pairing that read served is not a supported deployment (SDK and server ship as one fixed release group), and the ADR-0112 batch-1 rename changed the code values anyway — a code dug out of an old server's parking spot would match no branch written against the current catalog (#4007). `err.category` / `err.retryable` are now read from inside `error`, where `ApiErrorSchema` declares them; the old top-level read yielded `undefined` against every conformant server (#4006).
- 1003125: feat(client): close the approvals (6) + record-shares (3) REST gaps (#3587 batch 3/5)

  `client.approvals` gains the full request lifecycle beyond approve/reject:
  `recall` (submitter withdraw), `revise` / `resubmit` (ADR-0044 send-back
  round-trip), and the thread interactions `remind` / `requestInfo` / `comment`.
  New `client.shares` namespace for per-record sharing grants: `list` / `grant` /
  `revoke` (204-safe) under `/data/:object/:id/shares`. REST route-ledger
  ratchet: 26 → 17.

- 6e62a93: feat(client): close the sharing-rules (5) + security-explain (2) + search (1) REST gaps (#3587 batch 4/5)

  New `client.shares.rules` sub-namespace for tenant-wide sharing rules
  (M10.17): `list` / `save` / `get` / `delete` (204-safe, grants cascade) /
  `evaluate` (reconcile). `client.security.explain` speaks the ADR-0090 D6
  access-explanation contract via the POST transport (the GET query form is the
  same `ExplainRequestSchema`). Top-level `client.search` covers global
  cross-object search (M10.5). REST route-ledger ratchet: 17 → 9.

- ecda20c: feat(client): close the 8 reports-family REST gaps (#3587 batch 2/5)

  New `client.reports` namespace speaking the plugin-reports REST surface:
  `list` / `save` / `get` / `delete` (schedules cascade), `run`, `schedule`,
  `listSchedules`, `unschedule`. The two DELETE routes return 204 — the client
  methods return `{ deleted: true }` without attempting to parse an empty body.
  Fixed path (`/api/v1/reports` is not in `ApiRoutesSchema`), matching the
  keys / share-links precedent. REST route-ledger ratchet: 34 → 26.

- 6e62a93: feat(client): close the final 9 REST gaps — ratchet 9 → 0 (#3587 batch 5/5)

  `data.clone` (enable.clone duplication) and `data.export` (streaming
  CSV/JSON/XLSX; returns the raw `Response` — a file stream, not a JSON
  envelope). New `email.send` (IEmailService; branch on the returned `status`).
  `analytics.queryDataset` speaks the ADR-0021 REST dataset-query dialect. New
  `datasources.external.*` federation admin: `listTables` / `draft` / `import` /
  `refreshCatalog` / `validate` (ADR-0015 Addendum, 503-degrading). Every REST
  route is now either SDK-expressed or carries a reviewed non-sdk disposition —
  the #3587 gap ratchet rests at ZERO.

- fc968af: feat(client): close the 9 metadata-family REST gaps the #3587 ledger carried (#3587)

  New `meta` surface: `getDiagnostics` (spec-validation sweep), `getReferences`
  (reverse references), `getBookTree` (ADR-0046 §6 spine resolution), `getAudit`
  (ADR-0010 §3.6 protection trail), `publishItem` / `rollbackItem` / `diffItem`
  (ADR-0033 per-item draft lifecycle). The two compound-name routes
  (`GET|PUT /meta/:type/:section/:name`) turned out to be already expressible —
  `getItem`/`saveItem` pass slashes through unencoded — so they are flipped to
  `sdk` with URL-pinning tests instead of new methods (the audit note claiming
  an encoding barrier was wrong; only `deleteItem` encodes). REST route-ledger
  ratchet: 43 → 34.

- 7c7e246: feat(authz): expose the caller's delegable scope — the read half of the
  delegated-administration gate (ADR-0090 D12 / ADR-0105 D8)

  `adminScope` decided writes but could not be READ: `assignablePermissionSets`
  lived only inside `delegated-admin-gate.ts`, so a UI offering "place this
  person in a unit, with these positions" (the D8 scoped-invitation form) had no
  way to narrow its pickers. It would list the whole tree and let the user
  discover the boundary by being refused — which turns an authorization gate into
  a validator and makes the boundary invisible until it bites.

  `ISecurityService.describeDelegableScope(callerContext)` answers it, exposed as
  `GET /api/v1/security/my-delegable-scope` and `client.security.describeDelegableScope()`:

  - `placeableBusinessUnitIds` — union of the subtrees where the caller may place
    people (scopes granting `manageAssignments`);
  - `assignablePositions` — positions whose every distributed permission set the
    caller may hand out (containment check included);
  - `scopes` — the held `adminScope`s with subtrees resolved, for attribution;
  - `isTenantAdmin` — unconstrained, with everything enumerated so a consumer
    renders ONE uniform picker instead of special-casing.

  Computed by the same helpers the write gate enforces with, so an option this
  reports is one `assert()` accepts — a test asserts that agreement directly. It
  NARROWS; the gate still decides.

  Strictly self-scoped: no target-user parameter, so it discloses nothing beyond
  the authority the caller already holds (unlike `explain`, which has one and
  gates it). Fail-closed — unresolvable scopes contribute nothing, a caller with
  no delegated authority gets empty lists, and a deployment without
  `@objectstack/plugin-security` gets 501.

- 094fa34: feat(cli,client)!: drop `os environments create --template` and the
  `template_id` body field — no control plane has ever read them (#3731)

  The CLI advertised `--template` as _"Built-in template id (e.g. crm, todo,
  blank)"_ and forwarded it as `template_id` on `projects.create()`. Nothing
  consumes it: `template_id` / `templateId` appears in **zero** non-test files in
  the `cloud` repo, `sys_environment` has no such column, and the create route
  whitelists what it reads (`displayName`, `organizationId`, `isDefault`,
  `hostname`, `metadata`, …) — `template_id` is not in the list. The
  `blank`/`crm`/`todo` registry the flag named was the `apps/server`
  `createTemplatesRoutePlugin` snapshot, removed when the control plane moved to
  `cloud`; the flag outlived it.

  So the flag was accepted, transmitted, and dropped — no seeding, no error, no
  stored trace. That is worse than the 404 its listing counterpart returned
  (`projects.listTemplates`, deleted in #3702): a 404 tells the caller something
  is wrong, a silently ignored flag reports success.

  **Migration.** `os environments create --template <id>` → drop the flag; it
  never did anything. Starter content comes from the App Marketplace: create the
  environment, then install the package (`sys_package` rows with
  `is_starter = true`, i.e. `client.projects.packages.install(envId, { packageId })`).
  Callers passing `template_id` to `client.projects.create()` should delete the
  property — TypeScript now rejects it, which is the point: an unknown field was
  being silently discarded on the wire.

  Note this is **not** the same `--template` as `os init` / `create-objectstack`
  (`app` / `plugin` / `empty` scaffolds) — those are local scaffolding templates
  and are untouched.

- 5e55739: feat(client)!: delete `projects.listTemplates()` — it targeted a route nothing
  has ever mounted (#3702, #3655 finding)

  `client.projects.listTemplates()` built `GET /api/v1/cloud/templates`. That
  path is mounted by **nothing**: none of the 17 registrars in `cloud`'s
  `cloud-artifact-api-plugin.ts` (91 registrations, enumerated by driving them
  against a capturing mock `IHttpServer`), and nothing in this repo — the string
  occurred exactly once in each repo, at the call itself. Every invocation was a
  404 with a type signature promising a resolved value.

  "Templates" are real as **data** — `sys_package_templates`, the
  `is_starter = true` view over `sys_package`, rendered as a console page — but
  there has never been an HTTP route that lists them, and no caller in either
  repo (nor in `objectui`) used the method. Mounting a route to satisfy a method
  nobody calls is the wrong order: the client's declared shape
  (`{ id, label, description, category? }`) does not match `sys_package`'s
  columns, so picking that mapping is a product decision, not an implementation
  detail. The method returns when a route exists to back it.

  Sixth instance of the `the method exists ≠ the method can be called` class this
  audit family keeps finding, after `analytics.explain` / `analytics.meta`
  (#3584), `meta.getView` (#3611) and `i18n.getTranslations` / `getFieldLabels`
  (#3636) — and the first one only a cross-repo guard could see. The framework
  capstone (#3642) exempts the `/api/v1/cloud/` prefix wholesale, because this
  repo does not serve those routes; `cloud`'s control-plane ledger (#3655) is
  where the mounted set and the SDK are both in scope, and it pins the absence.

  Callers who somehow depended on it were already receiving a 404; read starter
  packages through the `sys_package` view (`is_starter = true`) instead.

- c2d9098: feat(rest/protocol): extend droppedFields write-observability to the bulk paths + client SDK (#3455)

  Follow-up to #3448 (#3431 D2): the single-write PATCH/POST `/data` paths already
  surface LEGALLY-stripped write fields (static `readonly` #2948 / `readonlyWhen`
  #3042 / #3043 create ingress) as `droppedFields`. The **bulk** write paths did
  not — the same strips happened silently on every batched row — and the typed
  client warning + CORS mirror were deferred. This closes those out.

  **Bulk passthrough (metadata-protocol).**

  - `updateManyData` and `batchData` (update/upsert rows) now register a per-row
    `onFieldsDropped` collector and attach the events to that row's result.
  - `createManyData` diffs each supplied row against its #3043-stripped form and
    returns an **aggregated** top-level `droppedFields` (one event per
    object/reason with the union of field names) — its `{ records, count }`
    response has no per-row slot, and the insert-time strip is static-`readonly`
    only, so it is schema-uniform across rows and the aggregate is faithful.
  - `insertManyData` keeps per-row precision, attaching `droppedFields` to each
    outcome.
  - **Correctness fix bundled in:** `updateManyData` and `batchData` never threaded
    the caller's execution `context` to the engine — bulk writes ran context-less,
    so RLS/FLS and `readonlyWhen` evaluated without the caller's principal, and the
    batch create-ingress strip was hard-coded to a non-system context. All engine
    calls in both methods now run under the resolved `context`.

  **Contract (spec).** `BatchOperationResultSchema` gains an optional per-row
  `droppedFields` (covers `updateMany` + `batch`, which alias
  `BatchUpdateResponseSchema`); `CreateManyDataResponseSchema` gains the optional
  aggregated `droppedFields`. Both are omit-when-empty, so existing clients are
  unaffected. `X-ObjectStack-Dropped-Fields` is deliberately **not** emitted for
  batches — one response header cannot express per-row drops, so the per-row body
  field is the canonical bulk channel.

  **Typed client warnings (@objectstack/client).** `CreateDataResult` /
  `UpdateDataResult` gain `droppedFields?: DroppedFieldsEvent[]`, giving the body
  channel a type instead of an untyped property.

  **CORS (@objectstack/hono, @objectstack/plugin-hono-server).**
  `x-objectstack-dropped-fields` is added to the default `Access-Control-Expose-Headers`
  allow-list (kept in lockstep across both Hono CORS sites) so a cross-origin
  browser can read the single-write drop header. The body `droppedFields` remains
  the primary, cross-origin-safe surface — this is a convenience mirror.

  **GraphQL — not applicable (documented).** #3455 lists a GraphQL mutation item,
  but GraphQL has no runtime: `kernel.graphql` is unassigned everywhere and
  `handleGraphQL` returns `501`, and discovery never advertises `/graphql`. There
  is no schema generator or mutation resolver to expose a typed payload field on,
  so there is nothing to wire until a GraphQL engine lands — at which point the
  protocol-layer `droppedFields` is already present and only the GraphQL schema
  projection would remain.

- 88ef03e: fix(spec,client)!: `GetTranslationsRequest` is locale-only — drop the
  `namespace` / `keys` filters no server ever read (#3676)

  `GetTranslationsRequestSchema` declared two optional filters, and the endpoint
  description promised one of them ("...for the specified locale and optional
  namespace"). Neither serving surface read either: the dispatcher domain body
  (`runtime/src/domains/i18n.ts`) takes `parts[1]` / `query.locale`, and
  service-i18n (`i18n-service-plugin.ts`) takes `req.params.locale`. Both return
  the locale's whole bundle. The SDK meanwhile put both on the query string, so a
  caller who passed `keys` to shrink the response shrank nothing and got no
  indication the filter was inert — Prime Directive #10's declared ≠ enforced, the
  same shape #1475 trimmed out of the validation-rule types.

  Trimmed rather than implemented, on three counts:

  - **No consumer.** No call site in this repo or `objectui` passed either field.
    The docs (`content/docs/api/client-sdk.mdx`, `skills/objectstack-i18n/SKILL.md`)
    already documented `getTranslations(locale)` as a full-bundle snapshot, so the
    schema was the outlier, not the docs. The one thing that did exercise them was
    a client test asserting the query string got _built_ — it pinned the phantom
    rather than any behaviour, since no server read what it asserted was sent. It
    is replaced here by its inverse: a regression test that the request carries no
    filter query at all.
  - **`keys` could not deliver what it advertises.** `II18nService.getTranslations`
    (`contracts/i18n-service.ts`) takes only `locale`, so a filter could only be a
    post-filter over an already-materialized bundle. `keys` reads as a payload
    optimization; a post-filter saves wire bytes but none of the server work, and
    widening the contract would break every implementer (`memory-i18n`,
    `file-i18n-adapter`) for a capability with no caller.
  - **`keys` has no defined meaning against the current bundle shape.** Under the
    retired flat `o.`-dotted dialect, `keys: ['o.account.label']` was an obvious
    pick. #3778 settled the tree on one nested `TranslationData` shape, where a
    flat `string[]` is neither a path set nor a group set, and a filtered response
    would have to be rebuilt as a sparse nested tree to stay schema-valid. That is
    a design decision, and nothing is waiting on it.

  `namespace` is the one that got _easier_ — it now lands exactly on
  `TranslationData`'s top-level groups, which is what its own description already
  said ("e.g., objects, apps, messages"). It is still trimmed here: re-adding an
  optional request field is additive and non-breaking the day the Studio's
  per-module views actually need it, whereas shipping an unexercised filter path
  now means dead code with tests to match, and a declared-but-unread field is
  precisely the exemplar the next author copies.

  BREAKING: the two schema fields and the `getTranslations(locale, options?)`
  second parameter are removed with no deprecation cycle. Nothing worked through
  them — a passed filter was silently ignored — so there is no behavior to
  protect. Runtime impact is nil (the fields were optional and now strip); TS
  callers passing them fail to compile, which is the intended signal.

- cf7c694: fix(spec,runtime,service-automation): `GET /automation/:name/runs?status=` filters the runs instead of being dropped (#7359)

  `ListRunsRequestSchema` has always declared a `status` filter on
  `GET /api/automation/:name/runs` — `z.enum([...the eight ExecutionStatus
members]).optional()`, described as "Filter by execution status". Nothing read
  it. It had no slot on `IAutomationService.listRuns`, whose options were
  `{ limit?, cursor? }`, and the runtime handler never built it into the object it
  forwarded, so the parameter was dropped at the HTTP boundary and the caller was
  answered **200 with every run of the flow**, capped by `limit`.

  That is worse than an error, because the answer looks like the one that was
  asked for: a monitoring caller paging `?status=failed` reads the first 20 runs
  of any status and concludes those are the failures. Exposure was raw HTTP,
  generated clients, and anything authored against the OpenAPI surface — the typed
  SDK could not send the parameter at all, which is why nothing had tripped over
  it. #7300 fixed this route's two _coerced_ parameters and deliberately preserved
  the ignore-the-key behaviour rather than decide between honouring and retiring
  the third; this change takes the enforce route (ADR-0049), so the declared
  surface is now true.

  **The filter is honoured across both stores.** `AutomationEngine.listRuns`
  serves the Runs view by merging an in-memory ring buffer with the durable run
  history it reads back from the store. The narrowing is applied to the merged
  result, so both halves are covered: filtering only the buffer would answer "no
  failures" for a flow whose failures are all in durable history — i.e. after any
  restart, which is exactly when someone asks — and filtering only the durable
  rows would hide the live ones. Applying it after the merge also means each run
  is matched on its **resolved** status: the buffer holds more than one entry per
  run id (a run that pauses appends `paused`, then its terminal entry), and
  narrowing before the collapse would have let a stale `paused` entry outlive the
  terminal one, so every approval/screen/wait run that had since completed would
  report itself as still paused.

  The durable arm's window is unchanged: `listHistory(flowName, limit)` has no
  status slot, so the filter is applied to the rows that come back rather than
  pushed down, and a status filter can therefore return fewer than `limit` matches
  while older ones exist. That is this merge's pre-existing shape — durable rows
  were already capped at `limit` before the sort-and-slice — and closing it is a
  store-contract change. What it never does is return a run of another status.

  **An undeclared status is now refused, not silently widened.** Once the filter
  is honoured, a value outside the set has no safe reading: `?status=faild` cannot
  mean "no filter", and serving the empty list is no better, because "no runs are
  `faild`" and "no runs failed" read identically to a caller who cannot see their
  own typo. The check goes through the shared `query-param` module this route
  already consumes with `/notifications`, as a new `parseEnumParam` gate, and
  refuses in the house shape — `400` `VALIDATION_FAILED` (ADR-0112) with a
  `details.fields[]` entry carrying ADR-0114's existing `invalid_option`
  ("not a member of the field's declared options"); a value that was never a
  single string at all — a repeated `?status=a&status=b`, a structured
  `?status[$ne]=x` — gets `invalid_type`, the same mapping the module's string
  gate already makes. No new error vocabulary. The accepted members are read from
  the spec's own `ExecutionStatus` enum, the one `ListRunsRequestSchema` is built
  from, so the wire's declared set and the boundary's accepted set cannot drift.

  **The typed client can now send it.** `client.automation.listRuns(flow, {
status })` — both the `automation.listRuns` alias and `automation.runs.list` —
  takes the filter as an optional `ExecutionStatus`, additively. It could not send
  the parameter at all before, which is the reason nothing had tripped over the
  server-side gap; leaving it out would have made the enforced filter reachable
  only from raw HTTP, and the Runs view that wants it goes through this client.

  **Nothing that had a defensible answer changes.** An absent `status` still
  returns every run, exactly as before. So does the empty spelling `?status=` —
  unlike `?read=` on the notifications inbox, which used to serve the wrong _half_
  of the result, `?status=` already served precisely what "no filter" means, and
  it is what an "All statuses" `<select>` submits. `limit` and `cursor` are
  untouched, including out-of-range values, which remain the service's business.

- 8aacf94: feat(rest,runtime,client): `POST /meta/_migrate-stored` — run the stored-metadata migration without a shell (#4327)

  `os migrate meta --stored` (#4327) gave ADR-0087's stored-metadata chain a finish
  line, but only for someone who can reach the deployment's database from a
  terminal. A hosted operator cannot, so on a managed deployment the chain had no
  finish line at all — just the per-read conversion, running forever, with no way
  to assert what protocol the rows are on.

  The same pass is now reachable over HTTP:

  ```ts
  const preview = await client.meta.migrateStored(); // writes nothing
  const result = await client.meta.migrateStored({ apply: true });
  const flows = await client.meta.migrateStored({ types: ["flow"] });
  ```

  It returns the same `StoredMigrationReport` the CLI renders, and takes the same
  posture:

  - **Preview by default.** `apply` must be literally `true`; an empty body, a
    missing body, and `"apply": "yes"` all preview. Nothing is inferred.
  - **Gated on `manage_metadata`.** Unlike the single-item `PUT /meta/:type/:name`
    next door, this rewrites every eligible row in the deployment, so it demands
    the ADR-0066 D1 authoring capability rather than just a session, and answers
    `403` otherwise. The gate runs before the protocol is probed, so an
    unauthorized caller cannot use `403`-vs-`501` to learn which kernels can be
    migrated. `/meta`'s anonymous-deny umbrella still closes it to anonymous
    callers first.
  - **Attributed to the caller.** The `actor` recorded on the history and audit
    rows names the user who fired it — that is the question those rows exist to
    answer.

  **Flows need no extra setup on this path.** The CLI has to boot an inert
  automation engine to hold the executor registry ADR-0078's conflict guard needs;
  a server already has a live one, and the protocol resolves it from the services
  registry itself (#4498), so this route covers flow rows by simply running in the
  process that owns them.

  Registered on both the REST server and the runtime dispatcher's `/meta` domain,
  ledgered in both route ledgers, and mounted before `/:type` so the
  leading-underscore segment is never captured as a metadata type name.

- 7ffc3d3: feat(client,spec)!: delete the 21 dead SDK methods and the four ghost route
  tables that underwrote them (#3612, #3587 finding)

  Five client surface families built URLs that exist on NO server surface —
  not the dispatcher, not `@objectstack/rest`, not the autonomous service
  mounts — so every call was a guaranteed 404:

  - `permissions` (check, getObjectPermissions, getEffectivePermissions)
  - `realtime` (connect, disconnect, subscribe, unsubscribe, setPresence,
    getPresence) — `service-realtime` registers zero HTTP routes and the
    dispatcher deliberately never advertises `/realtime`
  - `workflow` (getConfig, getState, transition)
  - `views` CRUD (list, get, create, update, delete) — no `/ui/views` route
    anywhere
  - `notifications` device/preference helpers (registerDevice,
    unregisterDevice, getPreferences, updatePreferences) — the ADR-0012
    server side was never built

  Each family was underwritten only by an unconsumed spec `DEFAULT_*_ROUTES`
  table — the same disease `DEFAULT_DISPATCHER_ROUTES` had (#3586) — so
  `DEFAULT_PERMISSION_ROUTES`, `DEFAULT_VIEW_ROUTES`, `DEFAULT_WORKFLOW_ROUTES`,
  and `DEFAULT_REALTIME_ROUTES` are deleted with them;
  `getDefaultRouteRegistrations()` now returns 9 registrations.
  `ApiRouteType` loses its client-only `'views' | 'permissions'` extras.

  Kept: `client.events` (explicitly local in-memory buffer, no HTTP),
  `notifications.list/markRead/markAllRead` (dispatcher-served),
  `approvals.*` (ADR-0019 — the real approval decision API), and
  `meta.getLegalNextStates` (the real FSM read).

  Breaking for anyone calling the removed methods — a repo-wide and
  objectui-wide sweep found one consumer (`useClientNotifications`'s dead
  device/preference delegates, trimmed in the objectui companion change);
  shipped as minor per the launch-window convention (cf. #3562/#3581/#3595).
  Re-adding any of these surfaces requires the server route to exist and a
  route-ledger row proving it (#3569/#3609 guards).

### Patch Changes

- 37b1346: feat(storage): surface the sys_file id on upload-complete — ADR-0104 D3 wave 2 (PR-1)

  `POST /api/v1/storage/upload/complete` now returns the opaque `sys_file` id
  (`data.fileId`), and `client.storage.upload()` surfaces it on the returned
  `FileMetadata`. Previously the commit response omitted the id — the caller
  could not learn which id to persist after committing an upload, so a file
  field could never store a reference.

  Additive and non-breaking (new optional `fileId` on `FileMetadataSchema`; the
  client falls back to the presigned id when talking to an older server). This is
  the enabling foundation for file-as-reference; the storage model itself is
  unchanged in this PR.

- 0bab8bb: fix(client,runtime): analytics.meta/explain now call routes that actually exist (#3584)

  The route audit (#3563) ledgered four dispatcher↔client shape mismatches.
  Re-verification showed the two analytics shapes the client spoke —
  `GET /analytics/meta/:cube` and `POST /analytics/explain` — were served by
  **nothing**: not the dispatcher, not `@objectstack/rest`, not
  `service-analytics`. Both methods 404ed against every deployment.

  - `analytics.meta(cube?)` — FROM `GET /analytics/meta/:cube` TO
    `GET /analytics/meta[?cube=<name>]`. The cube argument is now optional; when
    given, the dispatcher threads it into `AnalyticsService.getMeta(cubeName?)`,
    which always supported the filter. Responses now use the dispatcher envelope
    (`{ success, data }`).
  - `analytics.explain(payload)` — FROM `POST /analytics/explain` TO
    `POST /analytics/sql` (the dispatcher's SQL dry-run route, backed by
    `generateSql`). Method name unchanged.

  No migration is expected in practice: a method that unconditionally 404ed can
  have no working callers (none exist in objectstack or objectui). Anyone who
  had hand-rolled fetches against the imaginary shapes should switch to the
  routes above.

  The two storage rows from the same audit are deliberately NOT reshaped: the
  presigned/chunked protocol the SDK speaks is registered autonomously by
  `service-storage` on any http-server and stays canonical; the dispatcher's
  bare `POST /storage/upload` / `GET /storage/file/:id` are reclassified in the
  route ledger as a `server-only` low-level compat surface.

- 984396b: test(plugin-auth): enumerate better-auth's route table — the `/auth/**` wildcard becomes 55 exact rows (#3656)

  The widest hole the #3642 capstone measured. That guard reports how many SDK
  calls match only a `**` prefix family rather than a resolvable route, and the
  answer was 60 of ~196 — with 54 on `* /auth/**`, the largest and most
  security-relevant namespace in the client. `auth.me` builds
  `/api/v1/auth/get-session`; a prefix claim cannot tell you better-auth still
  calls it that, and better-auth is a third-party dependency on its own release
  cadence (this repo already chased its 1.7 column drift in #3624 / #3647).

  `plugin-auth` mounts it with a single catch-all, so there are no per-route
  registration calls to capture the way tranche 3 captured
  `registerStorageRoutes`. The seam is `auth.api`: every better-auth endpoint
  carries `.path` and `.options.method`, so a live instance is the route table.

  `auth-route-ledger.ts` reads it, in two halves checked differently on purpose:

  - **55 reviewed rows** — every route the SDK calls, each naming its client
    method, checked strictly against the live table. This is the rename detector.
  - **129-path mounted-surface inventory** — checked for exact equality both
    ways, so a version bump that adds publicly-mounted auth endpoints becomes a
    reviewable CI diff. Machine-maintained rather than reviewed prose: demanding
    a rationale for all 129 would make every better-auth upgrade a hundred-row
    review and the ledger would rot into rubber-stamping.

  Enumeration is config-dependent, so the inventory is pinned at the
  configuration enabling every plugin the SDK targets — the maximal surface —
  with the participating `OS_*` env vars cleared so a developer's shell cannot
  produce a spurious diff. Mutation-checked: renaming a ledgered route fails the
  suite naming it.

  The capstone guard now includes this ledger in its union and prefers exact rows
  over wildcard families when matching — without that ordering fix every
  `/auth/*` URL would still have been absorbed by `* /auth/**` and the new ledger
  would have changed nothing. Wildcard-only matches fall **60 → 3**; the ratchet
  moves with them. What remains is `* /ai/**`, whose routes `service-ai` builds
  at plugin start.

  No runtime change: a ledger, a guard, and the header/audit-doc notes.

- 57a3bb3: fix(automation,approvals): the run-resume route is gated by the node the run is parked on (#3801)

  `POST /api/v1/automation/:name/runs/:runId/resume` forwarded a caller-supplied
  `{ inputs, output, branchLabel }` straight into `AutomationEngine.resume`, and
  `resumeInternal` validated **machine state only** — the concurrent-resume latch,
  the run exists, the flow exists, the suspended node still exists. Nothing asked
  _who was calling_.

  Approval nodes suspend and resume through exactly that mechanism. So a resume
  carrying `branchLabel: 'approve'` walked the approve edge with **no approver
  check, no `sys_approval_action` row and no status mirror** — the
  `sys_approval_request` row and the run then disagreed permanently. The only
  thing standing between the route and the approvals rules was convention; the
  showcase spelled it out in a comment ("decide via the approvals API, never a raw
  engine `resume`"), and a comment in an example is not an access control.

  Removing the route was not the fix: it is load-bearing for **screen flows** —
  the UI flow-runner posts `{ inputs }` there to advance a paused `screen` node.
  The gate therefore keys on **what the run is parked on**:

  - `ActionDescriptor.resumeAuthority` (`'any'` | `'service'`, default `'any'`) —
    a pausing node declares who may continue it. `approval` declares `'service'`.
  - The engine refuses a `'service'` suspension unless the signal carries
    `RESUME_AUTHORITY_SERVICE` (`@objectstack/spec/contracts`), a **symbol** the
    owning service stamps in-process — a JSON body can never produce one, so the
    transport cannot forge it. `ApprovalService` stamps it on the tail of a
    decision it has already authorized and recorded.
  - The gate follows a **subflow** pause down to the child the signal would
    actually reach, so resuming the parent is not a way around it.
  - Refusal returns `{ success: false, code: 'forbidden' }` and the route answers
    **403**. Nothing is consumed — the request stays pending and the run stays
    parked, so the real decision still lands.

  `screen` and `wait` pauses are unchanged, as is every path that already went
  through the approvals API. What changes for consumers:

  - **FROM:** finishing an approval with
    `client.automation.resume(flow, runId, { branchLabel: 'approve' })`
    **TO:** `client.approvals.approve(requestId, …)` (or `.reject` / `.recall`).
    The old call now answers 403 and changes nothing.
  - Registering your own pausing node whose continuation belongs to a service
    rather than to whoever holds the run id? Declare `resumeAuthority: 'service'`
    on its descriptor and stamp `RESUME_AUTHORITY_SERVICE` on the signal from that
    service.

  A suspension now records the node type that produced it
  (`SuspendedRun.nodeType` / `sys_automation_run.node_type`), captured at suspend
  time so a flow republished mid-pause cannot re-type the node out from under the
  gate; rows written before this fall back to the flow definition.

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cbc08eb: fix(client): normalize both server error envelopes so `err.code` / `err.fields` mean one thing (#3918 follow-up)

  Two envelopes are in play and they disagree about where the semantic code and
  the per-field list live:

  ```
  @objectstack/rest, flat:
    { error, code: 'VALIDATION_FAILED', fields: [...] }

  runtime dispatcher, wrapped:
    { success: false, error: { message, code: 400,
        details: { code: 'VALIDATION_FAILED', fields: [...] } } }
  ```

  `error.code` in the **wrapped** form is the HTTP status, not a semantic code.
  The client read it straight through, so `err.code` was the **number 400** where
  the flat envelope gave `'VALIDATION_FAILED'` — meaning the branch our own docs
  teach,

  ```js
  if (err.code === 'VALIDATION_FAILED') err.fields.forEach(…)
  ```

  never matched on a dispatcher-served surface, and the field list (put on the
  wire for those routes by #3918) was unreachable at `err.details.error.details.fields`.

  Now normalized at the throw site:

  - **`err.code` is always the semantic string.** It is read from the flat
    `code`, else the wrapped `error.details.code`, else a _string_ `error.code` —
    a numeric value is never reported as a code. The HTTP status is on
    `err.httpStatus`, where it always was.
  - **`err.fields` is the per-field list** whenever the server sent one, from
    either envelope. It is left **unset** (not `[]`) when there is none, so
    `if (err.fields)` is a safe test for "this failure is field-anchored".
  - **`err.details`** prefers a top-level `details` (unchanged), then the wrapped
    envelope's own `details`, then the whole body. The flat envelope has no
    top-level `details` and so keeps falling through to the whole body exactly as
    before — only the wrapped shape changes, and only from "the entire response"
    to the structured object it actually carries.

  **Behaviour change worth noting:** code that read `err.code` from a
  dispatcher-served route previously got a number and now gets a string (or
  `undefined` where the server sent no semantic code). Nothing in this repo did —
  `err.httpStatus` was always the correct source for the status, and remains
  untouched — but a consumer that branched on `err.code === 400` should move to
  `err.httpStatus === 400`.

- ec3dfd7: fix(client): `data.find({ limit })` reached the server as an empty query, and `QueryOptionsV2.expand` reached it as nothing at all (#6322)

  `data.find()` accepts two vocabularies — the canonical `QueryOptionsV2`
  (`where` / `fields` / `orderBy` / `limit` / `offset` / `expand`) and the legacy
  `QueryOptions` (`filter` / `select` / `sort` / `top` / `skip`) — and picked the
  branch with a hand-written condition that named four keys:
  `'where' in options || 'fields' in options || 'orderBy' in options || 'offset' in options`.
  That condition was a second, independent statement of what `QueryOptionsV2`
  declares, and it had fallen behind the interface twice.

  **`limit` was missing from it.** `client.data.find('task', { limit: 20 })` — a
  canonical key as the only key, and the most natural spelling of "first 20" —
  was not recognised as canonical, fell to the legacy branch, and that branch
  reads only `top` / `skip` / `sort` / `select` / `filter` / `filters` /
  `aggregations` / `groupBy`. Nothing there reads `limit`, so the value was
  dropped between the call and the wire: the request went out with an **empty
  query string**, the caller got the server's default page size, HTTP 200, no
  warning. Its pagination twin `{ offset: 5 }` worked correctly, because `offset`
  happened to be one of the four listed keys — one interface, two pagination
  keys, opposite behaviour.

  **`expand` was missing too, and had no mapping either.** It is declared on
  `QueryOptionsV2`, documented as the replacement for a legacy `populate` that
  `QueryOptions` never had, and was carried by neither branch — not one character
  of it reached the wire, on either of the two `find` implementations.

  **What changed.** The branch predicate is now derived from the interface rather
  than restated beside it: the canonical-only key set is
  `Exclude<keyof QueryOptionsV2, keyof QueryOptions>`, held as a
  `Record<…, true>` that TypeScript rejects when a key is missing or extra. A key
  added to `QueryOptionsV2` from now on is a compile error until it is listed, so
  the next canonical key is covered on the day it is declared. Appending `limit`
  to the old list would have been the third round of the same mistake.

  `expand` now maps onto the spelling the server actually accepts:
  `?expand=<comma-separated relation names>`, which
  `HttpFindQueryParamsSchema` declares for the GET list route and the protocol
  normalizer splits on commas before folding each name into the engine's expand
  map. The `Record` form contributes its keys — the same relation names the
  server derives from the comma list. A **nested** per-relation query inside
  `expand` has no spelling on a GET, so it is now refused with an error naming
  the relation and the keys it could not carry, rather than trimmed away
  silently; `data.query()` carries a QueryAST body and is where nested expand
  detail belongs.

  Both `find` implementations — `ObjectStackClient.data.find` and
  `ScopedProjectClient.data.find`, which were byte-identical copies of the same
  defect — read the one shared predicate and the one shared `expand` mapping.

  No change to the five paired keys: canonical and legacy spellings of the same
  query still produce byte-identical transport parameters, and that parity is now
  pinned by a test table both implementations are driven through.

- 466c503: fix(client): `data.find()` emits `top`/`skip` on presence, so `limit: 0` reaches the server (#6485)

  Both `find` implementations — `ObjectStackClient.data.find` and its
  byte-identical `ScopedProjectClient.data.find` copy — emitted the two pagination
  transport params on **truthiness**:

  ```ts
  if (normalizedOptions.top)
    queryParams.set("top", normalizedOptions.top.toString());
  if (normalizedOptions.skip)
    queryParams.set("skip", normalizedOptions.skip.toString());
  ```

  while the canonical normalizer ten lines above already tested **presence**
  (`if (v2.limit != null) normalizedOptions.top = v2.limit`). So `0` survived the
  normalizer and was then discarded by the emitter. Both now test presence, in
  both copies.

  **What changes on the wire, and why that is the fix rather than a preference.**
  `find('task', { limit: 0 })` — and equally `{ top: 0 }` — used to reach the
  server with **no `top` param at all**. The GET list route has no default page
  size, so an absent `top` returns the _entire_ match set: the caller who asked
  for no records received every record, under HTTP 200 with no warning.

  The direction was measured before the change rather than assumed, because a
  client fix is only worth having if the server honours what it sends:

  | layer                                                                                                               | `top=0`                                                                                                                                                         |
  | :------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | REST list route → `ObjectStackProtocolImplementation.findData`                                                      | not rejected, not ignored — folds `top` into `limit`, coerces `Number('0')`, forwards `{ limit: 0 }` to the engine; envelope reports `total: 0, hasMore: false` |
  | `SqlDriver.find` (the driver behind the default file-backed SQLite datasource, and every Postgres/MySQL deployment) | paginates on presence — `LIMIT 0`, **zero rows**                                                                                                                |
  | `TursoRemoteTransport`                                                                                              | presence — `LIMIT ?` bound to `0`, zero rows                                                                                                                    |

  So `limit: 0` now means "return no records" end to end, which is what the
  canonical branch already implied.

  **`offset: 0` / `skip: 0` were dropped too, and that half is a consistency
  change with no behavioural consequence** — `skip=0` is already the server's
  default, so the request means the same thing whether the param is sent or not.
  They are aligned because one emitter must not hold two rules for one pair, not
  because a wrong answer was being returned.

  Callers passing a non-zero `limit`/`top`/`offset`/`skip`, or omitting them
  entirely, are unaffected — the emitted query string is byte-identical.

- 3a18e24: client SDK: `meta.getItem` / `meta.saveItem` declare their spec response types on both surfaces

  `ObjectStackClient.meta` and `ScopedProjectClient.meta` each carried a `getItem`
  and a `saveItem` with no return-type annotation, so `unwrapResponse` / `_unwrap`
  resolved without a type argument and every caller received `unknown` — while the
  `getItems` sitting one line above returned `GetMetaItemsResponse`. Two adjacent
  methods on one surface, unequal typing (#5545).

  Both now name the type `@objectstack/spec` already declares for their route, and
  both types are re-exported from `@objectstack/client` so a caller can name what
  it received:

  - `getItem` → `Promise< GetMetaItemResponse >` — the `{ type, name, item }`
    envelope. This became the only honest annotation with #5563: before it, the
    route's default (cached) path answered the bare document and the non-cached
    path the envelope, so no single type described both.
  - `saveItem` → `Promise< SaveMetaItemResponse >` — including `version`, the
    ADR-0008 optimistic-concurrency token a caller echoes back as `If-Match`.
    Nameable only since #5745 completed that schema; against the older
    `{ success, message }` declaration the annotation would have hidden the OCC
    carrier.

  `patch`, not `minor`: this only narrows `unknown` on existing public signatures.
  `unknown` admits no property read and no assignment to a typed binding, so every
  expression that compiled before still compiles — nothing is removed, and no new
  method or option appears.

- 84b4a3a: docs(client): drop the retired `validateOnly` batch option from the README (#4052)

  The Batch Options section still documented `validateOnly` as a working dry-run —
  "validate records without persisting changes" — but the key was retired in #4052
  precisely because nothing ever read it. Every batch surface (`updateManyData` /
  `deleteManyData` / `batchData`) persisted regardless, so a caller who sent it to
  preview a mutation got that mutation **executed**.

  `BatchOptionsSchema` has carried a `retiredKey(...)` tombstone since #4052, so the
  schema already refuses the key loudly. The README was the last place still
  promising it — declared-but-not-enforced in prose rather than in code, aimed at
  exactly the readers who cannot see the tombstone.

  Released as a patch rather than declared release-nothing because `README.md` is in
  this package's `files`: the corrected text only reaches the people who hit the
  problem — readers on npmjs.com — if the package ships.

  Replaced with a pointer to `docs/protocol-upgrade-guide.md`
  (`batch-options-validate-only-retired`). No behaviour change; there is no batch
  dry-run today. Write-path validate-only was evaluated in #4372 and closed as not
  planned — no current consumer justifies the surface.

- 1b717e5: test(client): close the route audit's reverse direction — every SDK URL must match a route some surface mounts (#3642)

  The capstone of the #3563 route audit. The dispatcher (#3563), REST (#3587) and
  service-mount (#3636) ledgers all run server → client: enumerate what a surface
  mounts, demand a reviewed disposition, and for `sdk` rows demand the named
  client method exists. None of them asked the reverse question — does the URL
  the client _builds_ match anything a server _mounts_? — so a method could name
  a real function, carry a green ledger row, and 404 everywhere.

  That shipped four times, found one at a time by hand: `analytics.explain` and
  `analytics.meta` (#3584), `meta.getView` (#3611), and `i18n.getTranslations` /
  `getFieldLabels` (#3636) — the last pair having carried green `sdk` rows since
  tranche 1.

  `client-url-conformance.test.ts` drives every method on a real client with a
  recording `fetch` and matches each captured URL against the union of all four
  ledgers. A real drive rather than a hand-written "method X targets route Y"
  table, because such a table is an assertion _about_ the code that the code can
  drift away from — the exact failure being fixed. Mutation-checked: re-injecting
  the #3636 dialect bug fails the suite.

  The sweep's own completeness is asserted, since that is what rots silently — a
  new method must be driven or declared `NON_HTTP` with a reason; a driven method
  emitting zero requests fails (stale placeholder args are how a sweep quietly
  stops covering anything); a URL containing `undefined` fails; and the
  `__api-endpoint` `(unmatched)` catch-all is excluded from the pattern set so it
  cannot match everything and make the suite vacuous.

  196 of ~219 methods matched. Two bounds are reported rather than papered over:
  `/api/v1/cloud/*` (23 `projects.*` methods) belongs to the sibling `cloud` repo
  and is exempt by prefix, bounded so no other namespace can use it (#3655); and
  60 of ~196 matched calls rest only on a `**` prefix claim rather than a
  resolvable route — 54 of those on `* /auth/**` — a count the guard ratchets so
  it can only shrink (#3656).

  No runtime change: this is a guard plus the ledger-header and audit-doc notes
  recording what it does and does not cover.

- 462b713: fix(objectql,client): `subscribeData` callbacks receive real `DataEvent`s — the producer now fulfils the declared contract (#4626)

  `@objectstack/spec/api`'s `DataEvent` declares top-level `id` (uuid,
  required), `type`, `object`, `recordId` (required), `changes?`, `before?`,
  `after?`, `userId?`, `timestamp`. But the producer (the ObjectQL engine)
  published a raw `RealtimeEventPayload` envelope with `{ recordId, after,
changes }` nested under `payload` and never generated `id`/`userId`, while the
  client SDK force-cast that envelope into the callback (`callback(event as any
as DataEvent)`). Subscribers who wrote `event.recordId` / `event.changes` —
  exactly what the types promised — compiled green and read `undefined` at
  runtime. The data-side twin of #4602.

  Producer now fulfils the contract:

  - `ObjectQL.insert()` / `update()` / `delete()` build a true `DataEvent`
    (generated uuid `id`, flattened top-level fields, `userId` from the
    execution context when the write names an actor) and validate it with
    `DataEventSchema.parse` before publishing. The transport envelope is
    unchanged (`RealtimeEventPayload`, with `payload` carrying the complete
    `DataEvent`), so subscribers keep receiving `{ type, object, payload,
timestamp }` on the wire.
  - A batch insert publishes one event **per record** (as before), each with its
    own event id.
  - **A multi-row write (`multi: true` → `updateMany` / `deleteMany`) now
    publishes nothing.** Those driver methods return only an affected count, so
    there is no record for a required `recordId` to name; the engine logs a
    warning naming the gap instead of publishing the previous fabrication
    (`recordId: ''`, `after: <affected count>`), which every schema-compliant
    consumer had to reject. **Consequence: webhooks and knowledge sync no longer
    fire for bulk writes** — they previously fired once with an unusable body. A
    real bulk event contract is tracked in #4639.

  Consumers validate or read the fulfilled shape instead of guessing:

  - `@objectstack/client`'s `subscribeData` (and therefore
    `@objectstack/client-react`'s `useDataSubscription` /
    `useDataSubscriptionCallback` / `useAutoRefresh`, which delegate to it)
    unwraps the envelope and runs `DataEventSchema.safeParse` at the boundary.
    An off-contract payload is rejected loudly (handler error, callback never
    invoked) — never coerced or passed through. The `as any as DataEvent`
    double-cast is gone, and the `recordId` option now filters on the fulfilled
    event.
  - `@objectstack/plugin-webhooks`' auto-enqueuer reads the required
    `recordId` directly; its `recordId ?? id ?? after?.id ?? before?.id ??
'unknown'` fallback chain is gone, and an off-contract event is dropped with
    a warning rather than delivered under the literal id `'unknown'`. Delivered
    webhook bodies now also carry the event's `id`/`type`/`userId`; the record
    itself stays nested under `after` and the envelope keys (`object`,
    `recordId`, `action`, `timestamp`) still win.
  - `@objectstack/service-knowledge`'s event sync reads the record from `after`
    (create/update) and the id from `recordId` (delete) for `data.record.*`.
    It previously indexed the envelope itself as if it were the row, and never
    resolved an id for deletes.

- b3363e9: feat(spec,client): declare the publish door's response — `PublishMetaItemResponseSchema` (#7294)

  `POST /api/v1/meta/:type/:name/publish` has been served since long before this
  change, and had no contract behind it: the string `PublishMetaItem` appeared
  nowhere under `packages/spec/src/`, and the endpoint was absent from
  `plugin-rest-api.zod.ts`'s metadata table. So `version` on the publish response
  sat in exactly the state `version` on the _save_ response sat in before #5745 —
  the ADR-0008 optimistic-concurrency token, the value a caller echoes back as
  `If-Match` to get a 409 instead of a lost update, riding a public wire surface
  with nothing declaring it. `PublishMetaItemResponse` could not be named at the
  type level either, which is why `client.metadata.publishItem()` resolved to
  `any`.

  This carries the #5745 "declared = returned" discipline one door over, with the
  same three artifacts the save door has:

  - **`PublishMetaItemResponseSchema`** declares the FULL measured body —
    `success` / `version` / `seq` required, `message` and the three conditional
    side-effect receipts (`seedApplied` / `materializeApplied` /
    `projectionApplied`) optional. Optionality is measured, not assumed: the sole
    producer's single response literal always sets the first three, and attaches
    each receipt only when the matching side effect ran, so an absent receipt
    means "that side effect did not run", never "it failed".
  - **The endpoint declaration**, so the catalog names the route it serves and
    points at the schema. No `requestSchema`: the body's only read key is
    `message`, taken only when already a string, so the route cannot 400 a
    malformed body and declaring one would advertise a gate that does not run.
  - **A producer-side conformance gate**
    (`publish-meta-response-conformance.test.ts`), driving a real
    `publishMetaItem` against a real ObjectQL engine through the schema across
    the plain shape and every receipt path. A field added to the response, or
    dropped from the schema, now turns that red instead of silently vanishing at
    parse.

  `client.metadata.publishItem()` is typed `Promise<PublishMetaItemResponse>` and
  the type is re-exported, matching `saveItem` / `SaveMetaItemResponse`.

  Also fixes a declared-≠-returned gap one layer down: `publishMetaItem`'s own
  `Promise<...>` annotation omitted `projectionApplied` while the implementation
  assigned it, so the method's type denied a key its callers were receiving.

  No behavior change — nothing about the response body moved. This declares what
  was already on the wire.

- 11066f6: feat(spec,metadata-protocol,rest,client): the direct-mount surfaces (`packages`, `datasources/:name/external/*`) become discoverable, and the SDK follows the advertised base (#6633)

  The rest surface's `/discovery` never advertised `routes.packages` — routes
  mounted but not advertised, the unstated half of ADR-0076 D12 — so the SDK's
  `packages.*` always fell back to the hard-coded `/api/v1/packages`; and the
  SDK's `datasources.external.*` had no discovery mechanism at all, hard-coding
  `/api/v1/datasources/...` in each of its five methods. On any deployment with a
  non-default API base, both families built wrong URLs (measured in #6633).
  Maintainer ruling 2026-08-08 (route B, prerequisite for #6306):

  - **spec** (minor, additive): `ApiRoutesSchema` declares a `datasources` key —
    the base of the federation-admin family. Optional like `mcp`: absent = not
    mounted.
  - **metadata-protocol** (minor, additive): `getDiscovery()` advertises
    `routes.packages: '/api/v1/packages'` iff the `package` service is
    registered (`serviceToRouteKey` gains the mapping; the route flows through a
    non-slot table because `package` is not a `CoreServiceName`). `datasources`
    is deliberately NOT advertised by this builder — the mount belongs to the
    REST host it cannot see (same disposition as `mcp`).
  - **rest** (minor): `/discovery` advertises `routes.packages` and
    `routes.datasources` as projections of the RECORDED direct mounts (#5822) —
    advertisement and mounting derive from one fact, so #6306's later mount-base
    move carries the advertisement along by construction. Not mounted ⇒ not
    advertised. An end-to-end parity pin (`discovery-advertised-direct-mounts.
parity.test.ts`) drives the composed surface and goes red on any change that
    moves only one side.
  - **client** (patch, behavior fix): the five `datasources.external.*` methods
    derive their base via `getRoute('datasources')` — connected clients follow
    the advertised base; unconnected clients (or servers that advertise no
    `datasources` key) keep building byte-identical `/api/v1/...` URLs.

  No key is removed and no wire shape changes for existing deployments: servers
  gain two advertised keys, and the SDK changes URLs only when a server
  advertises the new keys with a non-default base.

- 916af17: feat(spec,rest,client): the email surface becomes discoverable and the SDK follows the advertised base; the scoped client derives its prefix from discovery (#6714)

  `@objectstack/client` 的 `email.send` 硬编码 `${baseUrl}/api/v1/email/send`,而服务端
  `registerEmailEndpoints` 挂在 `getApiBasePath()` 下、**已经跟随 `apiPath`** —— 设了
  `apiPath` 的部署上这是**现活 404**,不是潜伏项。实测(`apiPath: '/backend/api/v9'`
  启动,录制挂载表):email 面只有 `POST /backend/api/v9/email/send` 一条,
  `POST /api/v1/email/send` 在表中**不存在**。`ScopedProjectClient.scope()` 同样硬编码
  `/api/v1/environments/...`,scoped 面全部 `meta` / `data` / `batch` / `packages` /
  `automation` URL 由它拼出;同一启动下 83 条 scoped 路由全在
  `/backend/api/v9/environments/:environmentId/...`,`/api/v1/environments/` 前缀零挂载。

  按维护者裁定(2026-08-08)复刻 #6633 / PR #6712 的四车道模式:

  - **spec**(minor,纯增量):`ApiRoutesSchema` 声明 `email` 键 —— `POST {email}/send`
    的挂载 base。`optional` 同 `datasources`:缺席 = 未挂载。
  - **rest**(minor):`/discovery` 把 `routes.email` 作为**已录制挂载**的投影通告
    (RouteManager 表中 `registerEmailEndpoints` 写入的那一行,mounted ⇒ advertised,
    不二次计算)—— 挂载随 `apiPath` 移动时,通告按构造随行。未挂载 ⇒ 不通告。
    奇偶钉(`discovery-advertised-direct-mounts.parity.test.ts`)扩展覆盖 email:
    通告值 + `/send` 必须在同一张挂载表里解析得到,单侧移动即红。
  - **client**(patch,行为修复):`email.send` 走 `getRoute('email')`;
    `ScopedProjectClient.scope()` 从通告的 `routes.data` base 推导 scoped 前缀。
    未连接、或服务端未通告 / 不可推导时,回退 URL 与旧硬编码**逐字节一致**。

  面 3 为何用 `routes.data` 而不是 `scoping` 块:实测 discovery 的 `scoping` 只有
  `enabled` / `resolution` / `scoped` / `environmentId` 四个键,**全是姿态、无路径**,
  无法推导 base;`routes.data` 由 rest 通告为 `{realBase}{crud.dataPrefix}`,是唯一可
  推导的来源。`dataPrefix` 被改成非 `/data` 时推导主动放弃、回退惯例(不做宽松再解析)。

  `cloud.environments.*` 面(约 30 处)经测量**未改**:本仓无任何宿主挂载 `/cloud/*` ——
  `@objectstack/rest` 的路由台账(`rest-route-ledger.ts`,由双向 conformance 门禁保证
  穷尽)cloud 行数为 **0**;runtime dispatcher 无 cloud domain(无 `handleCloud`、无
  `domains/cloud.ts`),且显式把 `/cloud` 列为他宿主的控制面(`skipPaths`)。而 `apiPath`
  是 `@objectstack/rest` 独有配置项 —— 该面不随 `apiPath` 移动,按裁定「不随则不收敛」
  保持原样。

- c001422: feat(spec): declare `routes.mcp` on `ApiRoutesSchema`, and extend the discovery conformance gate one level down (#5679)

  `/discovery` advertises `routes.mcp`, `objectui` reads it, and
  `ApiRoutesSchema` never declared it. This is #4828's defect one level down —
  with the opposite disposition: `endpoints` was retired because a census found
  no reader, while `mcp` has two real ones (`ConnectAgentWidget.tsx` and
  `AgentConnectSection.tsx` both gate the Integrations connect card on it), and
  it is in fact the only `routes.*` key anything in `objectui` reads. So it is
  declared, not removed.

  Why it was a defect and not tidiness: `ApiRoutesSchema` is a plain `z.object`,
  which **strips** unknown keys. Any consumer parsing `/discovery` through the
  spec dropped `routes.mcp` silently — the connect card would blank with no
  error. Nothing broke yet only because those two readers happen to read raw
  JSON.

  - **`ApiRoutesSchema` declares `mcp: z.string().optional()`**, as measured off
    both producers rather than guessed: a path string (`/api/v1/mcp`), always the
    **unscoped** base — `/mcp` is mounted bare, so a scoped mount advertising
    `/api/v1/environments/env_alpha/data` still advertises `/api/v1/mcp` — and
    `optional`, not `nullable`: the key is absent (rest-server `delete`s it, the
    dispatcher leaves it `undefined`) when MCP is disabled or unserveable.
    Neither producer ever emits `null`.
  - **`@objectstack/rest` drops the two `as any` casts** at the emit site. That is
    type-only — the emitted body is byte-identical — but the cast's disappearance
    is the structural proof: with the key undeclared, removing it produced two
    `TS2339 Property 'mcp' does not exist`; with it declared, `tsc --noEmit`
    returns to its ratcheted baseline.
  - **The #4828 conformance gates now cover `routes` keys**, not just top-level
    ones, in all three producer packages, deriving the allowance from
    `ApiRoutesSchema` the same way the top-level check derives it from the
    protocol schema. Extended one level, not recursed — full recursion stays out
    of scope, and `capabilities` / `services` are `z.record`s whose keys are open
    by design.

  - **`@objectstack/client`'s conventional route table gains an `mcp` row.** That
    table is `Record<keyof ApiRoutes, string>` — total by design — so a newly
    declared route owes a convention, and the public `ApiRouteType` (`keyof
ApiRoutes`) widens by one member. The path is `/api/v1/mcp`, which is what
    both producers emit, so the fallback agrees with the discovered value instead
    of competing with it. Resolution behaviour is unchanged: `getRoute()` still
    prefers the discovered route, and the pre-existing catch-all already produced
    the same string.

  Corrects one detail of the issue's premise: the runtime dispatcher's
  `getDiscoveryInfo()` **does** also emit `routes.mcp` (its routes literal always
  carries the key, holding the path or `undefined`), so both producers were
  affected, not just REST — and the new gate went red on both before the fix.

- 03d26f7: fix(runtime,spec)!: the dispatcher's `error.code` is the semantic string it always declared; the HTTP status moves to `httpStatus` (#3842)

  `HttpDispatcher.error()` took the HTTP status as its `code` argument and wrote it
  straight into the field `ApiErrorSchema` reserves for a semantic string, so
  `error.code` came back as `400`/`403`/`503` — a number, duplicating the response
  status and occupying the one slot a caller is meant to branch on. The real code
  then had to go somewhere else, and did, three somewhere-elses: `details.code`
  (auth gate, permission denial, anonymous deny), `details.type`
  (project-membership gate), and `error.type` (`routeNotFound`). Four sites, three
  parking spots, because the declared one was full.

  **FROM → TO on the wire.** A dispatcher error body

  ```json
  {
    "success": false,
    "error": {
      "message": "…",
      "code": 403,
      "details": { "code": "PERMISSION_DENIED" }
    }
  }
  ```

  is now

  ```json
  {
    "success": false,
    "error": { "code": "PERMISSION_DENIED", "message": "…", "httpStatus": 403 }
  }
  ```

  | Reading       | Was                                                        | Now                                               |
  | ------------- | ---------------------------------------------------------- | ------------------------------------------------- |
  | semantic code | `error.details.code` / `error.details.type` / `error.type` | `error.code`                                      |
  | HTTP status   | `error.code`                                               | `error.httpStatus` (or the response status)       |
  | context       | `error.details` (with the code mixed in)                   | `error.details` (context only, absent when empty) |

  **One-line fix for a direct reader:** replace `body.error.details?.code ??
body.error.type` with `body.error.code`, and `body.error.code` with
  `body.error.httpStatus`. **SDK callers need no change** — `ObjectStackClient`
  already normalised this (`err.code` semantic, `err.httpStatus` numeric) and still
  reads the old shape, so a client newer than its server is unaffected.

  Every code already on the wire moves **verbatim** — `PERMISSION_DENIED`,
  `ROUTE_NOT_FOUND`, `PASSWORD_EXPIRED`, `PROJECT_MEMBERSHIP_REQUIRED`,
  `VALIDATION_FAILED`, `unauthenticated`. This change moves a field; it does not
  rename anything. Reconciling the repo's two code vocabularies is #3841, and this
  leaves it exactly one map and one enum to sweep instead of four parking spots.

  A branch with no code of its own is served one derived from the status, via the
  single declared map `HttpStatusErrorCodeMap` / `standardErrorCodeForHttpStatus`
  in `@objectstack/spec/api` (`403` → `permission_denied`, `503` →
  `service_unavailable`, …). Derivation is necessary because `ApiErrorSchema.code`
  is required; drawing it from `StandardErrorCode` keeps a derived code a
  catalogued one rather than an invented string.

  **Spec changes:**

  - `ApiErrorSchema` gains optional `httpStatus: number` — the precedent is
    `EnhancedApiErrorSchema.httpStatus`. Additive.
  - `StandardErrorCode` gains `method_not_allowed` and `precondition_required`,
    the two statuses the runtime returns that the enum could not name. Additive.
  - **Breaking — `DispatcherErrorCode`** was `'404' | '405' | '501' | '503'` (string
    spellings of HTTP statuses, for matching against the numeric `error.code`). It
    is now `'ROUTE_NOT_FOUND' | 'METHOD_NOT_ALLOWED' | 'NOT_IMPLEMENTED' |
'SERVICE_UNAVAILABLE'` — the same four members the removed `error.type` enum
    declared, moved verbatim. FROM `DispatcherErrorCode.parse('404')` TO
    `DispatcherErrorCode.parse('ROUTE_NOT_FOUND')`; to match a status, read
    `error.httpStatus`. TypeScript flags every call site.
  - **Breaking — `DispatcherErrorResponseSchema`**: `error.code` is `z.string()`
    (was `z.number().int()`), `error.type` is **removed** (folded into `code`), and
    `error.httpStatus` / `error.details` are declared. This schema is what
    legitimised the deviation — it declared the opposite of `ApiErrorSchema` for
    the same field. FROM `{ code: 404, type: 'ROUTE_NOT_FOUND' }` TO
    `{ code: 'ROUTE_NOT_FOUND', httpStatus: 404 }`.

  **Also aligned, because they are the same wire surface:** `dispatcher-plugin`'s
  `errorResponseBase` (the THROWN-error exit) and its inline 404, and the MCP 405.
  `errorResponseBase` previously discarded a thrown error's `.code` outright — it
  had nowhere to put it — so the two exits of one surface disagreed about what a
  caller would see; they now agree. Every body on this surface is built by one
  helper (`packages/runtime/src/error-envelope.ts`), guarded in both directions by
  `error-envelope.conformance.test.ts`: each branch driven and parsed against the
  schema imported from `packages/spec`, plus a source scan so a new branch cannot
  quietly reintroduce a numeric `code` or a `type`-as-code sibling.

  This deletes the #3687 pin in `http-dispatcher.test.ts`, which asked to be
  deleted rather than updated once the dispatcher was fixed.

- 7302c0b: fix(client): `organizations.invitations.list()` / `listMine()` type `status` from the spec's `InvitationStatus` enum instead of a hand-copied literal (#7781).

  `list()`'s row `status` was hand-written as `'pending' | 'accepted' | 'rejected' | 'canceled'` —
  missing `expired`, ObjectStack's own terminal state driven by `expiresAt`. `listMine()` typed the
  same field as a bare `string`. Both are now `InvitationStatus`, imported from
  `@objectstack/spec/identity` — the same union `sys_invitation.status` binds its select options to
  (#7726) — so a value added to the spec enum reaches the SDK by construction instead of silently
  diverging again.

  Types-only, no wire change: the value already arrived off the wire regardless of what the
  annotation said, so nothing about what `list()` / `listMine()` return at runtime moves. What
  changes is that TypeScript narrowing (a `switch` over `status`, for example) now sees all five
  values, including `expired`.

- d063a96: fix(spec,drivers,formula,client): `like`/`ilike` stop being folded onto `$contains` at the wire (#7536)

  A `like` predicate that arrived over HTTP was rewritten into a substring search
  before any driver saw it, because `AST_OPERATOR_MAP` (`data/filter.zod.ts`)
  carried `'like': '$contains'`. `$contains` LIKE-escapes its comparand and wraps
  it in `%…%`, which breaks a `like` in **both** directions at once. Measured in
  QA run #7463 against showcase on SQLite:

  | filter                          | before                                                                              | now                               |
  | ------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------- |
  | `["name","like","%Industries"]` | `200`, **0 rows** — the `%` bound as a literal percent sign                         | the rows ENDING WITH `Industries` |
  | `["name","like","Industries"]`  | a substring match, **byte-identical to the `$contains` control**                    | an EXACT match                    |
  | `["name","ilike","…"]`          | `400` — `ilike` had no lowering at all, so `isFilterAST()` refused the whole filter | the case-insensitive twin         |

  The second row is the tell: `like` and `$contains` producing the same bytes
  means `like` was not reaching the driver as a pattern at all.

  The file already documented the contract being violated. `canonicalAstOperator`,
  thirty lines below the map entry, carried a hand-written exemption for
  `like`/`ilike` whose comment read: _"they are NOT substring matches at the
  driver: driver-sql passes them to SQL verbatim, so the caller binds the
  wildcards. Folding them onto `contains` would silently wrap the value in `%…%`
  and change what the query means."_ That exemption only ever shaped its own
  output; the lowering the wire path takes had none. A consequence worth naming:
  driver-sql's `like`/`ilike` handling has been unreachable from the wire since
  #5158.

  ## What changed

  **New operators `$like` / `$ilike`** on `StringOperatorSchema` and
  `FieldOperatorsSchema`. The comparand IS the pattern: `%` matches any sequence,
  `_` matches exactly one character, a backslash escapes either, and the pattern
  must cover the WHOLE value — so a pattern with no wildcards is an exact
  comparison, not a substring search. `$like` is case-SENSITIVE (the #4706 Q2 = A
  contract its `$contains` sibling answers); `$ilike` folds ASCII case and nothing
  else (Q1 = A), so `café` does not match `CAFÉ`.

  `AST_OPERATOR_MAP` now lowers `like` → `$like` and `ilike` → `$ilike`. `ilike`
  enters the AST vocabulary for the first time — it previously had no entry, so
  `isFilterAST()` refused it. `canonicalAstOperator`'s hand-written exemption is
  retired: the generic round-trip answers `like`/`ilike` by construction now, so
  the special case is gone along with the reason it existed.

  The pattern language is defined **once**, in the spec, and shared by every face
  that needs it — `hasDanglingLikeEscape`, `likePatternToRegexSource`,
  `matchesLikePattern` and `likePatternToGlobPattern`. Six faces implementing one
  pattern language separately is the `#3948` shape reached through translation
  instead of vocabulary.

  **Which backends answer, and which refuse.** `$like`/`$ilike` are deliberately
  NOT in `FILTER_OPERATORS`, the runtime allowlist several packages derive
  acceptance from — adding a name there before every face has an arm turns a loud
  refusal into a silently DROPPED predicate, which is the widening measured in
  #5701 and ruled on in #3948.

  | face                                                                 | `$like` / `$ilike`                                                                                  |
  | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
  | `driver-sql` (and `driver-sqlite-wasm`, which inherits its compiler) | **answers** — `LIKE` on Postgres/MySQL, `GLOB` on SQLite                                            |
  | `driver-turso`, both transports                                      | **answers** — the remote transport compiles independently, holds to the local one by a parity suite |
  | `driver-memory`, both faces                                          | **answers** — the in-memory double must not 400 for a filter that works in production               |
  | `@objectstack/formula` (`matchesFilterCondition`)                    | **answers** — so a write-side RLS `check` agrees with the read-side SQL                             |
  | `driver-mongodb`, objectql `having`, `service-analytics`             | **refuse**, loudly, in the ADR-0112 `INVALID_FILTER` envelope                                       |

  The refusals are the point rather than a gap: #7536 exists because a `like` was
  silently given `$contains`' meaning, and a face that quietly answers a different
  question is worse than one that refuses. Clearing the remainder means arms on
  those faces in one PR — the #6520 direction.

  **Why SQLite gets `GLOB`.** `$like` is case-exact and SQLite's `LIKE` folds
  ASCII unconditionally, which cannot be switched off per statement
  (`PRAGMA case_sensitive_like` is connection-global). That is #6518's finding,
  and the operator it landed on. Because GLOB speaks a different pattern language
  (`*`/`?`, and `%`/`_` are ordinary characters), the pattern is TRANSLATED rather
  than escaped — including GLOB's own metacharacters, which are ordinary to LIKE:
  an unescaped `*` in a GLOB pattern is the same filter bypass an unescaped `%` is
  under LIKE (#5567).

  **Refused rather than given a meaning:** a pattern ending in a lone unpaired
  backslash. No reading survives every backend — Postgres rejects such a pattern
  outright, GLOB has no escape character at all — so it is refused at the door on
  every face, by one shared test.

  ## ⚠️ Behaviour changes

  1. **`like` now means `LIKE`.** If you were relying on `like` behaving as a
     substring search — the defect — write `contains` instead. A wildcard-free
     `like` is now an exact match.
  2. **`like`/`ilike` on `driver-mongodb`, objectql `having` and analytics now
     return `400 INVALID_FILTER`** where a (wrong) substring answer came back
     before. Write `$contains`/`$icontains` on those backends. `driver-memory` is
     deliberately NOT in that list — it implements the operators, because an
     application whose tests run on the in-memory double and whose production runs
     SQL must not meet a 400 in test for a filter that works in production.
  3. **`@objectstack/client`'s `.contains()`, `.startsWith()` and `.endsWith()`
     emit different operators.** They used to build a `like` tuple by gluing
     wildcards onto the caller's value (`[field, 'like', '%' + value + '%']`),
     which was wrong twice over: the wire folded `like` onto `$contains`, which
     escaped the glued `%` back into a literal, so `.contains('name','Corp')`
     searched for the text `%Corp%` and matched only rows containing percent
     signs. And once `like` reaches the driver as a real pattern, the glue becomes
     the _other_ bug — a `%` or `_` inside the caller's own value would silently
     become a wildcard. They now emit `contains` / `starts_with` / `ends_with`,
     whose comparand is text. `.like()` is unchanged and finally works; `.ilike()`
     is new.

     Note the case semantics this corrects on paper too: `.contains()`'s docblock
     claimed "case-insensitive", but the `$contains` family is case-SENSITIVE by
     contract (#4706 Q2 = A). Use `.ilike()` for a case-insensitive pattern.

- f78dd83: fix(metadata,client): `subscribeMetadata` callbacks receive real `MetadataEvent`s — the producer now fulfils the declared contract (#4602)

  `@objectstack/spec/api`'s `MetadataEvent` declares top-level `id` (uuid,
  required), `metadataType`, `name`, `definition?`, `userId?` — and after
  #4587's convergence it is the **only** declared contract for realtime
  metadata-change events. But the producer (`MetadataManager`) published a raw
  `RealtimeEventPayload` envelope with everything nested under `payload` and no
  `id`/`userId`, while the client SDK force-cast that envelope into the callback
  (`callback(event as any as MetadataEvent)`). Subscribers who wrote
  `event.name` / `event.metadataType` — exactly what the types promised —
  compiled green and read `undefined` at runtime.

  Producer now fulfils the contract:

  - `MetadataManager.register()` / `unregister()` build a true `MetadataEvent`
    (generated uuid `id`, flattened top-level fields, `userId` when the write
    declares an actor) and validate it with `MetadataEventSchema.parse` before
    publishing. The transport envelope is unchanged (`RealtimeEventPayload`,
    with `payload` carrying the complete `MetadataEvent`).
  - A `register()` **overwrite now publishes `metadata.{type}.updated`** instead
    of a second `.created`, mirroring the existing `added`/`changed` watcher
    split. Previously `.updated` was declared with no producer at all.
  - `MetadataEventType` is a closed enum: metadata types outside it (e.g.
    `translation`) have no declared realtime event, so nothing is published for
    them (debug-logged) instead of emitting an event every schema-compliant
    consumer must reject.

  Consumer validates instead of casting:

  - `@objectstack/client`'s `subscribeMetadata` (and therefore
    `@objectstack/client-react`'s metadata hooks, which delegate to it) unwraps
    the envelope and runs `MetadataEventSchema.safeParse` at the boundary. An
    off-contract payload is rejected loudly (handler error, callback never
    invoked) — never coerced or passed through. The `as any as MetadataEvent`
    double-cast is gone.

  New seam: `MetadataWriteOptions.userId` (`@objectstack/spec/contracts`) lets
  write paths that know the acting user carry it into the published event's
  `userId`. Existing callers are unaffected — the field is optional and absence
  means "no human actor".

- 1bb5a56: fix(client): `QueryOptionsV2`'s JSDoc no longer calls itself "the recommended interface" for a deprecated method

  `packages/client/src/index.ts`'s `data.find()` carries `@deprecated Use
data.query() with standard QueryAST parameters instead` (#986: deprecate the
  legacy-parameter entries, promote `data.query(AST)`), but the `QueryOptionsV2`
  interface — one of the two options shapes `find()` accepts — described itself
  as _"the recommended interface for `data.find()` queries"_. A recommended
  vocabulary for a method the same file marks deprecated is a self-contradiction
  in the published type declarations: `dist/index.d.ts` ships both claims to
  every consumer's editor.

  Maintainer ruling on #6795 (2026-08-09, upholding #986): keep the
  `@deprecated` tag — `find` is implemented product direction and both the CLI
  and objectui's data adapter already call `data.query()` — and reword only the
  self-description. `QueryOptionsV2`'s JSDoc now says it is the vocabulary
  `data.find()` still accepts, not a recommendation, and points at
  `data.query()` for new code.

  No behavior change: `QueryOptionsV2`'s fields, `find()`'s normalization, and
  the `@deprecated` tag are all unchanged. JSDoc/`.d.ts` wording only.

- 16adb3c: fix(rest,client)!: reconcile the two REST↔client mismatches the #3587 audit
  ledgered (#3610, #3611)

  **#3610 — `POST /api/v1/packages` publish-vs-install collision.** The REST
  package registrar claimed the bare `POST /packages` for _marketplace publish_
  (`{manifest, metadata}`), while the dispatcher packages domain gives the same
  verb+path _install_ semantics — and REST registers first in the production
  stack (first-match-wins), so every `client.packages.install` call landed on
  the publish handler and 400'd. Marketplace publish moves to
  `POST /api/v1/packages/publish` (breaking for direct callers; a repo-wide and
  objectui-wide sweep found zero). The dispatcher's `POST /packages/:id/publish`
  (ADR-0033 draft publish) is two segments — different shape, no clash. The
  dispatcher already writes both stores on install (`protocol.installPackage`)
  and fully uninstalls on DELETE (`protocol.deletePackage`), so the remaining
  REST GET/GET/DELETE shadows stay — they are compatible.

  **#3611 — UI view dialect split.** `meta.getView` spoke the `?type=` query
  dialect that only the dispatcher `/ui` domain understands; the REST surface
  mounts only the path form `/ui/view/:object/:type`, so the query form 404'd
  wherever REST serves (e.g. project-scoped bases). The client now sends the
  path form both surfaces accept; a URL-pinning test keeps it that way.

  REST route ledger updated: the two `mismatch` rows are resolved (packages
  publish row is `server-only` publisher tooling; the ui row flips to `sdk`).
  The ledger now carries zero mismatches.

- 3d5f726: feat(rest): route audit tranche 2 — the REST surface gets its own ledger +
  conformance guard (#3587, follow-up to #3563)

  The dispatcher tranche closed its 27 gaps and guards them (#3569…#3579), but
  `@objectstack/rest` mounts a second, larger surface the client also reaches —
  89 routes, never audited. `rest-route-ledger.ts` now records a reviewed
  disposition for every one of them (38 sdk, 43 gap, 3 server-only, 3 public,
  2 mismatch), and the guard is real enumeration on both sources: RouteManager
  routes via the `getRoutes()` introspection seam, and the two
  RouteManager-bypassing registrars (`package-routes.ts`,
  `external-datasource-routes.ts`) via captured mock-server registrations — no
  pinned-by-hand list. The client half
  (`rest-route-ledger-coverage.test.ts`) verifies every claimed method exists;
  a 43-gap ratchet is wired into CI. Every guard direction was negative-tested.

  Notable dispositions the audit surfaced: `POST /api/v1/packages` is a
  publish/install shape collision between REST and the dispatcher (REST
  registers first and wins) — ledgered `mismatch`; the REST
  `GET /ui/view/:object/:type` path dialect is unreachable by the SDK's
  query-param dialect — ledgered `mismatch`; `service-storage` /
  `service-i18n` mount a third route surface outside `@objectstack/rest`,
  explicitly out of scope here and tracked under #3587.

  No behavior change — data + tests only, plus a scope-note refresh in the
  runtime ledger pointing at the new REST ledger.

- aca68eb: client: `storage.resumeUpload` exits on an expired session instead of uploading a chunk into it

  `resumeUpload` polls `GET .../upload/chunked/:uploadId/progress` before it sends
  anything, but read only `totalChunks` / `uploadedChunks` off the response and
  discarded `status`. Since #7667 a session past its own `expires_at` is durably
  stamped `expired` and reported as such by that very poll — so a client resuming
  a dead session learned nothing from the response it already had, uploaded a full
  chunk, and discovered the expiry from the 410 `UPLOAD_SESSION_EXPIRED` the chunk
  `PUT` came back with. Correct, but it spent an upload to rediscover something it
  had been told.

  The poll's `status` is now read: `expired` short-circuits before the file is
  read or a single byte leaves, throwing an `Error` carrying
  `code: 'UPLOAD_SESSION_EXPIRED'` and `httpStatus: 410` — deliberately the same
  registered code and status the server answers a chunk `PUT` against that session
  with, plus `details: { uploadId, expiresAt }`. A caller already branching on
  `err.code === 'UPLOAD_SESSION_EXPIRED'` keeps matching; the difference is only
  how early it fires, and that the bytes stay home.

  The guard compares against `'expired'` exactly, so every other declared status
  (`in_progress`, `completing`, `completed`, `failed`) resumes as before, and a
  server or fixture that omits `status` is unaffected.

- 239c3a3: fix(spec)!: the #3963 / #4052 / #4158 / #4196 / #4286 retirements land in protocol **17**, not a protocol 18 that this train cannot produce (#4350)

  Ten tombstone prescriptions told authors a key "was removed in `@objectstack/spec` **18**",
  and — worse — the machine agreed with them: a whole `step18` chain step and two
  `toMajor: 18` conversions were wired for a major the release train does not reach.

  **17 is what ships.** `latest` is 16.1.0 and `rc` is `17.0.0-rc.0` — 17.0.0 has never been
  published. `.changeset/pre.json` records `@objectstack/spec` at initialVersion 16.1.0, and
  changesets computes a pre-mode bump from the last _published_ version: 16.1.0 + `major` =
  **17.0.0**, released as `17.0.0-rc.N`. `PROTOCOL_VERSION` is `'17.0.0'`, and
  `protocol-version.test.ts` pins it to the package major, so it cannot unilaterally become 18
  either. The "18" came from counting up from the in-flight `17.0.0-rc.0` instead of from
  16.1.0.

  **The prose was the smaller half.** `composeMigrationChain(from, to = PROTOCOL_MAJOR)`
  filters `m <= toMajor`, so a step keyed 18 was **unreachable**: `os migrate meta --from 16`
  walked steps 11–17 and silently skipped 18. The same ceiling applies to `composeSpecChanges`,
  so the generated `spec-changes.json`, `docs/protocol-upgrade-guide.md` and the `spec_changes`
  MCP tool — the ADR-0087 D4 primary channel — carried **none** of these seven retirements:
  `query.joins`, `query.windowFunctions` and `BatchOptions.validateOnly` appeared zero times in
  the committed manifest, and the upgrade guide contained no "18" at all. Authors would have hit
  the tombstones with no chain hop to run and no upgrade-guide row to read.

  What changed:

  - `step18` is folded into `step17` — its rationale, both `conversionIds`
    (`stack-api-require-auth-removed`, `flow-node-wait-timeout-keys-removed`) and all six
    semantic migrations move across, and `MIGRATIONS_BY_MAJOR[18]` is gone. Both conversions
    become `toMajor: 17` (`migrations.test.ts` requires a conversion's `toMajor` to equal its
    step's major), and `CONVERSIONS_BY_MAJOR[18]` merges into `[17]`.
  - All 30 hand-written "18" references become "17": the ten tombstone prescriptions
    (`query.zod.ts`, `flow.zod.ts`, `rest-server.zod.ts`, `stack.zod.ts`, `protocol.ts`), the
    `query.test.ts` pin regex that was holding the wrong number in place, the internal comments,
    the `liveness/query.json` + `liveness/README.md` notes, and the seven unconsumed changesets.
  - The seven retirements are written into the v17 release notes and upgrade checklist, where
    they had no entry at all — there is no `v18.mdx` for them to have landed in.

  No behaviour is added or withdrawn: every key retired by #3963, #4052, #4158, #4196 and #4286
  stays retired, on exactly the terms those changesets describe. What changes is that the
  prescription now names the version that will actually carry it, and `os migrate meta` actually
  applies the two stack conversions instead of stepping over them.

- f1a8114: fix(client,service-i18n): ledger the autonomously-mounted service routes, and repair the two i18n calls that reached nothing (#3636)

  Tranche 3 of the #3563 route audit — the last un-audited server surface. The
  dispatcher ledger (#3563) and the REST ledger (#3587) each stop at their own
  package boundary, and two services mount routes outside both: they reach for
  the `http-server` service and register straight on `IHttpServer`, so neither
  `RouteManager` nor `RestServer.getRoutes()` has ever seen them. That left the
  SDK's entire storage surface, plus all of i18n, in the pre-#3563 posture:
  expressed, working, guarded by nothing.

  **Ledgers + guards.** `storage-route-ledger.ts` (10 routes) and
  `i18n-route-ledger.ts` (3) sit next to the registrars that mount them, each
  enumerated for real — the registrar runs against a capturing mock
  `IHttpServer` and its registration calls _are_ the route set, so a new route
  lands with a reviewed disposition or fails CI. The client half is
  `packages/client/src/service-route-ledger-coverage.test.ts`; ledgers cross the
  boundary as relative source imports, never a service→client package edge.

  **Two wire-level 404s fixed.** `i18n.getTranslations` sent
  `/i18n/translations?locale=xx` and `i18n.getFieldLabels` sent
  `/i18n/labels/:object?locale=xx`, while every serving surface — service-i18n's
  mounts, the dispatcher's HTTP mounts, and the `plugin-rest-api.zod.ts`
  contract — mounts only the path form. Neither call could ever be answered.
  Both had carried a green `sdk` row in the dispatcher ledger since tranche 1,
  because that guard asks whether the client _method_ exists, not whether it
  speaks a URL anything mounts. The client now sends the path dialect, the same
  resolution #3611 gave `meta.getView`, and a new suite drives the real client
  at a real router so a revert cannot pass quietly.

  **One response-shape fix.** service-i18n's success bodies omitted the
  `success` flag that `ObjectStackClient.unwrapResponse` keys on, so the SDK
  returned the raw `{ data: … }` wrapper against that provider while returning
  the declared unwrapped shape against the dispatcher — one method, two shapes,
  decided by which plugin mounted the route. Its three handlers now emit the
  `{ success: true, data }` envelope the `i18n` route group declares. `data` did
  not move, so direct body readers are unaffected.

  Storage audited clean: 7 routes SDK-expressed, 3 reviewed `server-only` (the
  browser capability URL objectql stamps into file-field payloads, and the two
  local-driver loopbacks). The chunked-upload family, flagged for triage, turned
  out fully expressed. Both ledgers ratchet `gap` and `mismatch` at zero.

  Filed, not fixed: `GET {base}/_local/file/:key` is built by three call sites
  and mounted by none (#3641); the cross-surface URL conformance guard that would
  have caught all of the above mechanically is the capstone (#3642).

- 48d5a1c: Route ledger + conformance guard for the dispatcher↔client surface (#3563)

  #3528's root-cause class — a route that exists and works while
  `@objectstack/client` has no way to express it — now has an inventory and a
  ratchet. `route-ledger.ts` records the audited disposition of every dispatcher
  route (sdk / gap / server-only / public / dynamic / mismatch);
  The guard is split along the package boundary (a runtime→client edge is a
  build cycle): runtime's `route-ledger.conformance.test.ts` fails when a
  dispatcher domain lands with no ledger entry and ratchets the audited gap
  count (27 at PR-1); client's `route-ledger-coverage.test.ts` fails when a
  ledger entry claims a client method that doesn't exist. Findings and follow-up slicing live
  in `docs/audits/2026-07-dispatcher-client-route-coverage.md`. No runtime
  behavior change.

- 6633337: fix(service-storage): emit the declared success envelope on all eight routes (#3689)

  #3675 moved the **error** bodies of the autonomously-mounted `/api/v1/storage/*`
  routes into the declared `{ success: false, error: { code, message } }`
  envelope and deliberately stopped there: unlike the errors, the success bodies
  were not an additive fix. They were three shapes, none of them carrying the
  `success` flag `BaseResponseSchema` declares and
  `ObjectStackClient.unwrapResponse` keys on —

  | Route(s)                                                                                                                     | Was                 | Now                                |
  | ---------------------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------- |
  | the six upload routes (`/upload/presigned`, `/upload/complete`, `/upload/chunked`, `…/chunk/:i`, `…/complete`, `…/progress`) | `{ data: {…} }`     | `{ success: true, data: {…} }`     |
  | `GET /files/:fileId/url`                                                                                                     | `{ url }`           | `{ success: true, data: { url } }` |
  | `PUT /_local/raw/:token`                                                                                                     | `{ ok: true, key }` | `{ success: true, data: { key } }` |

  — while `storage.zod.ts` declared every one of them as
  `BaseResponseSchema.extend({ data })`, and `PresignedUrlResponse` and friends
  are `z.infer`red from those schemas and published as the SDK's return types.
  The declaration said `success: boolean`; the wire said nothing. It broke
  nothing only because the storage SDK methods returned `res.json()` raw —
  `any`, so TypeScript could not see the gap and nothing relied on the
  declaration. That is the posture i18n was in before #3636, right up until
  something did rely on it.

  **The payload moved on two routes, and that is the breaking part.** A direct
  HTTP caller reading `body.url` from `GET /files/:fileId/url` must now read
  `body.data.url`; one reading `body.ok`/`body.key` from the local adapter's
  `PUT /_local/raw/:token` loopback must read `body.success`/`body.data.key`.
  `ok` is dropped rather than kept beside `success` — it was a second, private
  word for the same thing. The six upload routes are additive: callers already
  destructure `.data`, and a new sibling key changes nothing.

  Every in-repo consumer was fixed first, so the two repos are not coupled by
  merge order:

  - `client.storage.getDownloadUrl()` now reads through `unwrapResponse`, the
    SDK's one standard envelope seam — which strips the envelope when present
    and returns the body untouched when not, so a client either side of this
    server change resolves the same URL. The other storage methods hand back the
    whole envelope by design and were already correct.
  - The console's two attachment openers (`RecordAttachmentsPanel`,
    `ApprovalsInboxPage`) already read `body?.url ?? body?.data?.url`; objectui
    gains tests pinning that tolerance as deliberate.

  Two schemas that were missing are now declared — `FileDownloadUrlResponse` and
  `RawUploadResponse` — and `getDownloadUrl` joins `StorageApiContracts`, which
  it had never been in. That absence is how its shape drifted outside the
  envelope unnoticed. The two `_local/raw/:token` routes stay out of the
  registry on purpose: they are the local adapter's own presign loopback,
  ledgered `server-only` and addressed as an opaque signed URL rather than as an
  API.

  `success-envelope.conformance.test.ts` holds the new shape in place the way
  `error-envelope.conformance.test.ts` holds the error one: every route is
  driven and its body parsed against the **declared schema** it answers to — not
  a restatement — the retired shapes are asserted dead, and the module source is
  scanned so a new route cannot bypass the `sendOk` helper. As with #3675, the
  route ledgers cannot catch this class of drift: they audit which routes exist
  and whether the SDK can address them, not what comes back.

- 7309c81: test(runtime,client,metadata): back the remaining suites with in-memory SQLite instead of the mingo driver (#4065)

  Ten test files used `InMemoryDriver` as a convenience backing store — somewhere
  for rows to go while the suite proved something else (REST routing, datasource
  auto-connect, the batch `$ref` contract, metadata history). They now run on
  `SqliteWasmDriver` at `:memory:`, the same engine `@objectstack/verify`'s
  `bootStack` already gives the dogfood gate: pure JS (no native build, CI-safe on
  any runner) and real SQL semantics.

  The point is fidelity, not tidiness. Production runs SQL, and mingo differs from
  it in ways that let a suite pass while the behaviour it stands for is broken.
  Every failure this migration produced was a fixture defect the memory driver had
  been absorbing:

  - **Tables were never created.** `driver.create()` on the memory driver is a
    bare `table.push()` onto an auto-vivified array, so an object registered
    _after_ `kernel.bootstrap()` — which misses the boot-time schema sync — looked
    fine. On SQL the first write fails with `no such table`, which the REST error
    mapper turns into a **404 `OBJECT_NOT_FOUND`**: a routing-shaped symptom for a
    DDL-shaped cause. Four suites needed an explicit `syncObjectSchema`.
  - **A missing object declaration read as working.** `notifications.hono.integration`
    writes `sys_notification`, which `MessagingServicePlugin` does not declare —
    it is a platform object, and that lean kernel never booted `platform-objects`.
    Auto-vivification hid the omission entirely. The suite now registers the real
    `SysNotification` rather than a hand-copied stand-in, so there is still exactly
    one schema for it (Prime Directive #12).
  - **`connect()` was optional.** The memory driver needs none; a SQL driver does.

  What deliberately did NOT move: `read-coercion-conformance` keeps its two-driver
  matrix (proving a stored value reads back as its declared type on _both_ engines
  is the entire point of that gate), and the suites whose subject IS the memory
  driver or its wiring — `standalone-stack` (`memory://` scheme),
  `sqlite-driver-fallback` (the dev step-down), the CLI's driver-label tests, and
  driver-memory's own suite.

  `datasource-autoconnect` is in that second group as of #4083, which landed a
  regression test there for exactly the memory-pool property this PR originally
  proposed to migrate away from. Moving that file to SQLite would have left the
  new test passing vacuously — a wasm-SQLite pool never writes `.objectstack/` at
  all — so it stays on the memory driver and keeps guarding what it was written
  to guard.

  No new coverage is claimed here: each suite asserts exactly what it asserted
  before, against a more faithful store.

- aac90a5: feat(spec,runtime,metadata-protocol,client)!: one closed capability vocabulary — every discovery producer emits every key (#5672)

  `#4828` renamed the runtime dispatcher's top-level `features` map to the
  canonical `capabilities`, which collapsed the _spelling_ split between the two
  discovery producers. It did not touch the deeper one: the two went on filling
  **disjoint key sets**.

  | producer                                                                             | keys it filled                                                                        |
  | :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
  | `getDiscovery()` — `@objectstack/metadata-protocol`, upstream of REST `/discovery`   | `comments` `automation` `cron` `search` `export` `chunkedUpload` `transactionalBatch` |
  | `getDiscoveryInfo()` — `@objectstack/runtime` dispatcher, `/.well-known/objectstack` | `search` `websockets` `files` `analytics` `ai` `notifications` `i18n`                 |

  Only `search` overlapped. `DiscoverySchema.capabilities` was an open
  `z.record`, so both shapes parsed clean and no gate could see the split — while
  `packages/client`'s `capabilities` getter **asserted** the result was a
  `WellKnownCapabilities`. Against a dispatcher-served host
  `client.capabilities.transactionalBatch` was therefore statically `boolean` and
  actually `undefined`, as were `comments`, `cron`, `export` and `chunkedUpload`.

  Per the maintainer's 2026-08-06 ruling, the vocabulary is now closed and
  mandatory.

  **What a consumer sees.** Before: which capability flags exist depended on
  which kind of host answered, and a flag you were typed to receive could simply
  be missing. After: every discovery response carries **every** flag, always a
  boolean. A capability the host does not deliver is `enabled: false` — never an
  absent key — so a client can read a flag without knowing whether it reached a
  dispatcher, the REST endpoint, or anything else. `client.capabilities` no longer
  asserts its own return type: it enumerates the spec's key list, so the type is
  true by construction, and it reads a key an older server omits as `false`
  (fail-closed, matching the wire rule).

  **`@objectstack/spec`.** `WellKnownCapabilitiesSchema` becomes the one
  vocabulary and gains the six flags that were previously the dispatcher's alone
  (`websockets`, `files`, `analytics`, `ai`, `notifications`, `i18n`) — all six
  were already real answers on the wire, so this declares them rather than
  inventing them. `DiscoverySchema.capabilities` changes from an optional open
  record to a **required closed object** derived from that vocabulary, one entry
  per key. New exports: `WELL_KNOWN_CAPABILITY_KEYS` (the key list, derived from
  the schema so nothing can hand-list a fourth dialect) and
  `CapabilityDescriptorSchema` / `CapabilityDescriptor` (the `enabled` +
  optional `features` / `description` entry shape, previously inline).

  Required, not optional, is the `scoping` precedent read the other way round:
  `scoping` is optional because only one producer can honestly answer it, whereas
  every producer can answer `capabilities` — and an optional block would leave a
  consumer back at `undefined` for every flag.

  **Producers.** Each answers all thirteen keys from its own facts, with the basis
  recorded per key in the code. The dispatcher now measures `comments` off the
  `sys_comment` object in the registry it already resolves for its `/data` domain,
  and `automation` / `cron` / `export` / `chunkedUpload` off the same service
  predicates that gate its route advertisements. Its one honest `false` is
  `transactionalBatch`: the atomic cross-object `/batch` route is mounted by
  `@objectstack/rest`, and this dispatcher has no batch branch at all, so claiming
  the runtime's `transaction()` here would advertise an endpoint the host does not
  serve. `getDiscovery()` answers the six new flags off the service registry it
  already reads, gated on serveability so a self-declared stub does not advertise
  a capability it cannot back.

  **Gates.** The three `discovery-schema-conformance.test.ts` suites built by
  `#5682` and extended to `routes` by `#5743` gain a fullness criterion — every
  vocabulary key present, every `enabled` a real boolean, no key outside the
  vocabulary — with the allowance derived from the schema rather than written out.

  **Upgrading.** A producer or fixture that builds a `DiscoverySchema`-shaped
  document must now include a complete `capabilities` block; build it from
  `WELL_KNOWN_CAPABILITY_KEYS` rather than by hand. Consumers need no change:
  they receive strictly more keys than before, and any flag they already read
  keeps its meaning. The lenient wire wrapper `GetDiscoveryResponseSchema` still
  allows the block to be absent, so a response from an older server still parses.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6a67d7a]
- Updated dependencies [333a374]
- Updated dependencies [9fe9c1d]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [de70b42]
- Updated dependencies [9b6fe7c]
- Updated dependencies [fb3d99b]
- Updated dependencies [1986594]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [cdfbee2]
- Updated dependencies [ad4af62]
- Updated dependencies [debe2f6]
- Updated dependencies [d44dbfa]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [ad047d2]
- Updated dependencies [8c711fb]
- Updated dependencies [f1cc3a3]
- Updated dependencies [09e4547]
- Updated dependencies [97b0798]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [2826d1e]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [5a84d41]
- Updated dependencies [84e7be9]
- Updated dependencies [91f4c78]
- Updated dependencies [ddc2527]
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [a98085f]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [8d895ff]
- Updated dependencies [86f7a20]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [f6472d7]
- Updated dependencies [57a3bb3]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [ac37fc6]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [2e836de]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [12a19a8]
- Updated dependencies [5b843fb]
- Updated dependencies [62b6a2f]
- Updated dependencies [7e5af5c]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [e8f8f6c]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [36030ff]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [7c7e246]
- Updated dependencies [2ef1807]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [217e2e6]
- Updated dependencies [2672f85]
- Updated dependencies [20bc357]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [9ea2bc5]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [d4df105]
- Updated dependencies [4615a18]
- Updated dependencies [f505689]
- Updated dependencies [d9fa683]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [77be690]
- Updated dependencies [4ed7ed4]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [881a3cc]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [b49ccfd]
- Updated dependencies [5b89711]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [168f60f]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [474f131]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [e8d0c21]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [d9971d3]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [45dc446]
- Updated dependencies [0e96e46]
- Updated dependencies [c1d44f7]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [c3f4916]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [e18a162]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [36d90fc]
- Updated dependencies [7777e8f]
- Updated dependencies [9b86cf6]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
- Updated dependencies [cf7c694]
- Updated dependencies [ddd0f06]
- Updated dependencies [d77d1b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [5b79a34]
- Updated dependencies [502564d]
- Updated dependencies [603cab8]
- Updated dependencies [c757854]
- Updated dependencies [471839d]
- Updated dependencies [507b92a]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [594508e]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [0045682]
- Updated dependencies [7309c81]
- Updated dependencies [2f59da0]
- Updated dependencies [d56012f]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [2a6c279]
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [c5adfe1]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [643b7c7]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [7ce02eb]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [61ea810]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [cb43296]
- Updated dependencies [b61afc1]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [0fc6219]
- Updated dependencies [061406d]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [4cc4fb7]
- Updated dependencies [97b6658]
- Updated dependencies [28d1eb7]
- Updated dependencies [06770c0]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [27358d5]
- Updated dependencies [1c3da1f]
- Updated dependencies [c1f344b]
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [59b85c0]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [78f0be8]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [35f7fb4]
- Updated dependencies [0410522]
- Updated dependencies [63b33e6]
- Updated dependencies [f163028]
- Updated dependencies [814db6d]
- Updated dependencies [a5302c7]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [32ff033]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [5ac93d4]
- Updated dependencies [695cfbd]
- Updated dependencies [0e043d8]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [8dd98bf]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [dadd1ad]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [cc3555e]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [89d7b35]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4ac12ef]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [c6a4eeb]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [0c302a7]
- Updated dependencies [b88f5e8]
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [251e888]
- Updated dependencies [07f1822]
- Updated dependencies [e336549]
- Updated dependencies [3bb9340]
- Updated dependencies [1e604c4]
- Updated dependencies [04fab5e]
- Updated dependencies [183b4c4]
- Updated dependencies [7f713b6]
- Updated dependencies [d40f43a]
- Updated dependencies [2fdb36e]
- Updated dependencies [6f23667]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
- Updated dependencies [5278e11]
- Updated dependencies [c5eef1d]
- Updated dependencies [e5e7ee0]
- Updated dependencies [23dba62]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [c960170]
- Updated dependencies [19365b7]
- Updated dependencies [ba98e26]
- Updated dependencies [b7ed26d]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [9d4dfc4]
- Updated dependencies [1059965]
- Updated dependencies [def5919]
- Updated dependencies [ee264b2]
- Updated dependencies [60b672e]
- Updated dependencies [6b441a8]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [fc5f536]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [b45c71e]
- Updated dependencies [f8cfbb4]
- Updated dependencies [6e6c872]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [ecc9110]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [8b50cb3]
- Updated dependencies [a0fdc56]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
- Updated dependencies [d88f3e9]
- Updated dependencies [ad5fe25]
- Updated dependencies [c183a12]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [ea90179]
- Updated dependencies [1818998]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [8064b07]
- Updated dependencies [09ee21c]
- Updated dependencies [4a56dbd]
- Updated dependencies [289d04a]
- Updated dependencies [f549a0d]
- Updated dependencies [48fbacb]
- Updated dependencies [06df4fa]
- Updated dependencies [3fc2e48]
- Updated dependencies [c9b809f]
- Updated dependencies [e8f435c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [69f1dfd]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [a1dd1e4]
- Updated dependencies [dadb43f]
- Updated dependencies [3556b67]
  - @objectstack/spec@17.0.0
  - @objectstack/core@17.0.0

## 17.0.0-rc.6

### Major Changes

- 90bbf25: refactor(spec,client)!: retire the `cursor` half of `GET /api/v1/notifications` and stop declaring a `limit` default nothing applied (#6361, ADR-0049)

  `GET /api/v1/notifications` declared `cursor` on **both** halves of its contract
  and honoured it on neither. The dispatcher domain reads `read` / `type` / `limit`
  and nothing else, and no emit site has ever written the response key — so a
  caller paginating by the published contract re-read the first window forever,
  with no error and no 400. Measured over a real boot with 60 unread before the
  removal: `page2 === page1`, and **both pages parsed green** against the response
  schema, which is why no conformance gate could see it.

  It was worse than inert, because it had a shipped **producer**: the SDK appended
  `cursor` to the query string, so the dead parameter was reachable from ordinary
  typed code. That is `data.query.cursor` (#4286, `query-cursor-retired`) one layer
  up, with the same verdict for the same reason — down to deleting the SDK
  producer alongside the key.

  Ruled jointly with #6363 (maintainer ruling 2026-08-07, Option A): one
  capability's two halves are never half-deleted. #6363 made its declaration
  **true** (`unreadCount` really is the total); this one removes a declaration
  there was no implementation to make true **about**. Opposite repairs, one rule.

  ### Migration: FROM → TO

  | FROM                                            | TO                                                                        |
  | :---------------------------------------------- | :------------------------------------------------------------------------ |
  | `client.notifications.list({ cursor })`         | `client.notifications.list({ limit })` — ask for a bigger window          |
  | reading `response.cursor`                       | nothing; it was never emitted, so it always read `undefined`              |
  | relying on the declared `limit` default of `20` | send `limit: 20` explicitly, or omit `limit` and take the server's window |

  **One-line fix:** delete the `cursor` argument. This route is **not paginated** —
  it answers the newest `limit` notifications and stops, so a larger `limit` is the
  only way to see further back. There is no continuation token to carry over, and
  nothing ever minted one, so no caller holds a value that needs migrating.

  `cursor` is **tombstoned rather than deleted** on both schemas: neither is
  `.strict()`, so a bare deletion would have made Zod silently strip whatever a
  caller kept sending — a clean parse and a parameter that never takes effect,
  which is this very defect re-created one layer down (#3733, ADR-0104). Writing
  it is now a `tsc` error (TS2353) and a parse-time rejection carrying the fix.

  ### `limit`: the default is dropped, not re-spelled

  The ruling allowed either declaring the real server default (50) or dropping it
  and describing the window as server-decided. The **second** is taken, because the
  fiction was the _mechanism_ and not the number: nothing parses this query string
  through the schema (#3899 wired the route catalog's `requestSchema` to the real
  entry for **bodies** only), so `.default(20)` never stamped anything onto
  anything. Re-spelling it `50` would have kept a declaration that does not execute
  and merely made it coincide with the implementation until someone moved the
  clamp. `limit` is now plainly `.optional()`, with the server's behaviour
  described as the server's: the platform inbox answers **50** and clamps any
  requested value into **1..200**.

  No `.int()`, `.positive()` or `.max(200)` constraint is declared either — the
  service _clamps_ an out-of-range limit rather than refusing it, and declaring a
  rejection the wire does not perform is the same declared-not-enforced defect
  mirrored.

  ### Behaviour on the wire is UNCHANGED

  Deliberately, and worth stating because a removal invites the opposite
  assumption: a request still carrying `?cursor=` is **ignored, not refused**. The
  route reads three named query keys and validates no query against a schema, so an
  unknown key never produced a 400 and does not start now. A caller that omitted
  `limit` receives the same 50 rows it always received. What changed is the
  contract, which stopped promising what the wire never delivered. `unreadCount` is
  #6363's landed business and is untouched.

  <!-- adr-0087: registered notification-list-cursor-retired -->

- f549a0d: refactor(spec,client)!: retire `ViewProtocol`'s five viewId-addressed methods and their ten schemas (#6239)

  `listViews`, `getView`, `createView`, `updateView` and `deleteView` — the
  `ViewProtocol` interface and `ListViews`/`GetView`/`CreateView`/`UpdateView`/`DeleteView`
  Request+Response schemas in `api/protocol.zod.ts` — are REMOVED under ADR-0049
  enforce-or-remove (maintainer ruling 2026-08-07). `@objectstack/client` drops the
  five response types it re-exported.

  Measured on `origin/main` immediately before the removal, the surface had none of
  the three things a protocol method needs:

  - **no implementation** — `packages/metadata-protocol/src/protocol.ts` declares no
    `listViews`/`getView`/`createView`/`updateView`/`deleteView`; its only view
    resolver is `getUiView`;
  - **no route** — `packages/rest/src/rest-server.ts` never mentions `viewId`, so
    nothing viewId-addressed was reachable over HTTP at all;
  - **no caller** — the only `ViewProtocol` mention outside its own file was
    `content/docs/kernel/services-checklist.mdx`, which already recorded the five as
    declared-and-unrouted.

  FROM → TO — both replacements are surfaces that were always the live ones:

  | removed                                                                                   | use instead                                                                                                                                                |
  | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `listViews` / `getView` / `createView` / `updateView` / `deleteView` (+ their 10 schemas) | the generic metadata methods with `type: 'view'` — `getMetaItem` / `getMetaItems` / `saveMetaItem` / `deleteMetaItem`, served at `/api/v1/meta/view/:name` |
  | `GetViewResponse` as "the shape of the resolved view"                                     | `GetUiViewResponse` — `getUiView`, served at `GET /api/v1/ui/view/:object/:type`                                                                           |

  **The fix:** delete the import and address views by NAME through the metadata API
  (`view` is a metadata type), or by object+type through `getUiView`. Nothing
  addressed a view by `viewId` before this change either; that is the finding.

  **Why a removal rather than a note.** The declared surface is name-identical and
  semantics-adjacent to a real one, which makes it an attractive nuisance in every
  grep — and it has already mis-directed a decision: **#5948's issue body AND its
  2026-08-07 maintainer ruling both read `GetViewResponseSchema` (zero
  implementations) as the contract of `GET /ui/view/:object/:type`**, whose declared
  response is `GetUiViewResponseSchema`, 250 lines up and one word different. That
  ruling's reasoning happened to survive the mix-up; this removal stops relying on
  that luck.

  The retirement kit — route 3: **no tombstone and no D2 conversion** (none of the ten
  was a key on an authorable shape, and nothing parsed them, so there is no source or
  `sys_metadata` row to rewrite). `RETIRED_DEFS_BY_MAJOR[17]` (10 defs) plus the D3
  `SemanticMigration` `view-management-protocol-retired` are the declaration; the
  generated baselines and reference docs lose their entries in the same change.

  If "read and write ONE view by id" becomes a real requirement, it returns
  implementation-first.

  <!-- adr-0087: registered view-management-protocol-retired -->

### Patch Changes

- ec3dfd7: fix(client): `data.find({ limit })` reached the server as an empty query, and `QueryOptionsV2.expand` reached it as nothing at all (#6322)

  `data.find()` accepts two vocabularies — the canonical `QueryOptionsV2`
  (`where` / `fields` / `orderBy` / `limit` / `offset` / `expand`) and the legacy
  `QueryOptions` (`filter` / `select` / `sort` / `top` / `skip`) — and picked the
  branch with a hand-written condition that named four keys:
  `'where' in options || 'fields' in options || 'orderBy' in options || 'offset' in options`.
  That condition was a second, independent statement of what `QueryOptionsV2`
  declares, and it had fallen behind the interface twice.

  **`limit` was missing from it.** `client.data.find('task', { limit: 20 })` — a
  canonical key as the only key, and the most natural spelling of "first 20" —
  was not recognised as canonical, fell to the legacy branch, and that branch
  reads only `top` / `skip` / `sort` / `select` / `filter` / `filters` /
  `aggregations` / `groupBy`. Nothing there reads `limit`, so the value was
  dropped between the call and the wire: the request went out with an **empty
  query string**, the caller got the server's default page size, HTTP 200, no
  warning. Its pagination twin `{ offset: 5 }` worked correctly, because `offset`
  happened to be one of the four listed keys — one interface, two pagination
  keys, opposite behaviour.

  **`expand` was missing too, and had no mapping either.** It is declared on
  `QueryOptionsV2`, documented as the replacement for a legacy `populate` that
  `QueryOptions` never had, and was carried by neither branch — not one character
  of it reached the wire, on either of the two `find` implementations.

  **What changed.** The branch predicate is now derived from the interface rather
  than restated beside it: the canonical-only key set is
  `Exclude<keyof QueryOptionsV2, keyof QueryOptions>`, held as a
  `Record<…, true>` that TypeScript rejects when a key is missing or extra. A key
  added to `QueryOptionsV2` from now on is a compile error until it is listed, so
  the next canonical key is covered on the day it is declared. Appending `limit`
  to the old list would have been the third round of the same mistake.

  `expand` now maps onto the spelling the server actually accepts:
  `?expand=<comma-separated relation names>`, which
  `HttpFindQueryParamsSchema` declares for the GET list route and the protocol
  normalizer splits on commas before folding each name into the engine's expand
  map. The `Record` form contributes its keys — the same relation names the
  server derives from the comma list. A **nested** per-relation query inside
  `expand` has no spelling on a GET, so it is now refused with an error naming
  the relation and the keys it could not carry, rather than trimmed away
  silently; `data.query()` carries a QueryAST body and is where nested expand
  detail belongs.

  Both `find` implementations — `ObjectStackClient.data.find` and
  `ScopedProjectClient.data.find`, which were byte-identical copies of the same
  defect — read the one shared predicate and the one shared `expand` mapping.

  No change to the five paired keys: canonical and legacy spellings of the same
  query still produce byte-identical transport parameters, and that parity is now
  pinned by a test table both implementations are driven through.

- 466c503: fix(client): `data.find()` emits `top`/`skip` on presence, so `limit: 0` reaches the server (#6485)

  Both `find` implementations — `ObjectStackClient.data.find` and its
  byte-identical `ScopedProjectClient.data.find` copy — emitted the two pagination
  transport params on **truthiness**:

  ```ts
  if (normalizedOptions.top)
    queryParams.set("top", normalizedOptions.top.toString());
  if (normalizedOptions.skip)
    queryParams.set("skip", normalizedOptions.skip.toString());
  ```

  while the canonical normalizer ten lines above already tested **presence**
  (`if (v2.limit != null) normalizedOptions.top = v2.limit`). So `0` survived the
  normalizer and was then discarded by the emitter. Both now test presence, in
  both copies.

  **What changes on the wire, and why that is the fix rather than a preference.**
  `find('task', { limit: 0 })` — and equally `{ top: 0 }` — used to reach the
  server with **no `top` param at all**. The GET list route has no default page
  size, so an absent `top` returns the _entire_ match set: the caller who asked
  for no records received every record, under HTTP 200 with no warning.

  The direction was measured before the change rather than assumed, because a
  client fix is only worth having if the server honours what it sends:

  | layer                                                                                                               | `top=0`                                                                                                                                                         |
  | :------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | REST list route → `ObjectStackProtocolImplementation.findData`                                                      | not rejected, not ignored — folds `top` into `limit`, coerces `Number('0')`, forwards `{ limit: 0 }` to the engine; envelope reports `total: 0, hasMore: false` |
  | `SqlDriver.find` (the driver behind the default file-backed SQLite datasource, and every Postgres/MySQL deployment) | paginates on presence — `LIMIT 0`, **zero rows**                                                                                                                |
  | `TursoRemoteTransport`                                                                                              | presence — `LIMIT ?` bound to `0`, zero rows                                                                                                                    |

  So `limit: 0` now means "return no records" end to end, which is what the
  canonical branch already implied.

  **`offset: 0` / `skip: 0` were dropped too, and that half is a consistency
  change with no behavioural consequence** — `skip=0` is already the server's
  default, so the request means the same thing whether the param is sent or not.
  They are aligned because one emitter must not hold two rules for one pair, not
  because a wrong answer was being returned.

  Callers passing a non-zero `limit`/`top`/`offset`/`skip`, or omitting them
  entirely, are unaffected — the emitted query string is byte-identical.

- b3363e9: feat(spec,client): declare the publish door's response — `PublishMetaItemResponseSchema` (#7294)

  `POST /api/v1/meta/:type/:name/publish` has been served since long before this
  change, and had no contract behind it: the string `PublishMetaItem` appeared
  nowhere under `packages/spec/src/`, and the endpoint was absent from
  `plugin-rest-api.zod.ts`'s metadata table. So `version` on the publish response
  sat in exactly the state `version` on the _save_ response sat in before #5745 —
  the ADR-0008 optimistic-concurrency token, the value a caller echoes back as
  `If-Match` to get a 409 instead of a lost update, riding a public wire surface
  with nothing declaring it. `PublishMetaItemResponse` could not be named at the
  type level either, which is why `client.metadata.publishItem()` resolved to
  `any`.

  This carries the #5745 "declared = returned" discipline one door over, with the
  same three artifacts the save door has:

  - **`PublishMetaItemResponseSchema`** declares the FULL measured body —
    `success` / `version` / `seq` required, `message` and the three conditional
    side-effect receipts (`seedApplied` / `materializeApplied` /
    `projectionApplied`) optional. Optionality is measured, not assumed: the sole
    producer's single response literal always sets the first three, and attaches
    each receipt only when the matching side effect ran, so an absent receipt
    means "that side effect did not run", never "it failed".
  - **The endpoint declaration**, so the catalog names the route it serves and
    points at the schema. No `requestSchema`: the body's only read key is
    `message`, taken only when already a string, so the route cannot 400 a
    malformed body and declaring one would advertise a gate that does not run.
  - **A producer-side conformance gate**
    (`publish-meta-response-conformance.test.ts`), driving a real
    `publishMetaItem` against a real ObjectQL engine through the schema across
    the plain shape and every receipt path. A field added to the response, or
    dropped from the schema, now turns that red instead of silently vanishing at
    parse.

  `client.metadata.publishItem()` is typed `Promise<PublishMetaItemResponse>` and
  the type is re-exported, matching `saveItem` / `SaveMetaItemResponse`.

  Also fixes a declared-≠-returned gap one layer down: `publishMetaItem`'s own
  `Promise<...>` annotation omitted `projectionApplied` while the implementation
  assigned it, so the method's type denied a key its callers were receiving.

  No behavior change — nothing about the response body moved. This declares what
  was already on the wire.

- 11066f6: feat(spec,metadata-protocol,rest,client): the direct-mount surfaces (`packages`, `datasources/:name/external/*`) become discoverable, and the SDK follows the advertised base (#6633)

  The rest surface's `/discovery` never advertised `routes.packages` — routes
  mounted but not advertised, the unstated half of ADR-0076 D12 — so the SDK's
  `packages.*` always fell back to the hard-coded `/api/v1/packages`; and the
  SDK's `datasources.external.*` had no discovery mechanism at all, hard-coding
  `/api/v1/datasources/...` in each of its five methods. On any deployment with a
  non-default API base, both families built wrong URLs (measured in #6633).
  Maintainer ruling 2026-08-08 (route B, prerequisite for #6306):

  - **spec** (minor, additive): `ApiRoutesSchema` declares a `datasources` key —
    the base of the federation-admin family. Optional like `mcp`: absent = not
    mounted.
  - **metadata-protocol** (minor, additive): `getDiscovery()` advertises
    `routes.packages: '/api/v1/packages'` iff the `package` service is
    registered (`serviceToRouteKey` gains the mapping; the route flows through a
    non-slot table because `package` is not a `CoreServiceName`). `datasources`
    is deliberately NOT advertised by this builder — the mount belongs to the
    REST host it cannot see (same disposition as `mcp`).
  - **rest** (minor): `/discovery` advertises `routes.packages` and
    `routes.datasources` as projections of the RECORDED direct mounts (#5822) —
    advertisement and mounting derive from one fact, so #6306's later mount-base
    move carries the advertisement along by construction. Not mounted ⇒ not
    advertised. An end-to-end parity pin (`discovery-advertised-direct-mounts.
parity.test.ts`) drives the composed surface and goes red on any change that
    moves only one side.
  - **client** (patch, behavior fix): the five `datasources.external.*` methods
    derive their base via `getRoute('datasources')` — connected clients follow
    the advertised base; unconnected clients (or servers that advertise no
    `datasources` key) keep building byte-identical `/api/v1/...` URLs.

  No key is removed and no wire shape changes for existing deployments: servers
  gain two advertised keys, and the SDK changes URLs only when a server
  advertises the new keys with a non-default base.

- 916af17: feat(spec,rest,client): the email surface becomes discoverable and the SDK follows the advertised base; the scoped client derives its prefix from discovery (#6714)

  `@objectstack/client` 的 `email.send` 硬编码 `${baseUrl}/api/v1/email/send`,而服务端
  `registerEmailEndpoints` 挂在 `getApiBasePath()` 下、**已经跟随 `apiPath`** —— 设了
  `apiPath` 的部署上这是**现活 404**,不是潜伏项。实测(`apiPath: '/backend/api/v9'`
  启动,录制挂载表):email 面只有 `POST /backend/api/v9/email/send` 一条,
  `POST /api/v1/email/send` 在表中**不存在**。`ScopedProjectClient.scope()` 同样硬编码
  `/api/v1/environments/...`,scoped 面全部 `meta` / `data` / `batch` / `packages` /
  `automation` URL 由它拼出;同一启动下 83 条 scoped 路由全在
  `/backend/api/v9/environments/:environmentId/...`,`/api/v1/environments/` 前缀零挂载。

  按维护者裁定(2026-08-08)复刻 #6633 / PR #6712 的四车道模式:

  - **spec**(minor,纯增量):`ApiRoutesSchema` 声明 `email` 键 —— `POST {email}/send`
    的挂载 base。`optional` 同 `datasources`:缺席 = 未挂载。
  - **rest**(minor):`/discovery` 把 `routes.email` 作为**已录制挂载**的投影通告
    (RouteManager 表中 `registerEmailEndpoints` 写入的那一行,mounted ⇒ advertised,
    不二次计算)—— 挂载随 `apiPath` 移动时,通告按构造随行。未挂载 ⇒ 不通告。
    奇偶钉(`discovery-advertised-direct-mounts.parity.test.ts`)扩展覆盖 email:
    通告值 + `/send` 必须在同一张挂载表里解析得到,单侧移动即红。
  - **client**(patch,行为修复):`email.send` 走 `getRoute('email')`;
    `ScopedProjectClient.scope()` 从通告的 `routes.data` base 推导 scoped 前缀。
    未连接、或服务端未通告 / 不可推导时,回退 URL 与旧硬编码**逐字节一致**。

  面 3 为何用 `routes.data` 而不是 `scoping` 块:实测 discovery 的 `scoping` 只有
  `enabled` / `resolution` / `scoped` / `environmentId` 四个键,**全是姿态、无路径**,
  无法推导 base;`routes.data` 由 rest 通告为 `{realBase}{crud.dataPrefix}`,是唯一可
  推导的来源。`dataPrefix` 被改成非 `/data` 时推导主动放弃、回退惯例(不做宽松再解析)。

  `cloud.environments.*` 面(约 30 处)经测量**未改**:本仓无任何宿主挂载 `/cloud/*` ——
  `@objectstack/rest` 的路由台账(`rest-route-ledger.ts`,由双向 conformance 门禁保证
  穷尽)cloud 行数为 **0**;runtime dispatcher 无 cloud domain(无 `handleCloud`、无
  `domains/cloud.ts`),且显式把 `/cloud` 列为他宿主的控制面(`skipPaths`)。而 `apiPath`
  是 `@objectstack/rest` 独有配置项 —— 该面不随 `apiPath` 移动,按裁定「不随则不收敛」
  保持原样。

- 1bb5a56: fix(client): `QueryOptionsV2`'s JSDoc no longer calls itself "the recommended interface" for a deprecated method

  `packages/client/src/index.ts`'s `data.find()` carries `@deprecated Use
data.query() with standard QueryAST parameters instead` (#986: deprecate the
  legacy-parameter entries, promote `data.query(AST)`), but the `QueryOptionsV2`
  interface — one of the two options shapes `find()` accepts — described itself
  as _"the recommended interface for `data.find()` queries"_. A recommended
  vocabulary for a method the same file marks deprecated is a self-contradiction
  in the published type declarations: `dist/index.d.ts` ships both claims to
  every consumer's editor.

  Maintainer ruling on #6795 (2026-08-09, upholding #986): keep the
  `@deprecated` tag — `find` is implemented product direction and both the CLI
  and objectui's data adapter already call `data.query()` — and reword only the
  self-description. `QueryOptionsV2`'s JSDoc now says it is the vocabulary
  `data.find()` still accepts, not a recommendation, and points at
  `data.query()` for new code.

  No behavior change: `QueryOptionsV2`'s fields, `find()`'s normalization, and
  the `@deprecated` tag are all unchanged. JSDoc/`.d.ts` wording only.

- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [e027b3e]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [f6609e6]
- Updated dependencies [a70358a]
- Updated dependencies [97e7e3c]
- Updated dependencies [8828b9e]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [79228cd]
- Updated dependencies [b3363e9]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [74155c7]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [8a88885]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [a80302a]
- Updated dependencies [474f131]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [c8d6f6e]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [59b794f]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [4856789]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [c6b6bb4]
- Updated dependencies [2f59da0]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [7084313]
- Updated dependencies [0e043d8]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [89d7b35]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6

## 17.0.0-rc.5

### Major Changes

- def5919: refactor(client)!: `subscribeMetadata` 的 `type` 收窄为 `MetadataEventSubject`，订阅一个合同上永远不会来的事件改为编译报错 (#4627)

  `MetadataEventType` 是一个封闭枚举：13 个 metadata 类型 × 3 个动作。#4602 已经把生产端钉成 declared = enforced —— 枚举外的类型（`translation`、`datasource`、`page`、`hook`、`trigger`、`validation` 等，全都是 `DEFAULT_METADATA_TYPE_REGISTRY` 里可注册的真实类型）**不发布**任何 realtime 事件，因为不存在能合法交付给 `(event: MetadataEvent) => void` 回调的事件形状。

  消费端却一直是宽的 `string`。于是 `client.events.subscribeMetadata('translation', cb)` 编译全绿、运行永盲：回调永远不会被调用，而类型系统一个字都没说。这正是 AI 写订阅代码最容易踩的形状 —— 它看起来订阅上了。

  本次把消费端也钉上，两端对齐后这种代码写不出来。

  **新增导出**：`@objectstack/spec/api` 的 `MetadataEventSubject` —— `metadata.{type}.{action}` 的 `{type}` 半边，`'object' | 'field' | 'view' | …`。它是从 `MetadataEventType` **派生**的（模板字面量 + 分发式条件类型），不是在旁边重抄一份，所以两者不可能各说各话：枚举加一个成员，这个联合自动跟着长。`check:api-surface` 记录为 0 breaking / 1 added。

  **签名收窄**（三处，全部只是把 `string` 换成这个联合）：

  - `@objectstack/client` 的 `RealtimeAPI.subscribeMetadata(type, …)`
  - `@objectstack/client-react` 的 `useMetadataSubscription(type, …)`
  - `@objectstack/client-react` 的 `useMetadataSubscriptionCallback(type, …)`

  **FROM → TO —— 原来传 `string` 的代码怎么改**

  枚举内的字面量一个字都不用动，本仓 6 处调用点（`'object'`）零迁移：

  ```ts
  // 照常编译，没有变化
  client.events.subscribeMetadata("object", onEvent);
  useMetadataSubscription("view");
  ```

  真正被拒绝的只有两种写法，各有各的一行修复：

  ```ts
  // FROM —— 变量声明成了宽的 string
  const type: string = route.params.metaType;
  client.events.subscribeMetadata(type, onEvent); // TS2345

  // TO —— 把变量（或 state、或路由参数）的类型改成这个联合
  import type { MetadataEventSubject } from "@objectstack/spec/api";
  const type: MetadataEventSubject = "object";
  client.events.subscribeMetadata(type, onEvent);
  ```

  ```ts
  // FROM —— 订阅一个没有 realtime 合同的类型
  client.events.subscribeMetadata("translation", onEvent); // TS2345

  // TO —— 删掉它。这段代码从 #4602 起就收不到任何事件，
  //       编译器现在说的是它一直以来的运行时事实，不是新增的限制。
  ```

  编译器会把每一处指出来，错误码都是 **TS2345**（`Argument of type '"translation"' is not assignable to parameter of type 'MetadataEventSubject'`）。**运行时行为零变化** —— 被拒绝的调用本来就收不到事件，标 major 是因为这是源码级破坏性变更（#5181 的同一条先例：源码级破坏、运行时不变，仍走 major）。

  **本次不做、也不预答的**：哪些可注册类型「应该」有 realtime 事件，是 #4627 的轴 2 —— 一个由真实需求驱动的产品覆盖面问题（例如 #4426 的 flow/workflow i18n 若落地会把 `translation` 推上来）。枚举没有动一个成员。派生关系保证了这件事将来只需要改一处：枚举加三个名字，两端同时跟上。

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5
  - @objectstack/core@17.0.0-rc.5

## 17.0.0-rc.4

### Major Changes

- aa25a81: fix(client)!: `DeleteDataResult` declares the schema it names — `success`, not `deleted` (#5638)

  `DeleteDataResult` — the return type of `client.data.delete()` and of the
  project-scoped `client.project(id).data.delete()` — carried the comment
  `Spec: DeleteDataResponseSchema` above a declaration that contradicted it:

  ```ts
  /** Spec: DeleteDataResponseSchema */
  export interface DeleteDataResult {
    object: string;
    id: string;
    deleted: boolean; // ← the schema declares `success`
  }
  ```

  `DeleteDataResponseSchema` (`packages/spec/src/api/protocol.zod.ts`) declares
  `{ object, id, success }`. `deleted` has never been declared by any schema, and
  no server path has ever returned it on `/data/:object/:id`.

  **The old key was never readable at runtime — this rename reveals a defect, it
  does not break working code.** Both `delete` surfaces are pure `unwrapResponse`
  / `_unwrap` passthroughs: the SDK returns the server's body untouched, so this
  interface is a _claim_ about the wire, never a rewrite of it. The claim was
  false in the one direction that matters — the compiler endorsed the wrong
  spelling:

  ```ts
  const r = await client.data.delete('task', id);
  if (r.deleted) { … }   // compiled; `undefined` at runtime; branch never taken
  if (r.success) { … }   // rejected by the compiler; correct on the wire
  ```

  ## What to change

  `r.deleted` → `r.success`. That is the whole migration. Nothing about the
  request, the route, the status codes or the error shapes changes, and no server
  needs upgrading: the value you are now allowed to read is the one that was
  already arriving.

  ⛔ **Do not write `r.success ?? r.deleted`.** There is one producer shape, and a
  consumer that accepts two spellings is the shape contract-first exists to
  prevent — the same ruling #5581 applied on the producer side. No deprecated
  `deleted?: boolean` transition key ships for the same reason; a transition
  period is for keys that _worked_, and this one never did.

  ## Why the type was wrong on every deployment, not just some

  The protocol path (`deleteData`) has always answered `success`. #5581 / PR
  #5641 brought the ObjectQL fallback — the path a slim assembly without
  `MetadataPlugin` takes — to the same shape. So before that fix the declaration
  was wrong on ordinary deployments and accidentally right on slim ones; after
  it, both paths answer `{ object, id, success }` and the declaration was simply
  wrong everywhere. The consumer-side correction had to follow the producer, not
  lead it.

  ## `os data delete` was reading the phantom key too

  `packages/cli/src/commands/data/delete.ts` built its `--format json` / `--format
yaml` payload with `deleted: result.deleted`. That evaluated to `undefined`, and
  `JSON.stringify` drops undefined values — so the `deleted` key the command has
  always declared **never appeared in a single run**. It now carries
  `result.success`, the server's own verdict.

  Observable change: `os data delete --format json` gains `deleted: true` (YAML
  likewise) on a successful delete. The key name stays `deleted` deliberately —
  it is the CLI's output key, not the protocol's, and the payload's top-level
  `success` already means something different (the CLI envelope's "the command
  completed"). Conflating the two is the hazard #5641 called out when it noted
  that `body.success` and `body.data.success` are different facts. Scripts
  reading `.deleted` from this command were reading `undefined` before and get a
  boolean now; nothing that worked stops working.

  ## Downstream

  `objectui`'s `ObjectStackDataSource.delete()` is a live victim of the old
  declaration — it guards `emitMutation` on `result.deleted`, so the delete
  mutation event has never fired against a real server and the method returns
  `undefined` where it declares `boolean`. Its own suite stayed green because the
  fixture mocks `{ deleted: true }`, a body no server produces. Filed as
  objectstack-ai/objectui#3412, which is blocked on this package publishing —
  its fix is a type unblock, not a behaviour change, since `success` is already
  what arrives.

  ## Pins

  `packages/client/src/data-delete-result-shape.test.ts` asserts mutual
  assignability between `DeleteDataResult` and the spec's `DeleteDataResponse`,
  so a rename on either side (or a re-added optional `deleted`) fails
  `check:test-typecheck`. `client.hono.test.ts` gains the delete case this live
  server suite never had: a real DELETE over HTTP whose body is read as
  `deleted.success` and whose key set is asserted literally — `z.object` strips
  unknown keys, so a passing parse alone cannot prove no stray `deleted` rode
  along.

### Patch Changes

- 3a18e24: client SDK: `meta.getItem` / `meta.saveItem` declare their spec response types on both surfaces

  `ObjectStackClient.meta` and `ScopedProjectClient.meta` each carried a `getItem`
  and a `saveItem` with no return-type annotation, so `unwrapResponse` / `_unwrap`
  resolved without a type argument and every caller received `unknown` — while the
  `getItems` sitting one line above returned `GetMetaItemsResponse`. Two adjacent
  methods on one surface, unequal typing (#5545).

  Both now name the type `@objectstack/spec` already declares for their route, and
  both types are re-exported from `@objectstack/client` so a caller can name what
  it received:

  - `getItem` → `Promise< GetMetaItemResponse >` — the `{ type, name, item }`
    envelope. This became the only honest annotation with #5563: before it, the
    route's default (cached) path answered the bare document and the non-cached
    path the envelope, so no single type described both.
  - `saveItem` → `Promise< SaveMetaItemResponse >` — including `version`, the
    ADR-0008 optimistic-concurrency token a caller echoes back as `If-Match`.
    Nameable only since #5745 completed that schema; against the older
    `{ success, message }` declaration the annotation would have hidden the OCC
    carrier.

  `patch`, not `minor`: this only narrows `unknown` on existing public signatures.
  `unknown` admits no property read and no assignment to a typed binding, so every
  expression that compiled before still compiles — nothing is removed, and no new
  method or option appears.

- c001422: feat(spec): declare `routes.mcp` on `ApiRoutesSchema`, and extend the discovery conformance gate one level down (#5679)

  `/discovery` advertises `routes.mcp`, `objectui` reads it, and
  `ApiRoutesSchema` never declared it. This is #4828's defect one level down —
  with the opposite disposition: `endpoints` was retired because a census found
  no reader, while `mcp` has two real ones (`ConnectAgentWidget.tsx` and
  `AgentConnectSection.tsx` both gate the Integrations connect card on it), and
  it is in fact the only `routes.*` key anything in `objectui` reads. So it is
  declared, not removed.

  Why it was a defect and not tidiness: `ApiRoutesSchema` is a plain `z.object`,
  which **strips** unknown keys. Any consumer parsing `/discovery` through the
  spec dropped `routes.mcp` silently — the connect card would blank with no
  error. Nothing broke yet only because those two readers happen to read raw
  JSON.

  - **`ApiRoutesSchema` declares `mcp: z.string().optional()`**, as measured off
    both producers rather than guessed: a path string (`/api/v1/mcp`), always the
    **unscoped** base — `/mcp` is mounted bare, so a scoped mount advertising
    `/api/v1/environments/env_alpha/data` still advertises `/api/v1/mcp` — and
    `optional`, not `nullable`: the key is absent (rest-server `delete`s it, the
    dispatcher leaves it `undefined`) when MCP is disabled or unserveable.
    Neither producer ever emits `null`.
  - **`@objectstack/rest` drops the two `as any` casts** at the emit site. That is
    type-only — the emitted body is byte-identical — but the cast's disappearance
    is the structural proof: with the key undeclared, removing it produced two
    `TS2339 Property 'mcp' does not exist`; with it declared, `tsc --noEmit`
    returns to its ratcheted baseline.
  - **The #4828 conformance gates now cover `routes` keys**, not just top-level
    ones, in all three producer packages, deriving the allowance from
    `ApiRoutesSchema` the same way the top-level check derives it from the
    protocol schema. Extended one level, not recursed — full recursion stays out
    of scope, and `capabilities` / `services` are `z.record`s whose keys are open
    by design.

  - **`@objectstack/client`'s conventional route table gains an `mcp` row.** That
    table is `Record<keyof ApiRoutes, string>` — total by design — so a newly
    declared route owes a convention, and the public `ApiRouteType` (`keyof
ApiRoutes`) widens by one member. The path is `/api/v1/mcp`, which is what
    both producers emit, so the fallback agrees with the discovered value instead
    of competing with it. Resolution behaviour is unchanged: `getRoute()` still
    prefers the discovered route, and the pre-existing catch-all already produced
    the same string.

  Corrects one detail of the issue's premise: the runtime dispatcher's
  `getDiscoveryInfo()` **does** also emit `routes.mcp` (its routes literal always
  carries the key, holding the path or `undefined`), so both producers were
  affected, not just REST — and the new gate went red on both before the fix.

- aac90a5: feat(spec,runtime,metadata-protocol,client)!: one closed capability vocabulary — every discovery producer emits every key (#5672)

  `#4828` renamed the runtime dispatcher's top-level `features` map to the
  canonical `capabilities`, which collapsed the _spelling_ split between the two
  discovery producers. It did not touch the deeper one: the two went on filling
  **disjoint key sets**.

  | producer                                                                             | keys it filled                                                                        |
  | :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
  | `getDiscovery()` — `@objectstack/metadata-protocol`, upstream of REST `/discovery`   | `comments` `automation` `cron` `search` `export` `chunkedUpload` `transactionalBatch` |
  | `getDiscoveryInfo()` — `@objectstack/runtime` dispatcher, `/.well-known/objectstack` | `search` `websockets` `files` `analytics` `ai` `notifications` `i18n`                 |

  Only `search` overlapped. `DiscoverySchema.capabilities` was an open
  `z.record`, so both shapes parsed clean and no gate could see the split — while
  `packages/client`'s `capabilities` getter **asserted** the result was a
  `WellKnownCapabilities`. Against a dispatcher-served host
  `client.capabilities.transactionalBatch` was therefore statically `boolean` and
  actually `undefined`, as were `comments`, `cron`, `export` and `chunkedUpload`.

  Per the maintainer's 2026-08-06 ruling, the vocabulary is now closed and
  mandatory.

  **What a consumer sees.** Before: which capability flags exist depended on
  which kind of host answered, and a flag you were typed to receive could simply
  be missing. After: every discovery response carries **every** flag, always a
  boolean. A capability the host does not deliver is `enabled: false` — never an
  absent key — so a client can read a flag without knowing whether it reached a
  dispatcher, the REST endpoint, or anything else. `client.capabilities` no longer
  asserts its own return type: it enumerates the spec's key list, so the type is
  true by construction, and it reads a key an older server omits as `false`
  (fail-closed, matching the wire rule).

  **`@objectstack/spec`.** `WellKnownCapabilitiesSchema` becomes the one
  vocabulary and gains the six flags that were previously the dispatcher's alone
  (`websockets`, `files`, `analytics`, `ai`, `notifications`, `i18n`) — all six
  were already real answers on the wire, so this declares them rather than
  inventing them. `DiscoverySchema.capabilities` changes from an optional open
  record to a **required closed object** derived from that vocabulary, one entry
  per key. New exports: `WELL_KNOWN_CAPABILITY_KEYS` (the key list, derived from
  the schema so nothing can hand-list a fourth dialect) and
  `CapabilityDescriptorSchema` / `CapabilityDescriptor` (the `enabled` +
  optional `features` / `description` entry shape, previously inline).

  Required, not optional, is the `scoping` precedent read the other way round:
  `scoping` is optional because only one producer can honestly answer it, whereas
  every producer can answer `capabilities` — and an optional block would leave a
  consumer back at `undefined` for every flag.

  **Producers.** Each answers all thirteen keys from its own facts, with the basis
  recorded per key in the code. The dispatcher now measures `comments` off the
  `sys_comment` object in the registry it already resolves for its `/data` domain,
  and `automation` / `cron` / `export` / `chunkedUpload` off the same service
  predicates that gate its route advertisements. Its one honest `false` is
  `transactionalBatch`: the atomic cross-object `/batch` route is mounted by
  `@objectstack/rest`, and this dispatcher has no batch branch at all, so claiming
  the runtime's `transaction()` here would advertise an endpoint the host does not
  serve. `getDiscovery()` answers the six new flags off the service registry it
  already reads, gated on serveability so a self-declared stub does not advertise
  a capability it cannot back.

  **Gates.** The three `discovery-schema-conformance.test.ts` suites built by
  `#5682` and extended to `routes` by `#5743` gain a fullness criterion — every
  vocabulary key present, every `enabled` a real boolean, no key outside the
  vocabulary — with the allowance derived from the schema rather than written out.

  **Upgrading.** A producer or fixture that builds a `DiscoverySchema`-shaped
  document must now include a complete `capabilities` block; build it from
  `WELL_KNOWN_CAPABILITY_KEYS` rather than by hand. Consumers need no change:
  they receive strictly more keys than before, and any flag they already read
  keeps its meaning. The lenient wire wrapper `GetDiscoveryResponseSchema` still
  allows the block to be absent, so a response from an older server still parses.

- Updated dependencies [9fe9c1d]
- Updated dependencies [d4e0809]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [fb3d99b]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [2e284b2]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [947d4f9]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [85d95e7]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [d9971d3]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [c5adfe1]
- Updated dependencies [26e1029]
- Updated dependencies [108ba8d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [089767f]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [7b005b4]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [c5a5996]
- Updated dependencies [ae490ef]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
- Updated dependencies [c89d18c]
- Updated dependencies [aac90a5]
- Updated dependencies [1e6ab15]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [c183a12]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
  - @objectstack/spec@17.0.0-rc.4
  - @objectstack/core@17.0.0-rc.4

## 17.0.0-rc.2

### Major Changes

- dadb43f: refactor(spec,client,metadata-protocol,runtime)!: retire the workflow service slot — declared end to end, implemented nowhere (#4451)

  The `workflow` slot was ADR-0078's silently-inert declaration at every layer at
  once: a `CoreServiceName` nothing ever registered or resolved (ADR-0115
  Evidence 5 — "no code in this repository resolves either slot", verified across
  both repositories), an `IWorkflowService` contract with zero implementations, a
  `WorkflowProtocol` whose three methods no code ever provided, a discovery
  `routes.workflow` field no builder could truthfully populate, and a
  `/api/v1/workflow` advertisement for a path no host ever mounted (the
  pre-#3586 `DEFAULT_DISPATCHER_ROUTES` already listed it among routes that
  never existed). The capability it promised is live elsewhere and has been for
  majors: record state machines are enforced by the `state_machine` validation
  rule, approvals are first-class flow nodes on the approvals runtime
  (ADR-0019), and record-triggered automation is lifecycle hooks +
  `record_change` flows (`service-automation`).

  FROM → TO:

  - `CoreServiceName 'workflow'` / `ServiceRequirementDef.workflow` /
    `CORE_SERVICE_PROVIDER['workflow']` → removed; there is no slot to fill.
  - `IWorkflowService` (`@objectstack/spec/contracts`) → removed; no
    implementation ever existed. Register nothing — use the mechanisms above.
  - `WorkflowProtocol` + `GetWorkflowConfigRequest/Response`,
    `WorkflowState`, `GetWorkflowStateRequest/Response`,
    `WorkflowTransitionRequest/Response` (`@objectstack/spec/api`) → removed,
    along with the seven published JSON schemas. Delete the import; nothing
    ever answered these shapes.
  - Discovery `routes.workflow` / `services.workflow` / `features.workflow`
    (metadata-protocol + runtime builders) → absent. A reader keying on them
    only ever saw `unavailable` / `false`; delete the read.
  - `RouterConfig.mounts.workflow` → removed; there was never a surface to
    mount at it.
  - `RestApiRouteCategory 'workflow'` → removed; categorize automation-adjacent
    routes as `'automation'`.
  - `@objectstack/client` re-exports of the four workflow types → removed with
    their source. (The `client.workflow.*` methods were already removed earlier
    in the v17 cycle — this retires the types they returned.)
  - Also removed: the stray `graphql` entry in `CORE_SERVICE_PROVIDER` and the
    `graphql: { route: '/graphql' }` discovery entry — `graphql` was never a
    `CoreServiceName`, and the dispatcher had already dropped `/graphql` as out
    of the product plan (#2462 follow-on).

  The retirement kit: the `workflow-service-slot-retired` semantic migration
  (major 17) carries this prescription into `spec-changes.json`, the generated
  upgrade guide and the `spec_changes` MCP tool. These are TS/API surfaces and a
  discovery response field — never stored in stack metadata — so there is no
  load-path conversion and nothing for `os migrate meta` to rewrite; the
  21 `authorable-surface.json` baseline lines and 7 `json-schema.manifest.json`
  entries for the deleted schemas are dropped deliberately in the same change
  (the plugin-runtime precedent: a prescription nobody can receive is noise —
  nothing parses these shapes any more).

### Minor Changes

- f2445c9: feat(spec,objectql,client,plugin-webhooks): predicate writes get an honest bulk event contract (#4639)

  A `multi: true` update/delete reaches `IDataDriver.updateMany` / `deleteMany`,
  which are contracted to resolve an affected row COUNT and nothing else. That
  satisfies neither `DataEvent.recordId` (required) nor `before` / `after` /
  `changes`, so before #4626 the engine fabricated a per-record event with
  `recordId: ''` and `after: <count>` — an event every schema-compliant consumer
  must reject, and one the webhook enqueuer's `?? 'unknown'` fallback turned into
  a real delivery naming an unidentifiable record. #4626 removed the fabrication
  and published nothing instead: honest, but it left webhooks, knowledge sync and
  `subscribeData` silent for every predicate write.

  Bulk writes now get their **own** contract rather than impersonating a
  per-record one or going dark:

  - **New `BulkDataEvent`** (`@objectstack/spec/api`): `data.records.updated` /
    `data.records.deleted` — note the plural — carrying `id`, `type`, `object`,
    `matched`, `userId?`, `timestamp`. Deliberately a separate schema from
    `DataEvent`, not a widened one: a consumer that receives
    `data.records.updated` knows from the type alone that no `recordId` is
    coming, instead of discovering an empty string at runtime.
  - **Engine** publishes it from the `multi: true` branches of `update()` /
    `delete()`, validated with `BulkDataEventSchema.parse` before publish. A
    predicate that matched **zero** rows publishes nothing (no data changed — this
    is what keeps an idle background sweep from becoming an hourly "0 records"
    delivery), and a driver that resolves a non-count publishes nothing and warns
    rather than asserting a number it cannot verify. Per-record writes are
    untouched, including a scalar `where.id` with `multi: true`, which is still a
    single-record target and still emits `data.record.deleted`.
  - **Webhooks**: two new opt-in triggers, `bulk_update` and `bulk_delete`
    (`WebhookTriggerType`, and the `sys_webhook.triggers` multi-select). They are
    **not** extra sources for `create` / `update` / `delete`: the delivered body
    has no `recordId` and no record, so routing it to existing per-record
    subscribers would hand them a payload missing every field they read — the
    same class of breakage as the old `recordId: ''`, from the other direction. A
    webhook that wants both subscribes to both. Bulk deliveries dedup on the
    producer's event uuid, since two sweeps in the same millisecond are genuinely
    different events that a timestamp-based key would collapse.
  - **Client SDK**: new `client.events.subscribeBulkData(object, cb)`, with the
    same loud boundary validation as `subscribeData`. Kept a separate method for
    the same reason — delivering a `BulkDataEvent` to a `(event: DataEvent) =>
void` callback would recreate exactly the "typed field, `undefined` at
    runtime" defect #4626 removed. `subscribeData`'s own guard was also tightened
    from `data.` to `data.record.`, so an aggregate event is ignored rather than
    rejected as off-contract.
  - **Knowledge sync** now says out loud that a predicate write leaves its index
    stale. A knowledge index is a per-record projection and `matched: 40` names no
    record, so no event shape could drive it — the durable fix is reconciliation,
    tracked in #4672.

  The event carries no `where` predicate. The only one available at publish time
  is the middleware-composed AST, whose filter embeds the security layer's
  injected row scoping (RLS, sharing) — publishing it would ship tenant scoping
  internals to whatever external URL a webhook points at.

  Also pays off a measurement debt from #4655, which claimed the write-path cost
  of event publishing had been measured but never published the numbers:
  `packages/objectql/src/engine-data-events.bench.ts` measures it. Against an
  in-memory driver, publishing costs ~7–9µs per event (insert 0.021ms vs 0.012ms,
  single-id update 0.013ms vs 0.007ms). A bulk write pays that **once** regardless
  of how many rows matched (0.040ms vs 0.034ms over a 100-row match set), so its
  relative cost shrinks as the match set grows.

- 8aacf94: feat(rest,runtime,client): `POST /meta/_migrate-stored` — run the stored-metadata migration without a shell (#4327)

  `os migrate meta --stored` (#4327) gave ADR-0087's stored-metadata chain a finish
  line, but only for someone who can reach the deployment's database from a
  terminal. A hosted operator cannot, so on a managed deployment the chain had no
  finish line at all — just the per-read conversion, running forever, with no way
  to assert what protocol the rows are on.

  The same pass is now reachable over HTTP:

  ```ts
  const preview = await client.meta.migrateStored(); // writes nothing
  const result = await client.meta.migrateStored({ apply: true });
  const flows = await client.meta.migrateStored({ types: ["flow"] });
  ```

  It returns the same `StoredMigrationReport` the CLI renders, and takes the same
  posture:

  - **Preview by default.** `apply` must be literally `true`; an empty body, a
    missing body, and `"apply": "yes"` all preview. Nothing is inferred.
  - **Gated on `manage_metadata`.** Unlike the single-item `PUT /meta/:type/:name`
    next door, this rewrites every eligible row in the deployment, so it demands
    the ADR-0066 D1 authoring capability rather than just a session, and answers
    `403` otherwise. The gate runs before the protocol is probed, so an
    unauthorized caller cannot use `403`-vs-`501` to learn which kernels can be
    migrated. `/meta`'s anonymous-deny umbrella still closes it to anonymous
    callers first.
  - **Attributed to the caller.** The `actor` recorded on the history and audit
    rows names the user who fired it — that is the question those rows exist to
    answer.

  **Flows need no extra setup on this path.** The CLI has to boot an inert
  automation engine to hold the executor registry ADR-0078's conflict guard needs;
  a server already has a live one, and the protocol resolves it from the services
  registry itself (#4498), so this route covers flow rows by simply running in the
  process that owns them.

  Registered on both the REST server and the runtime dispatcher's `/meta` domain,
  ledgered in both route ledgers, and mounted before `/:type` so the
  leading-underscore segment is never captured as a metadata type name.

### Patch Changes

- 84b4a3a: docs(client): drop the retired `validateOnly` batch option from the README (#4052)

  The Batch Options section still documented `validateOnly` as a working dry-run —
  "validate records without persisting changes" — but the key was retired in #4052
  precisely because nothing ever read it. Every batch surface (`updateManyData` /
  `deleteManyData` / `batchData`) persisted regardless, so a caller who sent it to
  preview a mutation got that mutation **executed**.

  `BatchOptionsSchema` has carried a `retiredKey(...)` tombstone since #4052, so the
  schema already refuses the key loudly. The README was the last place still
  promising it — declared-but-not-enforced in prose rather than in code, aimed at
  exactly the readers who cannot see the tombstone.

  Released as a patch rather than declared release-nothing because `README.md` is in
  this package's `files`: the corrected text only reaches the people who hit the
  problem — readers on npmjs.com — if the package ships.

  Replaced with a pointer to `docs/protocol-upgrade-guide.md`
  (`batch-options-validate-only-retired`). No behaviour change; there is no batch
  dry-run today. Write-path validate-only was evaluated in #4372 and closed as not
  planned — no current consumer justifies the surface.

- 462b713: fix(objectql,client): `subscribeData` callbacks receive real `DataEvent`s — the producer now fulfils the declared contract (#4626)

  `@objectstack/spec/api`'s `DataEvent` declares top-level `id` (uuid,
  required), `type`, `object`, `recordId` (required), `changes?`, `before?`,
  `after?`, `userId?`, `timestamp`. But the producer (the ObjectQL engine)
  published a raw `RealtimeEventPayload` envelope with `{ recordId, after,
changes }` nested under `payload` and never generated `id`/`userId`, while the
  client SDK force-cast that envelope into the callback (`callback(event as any
as DataEvent)`). Subscribers who wrote `event.recordId` / `event.changes` —
  exactly what the types promised — compiled green and read `undefined` at
  runtime. The data-side twin of #4602.

  Producer now fulfils the contract:

  - `ObjectQL.insert()` / `update()` / `delete()` build a true `DataEvent`
    (generated uuid `id`, flattened top-level fields, `userId` from the
    execution context when the write names an actor) and validate it with
    `DataEventSchema.parse` before publishing. The transport envelope is
    unchanged (`RealtimeEventPayload`, with `payload` carrying the complete
    `DataEvent`), so subscribers keep receiving `{ type, object, payload,
timestamp }` on the wire.
  - A batch insert publishes one event **per record** (as before), each with its
    own event id.
  - **A multi-row write (`multi: true` → `updateMany` / `deleteMany`) now
    publishes nothing.** Those driver methods return only an affected count, so
    there is no record for a required `recordId` to name; the engine logs a
    warning naming the gap instead of publishing the previous fabrication
    (`recordId: ''`, `after: <affected count>`), which every schema-compliant
    consumer had to reject. **Consequence: webhooks and knowledge sync no longer
    fire for bulk writes** — they previously fired once with an unusable body. A
    real bulk event contract is tracked in #4639.

  Consumers validate or read the fulfilled shape instead of guessing:

  - `@objectstack/client`'s `subscribeData` (and therefore
    `@objectstack/client-react`'s `useDataSubscription` /
    `useDataSubscriptionCallback` / `useAutoRefresh`, which delegate to it)
    unwraps the envelope and runs `DataEventSchema.safeParse` at the boundary.
    An off-contract payload is rejected loudly (handler error, callback never
    invoked) — never coerced or passed through. The `as any as DataEvent`
    double-cast is gone, and the `recordId` option now filters on the fulfilled
    event.
  - `@objectstack/plugin-webhooks`' auto-enqueuer reads the required
    `recordId` directly; its `recordId ?? id ?? after?.id ?? before?.id ??
'unknown'` fallback chain is gone, and an off-contract event is dropped with
    a warning rather than delivered under the literal id `'unknown'`. Delivered
    webhook bodies now also carry the event's `id`/`type`/`userId`; the record
    itself stays nested under `after` and the envelope keys (`object`,
    `recordId`, `action`, `timestamp`) still win.
  - `@objectstack/service-knowledge`'s event sync reads the record from `after`
    (create/update) and the id from `recordId` (delete) for `data.record.*`.
    It previously indexed the envelope itself as if it were the row, and never
    resolved an id for deletes.

- f78dd83: fix(metadata,client): `subscribeMetadata` callbacks receive real `MetadataEvent`s — the producer now fulfils the declared contract (#4602)

  `@objectstack/spec/api`'s `MetadataEvent` declares top-level `id` (uuid,
  required), `metadataType`, `name`, `definition?`, `userId?` — and after
  #4587's convergence it is the **only** declared contract for realtime
  metadata-change events. But the producer (`MetadataManager`) published a raw
  `RealtimeEventPayload` envelope with everything nested under `payload` and no
  `id`/`userId`, while the client SDK force-cast that envelope into the callback
  (`callback(event as any as MetadataEvent)`). Subscribers who wrote
  `event.name` / `event.metadataType` — exactly what the types promised —
  compiled green and read `undefined` at runtime.

  Producer now fulfils the contract:

  - `MetadataManager.register()` / `unregister()` build a true `MetadataEvent`
    (generated uuid `id`, flattened top-level fields, `userId` when the write
    declares an actor) and validate it with `MetadataEventSchema.parse` before
    publishing. The transport envelope is unchanged (`RealtimeEventPayload`,
    with `payload` carrying the complete `MetadataEvent`).
  - A `register()` **overwrite now publishes `metadata.{type}.updated`** instead
    of a second `.created`, mirroring the existing `added`/`changed` watcher
    split. Previously `.updated` was declared with no producer at all.
  - `MetadataEventType` is a closed enum: metadata types outside it (e.g.
    `translation`) have no declared realtime event, so nothing is published for
    them (debug-logged) instead of emitting an event every schema-compliant
    consumer must reject.

  Consumer validates instead of casting:

  - `@objectstack/client`'s `subscribeMetadata` (and therefore
    `@objectstack/client-react`'s metadata hooks, which delegate to it) unwraps
    the envelope and runs `MetadataEventSchema.safeParse` at the boundary. An
    off-contract payload is rejected loudly (handler error, callback never
    invoked) — never coerced or passed through. The `as any as MetadataEvent`
    double-cast is gone.

  New seam: `MetadataWriteOptions.userId` (`@objectstack/spec/contracts`) lets
  write paths that know the acting user carry it into the published event's
  `userId`. Existing callers are unaffected — the field is optional and absence
  means "no human actor".

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [e6b1b69]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [20b1a9e]
- Updated dependencies [203a449]
- Updated dependencies [ac37fc6]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [7d21581]
- Updated dependencies [f2445c9]
- Updated dependencies [23338c3]
- Updated dependencies [5b843fb]
- Updated dependencies [b4487aa]
- Updated dependencies [65ca83a]
- Updated dependencies [67bf2e2]
- Updated dependencies [c6d1cb4]
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [ec975f1]
- Updated dependencies [eb4204b]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [833b512]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [071d0dc]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
- Updated dependencies [061406d]
- Updated dependencies [c1f344b]
- Updated dependencies [9c93465]
- Updated dependencies [ebb209c]
- Updated dependencies [63b33e6]
- Updated dependencies [2a44c1d]
- Updated dependencies [695cfbd]
- Updated dependencies [7445149]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b8b3c64]
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [04f1182]
- Updated dependencies [5647006]
- Updated dependencies [38f7e4f]
- Updated dependencies [c57f3cf]
- Updated dependencies [97faca3]
- Updated dependencies [ad5fe25]
- Updated dependencies [ea90179]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [48fbacb]
- Updated dependencies [355e951]
- Updated dependencies [dadb43f]
  - @objectstack/spec@17.0.0-rc.2
  - @objectstack/core@17.0.0-rc.2

## 17.0.0-rc.1

### Major Changes

- b09d8d9: refactor(data)!: `query.cursor` is removed — no driver ever implemented keyset pagination (#4286 step 4)

  `cursor` promised keyset pagination and nothing served it: the key was accepted
  and ignored, so every page came back identical — a caller looping "until
  `hasMore` is false" never terminated. It was Tier A of the #4286 inventory: a
  shipped public producer (`QueryBuilder.cursor()`) minting a key no executor
  read.

  **FROM → TO**

  | Was                                       | Now                                                                        |
  | :---------------------------------------- | :------------------------------------------------------------------------- |
  | `cursor: { created_at: last.created_at }` | `where: { created_at: { $gt: last.created_at } }` + the matching `orderBy` |
  | `QueryBuilder.cursor({...})`              | `.where({ created_at: { $gt: ... } }).orderBy('created_at')`               |

  The one-line fix: **delete the key and seek with `where` on your sort key** —
  every driver already executes that, with canonicalised temporal comparands.

  Mechanics: `retiredKey()` tombstones on both declaration sites
  (`QuerySchema.cursor` and `EngineQueryOptionsSchema.cursor`, one shared
  prescription), so authoring the key fails `tsc` and a query still carrying it
  fails to parse with the fix. `QueryBuilder.cursor()` is deleted. Registered as
  the protocol-17 semantic migration `query-cursor-retired` (request surface —
  nothing stored to rewrite). The caller-built `Record<string, unknown>` shape
  would not survive a real keyset design anyway: a first-class cursor, if ever
  built, will be a response-minted opaque token (the pattern the
  metadata-revision / flow-run / notification list endpoints already use — those
  `cursor` params are unrelated and unchanged).

- b09d8d9: refactor(data)!: `query.distinct` is removed, and with it the mis-wired REST count suppression (#4286 step 4)

  `distinct` promised `SELECT DISTINCT` and no driver ever rendered it — but it
  was **mis-wired rather than merely dead** (#4286 finding 2, the harsher
  ADR-0078 class): its only observable effect platform-wide was that the REST
  list path treated a distinct query as _not countable_, silently degrading
  `total`/`hasMore` to a page-local estimate while still returning duplicate
  rows. A caller — or a self-verifying agent — saw the response change and
  concluded the flag worked. It had a shipped public producer
  (`QueryBuilder.distinct()`).

  **FROM → TO**

  | Was                                      | Now                                                                               |
  | :--------------------------------------- | :-------------------------------------------------------------------------------- |
  | `distinct: true` for unique combinations | `groupBy: ['category']`                                                           |
  | `distinct: true` + count                 | `aggregations: [{ function: 'count_distinct', field: 'category', alias: '...' }]` |
  | one column's distinct values             | the SQL/memory drivers' `distinct(object, field)` door (driver-level)             |

  The one-line fix: **delete the key**; deduplicate with `groupBy` /
  `count_distinct`.

  Mechanics: `retiredKey()` tombstones on both declaration sites
  (`QuerySchema.distinct` and `EngineQueryOptionsSchema.distinct`, one shared
  prescription); `QueryBuilder.distinct()` is deleted; registered as the
  protocol-17 semantic migration `query-distinct-retired`. **Observable REST
  change (`@objectstack/metadata-protocol`):** the count-suppression branch is
  deleted — a list request that used to carry `distinct` now gets a real
  `total`/`hasMore` again (that restoration is the point, not a side effect).
  The per-aggregation `distinct` flag (`AggregationNode.distinct`) is a
  different, live member and is untouched.

### Minor Changes

- 195ad76: fix(actions)!: failures speak HTTP — business rejections are 400, success is a single wrap (#3962)

  **BREAKING (raw-HTTP callers of `POST /api/v1/actions/...` only).** The
  200-with-inner-envelope wire was never a designed contract: no ADR or doc ever
  specified it, it originated as the route's catch block reusing
  `deps.success()`, and `/actions` was the only route of 12 that double-wrapped.
  #3962 classifies it as a bug. Five defects traced back to that one extra layer
  (the console's green toast on failed actions, `redirectUrl` never firing, a
  marketplace install reported as installed when it failed, the client-envelope
  divergence #3927 papered over, and crashes invisible to monitoring).

  The contract now, identical to `/data`:

  | Outcome                                                        |         HTTP          | Body                                                                  |
  | :------------------------------------------------------------- | :-------------------: | :-------------------------------------------------------------------- |
  | Ran, returned                                                  |        **200**        | `{success: true, data: <handler return value>}` — single wrap         |
  | Ran, rejected (business rule / validation)                     |        **400**        | `{success: false, error: {message, code, details: {code?, fields?}}}` |
  | Never dispatched (unknown / denied / wrong type / unavailable) | 404 / 403 / 400 / 503 | unchanged (#3930/#3951)                                               |
  | Crashed (`TypeError`, driver class, sandbox timeout)           |        **500**        | unchanged (#3951)                                                     |

  A validation rejection carries `details.code: 'VALIDATION_FAILED'` and
  `details.fields[]` — the exact payload #3937 fought for, now on the same wire
  shape `/data` has always used, which `@objectstack/client` normalizes to
  `err.code` / `err.fields` (#3927). A rejected flow is a 400 with
  `details.code: 'FLOW_FAILED'`. The crash-vs-rejection discriminator (#3951,
  error `name`) now selects 400 vs 500.

  `client.actions.invoke` / `invokeGlobal` still never throw: they fold every
  failure status into `{success: false, error}`, read the single wrap on
  success, and keep a NARROW legacy heuristic so a current SDK talking to a
  pre-#3962 server still folds the old double-wrapped 200s correctly.

  **Migration for raw-HTTP third parties:** branch on the HTTP status — a
  non-2xx is the failure, `error.message` / `error.details` carry the detail; on
  a 200, `data` is the handler's return value directly (one level less than
  before). Callers using `@objectstack/client` need no change.

- c2bbd97: fix(actions): reach global actions at their real registration key, and 404 an action that never dispatched (#3913)

  **1 — the registration key and the lookup key disagreed.** Both writers
  register an objectName-less action under the literal `'global'`: `AppPlugin`
  (`action.object || 'global'`) and `ObjectQLPlugin.actionObjectKey`. The REST
  route's fallback probed `'*'`, and `engine.executeAction` is an exact-string
  `Map` lookup with no wildcard semantics — so the probe could only ever miss:

  ```
  Action 'log_call' on object '*' not found
  ```

  `POST /api/v1/actions/global/log_call` worked by **accident** (the path segment
  happened to spell the registration key); `POST /api/v1/actions//log_call` never
  worked at all, and neither did falling back from an object-scoped route to a
  global handler. `'global'` is now the canonical key
  (`GLOBAL_ACTION_OBJECT_KEY`), the probe order is
  `[<routed object>, 'global', '*']` for both the REST route and the MCP
  `run_action` bridge (`actionHandlerObjectKeys` — one list, two surfaces), and a
  single-segment path (`/actions//:action`) routes at `'global'` instead of
  400-ing. A handler registered directly under `'*'` still resolves; the doc
  comments that called `'global'` a "wildcard" are corrected at every site.

  **2 — "no such action" was reported as a success.** The not-found exit called
  `deps.success(...)`, which always emits `{status: 200, body: {success: true,
data}}`, so a request naming an action that does not exist came back as:

  ```json
  {
    "success": true,
    "data": {
      "success": false,
      "error": "Action 'log_call' on object '*' not found"
    }
  }
  ```

  Every caller that did not hand-unwrap the INNER envelope read the outer
  `success: true` and reported a success that never happened — including the
  shipped console, which showed a green toast (fixed on that side in
  objectui#2963). Nothing **dispatched** there, so it is a **404** now, joining
  the answers this route already gives a status: 403 denied, 400 wrong action
  type, 503 unavailable. The miss also names the **routed** object rather than
  whichever probe ran last (the old fallback said `on object '*'`, an object the
  caller never asked for).

  A handler that **ran and rejected** is unchanged: HTTP 200 with
  `data: {success: false, error, code?, fields?}`. That is a business outcome,
  not a transport error, and #3937 pins it. The line is "did a handler run" —
  below it the payload, above it the status.

  `client.actions.invoke` / `invokeGlobal` still do **not** throw. `client.fetch`
  throws on every non-2xx, so `invoke` now catches and folds a dispatch failure
  into the same `{ success, data?, error? }` result with `error` as a plain
  string — otherwise the routes that just gained a status would have started
  propagating exceptions into callers that only ever checked `result.success`.

- 0c4f5b2: `err.code` no longer falls back to the pre-#3842 parking spot (`error.details.code`). The "newer SDK, older server" pairing that read served is not a supported deployment (SDK and server ship as one fixed release group), and the ADR-0112 batch-1 rename changed the code values anyway — a code dug out of an old server's parking spot would match no branch written against the current catalog (#4007). `err.category` / `err.retryable` are now read from inside `error`, where `ApiErrorSchema` declares them; the old top-level read yielded `undefined` against every conformant server (#4006).

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cbc08eb: fix(client): normalize both server error envelopes so `err.code` / `err.fields` mean one thing (#3918 follow-up)

  Two envelopes are in play and they disagree about where the semantic code and
  the per-field list live:

  ```
  @objectstack/rest, flat:
    { error, code: 'VALIDATION_FAILED', fields: [...] }

  runtime dispatcher, wrapped:
    { success: false, error: { message, code: 400,
        details: { code: 'VALIDATION_FAILED', fields: [...] } } }
  ```

  `error.code` in the **wrapped** form is the HTTP status, not a semantic code.
  The client read it straight through, so `err.code` was the **number 400** where
  the flat envelope gave `'VALIDATION_FAILED'` — meaning the branch our own docs
  teach,

  ```js
  if (err.code === 'VALIDATION_FAILED') err.fields.forEach(…)
  ```

  never matched on a dispatcher-served surface, and the field list (put on the
  wire for those routes by #3918) was unreachable at `err.details.error.details.fields`.

  Now normalized at the throw site:

  - **`err.code` is always the semantic string.** It is read from the flat
    `code`, else the wrapped `error.details.code`, else a _string_ `error.code` —
    a numeric value is never reported as a code. The HTTP status is on
    `err.httpStatus`, where it always was.
  - **`err.fields` is the per-field list** whenever the server sent one, from
    either envelope. It is left **unset** (not `[]`) when there is none, so
    `if (err.fields)` is a safe test for "this failure is field-anchored".
  - **`err.details`** prefers a top-level `details` (unchanged), then the wrapped
    envelope's own `details`, then the whole body. The flat envelope has no
    top-level `details` and so keeps falling through to the whole body exactly as
    before — only the wrapped shape changes, and only from "the entire response"
    to the structured object it actually carries.

  **Behaviour change worth noting:** code that read `err.code` from a
  dispatcher-served route previously got a number and now gets a string (or
  `undefined` where the server sent no semantic code). Nothing in this repo did —
  `err.httpStatus` was always the correct source for the status, and remains
  untouched — but a consumer that branched on `err.code === 400` should move to
  `err.httpStatus === 400`.

- 03d26f7: fix(runtime,spec)!: the dispatcher's `error.code` is the semantic string it always declared; the HTTP status moves to `httpStatus` (#3842)

  `HttpDispatcher.error()` took the HTTP status as its `code` argument and wrote it
  straight into the field `ApiErrorSchema` reserves for a semantic string, so
  `error.code` came back as `400`/`403`/`503` — a number, duplicating the response
  status and occupying the one slot a caller is meant to branch on. The real code
  then had to go somewhere else, and did, three somewhere-elses: `details.code`
  (auth gate, permission denial, anonymous deny), `details.type`
  (project-membership gate), and `error.type` (`routeNotFound`). Four sites, three
  parking spots, because the declared one was full.

  **FROM → TO on the wire.** A dispatcher error body

  ```json
  {
    "success": false,
    "error": {
      "message": "…",
      "code": 403,
      "details": { "code": "PERMISSION_DENIED" }
    }
  }
  ```

  is now

  ```json
  {
    "success": false,
    "error": { "code": "PERMISSION_DENIED", "message": "…", "httpStatus": 403 }
  }
  ```

  | Reading       | Was                                                        | Now                                               |
  | ------------- | ---------------------------------------------------------- | ------------------------------------------------- |
  | semantic code | `error.details.code` / `error.details.type` / `error.type` | `error.code`                                      |
  | HTTP status   | `error.code`                                               | `error.httpStatus` (or the response status)       |
  | context       | `error.details` (with the code mixed in)                   | `error.details` (context only, absent when empty) |

  **One-line fix for a direct reader:** replace `body.error.details?.code ??
body.error.type` with `body.error.code`, and `body.error.code` with
  `body.error.httpStatus`. **SDK callers need no change** — `ObjectStackClient`
  already normalised this (`err.code` semantic, `err.httpStatus` numeric) and still
  reads the old shape, so a client newer than its server is unaffected.

  Every code already on the wire moves **verbatim** — `PERMISSION_DENIED`,
  `ROUTE_NOT_FOUND`, `PASSWORD_EXPIRED`, `PROJECT_MEMBERSHIP_REQUIRED`,
  `VALIDATION_FAILED`, `unauthenticated`. This change moves a field; it does not
  rename anything. Reconciling the repo's two code vocabularies is #3841, and this
  leaves it exactly one map and one enum to sweep instead of four parking spots.

  A branch with no code of its own is served one derived from the status, via the
  single declared map `HttpStatusErrorCodeMap` / `standardErrorCodeForHttpStatus`
  in `@objectstack/spec/api` (`403` → `permission_denied`, `503` →
  `service_unavailable`, …). Derivation is necessary because `ApiErrorSchema.code`
  is required; drawing it from `StandardErrorCode` keeps a derived code a
  catalogued one rather than an invented string.

  **Spec changes:**

  - `ApiErrorSchema` gains optional `httpStatus: number` — the precedent is
    `EnhancedApiErrorSchema.httpStatus`. Additive.
  - `StandardErrorCode` gains `method_not_allowed` and `precondition_required`,
    the two statuses the runtime returns that the enum could not name. Additive.
  - **Breaking — `DispatcherErrorCode`** was `'404' | '405' | '501' | '503'` (string
    spellings of HTTP statuses, for matching against the numeric `error.code`). It
    is now `'ROUTE_NOT_FOUND' | 'METHOD_NOT_ALLOWED' | 'NOT_IMPLEMENTED' |
'SERVICE_UNAVAILABLE'` — the same four members the removed `error.type` enum
    declared, moved verbatim. FROM `DispatcherErrorCode.parse('404')` TO
    `DispatcherErrorCode.parse('ROUTE_NOT_FOUND')`; to match a status, read
    `error.httpStatus`. TypeScript flags every call site.
  - **Breaking — `DispatcherErrorResponseSchema`**: `error.code` is `z.string()`
    (was `z.number().int()`), `error.type` is **removed** (folded into `code`), and
    `error.httpStatus` / `error.details` are declared. This schema is what
    legitimised the deviation — it declared the opposite of `ApiErrorSchema` for
    the same field. FROM `{ code: 404, type: 'ROUTE_NOT_FOUND' }` TO
    `{ code: 'ROUTE_NOT_FOUND', httpStatus: 404 }`.

  **Also aligned, because they are the same wire surface:** `dispatcher-plugin`'s
  `errorResponseBase` (the THROWN-error exit) and its inline 404, and the MCP 405.
  `errorResponseBase` previously discarded a thrown error's `.code` outright — it
  had nowhere to put it — so the two exits of one surface disagreed about what a
  caller would see; they now agree. Every body on this surface is built by one
  helper (`packages/runtime/src/error-envelope.ts`), guarded in both directions by
  `error-envelope.conformance.test.ts`: each branch driven and parsed against the
  schema imported from `packages/spec`, plus a source scan so a new branch cannot
  quietly reintroduce a numeric `code` or a `type`-as-code sibling.

  This deletes the #3687 pin in `http-dispatcher.test.ts`, which asked to be
  deleted rather than updated once the dispatcher was fixed.

- 239c3a3: fix(spec)!: the #3963 / #4052 / #4158 / #4196 / #4286 retirements land in protocol **17**, not a protocol 18 that this train cannot produce (#4350)

  Ten tombstone prescriptions told authors a key "was removed in `@objectstack/spec` **18**",
  and — worse — the machine agreed with them: a whole `step18` chain step and two
  `toMajor: 18` conversions were wired for a major the release train does not reach.

  **17 is what ships.** `latest` is 16.1.0 and `rc` is `17.0.0-rc.0` — 17.0.0 has never been
  published. `.changeset/pre.json` records `@objectstack/spec` at initialVersion 16.1.0, and
  changesets computes a pre-mode bump from the last _published_ version: 16.1.0 + `major` =
  **17.0.0**, released as `17.0.0-rc.N`. `PROTOCOL_VERSION` is `'17.0.0'`, and
  `protocol-version.test.ts` pins it to the package major, so it cannot unilaterally become 18
  either. The "18" came from counting up from the in-flight `17.0.0-rc.0` instead of from
  16.1.0.

  **The prose was the smaller half.** `composeMigrationChain(from, to = PROTOCOL_MAJOR)`
  filters `m <= toMajor`, so a step keyed 18 was **unreachable**: `os migrate meta --from 16`
  walked steps 11–17 and silently skipped 18. The same ceiling applies to `composeSpecChanges`,
  so the generated `spec-changes.json`, `docs/protocol-upgrade-guide.md` and the `spec_changes`
  MCP tool — the ADR-0087 D4 primary channel — carried **none** of these seven retirements:
  `query.joins`, `query.windowFunctions` and `BatchOptions.validateOnly` appeared zero times in
  the committed manifest, and the upgrade guide contained no "18" at all. Authors would have hit
  the tombstones with no chain hop to run and no upgrade-guide row to read.

  What changed:

  - `step18` is folded into `step17` — its rationale, both `conversionIds`
    (`stack-api-require-auth-removed`, `flow-node-wait-timeout-keys-removed`) and all six
    semantic migrations move across, and `MIGRATIONS_BY_MAJOR[18]` is gone. Both conversions
    become `toMajor: 17` (`migrations.test.ts` requires a conversion's `toMajor` to equal its
    step's major), and `CONVERSIONS_BY_MAJOR[18]` merges into `[17]`.
  - All 30 hand-written "18" references become "17": the ten tombstone prescriptions
    (`query.zod.ts`, `flow.zod.ts`, `rest-server.zod.ts`, `stack.zod.ts`, `protocol.ts`), the
    `query.test.ts` pin regex that was holding the wrong number in place, the internal comments,
    the `liveness/query.json` + `liveness/README.md` notes, and the seven unconsumed changesets.
  - The seven retirements are written into the v17 release notes and upgrade checklist, where
    they had no entry at all — there is no `v18.mdx` for them to have landed in.

  No behaviour is added or withdrawn: every key retired by #3963, #4052, #4158, #4196 and #4286
  stays retired, on exactly the terms those changesets describe. What changes is that the
  prescription now names the version that will actually carry it, and `os migrate meta` actually
  applies the two stack conversions instead of stepping over them.

- 7309c81: test(runtime,client,metadata): back the remaining suites with in-memory SQLite instead of the mingo driver (#4065)

  Ten test files used `InMemoryDriver` as a convenience backing store — somewhere
  for rows to go while the suite proved something else (REST routing, datasource
  auto-connect, the batch `$ref` contract, metadata history). They now run on
  `SqliteWasmDriver` at `:memory:`, the same engine `@objectstack/verify`'s
  `bootStack` already gives the dogfood gate: pure JS (no native build, CI-safe on
  any runner) and real SQL semantics.

  The point is fidelity, not tidiness. Production runs SQL, and mingo differs from
  it in ways that let a suite pass while the behaviour it stands for is broken.
  Every failure this migration produced was a fixture defect the memory driver had
  been absorbing:

  - **Tables were never created.** `driver.create()` on the memory driver is a
    bare `table.push()` onto an auto-vivified array, so an object registered
    _after_ `kernel.bootstrap()` — which misses the boot-time schema sync — looked
    fine. On SQL the first write fails with `no such table`, which the REST error
    mapper turns into a **404 `OBJECT_NOT_FOUND`**: a routing-shaped symptom for a
    DDL-shaped cause. Four suites needed an explicit `syncObjectSchema`.
  - **A missing object declaration read as working.** `notifications.hono.integration`
    writes `sys_notification`, which `MessagingServicePlugin` does not declare —
    it is a platform object, and that lean kernel never booted `platform-objects`.
    Auto-vivification hid the omission entirely. The suite now registers the real
    `SysNotification` rather than a hand-copied stand-in, so there is still exactly
    one schema for it (Prime Directive #12).
  - **`connect()` was optional.** The memory driver needs none; a SQL driver does.

  What deliberately did NOT move: `read-coercion-conformance` keeps its two-driver
  matrix (proving a stored value reads back as its declared type on _both_ engines
  is the entire point of that gate), and the suites whose subject IS the memory
  driver or its wiring — `standalone-stack` (`memory://` scheme),
  `sqlite-driver-fallback` (the dev step-down), the CLI's driver-label tests, and
  driver-memory's own suite.

  `datasource-autoconnect` is in that second group as of #4083, which landed a
  regression test there for exactly the memory-pool property this PR originally
  proposed to migrate away from. Moving that file to SQLite would have left the
  new test passing vacuously — a wasm-SQLite pool never writes `.objectstack/` at
  all — so it stays on the memory driver and keeps guarding what it was written
  to guard.

  No new coverage is claimed here: each suite asserts exactly what it asserted
  before, against a more faithful store.

- Updated dependencies [6a67d7a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [05154a1]
- Updated dependencies [9b6fe7c]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [2e836de]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [c8124e5]
- Updated dependencies [a1a4140]
- Updated dependencies [217e2e6]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [dc530b4]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [45dc446]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [7309c81]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [3eb1b2b]
- Updated dependencies [59b85c0]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [62f8017]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [ec796d5]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/spec@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1

## 17.0.0-rc.0

### Major Changes

- 8b9d71e: feat(client,spec)!: the SDK's `ai` namespace now expresses the AI surface that exists (#3718)

  `client.ai` and the AI service were **disjoint sets**. The namespace held three
  methods — `nlq`, `suggest`, `insights` — whose URLs no repo has ever mounted
  (removed in v17), while `service-ai` mounted 12 routes the SDK could not reach
  at all. v17 closed the first half by deleting the dead methods. This closes the
  second: the SDK now reaches every route that is meant to be tenant API surface.

  | SDK                                                         | Route                                                                             |
  | ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
  | `ai.chat(request)`                                          | `POST /api/v1/ai/chat` — forces `stream: false`, so the JSON mode is what you get |
  | `ai.chatStream(request)`                                    | `POST /api/v1/ai/chat` — `AsyncIterable` of UI Message Stream frames              |
  | `ai.complete(request)`                                      | `POST /api/v1/ai/complete`                                                        |
  | `ai.models()`                                               | `GET /api/v1/ai/models` — the ADR-0028 plan-filtered picker list                  |
  | `ai.conversations.create/list/get/update/delete/addMessage` | the six `/api/v1/ai/conversations` routes                                         |

  `ai.chatStream` returns a promise for an async iterable rather than being an
  async generator, so the request is issued — and an HTTP error thrown — when you
  call it, not when you first iterate.

  **Where the server is.** `service-ai` is a Cloud/EE package in the `cloud`
  repo; this repo only proxies `/api/v1/ai/**` and 404s `AI service is not
configured` without it. Check `discovery.services` before calling, exactly as
  for any other plugin-provided namespace. For a React chat UI, `useChat()`
  (`@ai-sdk/react`) is still the better client — it speaks the same protocol
  `ai.chatStream` parses and owns message state; these methods are for callers
  that are not components.

  **Breaking — the spec's dead AI declarations are retired.** All three had no
  implementation anywhere and no runtime consumer:

  - `Ai{Nlq,Suggest,Insights}{Request,Response}[Schema]` → replaced by the wire
    shapes of the real routes: `AiChat{Request,Response}`, `AiStreamChunk`,
    `AiCompleteRequest`, `AiModelsResponse`, `AiConversation`, `AiMessage`,
    `{Create,List,Update}AiConversation*`. The six retired JSON Schemas are
    dropped from `json-schema.manifest.json` (deliberate retirement, #2978).
  - `DEFAULT_AI_ROUTES` → deleted, and `getDefaultRouteRegistrations()` returns 8
    groups instead of 9. It declared the three phantom endpoints and had no
    runtime consumer; re-declaring the real ones here would recreate the same
    illusion, since they are mounted from another repo.
  - `AiProtocol` (`aiNlq?` / `aiSuggest?` / `aiInsights?`) → deleted. Nothing
    implemented it and nothing dispatched through it. The real server contract is
    `IAIService` + `IAIConversationService` in `@objectstack/spec/contracts`.

  **The guard.** `/api/v1/ai/` becomes a bounded prefix exemption in the capstone
  (#3642) alongside the control plane — bounded from both ends: only `ai.*` may
  use it, and the namespace must still be reaching it. That is not a
  wave-through. The reachability check lives where the routes are:
  `cloud`'s `packages/service-ai/src/ai-route-ledger.conformance.test.ts` reads
  the table `buildAIRoutes()` returns and drives this SDK against it, so an
  `ai.*` URL that stops resolving fails a test in the repo that mounts it. The
  wildcard-only bound stays **0** — these URLs never touch the `* /ai/**` row,
  which is what certified three dead methods for years.

  The four replaced client tests are worth naming: they mocked `fetch` and
  asserted the URL the client _built_, never that anything answered it, and
  passed for years against endpoints that did not exist. The new ones assert only
  what this repo can honestly know — verb, path, and the body decisions the SDK
  makes for you (`stream: false` on `chat`, the 204 on `delete`, SSE frame
  parsing) — and leave "does it resolve" to the ledger next to the routes.

- 9f060e5: chore(deps)!: better-auth 1.7.0-rc.2 (account identity restructuring) + the
  production-dependency batch from #3517

  **better-auth 1.7.0-rc.1 → 1.7.0-rc.2** across the family (`better-auth`,
  `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/sso`, and the
  adapter/telemetry overrides). `@better-auth/scim` deliberately stays on
  1.7.0-rc.1 — rc.2 replaces its whole model (code-defined connections; the
  `scimProvider` model and the generate-token endpoint are gone), which is a
  feature migration, not a version bump. Its peer range accepts rc.2 core, and the
  advisory that forced the original pin (GHSA-j8v8-g9cx-5qf4) is still fixed.

  **BREAKING — account identity.** better-auth renamed `account.accountId` to
  `account.providerAccountId` and added a REQUIRED `account.issuer`; sign-in now
  resolves accounts by `(issuer, providerAccountId)`.

  - FROM `fields: { accountId: 'account_id' }` → TO
    `fields: { issuer: 'issuer', providerAccountId: 'account_id' }`. The provider
    account id keeps its `account_id` column — only the better-auth-side name
    moved — and `sys_account` gains an `issuer` column.
  - FROM `internalAdapter.createAccount({ providerId, accountId, … })` → TO
    `createAccount({ providerId, issuer, providerAccountId, … })`. A local
    password account carries the issuer better-auth mints for itself,
    `local:credential`.
  - FROM `client.auth.accounts.unlink({ providerId, accountId })` → TO
    `unlink({ accountId })`, where `accountId` is now the account ROW id (the `id`
    from `accounts.list()`), matching better-auth's narrowed body.
    `accounts.list()` returns `issuer` + `providerAccountId` in place of
    `accountId`.

  **Existing deployments:** rows written before 1.7 have no issuer and are
  invisible to sign-in until stamped. The auth plugin now runs an idempotent
  boot-time backfill that stamps what it can derive — `local:credential` for
  password accounts, `local:oauth:<providerId>` for configured social providers,
  and the registered IdP's real `iss` from `sys_sso_provider` for federated ones.
  Accounts from a federated IdP that is no longer registered cannot be derived;
  they are logged with their provider id and row count rather than guessed, and
  those users cannot sign in through that provider until the row is stamped with
  the IdP's issuer or removed so a fresh login re-links it.

  **Also required by 1.7:** `SecondaryStorage` gained two mandatory methods, both
  now implemented over the kernel cache service — `getAndDelete` (single-use
  verification values) and `increment` (fixed-window rate-limit counter;
  `rateLimit.storage: 'secondary-storage'` throws at boot without it).

  The rest of #3517's production-dependency batch rides along: `@oclif/core`
  4.13.0, `@hono/node-server` 2.0.12, `hono` 4.12.32, `tar` 7.5.22, `jose` 6.2.4,
  `pinyin-pro` 3.28.2, plus the private docs app's fumadocs/next/react bumps.

- a137bbc: feat(client)!: remove the `ai` namespace — three methods, none of which ever worked (#3718)

  `client.ai` held exactly three methods, and **no server in any repo has ever
  mounted the URLs they build**:

  | Removed              | Built                      | Why it 404ed                                                                                                                                                   |
  | -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `client.ai.nlq`      | `POST /api/v1/ai/nlq`      | declared in `DEFAULT_AI_ROUTES`, which has no runtime consumer — only the spec's own test reads it; `aiNlq?` is an optional protocol method nothing implements |
  | `client.ai.suggest`  | `POST /api/v1/ai/suggest`  | same                                                                                                                                                           |
  | `client.ai.insights` | `POST /api/v1/ai/insights` | same                                                                                                                                                           |

  Found by the AI route ledger (#3718, in `cloud`, where `service-ai` lives),
  which enumerates the table `buildAIRoutes()` returns and matches the SDK's URLs
  against it. The two sets are **disjoint**: the real AI surface is 12 routes —
  `chat`, `chat/stream`, `complete`, `models`, `status`, `effective-model` and six
  `conversations` routes — and the SDK expressed none of them.

  **Removed, not deprecated.** A typed method that always throws is worse than no
  method: it costs a runtime round-trip to discover, where absence is a compile
  error. No working code can break, because there was no working behaviour. This
  lands in the v17 major `@objectstack/client` is already taking, which is the
  right window for a breaking removal rather than a reason to defer one.

  Expressing the real surface is tracked on #3718 as **new** API, not a rename of
  what was removed. For chat, `useChat()` (`@ai-sdk/react`) already speaks the
  Data Stream Protocol `POST /api/v1/ai/chat` serves.

  Also removed: the `AI_PLANE` exemption added to the capstone hours earlier
  (#3727). With no method targeting `/api/v1/ai/`, an exemption there is a hole
  with nothing to cover — the wildcard-only bound stays `0` and now reaches 0
  with nothing exempted to get there.

  The four AI tests in `client.test.ts` are **replaced, not deleted**. They were
  the exact shape this audit keeps finding behind green suites: mock `fetch`,
  assert the URL the client _built_, never assert that anything answered it. They
  passed for years against three endpoints that did not exist. The replacement
  asserts the one thing worth defending — the namespace is gone and must not
  return without a route behind it.

  `Ai{Nlq,Suggest,Insights}{Request,Response}` are still re-exported straight
  from `@objectstack/spec/api`, so anyone holding those types keeps them.
  Retiring the spec-side declarations is a separate change.

  Docs corrected: `client-sdk.mdx` carried three copy-pasteable examples that
  404ed, and `plugin-endpoints.mdx` had the AI surface **inverted** — it tabled
  the three phantom routes and explicitly denied `/ai/chat`, which is mounted. It
  now lists the 12 real ones.

### Minor Changes

- 6fdc5c6: feat(client,spec): `ai.agents.*` and `ai.pendingActions.*` — the AI routes the SDK could not reach (#3718)

  #3718 deleted three `client.ai.*` methods whose URLs no route had ever mounted,
  then expressed the surface that does exist. It expressed **one** builder's worth
  of it. `service-ai` mounts seven; the audit that widened its ledger
  (objectstack-ai/cloud#903) counted **ten** routes the SDK cannot reach, nine of
  which had simply never been counted.

  This closes the six with the strongest evidence: `objectui` already ships
  product on them, over URLs it builds by hand because there was nothing to call.

  **`ai.agents`** — `/ai/chat` talks to the environment's default agent; these
  talk to one you name.

  - `agents.list()` — the agents this CALLER may chat with. The route filters by
    the caller's permissions (ADR-0049), so an empty list is a legitimate answer
    for a seat-less user, not an error to retry.
  - `agents.chat(name, request)` / `agents.chatStream(name, request)` — one route,
    two methods, mirroring `ai.chat` / `ai.chatStream` rather than inventing a
    third shape for the same endpoint. `chat` forces `stream: false` for the same
    reason `ai.chat` does: the route streams by default, so leaving the flag to
    the caller means the JSON path is the one you have to remember.

  **`ai.pendingActions`** — the human-in-the-loop approval queue. When a tool call
  needs a human decision the turn parks an action instead of executing it, and an
  app embedding the chat has to render and resolve that queue.

  - `pendingActions.list(options?)` — `status`, `conversationId` and `limit` only.
    `AIService.listPendingActions` also accepts `objectName`, but the route never
    forwards it; typing it here would offer a filter that silently does nothing.
  - `pendingActions.get(id)`
  - `pendingActions.approve(id)` — approves **and executes**. Check the returned
    `status`: a tool that fails after approval comes back
    `{ status: 'failed', error }` with HTTP 200, because the approval succeeded
    even though the execution did not. Code that reads only `res.ok` reports a
    failed write as a success.
  - `pendingActions.reject(id, reason?)` — executes nothing.

  Reads and decisions are separately permissioned server-side (`ai:read` vs
  `ai:approve`), so a caller that can list the queue may still be refused on
  approve. Handle the 403; one does not imply the other.

  **Typed from what the routes return**, not from what a client might like them
  to — the failure #3718 exists to punish. The pending-action shape is the
  persisted row, `snake_case` on the wire because that is what it is. Agent rows
  require `capabilities`, because that object is what tells a UI which
  affordances to render.

  The capstone (#3642) exempts `/api/v1/ai/` by prefix and says the evidence lives
  on the other side of the repo boundary. It does: cloud's ledger drives every
  `ai.*` method against the tables its builders really return — and since #903
  that means all seven builders, which is what makes these six routes checkable
  at all. Their routes come from `buildAgentRoutes()` and
  `buildPendingActionRoutes()`, neither of which the ledger could see when the
  exemption was written.

- 0cdb57a: feat(client): `automation.resume()` / `automation.getScreen()` — finish a paused screen flow from the SDK (#3528)

  A `type: 'screen'` flow suspends when it reaches a `screen` node: `execute()`
  returns `{ status: 'paused', runId, screen }` and the run waits for input. The
  second half of that contract — `POST /automation/:flow/runs/:runId/resume` —
  has shipped in the dispatcher since ADR-0019, but the client SDK's automation
  surface stopped at `getFlow` / `execute` / `listRuns` / `getRun`. Anything built
  on the SDK could therefore _start_ a screen flow and never finish it: the run
  stayed suspended and the only way out was hand-rolling the HTTP call. That gap
  is what stranded the Console's developer "Flow Runs" test runner, where every
  test run of a screen flow orphaned a `paused` row.

  - **`automation.resume(flowName, runId, signal?)`** — posts the collected screen
    values as `inputs` (applied as bare flow variables), plus the approval-style
    `output` / `branchLabel` the dispatcher already accepts. Returns the next
    `{ status: 'paused', screen }` of a multi-step wizard, or the terminal
    `AutomationResult`.
  - **`automation.getScreen(flowName, runId)`** — the screen a paused run is
    waiting on, so a client that did not launch the run (a page reload, another
    tab, an inbox) can render the pending step before resuming.
  - Both are available on the environment-scoped client
    (`client.project(id).automation.*`) as well as the unscoped one.

  Also covers the two dispatcher routes with tests — the resume and screen paths
  had none, including the ordering guard that keeps `/runs/:runId/screen` from
  being swallowed by the `/runs/:runId` run lookup.

- d3f2ff6: feat(client): `actions` surface — the SDK path to server-registered actions (#3563 PR-2)

  `client.actions.invoke(object, action, { recordId, params })` and
  `client.actions.invokeGlobal(action, opts)` dispatch handlers registered via
  `engine.registerAction` (`POST /api/v1/actions/...`). This closes the largest
  gap in the #3563 route audit: the whole `/actions` domain — the documented way
  to expose custom server-side operations — was unreachable from the SDK, and
  every console hand-rolled `fetch` for it. The record id travels in the body,
  which both server URL shapes honor; the handler's own business failure comes
  back as `{ success: false, error }` rather than a thrown exception.

  The route ledger flips all three `/actions` rows to `sdk` and the gap ratchet
  drops 27 → 24. Also takes the documentation-drift findings from the audit:
  the client README no longer documents six methods that do not exist,
  `CLIENT_SPEC_COMPLIANCE.md` is retired to a tombstone pointing at the
  CI-enforced ledger (its "FULLY COMPLIANT" verdict was measured against a
  route table nothing consumes), and the docs-site SDK page documents the new
  surface.

- b7550d6: feat(client): `keys`, `shareLinks`, and `security` surfaces (#3563 PR-3)

  Three more domains the route audit found with zero SDK expression:

  - `client.keys.create({ name?, expiresAt? })` — mints a `sys_api_key`
    (`POST /api/v1/keys`). The raw secret comes back exactly once; `user_id`
    is pinned server-side. There was previously no SDK path to create an API
    key at all.
  - `client.shareLinks.create / list / revoke` — authenticated management of
    record share links. Listing is server-constrained to the caller's own
    links; the public token-consumption routes stay browser-only by design.
  - `client.security.suggestedBindings.list / confirm / dismiss` — the
    ADR-0090 admin surface for package audience-binding suggestions.

  The route ledger flips all seven rows to `sdk` and the gap ratchet drops
  24 → 17.

- 0164f40: feat(client): the final six route-audit gaps — meta drafts/published/FSM + automation descriptors (#3563 PR-5)

  - `meta.getPublished(type, name)` — the published version of a metadata item
    (ADR-0033; compound names pass through unencoded, matching `getItem`).
  - `meta.listDrafts({ packageId?, type? })` — pending drafts the active-only
    lists hide.
  - `meta.getLegalNextStates(object, field, from?)` — ADR-0020 FSM
    introspection ("from here, where can this record go?").
  - `automation.listActions({ paradigm?, source?, category? })` /
    `automation.listConnectors({ type? })` — the ADR-0018/0022 descriptor
    registries backing the Studio designer's pickers.
  - `automation.getRuntimeStatus()` — per-flow enabled/bound engine state.

  With these, the #3563 gap ratchet reaches **0** (from 27): every dispatcher
  route that should be SDK-expressible is, and the conformance guard keeps it
  that way.

- e295ad1: feat(client): the eleven package-lifecycle methods (#3563 PR-4)

  `client.packages` grows from install/enable to the full lifecycle the server
  has shipped for three ADR generations: `update` (manifest edit),
  `publish`, `publishDrafts` / `discardDrafts` (ADR-0033 whole-app draft
  promotion), `listCommits` / `revertCommit` / `rollback` (ADR-0067 commit
  timeline), `revert`, `export`, `adoptOrphans`, `duplicate` (ADR-0070
  portability). All eleven routes existed with no SDK expression — Studio
  reached them via raw fetch.

  The route ledger flips all eleven rows to `sdk` and the gap ratchet drops
  17 → 6 (from 27 at the start of the audit).

- 1003125: feat(client): close the approvals (6) + record-shares (3) REST gaps (#3587 batch 3/5)

  `client.approvals` gains the full request lifecycle beyond approve/reject:
  `recall` (submitter withdraw), `revise` / `resubmit` (ADR-0044 send-back
  round-trip), and the thread interactions `remind` / `requestInfo` / `comment`.
  New `client.shares` namespace for per-record sharing grants: `list` / `grant` /
  `revoke` (204-safe) under `/data/:object/:id/shares`. REST route-ledger
  ratchet: 26 → 17.

- 6e62a93: feat(client): close the sharing-rules (5) + security-explain (2) + search (1) REST gaps (#3587 batch 4/5)

  New `client.shares.rules` sub-namespace for tenant-wide sharing rules
  (M10.17): `list` / `save` / `get` / `delete` (204-safe, grants cascade) /
  `evaluate` (reconcile). `client.security.explain` speaks the ADR-0090 D6
  access-explanation contract via the POST transport (the GET query form is the
  same `ExplainRequestSchema`). Top-level `client.search` covers global
  cross-object search (M10.5). REST route-ledger ratchet: 17 → 9.

- ecda20c: feat(client): close the 8 reports-family REST gaps (#3587 batch 2/5)

  New `client.reports` namespace speaking the plugin-reports REST surface:
  `list` / `save` / `get` / `delete` (schedules cascade), `run`, `schedule`,
  `listSchedules`, `unschedule`. The two DELETE routes return 204 — the client
  methods return `{ deleted: true }` without attempting to parse an empty body.
  Fixed path (`/api/v1/reports` is not in `ApiRoutesSchema`), matching the
  keys / share-links precedent. REST route-ledger ratchet: 34 → 26.

- 6e62a93: feat(client): close the final 9 REST gaps — ratchet 9 → 0 (#3587 batch 5/5)

  `data.clone` (enable.clone duplication) and `data.export` (streaming
  CSV/JSON/XLSX; returns the raw `Response` — a file stream, not a JSON
  envelope). New `email.send` (IEmailService; branch on the returned `status`).
  `analytics.queryDataset` speaks the ADR-0021 REST dataset-query dialect. New
  `datasources.external.*` federation admin: `listTables` / `draft` / `import` /
  `refreshCatalog` / `validate` (ADR-0015 Addendum, 503-degrading). Every REST
  route is now either SDK-expressed or carries a reviewed non-sdk disposition —
  the #3587 gap ratchet rests at ZERO.

- fc968af: feat(client): close the 9 metadata-family REST gaps the #3587 ledger carried (#3587)

  New `meta` surface: `getDiagnostics` (spec-validation sweep), `getReferences`
  (reverse references), `getBookTree` (ADR-0046 §6 spine resolution), `getAudit`
  (ADR-0010 §3.6 protection trail), `publishItem` / `rollbackItem` / `diffItem`
  (ADR-0033 per-item draft lifecycle). The two compound-name routes
  (`GET|PUT /meta/:type/:section/:name`) turned out to be already expressible —
  `getItem`/`saveItem` pass slashes through unencoded — so they are flipped to
  `sdk` with URL-pinning tests instead of new methods (the audit note claiming
  an encoding barrier was wrong; only `deleteItem` encodes). REST route-ledger
  ratchet: 43 → 34.

- 7c7e246: feat(authz): expose the caller's delegable scope — the read half of the
  delegated-administration gate (ADR-0090 D12 / ADR-0105 D8)

  `adminScope` decided writes but could not be READ: `assignablePermissionSets`
  lived only inside `delegated-admin-gate.ts`, so a UI offering "place this
  person in a unit, with these positions" (the D8 scoped-invitation form) had no
  way to narrow its pickers. It would list the whole tree and let the user
  discover the boundary by being refused — which turns an authorization gate into
  a validator and makes the boundary invisible until it bites.

  `ISecurityService.describeDelegableScope(callerContext)` answers it, exposed as
  `GET /api/v1/security/my-delegable-scope` and `client.security.describeDelegableScope()`:

  - `placeableBusinessUnitIds` — union of the subtrees where the caller may place
    people (scopes granting `manageAssignments`);
  - `assignablePositions` — positions whose every distributed permission set the
    caller may hand out (containment check included);
  - `scopes` — the held `adminScope`s with subtrees resolved, for attribution;
  - `isTenantAdmin` — unconstrained, with everything enumerated so a consumer
    renders ONE uniform picker instead of special-casing.

  Computed by the same helpers the write gate enforces with, so an option this
  reports is one `assert()` accepts — a test asserts that agreement directly. It
  NARROWS; the gate still decides.

  Strictly self-scoped: no target-user parameter, so it discloses nothing beyond
  the authority the caller already holds (unlike `explain`, which has one and
  gates it). Fail-closed — unresolvable scopes contribute nothing, a caller with
  no delegated authority gets empty lists, and a deployment without
  `@objectstack/plugin-security` gets 501.

- 094fa34: feat(cli,client)!: drop `os environments create --template` and the
  `template_id` body field — no control plane has ever read them (#3731)

  The CLI advertised `--template` as _"Built-in template id (e.g. crm, todo,
  blank)"_ and forwarded it as `template_id` on `projects.create()`. Nothing
  consumes it: `template_id` / `templateId` appears in **zero** non-test files in
  the `cloud` repo, `sys_environment` has no such column, and the create route
  whitelists what it reads (`displayName`, `organizationId`, `isDefault`,
  `hostname`, `metadata`, …) — `template_id` is not in the list. The
  `blank`/`crm`/`todo` registry the flag named was the `apps/server`
  `createTemplatesRoutePlugin` snapshot, removed when the control plane moved to
  `cloud`; the flag outlived it.

  So the flag was accepted, transmitted, and dropped — no seeding, no error, no
  stored trace. That is worse than the 404 its listing counterpart returned
  (`projects.listTemplates`, deleted in #3702): a 404 tells the caller something
  is wrong, a silently ignored flag reports success.

  **Migration.** `os environments create --template <id>` → drop the flag; it
  never did anything. Starter content comes from the App Marketplace: create the
  environment, then install the package (`sys_package` rows with
  `is_starter = true`, i.e. `client.projects.packages.install(envId, { packageId })`).
  Callers passing `template_id` to `client.projects.create()` should delete the
  property — TypeScript now rejects it, which is the point: an unknown field was
  being silently discarded on the wire.

  Note this is **not** the same `--template` as `os init` / `create-objectstack`
  (`app` / `plugin` / `empty` scaffolds) — those are local scaffolding templates
  and are untouched.

- 5e55739: feat(client)!: delete `projects.listTemplates()` — it targeted a route nothing
  has ever mounted (#3702, #3655 finding)

  `client.projects.listTemplates()` built `GET /api/v1/cloud/templates`. That
  path is mounted by **nothing**: none of the 17 registrars in `cloud`'s
  `cloud-artifact-api-plugin.ts` (91 registrations, enumerated by driving them
  against a capturing mock `IHttpServer`), and nothing in this repo — the string
  occurred exactly once in each repo, at the call itself. Every invocation was a
  404 with a type signature promising a resolved value.

  "Templates" are real as **data** — `sys_package_templates`, the
  `is_starter = true` view over `sys_package`, rendered as a console page — but
  there has never been an HTTP route that lists them, and no caller in either
  repo (nor in `objectui`) used the method. Mounting a route to satisfy a method
  nobody calls is the wrong order: the client's declared shape
  (`{ id, label, description, category? }`) does not match `sys_package`'s
  columns, so picking that mapping is a product decision, not an implementation
  detail. The method returns when a route exists to back it.

  Sixth instance of the `the method exists ≠ the method can be called` class this
  audit family keeps finding, after `analytics.explain` / `analytics.meta`
  (#3584), `meta.getView` (#3611) and `i18n.getTranslations` / `getFieldLabels`
  (#3636) — and the first one only a cross-repo guard could see. The framework
  capstone (#3642) exempts the `/api/v1/cloud/` prefix wholesale, because this
  repo does not serve those routes; `cloud`'s control-plane ledger (#3655) is
  where the mounted set and the SDK are both in scope, and it pins the absence.

  Callers who somehow depended on it were already receiving a 404; read starter
  packages through the `sys_package` view (`is_starter = true`) instead.

- c2d9098: feat(rest/protocol): extend droppedFields write-observability to the bulk paths + client SDK (#3455)

  Follow-up to #3448 (#3431 D2): the single-write PATCH/POST `/data` paths already
  surface LEGALLY-stripped write fields (static `readonly` #2948 / `readonlyWhen`
  #3042 / #3043 create ingress) as `droppedFields`. The **bulk** write paths did
  not — the same strips happened silently on every batched row — and the typed
  client warning + CORS mirror were deferred. This closes those out.

  **Bulk passthrough (metadata-protocol).**

  - `updateManyData` and `batchData` (update/upsert rows) now register a per-row
    `onFieldsDropped` collector and attach the events to that row's result.
  - `createManyData` diffs each supplied row against its #3043-stripped form and
    returns an **aggregated** top-level `droppedFields` (one event per
    object/reason with the union of field names) — its `{ records, count }`
    response has no per-row slot, and the insert-time strip is static-`readonly`
    only, so it is schema-uniform across rows and the aggregate is faithful.
  - `insertManyData` keeps per-row precision, attaching `droppedFields` to each
    outcome.
  - **Correctness fix bundled in:** `updateManyData` and `batchData` never threaded
    the caller's execution `context` to the engine — bulk writes ran context-less,
    so RLS/FLS and `readonlyWhen` evaluated without the caller's principal, and the
    batch create-ingress strip was hard-coded to a non-system context. All engine
    calls in both methods now run under the resolved `context`.

  **Contract (spec).** `BatchOperationResultSchema` gains an optional per-row
  `droppedFields` (covers `updateMany` + `batch`, which alias
  `BatchUpdateResponseSchema`); `CreateManyDataResponseSchema` gains the optional
  aggregated `droppedFields`. Both are omit-when-empty, so existing clients are
  unaffected. `X-ObjectStack-Dropped-Fields` is deliberately **not** emitted for
  batches — one response header cannot express per-row drops, so the per-row body
  field is the canonical bulk channel.

  **Typed client warnings (@objectstack/client).** `CreateDataResult` /
  `UpdateDataResult` gain `droppedFields?: DroppedFieldsEvent[]`, giving the body
  channel a type instead of an untyped property.

  **CORS (@objectstack/hono, @objectstack/plugin-hono-server).**
  `x-objectstack-dropped-fields` is added to the default `Access-Control-Expose-Headers`
  allow-list (kept in lockstep across both Hono CORS sites) so a cross-origin
  browser can read the single-write drop header. The body `droppedFields` remains
  the primary, cross-origin-safe surface — this is a convenience mirror.

  **GraphQL — not applicable (documented).** #3455 lists a GraphQL mutation item,
  but GraphQL has no runtime: `kernel.graphql` is unassigned everywhere and
  `handleGraphQL` returns `501`, and discovery never advertises `/graphql`. There
  is no schema generator or mutation resolver to expose a typed payload field on,
  so there is nothing to wire until a GraphQL engine lands — at which point the
  protocol-layer `droppedFields` is already present and only the GraphQL schema
  projection would remain.

- 88ef03e: fix(spec,client)!: `GetTranslationsRequest` is locale-only — drop the
  `namespace` / `keys` filters no server ever read (#3676)

  `GetTranslationsRequestSchema` declared two optional filters, and the endpoint
  description promised one of them ("...for the specified locale and optional
  namespace"). Neither serving surface read either: the dispatcher domain body
  (`runtime/src/domains/i18n.ts`) takes `parts[1]` / `query.locale`, and
  service-i18n (`i18n-service-plugin.ts`) takes `req.params.locale`. Both return
  the locale's whole bundle. The SDK meanwhile put both on the query string, so a
  caller who passed `keys` to shrink the response shrank nothing and got no
  indication the filter was inert — Prime Directive #10's declared ≠ enforced, the
  same shape #1475 trimmed out of the validation-rule types.

  Trimmed rather than implemented, on three counts:

  - **No consumer.** No call site in this repo or `objectui` passed either field.
    The docs (`content/docs/api/client-sdk.mdx`, `skills/objectstack-i18n/SKILL.md`)
    already documented `getTranslations(locale)` as a full-bundle snapshot, so the
    schema was the outlier, not the docs. The one thing that did exercise them was
    a client test asserting the query string got _built_ — it pinned the phantom
    rather than any behaviour, since no server read what it asserted was sent. It
    is replaced here by its inverse: a regression test that the request carries no
    filter query at all.
  - **`keys` could not deliver what it advertises.** `II18nService.getTranslations`
    (`contracts/i18n-service.ts`) takes only `locale`, so a filter could only be a
    post-filter over an already-materialized bundle. `keys` reads as a payload
    optimization; a post-filter saves wire bytes but none of the server work, and
    widening the contract would break every implementer (`memory-i18n`,
    `file-i18n-adapter`) for a capability with no caller.
  - **`keys` has no defined meaning against the current bundle shape.** Under the
    retired flat `o.`-dotted dialect, `keys: ['o.account.label']` was an obvious
    pick. #3778 settled the tree on one nested `TranslationData` shape, where a
    flat `string[]` is neither a path set nor a group set, and a filtered response
    would have to be rebuilt as a sparse nested tree to stay schema-valid. That is
    a design decision, and nothing is waiting on it.

  `namespace` is the one that got _easier_ — it now lands exactly on
  `TranslationData`'s top-level groups, which is what its own description already
  said ("e.g., objects, apps, messages"). It is still trimmed here: re-adding an
  optional request field is additive and non-breaking the day the Studio's
  per-module views actually need it, whereas shipping an unexercised filter path
  now means dead code with tests to match, and a declared-but-unread field is
  precisely the exemplar the next author copies.

  BREAKING: the two schema fields and the `getTranslations(locale, options?)`
  second parameter are removed with no deprecation cycle. Nothing worked through
  them — a passed filter was silently ignored — so there is no behavior to
  protect. Runtime impact is nil (the fields were optional and now strip); TS
  callers passing them fail to compile, which is the intended signal.

- 7ffc3d3: feat(client,spec)!: delete the 21 dead SDK methods and the four ghost route
  tables that underwrote them (#3612, #3587 finding)

  Five client surface families built URLs that exist on NO server surface —
  not the dispatcher, not `@objectstack/rest`, not the autonomous service
  mounts — so every call was a guaranteed 404:

  - `permissions` (check, getObjectPermissions, getEffectivePermissions)
  - `realtime` (connect, disconnect, subscribe, unsubscribe, setPresence,
    getPresence) — `service-realtime` registers zero HTTP routes and the
    dispatcher deliberately never advertises `/realtime`
  - `workflow` (getConfig, getState, transition)
  - `views` CRUD (list, get, create, update, delete) — no `/ui/views` route
    anywhere
  - `notifications` device/preference helpers (registerDevice,
    unregisterDevice, getPreferences, updatePreferences) — the ADR-0012
    server side was never built

  Each family was underwritten only by an unconsumed spec `DEFAULT_*_ROUTES`
  table — the same disease `DEFAULT_DISPATCHER_ROUTES` had (#3586) — so
  `DEFAULT_PERMISSION_ROUTES`, `DEFAULT_VIEW_ROUTES`, `DEFAULT_WORKFLOW_ROUTES`,
  and `DEFAULT_REALTIME_ROUTES` are deleted with them;
  `getDefaultRouteRegistrations()` now returns 9 registrations.
  `ApiRouteType` loses its client-only `'views' | 'permissions'` extras.

  Kept: `client.events` (explicitly local in-memory buffer, no HTTP),
  `notifications.list/markRead/markAllRead` (dispatcher-served),
  `approvals.*` (ADR-0019 — the real approval decision API), and
  `meta.getLegalNextStates` (the real FSM read).

  Breaking for anyone calling the removed methods — a repo-wide and
  objectui-wide sweep found one consumer (`useClientNotifications`'s dead
  device/preference delegates, trimmed in the objectui companion change);
  shipped as minor per the launch-window convention (cf. #3562/#3581/#3595).
  Re-adding any of these surfaces requires the server route to exist and a
  route-ledger row proving it (#3569/#3609 guards).

### Patch Changes

- 37b1346: feat(storage): surface the sys_file id on upload-complete — ADR-0104 D3 wave 2 (PR-1)

  `POST /api/v1/storage/upload/complete` now returns the opaque `sys_file` id
  (`data.fileId`), and `client.storage.upload()` surfaces it on the returned
  `FileMetadata`. Previously the commit response omitted the id — the caller
  could not learn which id to persist after committing an upload, so a file
  field could never store a reference.

  Additive and non-breaking (new optional `fileId` on `FileMetadataSchema`; the
  client falls back to the presigned id when talking to an older server). This is
  the enabling foundation for file-as-reference; the storage model itself is
  unchanged in this PR.

- 0bab8bb: fix(client,runtime): analytics.meta/explain now call routes that actually exist (#3584)

  The route audit (#3563) ledgered four dispatcher↔client shape mismatches.
  Re-verification showed the two analytics shapes the client spoke —
  `GET /analytics/meta/:cube` and `POST /analytics/explain` — were served by
  **nothing**: not the dispatcher, not `@objectstack/rest`, not
  `service-analytics`. Both methods 404ed against every deployment.

  - `analytics.meta(cube?)` — FROM `GET /analytics/meta/:cube` TO
    `GET /analytics/meta[?cube=<name>]`. The cube argument is now optional; when
    given, the dispatcher threads it into `AnalyticsService.getMeta(cubeName?)`,
    which always supported the filter. Responses now use the dispatcher envelope
    (`{ success, data }`).
  - `analytics.explain(payload)` — FROM `POST /analytics/explain` TO
    `POST /analytics/sql` (the dispatcher's SQL dry-run route, backed by
    `generateSql`). Method name unchanged.

  No migration is expected in practice: a method that unconditionally 404ed can
  have no working callers (none exist in objectstack or objectui). Anyone who
  had hand-rolled fetches against the imaginary shapes should switch to the
  routes above.

  The two storage rows from the same audit are deliberately NOT reshaped: the
  presigned/chunked protocol the SDK speaks is registered autonomously by
  `service-storage` on any http-server and stays canonical; the dispatcher's
  bare `POST /storage/upload` / `GET /storage/file/:id` are reclassified in the
  route ledger as a `server-only` low-level compat surface.

- 984396b: test(plugin-auth): enumerate better-auth's route table — the `/auth/**` wildcard becomes 55 exact rows (#3656)

  The widest hole the #3642 capstone measured. That guard reports how many SDK
  calls match only a `**` prefix family rather than a resolvable route, and the
  answer was 60 of ~196 — with 54 on `* /auth/**`, the largest and most
  security-relevant namespace in the client. `auth.me` builds
  `/api/v1/auth/get-session`; a prefix claim cannot tell you better-auth still
  calls it that, and better-auth is a third-party dependency on its own release
  cadence (this repo already chased its 1.7 column drift in #3624 / #3647).

  `plugin-auth` mounts it with a single catch-all, so there are no per-route
  registration calls to capture the way tranche 3 captured
  `registerStorageRoutes`. The seam is `auth.api`: every better-auth endpoint
  carries `.path` and `.options.method`, so a live instance is the route table.

  `auth-route-ledger.ts` reads it, in two halves checked differently on purpose:

  - **55 reviewed rows** — every route the SDK calls, each naming its client
    method, checked strictly against the live table. This is the rename detector.
  - **129-path mounted-surface inventory** — checked for exact equality both
    ways, so a version bump that adds publicly-mounted auth endpoints becomes a
    reviewable CI diff. Machine-maintained rather than reviewed prose: demanding
    a rationale for all 129 would make every better-auth upgrade a hundred-row
    review and the ledger would rot into rubber-stamping.

  Enumeration is config-dependent, so the inventory is pinned at the
  configuration enabling every plugin the SDK targets — the maximal surface —
  with the participating `OS_*` env vars cleared so a developer's shell cannot
  produce a spurious diff. Mutation-checked: renaming a ledgered route fails the
  suite naming it.

  The capstone guard now includes this ledger in its union and prefers exact rows
  over wildcard families when matching — without that ordering fix every
  `/auth/*` URL would still have been absorbed by `* /auth/**` and the new ledger
  would have changed nothing. Wildcard-only matches fall **60 → 3**; the ratchet
  moves with them. What remains is `* /ai/**`, whose routes `service-ai` builds
  at plugin start.

  No runtime change: a ledger, a guard, and the header/audit-doc notes.

- 57a3bb3: fix(automation,approvals): the run-resume route is gated by the node the run is parked on (#3801)

  `POST /api/v1/automation/:name/runs/:runId/resume` forwarded a caller-supplied
  `{ inputs, output, branchLabel }` straight into `AutomationEngine.resume`, and
  `resumeInternal` validated **machine state only** — the concurrent-resume latch,
  the run exists, the flow exists, the suspended node still exists. Nothing asked
  _who was calling_.

  Approval nodes suspend and resume through exactly that mechanism. So a resume
  carrying `branchLabel: 'approve'` walked the approve edge with **no approver
  check, no `sys_approval_action` row and no status mirror** — the
  `sys_approval_request` row and the run then disagreed permanently. The only
  thing standing between the route and the approvals rules was convention; the
  showcase spelled it out in a comment ("decide via the approvals API, never a raw
  engine `resume`"), and a comment in an example is not an access control.

  Removing the route was not the fix: it is load-bearing for **screen flows** —
  the UI flow-runner posts `{ inputs }` there to advance a paused `screen` node.
  The gate therefore keys on **what the run is parked on**:

  - `ActionDescriptor.resumeAuthority` (`'any'` | `'service'`, default `'any'`) —
    a pausing node declares who may continue it. `approval` declares `'service'`.
  - The engine refuses a `'service'` suspension unless the signal carries
    `RESUME_AUTHORITY_SERVICE` (`@objectstack/spec/contracts`), a **symbol** the
    owning service stamps in-process — a JSON body can never produce one, so the
    transport cannot forge it. `ApprovalService` stamps it on the tail of a
    decision it has already authorized and recorded.
  - The gate follows a **subflow** pause down to the child the signal would
    actually reach, so resuming the parent is not a way around it.
  - Refusal returns `{ success: false, code: 'forbidden' }` and the route answers
    **403**. Nothing is consumed — the request stays pending and the run stays
    parked, so the real decision still lands.

  `screen` and `wait` pauses are unchanged, as is every path that already went
  through the approvals API. What changes for consumers:

  - **FROM:** finishing an approval with
    `client.automation.resume(flow, runId, { branchLabel: 'approve' })`
    **TO:** `client.approvals.approve(requestId, …)` (or `.reject` / `.recall`).
    The old call now answers 403 and changes nothing.
  - Registering your own pausing node whose continuation belongs to a service
    rather than to whoever holds the run id? Declare `resumeAuthority: 'service'`
    on its descriptor and stamp `RESUME_AUTHORITY_SERVICE` on the signal from that
    service.

  A suspension now records the node type that produced it
  (`SuspendedRun.nodeType` / `sys_automation_run.node_type`), captured at suspend
  time so a flow republished mid-pause cannot re-type the node out from under the
  gate; rows written before this fall back to the flow definition.

- 1b717e5: test(client): close the route audit's reverse direction — every SDK URL must match a route some surface mounts (#3642)

  The capstone of the #3563 route audit. The dispatcher (#3563), REST (#3587) and
  service-mount (#3636) ledgers all run server → client: enumerate what a surface
  mounts, demand a reviewed disposition, and for `sdk` rows demand the named
  client method exists. None of them asked the reverse question — does the URL
  the client _builds_ match anything a server _mounts_? — so a method could name
  a real function, carry a green ledger row, and 404 everywhere.

  That shipped four times, found one at a time by hand: `analytics.explain` and
  `analytics.meta` (#3584), `meta.getView` (#3611), and `i18n.getTranslations` /
  `getFieldLabels` (#3636) — the last pair having carried green `sdk` rows since
  tranche 1.

  `client-url-conformance.test.ts` drives every method on a real client with a
  recording `fetch` and matches each captured URL against the union of all four
  ledgers. A real drive rather than a hand-written "method X targets route Y"
  table, because such a table is an assertion _about_ the code that the code can
  drift away from — the exact failure being fixed. Mutation-checked: re-injecting
  the #3636 dialect bug fails the suite.

  The sweep's own completeness is asserted, since that is what rots silently — a
  new method must be driven or declared `NON_HTTP` with a reason; a driven method
  emitting zero requests fails (stale placeholder args are how a sweep quietly
  stops covering anything); a URL containing `undefined` fails; and the
  `__api-endpoint` `(unmatched)` catch-all is excluded from the pattern set so it
  cannot match everything and make the suite vacuous.

  196 of ~219 methods matched. Two bounds are reported rather than papered over:
  `/api/v1/cloud/*` (23 `projects.*` methods) belongs to the sibling `cloud` repo
  and is exempt by prefix, bounded so no other namespace can use it (#3655); and
  60 of ~196 matched calls rest only on a `**` prefix claim rather than a
  resolvable route — 54 of those on `* /auth/**` — a count the guard ratchets so
  it can only shrink (#3656).

  No runtime change: this is a guard plus the ledger-header and audit-doc notes
  recording what it does and does not cover.

- 16adb3c: fix(rest,client)!: reconcile the two REST↔client mismatches the #3587 audit
  ledgered (#3610, #3611)

  **#3610 — `POST /api/v1/packages` publish-vs-install collision.** The REST
  package registrar claimed the bare `POST /packages` for _marketplace publish_
  (`{manifest, metadata}`), while the dispatcher packages domain gives the same
  verb+path _install_ semantics — and REST registers first in the production
  stack (first-match-wins), so every `client.packages.install` call landed on
  the publish handler and 400'd. Marketplace publish moves to
  `POST /api/v1/packages/publish` (breaking for direct callers; a repo-wide and
  objectui-wide sweep found zero). The dispatcher's `POST /packages/:id/publish`
  (ADR-0033 draft publish) is two segments — different shape, no clash. The
  dispatcher already writes both stores on install (`protocol.installPackage`)
  and fully uninstalls on DELETE (`protocol.deletePackage`), so the remaining
  REST GET/GET/DELETE shadows stay — they are compatible.

  **#3611 — UI view dialect split.** `meta.getView` spoke the `?type=` query
  dialect that only the dispatcher `/ui` domain understands; the REST surface
  mounts only the path form `/ui/view/:object/:type`, so the query form 404'd
  wherever REST serves (e.g. project-scoped bases). The client now sends the
  path form both surfaces accept; a URL-pinning test keeps it that way.

  REST route ledger updated: the two `mismatch` rows are resolved (packages
  publish row is `server-only` publisher tooling; the ui row flips to `sdk`).
  The ledger now carries zero mismatches.

- 3d5f726: feat(rest): route audit tranche 2 — the REST surface gets its own ledger +
  conformance guard (#3587, follow-up to #3563)

  The dispatcher tranche closed its 27 gaps and guards them (#3569…#3579), but
  `@objectstack/rest` mounts a second, larger surface the client also reaches —
  89 routes, never audited. `rest-route-ledger.ts` now records a reviewed
  disposition for every one of them (38 sdk, 43 gap, 3 server-only, 3 public,
  2 mismatch), and the guard is real enumeration on both sources: RouteManager
  routes via the `getRoutes()` introspection seam, and the two
  RouteManager-bypassing registrars (`package-routes.ts`,
  `external-datasource-routes.ts`) via captured mock-server registrations — no
  pinned-by-hand list. The client half
  (`rest-route-ledger-coverage.test.ts`) verifies every claimed method exists;
  a 43-gap ratchet is wired into CI. Every guard direction was negative-tested.

  Notable dispositions the audit surfaced: `POST /api/v1/packages` is a
  publish/install shape collision between REST and the dispatcher (REST
  registers first and wins) — ledgered `mismatch`; the REST
  `GET /ui/view/:object/:type` path dialect is unreachable by the SDK's
  query-param dialect — ledgered `mismatch`; `service-storage` /
  `service-i18n` mount a third route surface outside `@objectstack/rest`,
  explicitly out of scope here and tracked under #3587.

  No behavior change — data + tests only, plus a scope-note refresh in the
  runtime ledger pointing at the new REST ledger.

- f1a8114: fix(client,service-i18n): ledger the autonomously-mounted service routes, and repair the two i18n calls that reached nothing (#3636)

  Tranche 3 of the #3563 route audit — the last un-audited server surface. The
  dispatcher ledger (#3563) and the REST ledger (#3587) each stop at their own
  package boundary, and two services mount routes outside both: they reach for
  the `http-server` service and register straight on `IHttpServer`, so neither
  `RouteManager` nor `RestServer.getRoutes()` has ever seen them. That left the
  SDK's entire storage surface, plus all of i18n, in the pre-#3563 posture:
  expressed, working, guarded by nothing.

  **Ledgers + guards.** `storage-route-ledger.ts` (10 routes) and
  `i18n-route-ledger.ts` (3) sit next to the registrars that mount them, each
  enumerated for real — the registrar runs against a capturing mock
  `IHttpServer` and its registration calls _are_ the route set, so a new route
  lands with a reviewed disposition or fails CI. The client half is
  `packages/client/src/service-route-ledger-coverage.test.ts`; ledgers cross the
  boundary as relative source imports, never a service→client package edge.

  **Two wire-level 404s fixed.** `i18n.getTranslations` sent
  `/i18n/translations?locale=xx` and `i18n.getFieldLabels` sent
  `/i18n/labels/:object?locale=xx`, while every serving surface — service-i18n's
  mounts, the dispatcher's HTTP mounts, and the `plugin-rest-api.zod.ts`
  contract — mounts only the path form. Neither call could ever be answered.
  Both had carried a green `sdk` row in the dispatcher ledger since tranche 1,
  because that guard asks whether the client _method_ exists, not whether it
  speaks a URL anything mounts. The client now sends the path dialect, the same
  resolution #3611 gave `meta.getView`, and a new suite drives the real client
  at a real router so a revert cannot pass quietly.

  **One response-shape fix.** service-i18n's success bodies omitted the
  `success` flag that `ObjectStackClient.unwrapResponse` keys on, so the SDK
  returned the raw `{ data: … }` wrapper against that provider while returning
  the declared unwrapped shape against the dispatcher — one method, two shapes,
  decided by which plugin mounted the route. Its three handlers now emit the
  `{ success: true, data }` envelope the `i18n` route group declares. `data` did
  not move, so direct body readers are unaffected.

  Storage audited clean: 7 routes SDK-expressed, 3 reviewed `server-only` (the
  browser capability URL objectql stamps into file-field payloads, and the two
  local-driver loopbacks). The chunked-upload family, flagged for triage, turned
  out fully expressed. Both ledgers ratchet `gap` and `mismatch` at zero.

  Filed, not fixed: `GET {base}/_local/file/:key` is built by three call sites
  and mounted by none (#3641); the cross-surface URL conformance guard that would
  have caught all of the above mechanically is the capstone (#3642).

- 48d5a1c: Route ledger + conformance guard for the dispatcher↔client surface (#3563)

  #3528's root-cause class — a route that exists and works while
  `@objectstack/client` has no way to express it — now has an inventory and a
  ratchet. `route-ledger.ts` records the audited disposition of every dispatcher
  route (sdk / gap / server-only / public / dynamic / mismatch);
  The guard is split along the package boundary (a runtime→client edge is a
  build cycle): runtime's `route-ledger.conformance.test.ts` fails when a
  dispatcher domain lands with no ledger entry and ratchets the audited gap
  count (27 at PR-1); client's `route-ledger-coverage.test.ts` fails when a
  ledger entry claims a client method that doesn't exist. Findings and follow-up slicing live
  in `docs/audits/2026-07-dispatcher-client-route-coverage.md`. No runtime
  behavior change.

- 6633337: fix(service-storage): emit the declared success envelope on all eight routes (#3689)

  #3675 moved the **error** bodies of the autonomously-mounted `/api/v1/storage/*`
  routes into the declared `{ success: false, error: { code, message } }`
  envelope and deliberately stopped there: unlike the errors, the success bodies
  were not an additive fix. They were three shapes, none of them carrying the
  `success` flag `BaseResponseSchema` declares and
  `ObjectStackClient.unwrapResponse` keys on —

  | Route(s)                                                                                                                     | Was                 | Now                                |
  | ---------------------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------- |
  | the six upload routes (`/upload/presigned`, `/upload/complete`, `/upload/chunked`, `…/chunk/:i`, `…/complete`, `…/progress`) | `{ data: {…} }`     | `{ success: true, data: {…} }`     |
  | `GET /files/:fileId/url`                                                                                                     | `{ url }`           | `{ success: true, data: { url } }` |
  | `PUT /_local/raw/:token`                                                                                                     | `{ ok: true, key }` | `{ success: true, data: { key } }` |

  — while `storage.zod.ts` declared every one of them as
  `BaseResponseSchema.extend({ data })`, and `PresignedUrlResponse` and friends
  are `z.infer`red from those schemas and published as the SDK's return types.
  The declaration said `success: boolean`; the wire said nothing. It broke
  nothing only because the storage SDK methods returned `res.json()` raw —
  `any`, so TypeScript could not see the gap and nothing relied on the
  declaration. That is the posture i18n was in before #3636, right up until
  something did rely on it.

  **The payload moved on two routes, and that is the breaking part.** A direct
  HTTP caller reading `body.url` from `GET /files/:fileId/url` must now read
  `body.data.url`; one reading `body.ok`/`body.key` from the local adapter's
  `PUT /_local/raw/:token` loopback must read `body.success`/`body.data.key`.
  `ok` is dropped rather than kept beside `success` — it was a second, private
  word for the same thing. The six upload routes are additive: callers already
  destructure `.data`, and a new sibling key changes nothing.

  Every in-repo consumer was fixed first, so the two repos are not coupled by
  merge order:

  - `client.storage.getDownloadUrl()` now reads through `unwrapResponse`, the
    SDK's one standard envelope seam — which strips the envelope when present
    and returns the body untouched when not, so a client either side of this
    server change resolves the same URL. The other storage methods hand back the
    whole envelope by design and were already correct.
  - The console's two attachment openers (`RecordAttachmentsPanel`,
    `ApprovalsInboxPage`) already read `body?.url ?? body?.data?.url`; objectui
    gains tests pinning that tolerance as deliberate.

  Two schemas that were missing are now declared — `FileDownloadUrlResponse` and
  `RawUploadResponse` — and `getDownloadUrl` joins `StorageApiContracts`, which
  it had never been in. That absence is how its shape drifted outside the
  envelope unnoticed. The two `_local/raw/:token` routes stay out of the
  registry on purpose: they are the local adapter's own presign loopback,
  ledgered `server-only` and addressed as an opaque signed URL rather than as an
  API.

  `success-envelope.conformance.test.ts` holds the new shape in place the way
  `error-envelope.conformance.test.ts` holds the error one: every route is
  driven and its body parsed against the **declared schema** it answers to — not
  a restatement — the retired shapes are asserted dead, and the module source is
  scanned so a new route cannot bypass the `sendOk` helper. As with #3675, the
  route ledgers cannot catch this class of drift: they audit which routes exist
  and whether the SDK can address them, not what comes back.

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [587fc91]
- Updated dependencies [1986594]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [db02d47]
- Updated dependencies [0bfdf46]
- Updated dependencies [376a061]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ea2bc5]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [2fa4ca1]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [de9af8a]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [dac6a08]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [0045682]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [67452d1]
- Updated dependencies [0fc6219]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [5ac93d4]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [7687f7b]
- Updated dependencies [1659072]
- Updated dependencies [abceb0d]
- Updated dependencies [0c302a7]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0
  - @objectstack/core@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0

## 16.0.0

### Minor Changes

- 9ccd1e9: feat(client): typed `data.batchTransaction()` for the atomic cross-object batch (#1604 / ADR-0034 item 4)

  Adds `client.data.batchTransaction(operations)` (and the environment-scoped
  `client.project(id).data.batchTransaction`) — a typed SDK surface for
  `POST {basePath}/batch`, the all-or-nothing cross-object transactional batch
  that master-detail saves go through. Reuses `CrossObjectBatchOperation` /
  `CrossObjectBatchRequest` / `CrossObjectBatchResponse` from
  `@objectstack/spec/api` (also re-exported from the client for convenience);
  supports `{ $ref: <opIndex> }` intra-batch parent references.

  The method is always atomic and deliberately exposes no `atomic` flag — the
  endpoint rejects `atomic: false` with `400 BATCH_NOT_ATOMIC`. Non-atomic
  per-object bulk writes stay on `data.batch()` / `createMany` / `updateMany`,
  so any best-effort fallback is isolated in the caller's adapter (the ObjectUI
  `masterDetailTx` adapter), not in the SDK.

- bfa3c3f: **Broadcast a `transactionalBatch` capability bit in discovery so clients negotiate the atomic cross-object batch declaratively, instead of runtime-probing 404/405/501 (#3298).**

  The atomic cross-object batch endpoint (`POST {basePath}/batch`, #1604 / ADR-0034 item 4) and its typed SDK surface (`client.data.batchTransaction`, #3271) already shipped, but discovery never told a client whether a backend actually supports it. Consumers (notably ObjectUI's `ObjectStackAdapter`) had to _probe_: fire a `/batch`, read `404`/`405` (no route) or `501` (no runtime transaction), and only then fall back to non-atomic client-side simulation. That is "find out by calling", not capability negotiation — it cannot be decided at connect time and cannot serve as the "minimum backend supports `/batch`" gate that blocks hard-deleting the non-atomic fallback downstream.

  `WellKnownCapabilitiesSchema` gains a required `transactionalBatch: boolean`, and **every** discovery producer fills it honestly (`declared === enforced`), so it never becomes a declared-but-unpopulated bit:

  - **`@objectstack/metadata-protocol`** (`getDiscovery`) — reports whether the runtime engine can honour a transaction (`typeof engine.transaction === 'function'`). The `/batch` handler runs its ops inside `engine.transaction()`, which degrades to a non-atomic passthrough (or 501) without one.
  - **`@objectstack/rest`** (`/discovery`) — ANDs the engine signal with whether it actually mounts the route (`api.enableBatch`), so a server with batch disabled reports `false` even on a transaction-capable engine (never advertise an endpoint that would 404).
  - **`@objectstack/plugin-hono-server`** (standalone discovery) — reports `false`: this minimal surface registers CRUD only and does not mount `/batch` (that ships with `@objectstack/rest`). Under-reporting is the safe direction — a client keeps its correct-but-slower fallback rather than losing atomicity.
  - **`@objectstack/client`** — already normalizes hierarchical `capabilities` to flat booleans, so `client.capabilities.transactionalBatch` is exposed (and now typed) for declarative consumers.

  The bit follows the existing capability semantics: `true` ⟺ the `/batch` route is mounted **and** the runtime can honour a transaction — the exact condition under which the endpoint returns `200` rather than `404`/`405`/`501`. Additive and behavior-preserving; only the discovery payload gains a field.

- 668dd17: **Breaking (npm type surface): retire the vestigial feed contracts + protocol surface (ADR-0052 §5 follow-up, #1959).**

  The `service-feed` runtime was deleted in #1955; `sys_comment` / `sys_activity`
  are the canonical record-collaboration/timeline backend. This removes the dead
  type surface that still pointed at the deleted runtime — every removed method was
  already unreachable (the feed REST route was never mounted → 404; the protocol
  implementation was never wired with a feed service, so `requireFeedService()`
  could only throw). No behavior changes.

  No authorable metadata key is removed (the `feeds:` object capability flag and
  the `RecordActivity` UI component config are unchanged), so `PROTOCOL_MAJOR`
  stays 15 and this ships as `minor` rather than a protocol major.

  FROM → TO migration for every removed export:

  - `@objectstack/spec/contracts` — `IFeedService`, `CreateFeedItemInput`,
    `UpdateFeedItemInput`, `ListFeedOptions`, `FeedListResult` → **removed, no
    replacement**. Comments/activity are plain records: write `sys_comment` / read
    `sys_activity` via the data engine or the REST data API.
  - `@objectstack/spec/api` — `FeedApiContracts`, `FeedApiErrorCode`,
    `FeedProtocol`, and all feed request/response schemas + types (`GetFeed*`,
    `CreateFeedItem*`, `UpdateFeedItem*`, `DeleteFeedItem*`, `AddReaction*`,
    `RemoveReaction*`, `PinFeedItem*`, `UnpinFeedItem*`, `StarFeedItem*`,
    `UnstarFeedItem*`, `SearchFeed*`, `GetChangelog*`, `ChangelogEntry`,
    `SubscribeRequest/Response`, `FeedUnsubscribeRequest`, `UnsubscribeResponse`,
    `FeedPathParams`, `FeedItemPathParams`, `FeedListFilterType`) → **removed**. Use
    the data API against `sys_comment` / `sys_activity` (`/api/v1/data/sys_comment/…`);
    reactions and threaded replies are fields on `sys_comment`.
  - `@objectstack/spec/data` — `FeedItemSchema`/`FeedItem`, `FeedActorSchema`/`FeedActor`,
    `MentionSchema`/`Mention`, `ReactionSchema`/`Reaction`,
    `FieldChangeEntrySchema`/`FieldChangeEntry`, `FeedVisibility`,
    `RecordSubscriptionSchema`/`RecordSubscription`, `SubscriptionEventType`, and the
    `data`-namespace `NotificationChannel` → **removed**. `FeedItemType` and
    `FeedFilterMode` are **kept** (live UI activity-timeline config). For notification
    channels use `NotificationChannelSchema` from `@objectstack/spec/system`.
  - `@objectstack/client` — `client.feed.*` (`list` / `create` / `update` / `delete` /
    `addReaction` / `removeReaction` / `pin` / `unpin` / `star` / `unstar` / `search` /
    `getChangelog` / `subscribe` / `unsubscribe`) and the re-exported feed response
    types → **removed**. One-line fix: use `client.data.*` on `sys_comment` /
    `sys_activity`, e.g. `client.data.create('sys_comment', { object, record_id, body })`
    and `client.data.find('sys_activity', { filters: [['record_id', '=', id]] })`.
  - `@objectstack/metadata-protocol` — `ObjectStackProtocolImplementation` no longer
    implements the 14 feed methods; its constructor
    `(engine, getServicesRegistry?, getFeedService?, environmentId?)` becomes
    `(engine, getServicesRegistry?, environmentId?)`. One-line fix: delete the third
    argument.

### Patch Changes

- 8abf133: **Breaking (discovery response shape): retire the residual feed capability surface (#3180, follow-up to #1959 / ADR-0052 §5).**

  The feed backend was retired long ago; #1959 removed the feed contracts + SDK. This
  removes the last discovery/dispatcher references to it, and fixes a real bug where the
  `comments` capability was permanently `false`.

  - `@objectstack/spec` — `WellKnownCapabilitiesSchema.feed` and `ApiRoutesSchema.feed`
    (`routes.feed`) are **removed**, and the `/api/v1/feed` entry is dropped from
    `DEFAULT_DISPATCHER_ROUTES`. FROM → TO: clients reading `discovery.capabilities.feed`
    or `discovery.routes.feed` → use `discovery.capabilities.comments`; comments/activity
    are served by the generic data API on `sys_comment` / `sys_activity`
    (`/api/v1/data/sys_comment/…`).
  - `@objectstack/metadata-protocol` — `getDiscovery()` no longer emits the always-`false`
    `feed` service/capability. **Bug fix:** the `comments` capability previously keyed off
    the deleted `'feed'` service (so it was permanently `false` after #1955); it now tracks
    the presence of the `sys_comment` object (provided by the always-on audit slate), so
    `declared === enforced`.
  - `@objectstack/client` — the internal `feed: '/api/v1/feed'` route constant is removed
    (it only existed to satisfy the now-removed `ApiRoutes.feed` type; no client code used it).

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [62a2117]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/spec@16.0.0
  - @objectstack/core@16.0.0

## 16.0.0-rc.1

### Minor Changes

- bfa3c3f: **Broadcast a `transactionalBatch` capability bit in discovery so clients negotiate the atomic cross-object batch declaratively, instead of runtime-probing 404/405/501 (#3298).**

  The atomic cross-object batch endpoint (`POST {basePath}/batch`, #1604 / ADR-0034 item 4) and its typed SDK surface (`client.data.batchTransaction`, #3271) already shipped, but discovery never told a client whether a backend actually supports it. Consumers (notably ObjectUI's `ObjectStackAdapter`) had to _probe_: fire a `/batch`, read `404`/`405` (no route) or `501` (no runtime transaction), and only then fall back to non-atomic client-side simulation. That is "find out by calling", not capability negotiation — it cannot be decided at connect time and cannot serve as the "minimum backend supports `/batch`" gate that blocks hard-deleting the non-atomic fallback downstream.

  `WellKnownCapabilitiesSchema` gains a required `transactionalBatch: boolean`, and **every** discovery producer fills it honestly (`declared === enforced`), so it never becomes a declared-but-unpopulated bit:

  - **`@objectstack/metadata-protocol`** (`getDiscovery`) — reports whether the runtime engine can honour a transaction (`typeof engine.transaction === 'function'`). The `/batch` handler runs its ops inside `engine.transaction()`, which degrades to a non-atomic passthrough (or 501) without one.
  - **`@objectstack/rest`** (`/discovery`) — ANDs the engine signal with whether it actually mounts the route (`api.enableBatch`), so a server with batch disabled reports `false` even on a transaction-capable engine (never advertise an endpoint that would 404).
  - **`@objectstack/plugin-hono-server`** (standalone discovery) — reports `false`: this minimal surface registers CRUD only and does not mount `/batch` (that ships with `@objectstack/rest`). Under-reporting is the safe direction — a client keeps its correct-but-slower fallback rather than losing atomicity.
  - **`@objectstack/client`** — already normalizes hierarchical `capabilities` to flat booleans, so `client.capabilities.transactionalBatch` is exposed (and now typed) for declarative consumers.

  The bit follows the existing capability semantics: `true` ⟺ the `/batch` route is mounted **and** the runtime can honour a transaction — the exact condition under which the endpoint returns `200` rather than `404`/`405`/`501`. Additive and behavior-preserving; only the discovery payload gains a field.

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1

## 16.0.0-rc.0

### Minor Changes

- 9ccd1e9: feat(client): typed `data.batchTransaction()` for the atomic cross-object batch (#1604 / ADR-0034 item 4)

  Adds `client.data.batchTransaction(operations)` (and the environment-scoped
  `client.project(id).data.batchTransaction`) — a typed SDK surface for
  `POST {basePath}/batch`, the all-or-nothing cross-object transactional batch
  that master-detail saves go through. Reuses `CrossObjectBatchOperation` /
  `CrossObjectBatchRequest` / `CrossObjectBatchResponse` from
  `@objectstack/spec/api` (also re-exported from the client for convenience);
  supports `{ $ref: <opIndex> }` intra-batch parent references.

  The method is always atomic and deliberately exposes no `atomic` flag — the
  endpoint rejects `atomic: false` with `400 BATCH_NOT_ATOMIC`. Non-atomic
  per-object bulk writes stay on `data.batch()` / `createMany` / `updateMany`,
  so any best-effort fallback is isolated in the caller's adapter (the ObjectUI
  `masterDetailTx` adapter), not in the SDK.

- 668dd17: **Breaking (npm type surface): retire the vestigial feed contracts + protocol surface (ADR-0052 §5 follow-up, #1959).**

  The `service-feed` runtime was deleted in #1955; `sys_comment` / `sys_activity`
  are the canonical record-collaboration/timeline backend. This removes the dead
  type surface that still pointed at the deleted runtime — every removed method was
  already unreachable (the feed REST route was never mounted → 404; the protocol
  implementation was never wired with a feed service, so `requireFeedService()`
  could only throw). No behavior changes.

  No authorable metadata key is removed (the `feeds:` object capability flag and
  the `RecordActivity` UI component config are unchanged), so `PROTOCOL_MAJOR`
  stays 15 and this ships as `minor` rather than a protocol major.

  FROM → TO migration for every removed export:

  - `@objectstack/spec/contracts` — `IFeedService`, `CreateFeedItemInput`,
    `UpdateFeedItemInput`, `ListFeedOptions`, `FeedListResult` → **removed, no
    replacement**. Comments/activity are plain records: write `sys_comment` / read
    `sys_activity` via the data engine or the REST data API.
  - `@objectstack/spec/api` — `FeedApiContracts`, `FeedApiErrorCode`,
    `FeedProtocol`, and all feed request/response schemas + types (`GetFeed*`,
    `CreateFeedItem*`, `UpdateFeedItem*`, `DeleteFeedItem*`, `AddReaction*`,
    `RemoveReaction*`, `PinFeedItem*`, `UnpinFeedItem*`, `StarFeedItem*`,
    `UnstarFeedItem*`, `SearchFeed*`, `GetChangelog*`, `ChangelogEntry`,
    `SubscribeRequest/Response`, `FeedUnsubscribeRequest`, `UnsubscribeResponse`,
    `FeedPathParams`, `FeedItemPathParams`, `FeedListFilterType`) → **removed**. Use
    the data API against `sys_comment` / `sys_activity` (`/api/v1/data/sys_comment/…`);
    reactions and threaded replies are fields on `sys_comment`.
  - `@objectstack/spec/data` — `FeedItemSchema`/`FeedItem`, `FeedActorSchema`/`FeedActor`,
    `MentionSchema`/`Mention`, `ReactionSchema`/`Reaction`,
    `FieldChangeEntrySchema`/`FieldChangeEntry`, `FeedVisibility`,
    `RecordSubscriptionSchema`/`RecordSubscription`, `SubscriptionEventType`, and the
    `data`-namespace `NotificationChannel` → **removed**. `FeedItemType` and
    `FeedFilterMode` are **kept** (live UI activity-timeline config). For notification
    channels use `NotificationChannelSchema` from `@objectstack/spec/system`.
  - `@objectstack/client` — `client.feed.*` (`list` / `create` / `update` / `delete` /
    `addReaction` / `removeReaction` / `pin` / `unpin` / `star` / `unstar` / `search` /
    `getChangelog` / `subscribe` / `unsubscribe`) and the re-exported feed response
    types → **removed**. One-line fix: use `client.data.*` on `sys_comment` /
    `sys_activity`, e.g. `client.data.create('sys_comment', { object, record_id, body })`
    and `client.data.find('sys_activity', { filters: [['record_id', '=', id]] })`.
  - `@objectstack/metadata-protocol` — `ObjectStackProtocolImplementation` no longer
    implements the 14 feed methods; its constructor
    `(engine, getServicesRegistry?, getFeedService?, environmentId?)` becomes
    `(engine, getServicesRegistry?, environmentId?)`. One-line fix: delete the third
    argument.

### Patch Changes

- 8abf133: **Breaking (discovery response shape): retire the residual feed capability surface (#3180, follow-up to #1959 / ADR-0052 §5).**

  The feed backend was retired long ago; #1959 removed the feed contracts + SDK. This
  removes the last discovery/dispatcher references to it, and fixes a real bug where the
  `comments` capability was permanently `false`.

  - `@objectstack/spec` — `WellKnownCapabilitiesSchema.feed` and `ApiRoutesSchema.feed`
    (`routes.feed`) are **removed**, and the `/api/v1/feed` entry is dropped from
    `DEFAULT_DISPATCHER_ROUTES`. FROM → TO: clients reading `discovery.capabilities.feed`
    or `discovery.routes.feed` → use `discovery.capabilities.comments`; comments/activity
    are served by the generic data API on `sys_comment` / `sys_activity`
    (`/api/v1/data/sys_comment/…`).
  - `@objectstack/metadata-protocol` — `getDiscovery()` no longer emits the always-`false`
    `feed` service/capability. **Bug fix:** the `comments` capability previously keyed off
    the deleted `'feed'` service (so it was permanently `false` after #1955); it now tracks
    the presence of the `sys_comment` object (provided by the always-on audit slate), so
    `declared === enforced`.
  - `@objectstack/client` — the internal `feed: '/api/v1/feed'` route constant is removed
    (it only existed to satisfy the now-removed `ApiRoutes.feed` type; no client code used it).

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/spec@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1
- @objectstack/core@15.1.1

## 15.1.0

### Patch Changes

- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [3fe9df1]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [4109153]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
  - @objectstack/spec@15.1.0
  - @objectstack/core@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0
  - @objectstack/core@15.0.0

## 14.8.0

### Patch Changes

- e46169c: 面向最终用户的错误消息去掉调试噪音:REST 数据路由(`mapDataError`)对沙箱 hook/action 抛错解包 `SandboxError.innerMessage`(并对丢失实例的情况正则剥离 `hook 'x' threw: Error: ` 包装,保留 `TypeError:` 等非默认错误名);客户端 SDK 的 `error.message` 不再拼 `[ObjectStack] CODE:` 前缀(code 仍在 `error.code` 上可编程读取)。控制台报错 toast 从 `[ObjectStack] hook 'pm_ref_base' threw: Error: 制作基地被…` 变为只显示业务消息本身;完整调试包装仍写入服务端日志。
- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0
  - @objectstack/core@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0
  - @objectstack/core@14.7.0

## 14.6.0

### Patch Changes

- e4cf774: fix(auth): single-source Console page-URL construction; correct SMS + OAuth-callback landing paths

  Root-cause hardening after the invitation-link fixes. Every user-facing link
  to a Console page is `${origin}${uiBasePath}${path}`, but that composition was
  hand-written at each call site — which is how the scheme / `/_console` prefix
  kept getting dropped one link at a time.

  **plugin-auth**

  - New single-source `getConsolePageUrl(path)` helper; `loginPage`,
    `consentPage`, device `verificationUri` and the invitation accept URL all
    compose through it, so future page links can't drift.
  - Phone-invite SMS now links to the actual Console sign-in page
    (`${origin}${uiBasePath}/login`) via a new `{{loginUrl}}` template variable
    instead of the bare origin. `{{baseUrl}}` is still provided for backward
    compatibility with tenant-overridden templates.

  **client**

  - `signInWithProvider` now defaults `callbackURL` to the current page
    (`window.location.href`) instead of a hard-coded `origin + '/login'`. The
    SDK cannot know the app's mount path (Console lives under `/_console`), so
    returning the user to where they started is the only base-path-correct
    default; it also mirrors `linkSocial`. Pass an explicit `callbackURL` to
    override.

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0
  - @objectstack/core@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0
  - @objectstack/core@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/core@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0
  - @objectstack/core@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0
  - @objectstack/core@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/core@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
  - @objectstack/spec@14.0.0
  - @objectstack/core@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/core@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/core@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0
  - @objectstack/core@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0
  - @objectstack/core@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
- Updated dependencies [4f5b791]
  - @objectstack/spec@12.2.0
  - @objectstack/core@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0
  - @objectstack/core@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [7c09621]
- Updated dependencies [7709db4]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0
  - @objectstack/core@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/core@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0
  - @objectstack/core@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0
- @objectstack/core@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/core@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/core@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/core@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0
  - @objectstack/core@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/core@11.2.0

## 11.1.0

### Minor Changes

- 7087cfe: Remove the unused HTTP framework adapters and the MSW plugin — the open edition ships the **Hono** adapter only.

  The `express` / `fastify` / `nextjs` / `nestjs` / `nuxt` / `sveltekit` adapters and
  `@objectstack/plugin-msw` had **zero internal consumers** and were not dogfooded —
  pure release/maintenance surface (and an untested-integration liability). They are
  removed; `@objectstack/hono` (the adapter actually used, via `@objectstack/client`)
  is kept.

  - Deleted packages: `@objectstack/express`, `@objectstack/fastify`,
    `@objectstack/nextjs`, `@objectstack/nestjs`, `@objectstack/nuxt`,
    `@objectstack/sveltekit`, `@objectstack/plugin-msw` (fixed group 73 → 66).
  - `@objectstack/client`: dropped the `plugin-msw` / `msw` dev usage (MSW test removed).
  - `HttpDispatcher` (the dispatch engine) is now used only by the Hono adapter +
    the internal dispatcher-plugin, so its misleading `@deprecated → createDispatcherPlugin`
    note (createDispatcherPlugin is a kernel plugin, not a drop-in) is corrected.

  Anyone needing another framework adapter can build one on the public
  `HttpDispatcher` / `createDispatcherPlugin` API or maintain it out-of-tree.

### Patch Changes

- Updated dependencies [ce0b4f6]
- Updated dependencies [9ccfcd6]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/core@11.1.0
  - @objectstack/spec@11.1.0

## 11.0.0

### Patch Changes

- 1b00ba2: chore(client): remove dead `projects.*` env-member SDK methods (cloud#533 / ADR-0024 D9)

  Removes `projects.listMembers` / `addMember` / `updateMemberRole` / `removeMember`,
  which called `GET/POST/PATCH/DELETE /api/v1/cloud/environments/:id/members`. Those
  control-plane endpoints were deleted in cloud#533 (retiring `sys_environment_member`),
  so the methods returned 404. Org membership/invites now flow through the better-auth
  `organization` plugin (`organization.inviteMember` / `listMembers` / …); objectui
  already uses `organization.*` and no in-repo callers remained.

  The `membership` field on the `projects.get()` response is unchanged — cloud#533 still
  returns it on the single-env GET (re-sourced to the caller's org `sys_member` role).

- Updated dependencies [ab5718a]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0
  - @objectstack/core@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0
- @objectstack/core@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/core@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0
  - @objectstack/core@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0
  - @objectstack/core@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0
  - @objectstack/core@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0
  - @objectstack/core@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1
- @objectstack/core@9.9.1

## 9.9.0

### Patch Changes

- Updated dependencies [84249a4]
- Updated dependencies [11af299]
- Updated dependencies [d5774b5]
- Updated dependencies [134043a]
- Updated dependencies [90108e0]
- Updated dependencies [9afeb2d]
- Updated dependencies [6bec07e]
- Updated dependencies [601cc11]
- Updated dependencies [575448d]
  - @objectstack/spec@9.9.0
  - @objectstack/core@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0
  - @objectstack/core@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0
- @objectstack/core@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0
  - @objectstack/core@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1
  - @objectstack/core@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0
  - @objectstack/core@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0
  - @objectstack/core@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [b4765be]
  - @objectstack/spec@9.3.0
  - @objectstack/core@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0
  - @objectstack/core@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0
  - @objectstack/core@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1
  - @objectstack/core@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0
  - @objectstack/core@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1
- @objectstack/core@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [c262301]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0
  - @objectstack/core@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0
- @objectstack/core@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0
  - @objectstack/core@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0
  - @objectstack/core@7.7.0

## 7.6.0

### Minor Changes

- 2170ad9: client SDK: add `approvals` namespace; remove dead workflow approve/reject surface (ADR-0019)

  ADR-0019 collapsed approval into Flow: approval is no longer a workflow step but
  a first-class **flow node** that opens a request and suspends the run, with a
  human decision resuming the flow down the matching `approve` / `reject` edge.
  The server already exposes this as a dedicated `/api/v1/approvals` surface
  (`registerApprovalsEndpoints`), but the client SDK still carried the old
  approval-on-`workflow` methods, which pointed at routes that never existed.

  - **`@objectstack/client`** gains a `client.approvals` namespace backed by the
    real REST surface:

    - `listRequests(filter?)` → `GET /approvals/requests` (the "my approvals"
      inbox; filter by `status` (single or array), `object`, `recordId`,
      `approverId`, `submitterId`).
    - `getRequest(id)` → `GET /approvals/requests/:id`.
    - `approve(id, { actorId?, comment? })` / `reject(id, …)` →
      `POST /approvals/requests/:id/{approve,reject}` (records a decision and
      resumes the owning flow run).
    - `listActions(id)` → `GET /approvals/requests/:id/actions` (audit trail).

    The approval runtime types (`ApprovalRequestRow`, `ApprovalActionRow`,
    `ApprovalStatus`, `ApprovalDecisionInput`, `ApprovalDecisionResult`) are
    re-exported so consumers can type the namespace without reaching into
    `@objectstack/spec`.

  - **Removed the dead workflow approve/reject surface.** `client.workflow.approve`
    / `client.workflow.reject` and the backing `WorkflowApprove*` / `WorkflowReject*`
    protocol schemas, types, `IProtocolService` methods, and the `/approve` /
    `/reject` entries in `DEFAULT_WORKFLOW_ROUTES` are gone — approval decisions
    are no longer recorded on a workflow record. `workflow` is reclaimed for state
    machines, so `getConfig` / `getState` / `transition` are unchanged.

  - Discovery advertises the new route key: `ApiRoutesSchema.approvals`.

### Patch Changes

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8fa1e7f]
- Updated dependencies [55866f5]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0
  - @objectstack/core@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0
- @objectstack/core@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1
- @objectstack/core@7.4.1

## 7.4.0

### Minor Changes

- 58b450b: Make metadata labels follow the active UI language without a page refresh (#1319).

  The client now carries the active locale on every request (`Accept-Language`,
  `setLocale`/`getLocale`), the protocol ETag is locale-aware so cached metadata
  no longer collides across languages, and the `client-react` metadata hooks
  refetch when the locale changes. The `apps/account` console wires its router
  locale through so a language switch relabels server-resolved object/field/view
  labels in place instead of leaving the UI half-translated until reload.

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0
  - @objectstack/core@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0
  - @objectstack/core@7.3.0

## 7.2.1

### Patch Changes

- @objectstack/spec@7.2.1
- @objectstack/core@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0
- @objectstack/core@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [47a92f4]
  - @objectstack/spec@7.1.0
  - @objectstack/core@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
  - @objectstack/spec@7.0.0
  - @objectstack/core@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0
- @objectstack/core@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1
- @objectstack/core@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
  - @objectstack/spec@6.8.0
  - @objectstack/core@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1
- @objectstack/core@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0
  - @objectstack/core@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0
  - @objectstack/core@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1
- @objectstack/core@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0
- @objectstack/core@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0
  - @objectstack/core@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0
- @objectstack/core@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0
  - @objectstack/core@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1
- @objectstack/core@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0
  - @objectstack/core@6.1.0

## 6.0.0

### Major Changes

- 944f187: # v5.0 — `project` → `environment` hard rename

  The runtime concept previously called **"project"** (per-tenant business
  workspace; Org → **Project** → Branch hierarchy; per-project ObjectKernel,
  per-project DB, per-project artifact) is now uniformly called
  **"environment"**.

  This is a **hard rename with no aliases, deprecation shims, or compatibility
  layer**. Upgrade requires a coordinated update of CLI, runtime, server, and any
  clients calling the REST API.

  > Note: "project" in the npm / monorepo sense (the framework itself, `package.json`,
  > tsconfig project references, vitest `projects` config) is **unchanged**.

  ## Breaking changes

  ### CLI

  - Flags renamed:
    - `--project` / `-p` → `--environment` / `-e` (`os publish`, `os rollback`)
    - `--project-id` → `--environment-id` (`os dev`)
  - Default local env id: `proj_local` → `env_local`.
  - Env var: `OS_PROJECT_ID` → `OS_ENVIRONMENT_ID`.
  - Command group renamed: `os projects ...` → `os environments ...`
    (`bind`, `create`, `list`, `show`, `switch`).
  - Persisted auth-config key: `activeProjectId` → `activeEnvironmentId`.

  ### HTTP / REST

  - Scoped routes: `/api/v1/projects/:projectId/...` → `/api/v1/environments/:environmentId/...`.
  - Cloud control-plane routes: `/api/v1/cloud/projects/...` → `/api/v1/cloud/environments/...`
    (including `/cloud/environments/:id/artifact`, `/cloud/environments/:id/metadata`,
    `/cloud/environments/:id/credentials/rotate`, etc.).
  - Header: `X-Project-Id` (and lowercase `x-project-id`) → `X-Environment-Id`
    (`x-environment-id`).
  - Route param name in handlers: `req.params.projectId` → `req.params.environmentId`.
  - Hostname-routing and tenant-resolution code-paths use `environmentId` end-to-end.

  ### Runtime / spec

  - Exported symbols (no aliases):
    - `createSystemProjectPlugin` → `createSystemEnvironmentPlugin`
    - `SYSTEM_PROJECT_ID` → `SYSTEM_ENVIRONMENT_ID`
    - `ProjectArtifactSchema` → `EnvironmentArtifactSchema`
    - `PROJECT_ARTIFACT_SCHEMA_VERSION` → `ENVIRONMENT_ARTIFACT_SCHEMA_VERSION`
    - `ObjectOSProjectPlugin` → `ObjectOSEnvironmentPlugin`
    - `createSingleProjectPlugin` → `createSingleEnvironmentPlugin`
  - Plugin identifier strings:
    - `com.objectstack.runtime.objectos-project` → `objectos-environment`
    - `com.objectstack.studio.single-project` → `single-environment`
    - `com.objectstack.multi-project` → `multi-environment`
    - `com.objectstack.runtime.system-project` → `system-environment`
  - Provisioning hook: `provisionSystemProject` → `provisionSystemEnvironment`.

  ### Database / schemas

  - Column renames on `sys_metadata` and `sys_metadata_history`:
    `project_id` → `environment_id`.
  - Column renames on `sys_activity`: `project_id` → `environment_id` (plus index).
  - Object renames in platform-objects metadata: `sys_project` → `sys_environment`
    (lookup targets), `sys_project_member` → `sys_environment_member`,
    `sys_project_credential` → `sys_environment_credential`.
  - Auth-context field: `active_project_id` → `active_environment_id`.
  - JSON schemas under `packages/spec/json-schema/system/`:
    `ProjectArtifact*.json` → `EnvironmentArtifact*.json` (regenerated at build).

  ### Automatic forward migration

  A new migration `migrateProjectIdToEnvironmentId`
  (`packages/metadata/src/migrations/migrate-project-id-to-environment-id.ts`)
  auto-runs from `DatabaseLoader.ensureSchema()` on bootstrap and rewrites any
  existing `project_id` column on `sys_metadata` / `sys_metadata_history` to
  `environment_id` (idempotent, best-effort). Existing rows are preserved.

  The legacy reverse migration `migrateEnvIdToProjectId` is retained verbatim
  for historical / disaster-recovery use; it is **not** auto-run.

  ## Migration guide

  ```diff
  -os publish --project proj_xyz
  +os publish --environment env_xyz

  -curl -H "X-Project-Id: env_xyz" https://api.example.com/api/v1/data/customer
  +curl -H "X-Environment-Id: env_xyz" https://api.example.com/api/v1/data/customer

  -OS_PROJECT_ID=env_xyz os dev
  +OS_ENVIRONMENT_ID=env_xyz os dev

  -import { createSystemProjectPlugin, SYSTEM_PROJECT_ID } from "@objectstack/runtime";
  +import { createSystemEnvironmentPlugin, SYSTEM_ENVIRONMENT_ID } from "@objectstack/runtime";

  -import { ProjectArtifactSchema } from "@objectstack/spec";
  +import { EnvironmentArtifactSchema } from "@objectstack/spec";
  ```

  If you maintain a Cloud control-plane deployment, the `cloud` repository must
  be updated in lockstep to pick up the new plugin identifier strings
  (`single-environment`, `multi-environment`, `objectos-environment`).

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0
  - @objectstack/core@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [b806f58]
  - @objectstack/spec@5.2.0
  - @objectstack/core@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0
  - @objectstack/core@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [2f9073a]
  - @objectstack/spec@5.0.0
  - @objectstack/core@5.0.0

## 4.2.0

### Minor Changes

- 2869891: feat: Optimistic Concurrency Control (OCC) via `If-Match`

  Update and Delete requests now accept an optional version token. When supplied,
  the protocol compares it against the record's current `updated_at` (or `version`
  column when available) and rejects with `409 CONCURRENT_UPDATE` on mismatch,
  preventing silent overwrites when two clients edit the same record.

  **Wire formats** (opt-in, all server- and client-backward-compatible):

  - `PATCH /data/{object}/{id}` — supports `If-Match: "<token>"` header
    _or_ `expectedVersion: "<token>"` body field (body wins when both present).
  - `DELETE /data/{object}/{id}` — supports `If-Match` header _or_
    `?expectedVersion=...` query param.
  - Conflict response: `409 { error, code: 'CONCURRENT_UPDATE', currentVersion,
currentRecord }` so the client can offer Reload / Overwrite / Cancel UX.

  **Behaviour**

  - Missing/empty version → no check (legacy callers unaffected).
  - Record not found during the version probe → no check; the downstream write
    produces a normal `404`.
  - Object has no `updated_at` column → no check (explicit opt-out for objects
    without timestamps).
  - Quoted RFC-7232 tokens (`"…"`) are accepted and unquoted before comparison.

  **Client**

  `client.data.update(resource, id, data, { ifMatch })` and
  `client.data.delete(resource, id, { ifMatch })` now forward the token as an
  `If-Match` header.

  Application-level CAS (findOne + compare in protocol.ts) is used in this slice
  to avoid touching every storage driver. A small TOCTOU window remains; for the
  B2B record-editing latencies this protects against, it is more than sufficient.
  Drivers may later be upgraded to atomic `WHERE id=? AND updated_at=?` writes
  for true CAS without changing the public API.

  Tests: 7 new cases in `protocol-data.test.ts` cover opt-in, match, mismatch,
  quote-stripping, no-timestamps, empty-token, and the delete path.

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0
  - @objectstack/core@4.2.0

## 4.1.1

### Patch Changes

- 5326c6b: Studio developer UX overhaul.

  - **Inspector drawer** (right Sheet, toggle via header button or `]`) with API / Source / Refs tabs that auto-populate from the current resource detail page.
  - **Problems panel** (status bar pill + `[`) that subscribes to object/view/flow/hook changes and surfaces unknown object refs, missing field refs, and broken triggers with deep-links back to source.
  - **Keyboard shortcuts**: `g o|f|v|a|s|p` navigation, `[` problems, `]` inspector, `?` help dialog.
  - **Resource actions menu** (`⋯` on detail page header): Copy as curl / fetch() / `defineX()` TypeScript / Metadata JSON; Open in VS Code; Open API endpoint.
  - **Welcome onboarding** empty-state in the developer overview when a package has no metadata.
  - New `StudioShell` wrapper; `TopBar` gains a `rightSlot` prop for Inspector / Help buttons.

  `@objectstack/client`: surface plain-string `error` bodies (e.g. `RECORD_LOCKED: …`) in fetch error messages instead of swallowing them as `Bad Request`.

  - @objectstack/spec@4.1.1
  - @objectstack/core@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0
  - @objectstack/core@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5
  - @objectstack/core@4.0.5

## 4.0.4

### Patch Changes

- Updated dependencies [326b66b]
  - @objectstack/spec@4.0.4
  - @objectstack/core@4.0.4

## 4.0.3

### Patch Changes

- @objectstack/spec@4.0.3
- @objectstack/core@4.0.3

## 4.0.2

### Patch Changes

- 5f659e9: fix ai
- Updated dependencies [5f659e9]
  - @objectstack/spec@4.0.2
  - @objectstack/core@4.0.2

## 4.0.0

### Minor Changes

- f08ffc3: Fix discovery API endpoint routing and protocol consistency.

  **Discovery route standardization:**

  - All adapters (Express, Fastify, Hono, NestJS, Next.js, Nuxt, SvelteKit) now mount the discovery endpoint at `{prefix}/discovery` instead of `{prefix}` root.
  - `.well-known/objectstack` redirects now point to `{prefix}/discovery`.
  - Client `connect()` fallback URL changed from `/api/v1` to `/api/v1/discovery`.
  - Runtime dispatcher handles both `/discovery` (standard) and `/` (legacy) for backward compatibility.

  **Schema & route alignment:**

  - Added `storage` (service: `file-storage`) and `feed` (service: `data`) routes to `DEFAULT_DISPATCHER_ROUTES`.
  - Added `feed` and `discovery` fields to `ApiRoutesSchema`.
  - Unified `GetDiscoveryResponseSchema` with `DiscoverySchema` as single source of truth.
  - Client `getRoute('feed')` fallback updated from `/api/v1/data` to `/api/v1/feed`.

  **Type safety:**

  - Extracted `ApiRouteType` from `ApiRoutes` keys for type-safe client route resolution.
  - Removed `as any` type casting in client route access.

- e0b0a78: Deprecate DataEngineQueryOptions in favor of QueryAST-aligned EngineQueryOptions.

  Engine, Protocol, and Client now use standard QueryAST parameter names:

  - `filter` → `where`
  - `select` → `fields`
  - `sort` → `orderBy`
  - `skip` → `offset`
  - `populate` → `expand`
  - `top` → `limit`

  The old DataEngine\* schemas and types are preserved with `@deprecated` markers for backward compatibility.

### Patch Changes

- Updated dependencies [f08ffc3]
- Updated dependencies [e0b0a78]
  - @objectstack/spec@4.0.0
  - @objectstack/core@4.0.0

## 3.3.1

### Patch Changes

- @objectstack/spec@3.3.1
- @objectstack/core@3.3.1

## 3.3.0

### Patch Changes

- @objectstack/spec@3.3.0
- @objectstack/core@3.3.0

## 3.2.9

### Patch Changes

- @objectstack/spec@3.2.9
- @objectstack/core@3.2.9

## 3.2.8

### Patch Changes

- @objectstack/spec@3.2.8
- @objectstack/core@3.2.8

## 3.2.7

### Patch Changes

- @objectstack/spec@3.2.7
- @objectstack/core@3.2.7

## 3.2.6

### Patch Changes

- @objectstack/spec@3.2.6
- @objectstack/core@3.2.6

## 3.2.5

### Patch Changes

- @objectstack/spec@3.2.5
- @objectstack/core@3.2.5

## 3.2.4

### Patch Changes

- @objectstack/spec@3.2.4
- @objectstack/core@3.2.4

## 3.2.3

### Patch Changes

- @objectstack/spec@3.2.3
- @objectstack/core@3.2.3

## 3.2.2

### Patch Changes

- Updated dependencies [46defbb]
  - @objectstack/spec@3.2.2
  - @objectstack/core@3.2.2

## 3.2.1

### Patch Changes

- Updated dependencies [850b546]
  - @objectstack/spec@3.2.1
  - @objectstack/core@3.2.1

## 3.2.0

### Patch Changes

- Updated dependencies [5901c29]
  - @objectstack/spec@3.2.0
  - @objectstack/core@3.2.0

## 3.1.1

### Patch Changes

- Updated dependencies [953d667]
  - @objectstack/spec@3.1.1
  - @objectstack/core@3.1.1

## 3.1.0

### Patch Changes

- Updated dependencies [0088830]
  - @objectstack/spec@3.1.0
  - @objectstack/core@3.1.0

## 3.0.11

### Patch Changes

- Updated dependencies [92d9d99]
  - @objectstack/spec@3.0.11
  - @objectstack/core@3.0.11

## 3.0.10

### Patch Changes

- Updated dependencies [d1e5d31]
  - @objectstack/spec@3.0.10
  - @objectstack/core@3.0.10

## 3.0.9

### Patch Changes

- Updated dependencies [15e0df6]
  - @objectstack/spec@3.0.9
  - @objectstack/core@3.0.9

## 3.0.8

### Patch Changes

- Updated dependencies [5a968a2]
  - @objectstack/spec@3.0.8
  - @objectstack/core@3.0.8

## 3.0.7

### Patch Changes

- Updated dependencies [0119bd7]
- Updated dependencies [5426bdf]
  - @objectstack/spec@3.0.7
  - @objectstack/core@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies [5df254c]
  - @objectstack/spec@3.0.6
  - @objectstack/core@3.0.6

## 3.0.5

### Patch Changes

- Updated dependencies [23a4a68]
  - @objectstack/spec@3.0.5
  - @objectstack/core@3.0.5

## 3.0.4

### Patch Changes

- Updated dependencies [d738987]
  - @objectstack/spec@3.0.4
  - @objectstack/core@3.0.4

## 3.0.3

### Patch Changes

- c7267f6: Patch release for maintenance updates and improvements.
- Updated dependencies [c7267f6]
  - @objectstack/spec@3.0.3
  - @objectstack/core@3.0.3

## 3.0.2

### Patch Changes

- Updated dependencies [28985f5]
  - @objectstack/spec@3.0.2
  - @objectstack/core@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [389725a]
  - @objectstack/spec@3.0.1
  - @objectstack/core@3.0.1

## 3.0.0

### Major Changes

- Release v3.0.0 — unified version bump for all ObjectStack packages.

### Patch Changes

- Updated dependencies
  - @objectstack/spec@3.0.0
  - @objectstack/core@3.0.0

## 2.0.7

### Patch Changes

- Updated dependencies
  - @objectstack/spec@2.0.7
  - @objectstack/core@2.0.7

## 2.0.6

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.6
  - @objectstack/core@2.0.6

## 2.0.5

### Patch Changes

- Updated dependencies
  - @objectstack/spec@2.0.5
  - @objectstack/core@2.0.5

## 2.0.4

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.4
  - @objectstack/core@2.0.4

## 2.0.3

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.3
  - @objectstack/core@2.0.3

## 2.0.2

### Patch Changes

- Updated dependencies [1db8559]
  - @objectstack/spec@2.0.2
  - @objectstack/core@2.0.2

## 2.0.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@2.0.1
  - @objectstack/core@2.0.1

## 2.0.0

### Patch Changes

- Updated dependencies [38e5dd5]
- Updated dependencies [38e5dd5]
  - @objectstack/spec@2.0.0
  - @objectstack/core@2.0.0

## 1.0.12

### Patch Changes

- chore: add Vercel deployment configs, simplify console runtime configuration
- Updated dependencies
  - @objectstack/spec@1.0.12
  - @objectstack/core@1.0.12

## 1.0.11

### Patch Changes

- @objectstack/spec@1.0.11
- @objectstack/core@1.0.11

## 1.0.10

### Patch Changes

- Updated dependencies [10f52e1]
  - @objectstack/core@1.0.10
  - @objectstack/spec@1.0.10

## 1.0.9

### Patch Changes

- @objectstack/spec@1.0.9
- @objectstack/core@1.0.9

## 1.0.8

### Patch Changes

- @objectstack/spec@1.0.8
- @objectstack/core@1.0.8

## 1.0.7

### Patch Changes

- ebdf787: feat: implement standard service discovery via `/.well-known/objectstack`
  - @objectstack/spec@1.0.7
  - @objectstack/core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [a7f7b9d]
  - @objectstack/spec@1.0.6
  - @objectstack/core@1.0.6

## 1.0.5

### Patch Changes

- b1d24bd: refactor: migrate build system from tsc to tsup for faster builds
  - Replaced `tsc` with `tsup` (using esbuild) across all packages
  - Added shared `tsup.config.ts` in workspace root
  - Added `tsup` as workspace dev dependency
  - significantly improved build performance
- Updated dependencies [b1d24bd]
  - @objectstack/core@1.0.5
  - @objectstack/spec@1.0.5

## 1.0.4

### Patch Changes

- @objectstack/spec@1.0.4
- @objectstack/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [fb2eabd]
  - @objectstack/core@1.0.3
  - @objectstack/spec@1.0.3

## 1.0.2

### Patch Changes

- a0a6c85: Infrastructure and development tooling improvements

  - Add changeset configuration for automated version management
  - Add comprehensive GitHub Actions workflows (CI, CodeQL, linting, releases)
  - Add development configuration files (.cursorrules, .github/prompts)
  - Add documentation files (ARCHITECTURE.md, CONTRIBUTING.md, workflows docs)
  - Update test script configuration in package.json
  - Add @objectstack/cli to devDependencies for better development experience

- 109fc5b: Unified patch release to align all package versions.
- Updated dependencies [a0a6c85]
- Updated dependencies [109fc5b]
  - @objectstack/spec@1.0.2
  - @objectstack/core@1.0.2

## 1.0.1

### Patch Changes

- @objectstack/spec@1.0.1
- @objectstack/core@1.0.1

## 1.0.0

### Major Changes

- Major version release for ObjectStack Protocol v1.0.
  - Stabilized Protocol Definitions
  - Enhanced Runtime Plugin Support
  - Fixed Type Compliance across Monorepo

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0
  - @objectstack/core@1.0.0

## 0.9.2

### Patch Changes

- Updated dependencies
  - @objectstack/spec@0.9.2
  - @objectstack/core@0.9.2

## 0.9.1

### Patch Changes

- Patch release for maintenance and stability improvements. All packages updated with unified versioning.
- Updated dependencies
  - @objectstack/spec@0.9.1
  - @objectstack/core@0.9.1

## 0.8.2

### Patch Changes

- Updated dependencies [555e6a7]
  - @objectstack/spec@0.8.2
  - @objectstack/core@0.8.2

## 0.8.1

### Patch Changes

- @objectstack/spec@0.8.1
- @objectstack/core@0.8.1

## 1.0.0

### Minor Changes

- # Upgrade to Zod v4 and Protocol Improvements

  This release includes a major upgrade to the core validation engine (Zod v4) and aligns all protocol definitions with stricter type safety.

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0
  - @objectstack/core@1.0.0

## 0.7.2

### Patch Changes

- fb41cc0: Patch release: Updated documentation and JSON schemas
- Updated dependencies [fb41cc0]
  - @objectstack/spec@0.7.2
  - @objectstack/core@0.7.2

## 0.7.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.7.1
  - @objectstack/core@0.7.1

## 0.6.1

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.6.1

## 0.6.0

### Minor Changes

- b2df5f7: Unified version bump to 0.5.0

  - Standardized all package versions to 0.5.0 across the monorepo
  - Fixed driver-memory package.json paths for proper module resolution
  - Ensured all packages are in sync for the 0.5.0 release

### Patch Changes

- Updated dependencies [b2df5f7]
  - @objectstack/spec@0.6.0

## 0.4.2

### Patch Changes

- Unify all package versions to 0.4.2
- Updated dependencies
  - @objectstack/spec@0.4.2

## 0.4.1

### Patch Changes

- Version synchronization and dependency updates

  - Synchronized plugin-msw version to 0.4.1
  - Updated runtime peer dependency versions to ^0.4.1
  - Fixed internal dependency version mismatches

- Updated dependencies
  - @objectstack/spec@0.4.1

## 0.4.0

### Minor Changes

- Release version 0.4.0

## 0.3.3

### Patch Changes

- Workflow and configuration improvements

  - Enhanced GitHub workflows for CI, release, and PR automation
  - Added comprehensive prompt templates for different protocol areas
  - Improved project documentation and automation guides
  - Updated changeset configuration
  - Added cursor rules for better development experience

- Updated dependencies
  - @objectstack/spec@0.3.3

## 0.3.2

### Patch Changes

- Patch release for maintenance and stability improvements
- Updated dependencies
  - @objectstack/spec@0.3.2

## 0.3.1

### Patch Changes

- @objectstack/spec@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies
  - @objectstack/spec@1.0.0

## 0.2.0

### Minor Changes

- Initial release of ObjectStack Protocol & Specification packages

  This is the first public release of the ObjectStack ecosystem, providing:

  - Core protocol definitions and TypeScript types
  - ObjectQL query language and runtime
  - Memory driver for in-memory data storage
  - Client library for interacting with ObjectStack
  - Hono server plugin for REST API endpoints
  - Complete JSON schema generation for all specifications

### Patch Changes

- Updated dependencies
  - @objectstack/spec@0.2.0

## 0.1.1

### Patch Changes

- Remove debug logs from registry and protocol modules
- Updated dependencies
  - @objectstack/spec@0.1.2
