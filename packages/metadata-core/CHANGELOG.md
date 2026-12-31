# @objectstack/metadata-core

## 19.1.0

### Minor Changes

- e4763ed: Clause-②: yes (widening)
  Metadata-protocol: added
  
  The deployment's one organization customization package (ADR-0146 D3) can now be created, and is held as the ADR says.
  
  - **Its ensure door.** `POST /api/v1/packages/ensure-organization-customization` creates the package on the first ask (`201`, `created: true`) and answers it unchanged after (`200`): id `com.objectstack.organization-customization`, namespace `org_customization` (declared, never derived), name "Organization customization", a writable, authored package in the registry and in `sys_packages`. The door reads no body and no query. It is gated like the install door: `manage_metadata`, and under a wall the platform operator alone. A package already installed under the id with another namespace is refused `409` and never adopted. The namespace held by another package is refused `422 NAMESPACE_CONFLICT`. The protocol verb is `ensureOrganizationCustomizationPackage` (`@objectstack/metadata-protocol`), and the SDK method is `client.packages.ensureOrganizationCustomization()`.
  - **Five refused acts.** The package is never disabled, never uninstalled or deleted, never the source of a duplicate, its manifest is never edited over the API, and it is never installed disabled. Each door refuses the act `409 RESOURCE_CONFLICT` before anything is written. The protocol's uninstall guards and the install primitive refuse it too, and a durable disable record for it is not replayed at boot.
  - **A third served verdict.** Package rows (`GET /packages`, `GET /packages/:id`) now carry `uninstallable` beside `writable` and `disableable`. It is the uninstall door's own verdict: `true` for a writable package, and `false` for a read-only one and for the organization customization package, which is writable. Offer Delete from `uninstallable`, never from `writable`. `disableable` is now `false` for that package.
  - **Which doors admit its id.** `POST /api/v1/packages`, the ensure door and the `sys_packages` boot hydration admit the id under `com.objectstack.` only with the namespace `org_customization`. `POST /api/v1/packages` also takes only the manifest the ensure door writes, unchanged: any other name, version, type, dependency or key is refused `400`, and an install over an installed package under the id (`overwrite: true`) is refused `409` as a manifest edit. The marketplace's local install admits it too, writing an export of the package into the deployment's own (see the type-gate changeset). The publish doors, `os doctor`, a duplicate's target and the unmanaged import still refuse it, and their refusal names the ensure door. `@objectstack/metadata-core` exports the predicates (`isOrganizationCustomizationManifest`, `isInstalledOrganizationCustomizationPackage`) and the refusal sentences. The reserved-marker predicate takes `admitOrganizationCustomization`.
  
  "The package" always means the id AND the namespace. A package installed by hand under the id with any other namespace keeps every act it had.
- e3095d5: Clause-②: yes (widening)
  Metadata-protocol: added
  
  The organization customization package (ADR-0146 D3) is offered only for the types it takes, and every door that writes into it now asks the same type gate.
  
  - **Refused creates name it only for a position or a permission set.** A create naming no package is refused `422 WRITABLE_PACKAGE_REQUIRED` with the writable packages it may name (`writablePackages`). The organization customization package is in that list only when the item's type is one it takes, and there it is named first. The MCP `save_metadata_draft` refusal for a missing `package` follows the same rule: it names the organization customization package only for a type it takes, and first. The two answers differ in which other packages they list, in what order and in how many they name.
  - **Move-in asks the type gate.** `POST /api/v1/packages/:id/move-in` into the package refuses an item of another type, `422 WRITABLE_PACKAGE_REQUIRED`, in the same judged answer as its other refusals, and moves nothing.
  - **Rollback and revert ask it too.** Rolling an item back, or reverting a commit, into the package refuses an item of another type with the same code: "Cannot roll back {type} '{name}' into package … Nothing was restored." Such an item can still be deleted. `organizationCustomizationTypeRefusalMessage` takes the verb `'rollback'`.
  - **`admittedTypes` is typed.** The package row's optional `admittedTypes` is an array of metadata type names (`MetadataTypeSchema`), no longer any string.
  - **One verdict for every removal door.** The `uninstallable` docblock now says the duplicate-source and manifest-edit doors answer the same verdict as the uninstall door; a test pins all three.
- d1e10d1: Clause-②: yes (widening)
  Metadata-protocol: added
  
  The organization customization package (ADR-0146 D3) now takes only what it is for, and moves between environments through the doors every package uses.
  
  - **Its type gate.** The package takes positions and permission sets only. A save into it of any other type, as a draft or published, is refused `422 WRITABLE_PACKAGE_REQUIRED` with a sentence naming the type, the item and the two types it takes. So is the publish of such a draft, and a save that names no package but would extend another type's rows already bound to it. Studio, Setup, the CLI, MCP, the in-app AI and move-in all reach this one gate in the save door. Items of another type already in the package can still be deleted.
  - **The types it takes are served.** Package rows (`GET /packages`, `GET /packages/:id`) carry an optional `admittedTypes` on a package that restricts its types: `['position', 'permission']` on the organization customization package, absent on every other row. A create offers a package for a type only where it admits it.
  - **Its export installs.** `POST /api/v1/marketplace/install-local` (and `os package install`) now admits the package's export and writes its permission sets and positions, through the save door, into the target deployment's own organization customization package, created by its ensure door when absent. It is never registered as code. An item the target package holds that the body does not carry is kept, and a body carrying any other type is refused whole (`422`) before anything is written. Every item is asked of the save door before the first is written: if any is refused, one `422 INVALID_METADATA` lists each refused item with the save's own code (`details.refused`) and no item is written, and a write that fails after that check answers failure with the save's own code. The package is kept, never deleted. An unmanaged copy, a dry run and a multi-package artifact carrying the package are refused. The manifest judge accepts the export's own shape (no `type`, no `scope`), and refuses any other name, version, dependency or describing key. `os package install` prints the package its items went into.
  - **The install primitive holds the manifest too.** `installPackage` refuses an admitted install over the installed package (`409`, a manifest edit) and any manifest but the one the ensure door writes (`400`), as `POST /api/v1/packages` already did. `@objectstack/metadata-core` exports `ORGANIZATION_CUSTOMIZATION_ENSURED_VERSION` and `organizationCustomizationTypeRefusalMessage`, and `organizationCustomizationManifestRefusal` takes `{ shape: 'export' }`.
- b2ba440: feat(packages)!: a package author's package can no longer declare a platform namespace, `scope: 'system'` or a `com.objectstack.` id
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered package-platform-reserved-markers-refused -->
  
  **BREAKING** accept-set narrowing of the package install and publish doors. Three manifest values mark a package as the platform's own: a namespace `ManifestSchema.namespace` reserves (`base`, `system`, `sys`), `scope: 'system'`, and an id under `com.objectstack.`. The platform's packages load with the runtime and never come through an install or publish door, but those doors accepted an author's package that carried one, and readers then took it for the platform's (the kernel's permission-set holders, actions kept in scope in every app).
  
  Each door now refuses such a package, naming every marker it carries, and installs or publishes nothing:
  
  - `POST /api/v1/packages` answers `400 INVALID_REQUEST` with the markers in `details.marker` / `details.markers`, judged on the namespace the package ends up holding (a `scope: 'system'` manifest was already refused there by the install manifest's own schema, `400 VALIDATION_ERROR`, before this check). The install primitive under it asks the same predicate, on the namespace the package ends up holding, so every caller of it does too;
  - `POST /api/v1/packages/:id/duplicate`, for the copy's `targetPackageId` and `targetNamespace`, answers `400 INVALID_REQUEST` naming the marker in its message, before anything is copied;
  - the unmanaged import, for its `targetPackageId`, is refused by the same install primitive before its base is written;
  - the local marketplace install, for the package and every package it bundles, answers `400 INVALID_REQUEST` with the markers in `details` (`502` when the marketplace's own snapshot carries the marker);
  - `POST /api/v1/packages/publish` answers `400 INVALID_REQUEST` with the markers in `details`, before the package service is asked;
  - `os package publish` and `os plugin publish` print the same message and exit 1, before anything is uploaded.
  
  A platform app's paired customization package (`com.objectstack.workbench.custom`) is exempt at the install doors: the ensure door derives its id from the base, and it is how an administrator's customization of that app moves between environments. The exemption is read from the door's registry and holds only when the base is under `com.objectstack.` itself, installed, not authored, and not a kernel package (scope `system` or `cloud`); `com.objectstack.custom` is never exempt, and the publish doors and `os doctor`, which hold no registry, exempt nothing. The pair's namespace and scope are still judged. ADR-0146 D3 also fixes the organization customization package's id, `com.objectstack.organization-customization`; it is refused until its own ensure door (#40333) admits it. A kernel base's pair an earlier version's ensure door created stays installed and served, and the boot does not report it.
  
  A package that was installed before this change keeps loading; `os doctor` reports it under `Installed packages` with its markers and the remedy, and the boot logs one warning for each `sys_packages` row that carries a marker. The `os init --template plugin` scaffold now writes `com.example.plugin-<name>` instead of a `com.objectstack.` id, and the REST and client SDK docs use an author's id in their install examples.
  
  `@objectstack/metadata-core` exports `platformReservedMarkerRefusal(manifest, { packageId?, action?, installed? })`, the one predicate the doors, doctor and the boot hydration share, and `@objectstack/metadata-protocol` re-exports it; `platformReservedMarkerError(refusal)` and `isPlatformReservedMarkerError(err)` are its thrown carrier, which an HTTP door recognises to answer the markers in `details`. Fix: `namespace: 'sys'` (or `base`, `system`) → a namespace of your own; `scope: 'system'` → `scope: 'project'`; `id: 'com.objectstack.helpdesk'` → an id under your own reverse domain (`com.acme.helpdesk`). Rebuild the package and install or publish it again. `os migrate meta --from 18` lists the entry `package-platform-reserved-markers-refused`.
- 88ea89f: feat(spec,ui): a field group that places a related list declares its table's columns, its form's columns, its form factor and its totals column
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  **The keys.** A `fieldGroups` entry with `relatedList` takes four new optional keys, each refused at `fieldGroups[i].<key>` on a group without `relatedList`:
  
  - `tableColumns`: the columns of the table the group places on the record page, as field names of the child (`['product', 'quantity', 'amount']`). The table draws them; the list's tab keeps the `relatedLists` entry's `columns`. They win over that entry's `columns` and the child relationship field's `relatedListColumns` for the table.
  - `formColumns`: the columns of the grid the parent's create and edit forms draw for the child, the same strict, name-keyed columns the child relationship field's `inlineColumns` takes. They win over `inlineColumns`.
  - `inlineEdit`: `'grid'` or `'form'`, how the parent's forms edit the child. It wins over the relationship field's `inlineEdit`; with neither, the grid.
  - `amountField`: the child column the grid totals, on the parent's forms and on the record page's edit state. It wins over the relationship field's `inlineAmountField`; with neither, no total.
  
  A key the group leaves out falls back to the relationship field's key, so nothing changes for metadata that does not write the new keys. The layout `columns` refusal on a placing group now points at `tableColumns`.
  
  **Why on the group.** Where a child's table sits, and how it is shown and entered, is the parent's layout. The group is chosen over the `relatedLists` entry because naming a group-placed child in `relatedLists` also gives it a tab, so a table kept deliberately tab-less had no home for its columns. Entry columns and reading columns are two sets because order, quote and invoice lines are entered with other columns than they are read with.
  
  **Served schema.** The placing group's `tableColumns`, `formColumns` and `amountField` name fields of the child, so they are judged against what the caller may read on the child, not on the parent: a caller denied a field of the parent is still served a child column of the same name. A caller denied a field of the child is served the table and form columns without that field, without a form column computed from it, and without a column condition that reads it, and is not served an `amountField` naming it; a list left empty is not served at all, and when the caller's access to the child cannot be determined none of the three is served. Where a key is not served, the forms and the record page use the child relationship field's own key, which is served with the same field removed.
  
  **Studio.** The object metadata form's field-group repeater offers Table Columns, Form Columns, Inline Edit and Amount Field rows.
  
  The relationship-field keys these replace (`inlineColumns`, `inlineEdit`, `inlineAmountField`, and `relatedListColumns` for a placed table) are retired in this same release, so nothing in 19.1 falls back to them: the parse refuses them, and `os migrate meta --from 19.0` moves or deletes each value, as their own entries say.
- 0d137ee: feat(spec): the organization customization package takes shared views
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A shared view of a platform object, such as Users, Organizations or Teams, can be saved into the organization customization package (`com.objectstack.organization-customization`), published, exported and installed into another environment. Before, a save of any view into it was refused with `422 WRITABLE_PACKAGE_REQUIRED`, and the only place left for such a view was a business app.
  
  The package's row now serves `admittedTypes: ['position', 'permission', 'view']`, and a refusal of another type names the three. When a create names no package, this package still comes first for a position or a permission set. For a view it is listed in its ordinary place, because it is a view's home only when the object is the platform's.
  
  A view in it follows the rules of a view in any package. A view of an app's object is refused at publish, because the package declares no dependency on the app, and a view never overrides one the platform ships. An install writes permission sets, then positions, then views. `os package install` names no item types in its success line any more.
  
  `@objectstack/spec/kernel` and `@objectstack/spec/browser-safe` export `isOrganizationCustomizationNamedFirst(type)`, true for the two types the package is named first for.
- 960b871: feat(metadata-protocol): an administrator adds fields to Users and Organizations in the organization customization package
  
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
- 8132f83: feat(spec,ui): a number, currency, percent, formula or summary field can show a word where its value is empty
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #46045
  
  A field takes `nullLabel`: the word shown where the value is `null`, in place of the dash. `{ type: 'currency', nullLabel: 'Unlimited' }` reads "Unlimited" on a record whose limit nobody set. The key is accepted on `number`, `currency`, `percent`, `formula` and `summary` fields and refused on every other type, with a message that names the five.
  
  The word is translated: the field's translation entry takes `nullLabel` (`objects.<object>.fields.<field>.nullLabel`), the server serves it in the reader's language, and `os i18n` lists a missing one.
  
  List cells, phone list cards, the record page, its header highlights, related lists and read-only form fields draw it. A record section keeps such a row in view instead of folding it with the empty ones, and a related list keeps the column.
  
  Display only: the value stays `null` in the API, filters, sorting, reports and exports, and a value the answer does not carry keeps the dash. A formula that cannot be computed also reads `null`, so it shows the word too. A field that declares no `nullLabel` reads as before.
- 783bb9d: **The platform no longer adds `owning_business_unit_id` to any object.** BREAKING for an app that reads, filters or writes that column without declaring it.
  
  17.0.0 to 19.0.0 added the hidden, read-only column to every object whose records have a user or a business unit as owner, and nothing in the platform ever wrote it. The department of a record follows its owner; the company it belongs to is `owning_company_id` (ADR-0117). Where another entry of this release lists `owning_business_unit_id` among the columns the platform adds, it is no longer one of them.
  
  **What changes on an object that does not declare the field.**
  
  - The column is gone from the served metadata, API answers, exports and import templates.
  - A query that names it answers 400 `INVALID_FIELD`. A create or an update that sends it is refused as an unknown field; before, the value was dropped and reported.
  - `os validate`, `os build`, `defineSeed` and the save door report a reference to it as an unknown field.
  - A new database gets no such column. **In an existing one the column stays with its values.** Schema sync does not report it or drop it, `os migrate apply` leaves it, and a runtime pinned to an artifact starts as before. To remove an empty one, drop it by SQL.
  
  **BREAKING, FROM → TO.**
  
  - FROM a stack that uses `owning_business_unit_id` and does not declare it
  - TO `fields: { owning_business_unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Business Unit' } }` on each object whose records your app gives a unit, or no reference at all
  
  One-line fix: declare the field where your app writes values into it, and delete the reference everywhere else. The field you declare takes over the old column with its values. It is an ordinary field of your app: writable, shown on forms, indexed as a reference, taken as an authored link when a roll-up looks for its parent, and cleared from a record when its unit is deleted unless it says `deleteBehavior: 'restrict'`. A public form still leaves the name out. Write the declaration by hand: a copy of the platform's old definition is dropped when the object is saved in Studio.
  
  The value `ownership: 'business_unit'` is retired in the same release (`object-ownership-business-unit-retired`). No permission of the platform read the column, so it opens and closes nothing on its own.
  
  **A row rule of yours that names the column stops granting.** A permission set's row-level rule that reads `owning_business_unit_id` on an object that does not declare it is dropped as a rule on an unknown field. It fails closed: where it was the only rule that applied, those people read and write no records there. Nobody gains any. `os validate` and `os build` report the rule as an error, `rls-predicate-unknown-field`; a running server may say nothing in its log. A sharing rule whose criteria name the column matches no record there, and what it had shared of a record is withdrawn when that record is saved. The fix is the same for both: declare the field on the object.
  
  **For plugin code.**
  
  - Removed: `OWNING_BUSINESS_UNIT_FIELD_DEF` (`@objectstack/spec/data`, `@objectstack/metadata-core`, `@objectstack/objectql`), the `owningBusinessUnit` flag of `resolveInjectedSystemColumns`, and the member `'owning_business_unit_id'` of the type `InjectedSystemColumnName`. Fix: delete the use; there is no column to describe.
  - Added: `PLATFORM_SYSTEM_FIELD_NAMES` (`@objectstack/spec/system`), the names of the columns the platform manages: `SystemFieldName` without `OWNING_BUSINESS_UNIT_ID`. Use it where code asks whether a field is the platform's. `SystemFieldName` keeps the name.
  - Added: `isWithdrawnOwningBusinessUnitColumn` (`@objectstack/spec/data`), which recognises the old definition on a document an earlier version served.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #46180
  
  <!-- adr-0087: registered owning-business-unit-column-no-longer-added -->
- 26b7542: fix(metadata-core,rest,lint)!: hiding a field no longer takes away an action because its handler's code names the field, and handler source is served to authors
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `readable: false` row in a permission set no longer withholds a script action whose handler names that field.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served action, and a served answer has no stored form to convert -->
  
  **BREAKING** narrowing of every answer that carries an action: on the `/meta` reads and inside a package answer or export, the code of a script action (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. No switch restores it for the others. Read an action's code, and export a package you mean to install, as a holder of one of the two. The widening beside it: a field name in a handler's code no longer withholds the action.
  
  **What changes for an app.** An action is withheld from a caller for what that caller would be served of it: any field the declaration names outside its labels and messages. The code of its handler (`body`, or the `handler` function the build lowers into it, with `capabilities`, `timeoutMs` and `memoryMb`) is now the exception (ADR-0106, amendment "an action's handler"). Until now a permission set that hid a field also took away every script action whose code named the field, even in a comment, in a string, or as a key of another object's record: the button was gone from the object document, and a run answered `404`. Now such an action is served to those callers and runs for them, on the console, the REST and runtime action doors and MCP `run_action`.
  
  - **A handler runs as the system.** It reads every field of the record whatever the caller's permission sets say, and what it returns is its author's decision. The record the door hands it (`ctx.record`) is still the caller's own read, without the fields the caller may not read.
  - **What still withholds an action:** a field the caller may not read named anywhere else in the declaration outside its labels and messages: in a param (its `field`, its `name`, a default value, a param under `objectOverride` on the object it names), in `visible`, in `disabled`, as a key of `patch`, in a notice's condition, in `target`, and in every other key. An action the metadata does not show a caller still cannot be run by that caller.
  - **If a button must stay away from some people, say so on the action:** name a capability in `requiredPermissions`. An app that relied on a hidden field to hide a script action needs this one line.
  
  **Two build rules** (`os validate`, `os lint`, the publish gate), both read from the stack's own permission sets, each set on its own, only for the sets that can run the action:
  
  - `security-action-handler-reads-hidden-field` (warning): a set hides a field (`readable: false`), its holders can run a script action on that object, and the handler names the field. Check that the handler returns nothing of the field to a caller who may not read it, or gate the action with `requiredPermissions`. The code is not parsed: a name in a comment or a string counts. Before `os build` it reads the function's own text, after it the bundled code.
  - `security-action-withheld-by-hidden-field` (note): a set hides a field that an action names outside its labels, messages and handler code, so its holders are not shown the action and cannot run it. It names the keys. Nothing to change where that is intended.
  
  `os explain <rule-id>` describes both.
  
  **Handler source is served to authors.** The source of an action's handler is served to authors (`manage_metadata` or `studio.access`); everyone else is served the action without it, and it runs the same. In Studio's action preview a script action served without its code reads "Run inline script body" and shows no code.
  
  A package answer and a package export (`GET /packages/:id`, `/packages/:id/export`, `/packages/export`, `os package export`) carry each action as its own door serves it to the caller, as they do for every item. An export meant to be installed is made by a holder of `manage_metadata` or `studio.access`, so that its script actions keep their code; Studio's Export button is shown to those callers only.
  
  The published `objectstack-ui` skill says the same in its action rules.
- 1a34dfc: feat(spec,metadata-protocol,app-shell): the organization customization package takes the translations of Users and Organizations
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — no published skill lists the types this package takes; `content/docs/data-modeling/object-extensions.mdx` and `content/docs/ui/translations.mdx` carry the rule and are updated here
  
  A field that the platform ships on Users or Organizations, renamed in Studio in a language other than the deployment's source language, is now saved as that language's translation. Readers of that language see the new name on lists, record pages and forms, and every other language keeps the name it had. Before, the new name was stored as the field's own text: readers of the source language saw it, and readers of the language it was typed in did not. A name typed in the source language is the field's own text, as before, unless Studio shows a translation in that language: the edit is then that translation, as on an installed app's object.
  
  `com.objectstack.organization-customization` takes `translation` items for this. Its row serves `translation` in `admittedTypes`.
  
  - **Only Users and Organizations.** Under `objects` an item may hold `sys_user` and `sys_organization`, with any key inside them: the object's own name, its fields and their options. Any other object, and any group beside `objects`, is refused `422 WRITABLE_PACKAGE_REQUIRED` (`422 VALIDATION_ERROR` at an install), and the sentence names those keys. Every door that takes the body asks: a save, a draft save, a publish, a move-in, a rollback, a commit revert and an install.
  - **Undo, export and install carry it.** An install of the package's export writes its translations under the names Studio uses for a rename (`sys_user_fields_zh_cn`), so a name in the file replaces the one the target holds under that item name. A name held in an item that sorts later, such as `zh_cn`, still wins. An item is saved whole over the held one: the answer names each text the file does not carry in `replacedTexts`, with a sentence in `replacedTextsNote`, as it names a removed field in `replacedFields`.
  - **Which of two published translations wins** when both translate one key for one locale: they are merged in the order of their item names, and the later name wins, whichever package holds it. Two items of the same name in two packages had no fixed order; they now go by their package ids, the later one winning.
  
  New names: `strayOrganizationTranslationKeys` (`@objectstack/spec/kernel`) answers the keys of a translation that this package does not take. `organizationCustomizationTypeRefusalMessage` takes the item's body as an optional last argument.
  
  No stored name is converted. A name typed before this change in another language is still the field's own text. To move it, take two steps: save the name again in that language, then open the field in the source language and put its own name right. Until the second step, readers of the source language see the old name.
- 0b23774: feat(metadata)!: the publish door judges a customer agent's skills by the rule its hosted run uses
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up — skills/objectstack-ai/references/agents.md, the `skills` bullet (it says only that a name no skill carries is refused)
  
  A customer agent's `skills[]` names skills by name, and the hosted run resolves each name for the agent's package (ADR-0150 D3): the agent's own package (or its customization pair, which for a module is its App's pair, ADR-0146 D3) first, then a skill held by exactly one package its package declares as a dependency, then a built-in skill. Until now the publish door only asked whether a skill of that name existed anywhere, so an agent could publish with a skill its every run then refused. The two now ask one function, `resolveAgentSkillName` in `@objectstack/metadata-core`, and the door refuses at publish what the run would refuse:
  
  - a skill only a package outside the agent package's declared dependencies holds;
  - a name more than one package in reach holds, or a built-in skill beside a package holder in reach;
  - a skill the agent's own package (or its pair) holds but has switched off (`active: false`). It still holds the name, so no other skill of that name takes its place, and the run fails with "skill switched off";
  - a name that resolves to a skill of another surface (a customer agent takes `ask`-surface skills only).
  
  The door also stops refusing in one case: it now judges the skill a name RESOLVES to, where it used to judge the first catalog row of that name. An agent whose resolved skill is `ask` (for example its own package's) while another holder's same-named `build` skill lists first was refused before and is admitted now, as its run already resolved it.
  
  Each refusal is one finding at `agents[i].skills[j]`, naming the skill, the reason and the packages involved. A skill drafted in the same publish counts as the written package's own. An agent bound to no package is judged environment-wide, as its run resolves it: a name exactly one active holder carries is admitted, a name two package holders carry is refused. For such an agent the environment is its home, so an environment skill of the name that is switched off is refused as `inactive`, the same way as a packaged agent's own skill (a decided case, not left to fall through to a package's or the built-in skill). A registry that cannot produce a package (no `getPackage`) answers "could not be checked" for a name held outside the agent's group, never "outside the dependencies". The door reads the platform's own skill rows beside the served skill list, because that list folds a stored built-in skill into the slot of a package that ships the same name, where the run still reads the built-in one.
  
  New exports of `@objectstack/metadata-core`: `resolveAgentSkillName`, `resolveAgentSkillNames`, `agentSkillCallerScope`, `agentSkillHoldersFromRows`, `agentSkillPackageOf`, `agentSkillUnresolvedSentence`, `agentSkillUnresolvedHint` and their types. `AgentSkillCatalog` of `@objectstack/lint` gains an optional `packages` (the caller's package and the package registry); without it the check is unchanged.
  
  Migration: an agent the door now refuses was already failing every run. Fix the named skill: declare the holding package as a dependency of the agent's package, rename one of two same-named skills, switch the own skill back on, or remove the name from `skills[]`.
  
  <!-- adr-0087: registered customer-agent-skill-unresolved-refused -->
- 90bbb78: feat(metadata-core,rest,objectql,plugin-audit)!: handler source of a hook and of a job is served to authors, as an action's is, wherever the document is served
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic — no key and no accepted value changes; who is served the `source` of a `body` narrows.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served document, and a served answer has no stored form to convert -->
  
  **BREAKING** narrowing of every answer that carries a hook or a job: the code of its handler (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. The stored rows, the activity rows and the record events named below narrow the same way for an action and for the actions an object carries. No switch restores it for the others. Read a handler's code, query the activity stream by its text columns across objects, and export a package you mean to install, as a holder of one of the two.
  
  **Handler source is served to authors.** The rule that holds for an action holds for every metadata item whose document carries a handler's code: an action, a hook, a job, and the actions an object carries. Everyone who may read the item is served the rest of it, and the handler runs the same for everyone.
  
  - **Where it holds.** On the `/meta` reads and inside a package answer or export, as for an action. In the rows of the stored metadata tables (`sys_metadata`, `sys_metadata_history`) read through the data API. In a record event of those tables and of the activity stream (`data.record.*`), which carries no handler source to any subscriber: a subscriber that needs the code reads the stored row as an author.
  - **The activity stream.** A row of `sys_activity` written for a stored metadata item keeps who, when, which item and which action. Everyone but an author is served it without the item's body and without its `summary`, unless the row itself names a type whose document carries no handler (a view, a permission set, a flow). A row that records a change names no type, so the change of any stored item, a view's included, is served that way. A row about any other record is served as before. Those callers may not query the stream by `summary` or `metadata` (403) unless the query names the other objects it is about by equality on `object_name`, whatever rows it would match; a search whose columns the server chooses then leaves the two columns out. Listing the stream without those columns in the question is unchanged.
  - **One rule for every body.** An expression body (`language: 'expression'`) is served like a script body: its `source` to authors. A `body` that is not a script body at all (a text, a list) is served to authors only, whole.
  - `@objectstack/metadata-core` exports the one statement of the rule, seven names: `HANDLER_SOURCE_PLACES` (where a document of each type carries a handler) and `carriesHandlerSources`; `HANDLER_SOURCE_READ_CAPABILITIES` and `handlerSourceWithheldFrom` (who is an author); `withoutHandlerSources`, `withoutHandlerSourcesOfAnyType` and `withheldHandlerSources` (a document as everyone else is served it, and what was left out). A new place in the schema that accepts a script body fails that package's tests until the table names it.
  
  In Studio a hook served without its code reads "Run inline script body" where the code would be, as a script action does in the action preview.
- 0021454: feat(spec,ui): a related list can say which record its rows open (`recordLink`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #46362
  
  A row of a related list opened its own record, whatever the list was for. On a purchase order that lists its bill lines, the reader wants the bill. A list may now name the lookup whose record its rows open:
  
  ```ts
  relatedLists: [
    { list: 'purchase_bill_line', columns: ['purchase_bill', 'product', 'quantity'], recordLink: { recordId: 'purchase_bill' } },
  ]
  ```
  
  - **It is one key in the four places that declare a related list:** an object's `relatedLists` entry, an object extension's `place.relatedLists` entry, the arrangement a `.custom` package holds, and the `record:related_list` page block. It holds for the list's tab and for the table a field group places.
  - **On a computer** the first column and a press elsewhere on the row open that record. Where the first column shows another field, that value is the link, and resting on it names the record ("Purchase bill: PB-000012"). **On a phone** the whole card opens it, and the card is titled by it.
  - **A row falls back to itself** when its lookup is empty or names a record the reader may not open. The answer comes with the rows; no read per row is added.
  - **The row's ⋮ menu has Open**, the row's own record, in every such list, also for a reader who may change nothing. Edit and Delete stay the row's own.
  - **`recordId` is a field of the listed object that holds one record** (`lookup`, `master_detail`, `user` or `tree`). A name that is no such field, one that is not a reference, one that holds several records and a dotted path are refused where the metadata is checked, with what to write instead. `object` is refused by name: the lookup names its object.
  
  A list without `recordLink` is as before.
  
  For hosts: `ObjectGrid` and `ObjectGallery` take `rowRecordLink`, and `DataTableSchema` has the runtime slot `onRowOpen`, which its zod face refuses by name.

### Patch Changes

- f21e44d: fix(metadata-protocol)!: a package's own item of a name another, unrelated package ships is read at its own address
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: registered stored-row-of-an-unrelated-package-is-its-own-item -->
  
  **BREAKING** accept-set narrowing of the read that names no package, for a name an installed package ships while an unrelated package stores an item of the same name. That read (`GET /api/v1/meta/TYPE/NAME`, `/layers`, `/published` and the in-process item and execution reads with no `packageId`) now answers `409 RESOURCE_CONFLICT` (reason `ambiguous-in-environment`), naming both packages in `details.candidates`, where it answered the shipper's item. No switch restores the old behaviour. The fix is to name the package: `GET /api/v1/meta/TYPE/NAME?package=SHIPPER` for the shipped item.
  
  Ruling 7666203447 on #34402 (ADR-0150 D2, ADR-0146 D2): outside a package's dependency closure, two packages each keep their item of a name under their own package id. For the 16 sealed package-scoped types a package can store (flow, action, hook, webhook, mapping, connector, app, page, dataset, analytics_cube, book, tool, skill, ai_context, knowledge_source, and `agent` since ADR-0164 D1 opened it to runtime authoring), the managed seal judged a stored row by its name alone. So package `hr`'s own item `X` was declined as an overlay of package `crm`'s shipped `X`: `?package=hr` served nothing, `hr`'s list left it out, and the boot census (`metadata_sealed_overlay_unserved`) told the operator to delete it.
  
  FROM → TO, for a row of such a package (it ships none of the name, is no shipper's `.custom` pair, declares a namespace that differs from every shipper's, is not a name the platform requests by its bare spelling, does not depend on a shipper when the type is one a declared override applies to, and its body declares no `overrides`), in both registration orders and after a restart:
  
  - `GET /api/v1/meta/TYPE/NAME?package=hr`, `/layers?package=hr` and the execution read at `hr`: `item: null` → the row.
  - `GET /api/v1/meta/TYPE?package=hr`: not listed → listed. `GET /api/v1/meta/TYPE`: the shipper's item only → both items.
  - The read naming no package: the shipper's item (or, for a type whose registry slot the row shadows, the row) → `409` naming both.
  - The boot census: names the row for deletion → silent.
  
  Kept as before (the controls): a shipper's own row, its pair's row, a row of a package sharing the shipper's namespace, a row of a package that declares no namespace or that the registry does not list (or beside a shipper that declares none; an item a stack of several packages holds itself is judged in the namespace the stack declares, see the changeset `44079-own-item-beside-a-stacks-item`), a package-less row, a row declaring `overrides`, and a dependent's row of a type a declared override applies to are judged exactly as before by the reads, except a declined `flow` row bound to a package that neither ships the name nor is a shipper's pair: its own address served its body and now serves no item, and the read naming no package now serves the shipper's flow where it refused naming both (see the changeset `41341-declined-flow-row-no-holder`); for action, hook, webhook, connector, analytics_cube, tool, skill, ai_context, knowledge_source and agent, the registry no longer holds the ones they decline that are bound to a package which neither ships the name nor is a shipper's pair; a shipper's own row and its pair's row stay registered (see the changeset `34402-own-package-item-slot`). `permission` was already read per package (#34224).
  
  The registry slot is judged the same way: see the changeset `34402-own-package-item-slot`. The save, publish and delete doors, and the item's face, are judged the same way too: see the changeset `34402-own-package-item-seal`.
  
  The migration entry `stored-row-of-an-unrelated-package-is-its-own-item` supersedes the first arm of `stored-row-of-a-non-holder-under-two-holders` for such a row: keep it, do not delete it.
- 31b4f79: fix(metadata-protocol): a package saves, publishes, rolls back and deletes its own flow, page, app and other sealed items beside an unrelated package's same-named item
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A package `hr` that saves its own item `X` of a sealed package-scoped type (a flow, action, hook, webhook, mapping, connector, app, page, dataset, analytics cube, book, tool, skill, agent, context pack or knowledge source) while a package `crm` it has no claim on ships `X` was refused `403 NOT_OVERRIDABLE`, "provided by a managed package and is sealed", as if it edited `crm`'s item. The reads already serve `hr`'s item at its own address (see the changeset `34402-own-package-item-reads`). Now the save, the draft save and the draft's publish land as `hr`'s own `X`, and `crm`'s `X` is unchanged and still sealed. Rolling it back, undoing it when a batch publish is refused, reverting the package commit that created it, deleting it and uninstalling `hr` judge it the same way: a delete removes it and says so, never "reset to artifact default", and an uninstall no longer leaves it behind with `PACKAGE_DELETE_PARTIAL` on a type with no overlay channel (flow, action, hook, webhook, mapping, connector, analytics cube, agent). A `_lock` still binds: `hr`'s own item stored with `no-delete` is refused `ITEM_LOCKED` at its delete, and a lock `crm` ships on its `X` binds `hr`'s `X` too. An item read at `hr`'s address no longer reports itself locked: its `editable` and `deletable` are the verdicts a save and a delete addressed to `hr` get, a permission set's included (its save already landed, #34226).
  
  One verdict judges every door: the reads', the registry slot's and now the writes'. A write is `hr`'s own item when `hr` ships none of the name, is no shipper's customization pair, does not meet a shipper under the type's holders-meet rule (a package of the shipper's namespace, a package with no namespace), and, on a type a declared override applies to, does not depend on a shipper (ADR-0146 D2). A stored row whose body declares `overrides` is never an item of its own, so its removal keeps the seal. Every package that ships the name is judged.
  
  Kept as before: every write that reaches a shipped item (one naming no package, one addressed to a shipper, to its customization pair, to a package of its namespace, to a package with no namespace or one the registry does not list, or a dependent's write on a type a declared override applies to; where a stack of several packages holds the shipped item itself, the namespace it is judged in is the one the stack declares, see the changeset `44079-own-item-beside-a-stacks-item`), and the code-only types (`job`, `sharing_rule`, `queue`, `assignment_rule`, `picklist`, `api`), which keep refusing such a save `NOT_OVERRIDABLE`.
  
  The platform's own agents (`ask`, `build`, and the retired `data_chat` and `metadata_assistant`) keep one holder of their name in the own-item verdict: a package's stored row of one of those names is not a second holder, so a read of the platform agent naming no package serves it instead of refusing as ambiguous. `@objectstack/metadata-core` lists them in the new `PLATFORM_REQUESTED_READ_NAMES_BY_TYPE` (with `isPlatformRequestedReadName`), which only that verdict reads: two namespaces' packages that ship one of those agent names register as before, and a read from a caller package resolves them as before.
  
  `@objectstack/objectql`: `SchemaRegistry#packagelessActionsAsideOf(name)` reads the package-less actions of a name kept on other owner keys, which the stored-row heal now asks instead of listing every action. Keep `@objectstack/objectql` and `@objectstack/metadata-protocol` at the same release: beside an older registry without the method, the heal skips the owner-key copies.
- ba0b78a: docs(spec, metadata-core): the organization customization type gate's docblocks name every door that asks it
  
  Clause-②: no
  Metadata-protocol: none
  
  The docblocks of the organization customization package's type gate now name every door that asks it. `ORGANIZATION_CUSTOMIZATION_METADATA_TYPES` (`@objectstack/spec/kernel`) and `organizationCustomizationTypeRefusalMessage` (`@objectstack/metadata-core`) named the save, publish, move-in and install doors, or fewer; they now also name an item rollback and a commit revert, which ask it too. Comments only: no behaviour changes.
- b3f4664: feat(spec): a field declares the field its value is suggested from on a create form (`suggestFrom`)
  
  Clause-②: yes
  Metadata-protocol: added
  
  A field can now declare `suggestFrom: { field, transform }`: a record create form may suggest this field's value from another field of the same object, through a transform from a closed set. A Setup object's machine `name` declares `suggestFrom: { field: 'label', transform: 'slugify' }`, so typing the display name fills the API name, the way Studio's own create doors already do.
  
  - **The transform set is closed** and opens with `slugify` only: Chinese characters romanised as pinyin first, accents dropped, lowercased, every run of other characters one `_`, no leading or trailing `_`, a leading digit prefixed `n_`, at most 64 characters (`Sales Order` → `sales_order`).
  - **A suggestion, not a rule.** The form stops suggesting once the person edits the field, it never runs when a record is edited, and no server door reads it. An import, an API write or a flow that omits the field gets nothing, and the object's own validations still judge the value saved.
  - **Refused at parse** (every door: `defineStack`, `os validate`, the metadata save): an unknown transform or key; the key on a field a person does not write (`readonly`, `uiReadonly`, or computed: `formula`, `summary`, `autonumber`, or a field with an `expression`) or on any field type but `text`; a source that is the field itself or no declared field of the same object.
  - **Field-level security:** a served object schema drops a field's `suggestFrom` when the caller cannot read its source field (`@objectstack/metadata-core`). `@objectstack/driver-sql` classifies the key as presentation: no column changes.
  
  No create form reads the key yet; the console half ships in a follow-up. Until then the declaration is checked and stored, and suggests nothing. Nothing to do for existing metadata.
- 0d1ff1d: feat(spec)!: a relationship field's `inlineEdit`, `inlineColumns` and `inlineAmountField` retire; the parent's placing field group carries them as `inlineEdit`, `formColumns` and `amountField`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: #42177
  
  <!-- adr-0087: registered field-inline-grid-keys-to-placing-group, field-inline-grid-keys-to-placing-group-retired -->
  
  **BREAKING** FROM `field.inlineEdit` / `field.inlineColumns` / `field.inlineAmountField` on a `lookup` or `master_detail` field TO `fieldGroups[].inlineEdit` / `fieldGroups[].formColumns` / `fieldGroups[].amountField` on the parent's field group that places the child (`relatedList`). How the parent's form edits a child is the parent's layout, not the relationship's (ruling 7732150933 on #41407), and since 19.0 a child reaches the parent's form only through such a group, so the three keys move there. Each value moves unchanged. No switch restores the field keys.
  
  - **Refused.** The three field keys are `retiredKey()` tombstones: authoring one fails `tsc` and the parse, with a prescription naming the group key, at `os validate`, `os build` and `os lint`. They were removed in `@objectstack/spec` 19.1.0.
  - **Conversion** (protocol 19, `field-inline-grid-keys-to-placing-group`, applied after `master-detail-amount-field-defaulted` so that entry still reads a child's `inlineAmountField`; `os migrate meta --from 19.0`, stored rows and built artifacts): on a relationship whose parent is in the stack, each value moves onto the group the served parent draws for the child (a `.custom` extension's `fieldGroups`, else the parent's own, else an extension's `place[].group`). Where that group already declares the key, the field's value is deleted and the group's stands. Where no group places the child, the form never inlined it, so the key is deleted with a notice that names the group to add. Where the parent is not in the stack, a source keeps the key and reports a TODO; a built artifact deletes it with a notice naming the group key to write. On a field that is not a relationship, the keys are deleted.
  - **Stored rows** (`applyConversionsToStoredItems`, new in `@objectstack/spec`): the doors that read every stored object row together convert them as one batch, so a stored child row's values land on its stored parent row's placing group (same environment, same state, any package). The boot hydration (`@objectstack/metadata-protocol` `loadMetaFromDb`) and the metadata service's plural read (`@objectstack/metadata` `DatabaseLoader`) serve the moved values without writing; `os migrate meta --stored --apply` re-saves both rows. A one-row read (a single item's read, a Studio edit) still deletes the child's keys with a notice, so run the stored pass before editing such a child in Studio. Where the parent has no placing group, or is not a stored row, the keys are deleted with a notice. Where a bare `relatedList: '<child>'` names two relationships of the child, the first one's values move and the second one's notice names both.
  - **Readers.** `attachInlineSubforms` (app shell), `deriveDetail` / `MasterDetailForm` / `RecordBodyTableEditor` (plugin-form), `defineStack`'s identity-only column check and the lint's field-consumer, option-label and form-factor rules read the placing group only. A stored field value is no longer read beside a group. `MasterDetailForm` reads the parent's field groups off the schema its header form already loads.
  - **Studio.** The field form no longer offers the three keys; the object form's field-group repeater offers `formColumns`, `inlineEdit` and `amountField`, and their help no longer names a relationship-field fallback (all 11 locales).
  - **Lint.** `columns` on a field names the placing group's `formColumns` in its hint. A placing group's `formColumns` and `amountField` are judged and credited against the child.
  - **Tests and comments only.** `@object-ui/types` retypes the grid field's `columns` to the spec's `InlineGridColumn`; `@object-ui/fields`, `@objectstack/metadata-core` and `@objectstack/platform-objects` change comments, translations and tests; `@objectstack/cli` and `@objectstack/scenarios` change tests and the lint corpus only. The FLS classification and the SQL driver's column map keep the three keys, because a stored body may still carry them until it is converted.
  
  Fix: move each value onto the parent's field group whose `relatedList` names the child:
  
  ```ts
  // FROM — on the child object
  fields: { invoice: { type: 'master_detail', reference: 'invoice', inlineEdit: 'grid', inlineColumns: [{ name: 'product' }, { name: 'quantity' }], inlineAmountField: 'amount' } }
  // TO — on the parent object
  fieldGroups: [{ key: 'lines', label: 'Line Items', relatedList: 'invoice_line', inlineEdit: 'grid', formColumns: [{ name: 'product' }, { name: 'quantity' }], amountField: 'amount' }]
  ```
  
  `os migrate meta --from 19.0` lists the entry `field-inline-grid-keys-to-placing-group`.
- 171530a: feat(spec)!: a relationship field's `relatedListColumns` retires; a related list's columns are the parent's `relatedLists` entry `columns`, the placing field group's `tableColumns`, or the bringing package's `place` entry
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #41416
  
  <!-- adr-0087: registered field-related-list-columns-to-parent, field-related-list-columns-retired -->
  
  **BREAKING** FROM `field.relatedListColumns` on a `lookup` or `master_detail` field TO the parent's layout: the `columns` of the parent's `relatedLists` entry `{ list, columns }` (the list's tab, and the body table a field group places), the `tableColumns` of the parent's field group that places the child (a table with no tab), or, when the parent is in another package, `place: [{ list, columns }]` on the child package's `objectExtensions` entry for the parent. Which columns a child's list shows on the parent's page is the parent's layout, not the relationship's (ruling on #41407). The field names are unchanged. No switch restores the field key.
  
  - **Refused.** `relatedListColumns` is a `retiredKey()` tombstone: authoring it fails `tsc` and the parse, with a prescription naming the three parent keys, at `os validate`, `os build` and `os lint`. It was removed in `@objectstack/spec` 19.1.0.
  - **Conversion** (protocol 19, `field-related-list-columns-to-parent`; `os migrate meta --from 19.0` and built artifacts):
    - Columns equal to the child's `highlightFields`, led by its name field (the columns the list derives anyway), are deleted: the list draws the same columns without them.
    - Parent in the same package: the columns go on the parent's entry for the list (`list` is the child, or `<child>.<field>` when the child has several relationships to the parent). Where the parent declares no `relatedLists`, or declares `'*'`, the entries are written in front of `'*'` in the default order, with the lists around them named bare, so none of the lists the package carries moves. Other packages' tabs can still move, and the notice names how: a list placement another package writes on the parent with no anchor stands right before `'*'`, so it now comes after the lists named there; a parent that declared no `relatedLists` now declares them, so the list placements other packages write on it start to apply; and a list of another package's child that this package does not carry stays at `'*'`, after the lists named ahead of it, even where that package registers first. A bare entry becomes `{ list, columns }`; an entry that already has `columns` keeps them. A bare entry that names several lists of one child, one of which carries columns, is split into one `<child>.<field>` entry per list, in field order, at its position, so each list keeps its own columns. Where the stack's own extension of a child it defines redeclares one of its relationship fields, the extension's definition is the one served, at the place the child declares the field: its columns move, the list keeps that place among the child's lists, and the columns on the replaced definition, which never showed, are deleted with a notice.
    - Where the parent lists other entries but no `'*'` and not this list: a table a field group of the parent places takes the columns as that group's `tableColumns` (unless it declares its own), since naming it would add a tab; a list another package brings gets an entry where the record page draws it, after the named tabs and before a trailing approvals / activity-stream run, with the other such lists ahead of it named bare; any other list is not drawn, so its columns are deleted with a notice.
    - Parent in another package: the columns go on the child package's `objectExtensions` entry for the parent as `place: [{ list, columns }]` (on the extension that already places the list, else the first one, created when missing; a new placement has no anchor, so it stands at the end of the parent's named tabs, ahead of other packages' lists no entry names; an existing placement's own `columns` stand; a bare placement naming several lists of a child the package defines is split the same way; one naming another package's child, to which the package's extension adds the lookup, is refused at `defineStack` and not applied, so it is left as it is (its own `columns` too, which never apply) and the columns go on a `<child>.<field>` placement of their own, written before it). They apply where the parent declares `relatedLists` and no entry there only covers the list (an entry naming the bare child, for a `<child>.<field>` placement, keeps its own display and leaves the placement's columns unapplied); where it declares none, its tab draws the child's derived columns. The notice says both.
    - Stored object rows read together convert as one batch, so a stored child row's columns land on the stored parent row by the rules above. A built artifact, or a stored row whose parent is not read beside it, deletes the key with a notice. Until the stored pass has run, the metadata save door refuses a save of a stored child row that still carries the key (`409 RESOURCE_CONFLICT`), as it does for the other keys the pass moves off a child; only two shapes, judged from the child row alone, do not hold the save: columns equal to the derived set, and a relationship that derives no list. Every other one holds it, whether the pass then moves the columns or deletes them because of the parent (a code-defined parent, a parent `relatedLists` that does not draw the list or is not a list, a parent entry or placing group with its own columns, a draft child whose parent has only an active row). A malformed parent `relatedLists` keeps the key in sources with a TODO.
  - **Readers.** The record page no longer reads the FK key (`deriveRelatedLists`): a list's columns are its parent entry's, else derived. The lint's object-field-refs rule no longer walks the retired position; `related-list-column-unknown` keeps judging the parent entry's columns.
  - **Studio.** The field form no longer offers the key (all 11 locales). The object form's `relatedLists` entries and field-group repeater carry the columns.
  - **Platform objects.** `sys_team_member`'s two lookups lose their columns; `sys_team` and `sys_user` declare them on their `relatedLists` entries instead. `sys_user`'s entry is written as the conversion writes it: the lists the user page draws before Teams are named ahead of it and `'*'` closes the list, so no tab of a page that derives the user's lists moves.
  - **Webhooks.** `sys_webhook`'s Recent deliveries list declares its columns (event, status, response code, attempts, last update) on its `relatedLists` entry, and the delivery's `webhook_id` lookup no longer carries them. The list shows the same columns.
  - **Served object schema.** A `relatedLists` entry's `columns` are read on the child object the entry names, as a placing field group's `tableColumns` are, so column names a caller can't read stay withheld, as before. Where the caller's access to the child can't be determined, the entry is served without `columns` and its tab shows the child's derived columns.
  - **Comments and tests only.** `@object-ui/plugin-detail`, `@object-ui/plugin-grid` and `@object-ui/types` change comments. `@objectstack/metadata-core`'s FLS classification and the SQL driver's column map keep the key, because a stored body may still carry it until it is converted.
  
  Fix: move the columns onto the parent:
  
  ```ts
  // FROM — on the child object
  fields: { account: { type: 'lookup', reference: 'account', relatedListColumns: ['name', 'status', 'total'] } }  // invoice
  // TO — on the parent
  relatedLists: [{ list: 'invoice', columns: ['name', 'status', 'total'] }, '*']                                  // account
  ```
- c356c04: docs(workflow): comments in lint, metadata-protocol and metadata-core name the module that now owns each engine member they cite
  
  Clause-②: no
  Metadata-protocol: none
  
  Comments still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `FlowCatalogModule` (`validateApiTriggerSecret`, `detectCycles`), `ExtensionsModule` (`resolveTriggerBinding`) and `FlowEvaluation` (`celScope`, `seedRunVariables`, `valueEnvelopeRefusals`). `registerFlow` is still an `AutomationEngine` method and its citations stay. Documentation only; no behaviour changes.
- a03b7e8: fix(rest, runtime): a caller who cannot read a field does not receive its name from an object_extension read
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A caller who cannot read a field does not receive its name from an `object_extension` read, as with the object document (ADR-0106 D1). Each name an extension item carries is judged against the caller's readable fields on the object it belongs to: the extended object for the fields the extension adds or patches, its rules, field groups and field placements; the list's child object for the `columns` of a list placement or a `relatedLists` entry. Where the caller's readable fields on that object cannot be determined, the names are withheld.
  
  Every `/meta` read of an `object_extension` applies it, on both transports: the item read (whether or not it is served from the shared item cache), the list, the `/layers` read and the `/published` read. A caller who can read every field is served the item unchanged, and so is a caller exempt from field projection (a metadata author). `applyObjectExtensionMask`, `relateObjectExtensionMaskPosture` and `objectExtensionChildReads` (`@objectstack/metadata-core`) and `projectMetaObjectExtensionForCaller` and `projectMetaObjectExtensionItem` (`@objectstack/rest`) are new exports.
- 0dcfc43: fix(rest, runtime): an object_extension read follows the read of the object it extends
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  An `object_extension` item is served only to a caller the extended object's own read serves (ADR-0106, the object-level read rule). For a caller the object read answers as a name that names no object, every `/meta` read of an extension of that object answers the same way, on both transports: the item read (whether or not it is served from the shared item cache) answers as a name with nothing behind it, the list leaves the extension out, the `/layers` read answers as absent, and the `/published` read answers as a name with nothing published. The decision is the object read's own, so a caller it admits is served the extension as before, shaped by the per-caller field-name rule; a caller exempt from field projection (a metadata author) is served it unchanged; an object read decision that cannot be evaluated is answered as the field-visibility fault, never the item.
  
  The validator of a projected `object_extension` read now changes whenever its served body does: list and `relatedLists` columns the projection removes for every projected caller (an entry naming no child, `columns` that is not a list, a column that is not a string) enter the fingerprint folded into the validator, so such a body is never handed the stored validator. `applyObjectExtensionMask` (`@objectstack/metadata-core`) answers `hidden: true` for a hidden posture, and `projectMetaObjectExtensionForCaller` / `projectMetaObjectExtensionItem` (`@objectstack/rest`) answer `withhold` for it. Both are public-surface widenings: `MetaObjectExtensionProjection` (the return type of those two `@objectstack/rest` root exports) gains a `withhold` member, and `ObjectExtensionMaskResult` (`@objectstack/metadata-core` root, via `export *`) gains a required `hidden` field.
- bb80438: fix(spec,rest,metadata-protocol,service-datasource,service-settings)!: five doors refuse a mistake they answered 200 to
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is what five request doors accept, and each request refused now was answered without doing what it asked, so there is no rewritten form to prescribe -->
  
  **BREAKING** accept-set narrowing of five request doors. Each of these requests answered 200 and did something other than what it said. No switch restores the old behaviour.
  
  - **`GET` and `POST /api/v1/security/explain`**: a key the request does not have, and an empty `recordId`, answer `400 VALIDATION_FAILED`. They were dropped, so `{ "operations": ["update"] }` was answered about `read`. Fix: send `object`, `operation`, `recordId`, `recordIds`, `userId` only, and leave `recordId` out to ask about the object.
  - **`PATCH /api/v1/datasources/:name`**: another `name`, `origin` or `external.credentialsRef` than the datasource holds answers `400 DATASOURCE_ADMIN_ERROR` with `details.reason: 'not_editable'`. Nothing was changed before either. Sending back the stored value is still accepted. Fix: leave the key out; to replace a credential, send `secret`.
  - **Analytics queries and dataset selections**: a `timezone` that is no IANA time zone answers `400 VALIDATION_FAILED`. It was read as UTC. Fix: correct the name, or leave `timezone` out to use the workspace's.
  - **`PUT /api/settings/:namespace`**: a blank string on a `select`, `radio` or `multiselect` setting answers `400 SETTINGS_VALIDATION` (`invalid_option`) unless the setting offers a blank option. The blank was stored and became the value in effect. Fix: send `null` to clear the setting. A blank already stored is read as before, but a save of the setting its visibility depends on judges it: with a blank `auth.mfa_required` stored, turning email sign-in on is refused until `mfa_required` is cleared.
  - **`PUT /api/v1/security/permission-sets/:name/adjustment`**: a grant added on an object nothing defines answers `422 INVALID_METADATA`, as an ordinary permission-set save does, on a dry run too. Fix: correct the object's name. A grant the stored adjustment already carries is kept.
  
  Also, the `409` for switching a queue, sharing rule or assignment rule that two packages declare no longer says to address it by its package, which that door refuses. It says to rename one of them, or to disable a package that declares it.
- 395e6f6: fix(metadata-protocol)!: a per-item rollback naming no package is refused beside another package's own item, never written over it; seven more types name the package on rollback, history and diff
  
  Clause-②: yes (narrowing) — a rollback naming no package is refused 409 beside another package's item, where it restored a version over it; and, widening, rollback, history and diff accept `?package=` for seven types that answered 400
  Metadata-protocol: none
  
  <!-- adr-0087: registered own-item-bare-rollback-refused -->
  
  **BREAKING** accept-set narrowing of the per-item rollback door (`POST /api/v1/meta/:type/:name/rollback`, in process `rollbackMetaItem`), and for seven types of the history and diff doors, for a request that names no package only. No switch restores the old behaviour.
  
  **Rollback.** Package `crm` ships item X in code, and package `hr` of another namespace holds its own stored item X of the same type. Two packages hold the name, so a rollback naming no package now answers `409 RESOURCE_CONFLICT` naming both packages and writes nothing, as the read, the save, the delete and the publish naming no package already answer. Before, it answered success and wrote an earlier version over `hr`'s current item.
  
  **`dashboard`, `report`, `app`, `page`, `hook`, `book` and `analytics_cube`.**
  
  - Rollback, history and diff accept `?package=<id>` (in process, `packageId`), where they answered `400 VALIDATION_ERROR`. They address that package's versions, as for a `flow`. The console's history panel names the package an item is opened under.
  - Named bare, all three answer `409` naming every holder while two rows are stored under the name: two packages', or a package's beside the environment's. Before, history and diff mixed both holders' versions, and a rollback could write one package's body into the other's row.
  - Named bare, the history of a name only disabled packages hold answers `404 RESOURCE_NOT_FOUND`, as the by-name read does, until the package is enabled.
  - Each version saved through the `/meta` doors from now on records the package that wrote it. A version saved before records none and is not back-filled: it is restorable while one stored row holds the name, and answers `404 VERSION_NOT_FOUND` while two do.
  
  The fix for a caller: name the package whose item is meant, `POST /api/v1/meta/:type/:name/rollback?package=<id>`, and the same on `/history` and `/diff`.
  
  Unchanged for a request naming no package: a name one enabled package alone holds is read and rolled back, a locked item answers `403 ITEM_LOCKED`, and the history and the diff of those seven types still answer where one row is stored under a name another package ships in code.
  
  `@objectstack/spec` exports `PACKAGE_ADDRESSED_HISTORY_META_TYPES` and `isPackageAddressedHistoryMetaType` (also from `@objectstack/spec/browser-safe`): the types whose history, diff and rollback doors take `?package=`. `PACKAGE_SLOTTED_METADATA_TYPES` and `isPackageSlottedMetaType` keep their values.
- b85dbe4: fix(spec,metadata-protocol)!: a doc's history, diff and rollback address one package's versions; naming no package is refused where two packages hold the doc
  
  Clause-②: yes (narrowing) — a history, diff or rollback of a `doc` naming no package is refused 409 where two packages hold it, and a rollback to a version another package saved is refused 404, where it wrote that package's text; and, widening, the three doors accept `?package=` for a `doc`, which answered 400
  Metadata-protocol: none
  
  <!-- adr-0087: registered doc-history-addressed-by-package -->
  
  **BREAKING** accept-set narrowing of three doors of a `doc`, for a request that names no package or a version of another package. No switch restores the old behaviour. `doc` joins `PACKAGE_ADDRESSED_HISTORY_META_TYPES` (`@objectstack/spec`), so `isPackageAddressedHistoryMetaType('doc')` answers `true`.
  
  Duplicating a package copies its docs under their own names, so two packages each hold a row of one doc. A doc's versions recorded no package: the original's history listed the copy's versions, and a rollback to one of them put the copy's text live in the original.
  
  FROM → TO, for a `doc`:
  
  - **History** (`GET /api/v1/meta/doc/:name/history`, in process `historyMetaItem`). Naming no package, two rows stored: FROM the versions of every holder, mixed, TO `409 RESOURCE_CONFLICT` naming each holder. `?package=<id>`: FROM `400 VALIDATION_ERROR` TO that package's versions alone.
  - **Diff** (`GET /api/v1/meta/doc/:name/diff`, `diffMetaItem`). Naming no package, two rows stored: FROM a comparison across holders TO the same `409`. A version another package saved: FROM compared TO `404 VERSION_NOT_FOUND` naming that package. `?package=<id>`: FROM `400` TO that package's versions compared.
  - **Rollback** (`POST /api/v1/meta/doc/:name/rollback`, `rollbackMetaItem`). Naming no package, two rows stored: FROM success, one package's text written into another's doc, TO the same `409`, nothing written. A version another package saved, its own row deleted since: FROM success, that text live, TO `404 VERSION_NOT_FOUND` naming that package, nothing written. `?package=<id>`: FROM `400` TO that package's version restored.
  
  The fix for a caller: name the package whose doc is meant, `POST /api/v1/meta/doc/:name/rollback?package=<id>`, and the same on `/history` and `/diff`. The console's History page names the package a doc is opened under.
  
  **Versions saved before this release are not repaired.** They record no package and are not back-filled. While one row holds the name they count as that row's own: the old versions of a copy deleted since stay in the original's history, and a rollback to one still writes the copy's text. While two rows hold the name they are nobody's: no package's history lists them, and a rollback to one answers `404 VERSION_NOT_FOUND`. To bring such a text back, save it naming the package it is for. Each version saved through the `/meta` doors from this release on records its package.
  
  Unchanged for a request naming no package: a doc one package alone holds is read, compared and rolled back, its older versions included; its history lists the name's whole log. A rollback beside a doc another package ships in code answers `403 NOT_OVERRIDABLE`.
- 5d83780: fix(spec,metadata-protocol)!: the history, diff and rollback of a view, form, datasource, seed, translation, position or external catalog address one package's versions; naming no package is refused where two packages hold the item
  
  Clause-②: yes (narrowing) — a history, diff or rollback of a `view`, `form`, `datasource`, `seed`, `translation`, `position` or `external_catalog` naming no package is refused 409 where two packages hold it, and a rollback to a version another package saved is refused 404, where it wrote that package's content; and, widening, the three doors accept `?package=` for these types, which answered 400
  Metadata-protocol: none
  
  <!-- adr-0087: registered view-history-addressed-by-package -->
  
  **BREAKING** accept-set narrowing of three doors of these seven types, for a request that names no package or a version of another package. No switch restores the old behaviour. The seven join `PACKAGE_ADDRESSED_HISTORY_META_TYPES` (`@objectstack/spec`), so `isPackageAddressedHistoryMetaType('view')` answers `true`.
  
  Two packages can each store an item of one name of these types. Its versions recorded no package, so one package's history listed the other's versions, and a rollback to one of them put the other's content live.
  
  FROM → TO, for each of the seven types. "Two rows" are two packages' rows, or a package's beside one of no package; a `.custom` package's declared override beside what it overrides is one item, under "Unchanged" below.
  
  - **History** (`GET /api/v1/meta/:type/:name/history`, in process `historyMetaItem`). Naming no package, two rows stored: FROM the versions of every holder, mixed, TO `409 RESOURCE_CONFLICT` naming each holder. `?package=<id>`: FROM `400 VALIDATION_ERROR` TO that package's versions alone.
  - **Diff** (`GET /api/v1/meta/:type/:name/diff`, `diffMetaItem`). Naming no package, two rows stored: FROM a comparison across holders TO the same `409`. A version another package saved: FROM compared TO `404 VERSION_NOT_FOUND` naming that package. `?package=<id>`: FROM `400` TO that package's versions compared.
  - **Rollback** (`POST /api/v1/meta/:type/:name/rollback`, `rollbackMetaItem`). Naming no package, two rows stored: FROM success, one package's content written into another's item, TO the same `409`, nothing written. A version another package saved, its own row deleted since: FROM success, that content live, TO `404 VERSION_NOT_FOUND` naming that package, nothing written. `?package=<id>`: FROM `400` TO that package's version restored.
  - **Rollback of a deleted item.** FROM a row bound to no package, missing from its package's list, TO a row of the package its version records, whether the request names it or not, while that package is installed, enabled and writable, and otherwise into no package, as before.
  
  The fix for a caller: name the package whose item is meant, `POST /api/v1/meta/:type/:name/rollback?package=<id>`, and the same on `/history` and `/diff`. The SDK's `client.meta.rollbackItem` and `client.meta.diffItem` send no package, so for an item two packages hold send the request to the REST door. The console's History page names the package an item is opened under.
  
  **Versions saved before this release are not repaired.** They record no package and are not back-filled. While one row holds the name they count as that row's own, so a rollback to one that a since deleted item of another package saved still writes that content. While two rows hold the name they are nobody's: no package's history lists them, and a rollback to one answers `404 VERSION_NOT_FOUND`. A deleted item whose versions record no package still comes back bound to none. To bring such content back, save it naming the package it is for. Each version saved through the `/meta` doors from this release on records its package.
  
  The history cleanup's version limit (`maxVersions`) counts per package for these types too, so one package's saves no longer evict another's versions.
  
  Unchanged for a request naming no package: an item one package alone holds is read, compared and rolled back, its older versions included; its history lists the name's whole log. So is a `view`, `form` or `translation`, and a `doc`, whose base package's own row, or a row of no package, stands beside the row of the base's `.custom` package that declares an override of it: those rows are one item, the three doors address the `.custom` package's row, its older versions included, and naming that package or the base answers the same. A rollback of a `form`, `datasource`, `seed`, `position` or `external_catalog` beside one another package ships in code answers `403 NOT_OVERRIDABLE`.
- 73c5566: **A new record names the company it belongs to, and an object can say which related record gives it.** BREAKING for an app that declares its own field named `owning_company_id`.
  
  **A new system column.** The platform adds `owning_company_id`, a lookup to business units, to every object whose records have a user owner. An existing database gets the column empty.
  
  **What a create stores.** On such an object, a person's, an API caller's and an action's create now writes a business unit of kind Company into `owning_company_id`. The first answer wins: the company the write names; the first lookup in the object's `owningCompany.inheritFrom` that is filled and whose record has a company; for a master-detail detail that declares no list, the company of its master; the nearest company above the owner's primary business unit (the acting person's, where the record has no owner); else empty. The top unit of a group with companies below it is never used. The value is read once, at create: changing the owner, the master or the source document later leaves it. No permission reads it, so nobody's access changes. Records that already exist are not filled, and other system writes store what they send.
  
  **New key.** `owningCompany: { inheritFrom: ['sales_order', 'contract'] }` on an object: single-value lookups of that object, asked in order. An object extension adds lookups of its own at a place in the list: `owningCompany: { inheritFrom: [{ field: 'quote', before: 'contract' }] }`. `os explain object` lists it.
  
  **Refused.** A create or a system update that names a unit which is not a company, or the top unit of a group, answers `400 VALIDATION_FAILED` on `owning_company_id`. A unit is looked up inside the organization of the write only, so another organization's unit answers as one that does not exist; a write with no organization is asked only about units that have none. An update that sends the value the record already holds is not refused.
  
  **BREAKING, FROM → TO, the field.** An app's own field named `owning_company_id`, on an object whose records have a user owner or in an object extension, is refused at `defineStack`, `os build`, `os validate`, on save and at registration.
  
  - FROM `fields: { owning_company_id: { type: 'lookup', reference: 'sys_business_unit' } }`
  - TO `fields: { selling_company: { type: 'lookup', reference: 'sys_business_unit' } }`, with its data copied across
  
  One-line fix: rename the field, and once the data is copied empty the old column: `owning_company_id` is the platform's from then on, and the platform does not check values that were stored before. Where the field said which company a record belongs to, delete it and let the platform write it. An object with `ownership: 'org'` or `'none'`, or an external object, may keep its field.
  
  **BREAKING, public forms.** A field named `owning_company_id` that such an object keeps is no longer offered on a public form: the anonymous form leaves the name out on every object, as it does `owner_id` and `owning_business_unit_id`. The form does not show the field, a value sent for it is not stored, and the form does not ask for it where it is required. Nothing refuses this at build. One-line fix: rename the field if a visitor has to fill it in.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered owning-company-column-reserved -->
- 7d3594d: refactor(objectql): the pure ordering of extension placements moves to `@objectstack/metadata-core` so the checks can import it
  
  Clause-②: yes
  Metadata-protocol: none
  
  The order in which an extension's groups and lists stand on an object — the rounds-based anchor splice and the placement-order sort — was computed only inside `applyExtensionPlacements` in `@objectstack/objectql` (`registry-extension-placement.ts`). `@objectstack/lint` may not import a runtime, so its translation check could not reproduce which of two groups or lists with the same child table a page takes (ordered by their anchors, e.g. `after: main`, `before: lines`, `before: main`): it drew the extension's heading while the check asked for the owner's.
  
  The PURE part of that ordering (no registry, no engine) now lives in `@objectstack/metadata-core`, which both `objectql` and `lint` already depend on. `placeInRounds`, `inPlacementOrder`, `placementAnchorOf` and the `PlacementSlot` / `PlacementJob` types are a new public export of `@objectstack/metadata-core` (`extension-placement-order.ts`), exported by name — a code-API widening, no metadata-author surface moves. The `splice` helper and the note-prose helper are not published: `splice` stays module-internal to `extension-placement-order.ts` (only `placeInRounds` and the package's own unit test call it) and the note prose stays in `objectql`, since no second package needs either. `objectql`'s `applyExtensionPlacements` imports the exported rule and keeps the registry/engine-touching wrapper, so the runtime no longer carries its own copy of the ordering. The structurally-similar helper in the frozen protocol-19.1 conversion (`packages/spec/src/conversions/entries/19/field-inline-grid-keys-to-placing-group.ts`) is deliberately left alone: `@objectstack/spec` sits below `@objectstack/metadata-core` and cannot import it, and a version-frozen conversion must not track the living rule. No behaviour changes: the objectql placement tests pass unchanged, and a new metadata-core unit test pins the moved rule directly.
- 01dca60: feat(metadata-protocol): every audit row records the package of the item it concerns, and the audit door's 409 names the holders
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `sys_metadata_audit` has a new nullable column, `package_id`, spelled as `sys_metadata_history.package_id` spells it: the package of the item the decision concerned, or `sys_metadata` for the environment's package-less row. Save, publish, publish-drafts, rollback and delete write it on their `allowed` and `denied` rows, and publish, rollback and delete on their `metadata_conflict` rows. It is NULL when the writer did not know the package (a refusal before a write naming no package resolved its item) and on every row written before this release; old rows are not back-filled and a NULL row is never attributed to a package by guessing.
  
  - **Rollback's lock check reads the package the rollback names**, as save, publish and delete already did, so a refused rollback names the lock of that package's row.
  - **`GET /api/v1/meta/:type/:name/audit` of a name two packages hold** still answers 409, and the refusal now lists the holding packages in `details.candidates`, as history and diff do.
  
  The platform translation bundles label the new column in every shipped locale.
  
  Nothing changes for an app. Reading the audit trail of one package (`?package=`) comes in a later release.
- 3da872c: fix(spec): a namespace derived from a long package id ends on a whole word
  
  Clause-②: yes
  Metadata-protocol: semantic
  
  - **The default of `manifest.namespace` changes for a long id.** A package that declares no namespace takes one from the last segment of its id (`deriveNamespaceFromPackageId`). A segment over 20 characters was cut at the 20th character, often inside a word, and every object of the app then carried that prefix. The cut now goes back to the end of the last whole word: `com.example.qa1224-ceshi-yingyong` gives `qa1224_ceshi`, not `qa1224_ceshi_yingyon`. A segment of 20 characters or fewer is unchanged.
  - **The cut at 20 characters stays when the whole words cannot be a package's namespace:** one long word, a first word of one letter, a platform-reserved namespace, or a literal of the address grammar. `com.acme.system-administration` still gives `system_administratio`, not `system`, and still installs.
  - **Installed packages keep their namespace.** Installing over an installed package with a manifest that declares no namespace used to derive it again. It now keeps the namespace the installed package holds. A declared namespace still wins.
  - **More long ids meet.** Two long ids that share the leading words that fit in 20 characters now derive the same namespace, and the second install is refused with `422 NAMESPACE_CONFLICT`. Declare `manifest.namespace` on one of them.
  - **Duplicating a package under the suggested id, `ID-copy`, is refused in more cases.** When the package's namespace has 16 to 19 characters, `copy` no longer fits, so the copy derives the package's own namespace and is refused with `422 NAMESPACE_CONFLICT`, as one of 20 characters always was. Give the copy a shorter id, or send `targetNamespace`.
  - **`@objectstack/spec/kernel` exports `PLATFORM_RESERVED_NAMESPACES`** (`base`, `system`, `sys`), moved from `@objectstack/metadata-core`, which still exports it.
- e3edde2: feat(spec): an address field can name the parts that must be filled in
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #45435
  
  An `address` field takes `requiredParts`, a list of the parts that must be filled in: any of `street`, `city`, `state`, `postalCode` and `country`.
  
  ```ts
  ship_to: Field.address({ label: 'Ship to', required: true, requiredParts: ['street', 'city'] })
  ```
  
  - An address with nothing filled in is still accepted, unless the field is `required`. Once any part is filled in, every listed part must be.
  - A create, an import row, a public form submission, and an update that sends the address, are refused when a listed part is missing or blank: `400 VALIDATION_FAILED`, field code `required`, `constraint.missingParts`, and a message that names the part ("Ship to must include City") in English, Chinese, Japanese or Spanish.
  - An update that leaves the address out is not checked, so a record stored before the setting was added stays editable.
  - The record form puts a star on the listed inputs (on an optional address, once any part is filled in) and writes the error under the one left blank. Studio's field panel has a checkbox for each part. The import template says which columns a row must fill.
  - `requiredParts` on any other field type, an empty list, and a part listed twice are refused. So are `countryCode` and `formatted`, which the address form has no input for.
  
  An address field that does not use the setting behaves as before.
  
  `@objectstack/core` and `@object-ui/core` export `missingRequiredParts`, the rule behind it.
- 96bdc0c: fix(i18n): the help of 84 system fields says in words what the field means, in all eleven languages
  
  Clause-②: no
  Metadata-protocol: none
  
  Many help texts in Setup named a database column or an internal object, such as `value_enc` or `sys_secret`, or left an English phrase in the middle of a Chinese sentence. They now describe the field in plain words and name other fields, settings and permission sets by the label shown on screen. This covers settings, secrets, sessions, OAuth clients, data migrations, e-mail, attachments, the recycle bin, the activity feed and the sync history.
  
  A few texts still carry a value, because you type it or see it in that very field: the working-hours format of a work calendar, the commands and environment variables an administrator runs or sets, the OAuth sign-in methods, the codes in the Revoke Reason column (each now next to its meaning), and the results of a sync run.
  
  Only help texts changed. No field, value or behavior is different, and there is nothing to do when you upgrade.
- 1dfc827: feat(spec,ui): a column of the line grid can depend on the document
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A column of the grid that edits a document's lines takes `visibleWhen`, a CEL predicate over the header, read as `parent`. A receipt can show the shelf column only for a warehouse that has shelves:
  
  ```ts
  formColumns: [
    { name: 'item' },
    { name: 'shelf', visibleWhen: 'parent.has_shelves == true' },
  ],
  ```
  
  The predicate is asked once for the whole grid and follows the header as it is edited. A line that holds a value keeps the column in view, and no value is cleared; a value the grid works out itself (`computed`) does not keep its column. A column that is away flags no cell as required and is not offered in the column chooser; the server still applies the child field's own rules, so give a field of a `master_detail` child that is always `required` a `requiredWhen` with the same predicate instead. It is presentation, not a permission: the API still serves the field. The column shows while the header loads and when the predicate cannot be evaluated. `defaultHidden` keeps its meaning.
  
  `os validate`, `os build` and saving the object refuse a predicate that reads anything but the header, an unknown header field, or a field of a record the header looks up.
  
  A served predicate of a placed grid column (`visibleWhen`, `readonlyWhen`, `requiredWhen`) that reads a field the reader may not see is left out, whichever way it is written. A predicate that uses the row without naming a field of it is left out for every reader whose schema is masked, also one to whom nothing is denied. So is one that holds a raw string with a backslash before a quote, or a carriage return alone in a comment: write such a text in another way. Where the lines are records of the same object, and for a predicate that uses the header without naming a field of it, it stays while nothing of the object is denied to the reader.
  
  On a record page, the lines in edit state and the `record:line_items` panel now read `readonlyWhen` and `requiredWhen` of a column against the header as it is being edited, as the edit form already did. Before, the edit state read the saved header, and the panel read none. While a header change is not saved, a cell there can be locked, or marked as required, where it was not, and it can open, or lose its mark, where it was. In the panel this holds for the saved header too: a cell whose child field has a `uiReadonlyWhen` that reads the header was always locked there, and now follows the header. No save is refused that went through before.
- 4836c07: Clause-②: yes (widening)
  Metadata-protocol: none
  
  **`os migrate meta --stored` lists the stored row rules, views and flows that still name `owning_business_unit_id`, and a server says at start how many there are.**
  
  The platform no longer adds that field to objects. A stored row rule on it matches no record, so the people it was for no longer see theirs, and nothing said why.
  
  - The report has a new list, `retiredFieldReferences` under `--json` and in the answer of `POST /api/v1/meta/_migrate-stored`. Each entry has the row's `id`, `type`, `name`, `organizationId`, `packageId` and `state`, and the `field`, `path`, `object` and `status` of the place. `status` is `missing` when the object does not have the field and `unread` when the object could not be resolved.
  - An object that declares a field of that name itself is never listed.
  - No run rewrites these rows. Use the unit field your app declares, or declare the field on the object.
  - **A run that was green can now exit `1`**, and `clean` is then `false`, until each listed row is corrected. A flow expression on a record whose object the flow does not name is listed as `unread` and does not count: it may read a payload that carries the name.
  - At start, a server logs one warning with the number of places in active rows and the command that lists them. It logs nothing when there are none, and reads nothing more from the database for it.
  
  New exports: `WITHDRAWN_SYSTEM_FIELD_NAMES` from `@objectstack/metadata-core`, the function `retiredFieldReferenceIsOpen` and the type `StoredRetiredFieldReference` from `@objectstack/metadata-protocol`, and the optional `StoredMigrationReport.retiredFieldReferences`.
- 8d9724f: Clause-②: no
  Metadata-protocol: none
  
  An action is no longer withheld from a caller because a declared sentence of it has a param named like a field that caller cannot read. The names in `refusals[CODE].params`, and in the `params` of `texts`, are holes of a sentence that the action's handler fills; they are not read as fields, and neither is the name of a reason. Before, such an action was missing for that caller and its run answered 404. A param of the action, a condition, a default value or a `patch` key that names the field still withholds it.
- 96a4e1c: feat(runtime): a text a hook or an action only shows can be in the language of the person who asked
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A declared text (`texts`, asked for with `ctx.text`) was always answered in the organization's language. That is right for a sentence written into a record and wrong for one that is only shown: a person who reads English in a company whose language is Chinese got a refusal in English and the line beside it in Chinese.
  
  An entry of a hook's or an action's `texts` may now say `locale: 'caller'`:
  
  ```ts
  texts: {
    overdue: { message: '{{ amount }} overdue.', params: ['amount'], locale: 'caller' },
  }
  ```
  
  The text is then in the language the person's refusals are in. When that language has no translation, the person gets what a refusal gives them: the app's fallback language, else the declared `message`. A run with no caller's language (a job, a system write, a run a record change started) gets the organization's. An entry without the key answers as before, whoever asks.
  
  Use it only for a sentence that is shown and never stored, such as a part of an action's answer or a value an `afterFind` hook adds. `locale` takes `'caller'` and nothing else; another value, and the keys `language`, `lang`, `for` and `audience`, are refused with the spelling to write.
- c0a96ed: fix(service-automation)!: a flow works on a row a person sent only if that person may read it, where it hands the row's id to another flow too
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic — a `subflow` or `map` step that is already written fails where it hands on the id of a row its person cannot read: `called-flow-input-is-a-readable-record`
  
  <!-- adr-0087: registered called-flow-input-is-a-readable-record -->
  
  **BREAKING** for flows with a `subflow` or `map` step.
  
  - **The ids a step hands on.** Before a `subflow` or `map` step starts the flow it calls, everybody who supplied values to the run must be able to read each row whose id the called flow reads from its input: by `objectName` on the input, or by a step that reads it, or a variable an `assignment` sets to it, as the id of a row of a literal object. The id may stand inside the value, as a member or an item of a list. One row that is not delivered fails the step with `RECORD_NOT_FOUND`. Where the called flow and every flow it calls run as the user, each reads the row as that user, so the run's own user is not asked, unless one of those flows holds an `approval` or another step only its own service continues. A scheduled run is not asked either.
  - **A flow that another flow's write starts.** Its values were supplied by those who supplied them to that run, and not by the one who only approved it.
  - **An item's own `id` in a `map` without `itemObject`.** The step fails only where it hands that `id`, or a value made of it there or in a variable set before, on to a flow that runs as the system, or calls one, and nothing in the called flow shows its object. Before, any item with an `id` failed it.
  - **When a `map` computes its inputs.** It computes the `input` of every item before the first one starts, so what an item's flow changes is not seen in the `input` of a later one. After a pause it computes them again for the items that are left.
  - **The start of a flow that calls itself**, directly or through another flow, and hands its inputs on under each other's names. The person who starts it must be able to read each row whose id it reads from an input in any of those calls.
  
  What stops, and what to do instead:
  
  - **A step that hands on the id of a row its own flow read as the system, and the person who started the run cannot read.** Start the flow on a schedule, or let the called flow, which runs as the system, find the row itself.
  - **A step that hands on an id from a field of a row the person can read, which names another row they cannot read**, such as the account of an order. Hand on the id of the row they can read, and let the called flow read the other id from it.
  - **Server code that starts or resumes a run with values and names no user.** The run hands on no record's id. At a start, pass the user's `userId`, or `startedBySystem: true` for a run no person asked for. At a resume, pass `suppliedBy(signal, [{ kind: 'person', userId }])` from `@objectstack/core`.
  - **A host, or a test, that builds an `AutomationEngine` itself.** Such a step fails there until the host says how rows are read: `engine.setItemRecordReader(...)`. The automation plugin does so.
  - **An id written as a literal in the step's `input`.** The step now runs only for a person who may read that row. Write the id in the called flow instead.
  - **A called flow that compares such an id with a number.** A whole number arrives as its text where somebody is asked, and as a number where nobody is, such as in a scheduled run. Convert it with `int()`, which holds in both.
  - **A value that is no text and no whole number where the called flow reads a record's id.** Hand on the id, not the record.
  - **A called flow with six or more loops that share one item name and walk members of its item**, where a step reads ids through that name. Give each loop its own `iteratorVariable`.
  - **A called flow of the person's own that holds an `approval`** and reads an id they cannot read. Hand on the id of a row they can read.
  - **A called flow that sets a variable to a member of itself in a loop** (`cur` to `cur.parent`) and reads an id from it, that nests loops deeper than 32 levels, that hands an input through a chain of more than 128 variables, that sets many variables in a row each in several ways, or that has, together with the flows it calls, thousands of loops, variables and calls that hand such values on. Split a flow of that size. Otherwise read each level with a step of its own, or hand on the id of the row.
  - **An item of a `map` whose `id` is neither text nor a whole number**, where the step computes an `input` and the called flow runs as the system. Give the item an `id` of one of those kinds, or none.
  
  `objectstack validate` has a new warning, `flow-called-input-object-missing`: a step hands a record's id to a flow that runs as the system or holds an `approval` and shows no object for that input. Set `objectName` on it. A second one, `flow-called-input-not-followed`, says where the called flow reads ids at more places than are checked, so the step fails.
- 0b23774: feat(studio): the agent form's Skills row offers only the skills the agent's runs can use
  
  Clause-②: no
  Metadata-protocol: none
  
  The Skills row of Studio's AI agent form was a free tag box. It is now a picker (`widget: 'ref-multi:skill'`) that offers the skills resolving for the agent's package by the same rule the publish door and the hosted run use (`resolveAgentSkillName`): the agent's own package, a skill held by exactly one declared dependency, or a built-in skill. Each offer says where it comes from ("From Acme Base", "Built-in skill"). A name already stored that does not resolve stays listed, with its label, and is flagged in plain words: switched off, not available to this app, several skills share this name, not for agents, not found. Under the list, each flagged skill gets one line saying what to do about it (switch it back on, add the app that ships it as a dependency, keep one of the same-named skills, pick another skill). With no skill list (or a failed read) the row still takes typed names, which the publish door judges. The row's help text now describes the picker in every shipped locale. English and Chinese text.
  
  The picker loads the rule from `@objectstack/metadata-core` lazily. That import now also links in a browser dev server: the package's `node:module` import is a namespace import, so the empty stand-in a dev server serves for it no longer fails the module at link time.
- 58cd18d: fix(service-automation)!: a flow works on a row a person sent only if that person may read it
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic — a `map` step that is already written gives its item flow another record, or none: `map-item-is-a-stored-row-of-item-object`
  
  <!-- adr-0087: registered map-item-is-a-stored-row-of-item-object -->
  
  **BREAKING** for flows with a `map` step.
  
  - **With `itemObject`, an item with an `id` is a record.** The step loads that row of the object, and the stored row is the record of the item's flow, in every run, a scheduled one included. Everybody who supplied values to the run must be able to read it, by the access they have at that moment: the person who started the run or whose write started it, and whoever sent a decision's outputs, a screen's answers or a resume's values. Approving alone supplies nothing. The rule holds under `runAs: 'system'` too. One row that is not delivered fails the step, and the error names the object and no row. An `id` that is a whole number is read as its text, and its flow gets it as text (before: such an item was data); any other value that is no text, or an empty text, fails the step.
  - **Without `itemObject`, an item is data.** Its flow starts with no record and no object, neither the item nor the record of the run that maps it.
  
  What stops, and what to do instead:
  
  - **A step without `itemObject` whose item flow works on a record.** An expression on `record` fails, and an approval step answers `no target object`. Declare `itemObject` with the object of the rows. This holds for a list of the object of the action or trigger that started the run too. `objectstack validate` now reports such an item flow where an expression of it reads `record`; it does not report one that only holds an approval step.
  - **A step without `itemObject` over a list that is no list of records, whose item flow works on the record of the run that maps it**, such as one approval for each name in a list, all on one document. It answers `no target object` too. Declare `itemObject` with the object of that record, give each item its id (`names.map(n, {'id': record.id, 'name': n})`), and hand the name on through `input`.
  - **A button that starts reviews of rows its user cannot read.** Start that flow on a schedule: nobody supplies values to a scheduled run, so it maps every stored row its own steps choose.
  - **An item flow that reads a key of the item that is no field of the row**, or the record of the run that maps it. Hand the value to the item's flow through the step's `input`, and read it there as `vars.<name>` (before: `record.<name>` or `trigger.<name>`). `previous` is not handed on either.
  - **A step without `itemObject` whose items carry an `id`, whose item flow, or a flow it calls, runs as the system, in a run a person, an agent or a guest supplied values to.** The step fails. Declare `itemObject`. An item that names no stored row carries no `id`.
  - **A step that declares `itemObject` for a list whose `id`s are not rows of that object.** Declare the right object, or leave `itemObject` out where the items are data.
  - **An approval step on an object named by an `object_name` key of the record.** It opens on the object of its run only. Start the flow from an action or a trigger of the object, or declare `itemObject`.
  - **A run that an account supplied values to which is closed since.** It starts no further items that are records. Start the flow again as somebody else.
  - **An agent's flow that runs as the system and whose write starts a second flow.** The second flow starts no items that are records. Start it from a person's action or on a schedule.
  - **Server code that starts or resumes a run with values and names no user.** It starts no items that are records. Pass the user's `userId`, or `startedBySystem: true` for a run no person asked for.
  
  At the upgrade:
  
  - A run that was paused before it does not record who supplied its values. It is judged by its starter where its record shows that nobody else answered it, and starts no further items that are records otherwise. Such a run fails at its `map` step with `this run does not say who supplied its values`: start the flow again for the items that are left.
  - Approval requests that are open stay as they were opened.
  
  `@objectstack/core` exports `suppliedBy`, `valueSupplierOf` and `STARTED_BY_KEY`, with which a door or a trigger of a plugin says who supplied the values it hands a run.
- 27bd956: Clause-②: yes (widening) — a new `widen_text_to_longtext` drift op
  Metadata-protocol: none
  
  On MySQL, a metadata item larger than 64 KB can be saved, and a record with more than 64 KB of values keeps its activity entry.
  
  `sys_metadata.metadata`, `sys_metadata_history.metadata` and `sys_activity.metadata` were `TEXT` columns there. The save was refused, and the activity entry was lost while the record itself was stored. They are `LONGTEXT` now. So is any text field of an app that declares a `maxLength` above 16383 characters, the most a MySQL `TEXT` column is sure to hold. A text field with no `maxLength` is still `TEXT`. PostgreSQL and SQLite do not change. A TypeScript migration from `os generate migration` asks for the same `LONGTEXT` column; the `--format sql` output is for PostgreSQL and does not change.
  
  On an existing MySQL database, run `os migrate apply`. `os migrate plan` lists the columns as `widen_text_to_longtext`, and `os dev` widens them when it starts. No stored value changes. MySQL rewrites each table and holds back writes to it until that is done, so choose a quiet moment if `sys_activity` is large. Activity entries that were already lost are not restored.
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [d64c775]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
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
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [4f02fdf]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [35b28d6]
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
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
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
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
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
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [7b32597]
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
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [f4c32f6]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [44a1375]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [648304f]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [7ecd1bd]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [e3af294]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [1b80e58]
- Updated dependencies [e6e5da5]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [5810116]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [17b8548]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [0286028]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [6968906]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [1567efd]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [8a31f1f]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [1dfc827]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [1a34dfc]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8e79fa6]
- Updated dependencies [84f4919]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [c0a96ed]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [f981e0e]
- Updated dependencies [13d304a]
- Updated dependencies [b3ed5a8]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [1ce16e4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0

## 19.0.0

### Minor Changes

- 2495486: feat(spec): `userActions.transfer`, the per-object switch for the Change Owner action, and its structural eligibility
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An object can now say whether it offers the Change Owner action. The action is not meant for every record that happens to carry an `owner_id`: line items, invoices and other details get one injected too, and an admin holding `modifyAllRecords` would otherwise see the action everywhere.
  
  - **Structural eligibility (derived, never overridable).** `isTransferEligible(def)` from `@objectstack/spec/data` answers true only when the platform injects the object's reassignable `owner_id` (`resolveInjectedSystemColumns(def).owner`), an owner is provable for it, and the object does not declare that field `readonly: true` (in either `fields` shape, record or array). So `ownership: 'business_unit' | 'org' | 'none'`, every `managedBy` object, every `sys_*` object and `systemFields: false` never offer the action, and neither does an `external` object whose owner is unprovable (`isOwnerAnchorUnprovable`: it neither declares `owner_id` nor maps a remote column onto it in `external.columnMap`). `transferIneligibilityReason(def)` names the structural fact when the answer is no, and, where the object can be made eligible, the change that does it (drop `readonly` from `owner_id`, set `ownership` to `user`, declare or map the external owner).
  - **The switch.** `userActions.transfer` takes the same shape as the CRUD entries beside it: a boolean, or `{ enabled, visibleWhen, disabledWhen }` whose CEL predicates read the record the action acts on. Omitted, it is on for `sharingModel` `private`, `public_read` and `public_read_write`, and for an object that declares no `sharingModel` (a custom object then resolves to `private`); it is off for a `controlled_by_parent` detail. Authors override both ways: `transfer: true` on a detail with a real owner, `transfer: false` where the owner is the actor by rule.
  - **The one resolution.** `resolveUserActionTransfer(def)` returns `{ enabled, predicates? }`: structural eligibility first, then the switch, then the `sharingModel` default. It is the answer the Change Owner endpoint and the console action will read once they ship, each still asking the caller's own transfer verdict per record; neither exists in this release.
  - **Refused at parse.** `transfer: true` or `{ enabled: true }` on an object that is not eligible is refused at `userActions.transfer`, with the structural reason and its remedy in the message. Closing the switch there (`false`) is accepted. `changeOwner` and `reassign` under `userActions` are refused with a pointer to `transfer`.
  
  The switch gates the dedicated action, not the raw write: a plain `owner_id` update stays governed by `allowTransfer` alone, so import mappings and hooks are unaffected. To block every change of owner, declare `owner_id` `readonly`.
  
  The Studio object form gains a Change Owner row under User Actions, with its label and help text translated in every shipped locale.
  
  The served object document classifies `userActions.transfer` beside the four CRUD entries: for a caller who cannot read a field, a `transfer` predicate that names it is removed and the switch with its other predicate stays, as for `edit` and `delete`, instead of the whole entry being dropped.
  
  Nothing reads the switch at runtime yet. The Change Owner endpoint and the console action come in follow-up changes, so the liveness ledger grades `userActions.transfer` `planned` and `os lint` / `os validate` warn an author who sets it to `true` or uses the object form that nothing honours it yet. The key is new, so no stored object carries it and nothing needs migrating.
  
  **Existing objects that set `userActions.exportCsv: true` get a new warning.** Drilling `userActions` showed that no export menu reads `exportCsv`: setting it to `false` does not hide CSV export, which follows the view's `exportOptions` and the object's effective API operations. The ledger now grades it `dead`, so `exportCsv: true` raises a `liveness-dead-property` warning at `os lint` / `os validate`, and the hint says to remove it (`exportCsv: false` is not flagged). It is a warning, not a refusal: every stored object still loads. A follow-up (#35619) either makes the export menus honour the key or removes it.
- e114324: feat(units): a number field declares its unit with `unitConfig`, and the engine checks every unit code it stores
  
  Clause-②: yes
  Metadata-protocol: added
  
  ADR-0158 R1, the membership card (#35489).
  
  **`unitConfig` on a field** (`@objectstack/spec`, `UnitConfigSchema`):
  
  - `{ unitMode: 'fixed', unit: 'KGM' }` on a `number`: the quantity is always in one standard UN/ECE Recommendation 20 unit, checked at parse against the standard unit table (exact uppercase; `C62` and `EA` are answered with the piece, `H87`).
  - `{ unitMode: 'record', unitField: 'uom', unitDimension?: 'mass' }` on a `number`: each record names its unit by code in the sibling `text` field `unitField` names. The object refuses a pointer into nothing, into a non-`text` field, through a parent (`PARENT_FIELD.UNIT_FIELD` is reserved: a child cannot follow its parent's unit yet), or into a field carrying its own marker, and two quantities sharing one unit field with different `unitDimension` values.
  - `{ unitMode: 'code', unitDimension?: 'count' }` on a `text`: a field holding a unit code with no quantity beside it, such as a material's base unit (Open item 8, ruled A). It is a unit marker, not a value domain, and is refused beside a `valueDomain`.
  - `unitMode` is required and has no default. The key is refused on every other field type (`currency`, `formula`, `summary` included). A quantity stays a bare number, and needs no `scale`.
  
  **The write check** (`@objectstack/objectql`): at every insert, by-id update, predicate update and `validate()` preview, a unit code the row stores must be a standard code or one of the organization's own non-retired units (`sys_unit`), in exact uppercase and of the declared `unitDimension`, and a quantity may not stand beside a blank code. The row image is judged whenever the write touches the quantity or its unit field (Open item 9). Refusals, each 400, registered in the error-code ledger: `ERR_UNIT_CODE_REQUIRED`, `ERR_UNIT_CODE_UNKNOWN`, `ERR_UNIT_CODE_RETIRED`, `ERR_UNIT_DIMENSION_MISMATCH`. A row resting on a code that is no longer a member stays editable in its other fields; a quantity edit beside it is refused until the row moves to a member unit.
  
  **A unit is retired, never deleted**: the engine refuses a delete of a `sys_unit` row for every caller, a system writer and an automation run included, by id and batched (405 `ERR_UNIT_DELETE_REFUSED`), and `organization_admin` names `sys_unit` explicitly with no delete (`@objectstack/plugin-security`).
  
  `@objectstack/metadata-core` and `@objectstack/driver-sql` classify the new field key (field-level security keeps it; the DDL does not read it). `@objectstack/platform-objects`: the `sys_unit` docblock names its readers.
- 170ca48: feat(spec): a field group lists its own members and their order (`fieldGroups[].fields`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A field group may now list which fields it shows and in what order:
  
  ```ts
  fieldGroups: [
    { key: 'basic', label: 'Basic', fields: ['account', 'name', 'valid_until'] },
    { key: 'terms', label: 'Terms', fields: ['terms'] },
  ]
  ```
  
  The record page, the create and edit forms and the drawer show the group's fields in the list's order, whatever order the object's `fields` declares them in, so a group can be reordered without moving any field (and without changing a list view's default column order).
  
  Nothing changes for an object that writes no `fields` on its groups: a group without the list still holds the fields whose `group` names it, in field declaration order. `Field.group` is the older spelling and is still read; it is not deprecated for removal.
  
  The two spellings must agree. The object parse refuses a field one group lists while its own `group` names another declared group (reported at both places; a `group` naming no declared key is not another group, so the list wins), a field two groups list, a name one list repeats, and `fields` on a group that places a related list (`relatedList`). A field whose `group` names a listing group that leaves it out is shown after the listed fields, never dropped. A listed name the object does not declare is skipped, so removing a field never makes the object unparseable; `os lint` warns about it (`field-group-member-unknown`).
  
  New export: `readFieldGroupMembership` (`@objectstack/spec/data`), the membership `deriveFieldGroupLayout` places sections from, for editors that also show hidden fields.
  
  Studio: dragging a field inside a group, or into another group, now writes those groups' `fields` lists and leaves the object's field declaration order alone. Only the ungrouped bucket, which has no list, still reorders by declaration order. Moving a field to another group from the field inspector does the same once a list is involved.
  
  Field-level security: the object document served to a caller who cannot read some fields keeps each group's `fields` list, with the hidden names filtered out and the rest in order, so the record page and forms keep the layout for that caller.
- eb683b8: feat(security)!: View All and Modify All stop opening fields; `viewAllFields` is the one "every field" bit
  
  **BREAKING** (19.0.0): View All (`viewAllRecords`) and Modify All (`modifyAllRecords`) widen records only. They no longer cast a field vote, so a field that a permission set hides (`readable: false`) or locks (`editable: false`) stays hidden or locked for their holders. Reading every field of an object is `viewAllFields: true` on that object's entry; it votes read, never edit.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: semantic
  
  <!-- adr-0087: registered permission-view-all-fields-beside-record-bypass -->
  
  FROM → TO:
  
  - `objects.<name>: { viewAllRecords: true }` read every field of the object another set hides → it reads none of them. TO keep that read: `{ viewAllRecords: true, viewAllFields: true }`.
  - `objects.<name>: { modifyAllRecords: true }` read and edited every field, the set's own rows included → it reads and edits only what the field rows allow. TO keep the read: `{ modifyAllRecords: true, viewAllFields: true }`, except a field the set's own `readable: false` row hides: that row now hides the field from the set's holders even with the bit, so delete it where they should still read the field. The edit is not restored by any bit, for a field another set locks or a field the set's own field row names without `editable: true` (an omitted `editable` is `false`): grant it with an explicit `editable: true` row in the set that should edit it.
  - The same holds on a `'*'` entry.
  
  **Check your permission sets in one step.** A permission set is affected when one of its `objects` entries, the `'*'` entry included, has `viewAllRecords: true` or `modifyAllRecords: true` and does not have `viewAllFields: true`. For each such entry, add `viewAllFields: true` to it if the set should still read every field of that object. Beside View All that is all the read needs: with the bit, the set reads what View All read before. Beside Modify All it is not: the set's own `readable: false` rows now bind (before, Modify All overrode them), so a field such a row hides stays hidden from the set's holders until you delete the row. For the edit, Modify All no longer grants one: where its holders must still edit a field another set locks, or a field the set's own field row names without `editable: true`, add an explicit `editable: true` row in the set that should edit it.
  
  - Sets in your source: `os migrate meta --from 18 --write` adds `viewAllFields: true` beside every such bit (ADR-0087 conversion `permission-view-all-fields-beside-record-bypass`).
  - Sets saved in a running deployment (Studio-saved, stored in `sys_metadata`): they are **not** rewritten on upgrade, and from 19 they are read with the new meaning. Studio's permission matrix has no control for `viewAllFields` today (it keeps the key when it saves a set that already carries it), so add it to the set's entry through the metadata API. To find them, run `os migrate meta --stored`: it lists each affected entry of a stored set under `viewAllFieldsReview` (read-only), and you fix each listed entry by adding `viewAllFields: true` to it through the metadata API.
  
  The protocol-19 upgrade guide carries the same check as the semantic entry `permission-view-all-modify-all-cast-no-field-vote`.
  
  The error direction is safe: an unconverted set sees **fewer** fields after the upgrade, never more. No field that was hidden opens. A set whose object has no field row in any set changes nothing at all, because a field no set names already follows the object grant.
  
  Also in this change:
  
  - The built-in admin sets (`admin_full_access`, `organization_admin`) already carry `viewAllFields: true` on their `'*'` entry, so they still read every field. They no longer edit a field that another set they hold locks.
  - Explain no longer reports a row-conditioned field lock as "superseded by the Modify All Data field vote": the lock binds per row for every caller.
  - `@objectstack/lint`: the warning `security-superuser-field-mask-inert` is retired, since a set's own field rows now bind beside its own View All or Modify All. `security-cross-set-field-reopen` now reports only a field one set hides that another set's `viewAllFields` re-opens. `security-controlled-by-parent-master-reference-hidden` and the roll-up source-visibility rules now judge a mask beside Modify All like any other mask.
  - `@objectstack/spec` and `@objectstack/metadata-core`: the conversion is a default flip, retired from the load path from day one. Only `os migrate meta --from 18` replays it: the authoring funnel skips it (it is retired from the load path), and the artifact-ingestion door (`DEFAULT_FLIPS_NOT_REPLAYED_HERE`) and every stored-row read (`applyConversionsToStoredItem`, `os migrate meta --stored` included) refuse it by id, so an artifact or stored set is read with the 19 meaning and never handed a field read its author did not write.
  - `@objectstack/core`: `superuserFieldVote` is replaced by `viewAllFieldsReadVote(sets, object, field)`, which answers whether a set's `viewAllFields` reads the field. `holdsSuperuserBypass` is unchanged and answers the record bypass only.
  - `@objectstack/scenarios`: the persona-grant scoring no longer treats Modify All as overriding a field lock.
  - `@objectstack/cli` and `@objectstack/service-automation`: test comments only, restated for the 19 meaning.
- adb65d1: feat(spec)!: `form` is a metadata type of its own — `defineForm`, `*.form.ts` and a stack's `forms:` — and the anonymous form doors read a form over both types (ADR-0159 card ②)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  ADR-0159 makes a public form a `form` item: `name` (`OBJECT.KEY`, the name it is served under), `object` (its one binding) and a form view's body at the top level, its keys taken from `FormViewSchema` by reference. A stack lists them under `forms:`, one per `*.form.ts` module built with `defineForm`. The three old `view` shapes that carry a form (a container's `form`, a `formViews` entry, a `viewKind: 'form'` item) keep loading and serving exactly as before: one projection reads them as `form` items, under the names they are served as today, and nothing an author wrote stops loading.
  
  `@objectstack/platform-objects` ships the `form` type's display label in its metadata-form bundles, translated in every bundled locale.
  
  <!-- adr-0087: registered form-type-define-form-and-packageless-list-at-form-name -->
  
  **BREAKING** (the protocol is narrowed, and a published export changes meaning):
  
  - **The export.** `defineForm` on `@objectstack/spec` and `@objectstack/spec/ui` builds a `form` item. FROM: (since the previous change) no `defineForm`; before that, the Studio metadata-form helper. TO: `defineForm({ name: 'crm_lead.web_to_lead', object: 'crm_lead', sections, sharing })`. The fix for a Studio form: `defineMetadataForm`, as the rename's own entry says; the compiler names every call (a Studio body is refused by `FormSchema`: it has no `name` and `object`).
  - **The refusal.** A package-less `view` write that would store a LIST at a name a read-only package authors as a `form` item is refused with `400 VALIDATION_ERROR`, naming the package — on the save, on the publish of a draft saved before the gate, and on a rollback or revert that restores such a body. Items and container expansions alike. Saves admitted today that it refuses: a list at a name several packages ship; a list at a name whose base has no pair; a re-save of a row the base's pair already holds; a container that overlays the package's own. The door that remains: save the list under another key, or into an app of the environment's own. It bites for a name only from the release in which a package authors it as a `form` item.
  
  What lands with the type:
  
  - `@objectstack/spec`: `FormSchema`, `defineForm`, the registry row (`*.form.ts|yml|json`, overlay-capable, no environment overlay), `form` in the customization package's listed types, the stack's `forms` collection, the `forms` translation family (`forms.NAME` first, the `_views.KEY` title and thank-you tails as the fallback, `_views.KEY.label` never read; a form's own section copy at `forms.NAME.sections.SECTION`, with `objects.OBJECT._sections.SECTION` as its object-level default), the projection `projectViewForms`, the intake layer `formIntakeLayer` / `openFormAt`, and the error code `FORM_ADDRESS_TAKEN`.
  - `@objectstack/metadata-protocol`: the effective `form` read resolves a form over both types in the one served-row order (a stored `view` row over a package's form keeps replacing it when the package moves to `forms:`); a `form` save, reset or delete at a package removes, in the same transaction, only that package's old-shape row that carries that same form — named as the `form` read serves it (form content only: a list of the name, and a container member served under another name, are untouched); an undo puts back the rows the publish moved, for the revert of a package commit and for a refused package publish on a runtime that cannot roll back alike, and when one view row a commit edited cannot be put back, every form item of that commit is kept as published and each is listed in `failed[]`; a `form` left open on a public address another form holds is refused with `409 FORM_ADDRESS_TAKEN`, naming both, on the save, on the publish of a draft whose address another form took after it was saved, and on a rollback to a version open on a held address (a switched-off form that keeps its link still holds the address; a write that leaves the form closed is never refused); the override gate accepts a `form` override over a base that ships the form as an old shape; a stored body whose form content cannot be read closes the links it names and is reported once per process, at `error`, the first time the form doors read it, naming the row, the links it closes and the repair save; and after a refused or undone publish the doors and the meta reads answer only committed state.
  - `@objectstack/rest`: `GET /forms/:slug` and its submit read candidates from the effective `form` read and judge withdrawal across `form` and `view`, effective and per-package, old shapes projected first — narrowing only, in both directions; a body that cannot be read closes the links it names. `/meta/form/NAME` refuses whom `/meta/view/NAME` refuses. `GET /meta/view` answers as before.
  - `@objectstack/lint`: `form-public-address-taken` (gating), `form-consumer-less` (advisory, never for an `overrides` item), `form-object-outside-closure` / `form-object-unknown`; the i18n walk emits `forms.NAME.*` keys and no `_views` tail for a `form` item, a form's section copy at `forms.NAME.sections.SECTION` with `objects.OBJECT._sections.SECTION` as the address it falls back to; the translation reference lint judges a `forms.NAME.sections` key against the form's named sections and their entries. No new advisory for an old shape.
  - `@objectstack/metadata`, `@objectstack/metadata-core`, `@objectstack/objectql`, `@objectstack/runtime`, `@objectstack/cli`: the `forms` collection is loaded, typed, registered and counted for i18n coverage like every other; in `@objectstack/cli` a key translated at the address the walk names as its fallback is covered, and `os i18n extract` scaffolds no translated-locale value over one.
- f42afe7: feat!: protocol 19 — a `view` holds lists only, and a form is its own `form` item (ADR-0159 D7)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: `skills/objectstack-i18n/SKILL.md` sends a form's heading and thank-you panel to the `forms` group and drops `title` / `submitBehavior` from the `_views` row; `skills/objectstack-ui/rules/list-views.md` already teaches `forms:` and refuses a form inside a view
  
  **BREAKING — read this first: record New and Edit dialogs no longer read a form.** On protocol 19 a record's New and Edit dialogs lay out by the object's `fieldGroups` (and each field's `showOnCreate`), never by a form. A create or edit form that a view declared (the container's default `form`, `formViews.default`, `formViews.create`, an item marked `isDefault` or named `OBJECT.create`) stops applying: its sections, tabs, wizard steps, create defaults and form-level required rules no longer shape those dialogs, and nothing converts them into field groups. If your app relied on one, declare the object's `fieldGroups` (and `showOnCreate: false` on the fields a create should not ask for) before you upgrade. `os migrate meta --from 18` deletes such a form from your sources, and the upgrade command removes stored ones of that kind; its report carries each removed form's body and says, per object, whether the object declares field groups. A form that declares a public link (`sharing.publicLink`, switched on or off), one a `type: 'form'` action opens, and one that declares `overrides` is never deleted: it moves.
  
  **BREAKING — the three old form shapes are refused.** FROM a form authored inside a view TO a `form` item in the stack's `forms:`:
  
  | Old shape (protocol 18) | Protocol 19 |
  |---|---|
  | `defineView({ object, form: { … } })` | `defineForm({ name: 'OBJECT.form', object, … })` in `forms:` |
  | `defineView({ object, formViews: { KEY: { … } } })` | `defineForm({ name: 'OBJECT.KEY', object, … })` in `forms:` |
  | `defineViewItem({ name: 'OBJECT.KEY', viewKind: 'form', config: { … } })` | `defineForm({ name: 'OBJECT.KEY', object, … })`, the `config` body at the top level |
  | `translation.objects.OBJECT._views.KEY.title` / `.submitBehavior` | `translation.forms['OBJECT.KEY'].title` / `.submitBehavior` |
  
  The one-line fix: run `os migrate meta --from 18 --write` and apply by hand the edits it lists but cannot prove. The form keeps the name it is served under, so a `type: 'form'` action and a public link keep reaching it. Each old shape is refused with that prescription at `os validate`, at `defineStack` and at the metadata save door: a `view` save that carries `form`, `formViews` or `viewKind: 'form'` answers `422 INVALID_METADATA`, located at that key, and writes nothing. For API callers this changes one error code: a `view` save that carried a form at a public link another form already holds used to answer `FORM_ADDRESS_TAKEN`; it now answers `422 INVALID_METADATA` for the shape, and `FORM_ADDRESS_TAKEN` is answered by `form` saves. `GetUiViewResponse` loses its `form` and `formViews` members the same way; `getUiView` for `type: 'form'` answers the form scaffold `{ object, form }`, typed `GetUiViewFormScaffold`.
  
  **What a `view` read serves.** A `view` list serves lists only: it drops the form members of a stored old-shape container, a stored `viewKind: 'form'` row answers no item by name, and a `form` read serves no form out of a stored old-shape row. The stored rows are neither refused nor rewritten by a read: a stored old-shape container is served by name as stored, and saving that body back through the `view` door is refused (`422`), so no stored state is lost. The Console follows: the list switcher, the Studio view editor and the view preview handle lists only (a view created in Studio is a list), and a form is edited as a `form` item.
  
  **Stored forms: convert, then switch.** A deployment's stored forms in an old shape move only through `os migrate protocol --to 19 --apply --yes`, all or nothing, after `os migrate protocol --to 19` (and `os migrate stored-forms`) previewed what moves and whether the deployment can switch (see *Check stored forms before the next major* in the deployment docs). On protocol 19, `os serve` (and so `os dev` and `os start`) refuses to start, with `FORM_TYPE_SWITCH_REQUIRED`, on a database an earlier release created until that command has recorded the switch; its refusal names the command. A database with no stored form runs it once too and finds nothing to move. A database the server creates from empty is recorded as switched at its first start. No variable or flag skips the refusal. A row that holds the switch is listed with the action for its cause, taken on the release you are running.
  
  **Withdrawn public forms stay closed.** A public form an administrator switched off before the upgrade stays switched off after it, and so does a form that one package ships over another package's object when its withdrawal is stored for that package. `os migrate organization-ownership --apply` carries an organization's public-form withdrawal onto the `form` item a package ships at protocol 19, saved into that package's writable pair when the package itself is not writable; a withdrawal it cannot carry blocks the step and nothing is opened.
  
  **Until the switch, a stored old-shape form is not served.** On protocol 19 a form held only in a stored old-shape row (a container's `form` / `formViews` member, or a `viewKind: 'form'` row) answers `404` on the `form` and `view` doors, whoever asks, until `os migrate protocol --to 19 --apply --yes` has moved it; once moved, it is served as a `form` item under the same name and link. This includes a pre-19 stored copy of a package's form saved open, which protocol 18 served at its link: on protocol 19 it opens nothing until the ceremony moves it, including on a host that assembles its own kernel without the boot guard. A withdrawal stored in such a row keeps its form closed before and after the move.
  
  **Fixes.** A form save into a package's writable pair no longer hangs on SQLite when legacy organization rows exist: the read of those rows joins the save's own transaction instead of waiting for a second connection. `os migrate packageless-overlays` now says that a view container it cannot move is deleted only after `os migrate protocol --to 19 --apply` has moved its form members.
  
  **Validators follow the `form` type.** The form rules now judge `form` saves and `forms:` items, not `view`: `validateFormLayout`, `validatePublicFormFileFields`, `validateThankYouRecordFields`, `validateVisibilityPredicates` and `validatePredicatePathRefs` list `form` where they listed `view`. A `form` save is now refused for a public form's file field (`public-form-file-field`), a thank-you panel's record field (`thank-you-record-field`) and the visibility-predicate family, and a `form` save and read carry the advisories `form-field-unknown` and `form-section-group-unknown`. A `view` save keeps `validateStackExpressions`, `validatePresetComparands` and `validateReferenceIntegrity`; `view-key-collision` judges list views only. `GET /api/v1/meta/form/NAME` serves a package's declared `.custom` override of a form, as the `form` list does.
  
  **Removed exports** (FROM → TO):
  
  - `@objectstack/spec` (`@objectstack/spec/ui`): the `formOverlay` member of `VIEW_METADATA_MEMBERS`, the `'formOverlay'` entry of `VIEW_METADATA_BRANCHES` and that value of the type `ViewMetadataBranch` → none; a flat `viewKind: 'form'` body is read by `VIEW_METADATA_MEMBERS.listOverlay`, whose `viewKind` answers the prescription above, and `selectViewMetadataBranch` names `'listOverlay'` for it.
  - `@objectstack/lint`: `validateInternalFormViews`, `FORM_VIEW_INTERNAL_NOT_LOADED` and `InternalFormViewFinding` → none; the rule `form-view-internal-not-loaded` is retired, so the author-time rule count `os validate` prints drops by one. Its successor, the advisory `form-consumer-less`, reports a `form` item with no public link that no `type: 'form'` action opens.
  
  **New exports:** `@objectstack/spec` `ServedViewItem`, `expandServedViewContainer` and `isServedViewItem` (a container expanded to the list items a `view` read serves), `GetUiViewFormScaffold`, and the error code `FORM_TYPE_SWITCH_REQUIRED`; `@objectstack/runtime` `FormTypeSwitchBootGuardPlugin`, `FormTypeSwitchBirthMarkerPlugin`, `FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE`, `isFormTypeSwitchBootRefusal` and their companions.
  
  <!-- adr-0087: not-required (already-registered view-forms-move-to-form-type, translation-form-tails-move-to-forms) the source conversions and their semantic entries shipped with the move; this change tombstones the shapes they convert, and the four tombstones are filed as 19.* retired-key entries -->
- 2a6f26a: feat(ai): `ai_context` context packs and the `get_record_context` tool over MCP
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up #37177 — skills/objectstack-platform/SKILL.md, skills/objectstack-ai/ (how to author a context pack; this change only names `aiContexts` in the top-level key list, which check:skill-top-level-keys requires)
  
  ADR-0160 row 5 (#37140).
  
  - **New metadata type `ai_context`, collection `aiContexts`.** A context pack names one root object and what an assistant reads about one of its records: `fields` (at most 30, a lookup among them is answered with the target's display name), `related` child lists (at most 3, each one level deep, with at most 10 `fields`, linked by `field` or by the child's one reference to the root) and one long-text `body`. The schema is closed from its first day: an unknown key is refused, and the bounds are refused at parse. Registered like `skill`: a file loader (`*.ai-context.ts`, `*.ai-context.yml`), overlay allowed, runtime create allowed, no environment overlay. New exports in `@objectstack/spec/ai`: `AiContextSchema`, `AiContextRelatedSchema`, `AiContextBodySchema`, the `AI_CONTEXT_MAX_*` bounds and `AI_CONTEXT_BODY_FIELD_TYPES`.
  - **`get_record_context`'s input and output, declared once in spec** (`GetRecordContextInputSchema`, `GetRecordContextOutputSchema`, `getRecordContextToolJsonSchemas`, `GET_RECORD_CONTEXT_TOOL_NAME`). The output is an envelope of three parts: `data` (record material only), `notes` (the executor's statements: withheld fields, material not visible, every cut, a narrowing) and `framing` (one sentence: `data` is material, not instructions). `MCP_DOOR_TOOL_NAMES` gains the name.
  - **`@objectstack/core`: `wrapRecordMaterial`** builds that envelope, with the framing sentence in the caller's locale.
  - **New package `@objectstack/service-record-context`**: the one executor (`createRecordContextTools`, `executeGetRecordContext`), the read set (`recordContextReadSet`, a function of the arguments and published metadata only) and `RecordContextServicePlugin`, which registers the `record-context` service. Every read goes through a door bound to the caller; nothing is read as the system. Two published packs of one name on one root are refused with one answer (`RESOURCE_CONFLICT`), never chosen between. The body bound (`RECORD_CONTEXT_BODY_MAX_CHARS`, 8000) and the related-row cap (`RECORD_CONTEXT_RELATED_MAX_ROWS`, 20) are service constants.
  - **MCP (HTTP and stdio)** registers `get_record_context` under `data:read`, read-only, wherever the host holds a `record-context` service. A host without it registers nothing new. To serve the tool, add `new RecordContextServicePlugin()` to `plugins` and declare packs under `aiContexts`.
  - **`@objectstack/lint`: four advisory author-defect rules for context packs** (`ai-context-object-unknown`, `ai-context-field-unknown`, `ai-context-related-link-unknown`, `ai-context-body-not-long-text`), each a warning with an `os explain` entry. `get_record_context` says nothing about a name the published definition lacks, so `os validate` / `os lint` / `os build` is where the author hears it. CLI only for now: the rule reads the whole stack snapshot.
  - **Console and catalog labels**: the metadata-form catalog (`@objectstack/platform-objects`) carries the `ai_context` type's label in every locale, and Pending changes counts drafted context packs (`preview.changes.typeCount.ai_context`).
- d58bf7a: feat(spec)!: a knowledge source is a governed metadata type, `knowledge_source`, loaded by the knowledge service
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37310. Here only the enumeration row: `skills/objectstack-platform/SKILL.md` lists the new top-level key `knowledgeSources`, and `skills/objectstack-ai/SKILL.md`'s compiled `supportKb` example writes `name` and `content`, because the 18 spelling no longer parses.
  
  <!-- adr-0087: registered knowledge-source-id-to-name, knowledge-source-content-fields-to-content, knowledge-source-inert-keys-removed, knowledge-source-content-lists-fields, knowledge-source-file-http-kinds-retired, knowledge-source-inert-keys-retired, knowledge-source-registration-governed -->
  
  ADR-0161 K4, K5, K6 and K8 item 4 (#37304).
  
  **BREAKING.** A knowledge source written for 18 is refused at parse until it is moved. `os migrate meta --from 18` lists every edit and `--write` applies the ones it can prove.
  
  | Wrote (18) | Write instead (19) |
  |:--|:--|
  | `id: 'support_kb'` | `name: 'support_kb'` (the value is unchanged, so the index is found again and nothing is rebuilt) |
  | `source.contentFields: ['title', 'body']` | `source.content: ['title', 'body']` |
  | `contentFields: ['*']` | `content` with every field named (a hand edit: only the author knows which fields may leave the row store) |
  | `embedding`, `vectorStore`, `adapterConfig`, `refresh.cron` | delete the key: nothing read it |
  | `source.kind: 'file'` or `'http'`, with `prefix`, `mimeTypes`, `urls`, `userAgent` | a source indexes the records of one object (`kind: 'object'`); a file or URL source has no replacement |
  | `knowledge.indexDocument(…)`, `knowledge.deleteDocument(…)` | no call: the service builds every document from the records a source selects; `reindexSource` rebuilds a source |
  | `KnowledgeServicePlugin({ sources: [{ id, … }] })`, `registerSource({ id, … })` | the same call with the 19 shape, or the source shipped as metadata in the stack's `knowledgeSources` |
  
  What changes:
  
  - **The type.** `knowledge_source` is registered in the metadata type registry with the one schema `KnowledgeSourceSchema`; a stack carries its sources in the new top-level collection `knowledgeSources`, in `*.knowledge-source.ts` or `.yml` files. An item can be created and changed at run time (Studio, MCP); it takes no environment overlay. Studio's menu lists the type, and the metadata form bundles carry its label in every locale. Two packages may each ship a source of one name (ADR-0150, addendum of 2026-11-25): each has its own index, and `search_knowledge` lists a package's source as `NAMESPACE-NAME` and takes that spelling in `sourceIds`.
  - **The schema is strict.** An undeclared key is refused, never dropped. `content` is a non-empty list of field names; an empty-string member is refused, and `'*'` is refused with the instruction to list the fields: embedding is egress, and the wildcard sent every text field of a record to the embedder, including one added to the object later. Credential-class and `internal` fields stay unindexed even when named.
  - **The loader.** `KnowledgeServicePlugin` reads the published items when it starts and follows the type while it runs: an added source is registered and built when a build is due; a changed one is registered again, and a changed `where` or `metadataFields` rebuilds inside the generation while a changed `content` or `split` builds a new one; a removed one is unregistered and its index dropped. The reap guard now follows the sources, so a retention delete on an object first indexed by a source added after boot de-indexes the row. A deployment that holds an item and mounts no knowledge service says so once at boot, naming the items.
  - **`IKnowledgeAdapter.dropSource?(ctx)`** removes everything an adapter holds for a source: every generation, the one under construction included, and what it recorded about the index. `knowledge-memory`, `knowledge-pgvector` and `knowledge-turso` implement it, and the contract suite (`@objectstack/service-knowledge/testing`) takes a new `implements.dropSource` declaration. Over an adapter without it, a removed source's index is kept and the service says so once. An adapter is handed the source's index key as `ctx.source.name` (it was `ctx.source.id`): the bare name for a source no package holds, so an existing index is found under the same key.
  - **A capability of its own.** New platform capability `manage_knowledge_sources`: a write of a `knowledge_source` through `/meta` (REST and the dispatcher: save, publish, rollback, delete) and through the MCP draft door needs it beside `manage_metadata`. Platform administrators hold it by default; a grant on the indexed object's records does not imply it. A caller without it is refused `403 PERMISSION_DENIED`, naming the capability. The package doors ask it too: every write to an existing package that holds a knowledge source (an item, a pending draft, or for the commit revert and the rollback a commit that touched one) needs the capability: enable, disable, publish, publish-drafts, discard-drafts, the commit revert, rollback, revert, adopt-orphans, duplicate, the manifest update and delete. A package that holds none is written as before. The install door is not asked, and neither is ensure-customization, which writes nothing of the base and creates an empty pair. For a caller without the capability the doors read the package's holding before their own request checks, so such a caller hears this `403` ahead of a `400`, `404` or `422` the door would have answered for the same request; a holding that cannot be read refuses `503` and changes nothing (a host with no metadata store holds none). A duplicate also admits each knowledge source it copies for the caller (source admission, below), and refuses the whole copy when one is refused.
  - **Source admission at save.** Those same doors save a source only when its author may themselves search what it would index: an object of a disabled package, an object the API does not serve for `search`, a system object without `enable.aiReadable`, or a field the author may not query refuses the save `403`, naming the object or the field; a verdict that cannot be reached, or a knowledge service that is registered and cannot be resolved, refuses `503`. The fields judged are the ones the source serves and the ones its `where` reads, at save and at search: a source whose `where` reads a field a caller may not query is not searched for that caller. Over MCP it is the human who is judged. Where no knowledge service is mounted there is nothing to ask, and the save goes on.
  - **One name, one source.** `KnowledgeServicePlugin({ sources })` and `registerSource` stay a door for the same schema and parse with it: a retired key is refused with its prescription (`400 VALIDATION_ERROR`), not converted. A source registered in code belongs to no package. It shares one slot with an environment-authored item of the same name, and the second of the two to arrive is refused `409 RESOURCE_CONFLICT`, naming both doors; a metadata item reloading its own earlier version is not a second arrival.
  - **The push door leaves.** `IKnowledgeService.indexDocument` and `deleteDocument` are removed, with the `file` / `http` branches that served them. They are runtime-interface-only members with no metadata form, so the compiler reports each call (`TS2339`).
  - **Removed exports**, twelve, all from `@objectstack/spec/ai`. The whole `embedding` module leaves with `embedding` and `vectorStore`, because the knowledge source was its only composer: `EmbeddingModelSchema`, `VectorStoreSchema`, `VectorStoreProviderSchema` and the types `EmbeddingModel`, `VectorStore`, `VectorStoreProvider`. The source kinds leave with `file` and `http`: `FileKnowledgeSourceSchema`, `HttpKnowledgeSourceSchema`, `KnowledgeSourceKindSchema` and the types `FileKnowledgeSource`, `HttpKnowledgeSource`, `KnowledgeSourceKind`. None has a replacement; an import of one is a compile error.
  - **CLI.** `os knowledge status` prints the package that holds a source and no longer prints a source kind.
- d2caaec: feat: an object can keep its record page from pinning the overview, with `pinOverview: false`
  
  Clause-②: yes (widening) — `ObjectSchema` gains the optional boolean `pinOverview`; `RecordPageColumns` gains the optional `pinOverview` prop, and `recordPagePinsDetails` an optional fourth argument of the same name
  Metadata-protocol: added
  
  On a wide desktop full record page the overview (the record's own fields) is pinned to a left column beside the other tabs. An object can now turn that off with `pinOverview: false`: the page keeps the overview as its first tab, open by default, and lays its fields out by width in up to three columns, as a page whose overview is its only tab does, at any width and also when the overview holds a related table. Leaving the key out, or writing `true`, keeps the page exactly as before. Only the desktop full standard record page reads it: the side preview and a phone never pin, so they look the same either way, and print pages and authored `kind: 'full' | 'html' | 'react'` pages do not read it. An object extension cannot write it (refused with a message naming `ObjectSchema.pinOverview`), and a non-boolean value is refused at parse. The object metadata form offers it as a switch; an untouched switch writes nothing.
  
  Nothing to migrate.
- 319b06f: feat: an object can draw field groups as tabs of its record page, with `fieldTabs`
  
  Clause-②: yes (widening) — `ObjectSchema` gains the optional `fieldTabs: [{ key, groups }]`; `@object-ui/plugin-detail` exports `fieldTabIdOfField` and the type `RecordPageFieldTab`, and `DefaultPageColumns` gains the optional `fieldTabs`
  Metadata-protocol: added
  
  `fieldTabs: [{ key: 'content', groups: ['content', 'import'] }]` takes the named field groups out of the standard record page's overview and draws them as a tab right after it (`?related=fields:content`), before the related lists and the built-in tabs, in declared order; on a pinned page the first field tab is the one open beside the overview. The tab's title and icon are its first group's, and a one-group tab draws no second heading. The overview keeps the groups no tab names, the ungrouped fields, the body tables and the approval band. Each tab has its own "show empty fields" row; a tab whose groups are all hidden (`visibleWhen`) or missing on the served object is not drawn; the reader cannot move or hide these tabs; a cited `?section=` inside a tab opens that tab first. The entry form, print pages and authored pages are unchanged.
  
  The parse refuses a group the object does not declare, a group two tabs name, a group with `relatedList`, a repeated `key`, and the form-level keys (`fields`, `label`, `icon`, `visibleWhen`); the undeclared-group refusal and the `fields` refusal name the form-level `FormSchema.fieldTabs`, which lists field names. `FormSchema.fieldTabs` in `@object-ui/types` refuses a missing `fields` with a message naming `ObjectSchema.fieldTabs`. An object extension cannot write the key. `composeStacks` with `objectConflict: 'merge'` refuses two declarations of one object whose `fieldTabs` differ, as it does every other object-level collection. The object metadata form offers it as a repeater. `os lint` warns (`object/field-tabs-empty-overview`) when the tabs take every field out of the overview.
  
  Absent: unchanged. Nothing to migrate.
- d59478f: feat(metadata-core)!: a knowledge source is saved only on a deployment that mounts the knowledge service
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered knowledge-source-save-refused-without-knowledge-service -->
  
  **BREAKING** for an author who saves a `knowledge_source` on a deployment that registers no knowledge service: the save was accepted before and is refused now. Nothing there loads, indexes or searches the source, and the service is mounted when the server starts, never while it runs, so the accepted item was kept and never served; only a boot log line said so, which a Studio, REST or MCP author does not see.
  
  - **`@objectstack/metadata-core`.** `authoredKnowledgeSourceRefusal` answers a refusal, `503 SERVICE_UNAVAILABLE`, when no knowledge service is registered and the writer is not the engine. The message names the item, the reason and the fix: add `requires: ['knowledge']` to the stack (or, on a host that composes its own kernel, `KnowledgeServicePlugin` and a knowledge store), restart, then save the source. Every door that asks it refuses the save with that answer and writes nothing: `PUT /meta/:type/:name` on both transports, the MCP `save_metadata_draft` tool, and a package duplicate that would copy a source.
  - **`@objectstack/objectql`.** The boot line for `knowledge_source` items held with no knowledge service names the same fix: `requires: ['knowledge']` and a restart (or `KnowledgeServicePlugin` and a knowledge store on a host that composes its own kernel), where it named the plugin and an adapter.
  - **`@objectstack/spec`.** The upgrade guide carries the `knowledge-source-save-refused-without-knowledge-service` entry.
  - **`@objectstack/skills`.** The `objectstack-ai` skill's Knowledge Sources section says that on an app that ships no source, a run-time save is refused (`503 SERVICE_UNAVAILABLE`, nothing written) until the stack declares `requires: ['knowledge']` and the server restarts. It used to say such items are never indexed. The eval case for an app that authors its sources at run time expects the same.
  
  Unchanged: the engine's own writes (a package install, a seed, a migration) are not refused; a registered knowledge service that is not the platform's (one with no `admitAuthoredSource`) answers for its own sources and the save goes on; stored items are not rewritten or refused at boot.
  
  ## FROM → TO
  
  - A deployment whose stack neither declares `requires: ['knowledge']` nor ships a `knowledgeSources` entry, where authors save knowledge sources → add `requires: ['knowledge']` to the stack, restart, then save the source.
- 724b369: feat(spec): `notices` on an action, warnings its dialog draws before submit, in `record:alert`'s vocabulary
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  An action that opens a dialog before it runs (a param dialog, or the confirm dialog of `confirmText`) can now declare `notices`: a map from a snake_case notice name to a notice the dialog draws above its description, each while its condition holds.
  
  ```yaml
  notices:
    mail_not_delivered:
      severity: warning
      title: No email will be sent
      body: This deployment does not deliver mail.
      visible: features.emailDelivery != true
  ```
  
  - **`record:alert`'s vocabulary.** A notice takes the record page banner's names: `severity`, `title`, `body`, and `visible` for its condition. `severity` is the banner's own closed set (`info`, `warning`, `error`, `success`), one schema mounted by both: `RecordAlertProps.severity` now mounts it too, with the same values. The banner's `icon`, `action`, `dismissible` and `dismissKey` are refused on a notice, each with a sentence saying why; `label` renames to `title`, as it does in a translation bundle.
  - **Plain text.** `title` and `body` are `I18nLabel`s: a non-blank string or an inline locale map, with no markup, link, button or template. A notice declares at least one of them. An unknown severity, a non-string label, a blank one, or a notice with neither is refused at parse.
  - **Named, so each notice has a stable translation key.** The text is translated at `objects.<object>._actions.<action>.notices.<notice>.title` / `.body` (`globalActions.<action>.notices.<notice>.*` for an action with no object). `translateAction` overlays it leaf by leaf, only for the leaves a declared notice authors. `os validate` reports a translated notice the action does not declare, or a translated leaf the notice does not author (`translation-target-unknown`), and the translation extractor lists each declared leaf.
  - **The action's own condition.** `visible` takes the shape of the action's `visible` and reads the same scope (the record the surface holds, the signed-in user, `features`), with no new root. `os validate` checks it as it checks the action's `visible`. Omitted, the notice is drawn whenever the dialog opens.
  - **Only on a dialog host.** `notices` on an action with neither `confirmText` nor a non-empty `params` is refused at parse: no dialog opens to draw it.
  - **Display only.** Nothing gates on a notice. The action's endpoint, its outcome and its outcome copy are unchanged by it. The served object schema's field mask reads only a notice's `visible`: a notice whose `title` or `body` mentions a field the caller cannot read does not remove the action from what that caller is served, and a notice whose `visible` reads such a field removes the action, as any other condition on it does.
  - `alerts` and `warnings` on an action are refused with a rename to `notices`.
  
  The key is `planned` in the liveness ledger: it parses, translates and is checked, and the console's dialogs do not draw it yet. `@object-ui/core` lists `notices` among the spec's action keys, so the console stops treating it as an unknown key.

### Patch Changes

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
- a23164e: feat(spec, ui): an object takes a colour from a fixed palette, and its icon is drawn as a white glyph on a square of that colour
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - **`ObjectSchema.color` (new, optional).** One name from a closed palette of nine: `gray`, `blue`, `teal`, `green`, `amber`, `orange`, `red`, `pink`, `purple` (exported as `OBJECT_COLORS` and the `ObjectColor` type from `@objectstack/spec/data`). No free colour values: `color: '#ff0000'` is refused, and the refusal lists the nine names. An object without a `color` is drawn in the neutral `gray`. Nothing to migrate: every existing object stays valid and simply has no colour.
  - **The AI blueprint carries it too.** `BlueprintObjectSchema.color` is the same leaf (required-but-nullable on `SolutionBlueprintStrictSchema`, like `icon`), and its rule asks the model to colour every object and give each object of one solution a different colour while the palette lasts. A producer of the STRICT shape must now send `color` on each object, `null` when it has none; the lenient shape a stored blueprint is read with keeps it optional.
  - **`ObjectIconTile` (new, `@object-ui/components`).** Draws an icon name as a white glyph on a rounded square of a palette colour, in four sizes. Each name has a light-theme and a dark-theme value chosen so the white glyph keeps at least 3:1 contrast. `OBJECT_COLOR_TILE_CLASS` and `objectColorOrDefault` are exported with it.
  - **Navigation draws objects as tiles.** In the sidebar, the app-home menu and the phone menu, every entry that opens an object is drawn as that object's tile: the entry's own `icon` when it names one, else the object's, on the object's colour. Dashboards, pages and links keep their line icons. `NavigationRenderer` takes a new `resolveTargetColor` resolver (`NavTargetColorResolver`) beside `resolveTargetIcon`; the console answers it from the object metadata it already holds (`useNavTargetColor`). A host that passes no `resolveTargetColor` gets its object entries as gray tiles where it had line icons.
  - **The designer picks icon and colour together.** In the object's settings, the icon picker shows the nine colour swatches, and the trigger and every icon in the grid are previewed as the tile they become. The picker elsewhere (pages, apps, navigation entries) is unchanged: only objects carry a colour.
  - The other places that draw an object's icon (list and record headers, search, related-record chips, the designer's object lists) switch to the tile in a follow-up release.
  
  `@objectstack/metadata-core`: the field-level-security reference table classifies the new `color` key as `keep` (a palette name names no field).
  
  `@objectstack/platform-objects`: the generic object form's metadata-form packs ship the new `color` row's label and help text in all 10 locales.
- 6db1dc2: feat: the form's line-item table edits people, multi-select, tags, check and rating cells the way the main list does
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  `InlineGridColumnSchema.type` (a relationship field's `inlineColumns`, a form view's `subforms[].columns`, and the page blocks that carry the same column) accepts five more cell types, each spelled as its namesake field type: `user` (people), `multiselect`, `tags`, `boolean` (check) and `rating`. The column also takes an optional `max`, the star count of a `rating` cell (default 5).
  
  In the line-item table:
  
  - A `user` cell opens the main list's person picker under the cell: a searchable list with recent people and Clear; a pick writes and closes. `multiple` holds several people.
  - A `multiselect` cell holds several of its options and a `tags` cell holds free-form tags. Each opens its searchable list under the cell; a click outside or Tab writes what was picked, Esc writes nothing. A list emptied in the cell writes `null`, as a cleared multi-value field stores, so a line whose only value was removed is still a blank line. A `tags` cell takes no `options`.
  - A `boolean` cell is a checkbox: a click or Space toggles it and writes `true` / `false`.
  - A `rating` cell draws its stars; a click on a star, or a digit key on the cell, sets it, and 0 clears it.
  - Read-only and list-mode cells show people by name, a rating as its stars, a multi-select's option labels, and a check cell as the session's yes/no word.
  
  Visible change on existing forms: a column the table derives from a child field (no `type` written) now follows that field. A `boolean` / `toggle` field becomes a checkbox instead of the yes/no select, and it writes `true` / `false` instead of the strings `'true'` / `'false'` (the server reads both the same). A `rating` field becomes stars instead of a number box. `user`, `multiselect`, `checkboxes` and `tags` fields get their own cells instead of a plain text box that took a typed user id or a single option. A column that writes its `type` is unchanged, a `type: 'select'` column over a boolean field included. Which derived columns are visible by default is unchanged.
  
  The field-level security scrubber classifies the column's new `max` key as kept (a number, never a field name).
- 70194ff: feat(audit): a record's activity stream shows each changed field's old → new values by default, with a new `fieldHistory` off switch on the object and the field, and a reader is served only the changes of fields they may read
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A record's activity stream now shows `Field: old → new` for every changed field, on every object, unless the object or the field turns it off. Before, values showed only for a field that declared `trackHistory: true`. Every other change was named by its field label alone.
  
  - **New `enable.fieldHistory`, with no default.** Absent: values show. `false`: off for the object, and a change names its fields only. It has no default so that a parsed body never writes one. A built artifact or a stored definition therefore gets values when it is upgraded, with no rebuild.
  - **`enable.trackHistory: false` alone no longer turns values off.** The flag keeps its meaning: with `true`, the default record page shows the compliance ledger's field changes to a reader the ledger serves, and the derived `history` API verb is served. To keep an object's activity free of values, write `enable: { fieldHistory: false }`. Every platform object that wrote `trackHistory: false` now also writes `fieldHistory: false`.
  - **New field `fieldHistory`, with no default: the field's off switch.** Absent shows the values, `false` names the change without them, `true` shows them (a media or JSON type included). Under an object with `enable.fieldHistory: false`, values stay off whatever a field says.
  - **Field `trackHistory: false` no longer means anything: it reads like absent, so the values show.** The field designer wrote it on every save while the key meant nothing, so a stored `false` cannot be told from a choice. `trackHistory: true` keeps one job: it opts a media or JSON field in. A credential field (`secret`, and `password` off better-auth objects) never shows values, because both sides are the same mask. A media or structured-JSON field (`image`, `file`, `avatar`, `video`, `audio`, `signature`, `composite`, `repeater`, `record`, `location`, `address`, `code`, `json`, `vector`) shows them only with an explicit `true` (`fieldHistory` or `trackHistory`).
  - **The new field key is classified where every `FieldSchema` key is.** The SQL driver counts `fieldHistory` as a presentation key, so creating a column never reads it. The field-level-security scrub keeps it as written, because a boolean names no field.
  - **Who reads a value:** the field-change code (`metadata.summary_message`) is now served to readers. It is narrowed change by change with the same field answer as `metadata.old` and `metadata.new`. A reference field's change is kept only for a reader served the referenced record's title. When a reader is not served some of a summary's changes, the summary is rebuilt from the changes they are served instead of being dropped whole. The full audit ledger is not widened.
  - **A long value no longer fails the activity insert.** The stored summary is fitted to `sys_activity.summary`'s `maxLength` (500): each side is cut first, then trailing changes are left out. The code keeps every change, with each side capped at 1,000 characters.
  
  To keep an object's activity free of values, set `enable: { fieldHistory: false }` on it. For one field, set `fieldHistory: false` on that field; `trackHistory: false` does not turn values off.
- 70d07fd: feat: an object arranges its actions per scope (`actionLayout`: pinned buttons and the 「More」 order), and the design mode sets it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #36630
  
  A page header draws at most three of its actions as buttons and puts the rest in its 「More」 menu. An object now arranges them itself with the new optional key `actionLayout` on `ObjectSchema` and `ObjectExtensionSchema`: `{ list?: Arm, record?: Arm }`, where `Arm = { pinned: string[], more?: string[] }`. `pinned` names the buttons in the order drawn, at most three (`[]` pins none); `more` orders the 「More」 menu; an action the scope places that neither part names goes to the end of 「More」 in its default order. A pinned action that is hidden leaves its button out, and no other action takes its place.
  
  - `list` arranges the actions placed at `list_toolbar` and the list page's built-ins `$import` and `$export`. A built-in is only ever pinned: one named in `more` is refused with its reason, since not pinned the list page draws it in its own Import / Export menu.
  - `record` arranges the actions placed at `record_header` or `record_more`. It is a scope, not a page: the record page header, the side preview and a phone's bottom action bar all read it. A `page:header` that authors its own `actions` list keeps that list.
  - An arm left out (or the key left out) draws that scope exactly as before.
  
  What each package gains:
  
  - `@objectstack/spec`: the key and its shape refusals at every door (more than three pinned, a name given twice in one part or in both, a malformed name, a built-in the scope does not have, a built-in in `more`, since a built-in is only ever pinned), each with its reason. New exports `OBJECT_ACTION_LAYOUT_PINNED_LIMIT`, `OBJECT_ACTION_LAYOUT_SCOPES`, `OBJECT_ACTION_LAYOUT_BUILTINS` and the types `ObjectActionLayoutScope`, `ObjectActionLayout`, `ObjectActionLayoutArm`. The object form offers it under Advanced, one JSON row per arm.
  - `@objectstack/objectql`: `actionLayout` joins `fieldGroups` and `relatedLists` as a key only the base's paired `.custom` package writes on an `object_extension` (ADR-0146 D10). It is applied last, after every other layer, arm by arm: each arm it writes replaces the served arm for that scope whole, and an arm it leaves out stays. A manifest's `objectExtensions` entry now carries the key to the fold.
  - `@objectstack/metadata-protocol`: the one judge refuses `actionLayout` from any other package, naming the action's own `locations` and `order` as the way to place an action the package brings. Each door says it its own way: publish, restore and draft promotion of an `object_extension` answer `VALIDATION_ERROR` / 400; marketplace install refuses the package body with `VALIDATION_ERROR` / 422; `os validate` and `os build` exit non-zero and print the row; the registry fold skips the key and leaves a note.
  - `@objectstack/lint`: `validateObjectActionLayout` (`object-action-layout-unknown`, `object-action-layout-not-placed`, at `error`) refuses in `os validate`, `os build` and `os lint` a name, in either part, that is no action of the object or is not placed in the scope its arm arranges.
  - `@object-ui/types`: `arrangedHeaderActions(actions, arm, scope)`, the one reader both record headers and the list header apply, and `readActionLayoutArm`.
  - The console: both record headers (the default page's and an authored `page:header` with `placedActions: true`) and the list header draw the arrangement. In the design mode, 「Header buttons」 at the end of the page header lists the scope's actions under 「Pinned to header」 and 「Other」 (the 「More」 menu), each dragged into order; a dot moves an action between them, a fourth pin is refused with a toast, the header shows the change at once, and 「Save」 writes only the arms that changed: into the object's own package when it is writable, else into the installed object's customization package as an `object_extension`, through the one writer of an installed object's arrangement (`saveObjectExtensionArrangement`, whose patch type now takes the object-shaped `actionLayout`), which refuses a customization package the server does not list writable. A name the scope no longer offers is listed in the panel as left out. A name the header cannot draw is refused at save with its reason. New `@object-ui/i18n` keys under `designMode.pins`.
- 28588d0: feat(spec): a field can say it is not asked for when a record is created (`showOnCreate`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #36455
  
  `FieldSchema` gains `showOnCreate`, an optional boolean. Absent or `true`, the field is asked for when a record is created, as today. `false` says the business does not ask for it at creation: every create surface (the create dialog, the full-page create, an action-opened create) leaves it out, while editing, the record page and lists keep showing it, so the value is filled in after the record exists.
  
  - The one pair refused is `showOnCreate: false` on a `required: true` field, at the field's `showOnCreate` key, at every door that parses a field (`defineStack`, `os validate`, the metadata save): a required field is always asked for when a record is created, so the person creating it sees every value the record must have. The message names both fixes (keep the field on create, or drop `required`). A declared `defaultValue` makes no exception: the field is still asked for, with its default filled in. A `requiredWhen` field is accepted, since its gate is a predicate the parse cannot judge; the write door still refuses a create born inside it.
  - No create surface reads the key yet: it is `planned` in the liveness ledger, and the Console's create surfaces read it in the change that follows. Nothing that parses today is refused, and no parsed field's output changes (the key has no default).
  - `@objectstack/driver-sql` and `@objectstack/metadata-core` classify the new key in their every-field-key ledgers: `FIELD_KEY_STORAGE_CLASS` marks `showOnCreate` `presentation` (the DDL never reads it), and `FIELD_REFERENCE_POSITIONS` keeps it, since it is a boolean that names no field. Neither changes what it does with any field.
- c45dd80: feat(setup): Setup → Configuration → Public forms lists every public form of the environment and switches it on or off
  
  Clause-②: yes (widening) — a new Setup navigation id `nav_public_forms`, a new component id `forms:public-forms`, new language-pack keys (the `publicFormsSetup` block and the nav label) in every shipped locale, and `anonymousFormIntakeWithdrawnIn` newly exported from `@objectstack/spec/ui` (moved from `@objectstack/metadata-core`, which re-exports the same binding)
  Metadata-protocol: none
  
  A system administrator (`manage_platform_settings`, the capability the Setup entry asks) now has one page for the operations side of public forms. It lists every public form of the environment: its name, the object a submission creates a record of, its address, and whether it is on. Per row: switch it on or off, copy its address, or open it in a new tab. A form is designed (created, deleted, its fields and title changed) in Studio, not here.
  
  - **Which forms are listed.** A form view whose `sharing` opens it to anonymous intake once switched on (`allowAnonymous: true` and a `publicLink`), read by the same rule the anonymous form routes use (`anonymousFormIntakeCandidates`). A switched-off form stays listed and can be switched back on. A form with no public address or no anonymous access is an internal form and is not listed. The list is the effective one (`GET /meta/view`), so an installed app's form switched off in this environment lists as off.
  - **Where a switch is saved.** The switch is the form's `sharing.enabled`, saved and published at once. A form of a writable package is saved in that package. A form of an installed (read-only) app is saved as this environment's customization, an override in the app's `.custom` package (ADR-0146), never an edit of the app's own package, so the app upgrades as before. Switching such a form back on removes the override when it held nothing but the switch, so the app's own form is served again; an override that also carries design changes keeps them, with the switch on.
  - **A form its installed app ships switched off** (its address kept, `enabled` or `allowAnonymous` set to `false`, or `enabled` omitted, which the stack schema reads as `false`) stays closed whatever the environment saves: the anonymous routes treat the app's own document as a withdrawal that no override re-opens. The page judges this with the routes' own function, `anonymousFormIntakeWithdrawnIn`, now declared in `@objectstack/spec/ui` beside the rest of the intake rule; `@objectstack/metadata-core` re-exports the same binding, so the server's import is unchanged. The page lists such a form as "Off (switched off by its app)" with its switch disabled, also when an override already switches it on, and a switch-on writes nothing and says the app ships it switched off. A form whose app's document cannot be read is shown as status unknown, never as on.
  - **After an app upgrade**, switching back on an override taken from an earlier version restores the app's own form when the form is otherwise unchanged. When it is not, the override is kept with the switch on and the page says the form stays on the app's earlier version, which Studio's "Restore package original" undoes.
  - A switch over a draft already pending where it would save writes nothing and says so: that draft is its saver's and is never published on their behalf.
  - A switch writes the form's metadata, which the server lets only a `manage_metadata` holder do. Without it the page still lists the forms but disables the switches and says why. A refused switch, and a list read that fails, are told in business words, never the server's raw message.
  - A switched-off form keeps answering as it does today: `404 FORM_NOT_FOUND` at its address. No route, error code or stored key is added.
  
  New Setup navigation entry `nav_public_forms` in `group_configuration` (label "Public Forms", in every shipped locale) opening the component `forms:public-forms`; the Setup navigation now carries 35 entries. New locale block `publicFormsSetup` in every console locale. Not shown: when a form last took a submission, since a submission is an ordinary record of the form's object and records no form.
- 021524c: feat(spec,ui): a field can be read-only by hand at the console while actions, imports, the API and flows keep writing it (`uiReadonly` / `uiReadonlyWhen`)
  
  Clause-②: yes (widening: two new optional authorable keys `Field.uiReadonly` and `Field.uiReadonlyWhen`)
  Metadata-protocol: added
  Skills-docs: follow-up #37405
  
  A status column that only moves through actions, or a field an integration fills, used to have no honest declaration: `readonly: true` also strips every client write, so the action, the import and the API lost the field too. Fields now carry two lock tiers:
  
  | | server lock: no client writes | hand lock: no person edits at the console |
  |:--|:--|:--|
  | always | `readonly` | `uiReadonly` |
  | conditional | `readonlyWhen` | `uiReadonlyWhen` (CEL, the same scope as `readonlyWhen`) |
  
  - **`uiReadonly: true` / `uiReadonlyWhen`.** These console surfaces lock the field: the create and edit dialogs (the field is left off them and out of the payload they submit, so a create from the console lands on the field's `defaultValue`, and a `required` field therefore needs one), the record page's inline edit and stage path, the highlight-strip chip, grid inline edit and its multi-row save, kanban drag between columns grouped by the field, calendar drag, and the line-item grid (a `uiReadonly` child field is not a derived column, and an authored column over it is locked; a `uiReadonlyWhen` one locks its cell per row). The Gantt, the timesheet cell, the kanban swimlane drag and the in-app assistant do not read the keys yet. The engine never reads either key, so REST, import, declarative and script actions, and flows write the field, and the object's validations (a `state_machine`, for one) judge each write.
  - **`uiReadonlyWhen` is judged on an existing record only** (the create dialog does not read it, nor does a new line-item row), over the host's predicate scope on every surface. Grids and list views fetch the operands of a shown or dragged field's lock predicates. A predicate that cannot be evaluated LOCKS the field (no server judges the hand lock), the edit dialog refuses to submit until it is fixed, and `os validate` checks it as it checks `readonlyWhen`.
  - **Refused: `uiReadonly: true` beside `readonly: true`** (at `['uiReadonly']`, at every door that parses a field: `defineStack`, `os validate`, metadata save). Keep one: `readonly` when no client may write the field, `uiReadonly` when people at the console may not. `uiReadonlyWhen` beside `readonlyWhen` is accepted.
  - **Kanban: a `readonly` lane field no longer drags.** The board read no field lock before, so a card grouped by a `readonly` field could be dragged and its PATCH was silently stripped. The board now reads both locks.
  - **`@object-ui/core` exports the one verdict:** `fieldReadOnlyByHand(def, record?, context?)`, `fieldStaticallyReadOnlyByHand(def)`, `fieldHasConditionalHandLock(def)`. `resolveFieldRuleState` takes `uiReadonlyWhen` in its rules and `uiReadonly` in its statics. The import wizard's target mapping and the Studio/designer reads stay on the raw `readonly`.
  - **MCP `describe_object`** reports `uiReadonly` and `uiReadonlyWhen` as their own keys where set (never folded into `readonly`, which tells an agent to leave the field out of a write), on the HTTP and the stdio transport, and the tool description names them.
  - **Censuses and Studio.** The FLS reference scrub classifies both keys (`@objectstack/metadata-core`: `uiReadonly` kept, `uiReadonlyWhen` an expression position). A caller denied a field the `uiReadonlyWhen` reads is served the field with `uiReadonly: true` in place of the predicate, so the lock never opens for them. The Studio field form offers both rows beside Read-only and Read-only when, with their labels and help translated in every metadata-forms locale pack (`@objectstack/platform-objects`).
- 3c617a2: feat: forms leave `view` — the protocol-19 form move and its switch command (ADR-0159 card ⑤b, part 1)
  
  Clause-②: yes
  Metadata-protocol: none
  
  **Sources.** `os migrate meta --from 18` moves each form a stack authors in `views[]` — a container's `form`, a `formViews` entry, a `viewKind: 'form'` item — to `forms[]`, under the name it is served as today, its binding lifted to `object` and its body at the top level, with its `sharing` block, switch and `overrides` declaration as written (conversion `view-forms-to-form-items`). An internal record form (a record-form slot, no public link, no `type: 'form'` action that opens it, no `overrides`) is deleted: New and Edit lay a record out by the object's field groups. A form that declares a public link, switched on or off, is never deleted, and an item that declares `overrides` always moves. A container left with no member is removed. A translation bundle's `objects.OBJECT._views.KEY.title` and `.submitBehavior` move to `forms['OBJECT.KEY']` for each form that is a `forms[]` item after the move (conversion `translation-view-form-tails-to-forms`); `label` and `description` stay. What the move cannot decide — a form whose `data.object` disagrees with its container, a non-object `data` binding, a key a `form` item does not carry, a name `forms[]` already holds, an unreadable body, two forms on one public address, a moved override for `os validate`, the translation tails of a form left in `views[]` or named by no `forms[]` item, a translation tail `forms` already holds, a `_views` label of a moved form — is left in place or moved as written and listed per site by `os migrate meta`. The two semantic entries are `view-forms-move-to-form-type` and `translation-form-tails-move-to-forms`.
  
  **Stored rows are not rewritten by the conversions.** `view-forms-to-form-items` and `translation-view-form-tails-to-forms` are on the stored seam's `STORED_ROWS_NOT_REWRITTEN`: a stored `view` row keeps its forms, read through the projection, and a stored translation row keeps the `_views` tails those forms are read through. The artifact forward door (`@objectstack/metadata-core`) refuses both by id too, so an installed package keeps its forms in `views[]`, read through the projection, until the deployment switches.
  
  **`os migrate protocol --to 19`** is the deployment's switch. It previews by default (the stored-form census, and whether the deployment can switch; exit 1 when a row holds it, each row with the action for its cause). `--apply` runs the stored-form ceremony all or nothing, runs the census again, and only when nothing is left to move or remove records a verified `sys_migration` row, `adr-0159-form-type-switch` (`FORM_TYPE_SWITCH_MIGRATION_ID` in `@objectstack/spec/system`). A held run writes nothing, the marker included; a database whose driver cannot roll back is refused first.
  
  `form-view-modal-size-removed` now applies after the move (its result over sources is unchanged; its notice names the form's address on 19). `@objectstack/lint` adds `shippedFormNames` (what a package ships as `form`, in either type, through the projection) and D7-b's rule `form-override-base-ships-no-form` with its remedy, which `os validate` prints for an override of a form its base does not ship: remove the item, or correct the name.
- 66452df: feat(platform-objects,services,plugins): platform select options declare the colours they render with
  
  Clause-②: no
  Metadata-protocol: semantic
  
  The renderer now colours a select option only when its author declared a colour. Every platform-shipped option that took its colour from the renderer's value table now declares that colour itself, in the same palette family, so no platform badge turns neutral: `sys_notification.severity` and `inbox_message.severity` (info blue, warning yellow, critical red), and the status and state options of jobs, imports, emails, flow and sync runs, credentials, deliveries, receipts, uploads, files, invitations, signing and trusted keys, tasks, approval requests, metadata rows and audience-binding suggestions, and the `completed` activity type. Stored values and labels are unchanged.
- c279520: feat(metadata-core): the field-level-security scrub keeps an object's whole-record hand lock closed for a caller who cannot evaluate it
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.uiReadonlyWhen`)
  Metadata-protocol: added
  
  `uiReadonlyWhen` on the object is classified in the object-schema FLS reference table. Where its predicate reads a field denied to the caller, it is served as the constant predicate `true` instead of being deleted: the console fails the hand lock closed and no server judges it, so deleting the predicate would silently open every record for exactly that caller. A field's own `uiReadonlyWhen` still wins over it.
- 520cf3f: fix(lint): a skill's `context` naming a pack a declared dependency in the artifact ships no longer warns `ai-skill-context-unknown`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `ai-skill-context-unknown` judged a skill's `context` against the stack's own `aiContexts` only, so `os validate`, `os build` and `os lint` warned in their per-package pass about a pack that a package the skill's package depends on ships, though the MCP skill prompt resolves that pack. The rule now resolves `context` by the one ADR-0150 D3 rule the prompt uses, over the stack's own packs and the packs of the artifact's other packages, in the skill's package closure (its declared dependencies plus every `sys` package). A pack a declared dependency in the artifact ships gets no warning. A pack that only a sibling package outside the closure ships still warns, naming the holder and saying to declare the dependency. A pack two packages in reach both ship warns, naming both. A pack no package in the artifact ships warns as before.
  
  `@objectstack/metadata-core` now exports the ADR-0150 D3 resolution rule, `resolvePackageScopedHolders`, with its holder source, refusal, refusal error class and vocabulary (`packageScopedHolderSource`, `PackageScopedNameRefusedError`, `PACKAGE_SCOPED_TYPES`, `BARE_NAME_ONE_HOLDER_TYPES` and the rest of that module). They moved there from `@objectstack/core` so lint, which depends on metadata-core and never on a runtime, can call the same rule. `@objectstack/core` re-exports every name under the same spelling, and each value is the very object metadata-core exports, so `instanceof PackageScopedNameRefusedError` holds whichever package a caller imports it from.
  
  Nothing to migrate: every `@objectstack/core` import of these names keeps working unchanged.
- 440574f: **Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(metadata-core): the judge of an approval's opening conditions on a closing field lives here, so every door asks one copy (ADR-0162 D5)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Widened: `@objectstack/metadata-core` exports the judge the approvals plugin's first-request check used to hold, `judgeApprovalOpening` (it awaits each flow it reads), with `judgeApprovalOpeningSync` (over a stack in hand: a flow read that answers a promise counts as a flow it cannot read), the walk both drive, `approvalFlowWalk`, and the helper and types they read (`closedValuesOf`, `OpeningCheckSource`, `OpeningFlow`, `OpeningFlowBody`, `OpeningGap`, `OpeningJudgement` and the rest). `OpeningCheckSource.calleeFlow` may answer a flow or a promise of one. The verdict and its gaps are unchanged; nothing an author writes changes.
- 440574f: **Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(metadata-core): the field-level-security scrub serves an object's closed states without the fields a caller cannot read
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.closedStates`)
  Metadata-protocol: added
  
  `closedStates` (ADR-0162 D1) is classified in the object-schema FLS reference table as a map keyed by this object's fields: an entry whose field is denied to the caller is left out of the served definition, and a map left empty is deleted. The listed values are option codes, never field references, so a value spelled like a denied field is served as written. The stored declaration is untouched.
- 898b056: fix(runtime): a knowledge source save refused for a scoped-factory miss says so, and the package duplicate words its remedy for its caller
  
  Clause-②: yes (widening) — `@objectstack/metadata-core` adds `knowledgeServiceNotInScope`, `KnowledgeServiceNotInScope`, `KnowledgeSourceSaveDoor` and the optional `door` input on `authoredKnowledgeSourceRefusal`; `@objectstack/runtime`'s exported `DomainHandlerDeps` adds the optional `classifyServiceOrLoud`, which makes `ClassifiedServiceLookup` reachable
  Metadata-protocol: none
  
  - **`@objectstack/metadata-core`.** `authoredKnowledgeSourceRefusal` takes an optional `door` (`'save'`, the default, or `'duplicate'`). With `'duplicate'` each refusal it composes tells the caller to duplicate the package again, and does not say "Nothing was written". A door's knowledge lookup can now answer `knowledgeServiceNotInScope(scopeId)` when a `knowledge` registration serves no instance in the request's environment, a host's scoped factory for example. That save is refused `503 SERVICE_UNAVAILABLE` with its own sentence, which names the environment and does not say the deployment runs no knowledge service or point to the stack's `requires`. The `/meta` save's sentences are unchanged.
  - **`@objectstack/runtime`.** The dispatcher's `/meta` save, the MCP `save_metadata_draft` tool and the package duplicate now tell a scoped-factory miss apart from a deployment with no knowledge service, through the new optional `DomainHandlerDeps.classifyServiceOrLoud`. A deps without that member answers both misses as before. The duplicate door's refusal now says once that nothing was copied, and tells the caller to duplicate the package again. The platform's own `KnowledgeServicePlugin` registers a plain instance, so its path is unchanged.
  - **`@objectstack/spec`.** The upgrade-guide entry `knowledge-source-save-refused-without-knowledge-service` now names only a deployment whose stack neither declares `requires: ['knowledge']` nor ships a `knowledgeSources` entry. A stack that ships a source already mounts the service.
- 61cde6d: fix(service-knowledge): a package duplicate that the knowledge service itself refuses is told the source cannot be copied and to duplicate the package again
  
  Clause-②: yes (widening) — `@objectstack/service-knowledge`'s `KnowledgeService.admitAuthoredSource` takes an optional third input `options: { door?: 'save' | 'duplicate' }`; `@objectstack/metadata-core`'s `KnowledgeSourceSaveAdmitter.admitAuthoredSource` declares the same optional `options` input
  Metadata-protocol: none
  
  - **`@objectstack/service-knowledge`.** `admitAuthoredSource(item, ctx, { door: 'duplicate' })` words every verdict for the package duplicate's caller: the source "cannot be copied", a verdict that could not be judged ends "Duplicate the package again.", and a field the caller may not query is fixed by removing it and duplicating the package again, or by someone who may query it duplicating the package. It never says "save the source" or "Nothing was written". The status, code, object and field are the same as at a save. With no `door`, or `door: 'save'`, every sentence is byte-identical to before.
  - **`@objectstack/metadata-core`.** `authoredKnowledgeSourceRefusal({ door: 'duplicate' })` hands the door on to the knowledge service's `admitAuthoredSource`, so the package duplicate's refusal says once, in its prefix, that nothing was copied. A save hands on no door: the service is asked with the item and the context alone, as before.
- c1fb1fe: feat(service-knowledge)!: an author's knowledge source save is refused while the knowledge service is not enabled
  
  Clause-②: no (narrowing) — a save door that answered 200 while the service was held now refuses with 503 naming each missing half; no key added
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered knowledge-source-save-refused-while-knowledge-service-not-enabled -->
  
  **BREAKING** for an author saving a `knowledge_source` on a self-hosted deployment whose knowledge service the runtime mounts (the stack declares `requires: ['knowledge']` or ships a `knowledgeSources` entry) and which, at boot, has no embedder or no deployment knowledge store mounted. Such a save used to be accepted while every source was held (ADR-0161 K8, the dated note on item 12): kept, listed, and never built, synced or searched. It is now refused where it is made, naming the half that is missing.
  
  - **`@objectstack/service-knowledge`.** While the boot read the service as not enabled, `KnowledgeService.admitAuthoredSource` refuses an author's save `503` with code `SERVICE_UNAVAILABLE`, ahead of every other gate. With no embedder the remedy is "save an embedder provider, restart, then save the source" (a provider saved without its key names that cause beside it); where the deployment's store is not mounted it says so, that the boot's log names the reason, and "mount the deployment's knowledge store, restart, then save the source"; with both missing it names both. Every door that saves one answers it: `PUT /meta/knowledge_source/:name` on both transports, the MCP `save_metadata_draft` tool, and `POST /packages/:id/move-in` of a package-less source. Nothing is written. The package duplicate (`door: 'duplicate'`) is not refused for it, and the engine's own write (a package install, a seed, a migration) is admitted, so a shipped source still installs and is held.
  - **`@objectstack/metadata-core`.** On a deployment that runs no knowledge service, the save's refusal now also says to save an embedder provider after the restart that mounts the service, and to restart again, before saving the source: the service `requires: ['knowledge']` mounts serves only once an embedder is configured. The package duplicate's sentence is unchanged.
  - **`@objectstack/spec`.** The upgrade guide carries the `knowledge-source-save-refused-while-knowledge-service-not-enabled` entry.
  
  Unchanged: a knowledge service a host mounts itself (`KnowledgeServicePlugin` in `plugins[]`, no `runtimeComposed`) and a deployment with both halves admit a save as before; stored sources are not rewritten or refused.
  
  ## FROM → TO
  
  - An author's source save refused because no embedder is configured → save an embedder provider on the AI settings page (or register an `embedder` service from a plugin), restart, then save the source.
  - Refused because the deployment's knowledge store is not mounted → mount the store the boot log names, restart, then save the source.
  - Refused because the deployment runs no knowledge service → add `requires: ['knowledge']`, restart, save an embedder provider, restart again, then save the source.
- fc7534a: fix(metadata-protocol): concurrent saves on a connection with no transaction no longer collide on the history event number
  
  Clause-②: no
  Metadata-protocol: none
  
  On a database connection that gives no transaction (remote Turso), several metadata saves made at once each read the same highest event number from `sys_metadata_history` and took the next one. The unique index on `event_seq` let one history row in and refused the others with `409 DUPLICATE_RECORD` ("No record was written."), while every one of those saves had already written its `sys_metadata` row. History lost the entries, and an agent retried saves that had landed.
  
  Now, where the write runs with no transaction, the history append reads the event number again after a short random wait and inserts again, up to eight attempts. Each save that answers success has its row and its history row, and the number it answers, and broadcasts to `watch()` subscribers, is the one stored. The same holds for the tombstone of an active delete.
  
  When concurrent writes still keep the history row out, the save answers `409 CONCURRENT_UPDATE` with a sentence that says what is stored:
  
  - the write was undone (a new draft removed, an updated row put back, a deleted row restored), so nothing from it is stored; or
  - another writer had already replaced the row, so this write is not stored; or
  - the row was written without its history row: a concurrent save of the same item recorded the same version first (this case is not retried, because numbering past it could leave the newest history version naming a different body than the live row), or undoing the write failed.
  
  None of these answers says "no record was written" about a row that was written. A history insert that fails for another reason (a dropped connection, say) is answered as before.
  
  Connections that give a transaction (Postgres, MySQL, file SQLite, the in-memory driver) are unchanged: one attempt, and a refused history row rolls the whole save back.
  
  In `@objectstack/metadata-core`, the `sys_metadata_history` object's docblock now says that `event_seq` is derived inside a transaction only where the connection gives one.
- b706ec6: fix(metadata-core): the artifact door replays the form move, so pre-19 package artifacts read again
  
  Clause-②: no
  Metadata-protocol: none
  
  A package version built before protocol 19 (an `engines.protocol` range such as `^18.6.0`, or a `^19.0.0-next.*` prerelease build) that keeps its forms in `views[]` — a container's `form`, a `formViews` entry, a `viewKind: 'form'` item — was refused whole on a 19 runtime: the strict parse refuses those members (`view.form was removed in @objectstack/spec 19.0.0`, `INVALID_ARTIFACT_PACKAGE_ENTRY`), and nothing reads a form out of a `view` any more. A stored or installed package version cannot be rebuilt at rest, so it could not be read, installed or upgraded from.
  
  `applyArtifactForwardConversions` now replays the protocol-19 form move (`view-forms-to-form-items`) and its translation companion (`translation-view-form-tails-to-forms`) inside its usual versioned window, the same way it replays any other retired conversion. Such an artifact reads as the 19 package its source would build after `os migrate meta --from 18`:
  
  - each view-held form arrives as a `form` item under the name it was served as (`OBJECT.KEY`), with its binding lifted to `object` and its `sharing` block as written;
  - an internal record form (a create or edit form in a record-form slot that declares no public link, that no `type: 'form'` action opens and that declares no `overrides`) is removed, as `os migrate meta --from 18` removes it: New and Edit lay out by the object's field groups;
  - the form's translation tails under `objects.OBJECT._views.KEY` (`title`, `submitBehavior`) move to `forms['OBJECT.KEY']`.
  - the translation tails of an internal record form the replay removes (its translated `title`, its `submitBehavior` thank-you panel) are removed with it, one conversion notice each; a tail whose form stays in `views[]`, or that names a form the package does not serve, is left as written and the strict parse still refuses it.
  
  A 19 body carries no view form, so the replay changes nothing for it. A form the move leaves in place (for example one bound to another object) stays in `views[]` and is still refused by the strict parse, with its prescription. The door rewrites the artifact in memory at each read; stored metadata rows are not rewritten.
  
  For package authors: nothing to do for a version already published. Rebuilding with a 19 toolchain (`os migrate meta --from 18`, then `os build`) still removes the conversion notice from the boot log.
- bb2c500: fix(knowledge): on a deployment with no knowledge service, duplicating a package that holds a knowledge source copies the source unserved
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an administrator of a self-hosted deployment that runs no knowledge service (its stack neither declares `requires: ['knowledge']` nor ships a `knowledgeSources` entry, and its host mounts no `KnowledgeServicePlugin`), duplicating a package that holds a knowledge source, for example an app installed from the marketplace.
  
  - **Before**: `POST /packages/:id/duplicate` answered `503 SERVICE_UNAVAILABLE` for the whole package, naming the source and telling the caller to add `requires: ['knowledge']` to the stack and restart. Nothing was copied.
  - **Now**: the package is duplicated. The copy carries the knowledge source, and nothing loads, builds, embeds or searches it, as nothing does for the source it was copied from. Once an operator mounts the knowledge service and it is enabled, both are served. The boot's log names the sources that are not served, with the fix; the duplicate's answer has no new field.
  - **Still asked**: the caller needs `manage_knowledge_sources` beside `manage_metadata`. The knowledge service's own verdict on a source is not asked on such a deployment, because no service is there to give it: whether the caller may themselves search what the source indexes, whether its `adapter` names a mounted store, and whether its `source.retrieval.mode` is one the store runs. The copy lists the fields the package's source lists, and every search asks the searcher's own gates.
  - **Unchanged**: an author's save of a knowledge source there (`PUT /meta/knowledge_source/:name`, the MCP draft save, and `POST /packages/:id/move-in` of a package-less source) is still refused `503` with the same remedy. A knowledge service that is registered and serves no instance for the request's environment, or cannot be resolved, still refuses the duplicate. Where a knowledge service answers, each source a duplicate copies is still admitted for the caller.
  
  `authoredKnowledgeSourceRefusal` (`@objectstack/metadata-core`) answers `undefined` for `door: 'duplicate'` when `resolveKnowledgeService` answers nothing; its signature and its doors (`save`, `duplicate`) are unchanged. A host whose own dispatcher deps carry no `classifyServiceOrLoud` cannot tell "no knowledge service" from "registered, with no instance for this environment", so there a duplicate is copied in both cases; the platform's dispatcher tells them apart and still refuses the second. The upgrade-guide entry `knowledge-source-save-refused-without-knowledge-service` no longer lists the package duplicate in its surface. Decided in ADR-0161 K8, the dated note of 2026-12-03.
- 2affdcd: feat: the served object read reports each validation rule's package and whether it runs, and Studio reads it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an admin editing the validation rules of an installed object in Studio, and any client that reads an object through `GET /api/v1/meta/object/NAME` or the object list.
  
  - **New read decoration:** a served object that some package extends carries `_validationRuleProvenance`: each served validation rule with the package the registry fold took it from (`{ name, packageId, state: 'active' }`), then each paired `.custom` copy the fold holds because a package ships a rule under its name (`{ name, packageId, state: 'held', heldBy }`). A held copy does not run; `heldBy` is the package whose rule runs instead. An object no package extends carries no decoration: every served rule is then the owner's. The execution face and every read of a pending draft's body (including `?preview=draft` and the MCP item read's draft preview) carry none.
  - **Field security:** a caller whose field permissions hide part of the object is served only the entries that match the `validations` they are served: a rule the field mask drops is not named, and held `.custom` copies are not named once any of the object's own fields is denied. The ETag of such a read varies with what was dropped.
  - `METADATA_READ_DECORATIONS` (`@objectstack/spec/kernel`) lists the new key, so the write path strips it from a body saved back and a re-parse of a served body does not refuse it.
  - `@objectstack/metadata-protocol` exports `servedValidationRuleProvenanceOf(body)`, the `ValidationRuleProvenance` type and the `SERVED_VALIDATION_RULE_PROVENANCE` symbol under which the registry fold leaves the same list on the object `SchemaRegistry#getObject` serves (non-enumerable: no spread or serialisation of the body carries it).
  - Studio's Validations tab of an installed object reads this instead of comparing rule bodies, so a customer copy identical to the package's rule, or an extender's rule, is no longer listed as the customer's. A customer rule the server holds is marked "Does not run", naming the package whose rule runs in its place.
  - Unchanged: which rules run. A rule that runs today runs the same way.
  
  Migration: none. A client that saves a served object body back has the new key stripped, as with the other read decorations.
- ec852d7: feat(plugin-auth): the email-verification mail carries a 6-digit code beside the link
  
  Clause-②: yes
  Metadata-protocol: semantic
  
  Who sees it: anyone who signs up, or asks for a new verification mail, on a deployment that requires email verification. The link keeps working as before; the code lets a person verify on a device other than the one that holds the mail.
  
  - **The mail.** `auth.verify_email` now shows a 6-digit code below the button, with the same expiry as the link (one hour by default), in all four built-in locales. The template takes a new required variable, `verificationCode`, and an optional `expiresInMinutes`. A deployment that overrides `auth.verify_email` keeps its own copy, which shows no code until it adds `{{verificationCode}}`. A caller that sends the built-in `auth.verify_email` itself, without passing `verificationCode`, is now refused with `MISSING_VARIABLES`; pass the code, or send the link with a template of its own.
  - **The verify page.** The Console's "check your inbox" page has a code field. It reads digits only (pasting `305 417` or `305-417` works) and sends the code on the sixth digit. A correct code verifies the address and signs the person in, landing where the link would have. A wrong, expired or exhausted code is said in the UI language and the field clears. The resend button waits 60 seconds after every send and shows the countdown.
  - **The server.** `GET /api/v1/auth/verify-email?email=…&code=…` redeems a code. The code is a short alias of the link: a correct one is answered by the same verification door as the link, with every check the link gets (lockouts, two-factor, sign-in after verification). Only a keyed hash of the code is stored, compared in constant time. An address may check at most five codes in any hour; the fifth wrong one ends the code for that hour, and a spent allowance stays spent for up to two hours (with the default one-hour link expiry the code has expired by then; a longer expiry lets it be checked again, still at most five an hour). The count is kept per address in rows of its own, apart from the code: a resend never resets it, also when a check is in flight, and a link that expires sooner than an hour does not end it. A code past its expiry, a malformed code, or an address that holds no code takes no attempt. A correct code works once, also when two checks carrying it arrive together.
  - **Rate limit.** Where better-auth's rate limiter is on (production by default), code requests to `/verify-email` are limited to 10 a minute per client address, counted before a code is read and apart from link clicks. Link clicks keep the limit they had, so many people behind one address can still use their links, and they never use up the codes' count. A deployment's own `rateLimit.customRules['/verify-email']` still wins, for codes and links alike, each counted on its own.
  - **New error codes** (`@objectstack/plugin-auth` in the error-code ledger): `VERIFICATION_CODE_INVALID` (400; also for an address that holds no code, and for a malformed code), `VERIFICATION_CODE_EXPIRED` (400), `VERIFICATION_CODE_ATTEMPTS_EXHAUSTED` (429).
  - **Email-change confirmations carry no code.** The mail that confirms a new address now uses its own template, `auth.confirm_email_change` (link only, four locales). Until now it used `auth.verify_email`, so a deployment that customised `auth.verify_email` for that mail as well should copy its customisation to `auth.confirm_email_change`.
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
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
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
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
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
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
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
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [91875c7]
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
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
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
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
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
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0

## 18.6.0

### Patch Changes

- d5e6b20: fix(metadata-core,objectql,cloud-connection,cli)!: the package upgrade plan counts the fields a package adds through `objectExtensions`
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authorable schema is added, removed, renamed or re-shaped and no stored row changes: what moves is which fields the package upgrade comparison reads from each version, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  **BREAKING** for an upgrade that changes a field the package adds to an object through `objectExtensions`. Four kinds of upgrade that installed without a question before are now refused, exactly as the same change to a field of an object the package declares is:
  
  - an extension field retyped to a `needs_confirm` or `destructive` type: `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`;
  - an extension field dropped while another stored extension field of the same object is added, with no `renamedFrom` linking them: `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, as a suspected rename;
  - a stored field dropped from an object's own declaration in the upgraded version while an extension of the same object adds a stored field, or an extension field dropped while the object's own declaration adds one: `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, as a suspected rename. The owned and the extension fields of one object are now one field map, so the two pair; before, they were never compared;
  - an extension field that declares `renamedFrom` and whose new type stores no column (a `formula`, for example): `422 VALIDATION_ERROR` with `details.refusals[].reason: 'destructive_type'`, before anything is written, as for an owned field. No token answers this refusal.
  
  The package upgrade plan (`comparePackageVersions`) read only a version's `objects` and `data`. A field an `objectExtensions` entry adds, retypes or drops was therefore missing from the upgrade preview, from the rows counted per touched column, and from the schema upgrade verdict. A preview of an upgrade that added seven columns through extensions listed no added field, and its rollback listed no removed one.
  
  Now each side of the comparison is the objects as the registry serves them from that version: the owner's declaration, with every extension's `fields` merged over it by name, in ascending `priority` (`200` when none is declared). The existing rules then apply to an extension field unchanged:
  
  - an extension field added is listed in `plan.fields.added`, and one dropped in `plan.fields.removed`, with the rows holding a value counted in `environment.columns`;
  - an extension field retyped is a type change; `needs_confirm` and `destructive` changes need the confirmation, and a `safe` one does not;
  - an extension field dropped while another stored field of the same object is added, with no `renamedFrom` linking them, is a suspected rename and needs the confirmation; a field dropped alone is listed and refused by nothing, as an owned one is.
  
  An object a version reaches only through an extension (another package owns it) is compared by the fields the extension adds. It is never listed in `plan.objects.added` or `plan.objects.removed`, because the upgrade neither creates nor drops it. `os diff` prints the field changes of such an object under `objects.<name>.fields`.
  
  `PackageUpgradeSide` (`@objectstack/metadata-core`) gains an optional `objectExtensions` list. A caller that builds a side itself passes the version's `objectExtensions` beside its `objects`, read with the same collection reader; a side without the key compares as before.
  
  Who moves, and the fix for each:
  
  - An installer upgrading a package whose new version retypes an extension field, or drops a field of an object while another stored field of the same object is added (extension or owned, in either pairing): the `409`. Confirm the findings with the token the refusal names (`--confirm-upgrade <token>` on `os deploy` and `os package install`); for a suspected rename the refusal names the other way forward too.
  - A package author whose new version renames an extension field with `renamedFrom` into a type that stores no column: the `422`. `--confirm-upgrade` does not answer it. Keep a stored type for the renamed field, or carry the values by hand, as the refusal's message says.
  
  Unchanged: a plan over packages that declare no `objectExtensions` is the same plan as before; seed datasets are compared as before; `fieldPatches` changes display properties only and stays out of the comparison.
- 2487242: fix(objectql, metadata-protocol, console): a list view column on a field a disabled package adds no longer fails the whole list
  
  Clause-②: yes (widening: the view save door accepts withheld names; one spec read-decoration member; one locale key; one optional security-service member, add-only)
  Metadata-protocol: none
  
  A package can add fields to another package's object. While that package is disabled, the platform leaves those fields out of the served object, and the data door refuses every request that names one (`400 INVALID_FIELD`, or `400 INVALID_SORT` for a sort). The owner's views still named the field, so a view with such a column, sort, filter, grouping level or searchable field failed for everyone. Saving the view (a rename, a pin, a Studio edit) was refused too (`422`, `list-view-field-unknown` / `sort-field-unknown`).
  
  - **The served object read names what is withheld.** `GET /api/v1/meta/object/:name` and the object list read carry `_withheldFields: { [field]: { packageId } }` when a disabled package withholds a field from the object. It is a read decoration (`METADATA_READ_DECORATIONS`), so the save door strips it, and the execution face and the layered editor read do not carry it. The registry gains `getWithheldExtensionFields(name)`.
  - **A caller who may not read a withheld field is not told it exists.** The object-schema projection (ADR-0106) keeps a `_withheldFields` entry only for a caller the security service admits. `ISecurityService` gains an optional member, `getMetadataReadableWithheldFields(object, context)`, which answers the withheld names the caller may read; `@objectstack/plugin-security` implements it from each field's stored definition: the permission set's field entry, the field's own `requiredPermissions`, the fallback set for a caller with no set, and the on-behalf-of delegator. A security service without the member, an `undefined` answer or a throw drops every entry. Each dropped entry moves the caller's ETag, so two callers who are told different things never share a `304`. A caller exempt from the projection (a platform admin, a system context) is served every entry, as before.
  - **The view save door judges a view against the stored object.** A `view` write is judged against the object with every disabled package's extension folded in (the new fold option `includeDisabledExtensions`). A withheld field is a real stored field, so the view saves and keeps its column and sort. A misspelled field is still refused. Other writes are still judged against the served object, so a page or flow that names a withheld field is still refused while the package is off. A served view's `_diagnostics` is judged against the same stored object, so it no longer warns `list-view-field-unknown` or `form-field-unknown` on a withheld name the save door accepts; a misspelled field still warns.
  - **The console leaves withheld names out.** The list view and the grid leave a withheld field out of `$select`, `$filter`, `$orderby`, `$searchFields` and `groupBy`, and do not draw its column. A line above the rows names it (`list.withheldFieldsLeftOut`). Nothing is written to the view or to the user's list preferences, and a sort the user saves keeps the withheld entry. Once the package is enabled, the column, the sort and the grouping come back without any write.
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

## 18.5.0

### Patch Changes

- 8c88db6: fix(metadata)!: on a name one row slot holds, the manager's addressed history and rollback answer the versions attributed to no package and the environment's own as that slot's, a version's existing history row (never the restored body's package stamp) says whose version it is, and a rollback writes its body stamped for the row slot it lands in (#32717)
  
  Clause-②: yes (narrowing) — for a type stored per `(package, name)` (`PACKAGE_SLOTTED_STORE_TYPES`; at this release `api`, `agent`, `skill`, `action`, `email_template`, `permission`, `flow`, `picklist`, `mapping`, `dataset`, `webhook`, `tool`). Widened: `MetadataManager.getHistory`, `diff` and `rollback`, and `DatabaseLoader.getHistoryRecord` and `queryHistory`, addressed (`{ packageId }`, a package or `null` for the environment) to the name's one row slot, left out a version attributed to no package, and (addressing a package) the environment's own version, answering `Version N not found in history for TYPE/NAME (package PKG)` (or `(environment)`), and now list, diff and restore it into that row, as naming no package does; a direct `DatabaseLoader.registerRollback` to a version attributed to no package, on a name one row slot holds, with a restored body stamped (`_packageId`, or the envelope's `packageId`) for a package that holds no row of the name, answered `409 RESOURCE_CONFLICT` (`not-held-by-qualifier`) and now lands in the one row. Narrowed: a direct `DatabaseLoader.registerRollback` addressing a package to a version attributed to no package, on a name two or more row slots hold, with a restored body stamped for a package, wrote it into that package's row (the address and the stamp agreeing), or answered a plain `Error` that the version was that package's, or `409 not-held-by-qualifier` naming a stamped package that holds no row, and now answers `409 RESOURCE_CONFLICT` (`ambiguous-in-environment`, naming every holder), writing nothing.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no stored row changes shape or is rewritten: what moves is which answer the metadata service's history and rollback methods give, and the package stamp of the body a rollback writes from now on, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. -->
  
  **BREAKING** for a direct caller of `DatabaseLoader.registerRollback` that addresses a package and restores a version recorded with no attribution (a history row written before `sys_metadata_history.package_id`, or one `SysMetadataRepository` wrote before it recorded the column) on a name several row slots hold, relying on the restored body's package stamp to say whose version it is. Nothing records whose it is, so it is refused naming every holder, as `MetadataManager.rollback` already refused it. No first-party caller reaches it: `MetadataManager.rollback`, the one caller in the workspace, restores a history row's own body, and a row attributed to none has a body naming no package. The fix: write the body into the package's row with a save (`save(type, name, body)` with the body's `_packageId` naming that package), which records a version attributed to it.
  
  ADR-0150 D3/D4, seat ruling 6885958183 (amended B). `MetadataManager` and `DatabaseLoader` give one answer, and on a name one row slot holds the `/meta` history and rollback doors (`SysMetadataRepository`, `isVersionOf`) give it too:
  
  - **A sole row slot's versions.** On a name one row slot holds, a version attributed to no package and the environment's own version are that slot's, addressed or not: a package-less row at a held name is that one holder's customization (ADR-0150 D4), so the address and the bare name write the same row. An addressed history read lists exactly what an addressed rollback restores: FROM "not found" at `MetadataManager.rollback`, `diff` and the addressed `getHistory` (which left such a version out) while `DatabaseLoader.registerRollback` restored it, TO listed, diffed and restored at every door. On a name several row slots hold such a version is in no addressed history and its rollback is refused `409 ambiguous-in-environment` naming every holder, addressed or not, as before.
  - **Whose version it is.** FROM the version's history row's attribution, else the restored body's package stamp when the row was attributed to none, TO the history row's attribution whenever the row exists; the body's stamp stands in only for a version with no history row at all (history not tracked, or no row of that version).
  - **The body a rollback writes.** FROM the restored body as handed in, TO the body stamped for the row slot it lands in: a package stamp (`_packageId`, or the envelope's `packageId`) naming another package than the slot's is replaced by the slot's package, or removed from a body the environment's package-less row stores. A body naming no package, or the slot's own, is written byte for byte, as before. Before, a foreign stamp written into the environment's row handed that row to the stamped package (`DatabaseLoader` keys a row whose `package_id` names no package by its body's stamp), and one written into a package's row served that package's item stamped for another. `DatabaseLoader.registerRollback` now resolves to the body it wrote, and `MetadataManager.rollback` files and returns that body.
  
  `@objectstack/metadata-core` ships a documentation change only: the `sys_metadata_history.package_id` doc comment (in its published `dist`) says NULL means "not attributed", never the environment, and that such a row is the version of the name's one row slot and of no slot while several hold the name. No field, type or export changes.
- b462444: fix(metadata-protocol)!: the history and rollback doors of a by-package name refuse the bare name two holders hold, and `?package=` addresses one holder's versions (ADR-0150 D3/D4, #32905)
  
  Clause-②: yes (narrowing) — narrowed: for a type stored per `(package, name)` (`PACKAGE_SLOTTED_STORE_TYPES`), `GET /meta/:type/:name/history` and `POST /meta/:type/:name/rollback` naming no package are refused `409 RESOURCE_CONFLICT` before any row is read or written wherever the bare plain read refuses the name: its active rows held by two or more row slots (two packages', or a package's beside the package-less row; `ambiguous-in-environment`, `details.candidates` naming every holder), one row held while a second package ships the name in code, or a name two packages ship with no stored row (the read's own refusal) — where the history answered every holder's versions as one log and the rollback wrote the chosen version into whichever row the bare read served. An addressed rollback (`?package=`) to a version of another holder's row, or to a version attributed to no package while two hold the name, is refused `404 VERSION_NOT_FOUND` saying whose it is; a `?package=` naming a package that neither holds a row of the name nor ships it is refused `409` (`not-held-by-qualifier`) while another slot holds one, and `422 WRITABLE_PACKAGE_REQUIRED` while no row is stored and no such package is installed; nothing is restored. Widened: both doors accept `?package=` on a by-package type (the `/layers?package=` spelling), which reads or restores that holder's versions only; on any other type it stays refused `400` (now `VALIDATION_ERROR` on param `package`, saying the type is not stored per package), never accepted and dropped. A name one holder holds answers bare exactly as on `main`: its whole log, and its bare rollback restores any of its versions into its row, including a version saved package-less before a package took the name over.
  Metadata-protocol: added
  Skills-docs: none — no skill under `skills/` names the history or rollback door, and the docs that do (`content/docs/api/metadata-api.mdx`, `content/docs/kernel/contracts/metadata-service.mdx`, `content/docs/plugins/adding-a-metadata-type.mdx`, `content/docs/permissions/system-context.mdx`) list the routes without teaching how a name two packages hold is addressed, so no sentence there turns false; the generated API reference (`content/docs/references/api/protocol.mdx`) carries the new `packageId` field.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is removed, renamed or re-shaped (one optional request key, `HistoryMetaItemRequest.packageId`, is added, and `RollbackMetaItemRequestSchema` is a new schema declaring a request the door already took, so nothing written before needs rewriting), and no stored row changes shape: `sys_metadata_history.package_id` already existed and is now also written by the `/meta` doors. What moves is which versions a door answers and which row a rollback may write, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a bare history or rollback request of a by-package name two holders hold (two `.custom` pairs, a package's row beside the environment's, one package's row while a second package ships the name, or a name two packages ship with no stored row). The fix:
  
  - FROM `GET /meta/TYPE/NAME/history` TO `GET /meta/TYPE/NAME/history?package=PKG`, once per holder the `409` names.
  - FROM `POST /meta/TYPE/NAME/rollback` TO `POST /meta/TYPE/NAME/rollback?package=PKG`, with `toVersion` one of that holder's versions (its `?package=` history lists them).
  
  An `action` name is judged here by its row slots and the registry's package-scoped resolver only: the bare read's own action judges (an object-less name two packages ship, two packages binding the name to their own objects) are not asked by these doors yet, so such a name with no stored row still answers its (empty) history bare.
  
  `?package=` names a holder the way the item read does: the row a read naming that package serves — the package's own row, its `.custom` pair's declared override of it (so a base package addresses its customization pair), or the package-less row that read falls back to — else the package's own slot when it ships the name and holds no row yet. A package that neither holds nor ships the name, while another slot holds it, is refused `409` (`not-held-by-qualifier`); with no row stored, a package that is not installed is refused `422` as a save naming it is. `all` and the empty string name no package. For a type not stored per package, `?package=` is refused `400`, as it was before this release.
  
  The `/meta` doors' history rows now record whose row they snapshot (`sys_metadata_history.package_id`, the rule `DatabaseLoader` already applies; the package-less row is marked `sys_metadata`). A version recorded before this release carries no attribution, and an environment-attributed version stays with a package that took the package-less row over: each is listed and restorable while the name has one holder, and never guessed once two hold it. `@objectstack/metadata` exports that rule as `historyRowAttribution` and `ENVIRONMENT_HISTORY_MARK`.
  
  Levels follow the metadata protocol alone (maintainer ruling A, 2026-10-21): `minor` for `@objectstack/spec`, the one package that carries the added protocol surface (`HistoryMetaItemRequestSchema.packageId`, the authorable-surface entry `api/HistoryMetaItemRequest:packageId`, the new `RollbackMetaItemRequestSchema` that declares the rollback door's request with its `packageId` and a `toVersion` of at least 1, and `PACKAGE_SLOTTED_METADATA_TYPES` / `isPackageSlottedMetaType`, the one list of types stored per package that the doors and the console both read), and the level `Check Changeset` demands for `Metadata-protocol: added`. Every other package is `patch` under the BREAKING banner above: `@objectstack/metadata-protocol` (`historyMetaItem` and `RollbackMetaItemRequest` take `packageId`), `@objectstack/rest` (both doors accept `?package=`; the rollback door reads `toVersion` through its declaration), `@objectstack/metadata` (new exports `historyRowAttribution`, `ENVIRONMENT_HISTORY_MARK`; `PACKAGE_SLOTTED_STORE_TYPES` is now built from the spec list, same members), `@object-ui/data-objectstack` (`history()` / `rollback()` take `packageId`), `@objectstack/metadata-core` (a field description only) and `@object-ui/app-shell` (no exported signature changes: `HistoryPanel` and `StudioItemTools` are not exported, and `MetadataResourceHistoryPage` keeps its props).
  
  The console follows: `MetadataClient.history()` and `rollback()` take `packageId` (sent as `?package=`), and the History item tool (routed page, the edit page's sheet and Studio's item tools) names the package its item page reads, for a type stored per package only (`isPackageSlottedMetaType`): an object, view or page opened under a package reads and restores its history bare, as before, since the doors refuse `?package=` on those types.
- 6e28797: fix(metadata-core): the protocol refusal for a package declared below the migration floor names the remedies that apply, never a `migrate meta --from` the chain refuses (#33031)
  
  Clause-②: no
  Metadata-protocol: none
  
  `OS_PROTOCOL_INCOMPATIBLE` (`checkProtocolCompat`, answered `422` by the package install doors) prescribed `objectstack migrate meta --from N` for every declared major behind the runtime, and that command refuses every `N` under the chain's support floor (`MIGRATION_SUPPORT_FLOOR`, 16, ADR-0087 D3). A manifest declaring `engines.protocol: '^15'` (or `'^0'`) was told to run `--from 15`, which then failed with "the chain's support floor is 16".
  
  Below the floor the refusal now does what it already did for a package ahead of the runtime: `diagnostic.migrateCommand` (and so `error.details.migrateCommand` on the HTTP answer) is absent, and the message names the two remedies that apply instead: install a build of the package for this runtime's protocol, or bring its metadata to protocol 16 by another path first and then run `objectstack migrate meta --from 16`. `^16` and every major from the floor up to the runtime's keep their `Run: objectstack migrate meta --from N` exactly as before, and the status, the code and the other four `details` members are unchanged.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [605d712]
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
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0

## 18.4.0

### Minor Changes

- 486b0a9: feat(metadata-core, metadata-protocol, objectql, lint, runtime)!: an App and the modules that declare it share one customization pair
  
  Clause-②: yes (narrowing) — the ensure door refuses two asks it accepted: a package that reaches several Apps and whose namespace picks none of them (was `201` with its own pair, now `409`, merge question 11), and a module whose earlier per-package pair holds the App's pair namespace (was `201`/`200`, now `409 RESOURCE_CONFLICT` naming that pair, merge question 12); `appOf` now returns `string | undefined`. The widening half: a module of an App gets the App's pair (`200`, where it was `422 NAMESPACE_CONFLICT` when the App held the namespace), and `@objectstack/metadata-core` exports `pairsOf`, `AppOfRefusal` and `PairOfRefusal`. Ruling 6691022506; ADR-0146 D3 as amended by #31027.
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing at rest changes: a pair the ensure door created stays installed and served, and the two new refusals answer an ask without writing anything, so there is nothing for a migration to rewrite. -->
  
  The customization unit is the App (ADR-0146 D3 as amended, ruling record 6691022506). `appOf` in `@objectstack/metadata-core` now reads the installed manifests: a `type: 'app'` package is its own App; any other package's App is the installed `type: 'app'` package it declares in `manifest.dependencies`, directly or through its declared parents (where it reaches several, the one holding its namespace); a package that declares no App is its own unit; a kernel package (scope `system` / `cloud`) keeps its own answer, because no platform pair is created in this version.
  
  What changes for a caller:
  
  - `POST /api/v1/packages/:id/ensure-customization` asked for a module of an App answers the App's one pair, `<app id>.custom` (namespace `<app namespace>_custom`, a dependency on the App at `^<major>`): `201` on the first ask from any member, `200` after, never `422` for a package of the same App. The answer's `basePackageId` is the App. HotCRM: the App and its modules all answer `app.objectstack.hotcrm.custom`.
  - `422 NAMESPACE_CONFLICT` stays for the pair namespace held by a package outside the App.
  - A per-package pair an earlier version created for a module (`<module id>.custom`) stays installed and honoured as before: its declared overrides are served at the module's address (by name, in the list and in the layered read), its list rows, translations, bundle members it added, object extensions and the served-overrides census are read beside the App's pair (`pairsOf` / `isPairOf`), it may still declare and remove its own overrides of the module's items ("Restore package original" included, for a type with no overlay channel too), and the customizations read (`GET /api/v1/packages/:id/customizations`) does not list it as another package's contribution. No reader is App-pair-only. While it holds the App's pair namespace, the ensure door answers `409 RESOURCE_CONFLICT` naming it instead of creating the App's pair beside it (merge question 12).
  - A package that reaches several Apps and whose namespace picks none of them has no pair: the ensure door answers `409` (merge question 11).
  - The App's pair's write closure reaches every member of the App, so an override or an object extension of a module's item saved into the App's pair is admitted.
  - The uninstall refusal for an installed pair reads the pair named for the package: uninstalling the App is refused while the App's pair is installed, uninstalling a module is not (its customizations are the App pair's), and a module whose own earlier per-package pair is installed is still refused naming that pair.
  - `os validate`'s `namespace-no-customization-pair` warning skips a member of a delivered App: its customizations land in the App's pair.
  
  TypeScript: `appOf` now answers `string | undefined` (`undefined` = no single App), and `pairOf`'s refusal union gains `no_single_app` (`PairOfRefusal`); `pairsOf` and the `AppOfRefusal` / `PairOfRefusal` types are new exports of `@objectstack/metadata-core`.
  
  **BREAKING** accept-set narrowing at `POST /api/v1/packages/:id/ensure-customization` (`@objectstack/metadata-protocol`) and a return-type change in `@objectstack/metadata-core`.
  
  - **A package that reaches several Apps and whose namespace picks none.** Before: `201` with its own pair `<package id>.custom`. Now: `409 RESOURCE_CONFLICT` saying the package declares several Apps and its namespace picks no single one of them, and nothing is created. Remedy: declare the one App the package belongs to in `manifest.dependencies`, or give it the namespace of the App it belongs to.
  - **A module whose earlier per-package pair holds the App's pair namespace.** Before: the module's own `<module id>.custom` (`201`, then `200`). Now: `409 RESOURCE_CONFLICT` naming that pair, from the App and from every member; the pair stays installed and its customizations stay served. Remedy: keep customizing in the existing pair (its id is in the refusal), or export it (`GET /api/v1/packages/<pair>/export`), delete it, and ensure again to get the App's pair.
  - **`appOf` returns `string | undefined`** (was `string`). `undefined` means no single App. Remedy: handle `undefined` (`appOf(id, installed) ?? id` keeps the old reading); `pairOf`'s refusal reason may now also be `'no_single_app'` (`PairOfRefusal`).
- 2b3e3eb: feat(objectql, cli, metadata-protocol, spec, runtime)!: a namespace never equals an object name, at every door that makes a namespace or an object live — and no object is short-named `custom` (`NS_custom`, the namespace the ADR-0146 paired package of `NS` takes).
  
  Clause-②: no (narrowing) — `defineStack`, `os validate` / `os build`, the package door (`SchemaRegistry.installPackage`, and so `POST /api/v1/packages`), the Studio object doors (publish-mode save, per-item publish, `publishPackageDrafts`) and `POST /api/v1/packages/:id/publish` each refuse what they accepted before: a namespace equal to an object name in either direction, or an object `NS_custom`. Nothing is widened.
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/**` does not teach a namespace spelled like an object name, or an object named `NS_custom`; the rule ships in the refusal text and in ADR-0150 D6.
  
  <!-- adr-0087: not-required (no-migration-prescription) the refusal removes no key, export or field and changes the shape of no stored body; what an author does about a refused name is rename the namespace or the object, which no conversion can choose for them -->
  
  **BREAKING** accept-set narrowing for ADR-0150 D6 (Q3 = A): the AI face spells `NS-NAME` and `OBJECT-ACTION`, so a namespace spelled like an object name made one address name two things. Measured first-party: 0 first-party namespaces equal an object name, and 0 objects are named `NS_custom`.
  
  - **Why.** ADR-0150 D6 rules that a namespace never equals an object name. The spec's predicate (`findNamespaceObjectNameClashes`, `@objectstack/spec/kernel`) existed, and no door asked it.
  - **Before.** A package of namespace `crm_lead` installed beside an object `crm_lead`, in either order; an object `crm_custom` installed and published under namespace `crm`.
  - **Now.** Every door asks the one predicate and answers with its sentence, which names both spellings and both packages. `defineStack` and `os validate` / `os build` judge every namespace and object ONE artifact holds (its own manifest and top-level objects, and each `packages[]` body's); the package door judges the incoming package against every installed namespace and registered object (`NAMESPACE_CONFLICT`, 422, `clashes[]`); the Studio object doors and the package publish door judge each object about to go live against every installed package's namespace and its own `NS_custom` (`NAMESPACE_CONFLICT`, 422; the publish pre-flight's audit row spells it `namespace_conflict`). The draft's verdict tells the author the same sentence before any publish. A deployment that already holds such a pair no longer boots: the boot names both.
  - **Who moves.** An author whose namespace equals an object name another package (or the same artifact) ships, or whose object is named `<namespace>_custom`. **The one-line fix: rename the namespace or the object.**
  - **Unchanged.** An object whose name only STARTS with a namespace (`crm_lead_note` beside namespace `crm_lead`); `NS_custom_*` objects; a package's own objects under its own prefix; the same package registering again; a stack with no namespace; the namespace-prefix rule (`NAMESPACE_PREFIX`) and N's namespace name rule, which answer as before. `defineStack` and `os validate` / `os build` do not judge packages outside the artifact: a declared dependency carries an id and a range, never a namespace, so its namespace is not guessed — the install door judges it.
- 8004529: fix(approvals): a non-admin approver can open an approval request again — the request definitions are served to the callers the approvals door admits, declared by the object's owner as `schemaReadDelegate`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: none — `schemaReadDelegate` is a plugin-owned delegate key like `fileAccessDelegate`, which no published skill teaches; it names a kernel service, and only plugin code can provide one
  
  Since the metadata API began answering an object the caller may not read as absent (ADR-0106 as amended by ruling record 6787890900), a non-admin approver got `404` on `GET /api/v1/meta/object/sys_approval_request` and `…/sys_approval_action`. Both objects are closed on the data side on purpose, and their rows reach a member who may not read them only through `/api/v1/approvals/*`, so the console request page lost its definition: every inbox row, `?request=` link and record panel showed "Object Not Found" with no decision actions. The maintainer's decision (6840464379) keeps that rule and makes these two definitions visible to the callers the approvals door admits, declared by the owning plugin.
  
  - **`@objectstack/spec`: `ObjectSchema.schemaReadDelegate`.** An optional service name, beside `fileAccessDelegate`. The named kernel service implements `authorizeSchemaRead(objectName, context)` and is asked only after the object read check refused the caller; a `true` verdict serves the object's definition, and only the definition, exactly as to a reader of the object: in the object list and by name, projected by the caller's own field-level security. The data door's answer about the rows does not move. A declared service that is missing or does not implement the method leaves the object absent; one that throws is a 5xx fault, never a false absence.
  - **`@objectstack/metadata-core`:** `resolveObjectSchemaMaskPosture` takes an optional `schemaReadDelegates` source and asks the object's declared delegate after `canReadObject` refused, never on an undetermined field posture (that would serve the schema unmasked). `objectSchemaReadDelegateSource` builds the source from a transport's engine and service lookups; `ObjectSchemaReadDelegate` is the method's shape. An outlet that hands no source applies no exception.
  - **`@objectstack/rest`, `@objectstack/runtime` and `@objectstack/mcp`:** every object-schema masker hands the posture resolution a source over the request's environment, so every schema-serving outlet (item, layered, published, diff, object state, app bundle, list, the HTTP MCP object tools, and the stdio MCP object tools and resources) gives one answer. `RestServer` takes a by-name service lookup as a new last constructor argument, which `RestApiPlugin` wires; `createStdioDataBridge` and `callerObjectView` take an optional `schemaReadDelegates` source, which `MCPServerPlugin` wires.
  - **`@objectstack/plugin-approvals`:** `sys_approval_request` and `sys_approval_action` declare `schemaReadDelegate: 'approvals'`, and `ApprovalService.authorizeSchemaRead` admits the callers its door serves at least one request to in their organization, by the rule its request read applies: a current approver, the submitter, a past actor or commenter, or the override holder. A member party to no request in their organization keeps the `404`, and every other object keeps its answer. The verdict is asked once per request.

### Patch Changes

- 9ed2ee1: refactor(metadata-core): the customization pair of a package is looked up through the App that carries it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `@objectstack/metadata-core` exports `pairOf(base)`, `isPairOf(pairId, base)` and `appOf(packageId)`: the pair of a package is `customizationPackageId(appOf(base))` (ADR-0146 D3, with the customization unit being the App per ruling record 6691022506). `appOf` is the identity today, so every package is still its own App for customization and every answer is the one `customizationPackageId` / `isCustomizationPairOf` gave before: the same pair ids, the same refusals, the same served overrides, write gates, list and layered reads, uninstall refusal, flow precedence remedy and datasource import landing.
  
  The served `/meta` reads and writes, the ensure-customization door and the package routes answer exactly as before. Code that asks "which pair customizes this package?" should call `pairOf` / `isPairOf` instead of the spec id rule directly; the parse direction (`customizationBasePackageId`, `isCustomizationPackage`) is unchanged.
- 769adff: feat(metadata-protocol, metadata-core)!: the ensure door creates no customization pair for a kernel package, and every pair question carries the installed manifests
  
  Clause-②: yes (narrowing) — both arms. Narrowing: `POST /api/v1/packages/:id/ensure-customization` (and the protocol's `ensureCustomizationPackage`) answers a kernel base, a package of scope `system` or `cloud`, with `409 RESOURCE_CONFLICT` and a sentence saying kernel objects are not customizable in this version, where it created `<id>.custom`; `POST /api/v1/automation/:name/clone` of a flow a kernel package ships, with no `package` named, answers that `409` where it answered `200` with the copy in `<id>.custom`; and the exported `pairOf`, `isPairOf` and `appOf` (`@objectstack/metadata-core`), `isServedOverrideRowOf` and the `installed` member of `OverrideWriteClosure` (`@objectstack/metadata-protocol`), and `resolveFlowPrecedence` / `describeFlowContender` (`@objectstack/service-automation`) take the installed-manifest lookup as a required argument. Widening: five new exports, `installedManifestsOf`, `InstalledManifestLookup`, `AppLookupManifest` and `InstalledPackageSource` (`@objectstack/metadata-core`) and `kernelPackageScope` (`@objectstack/metadata-protocol`), and one new `noticeCode` value on the permission-set clone answer, `PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE`, for a copy of a kernel-shipped set that now lands environment-wide.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or re-shaped and no stored row is read differently, converted or dropped: the narrowing is one runtime refusal at one door, for one kind of base, whose remedy is that no pair exists to create; the existing pairs and the overrides in them stay served exactly as before. The retyped exports are runtime functions with no metadata surface, and the compiler names every caller that has not passed the new argument, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  **BREAKING** for a caller that ensures the customization pair of a kernel package — a platform package of scope `system` (users, organizations, security, settings and the rest of the platform suite) or `cloud` — and for a TypeScript importer of the pair helpers named above.
  
  - **Why (ruling records 6691022506 and 6691217245 on ADR-0146 D3).** The customization unit is the App, and the kernel is not an App a customer owns: it ships with the runtime, at the runtime's version (installing it whole is the goal ruling 6691022506 records, not yet what every `serve` tier does). In this version no kernel object is customizable, so the door creates no pair for one. Which kernel objects a later version opens (a whitelist) is that version's decision.
  - **What the door answers.** `409 RESOURCE_CONFLICT`, the status and code the door already answers when a base's state rules the pair out (a writable base, no namespace, a version that is not SemVer). Nothing is created or written. Every other base is answered exactly as before.
  - **A kernel pair that already exists stays.** An earlier version of the door may have created `<kernel id>.custom` on a deployment. It stays installed, the overrides inside it stay served by every read of the kernel item's name, and a further save into it is still admitted. Only the ensure call is refused.
  - **A copy of a platform permission set.** `POST /api/v1/security/permission-sets/:name/clone` with no `package` named landed the copy of a kernel-shipped set (`member_default` and the platform's other sets) in `<kernel id>.custom`. It now saves the copy environment-wide, as it already does for a set authored in the environment, with the notice code `PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE` and a sentence naming the kernel package and `package`. A Console that does not know the new code shows that sentence as sent. Naming a writable package with `package` still lands the copy there. The flow clone door answers a kernel-shipped flow with the ensure door's sentence.
  - **The closes stay shut on a kernel item.** A package-less write, or a write naming the kernel package, onto an item a kernel package ships is still refused `403 NOT_OVERRIDABLE` exactly where it was refused before (ADR-0146 D11). The sentence no longer names the pair as the fix, since there is none to ensure: it says kernel objects are not customizable in this version. A later version's kernel whitelist is what opens such an item.
  - **The lookup.** Which pair customizes a package is asked through the installed manifests of the registry the caller serves (`installedManifestsOf(registry)`). Today the answer is unchanged for every package: `appOf` is still the identity. The argument is threaded through every site now so that resolving a module to its App is one change in `appOf`.
  - **`os validate`'s customization-namespace advisory** now skips a package that is itself a pair through `isCustomizationPackage`, the one spelling of that question. An id ending in `.custom` that no base derives (`a.custom.custom`, a bare `.custom`) is now judged like any other package.
  - **Who moves, and the fix.** A script or client that ensured a kernel package's pair drops that call: the kernel item is served as it ships, and an existing pair keeps serving what it holds. A vendor package that declares `scope: 'system'` or `'cloud'` in its own manifest is read as kernel here, as `isWritablePackage` already reads it; its remedy is to drop the scope, which belongs to the platform's own packages. A TypeScript importer of the helpers passes `installedManifestsOf(engine.registry)`, or `installedManifestsOf(undefined)` where it holds no registry.
- 60fe44f: feat(cloud-connection,metadata-core): an install the protocol handshake admitted without checking says so in its answer, not only in the server log
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/cloud-connection`: `POST /api/v1/marketplace/install-local` answers `data.protocolCheckSkipped`** when the ADR-0087 handshake admitted the package without checking it: `{ reason, packageId, protocolVersion, message }`, plus `requiredRange` and `rangeSource` for `reason: 'unparsed-range'`. `reason` is the handshake's own verdict: `no-range` (the package declares no `engines.protocol`) or `unparsed-range` (it declares a range the handshake cannot read). `protocolVersion` is the protocol the package was installed under unchecked, and `message` says so in plain words for the person who pressed Install. It is on all three success answers (managed, `unmanaged`, and a paired customization package), and omitted, not nulled, when the range was checked, so that answer's key set is unchanged. The `warn` log line stays as it was.
  - **`@objectstack/metadata-core`: `assertProtocolCompat` returns the verdict it admitted the package under** (new exported type `ProtocolCompatAdmitted`; it returned `void`), and the `no-range` and `unparsed-range` verdicts of `checkProtocolCompat` carry `protocolVersion`, the version they were judged against. A door that answers a caller reads the skipped check from the handshake itself instead of judging the range a second time.
- f108e6d: feat(spec): a field declares the key or keys it was renamed from — `renamedFrom` on `FieldSchema`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #30885 — `skills/**` does not teach the key yet: it is declared ahead of the upgrade step that carries the data (rename execution, #30885), and that step owns the skills line; this diff documents it in `content/docs/data-modeling/fields.mdx` and the generated references
  
  A package author can now say that a field was renamed, so that an upgrade knows a rename from a drop-and-add. On the new field, write the old key: `account_name: Field.text({ label: 'Account Name', renamedFrom: ['company'] })`. A field renamed twice lists both earlier keys. This is the manifest half of the rename mapping ruled on epic objectstack-ai/cloud#3652 (Q3 「默认拒绝，需显式映射（推荐）」, and on where the mapping lives, 「写进清单 renamedFrom」), and it supersedes item 5 of objectstack#24443's ruling A ("No rename spelling is added to the spec").
  
  - **`@objectstack/spec`: `FieldSchema.renamedFrom: string[]`, optional.** Each entry is an earlier key of this same field, in the field-key grammar (lowercase snake_case). The parse refuses, in one located issue naming the object, the field and the old key: an entry that is not a field key (judged by `FieldSchema`), and, in `ObjectSchema`'s refinement beside the stage-field check, an entry that is the field's own key, an entry repeated within one list, an entry that another field of the same object still declares (the old name is still in use), and an old key that two fields of the same object both claim. Type compatibility between the old column and the new field is not judged at parse: it depends on the installed version, so the upgrade plan judges it. An object that does not write the key parses exactly as before; nothing materializes.
  - **Declared ahead of its readers.** Nothing in this release reads the key at upgrade or anywhere else. The upgrade plan (#30884) and the rename execution (#30885) read it; until the execution ships, no upgrade carries a column on this declaration. The liveness ledger records the row as `planned`, naming #30885 as the reader that flips it to `live`.
  - **Publish-time consequence.** `FieldSchema` is strict, so an artifact that carries `renamedFrom` is refused, as an unrecognized key, by every runtime older than this release. A package that adds the key needs an installing runtime at this release or later; a package that does not write it is unaffected.
  - **`@objectstack/driver-sql` and `@objectstack/metadata-core`: the key is classified in the two maps pinned exhaustive over `FieldSchema`.** The SQL driver's builtin-column classification files it as `storage` (on `id`, `created_at` or `updated_at` the platform's own column takes no data from an old one, so the builtin-column diagnostic reports it as discarded there). The field-level security scrub keeps it: the parse refuses any entry that names a live field, so no entry can name a field a caller is denied.
- 8847e09: feat: the package upgrade plan — one comparison of an installed package version with the incoming one, a dry run of the install door, and `os package install --dry-run`
  
  Clause-②: yes (widening) — new exports from `@objectstack/metadata-core` (`comparePackageVersions` and its types, `typeChangeCategory`, `isEmptyPackageUpgradePlan`, `upgradePlanSeedDatasets`, `seedModeOverwritesMatchedRows`), a new `planUpgrade` method on objectql's `manifest` service, a new `dryRun` key on the `POST /api/v1/marketplace/install-local` body, a new `--dry-run` flag on `os package install`, and new `os diff` entries (declared and suspected renames, seed datasets). Nothing a request did before answers differently.
  Metadata-protocol: none
  
  **One comparison.** `comparePackageVersions(installed, incoming)` (`@objectstack/metadata-core`) lists what an upgrade from one version of a package to the next changes: objects and fields added and removed; type changes, each with the drift category `schema-drift.ts` uses (`safe`, `needs_confirm`, `destructive`); renames a field declares with `renamedFrom`; suspected renames, where one object loses a stored field and gains one with nothing linking them; and seed datasets added, removed and changed, each with its mode. A declared rename whose type changes is also listed as a type change. It is pure and decides nothing.
  
  **What the environment knows.** The `manifest` service's `planUpgrade(installed, incoming)` (`@objectstack/objectql`) answers the comparison with two readings of the installed data: the rows holding a value in each column the upgrade removes, renames or retypes (and the rows of each object it removes), and, for each `upsert` or `update` dataset both versions declare, the rows a customer edited that the seed replay would write over. A reading that fails is `null`, never `0`.
  
  **A dry run.** `POST /api/v1/marketplace/install-local` with `dryRun: true` answers `200` with the plan of the installed version (its ledger entry) against the one sent, and installs and writes nothing. A dry run of an `unmanaged` install or of a customization pair is refused `400 INVALID_REQUEST`, as is a `dryRun` that is not a boolean. `os package install … --dry-run` sends it and prints the plan. A runtime that predates the key ignores it and installs; the command then says so and exits 1.
  
  **`os diff`** reads its object and field changes from the same comparison, so the CLI and an install cannot disagree. Its output for every shape it reported before is unchanged. New: a field renamed with `renamedFrom` prints as one rename instead of a removal and an addition (`renamedFrom` is new in this release), a suspected rename prints beside its removal and addition, and seed datasets print under `data`.
- 3b7219e: feat(metadata-core): export the schema upgrade verdict and its finding set token, so a host's install door forwards the platform's own verdict
  
  Clause-②: yes (widening) — `@objectstack/metadata-core` gains exports and nothing else: `schemaUpgradeVerdict`, `installedRecordUnavailableVerdict`, `schemaUpgradeFindingSet`, `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, `SCHEMA_UPGRADE_CONFIRMATION_STATUS`, `SCHEMA_UPGRADE_TOPIC`, `SCHEMA_UPGRADE_CONFIRMED_CATEGORIES` and the types `SchemaUpgradeFinding`, `SchemaUpgradeUnavailableFinding` and `SchemaUpgradeVerdict`. No request, answer, key or code changes on any door.
  Metadata-protocol: none
  
  The verdict that decides which findings of a package upgrade plan stop a managed upgrade until the installer confirms them (a suspected rename; a type change in the `needs_confirm` or `destructive` drift category, on a declared rename too) and the token that confirmation must echo were private to the install-local door. They now live in `@objectstack/metadata-core` beside `comparePackageVersions`, and the install-local door imports them. A host that installs a package version from its own stored versions, such as the hosted control plane installing into an environment, applies the same rule and mints the same token, so the same pair of versions is refused with the same findings and the same token whichever door installs it.
  
  - **`@objectstack/metadata-core`:** the exports above. `schemaUpgradeVerdict(packageId, plan)` answers `{ findings, findingSet }`; `installedRecordUnavailableVerdict(packageId, finding)` is the verdict of a door with no installed side to compare (one confirmable finding, never "no finding"), the finding's sentence being the door's own.
  - **`@objectstack/spec`:** one `PROVENANCE_WAIVERS` entry: `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` is now defined in metadata-core and still registered under `@objectstack/cloud-connection`, the package whose door puts it on the wire (the `UPDATE_ID_MISMATCH` shape). No row is added or moved.
  - **`@objectstack/cloud-connection`:** the install-local door's `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` refusal, its findings, its sentences and its token are unchanged. The token for a given plan is byte-identical before and after, pinned by a test with values the door's own digest minted.
- 36a8700: feat(core, metadata-core, objectql): the package-scoped resolution rule and its closure walk move where every reader reaches them, and engine functions resolve in their referrer's package (ADR-0150 D3/D4)
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/core`** exports `resolvePackageScopedHolders`, the ADR-0150 D3 rule as a pure function: a caller of package P is answered P's own item, else the unique holder in P's resolution closure, else a refusal naming every candidate; a caller with no package the environment's own item, else the unique package holder, else the refusal. The holders come from a `PackageScopedHolderSource` the caller supplies (`packageScopedHolderSource` builds one from `(package, item)` pairs, a `null` package being the environment's own item), and the closure from a function the caller supplies. The refusal vocabulary moves with it: `PACKAGE_SCOPED_TYPES`, `ENGINE_FUNCTION_TYPE`, `PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE`, `OVERRIDABLE_BASELINE_PACKAGES`, `BARE_NAME_ONE_HOLDER_TYPES`, `describeBareNameHolder` and the refusal and resolution types.
  - **`@objectstack/metadata-core`** exports the one closure walk: `resolvePackageClosure` (moved from `@objectstack/lint`), `widenPairClosureToAppMembers` and `packageDependencyClosure` (moved from `@objectstack/metadata-protocol`), and `packageResolutionClosure` with `KERNEL_NAMESPACE` (moved from `@objectstack/objectql`): the declared dependency closure plus every `sys` package.
  - **`@objectstack/lint`**, **`@objectstack/metadata-protocol`** and **`@objectstack/objectql`** re-export every moved name under the name they published, so no import changes. objectql's `resolvePackageScopedName` keeps its signature and answers, now as the rule's call over the registry's holders.
  - **`@objectstack/objectql`** adds `resolvePackageScopedFunction`, the rule's call over the engine's function holders, and `ObjectQL#functionHoldersOf(name)`: every package that registered a function of that name (the owner `app:PACKAGE_ID` read as the package id), with its own entry. An owner-less registration is the platform's item (`platformItem`, holder kind `platform`, step `platform`): code a plugin or the host registers, in every caller's reach like a `sys` package, so a package caller holding none counts it beside its closure's holders and two or more refuse naming each.
  - **`@objectstack/objectql`**: `SchemaRegistry#packageScopedHoldersOf` no longer counts a bundle addition as a holder (#28802). A dependent package's email template locale its base does not ship stays under the dependent, so it is no second holder of the base's name for a bare read, and a package-less resolve of the base's template answers the base. The dependent's own bare read still answers its own item (step 1, `packageScopedHoldersOf(type, name, callerPackageId)`), and a read naming the dependent (`getPackageScopedItem`) still reaches the addition. A dependent holding a member its base also holds, and a package that does not declare the holder, are still holders, and the bare read refuses them.
  - **`@objectstack/core`** exports `RUNTIME_COMPATIBILITY_PACKAGE_ID` (`'__runtime__'`), the package id `ObjectQL#registerObject` stamps when its caller gives none, and reads a caller carrying it as a caller with no package (beside the `sys_metadata` sentinel), so it is not refused environment items. How an item stamped with it counts as a holder is unchanged. objectql's compatibility API takes its default from this one spelling.
  - **`@objectstack/metadata-core`**: the one closure walk reads a residual owner (ADR-0130 D4, the id a multi-package stack's top-level items are owned by, which has no package record) through the dependencies it declared, via the optional `PackageClosureRegistry#residualOwnerDependenciesOf`. **`@objectstack/objectql`** records them when the manifest service registers a stack's residual (`SchemaRegistry#recordResidualOwnerDependencies` / `residualOwnerDependenciesOf`), with no package record added. A residual then reaches what it declares through every reader of the walk, and the save door's write scope for a residual owner is that declared closure, where before it narrowed nothing.
  
  Nothing changes for a running deployment: no reader calls the rule yet, `resolveFunction` and `resolveFunctionEntry` keep answering the one last-registered function per name, the save door admits and refuses exactly what it did, and phase 1's one-holder refusal stays in force.
- cac0f1a: fix(metadata)!: history, diff and rollback of a type stored per package address one package's row, and a removed package's version is no longer written into the remaining holder's row
  
  Clause-②: no (narrowing) — for a type stored per `(package, name)` (the types in `PACKAGE_SLOTTED_STORE_TYPES`; at this release `api`, `agent`, `skill`, `action`, `email_template`, `permission`, `flow`, `picklist`, `mapping`, `dataset`, `webhook`) read through `DatabaseLoader`: `MetadataManager.getHistory` / `diff` and `DatabaseLoader.queryHistory` / `getHistoryRecord` of a name two row slots hold (two packages', or a package's beside the package-less row), naming no address, answered every holder's versions and now answer `409 RESOURCE_CONFLICT` (`ambiguous-in-environment`, naming every holder), and so do `rollback` and `diff` there of a version that does not exist, which answered "Version N not found"; `MetadataManager.rollback` to the version of a package that holds no row of the name (one since removed) wrote that version's body into the remaining holder's row and now answers `409 RESOURCE_CONFLICT` (`not-held-by-qualifier`, naming that package). A rollback to a version recorded under no package (a history row written before this release) on a name two row slots hold answered `409 RESOURCE_CONFLICT` (`ambiguous-in-environment`) and answers it still, at every door and under every address, since no address reads it. A name one row slot holds, and every other type, answer as before.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any authorable schema is added, removed or re-shaped. The one stored-shape change is a nullable `package_id` column on `sys_metadata_history`, which the history object's schema sync adds without rewriting any row; no row written before it is rewritten: its `package_id` stays NULL, and it is read as the package its stored body names, else as attributed to none. The refusals answer a request without writing anything, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  **BREAKING** for a caller of `MetadataManager` (or `DatabaseLoader`) history on a database-backed loader that reads the history of a name two packages hold without naming a package, or that rolls back to a version of a package removed since. No first-party door reaches `DatabaseLoader` history today: the REST `/meta/:type/:name/history`, `/rollback` and `/diff` doors go through the protocol's own repository.
  
  ADR-0150 D3/D4: such a type keeps a row per package of a name, its versions numbered per name across those rows. Until now its history rows did not say whose row they were taken of, so a rollback by name could not tell which row a version belongs to.
  
  - **Each history row names its package.** `sys_metadata_history` gains a nullable `package_id` column. `DatabaseLoader` fills it on a save and a rollback of such a type with the package of the row written, including a package-less customization saved into a package's row (D4). A snapshot of the package-less row records the `sys_metadata` sentinel. NULL means "not attributed", never the environment: it stays NULL for every other type and on every row `SysMetadataRepository` writes. The unique `(type, name, version)` is unchanged. Upgrade path: the boot's schema sync adds the column on every driver (`ALTER TABLE … ADD COLUMN package_id`, nullable, no default, no row rewritten). A row written before it keeps a NULL `package_id` and is read as the package its stored body names (the `_packageId` stamp), else as attributed to none; a rollback to a version attributed to none reads its package from the restored body's stamp. No row is backfilled; a later backfill attributes a legacy row only on a name one row slot holds, and writes the sentinel for the environment's.
  - **Name the package.** `getHistory(type, name, { packageId })`, `diff(type, name, v1, v2, { packageId })` and `rollback(type, name, version, { packageId })` on `MetadataManager`, and `queryHistory(…, { packageId })`, `getHistoryRecord(…, { packageId })` and `registerRollback(…, { packageId })` on `DatabaseLoader`, read or write that package's versions and row only. `total` and `hasMore` count that package's versions. Another package's version answers "not found". A rollback writes that package's row and leaves every other package's row untouched. A package that holds no row of the name is refused `409` (`not-held-by-qualifier`), and a name with no row left answers "not found for rollback". The new options type is exported as `MetadataHistoryAddress`.
  - **The environment.** `{ packageId: null }` addresses the name's package-less row and the versions recorded of it (`''` and the `sys_metadata` sentinel name no package, so they address it too). A package-less save of a name two packages hold writes that row, and its versions stay readable and restorable this way. A rollback by this address restores that row and the registry's package-less entry, never a package's.
  - **Naming none.** One holder answers as before. Two or more row slots, two packages' or a package's beside the package-less row, are refused `409` naming every holder. The rollback was already refused this way.
  - **A version lands only in its own package's row.** A rollback to a version whose history row names a package that no longer holds a row is refused `409` naming that package, and one naming a package that still holds a row is refused saying the version is that package's. Nothing is written either way. An environment version is refused into a package's row the same way while the name has several row slots; on a name one row slot holds (a package took over the package-less row, or saved after it was removed) it lands in that row, as before. A version attributed to none (a row written before the column, or one `SysMetadataRepository` wrote) is in no address's history (an addressed `getHistory` leaves it out, and an addressed `diff` of it answers "not found"); a rollback to it lands in the name's row only when one row slot holds the name, as before, and with several is refused `409` (`ambiguous-in-environment`) naming every holder, addressed or not. Before, after package B's item was removed, `rollback(name, <B's version>)` wrote B's body into package A's row.
  
  **Who moves, and the fix.** A caller reading the history of a name two packages hold names the package: `getHistory(type, name, { packageId })`, once per package. A rollback names the package whose version it restores: `rollback(type, name, version, { packageId })`. The package-less row's versions are addressed with `{ packageId: null }`. A removed package's version cannot be restored into another package's row: reinstall that package, or save the body you want into the remaining package's item.
- 3299873: fix(rest, runtime)!: the /meta action doors and MCP list_actions serve an action entry as the object door projects it (ADR-0106)
  
  Clause-②: no (narrowing) — the `/meta` `action` reads (the list, the item read, `/layers` with its `?layers=true` spelling, and `/published`, on both transports) and MCP `list_actions` now answer a caller only the action entries the `/meta` object door's projection serves that caller, which ADR-0106 D1 ("a field the caller cannot read does not exist for that caller, on any plane") already promises, so no stated contract is narrowed; what narrows is the answer to a caller with a `readable: false` field. Nothing is widened: no answer member, error code or status is added; the new exports are the shared projection the doors ask.
  Metadata-protocol: none
  Skills-docs: no move — `skills/**` teaches no `/meta` action read; `content/docs/ai/connect-mcp.mdx` and `content/docs/deployment/environment-variables.mdx` state the projection.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema and no stored shape changes: the action doors answer a field-restricted caller the action entries the metadata object door already serves them. There is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** for a field-restricted caller of the `/meta` `action` reads and of MCP `list_actions` over HTTP (`/api/v1/mcp`).
  
  - **Now.** Each standalone `action` entry the `/meta` doors serve is projected through the object door's ADR-0106 posture and projection for this caller, as its own object's only action (`projectMetaActionForCaller` in `@objectstack/rest`, the one rule every action door asks). Each param is judged on the object it names: its `objectOverride` when set, else the action's `objectName`. An entry that projection withholds is left out of `GET /api/v1/meta/action`, and `GET /api/v1/meta/action/:name`, its `/layers` (and `?layers=true`) and its `/published` answer it exactly as they answer a name with nothing behind it. A layered read with any layer withheld is answered that way too. The cached item arm judges a conditional request after that projection, so a withheld entry is never answered `304`.
  - **Object-less actions.** An action with no own object (a `global` action) whose `objectOverride` param binds a field the caller cannot read on the object it names is withheld the same way, on the `/meta` doors and in MCP `list_actions`.
  - **Param summaries.** MCP `list_actions` summarises a param bound through `objectOverride` with the field of the object it names (its label and type), not the action's own object's field of the same name; a target that names no object the bridge holds is summarised as before.
  - **Refusal.** Where the caller's field visibility on an action's own object cannot be evaluated, or the projection would leave that object with no field, the read is refused as the object door refuses it: `FIELD_VISIBILITY_UNRESOLVED` / 503.
  - **Unchanged.** A caller who may read every field, a D4-exempt caller (`manage_metadata`, the system context) and a deployment with no `security` service or with the mask switched off are answered byte for byte as before; so is every action whose params bind only readable fields, or none. The run doors (MCP `run_action`, `POST /actions`) and their param validation and refusal text are unchanged.
- 7d13a33: fix(meta)!: every schema-serving outlet answers an object the caller may not read as an object that does not exist
  
  Clause-②: yes (narrowing) — the metadata plane's object schemas narrow to the objects the caller may read: an object the caller may not read is left out of every object list and is read as an unknown name.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing an author writes changes meaning. The object-schema posture gains one member and the security surface it reads gains the existing object-level read admission, so there is no stored shape for a migration to rewrite and no tombstone. -->
  
  **BREAKING** — the metadata plane now applies object-level read access as well as field-level read access (ADR-0106, amended by ruling record 6787890900).
  
  After the upgrade, every outlet that serves object schemas — `GET /meta/object` and `GET /meta/object/:name` (cached, uncached, layered, published and diff reads), the object state-machine read `GET /meta/object/:name/state/:field`, the runtime `/metadata` catch-all, MCP `list_objects`, `describe_object` and `validate_expression`, and the stdio MCP bridge — treats an object the caller may not read (the security service's `canReadObject` does not admit them) as an object that does not exist:
  
  - an object list leaves it out;
  - a read of it answers exactly as that outlet answers a name that names no object, so every outlet reaches the same answer. The metadata API's reads of one object by name — `GET /meta/object/:name` (cached, uncached, layered, published and diff reads), the state-machine read, and the runtime `/metadata` catch-all's read of one object — give that answer before the store or any validator is consulted, so no `304` and no store answer about that object is returned for it.
  
  A caller with no principal, or with no resolved permission set, is served no object. The D7 fallback permission set decides which fields are served, never which objects exist for the caller.
  
  What does not change:
  
  - callers exempt under ADR-0106 D4 (system context, `manage_metadata`, `studio.access`, `setup.access`) are served every object whole;
  - the D8 switch (`OS_ALLOW_UNMASKED_OBJECT_METADATA`, or `metadata.maskObjectFields: false`) now also governs object visibility: with it set, every caller is served every object, as before;
  - a security service that answers field visibility but offers no object-level read admission narrows no object; the runtime says so once, at warn;
  - a readable object's reference field still names its target object;
  - the action doors (`GET /meta/action`, MCP `list_actions`, and the run doors) judge an action on its object's field projection as before, whether or not the object itself is served to the caller;
  - a deployment with no security service is served as before.
  
  What is enforced when a read cannot be evaluated: a fault in the field question answers `503 FIELD_VISIBILITY_UNRESOLVED`, as before, and is asked first; an object admission that throws answers the same `503`, never an empty list; a fault the security service's object admission folds into "not admitted" is answered as the object not existing, which fails closed.
  
  Known residuals, not narrowed by this change: outlets that carry only object names and labels (the API description document, label bundles), navigation entries that name an object, and the object state-machine read's field level — that read applies the object-level rule, not the field projection.
  
  To restore an object for a caller, grant them read access to it (`allowRead` in one of their permission sets); the data plane's read access and the metadata plane's visibility are the same grant.
- Updated dependencies [7d0b47c]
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
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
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
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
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
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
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
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [2b3e3eb]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [f56354c]
- Updated dependencies [5f84ef0]
- Updated dependencies [fdfcc7a]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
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
- Updated dependencies [1368536]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [e336a33]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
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
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0

## 18.3.0

### Minor Changes

- a9f654e: feat!: ownership queues: records wait in a queue until a member claims them, and assignment rules route new records (ADR-0142)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered object-queue-field-reserved -->
  
  **BREAKING** for one shape only: an object whose records have a user owner (`ownership: 'user'`, the default) can no longer declare its own field named `queue`. The platform now injects a `queue` column on every such object, and `registerObject` refuses the declaration with `422 INVALID_METADATA` (`ObjectQueueColumnRefusedError`), naming the object. An `objectExtensions` entry that declares `queue` on such an object is not refused, because an extension is folded over its object at read time: its `queue` is ignored, the platform's column stands, and a warning names the extension. The remedy: rename the business field (for example `support_queue`) and copy its data across, or, when the object's records have no user owner, declare `ownership: 'business_unit'`, `'org'` or `'none'`. The upgrade guide entry is `object-queue-field-reserved`.
  
  Beside that, two enum additions: `ShareRecipientType` gains `queue` (a sharing rule can now name a queue as its recipient), and the `queue` approver type is authorable again (it leaves `NON_AUTHORABLE_APPROVER_TYPES`, so it is no longer marked deprecated). Two metadata types are new: `queue` and `assignment_rule`.
  
  - **`@objectstack/spec`**: new `queue` and `assignment_rule` metadata types (`QueueSchema`, `AssignmentRuleSchema`) and the stack keys `queues` and `assignmentRules`. A declared queue's members are positions. New `IOwnershipQueueService` contract, registered under `ownership-queue`. `queue` joins the injected system columns of `ownership: 'user'` objects and `PUBLIC_FORM_SERVER_MANAGED_FIELDS`. `APPROVER_VALUE_BINDINGS.queue` reads both a declared queue and an organization's `sys_queue` row, and `APPROVER_ORG_SCOPED.queue` is `true`. The explain rule kinds `queue_membership` and `queue_claim` are new. `QUEUE_NOT_FOUND` (422) is registered under plugin-security.
  - **`@objectstack/objectql`**: objects with `ownership: 'user'` get a system-managed `queue` column beside `owner_id`. Declaring your own `queue` field on one is refused at registration (`INVALID_METADATA`), and an extension's own `queue` field on one is ignored with a warning. An update can carry a write precondition: when it no longer matches, the update answers `409 CONCURRENT_UPDATE`. Declared assignment rules run once for each inserted row that has no owner and no queue after the `beforeInsert` hooks. A rule can park the row in a queue, or pick a member by `round_robin` or `least_loaded`. Assignment never refuses an insert. `kernel:ready` refuses to boot a stack that declares queues or assignment rules when no `ownership-queue` service is registered.
  - **`@objectstack/metadata-core`**: `queue` is classified as an injected system column.
  - **`@objectstack/metadata`**: the artifact door registers a stack's `queues` and `assignmentRules`, so an artifact-only runtime serves them.
  - **`@objectstack/plugin-sharing`**: three new objects, `sys_queue`, `sys_queue_member` and `sys_assignment_cursor`, and the `ownership-queue` service. The service resolves a queue name from the registry first, then from the organization's own rows, and has one member expander. A record with no owner that sits in a queue can be read and edited by the queue's members, never deleted. The `queue` sharing recipient grants matched records to the queue's members, and its grants are recomputed when membership changes or the queue is switched on or off.
  - **`@objectstack/plugin-security`**: the owner gate handles `queue`. A **claim** sets `owner_id` from empty to yourself, by id. It is admitted when the sharing model allows you the record, and only one claimant wins: the loser gets `409`. A **release** gives your own record back to its home queue. A **move** to another queue needs the transfer grant, and a queue name that does not resolve is refused with `422 QUEUE_NOT_FOUND`. An insert that names a queue needs the transfer grant or membership of that queue. A guest can supply neither. Explain reports the queue reasons on the sharing layer.
  - **`@objectstack/plugin-approvals`**: a `queue` approver resolves to the queue's members when the step opens. An empty queue adds nobody and logs a warning. The `queue:<name>` placeholder is never written again.
  - **`@objectstack/lint`**: a queue-only approval node is reported `approval-approvers-may-resolve-empty`, and the org-axis red line admits the queue recipient. Two new advisory rules come with `os explain` entries: `assignment-rule-user-target` (warning) and `assignment-rule-queue-unstaffed` (info).
  - **`@objectstack/cli`**: the organization-ownership inventory lists `sys_queue`, `sys_queue_member` and `sys_assignment_cursor`, so `os migrate organization-ownership` plans them instead of refusing.
  - **`@objectstack/runtime`**: `POST /security/_activation/:type/:name` also switches a declared `queue` or `assignment_rule` on and off.
  - **`@objectstack/platform-objects`**: the two new metadata types' labels, and the queue recipient option, are translated in zh-CN, ja-JP and es-ES.
  - **`@object-ui/app-shell`**: the flow designer no longer warns that a queue approver resolves to nobody.
  - **`@objectstack/skills`**: the platform skill lists `queues` and `assignmentRules` among the stack's top-level keys.
  
  What to do: rename any `queue` field on a user-owned object, or in an extension of one, as above. Every other existing stack behaves as before. To use queues, declare `queues` and `assignmentRules` in your stack, and make sure plugin-sharing is installed: it registers the `ownership-queue` service.
- c63ce2a: feat(spec): an object declares the business order of its related lists (`relatedLists`), and `relatedList: 'primary'` places a list instead of ordering it
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  The order of a record page's related lists was not authorable: owned (`master_detail`) children came first and lookup children after, each in the order the packages declared them, so a lead's related lists were in an order nobody chose.
  
  - **`@objectstack/spec`**: `ObjectSchema` gains `relatedLists?: string[]`, beside `highlightFields`. It is an ordered list of inbound relationships, most important first. Each entry is a child object name (`'task'`, every list of that child) or `object.field` for one FK when the child points at this object through several (`'event.related_to'`). Listed lists come first in that order, and the rest follow in the old derived order. `defineStack`, and so `os validate` and `os build`, refuses an entry that matches no inbound `lookup` / `master_detail` field with `STACK_CROSS_REFERENCE_INVALID`, naming the entry and the relationships that do exist. A child declared only by a sibling package, or a platform object, is not judged there. The runtime publish door gives the same verdict on an object write (`related-list-ref-unknown`, HTTP 422 `INVALID_METADATA`), judged against the objects the registry and the stored rows hold, so a Studio, REST or MCP author is refused too. `ObjectFieldGroupSchema` gains `relatedList?: string`, spelled the same way: a group that carries it stands for that list's table in the record's details column instead of a section of fields, and a field that names such a group as its `group` is refused at parse. The record page v3 layout draws that placement; until then such a group is not drawn, as any group without fields is not. The Studio object form offers both keys.
  - **`relatedList: 'primary'` changes meaning.** It no longer orders lists; `relatedLists` does. It now says where a list is drawn: in the record's body as a full-width table rather than as a side card, which on today's tabbed record page is still its own tab. And a `master_detail` FK that sets `inlineEdit` (any arm) and declares no `relatedList` is now `'primary'` by default, so inline-edited line items get their own tab on the tabbed page. Write `relatedList: true` on that FK to keep the old placement in the shared Related tab. `relatedList: false` still hides a list whatever `relatedLists` says.
  - **`@object-ui/app-shell`**: `deriveRelatedLists` resolves the order in one pure function, `resolveRelatedListOrder`, and marks the inline-edit default as `isPrimary`. Studio's related-list control on a relationship field reads that default too: an inline-edited `master_detail` with no `relatedList` shows as Primary, and picking Show there writes `relatedList: true`.
  - **`@objectstack/lint`**: new reference-integrity member `validateRelatedListRefs` (rule `related-list-ref-unknown`, `error`), on the CLI and on `object` writes at the runtime publish gate. A child the snapshot does not hold is refused only when no package closure is in force; under a closure it is not judged.
  - **`@objectstack/metadata-core`**: the served object's field-level-security scrub classifies `relatedLists` and a field group's `relatedList` as relationship names, not fields of the object, so a caller denied a field still receives them.
  - **`@objectstack/platform-objects`**: the two new form rows are labelled in en, zh-CN, ja-JP and es-ES.
  - **`@objectstack/skills`**: objectstack-data's relationship rules teach `relatedLists` and the placement reading of `'primary'`; objectstack-ui's related-list bullet follows.
  
  In this repo three record pages move on merge, each gaining its own line-items tab out of the shared Related tab: `crm_opportunity` (its `crm_opportunity_line_item.opportunity` FK), `showcase_invoice` (`showcase_invoice_line.invoice`) and `showcase_expense_report` (`showcase_expense_line.expense_report`). Each FK sets `inlineEdit: 'grid'` and declares no `relatedList`.
  
  What to do: nothing, unless an object has a `master_detail` child with `inlineEdit` that should stay in the shared Related tab; write `relatedList: true` on that FK. To choose the order of an object's related lists, declare `relatedLists` on it.
- c3842ac: feat(spec): a lookup field declares which fields a pick fills (`lookupAutofill`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A single-value `lookup` / `master_detail` field can now declare `lookupAutofill`: a list of `{ target, source, overwrite? }` pairs. A pick in the lookup copies the picked record's `source` field (a field of the referenced object) into the record's `target` field. A quote line's product lookup declares `[{ target: 'unit_price', source: 'list_price' }]`, so the sales price can fill from the product as soon as the product is picked, instead of only after save.
  
  - **The overwrite rule.** By default (`overwrite` absent or false), a pick never replaces a value somebody wrote. The target is filled only while it is empty or still holds the value an earlier pick filled in, so a typed value, or one the record already stored, stays. A pair that declares `overwrite: true` replaces the target on every pick.
  - **One home for the form and the grid.** The declaration lives on the field, so the record form and a line-item grid column over the field both read it. The grid column key `autofill` is unchanged: it still governs only the grid's same-named copy, on by default. A declared pair takes its target out of that copy.
  - **Client-side only.** It fills the form. Nothing on the write path reads it, so an import or API write that sets the lookup fills nothing.
  - **Refused at parse:** the key on anything but a single-value relationship; a target that is the lookup itself, not a field of the object, `readonly`, computed (`formula`, `summary`, `autonumber`, or a field with an `expression`), or named twice; an unknown key in a pair.
  - **Refused by `os validate` / `os build`** (`STACK_CROSS_REFERENCE_INVALID`): a source the referenced object does not declare, an `internal` source, and a source whose value the target cannot hold (the same type and multiplicity, a string into a plain text field, `number` and `currency` into each other, or a relationship over the same object).
  - **Every-key tables classify the new key.** `@objectstack/driver-sql` classifies it `presentation` in `FIELD_KEY_STORAGE_CLASS`: no column DDL reads it. `@objectstack/metadata-core`'s field-level-security scrub (`FIELD_REFERENCE_POSITIONS`) drops a pair whose `target` is a field the caller cannot read, and deletes a list left empty. Each `source` names a field of the referenced object, which that object's own projection governs, so it is kept.
  
  The form and grid that write the declared targets on pick ship in a follow-up. Until then the declaration is checked and stored, and fills nothing. Nothing to do for existing metadata.
- 5b7dbb8: feat(spec): a `percent` field declares its read-only face with `percentDisplay` (`bar` or `plain`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A `percent` field had no key to choose how it is drawn read-only, so every host showed a progress bar, even for a rate or a probability (an opportunity's win probability is not progress). `FieldSchema` gains an optional `percentDisplay`:
  
  - **absent** (unchanged): the renderer's default face, the progress bar today;
  - **`bar`**: the author pins the progress bar;
  - **`plain`**: the percentage as text alone (a stored `0.25` reads `25%`, at the field's `scale`), with no bar.
  
  ```ts
  probability: Field.percent({ label: 'Probability', percentDisplay: 'plain' }),
  ```
  
  Display only: the stored value, its validation and its decimal places are unchanged. The key is declared ahead of its renderer: the Studio UI does not read it yet, so every percent field still draws the bar until the console's percent face reads it. No existing metadata changes meaning.
  
  `@objectstack/metadata-core` classifies the new key for field-level security (ADR-0106 D1) as `keep`: it names no field, so a served object schema keeps an authored `percentDisplay` whatever the caller may read. Unclassified, a value that happened to spell a denied field's name (`bar`, `plain`) would have been scrubbed. `@objectstack/driver-sql` classifies it `presentation` in its FieldSchema storage/presentation table: the DDL never reads it.
- e62dcc5: feat(objectql): an object extension's `fieldPatches` is applied on every object read; a patch naming a field or option its target lacks is refused at install and by `os validate`
  
  Clause-②: no
  Metadata-protocol: semantic
  
  ADR-0146 D10's second rule, live. The per-field display patch an object extension declares (`objectExtensions[].fieldPatches`, added unenforced in the previous release) now reaches the screen:
  
  ```ts
  objectExtensions: [{
    extend: 'crm_account',
    fieldPatches: {
      industry: { label: 'Sector', inlineHelpText: 'The market the account sells into', options: { technology: { label: 'Tech' } } },
    },
  }]
  ```
  
  - **Applied, never carried.** The engine's extension registration carries the slot, and the registry merge (`mergeObjectDefinitions`) applies it after the additive merges: the `BASE_FIELD_DISPLAY_WHITELIST` keys (`label`, `description`, `inlineHelpText`, `placeholder`) onto the named field, and `label` onto each option addressed by its stored `value`. The field's type, requiredness, options and values stay the owner's. The list read, the by-name read and the layered view serve the same text, and uninstalling the extension serves the owner's text again.
  - **Precedence.** A key the tenant has edited keeps the tenant's text (ADR-0029 D9.2a, as for an extension's object `label`). Two extensions patching one key: the higher `priority` wins.
  - **Refused when it names nothing.** A patch naming a field the target does not have, an option value its field does not have, or an option of a picklist-bound field is refused at `POST /api/v1/marketplace/install-local` (`400 VALIDATION_ERROR`, every refusal located in `error.details.refusals`, nothing installed) and by `os validate` when the target is in the same stack. At boot such a patch is not applied and is named once in the log; the boot carries on.
  - **New export.** `@objectstack/metadata-core` exports the one judge the three readers share: `fieldPatchTargetMisses`, `fieldPatchTargetRefusals`, `fieldPatchTargetRefusalMessage`.
  
  What changes for an existing package: a package that declared `fieldPatches` since the slot landed now sees them applied, and one whose patch names a missing field or option is now refused at install. An extension without `fieldPatches` folds exactly as before.
- 5f7d554: **BREAKING** fix(metadata)!: a flow whose loop is not closed by a `type: 'back'` edge is refused at publish, and its draft read says so, instead of publishing and then never registering
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-automation/references/state-machines-and-approvals.md` teaches that the resubmit edge MUST be typed `'back'` and that `registerFlow` rejects an unmarked cycle; both stay true, and the publish door now refuses the same flow earlier, in the same words.
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped. The publish doors now refuse a flow body the automation engine already refused to register, with the engine's own sentence, so a published body that could never run has nothing a migration could rewrite it to: the author's fix is the one the refusal names. -->
  
  **BREAKING** accept-set narrowing at the runtime authoring gate (`@objectstack/metadata-protocol`), which the metadata draft read and every publish door run (`PUT /api/v1/meta/:type/:name` live, `POST …/publish`, `POST /api/v1/packages/:id/publish-drafts`).
  
  - **Before.** A flow whose top-level graph had a cycle with no edge typed `back` (ADR-0044) saved as a draft, its draft read answered `_diagnostics: { valid: true }`, and it published (`outcome: 'published'`). The automation engine then refused to register it ("Flow contains a cycle: push → check → revise → push. …"), so the flow never ran, and only the by-name read's `registration` and a boot-log warning said why.
  - **Now.** The draft still saves (drafts are never gated). Its read answers `valid: false` with an error coded `flow-undeclared-cycle` on the cycle-closing edge (`edges.N`), and every publish door refuses it `422 INVALID_METADATA` with that finding; a package publish refuses the batch (`outcome: 'refused'`). The message is the engine's registration refusal, word for word.
  - **One judge.** The cycle walk moved from `@objectstack/service-automation` to `@objectstack/metadata-core` as `findUndeclaredFlowCycle` (with `undeclaredFlowCycleMessage`). The engine's registration and the publish gate both call it, so they refuse exactly the same graphs; the engine's behaviour and message are unchanged. `@objectstack/metadata-core/testing` exports `FLOW_CYCLE_CORPUS`, the case table both faces are tested against.
  - **Unchanged.** A cycle with any of its edges typed `back` publishes and registers, as before. Cycles inside a `loop` / `parallel` / `try_catch` region are judged where they were. `os validate` and `os build` do not run this check yet.
  
  **The remedy.** None for a flow that registers today: it publishes exactly as before. A flow this now refuses was already refused by the engine at registration and never ran; the refusal names the closing edge, and ADR-0044's `type: 'back'` on that edge is how an intended loop is declared. A stored flow published before this change is re-registered exactly as before (still refused by the engine).

### Patch Changes

- dbf7e04: feat(spec)!: retirement kits whose conversion retired at or below protocol 16.x leave the tree; the strict unknown-key refusal names the protocol upgrade guide
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  **BREAKING** for a source or a stored `sys_metadata` row still carrying a key whose ≤16.x kit aged out.
  
  - **The rule (ADR-0087, amended 2026-10-26, #25767 ruling D2 = A as scoped by ruling 6434038284).** A retirement kit — the `retiredKey()` tombstone and its D2 conversion with fixtures — lives through the protocol major after the one it retired in and is removed when the next major is cut. At 18 that removes the kits whose conversion retired at or below 16.x; 19 repeats the move one major on. The kit ages out; the migration chain's step stays.
  - **Before.** Such a key met a `retiredKey()` tombstone: the parse refused it with the key's own prescription in the error, `os migrate meta --from 16` listed and applied the mechanical edit, and a stored row in that shape was rewritten at read by the ≤16.x conversions.
  - **Now.** Where the tombstone sat in a strict container, the key is gone from the shape, so a `strictObject` refuses it as an unknown key. The refusal carries one more sentence, after its fix channels and ahead of its history sentence (`RETIRED_KEY_UPGRADE_GUIDE_SENTENCE`, exported with `PROTOCOL_UPGRADE_GUIDE_URL` from `@objectstack/spec`): it says that keys retired before the previous major are no longer prescribed in the error and names the protocol upgrade guide, `https://objectstack.ai/docs/protocol-upgrade`, where the prescription lives; the CHANGELOG of the release that retired the key carries it too. A tombstone that stays (its container strips unknown keys) ends its error with a sentence that says the edit left `os migrate meta` with the 16.x conversions, to be applied by hand or on a release that still carries the conversion, and links the guide.
  - **The chain stays.** `MIGRATION_SUPPORT_FLOOR` stays 16; step 17 and its entry files stay, and `os migrate meta --from 16` still replays 16 → 18, listing every surviving conversion and semantic to-do. Step 17's graduated list drops the ids of the 45 conversions that aged out, so their edits are no longer applied for you.
  - **Stored rows.** A `sys_metadata` row still carrying such a spelling is no longer rewritten at read; canonicalize it once with `os migrate meta --stored --apply` on 18.2 or earlier, before moving to 18.3. `app-hidden-to-unpublished` is among the removed conversions, so a pre-split `hidden: true` app row is no longer rewritten to `_unpublished` by any seam, and the artifact door's refusal of it by id is removed as moot (`@objectstack/metadata-core`).
  - **What left.** 50 D2 conversions with `retiredAfter` at or below 16.x (5 at 15.0.0, 45 at 16.1.0) and their fixtures; 55 tombstones already `[RETIRED]` at `@objectstack/spec@17.0.0` whose container is strict; 61 `[RETIRED]` lines of the authorable surface and their liveness-ledger rows. 58 same-age tombstones whose container strips unknown keys stay, because deleting one would turn a refusal into a silent strip; the four inline-credential refusals are not retirements and are untouched.
  - **The deletion gate.** `check:authorable-surface` proof 1 ages a tombstone one major (was two). A deleted `[RETIRED]` line is dated by an exact `RETIRED_KEYS_BY_MAJOR` row or, new, by the previous major's release tag: a line already `[RETIRED]` on the surface at `@objectstack/spec@<current major − 1>.0.0` was retired before that cut. The tag is immutable, so neither a row a PR writes nor one it deletes moves the clock; where the tag cannot be read the gate dates by the registry alone and says so. No gate was added.
  - **Who moves.** No `examples/**`, `ui/` or `hotcrm` source in this repository writes a removed key (the `ui/` hits for the removed names are the console's own same-named props and type mirrors, not readers of the retired spec keys, per the liveness ledger's measurements). A consumer source still carrying one meets the strict refusal and the guide link at `os validate`.
  
  <!-- adr-0087: not-required (no-migration-prescription) the diff registers no retirement: it removes the ≤16.x kits that aged out under the 2026-10-26 ruling (ADR-0087 D2 = A), and nothing here prescribes a rewrite — each removed key's prescription lives in the protocol upgrade guide and in the CHANGELOG of the release that retired it -->
- 7dd5a2f: fix(metadata-core)!: a package built for a NEWER protocol major than the runtime is told to upgrade the runtime, not to run `migrate meta`
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only packages/metadata-core/src/protocol-handshake.ts#ProtocolIncompatibleDiagnostic) The one narrowing is an output member of a published runtime TypeScript interface: `migrateCommand` on `ProtocolIncompatibleDiagnostic` becomes optional. No Zod schema, no spec declaration and no stored representation carries it, so there is nothing for the metadata migration to rewrite and no tombstone; a TypeScript reader that dereferences the member is told by its compiler. -->
  
  **BREAKING** public-surface narrowing of `@objectstack/metadata-core`: `ProtocolIncompatibleDiagnostic.migrateCommand` changes from `string` to optional, and the `OS_PROTOCOL_INCOMPATIBLE` answer's `error.details` omits `migrateCommand` for a package ahead of the runtime. Shipped as `patch`: it is not a metadata-protocol change.
  
  The `OS_PROTOCOL_INCOMPATIBLE` refusal (422) used to prescribe `objectstack migrate meta --from N` for every refused range, taking N from the range's floor major. For a package declaring `engines.protocol: '^19'` on a protocol-18 runtime that sent the operator to `migrate meta --from 19`, a command that cannot apply: migration only moves metadata forward from an older major.
  
  Now the handshake compares the declared floor major with the runtime's protocol major:
  
  - **Floor major above the runtime's** (the package is ahead): the message names the two remedies that can apply, upgrading the runtime to the package's protocol or installing a build of the package for this runtime's protocol. The diagnostic carries no `migrateCommand`, so `error.details` on `POST /api/v1/packages` and `POST /api/v1/marketplace/install-local` holds `requiredRange`, `rangeSource`, `protocolVersion` and `targetMajor` only.
  - **Floor major at or below the runtime's**: unchanged, and `details.migrateCommand` is present as before.
  
  The refusal's code and status do not change. A reader of `migrateCommand` (TypeScript, or JSON over the wire) treats an absent member as "no command applies; read `message`". No in-repo code outside tests reads it.
- 804a2b0: fix(metadata-core): an exclusive protocol comparator (`'>18'`, `'<18'`) names the major it admits in the `OS_PROTOCOL_INCOMPATIBLE` refusal
  
  Clause-②: no
  Metadata-protocol: none
  
  The refusal for a package whose `engines.protocol` excludes this runtime names a target major (`targetMajor` in the diagnostic and in `error.details`) and, for a package behind the runtime, `objectstack migrate meta --from N`. It used to find the target by peeling every leading operator off the range as if it were `^`, so on a protocol-18 runtime both `'>18'` (19 and up) and `'<18'` (17 and below) answered `migrate meta --from 18`, a migration from the runtime's own major.
  
  Now the target is read from the majors the range admits, with the same grammar that decides whether it admits the runtime:
  
  - **`'>18'` on an 18 runtime** targets 19. The package is ahead, so the answer is the upgrade remedy from the previous release: "Upgrade the runtime to protocol 19", and no `migrateCommand`. On a 17 runtime it now names protocol 19 too, where it used to name 18, which `'>18'` does not admit.
  - **`'<18'` and `'<18.0.0'`** target 17: `migrate meta --from 17`.
  - **A compound range** targets its floor in either order: `'<18 >=15'` targets 15 (it named 18), and `'>15 <18'` targets 16 (it named 15).
  - **A `||` union** still targets its lowest alternative, now read the same way: `'<17 || >19'` targets 16.
  - **A range that admits no major** (`'>=19 <15'`, `'<0'`) has `targetMajor: null` and the bare `objectstack migrate meta`.
  
  `^`, `~`, `>=`, `<=`, wildcards, exact versions, hyphen ranges and partial bounds (`'>18.1'`, `'<18.5'`) answer as before. No range changes between admitted and refused: only the refusal's target and prescription change.
  
  Two CLI readers of `targetMajor` follow: `objectstack migrate meta` now rewrites a `'<18'` range to `'^18'` when it migrates a stack to protocol 18 (it used to leave it for the load to refuse), and the protocol-version advisory now speaks for such a range.
- 5bd3d2f: fix(metadata-protocol): load-time diagnostics no longer report "`picklist` and `options` cannot both be declared" on a field that declares only `picklist`
  
  Clause-②: no
  Metadata-protocol: none
  
  A select field that names a shared list (`picklist: 'industry'`) is served with the list's options written beside `picklist`, and the diagnostics judged that served copy, so every shared-picklist field of every app was reported as declaring both keys: in an item's `_diagnostics`, in the list read's, and in `GET /meta/diagnostics` (Setup › All Metadata Types). They now judge the field as its author wrote it.
  
  - **The rule stands.** A field that authors both `picklist` and `options` is still reported, with the same message and severity, at `fields.NAME.options`.
  - **What `/meta` serves is unchanged.** A picklist-bound field is still served with `picklist` and the resolved `options`.
  - **How the two are told apart.** The picklist resolution marks the options array it derives; `@objectstack/metadata-core` exports `markResolvedPicklistOptions` and `isResolvedPicklistOptions`, and the diagnostics leave a marked array out of the judgement. The mark is not part of any response or stored row.
- 119931d: fix(objectql,rest,metadata-core)!: a datasource definition's stored row is served only to datasource administrators, whichever exit reads it (#27884)
  
  Clause-②: no (narrowing for readers below datasource administration)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no metadata an author writes changes meaning: a stored datasource definition is written, stored and served to its administrators exactly as before. What narrows is which readers a stored row of a capability-gated type is served to. There is nothing for a migration to rewrite and no tombstone; a reader who needs the definition is granted the capability. -->
  
  **BREAKING** read-set narrowing for callers below datasource administration. The metadata read door already served a `datasource` or `external_catalog` definition only to holders of `manage_platform_settings`, the capability the datasource family's own door requires. The stored row each definition lives in now admits the same readers, so one document admits one set of callers at every exit.
  
  - **One row.** The type-to-capability table moves to `@objectstack/metadata-core` as `STORED_METADATA_TYPE_READ_CAPABILITIES`, with `storedMetadataTypesWithheldFrom(caller)` and `isCapabilityGatedStoredMetadataType(type)`. `@objectstack/rest` keeps exporting `META_TYPE_READ_CAPABILITIES`, now that same frozen object, and the metadata read door answers exactly as before.
  - **Now.** A caller-context read of a stored metadata row of a listed type, by a caller without the type's capability, is served no row: a list or count leaves it out, and a read of its id answers as a read of a row that does not exist. Holders of the capability, platform administrators among them, are served everything as before. System reads are unchanged.
  - **Events.** A record-change event of such a row carries no metadata body to any subscriber; the row's other columns are unchanged.
  - **Who sees it.** A reader below datasource administration is no longer served stored datasource or federation-catalog rows.
  
  **The remedy.** Grant `manage_platform_settings` to a caller that needs a datasource definition, or read it through the datasource admin door (`GET /api/v1/datasources/:name`) as such a caller.
- 6a940d1: docs(metadata-core): the `ITEM_KEY_DISCRIMINATORS` docblock no longer says email template resolution is exact with no language-subtag folding
  
  Clause-②: no
  Metadata-protocol: none
  
  The docblock ships in the package's type declarations, and it still described the exact `(name, locale)` ladder: the named tag matched exactly, then `en-US`. Over the built-in registry template loader a named locale is now folded against the bundle's tags, then the stack's declared fallback locale is tried, then `en-US`. The docblock now cites `SendTemplateInput.locale` in `@objectstack/spec` as the ladder of record instead of restating its rungs, and keeps the point the table rests on: every rung loads one row at one tag exactly, so `en` and `en-US` stay two distinct rows of one bundle. No code changed.
- 9467a1b: feat(spec): a lookup can declare that its target's name is visible to every reader of the record (`referenceNameVisible`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `FieldSchema` declares one optional boolean, `referenceNameVisible`, on `lookup` and `user` fields. `true` declares that a principal who can read the record carrying the field may see the referenced record's display name (the target object's `nameField` value) and its id, even when that principal cannot read the referenced record. Nothing else of the target is exposed: `$expand` on the field returns the same name and id only, the field's `displayField` does not widen it, and the name renders as text with no link to the target. The same key covers `sys_user` targets. It is declared on the referencing field only, so each application decides whose names its own pages reveal; there is no target-object switch.
  
  Absent or `false` keeps the current posture: a lookup whose target the reader cannot read shows no name. The key is refused at parse on any other field type, `master_detail` included, and an authored `false` off-type is refused too.
  
  This is the contract half. No runtime serves the name yet, so the describe carries the `[PLANNED — not yet served]` marker and setting the key changes no read today. The server read and `$expand` branch and the console's text-only rendering follow in later changes. Nothing to do for existing metadata.
  
  `@objectstack/driver-sql` and `@objectstack/metadata-core` classify the new key in their closed `FieldSchema` key tables (a presentation key that names no field), so the built-in column collision warning and the field-level-security projection keep covering every key.
- Updated dependencies [ea025d3]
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
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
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
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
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
- Updated dependencies [462b4f9]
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
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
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
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0

## 18.2.0

### Patch Changes

- 7cd2ebf: fix(deps): the declared `zod` floor moves to `^4.6.6`, past GHSA-mrhx-c7xc-m3w5, and `postal-mime` and `nodemailer` move to their patched releases
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`zod` `^4.6.5` → `^4.6.6`** in every package that depends on it. zod 4.6.5 and earlier can exhaust memory validating an oversized array against an array schema with no length limit ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). 4.6.6 also changed zod's `v4/core` type declarations, so a project that had already moved its own zod to 4.6.6 or later could get a second, older zod under these packages whose types do not assign to its own; with both ranges at `^4.6.6` the two can resolve to one copy. If your project pins zod below 4.6.6, raise it to `^4.6.6`.
  - **`@objectstack/service-mailbox`: `postal-mime` `^4.0.5` → `^4.0.8`.** Decoding a header made of many joined RFC 2047 encoded words took quadratic time, so one crafted message could block the event loop for seconds ([GHSA-f2hq-32vh-53cc](https://github.com/advisories/GHSA-f2hq-32vh-53cc)).
  - **`@objectstack/plugin-email`: `nodemailer` `^10.0.2` → `^10.1.4`**, for three moderate advisories fixed in 10.1.4 (GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w, GHSA-85x2-q946-cp5h).
  
  No API, schema or behaviour of these packages changes. The generated spec artifacts (JSON schemas, API surface, declaration map) are identical under zod 4.6.7.
- be78977: feat(install): a package that declares an installed app in `manifest.dependencies` may share that app's namespace, and a boot hydrates installed packages in dependency order (ADR-0141 D5)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any metadata schema is added, removed, renamed or re-shaped: `manifest.dependencies` keeps its record shape and meaning. The one narrowing is an install-local acceptance detail of the not-yet-released ADR-0141 D2 check (an artifact wrapper's own id no longer counts as a delivered package), plus the matching removal of the unreleased `DeclaredDependencyCheck.deliveredIds` option; there is nothing for `objectstack migrate meta` to rewrite and no tombstone. -->
  
  **Namespace co-ownership by declaration.** The install gate (`SchemaRegistry.installPackage`) used to admit packages into one namespace only when one release artifact delivered them together. A module shipped as its own artifact that uses its app's namespace was refused `422 NAMESPACE_CONFLICT` beside the installed app, whatever it declared. Now an installed package P co-owns namespace N with:
  
  - an installed X that P declares in `manifest.dependencies`, when both use N;
  - a sitting owner of N that declares P, which is the same relation read from the other end, so an upgrade or reinstall of the app beside its modules is admitted;
  - a sibling S, when S and P each declare one installed package that holds N (two modules of one app, neither declaring the other).
  
  Only direct declarations count. The shared parent must be installed and must hold N itself.
  
  The object-name check reads the same co-owner set. A co-owner by declaration that defines an object name another co-owner already owns is refused `422 DUPLICATE_ARTIFACT_OBJECT_NAME` before any DDL. Examples: a module redefining its app's object, a sibling redefining the other sibling's object, or an app upgrade newly defining a name one of its modules owns. The message is worded per source (same artifact, declared dependency, sibling). `NAMESPACE_CONFLICT` now names the declaration as the fix for a package that extends the app holding the namespace.
  
  **Hydrate order.** The `sys_packages` hydrate and the install-local `kernel:ready` rehydrate used to register in source-listing order. Now they sort their batch by `manifest.dependencies`, with declared ids as optional edges, through `resolvePluginOrder`. Before this, a module that hydrated before the app whose namespace it shares could be refused and stay absent for the process lifetime. In the install-local rehydrate, each ledger entry is one node, so a declared id resolves to the entry that carries that package. A dependency cycle never stops a hydrate: its members keep source order and an error names them.
  
  **BREAKING** (an install-acceptance narrowing of the unreleased ADR-0141 D2 check) at `POST /api/v1/marketplace/install-local`. A multi-package artifact's own wrapper id no longer counts as delivered unless one of its packages carries it. A module declaring the wrapper id is judged like any other entry, because it would be `absent` on its first standalone install. `DeclaredDependencyCheck.deliveredIds` is removed with it. Also, an undecided range union whose installed version is readable is now reported `found: 'unreadable-range'` instead of `'unreadable-version'`; for example, `<5 || latest` against `7.0.0`.
  
  **What changes for you.**
  
  - A module that extends an app and uses its namespace declares the app in `manifest.dependencies`, and then installs beside it as its own artifact. Two modules of one app need not declare each other.
  - Every package of the app's own artifact that uses the namespace should declare the app too.
  - New exports: `@objectstack/core` exports `orderHydrationBatch` and `declaredDependencyIds`.
- 3446d43: feat(install): installing a package checks its declared `dependencies` first — every entry must name a package installed at a version inside its range, or one the same artifact delivers, or the install is refused `422 DEPENDENCY_MISSING` (ADR-0141 D2)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any metadata schema is added, removed, renamed or re-shaped: `manifest.dependencies` keeps its record shape and meaning, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. What changes is the answer the three install doors give a package whose declared dependencies the target environment does not satisfy. -->
  
  **BREAKING** (an install-acceptance narrowing) for a package whose manifest declares a `dependencies` entry the target environment does not satisfy. The three install doors — `POST /api/v1/packages` (both its protocol arm and its no-protocol fallback), the protocol's `installPackage` called in-process, and `POST /api/v1/marketplace/install-local` — used to install such a package and let the gap surface at its first cross-app save. They now refuse the whole install, before anything is registered, written or synced, with `422 DEPENDENCY_MISSING`.
  
  An entry `(id, range)` is satisfied when `id` is installed at a `manifest.version` inside `range`, or is delivered by the same artifact (presence only: the packages of one artifact are one tested unit). Ranges are read at exact-version granularity in npm style: `^`, `~`, `>=`, `>`, `<=`, `<`, `=`, an exact version, `x` / `*` wildcards, hyphen ranges, space- or comma-joined intersections and `||` unions. A range outside that grammar (`latest` included) or an installed version that is not `MAJOR.MINOR.PATCH` does not satisfy — the check fails closed.
  
  The refusal names every unmet entry in one answer: `error.details.issues` carries one `AppCompatibilityCheck` issue per entry (`severity: 'error'`, `category: 'dependency_missing'`), and `error.details.unmet` the facts per entry — `packageId`, `dependency`, `range`, `found` (`absent`, `out-of-range`, `unreadable-range`, `unreadable-version` or `unreadable-declaration`) and the `installedVersion` when one is installed.
  
  Unchanged: a package that declares no dependencies installs exactly as before; a boot never runs the check (what an install admitted stays admitted); `PATCH /api/v1/packages/:id` still applies a `dependencies` edit as given.
  
  **What changes for you.** Install a package's dependencies, at versions inside its declared ranges, before the package itself; the refusal says which and at what range. `@objectstack/metadata-core` exports the check (`checkDeclaredDependencies`, `assertDeclaredDependencies`), its error (`DependencyMissingError`, `isDependencyMissingError`, `dependencyMissingAnswer`) and the range reader (`rangeAdmitsVersion`, `readExactVersion`, `DEPENDENCY_RANGE_GRAMMAR`). `DEPENDENCY_MISSING` is registered in the error-code ledger under `@objectstack/metadata-core`.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 40f5c6e: fix(metadata-core,service-cluster,create-objectstack): ESM-only subpaths declare their types under `import`
  
  Clause-②: no
  Metadata-protocol: none
  
  `@objectstack/metadata-core/testing`, `@objectstack/service-cluster/testing` and `create-objectstack/created-summary` are ESM-only, and now say so in their export maps: the subpath's `types` moved inside its `import` condition. `require()` of these subpaths already failed at runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. Before this change, TypeScript under `node16`/`nodenext` resolved their declarations for a CommonJS caller anyway (attw `CJSResolvesToESM`). Now it resolves them for `import` only, which is what Node does. ESM callers, and every resolution mode that reads the `import` condition, see no change. Each package's README now says the subpath is ESM-only.
- 3b480e0: docs: TypeScript's legacy `node10` module resolution is unsupported for packages with subpath exports
  
  Clause-②: no
  Metadata-protocol: none
  
  These fifteen packages declare their entry points only through `exports`, including subpaths such as `@objectstack/spec/kernel`. TypeScript's legacy `node10` resolution (`moduleResolution: "node"`, the default when `module` is `commonjs`) ignores `exports`, so a project configured that way cannot resolve the types of any subpath import, while the root entry still appears to work. Each package's README now says so in one line, and the plugin development guide gains a "Module resolution" paragraph. No `exports` map changes and no `typesVersions` fallback is added.
  
  What to do: set `moduleResolution` to `node16`, `nodenext` or `bundler` in the consuming project's `tsconfig.json`.
- 6e47e16: Clause-②: yes (widening)
  Metadata-protocol: none
  
  `@objectstack/spec/ui` now exports `anonymousFormObjectName`, the object an open anonymous form candidate submits into (the form's `data.object`, else the view's `list.data.object`, `form.data.object`, `object`). `@objectstack/metadata-core` re-exports the same function, and the public-form file-field lint rule in `@objectstack/lint` resolves the object through it instead of a retyped copy, so the doors and the lint cannot disagree.
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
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
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0

## 18.1.0

### Minor Changes

- 386f60f: fix(spec)!: the `Field.select` string shorthand keeps every character it does not document transforming, so an option such as `'no-overlay'` is refused instead of being declared as a different value
  
  Clause-②: no (narrowing: a `Field.select` shorthand string the helper used to rewrite silently, e.g. `'no-overlay'` → `nooverlay`, is refused instead)
  
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered field-select-shorthand-keeps-written-value -->
  
  **BREAKING** (a TypeScript author's shorthand that used to be rewritten is now refused), shipped as `minor` under the launch-window convention for breaking changes.
  
  `Field.select(['a', 'b'])` and `Field.select({ options: ['a', 'b'] })` build each option as `{ label: s, value: … }`. The value used to be the string lower-cased, with whitespace turned into `_`, and then with every character outside `a-z`, `0-9` and `_` deleted. That last step was undocumented and silent: `'no-overlay'` became `nooverlay`, `'user-agent-based'` became `useragentbased`, `'v1.2'` became `v12`, and the field declared a value its author never wrote, so a record written with the value as written was refused with `invalid_option`.
  
  - **FROM:** a shorthand string is lower-cased, whitespace becomes `_`, and every other character outside `a-z0-9_` is deleted. `Field.select(['no-overlay'])` declares the option value `nooverlay`, and the object loads.
  - **TO:** a shorthand string is lower-cased and whitespace becomes `_`, nothing else. `Field.select(['no-overlay'])` declares `no-overlay`, which is not a system identifier, so the object is refused by the rule an explicit `{ value: 'no-overlay' }` already met: `ObjectSchema.create` throws a `ZodError` at module load with `invalid_format` at `fields.FIELD.options.N.value` and the message `System identifier must be lowercase, starting with a letter, and may contain letters, numbers, underscores, or dots`, and the object save door answers `422 INVALID_METADATA` with the same finding. A dot is now kept (`'v1.2'` declares `v1.2`, which is a valid identifier).
  - **Unchanged:** `Field.select(['In Progress', 'Closed Won'])` still declares `in_progress` and `closed_won`. An explicit option's value is still lower-cased. `SelectOptionSchema.value` accepts and refuses exactly what it did before.
  - **The fix:** write such an option explicitly, with the value you will store: `Field.select({ options: [{ label: 'no-overlay', value: 'no_overlay' }] })`. If rows already hold the hyphenated spelling, the column is not a select: declare it as `Field.text({ maxLength: 255 })`.
  
  `@objectstack/metadata-core`: `sys_metadata_audit.lock_state` was the one in-tree column relying on the strip. It declared the options `none`, `nooverlay`, `nodelete` and `full`, while its writer stores the `MetadataLock` spelling (`none`, `no-overlay`, `no-delete`, `full`), so no `no-overlay` or `no-delete` row ever matched a declared option. It is now `Field.text({ maxLength: 255 })`, read-only as before. `GET /api/v1/meta/object/sys_metadata_audit` serves `lock_state` as `type: 'text'` with `maxLength: 255` and no `options`. No stored row is rewritten, the writer and reader are unchanged, and an existing `varchar(255)` column reports no schema drift on postgres, mysql or sqlite.
  
  `@objectstack/platform-objects`: the translation bundles drop the four `sys_metadata_audit.lock_state` option labels (`none`, `nooverlay`, `nodelete`, `full`), which the column no longer declares. The field label stays translated.

### Patch Changes

- b42c621: fix(lint)!: `os lint` and the react-page props check report the retired list-view `filterableFields` by name, and the readers that still treated it as a field position go
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (already-registered view-list-filterable-fields-removed, list-view-filterable-fields-retired) The key's retirement, its D2 conversion and its D3 entry are already registered by the change that tombstoned it, which shipped in 18.0.0. This change adds no key, conversion or stored shape: it makes `os lint` and the react-page props check give the verdict `os validate` and `os build` already give the list-view key, with the tombstone's own prescription. -->
  
  **BREAKING** (an authoring narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  `@objectstack/spec` 18 retired the list view's `filterableFields` with a `retiredKey()` tombstone, so `os validate` and `os build` refuse it at the parse. Two authoring checks still read it as a live field position:
  
  - **`os lint`** never parses: it judges the normalized stack, and the conversion that strips the key is retired from the load path. On a JSON, YAML or raw-object source the key reached the list-view field-reference rule as written. A valid field name passed `os lint`, and a stale one was reported as an unknown field (`list-view-field-unknown` / `list-view-field-dotted`), never as the retirement.
  - **The react-page props check** read `<ListView filterableFields={[…]}>` as a field-bearing prop. A react page's source is parsed against no list-view schema, so `os validate`, `os build` and `os lint` passed the prop whenever its names resolved.
  
  Both now refuse the key by name, as an `error`, whatever it names:
  
  - a list view (every rung: an object's `listViews`, a `defineView` container's `list` / `listViews`, the flattened list overlay and the view item record) reports `list-view-key-retired` at `….filterableFields`, whether or not its object binding resolves;
  - `<ListView filterableFields>` on a react page reports `react-prop-retired`.
  
  The message names the retirement and the hint is the tombstone's own "Delete the key" sentence, read from `ListViewSchema` rather than retyped. The new rule id is exported from the package root as `LIST_VIEW_KEY_RETIRED`.
  
  ### FROM → TO
  
  | before | after |
  | --- | --- |
  | `filterableFields: ['status']` on a list view in a non-`defineStack` source: `os lint` passed | `os lint` fails with `list-view-key-retired` |
  | `filterableFields: ['ghost']` on such a list view: `list-view-field-unknown` | `list-view-key-retired` |
  | `<ListView filterableFields={['status']} />` on a react page: passed every authoring command | `react-prop-retired` |
  
  **The one-line fix:** delete `filterableFields` (the key or the prop). For a curated end-user filter bar, declare `userFilters: { element: 'dropdown', fields: [{ field: 'status' }] }`; the Filter panel offers every field the user may read. `os migrate meta --from 17` lists the edits for existing metadata sources; a react page's source is yours to edit by hand.
  
  ### The residue readers that go
  
  - **`@objectstack/lint`**: the list-view field-reference rule no longer walks `filterableFields` as a filter position (its severity and dotted-path maps), the field-consumer rule no longer counts it as a behavioural read, and `os explain list-view-field-unknown` / `list-view-field-dotted` no longer name it as a checked position.
  - **`@objectstack/metadata-protocol`**: `computeViewReferenceDiagnostics` no longer walks `filterableFields`, the same deletion its retired sibling `tabs` had. A stored body has the key stripped by the conversion replay before it is served, and the write door refuses it.
  - **`@objectstack/metadata-core`**: the ADR-0106 field-security scrub no longer classifies `filterableFields` as a list-view name list. A body that still carries the key goes the unclassified way and fails closed: a list view whose `filterableFields` names a field the caller may not read is dropped whole, where the scrub used to remove the name.
  
  ⛔ **Untouched:** `userFilters` and `searchableFields` keep their meaning and their checks.
- dc532e8: feat(spec): a roster object can declare its membership keys, `ObjectSchema.membershipKeys`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `ObjectSchema` gains one optional key, `membershipKeys`: the `current_user.KEY` sets this object defines, by name, the metadata twin of the registered membership resolver (ADR-0105 D11). `current_user.KEY` is to be the distinct values of `valueField` on this object's rows whose `userField` is the signed-in user and on which the optional `filter` holds, so a permission set's row policy can read `supplier in current_user.portal_supplier_ids` instead of a stamp on every record. The entry shape is exported as `MembershipKeySchema` from `@objectstack/spec/security` (types `MembershipKey` and `MembershipKeyParsed`), with the map `MembershipKeysSchema` (`MembershipKeys`, `MembershipKeysParsed`), the name rule `MembershipKeyNameSchema` (`MembershipKeyName`, `MembershipKeyNameParsed`) and the platform bound `MEMBERSHIP_KEY_MAX_VALUES` (1,000).
  
  - **What it parses.** `userField` and `valueField` (required column names), `filter` (CEL over this object's own columns), `label` and `description`.
  - **What it refuses.** Any other member (`object`, which is implied, and an authored size such as `limit`, each with a prescription); a key name that is not snake_case or is one of the kernel's own context names (`id`, `organization_id`, `positions`, `org_user_ids`, `accessible_org_ids`, `email`); `valueField` naming the same column as `userField`; and `membershipKeys` on an object extension, so a key can only be declared by the package that owns the roster object.
  - **`defineStack` and `composeStacks`** refuse one key declared on two objects, in the cross-reference envelope (`STACK_CROSS_REFERENCE_INVALID`, 422): a key name is one request-wide name. Under `objectConflict: 'merge'`, two stacks declaring a different `membershipKeys` on one object are refused like every other object-level collection.
  - **What it does today: nothing.** No server reads the key in this release, so a policy reading a declared key matches no rows, as it would for any key nothing supplies. Authoring the key raises the liveness lint's `liveness-planned-property` warning until the security plugin stages it. Scope rows with positions or a registered membership resolver in the meantime.
  - **`@objectstack/metadata-core`: the field-level-security projection classifies the new key.** When an object document is served to a caller who cannot read some of its fields, each membership key whose `userField`, `valueField` or `filter` names such a field is dropped whole from the served document; the others are served unchanged.
  - The row-level security docs no longer say the runtime stages `territory_account_ids` or `team_member_ids`: those are app-supplied keys, and the docs now say where a membership key comes from.
  - Additive: every object that parsed before still parses, and its parsed output is unchanged.
- ee63b47: fix: Setup field help is written for administrators, and the two access-review fields nothing uses yet are hidden from the Setup forms
  
  Clause-②: no
  Metadata-protocol: none
  
  A Setup pass met field help written for the platform's developers: "Foreign key to sys_user.id", "NULL only on a grant written before the column existed", "via isGrantActive", "(P3 digest middleware)", "Owned by objectql (better-auth is oblivious to this column)", "LifecycleService (Reaper / Rotator / Archiver)" and ADR numbers. Each now says what the field means and what to do with it, in every shipped locale (`en` regenerated from the source; `zh-CN`, `ja-JP` and `es-ES` translated):
  
  - the user, OAuth application, session and refresh-token fields of the permission-set and position assignments and of the OAuth token, consent and client-resource objects, and the package-version field of stored metadata;
  - the permission set picked on an assignment;
  - the start time of an approval delegation;
  - the digest cadence and quiet hours of a notification preference, which now say how each value behaves;
  - the AI Access and Locale fields of a user;
  - the Data Lifecycle settings page and its retention overrides.
  
  `Last Certified At` and `Certified By` on `sys_user_permission_set` and `sys_user_position` are reserved for a future access-review feature and nothing writes or reads them. They are now `hidden: true`, so the Setup forms and detail pages no longer show them. The columns and any stored values stay.
- Updated dependencies [448374d]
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
- Updated dependencies [bda53bb]
- Updated dependencies [b964ea1]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [303aef0]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [025f6de]
  - @objectstack/spec@18.1.0

## 18.0.0

### Minor Changes

- 06cc45d: Under a walled posture the security catalog is the platform operator's: tenants are refused creating, changing or deleting positions, permission sets and capabilities, and may only assign them
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered walled-catalog-tenant-writes-retired -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes (ADR-0131 D3: "Shared-DB multi-tenant (`group` / `isolated`): tenant admins cannot create or edit catalog items; the operator defines the catalog for every tenant … Creation through Setup or the API is refused with a message naming the posture and the capability.").
  
  **Why.** The catalog is environment-level, and every organization resolves it by name. Measured on a booted `isolated` and `group` stack: an organization owner granted `manage_metadata` inside their own organization saved `PUT /meta/permission/:name` over a permission set another organization's member holds, and that member's next resolution carried the change. One organization's write changed what another organization's members resolve.
  
  **FROM → TO**, on a `group` or `isolated` deployment, for a caller below the platform operator (the `PLATFORM_ADMIN` rung: the deployment's declared `OS_PLATFORM_OWNER_EMAIL` owner):
  
  - `PUT /meta/:type/:name`, `DELETE /meta/:type/:name`, `POST /meta/:type/:name/publish` and `POST /meta/:type/:name/rollback` on `@objectstack/rest`, and `PUT /meta/:type/:name` on the runtime dispatcher, for `position` or `permission`: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` (the dispatcher's `PUT` answers `403 PERMISSION_DENIED`). The message names the posture and the capability.
  - The same doors for `capability`: admitted where they were admitted. `capability` is a code-only type, so these doors already refused its writes before this change; only the sentence the caller reads changes, to the posture refusal. For `capability`, the accept set narrows at the data door on `sys_capability`, below.
  - `POST /security/permission-sets/:name/clone` (the permission-set clone door): **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before the source is read.
  - A data-door insert, update or delete on `sys_position`, `sys_permission_set` or `sys_capability`: **FROM** admitted to any caller whose grants admit the table (a `sys_permission_set` create landed in the environment ledger; a `sys_position` create landed as an organization row with no definition) **TO** `403 PERMISSION_DENIED`, before anything is written. This includes an ADR-0090 D12 delegate whose `adminScope` carries `authorEnvironmentSets`: under a wall it can no longer author environment permission sets at the data door. Its assignment and binding paths are untouched.
  
  **Unchanged.** Assignments: `sys_user_position` and `sys_user_permission_set` rows stay organization rows that an organization's administrators write for their own members. The platform operator and the engine's own writes (seeders, installers, migrations) write the catalog as before. Every other metadata type is untouched. Under `single` (and with no `tenancy` service), catalog writes stay with `manage_metadata` holders, exactly as before. The catalog activation door already required the platform operator under a wall.
  
  **The remedy.** A tenant that needs a position or permission set asks the platform operator to define it in Studio, or through a managed package. The tenant's administrators then assign it to their members. `@objectstack/spec` registers the change as the ADR-0087 semantic entry `walled-catalog-tenant-writes-retired`. `@objectstack/metadata-core` exports the one predicate every door asks, `walledCatalogWriteVerdict`, beside `isSecurityCatalogType`, `SECURITY_CATALOG_TYPES` and `PLATFORM_OPERATOR_POSTURE`. A custom door that writes catalog items asks it after `metaWriteCapabilityVerdict`.
- 7895671: feat(metadata-core,rest,runtime,plugin-email,spec)!: the `/meta` doors carry no organization; organization-admin metadata authoring closes and `manage_org_presentation` retires (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered manage-org-presentation-retired, meta-doors-organization-scope-retired -->
  
  **BREAKING**, graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N`.
  
  ADR-0131 D6 retires the per-organization overlay axis: environment metadata written by Studio belongs to the whole deployment. The `/meta` doors of both transports (`@objectstack/rest` and the runtime dispatcher's `/meta` branch) used to thread the caller's active organization into writes and reads of the five `allowOrgOverride: true` types (`view`, `dashboard`, `report`, `translation`, `email_template`). They no longer do, for any type, and the read and the write flip together.
  
  **What changes.**
  
  - **Writes land environment-wide.** `PUT`, `DELETE`, `POST …/publish` and `POST …/rollback` on `/api/v1/meta/:type/:name` hand the protocol no organization, so the row and its audit and history rows carry `organization_id` NULL, whatever the caller's active organization.
  - **Reads are environment → code.** The item read (both cache arms), the list, the layered view (`/layers` and `?layers=true`), `/published`, `?state=draft`, `GET /meta/_drafts`, `/history`, `/diff`, `/audit` (the environment rows, `organizationId: null`), `GET /meta/diagnostics` and `/references` name no organization.
  - **An organization admin's metadata write is refused.** `metaWriteCapabilityVerdict` admits `isSystem` or `manage_metadata` only. A caller holding `manage_org_presentation` and not `manage_metadata` is answered `403` on all four item doors (`FORBIDDEN` on REST, `PERMISSION_DENIED` on the dispatcher) with `… requires the \`manage_metadata\` capability.`, for every type and whatever its active organization.
  - **`manage_org_presentation` retires** from `PLATFORM_CAPABILITIES` (`@objectstack/spec/security`). A permission set naming it still parses and loads, and its other grants still apply; the grant itself admits nothing. The `sys_capability` row seeded for it earlier is not pruned (the seeder upserts only); an operator may delete it in Setup.
  - **The email-template boot sweep** (`@objectstack/plugin-email`) reads the effective templates environment → code, as the door serves them; it no longer reads in the Default Organization.
  
  **What moves for consumers.**
  
  - FROM `import { organizationIdForMetaWrite } from '@objectstack/metadata-core'` TO nothing: a `/meta` write carries no organization. Delete the call and the `organizationId` it fed.
  - FROM `import { ORG_PRESENTATION_AUTHORING_CAPABILITY } from '@objectstack/metadata-core'` TO nothing: delete the import.
  - FROM `metaWriteCapabilityVerdict({ isSystem, systemPermissions, canonicalType, activeOrganizationId, operation })` TO `metaWriteCapabilityVerdict({ isSystem, systemPermissions, operation })`: drop the two members.
  - FROM `import { metaReadOrganizationId } from '@objectstack/rest'` TO nothing: a `/meta` read carries no organization. `metaCallerOrganizationId` stays.
  - FROM `bootstrapEffectiveEmailTemplates(engine, metadataService, { protocol, tenancy })` TO `{ protocol }`: the `tenancy` source is gone.
  - A permission set granting `manage_org_presentation`: grant `manage_metadata` to whoever must author those five types, and delete the stale grant.
  
  **What a deployment observes.** An overlay row an earlier release stored under an organization stays in `sys_metadata` untouched, and is no longer served by any `/meta` read or projected by the email-template sweep until the promotion ceremony (ADR-0131 C7) carries it to the environment layer. Under the `single` posture that is every earlier Studio save of the five types, because it was filed under the Default Organization: on the `/meta` doors such an edit reads as reverted to the environment or code definition. Re-save the item in Studio to make the edit live on the `/meta` doors now. Public forms are the exception: until that ceremony the anonymous form doors read a form `view` in the Default Organization and prefer its overlay for the form's body, while a withdrawal in either layer closes the form, fail-closed. So a legacy organization overlay of a public form keeps serving its body there: a Studio re-save of that body (an environment row) does not change the body the public form serves, and a Studio withdrawal (an environment row) still closes it.
  
  **What does not change.** Saves of every other type were already environment-wide. Flow saves, the capability gate's answer for `manage_metadata` holders and `isSystem`, the protocol's own organization-scoped refusals, and the `/packages` doors are untouched by this change.
- c8b062f: feat(metadata-protocol,metadata-core,objectql,rest,plugin-security,spec)!: every metadata read is environment → code; legacy organization rows and overlays of sealed managed content are reported at boot, not served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered metadata-read-organization-scope-retired -->
  
  **BREAKING (narrowing).** No read that is refused today is admitted. Graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N`.
  
  ADR-0131 D6 retires the per-organization overlay axis. The doors carry no organization and the protocol refuses every organization-scoped write; now every protocol read is environment → code as well.
  
  **What changes.**
  
  - The item, list, layered, cached (ETag), history, diff, audit, drafts and commit-timeline reads, the `_lock` gate's overlay layer, search's page sweep, diagnostics and references serve the environment's stored row, else the code packages' definition — whatever organization a caller names. A row stored organization-scoped by an earlier release is served by no read and loaded by no boot.
  - `overlayScope` on the layered read is `'env'` or `null`; `'org'` is gone.
  - `listDrafts` lists the environment's drafts only, and its rows carry no `organizationId`.
  - `listCommits` lists the environment's commits only, for every caller: a legacy organization commit is not shown, so an operator on the packages door no longer sees every organization's legacy commits, and a rollback plan never contains one.
  - [Triage ruling Q1 → C] An environment row that overlays an item a managed package ships, on a type sealed against overlays (any type whose registry entry admits no overlay — a managed flow, action, hook, object or datasource, for example — written through the `OS_METADATA_WRITABLE` hatch before the seal), is not served: the package's definition is. An `object` such row is not loaded at boot either, so the engine keeps the packaged schema. A stored fork of a code-declared permission set keeps its own ruling instead: the reads do not decline it, a cold boot refuses a deployment that holds one (ADR-0048), and the offline `os migrate security-catalog-overlays` removes it.
  - `@objectstack/objectql` binds the environment's authored hook and action rows only; a legacy organization-scoped hook or action row is no longer bound.
  - Boot names both populations, once each: `[metadata_org_scoped_unserved]` lists every legacy organization row per type (active and draft), plus the legacy rows of `sys_metadata_commit`, `sys_metadata_history` and `sys_metadata_audit`, and names the v18 migration ceremony (`os migrate`, ADR-0131 D10) that carries them; `[metadata_sealed_overlay_unserved]` lists the sealed overlays per type with the two remedies. Nothing is deleted or rewritten.
  - The anonymous public-form doors keep reading the Default Organization's legacy `view` layer, fail-closed, until that ceremony (triage ruling Q3 A) — through the protocol-internal `legacyFormOrganizationId` key, which no spec request declares and which the protocol honours for `view` alone.
  - The seed loader's refusal of an unowned record now prescribes `organization_id` on the record first: a seed published through a package carries no caller organization.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | `organizationId` on a `GetMetaItems` / `GetMetaItem` / `GetMetaItemLayered` / `AuditMetaItem` / `HistoryMetaItem` / `GetMetaItemCached` request (`@objectstack/spec`) | drop it: the read is the environment's. The key is stripped at a spec parse (the schemas are not strict) and no longer type-checks |
  | `organizationId` on a `listDrafts` / `listCommits` / `diffMetaItem` / `getMetaDiagnostics` / `findReferencesToMeta` request (`@objectstack/metadata-protocol`) | drop it |
  | `ListDraftsResponse` draft `organizationId` | gone: every listed draft is the environment's |
  | `SysMetadataRepository.listDrafts` row `organizationId` (`@objectstack/metadata-protocol`) | gone: every listed row is an environment draft, whichever repository asks |
  | `overlayScope: 'org'` (`GetMetaItemLayeredResponse`) | only `'env'` or `null` |
  | `declaresOrgOverride`, `organizationIdForMetaRead` (`@objectstack/metadata-core`) | removed — no read takes an organization. Read `allowOrgOverride` off `DEFAULT_METADATA_TYPE_REGISTRY` where a type's overlay channel is the question |
  | `MetadataAuthoringGateContext.organizationId` (`@objectstack/metadata-protocol`) | removed — no write is organization-scoped, and no gate read it |
  | `organizationId` on `projectPermissionMutation`'s `evt` (`@objectstack/plugin-security`) | drop it: the projection reads the environment → code layered read, whatever organization the event names |
  | a legacy organization-scoped `sys_metadata` row a deployment relied on | re-save the item in Studio to make it environment-wide now, or wait for the v18 migration ceremony, which promotes it |
  | an environment overlay of a managed item on a sealed type (flow, action, hook, object, datasource …) | re-express the change as a new item under a new name (a linkage-free clone), then delete the stored row; or delete the row |
  
  **What does not change.** No stored row is deleted, rewritten or migrated. The anonymous form doors' read of organization-layer withdrawals is unchanged.
- 117d34d: feat(metadata-core,metadata-protocol,metadata,platform-objects,spec)!: `sys_view_definition` retires as inert (ADR-0131 D13)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-view-definition-retired -->
  
  **BREAKING**, graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N` like every other stage.
  
  `sys_view_definition` was declared for runtime-authored shared and personal views (ADR-0017) and never used for them: no framework code writes or reads its rows, and the Studio console's view doors write the ADR-0005 `view` overlay in `sys_metadata` through the metadata API. ADR-0131 D13 retires it. A runtime-authored view is a `view` metadata item, written through `PUT /api/v1/meta/view/<name>` (the client's `meta.saveItem` for type `view`); nothing about that path changes.
  
  **What moves for consumers.**
  
  - **The object.** FROM `import { SysViewDefinitionObject } from '@objectstack/metadata-core'` (or from `@objectstack/platform-objects`, or its `/metadata` subpath) TO nothing: delete the import. Neither `MetadataPlugin` nor the metadata protocol assembly registers the object any more, so the generic data door no longer serves it.
  - **The migration exports** of `@objectstack/metadata-protocol`. FROM `ensureViewDefinitionActiveIndex`, `resolveIndexExec`, `buildActiveIndexSql`, `VIEW_DEFINITION_TABLE`, `VIEW_ACTIVE_INDEX_NAME`, `VIEW_ACTIVE_PROBE_INDEX_NAME`, `VIEW_ACTIVE_INDEX_COLUMNS`, `EnsureViewIndexLogger`, `EnsureViewIndexStatus` and `EnsureViewIndexResult` TO nothing: delete the import. `classifyIndexFailure` and the `IndexExec` type are still exported, unchanged, from the shared index-migration module.
  - **The name.** `PLATFORM_OBJECTS_BY_PACKAGE['metadata-core']` (`@objectstack/spec/system`) lists four objects, and `isPlatformProvidedObjectName` answers `false` for `sys_view_definition`. A stack that names it (a lookup target, a flow trigger, a permission entry, a platform-global declaration) is now flagged as naming an unknown object: remove the reference.
  - **`os migrate duplicates`.** `runtimeIndexPreflight` carries three entries (the two `sys_metadata` overlay indexes and `sys_setting`'s row identity), with no `idx_sys_view_def_active` entry. A serving boot no longer runs the active-row index migration for the table, and no longer logs its `sys_view_definition active-row index` lines.
  - **Translations.** The platform translation bundles no longer carry `sys_view_definition` keys.
  
  **Existing databases.** Schema sync is additive and never drops a table, so a database an earlier release provisioned keeps `sys_view_definition`, with any rows a caller wrote through the generic data door; nothing reads them. `os migrate apply --allow-destructive` does not drop it either, because it reconciles declared objects only (measured on one database: it dropped an orphaned column of a declared table and left this table and its row in place). On a project with a host config, `os migrate plan` lists it among the platform-prefixed tables nothing declares. Export any row worth keeping; dropping the table is the operator's call, by hand: `DROP TABLE sys_view_definition`.
- f4069c5: fix(metadata): the object read's `sortability` follows the caller's field permission for every caller class
  
  Clause-②: yes (widening)
  
  - **What was wrong.** ADR-0106 D4 serves a caller holding `manage_metadata`, `studio.access` or `setup.access` (a platform admin, and an organization admin through `setup.access`) the object schema UNMASKED, because Studio and Setup authoring need the whole definition. The `sortability` projection served beside it on `GET /meta/object/:name` (and the runtime dispatcher's `/metadata/object/:name`) was derived from that unmasked document, so it marked a field `sortable: true` that the same caller's field permission marks unreadable, while the data route refuses a sort or filter on that field with `403 PERMISSION_DENIED`. A client building its sort picker from the projection offered a click the server refuses.
  - **What changes.** `sortability` is now derived from the caller's runtime view: the served document for every caller the mask projects (unchanged), and for a D4-exempt caller the fields their own field permission reads. The definition (`item.fields`) is unchanged for every class: whole for an exempt caller, masked for everyone else. The data route and `/auth/me/permissions` are unchanged.
  - **Caching.** On the cached `GET /meta/object/:name` branch an exempt caller's ETag folds a fingerprint of the fields withheld from their projection, and the conditional request is judged after it is folded. An exempt caller whose permission withholds nothing keeps the byte-identical ETag. An exempt caller and a projected caller denied the same field never share a validator.
  - **Failure posture.** The exempt caller's field permission is asked lazily, only by the item read that serves `sortability`, and never turns their definition read into a fault: if the security service throws or cannot answer, `sortability` is derived from the served document as before, with one `warn`.
  - **New in `@objectstack/metadata-core`.** `resolveObjectSchemaRuntimeView(document, posture)` returns `{ document, withheld, fingerprint }`, the view the runtime projections beside an object schema are derived from. The types `ObjectSchemaRuntimeView` and `ObjectSchemaRuntimeFieldPosture` are exported with it, and the `passthrough` member of `ObjectSchemaMaskPosture` gains an optional `runtime` (set on an `exempt` posture for a capability-exempt caller in a deployment with a `security` service).
  - **New in `@objectstack/rest`.** `translateMetaEnvelope` takes an optional fifth argument, `runtimeDocument` (default: the served document), and `MetaItemAnswerSources.translateEnvelope` an optional third. Nothing is removed, renamed or narrowed.
- 8532783: feat(service-datasource,metadata-core)!: the datasource-admin plugin reads the environment's stored `datasource` rows only; a legacy organization-scoped row is neither loaded at boot nor served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered metadata-read-organization-scope-retired) That entry retires every metadata read of a row stored organization-scoped, the boot hydration included, and states that such a row is served by no read and loaded by no boot. This changeset carries the same rule to the datasource-admin plugin's own reads of sys_metadata: no key, export or stored shape is removed, renamed or re-shaped, and nothing is rewritten. -->
  
  **BREAKING (narrowing).** Graded `minor` on the v18 prerelease line, as the read narrowing it completes.
  
  **What changes.** `DatasourceAdminServicePlugin` reads stored `datasource` rows in five places — the boot restore (`restoreRuntimeDatasources`), the by-name read behind cluster convergence and the `/meta` door's datasource projection, and the existence probes behind its own create, update and remove. Each now reads the environment's rows only, judged by the same row-value test the metadata reads apply. A row stored organization-scoped by an earlier release:
  
  - is no longer registered at boot, so the datasource-admin door and the metadata read door no longer serve it, and no live pool is opened from it;
  - is never updated or deleted by an admin create, update or remove under its name — those write and remove an environment row of their own;
  - stays at rest, and the boot report `[metadata_org_scoped_unserved]` keeps naming it. Nothing is deleted or rewritten; the v18 migration ceremony (`os migrate`, ADR-0131 D10) carries it.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | a legacy organization-scoped runtime datasource a deployment relied on | re-create it through the datasource-admin door or save it through the `/meta` door to make it environment-wide now, or wait for the v18 migration ceremony |
  
  `@objectstack/metadata-core` exports `isLegacyOrganizationRow`, the one row-value test for such a row; `@objectstack/objectql`'s authored hook and action binders now read it from there, with no change in what they bind.
- 58f5c90: fix(metadata-core): an artifact declaring `engines.protocol: '^18'` that was built during the v18 prerelease boots on a later runtime that retired one of its shapes — the artifact door replays every retired conversion of protocol 18's step for a floor of `18.0.0`
  
  Clause-②: yes
  
  **What an operator saw.** A compiled artifact (`os build` → `dist/objectstack.json`) that declares `engines.protocol: '^18'` and was built before a protocol-18 retirement landed carries the retired shape, for example a defaulted key that every earlier parse emitted. Booted on a runtime that enforces the retirement, the metadata plugin's startup refused it at the strict parse and the boot rolled back. The artifact door compared the floor `18.0.0` with each retirement's `retiredAfter` stamp, and every retirement that lands during the v18 prerelease is stamped with the last 17.x release, below that floor, so nothing was replayed.
  
  **What an operator sees now.** The same artifact boots. One warning per conversion names it and its site count: `[MetadataPlugin] artifact 'LABEL' declares the first release of protocol 18 (authored engines.protocol floor 18.0.0), which a build from any 18.0.0 prerelease declares too, so it may predate retirements in the conversion step into protocol 18 that this runtime enforces (runtime spec VERSION) — converted N site(s) forward via ADR-0087 conversion 'ID' …`. The artifact file itself is unchanged, so it converts again on every boot until it is rebuilt with `os build`. An artifact built after the retirement boots exactly as before: the replay finds nothing to convert, and nothing is logged.
  
  - **`@objectstack/metadata-core`.** `applyArtifactForwardConversions` opens its window on a third condition. A declared floor of `M.0.0` at or above the runtime label replays every retired entry whose `toMajor` is `M`, except the default flips the door already refuses. An artifact cannot say which of those entries it predates: it carries no field naming the spec or CLI that built it. Each entry rewrites only its own old shape, so the replay changes nothing in an artifact that lacks that shape. `ArtifactForwardConversionVerdict` gains `'converted-major-step'`, so a consumer that switches exhaustively over the verdict adds that arm. `replayedRetirements` still lists only the entries the per-entry rule opened. The rule holds for every 18.0.0 prerelease label and at 18.0.0 itself. From 18.0.1 on, the label half replays the whole chain for such an artifact, as before.
  - **`@objectstack/metadata`.** The artifact door places the new verdict on the open side of its window table and gives it its own clause, so the summary never claims that a `^18` artifact "predates" a runtime labelled below it. The bare-root form-predicate notice uses the same window.
  
  **Unchanged.** The protocol handshake still refuses a `^17` artifact on a protocol-18 runtime and prescribes `objectstack migrate meta --from 17`. A floor above `M.0.0` (such as `^18.0.1`) and a 17.x floor keep their previous verdicts.
- 430e5f5: fix(security)!: under a walled posture every environment-metadata write is the platform operator's, whatever its type (ADR-0131 D12 items 7–8, D11)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered walled-environment-metadata-writes-retired -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes. ADR-0131 D12 item 7: a walled deployment is "one environment, one schema, one catalog … The metadata-authoring capability (`manage_metadata` / `studio.access`) is what headquarters IT holds and plant admins do not." Item 8: a plant "cannot create a position, a permission set, a capability, a template or any metadata … A plant that needs its own catalog is given its own environment." D11: the rules are identical in every posture; only whether the wall is enforced differs.
  
  **Why.** The environment definition ledger carries no organization column, so a write lands for every organization. Measured on booted `isolated` and `group` stacks before this change: an organization owner granted `manage_metadata` inside their own organization created an object, a view and a flow at `/api/v1/meta`, edited, published, rolled back and reset the operator's view, ran `POST /api/v1/meta/_migrate-stored`, passed all thirteen `/api/v1/packages` write doors, installed, upgraded and uninstalled packages through `install-local`, and created a flow at `/api/v1/automation`, each with `2xx`; another organization's owner read every result. The security catalog was refused at these doors already; every other type was not.
  
  **FROM → TO**, on a `group` or `isolated` deployment, for a caller below the platform operator (the `PLATFORM_ADMIN` rung: the deployment's declared `OS_PLATFORM_OWNER_EMAIL` owner):
  
  - `PUT`, `DELETE`, `POST …/publish` and `POST …/rollback` of `/api/v1/meta/:type/:name` on `@objectstack/rest`, and `PUT /meta/:type/:name` on the runtime dispatcher, for a type outside the security catalog (`object`, `view`, `flow`, `app`, `dashboard`, `translation` and every other type): **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` (the dispatcher answers `403 PERMISSION_DENIED`).
  - Every `/api/v1/packages` write on the runtime dispatcher — create, the manifest `PATCH`, enable, disable, publish, publish-drafts, discard-drafts, revert, rollback, `commits/:commitId/revert`, duplicate, adopt-orphans and delete — for a package carrying no position, permission set or capability: **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before anything is read or written. The refusal no longer reads the package's items.
  - `POST /api/v1/marketplace/install-local` (install and upgrade) and `DELETE /api/v1/marketplace/install-local/:id` (uninstall) on `@objectstack/cloud-connection`, for a package carrying no catalog item: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN`. The refusal's `error.details` no longer carries `catalogItems`; it carries `manifestId`.
  - `POST /api/v1/automation`, `PUT /api/v1/automation/:name`, `DELETE /api/v1/automation/:name` and `POST /api/v1/automation/:name/clone`: **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before the automation service is touched.
  - `POST /api/v1/meta/_migrate-stored`, the install-wide rewrite of the stored metadata, preview and apply alike: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` on `@objectstack/rest` and `403 PERMISSION_DENIED` on the runtime dispatcher, before a row is read.
  - Every one of these refusals carries one sentence: it names the written type (`a package` at the package doors, `the environment's stored metadata` at the rewrite), the posture and "ADR-0131 D3, D12 items 7–8, D11", and points at an environment of the organization's own. The catalog refusals that shipped before keep their envelopes and now read the same sentence.
  - The activation refusals under a wall (`POST /api/v1/automation/:name/toggle`, `POST /api/v1/actions/_activation/…`, `POST /api/v1/security/_activation/permission/…`) no longer recommend cloning a flow or a permission set, or authoring a sibling action, since those writes are the operator's under a wall too; they name the platform operator.
  
  **Unchanged.** Reads. Assignments: `sys_user_position` and `sys_user_permission_set` rows stay organization rows. The platform operator and the engine's own writes (seeders, installers, migrations) write as before. Under `single` (and with no `tenancy` service), a `manage_metadata` holder writes exactly as before.
  
  **The remedy.** The platform operator authors the environment's metadata, in Studio or through a managed package; an organization that needs metadata of its own is given an environment of its own. `@objectstack/spec` registers the change as the ADR-0087 semantic entry `walled-environment-metadata-writes-retired`. `walledCatalogWriteVerdict` (`@objectstack/metadata-core`) now judges every type alike: a custom door that writes environment metadata asks it after its capability gate, with no `isSecurityCatalogType` pre-filter.
- dd29bbe: feat(metadata-core,metadata-protocol)!: the `sys_metadata` family declares no organization column — `sys_metadata`, `sys_metadata_audit`, `sys_metadata_commit` and `sys_metadata_history` (ADR-0131 D6/D7)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered sys-metadata-organization-column-retired, sys-metadata-audit-organization-column-retired, sys-metadata-commit-organization-column-retired, sys-metadata-history-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  Metadata is the environment's (ADR-0131 D6). The four tables of the metadata family no longer declare `organization_id`, and each sets `systemFields.tenant: false`, so the engine injects none back. The engine refuses an undeclared field, so nothing reads or writes the column any more.
  
  FROM → TO:
  
  - An authored filter, list-view column, report grouping, formula or seed key naming `organization_id` on one of the four tables → delete it; no organization owns a row. The field resolver answers it as an unknown field.
  - `new SysMetadataRepository({ engine, organizationId, orgLabel })` → `new SysMetadataRepository({ engine, orgLabel })`. The `organizationId` option is gone: every repository reads and writes the environment's rows.
  - `DatabaseLoader`'s `organizationId` option (and so `MetadataManager.setDatabaseDriver` / `setDataEngine`'s `organizationId` argument) → accepted and ignored, like `environmentId`: no write stamps it and no read filters on it. Drop the argument.
  - `@objectstack/spec`: the published `ApiError.code` / `ErrorCode` enum widens by `LEGACY_ORGANIZATION_ROWS_UNREADABLE`, registered under `@objectstack/metadata-core`.
  - `isLegacyOrganizationRow(row)` (`@objectstack/metadata-core`) → `readLegacyOrganizationRows(driver, table?)`. The row-value test read a key the engine no longer returns, so it is removed. The new read answers from the physical column, through the table's driver (`engine.getDriverForObject`): id → organization, empty on a migrated or fresh database. A seam that cannot answer is refused (`LegacyOrganizationRowsUnreadable`), never read as "none".
  - An existing database → run `os migrate organization-ownership` (review its plan), then `os migrate organization-ownership --apply --plan-file FILE` with that plan file. The ceremony promotes or reports the legacy organization rows, then drops the physical column. Until it has run, the v18 runtime refuses to start against the database.
  
  The indexes are re-keyed with the column:
  
  - The overlay unique key is (`type`, `name`, `package_id`, `bundle_member`): the declared `idx_sys_metadata_overlay_active` and the runtime partial indexes of the same names. Removing the organization TIGHTENS uniqueness. On a database the ceremony has not cleared, two legacy organizations' rows, or an organization's row and the environment's, can share a key. There the runtime index migration keeps the previous index and names the duplicates (ADR-0120 D4); it never drops a row. `os migrate duplicates` and the boot report group by the same key.
  - `sys_metadata_history` is unique on (`event_seq`) and on (`type`, `name`, `version`). Its other indexes, and those of `sys_metadata_audit` and `sys_metadata_commit`, lose their organization prefix.
  - `idx_sys_metadata_org_type` is gone.
  
  What else changes:
  
  - The boot line `[metadata_org_scoped_unserved]` is gone with the column it read. A database still holding legacy organization rows is refused at boot instead, until the ceremony has run.
  - The package uninstall no longer removes a legacy organization's row of the package's name: no row carries an organization.
  - Who reads the family through the generic data door (`/data/sys_metadata_*`), before → after:
    - `sys_metadata_audit`, `sys_metadata_history`, `sys_metadata_commit`, **under a wall** (`isolated` / `group`): before, the tenant wall filtered each caller to its own organization's rows, and an `organization_admin` read its organization's. With the column gone the wall has nothing to filter on, so without a gate that admin would read every organization's trail, history bodies and commit ranges. After: each requires `studio.access` (`requiredPermissions`, the #22107 precedent). The capability is platform-scoped, so an `organization_admin` holding it by role does not exist, and that admin is refused.
    - The same three, **under `single`**: before, any caller whose grant covered the table (a read wildcard) read it. After: `studio.access` is required there too. A Studio author (the platform admin among them) reads as before; a plain member is refused.
    - Every `/meta` door serving these rows admits `studio.access`: `/meta/:type/:name/history`, `/audit` and `/diff` admit `studio.access` or `manage_metadata`, and `/packages/:id/commits` admits `studio.access` alone; `setup.access` alone is refused at all four. `requiredPermissions` is an AND-gate and cannot name an any-of set, and `setup.access` is held by organization admins, so it could not be the gate. A caller holding only `manage_metadata` therefore still reads the history and audit rows through `/meta`, but not the commit rows, and none of them through the data door.
    - `sys_metadata` stays ungated, before and after: its rows are what `/meta` already serves to every organization.
  - On a database the ceremony has not migrated (which `os serve` refuses, but every `os migrate` boot opens, the ceremony's own among them), the legacy organization rows are still told apart, off the physical column:
    - every read the metadata protocol makes of the family goes through one seam that leaves them out. That covers boot hydration; the `/meta` list, by-name, layered and draft-preview reads; the item lock (`_lock`) the reads report and the save and delete gates enforce; the package-less write and read address; and the package, commit, audit, history and diff reads. Two reads keep them on purpose and read the column themselves: `os migrate meta --stored` reports such a row, and the commit revert refuses a legacy commit by name. The authored hook and action binders leave them out too;
    - the metadata repository's write never resolves to one: before, a save of an address that only a legacy organization's row held rewrote that row in place (measured on the ceremony's template promotion). Now the write targets the environment's row, and with none it creates one, which the re-keyed unique index refuses beside the organization's row until the ceremony settles it;
    - `os migrate meta --stored` reports such a row `skipped` and never re-saves it;
    - `os migrate security-catalog-overlays` neither lists nor deletes it;
    - a commit recorded in a legacy organization's layer is still refused by the revert;
    - the runtime-datasource reads, the packaged permission-set overlay reading, the kernel:ready security-catalog echo, the stored flow-credential move and a `DatabaseLoader` (engine- or driver-backed) leave them out.
  - `SqlDriver.listPhysicalColumns(object, options?)` (new, read-only): a table's physical column names, from the catalog, joining `options.transaction`. `TursoDriver`'s remote face answers it from the remote catalog. Every boot asks whether the family still carries the retired column, and it asks this way, not through `execute()`. So `os migrate plan` keeps its "a plan writes nothing" line on a migrated or fresh database. The legacy rows themselves are read with a raw statement only where the column exists.
  - `GET /forms/:slug` and `POST /forms/:slug/submit` no longer read the Default Organization's legacy layer. Every metadata read is now environment → code. The doors judge each candidate against the environment's view list, which holds one item per package of a view name. So a withdrawal in one package still closes that name's form in every package. On a deployment with no organization this closes more than before, which is the fail-closed direction. A withdrawal saved only at the organization layer is carried onto the environment by the ceremony's `metadata-promotion` step, which the runtime requires before it starts.
  - The protocol's `getMetaItems` drops its undocumented `legacyFormOrganizationId` request key. It was never in the spec's `GetMetaItemsRequest`, and only those doors passed it. A caller that still passes it now gets the environment's list.
- c2bb302: fix(cli): `os migrate organization-ownership` reads its SQL dialect once, through the driver resolver it shares with metadata-core, and refuses an unresolved dialect before any statement, naming the driver, with no SQLite default left
  
  Clause-②: yes (widening)
  
  **Who this is for.** An operator who runs the organization-ownership ceremony (plan or `--apply`) on a PostgreSQL or MySQL database whose driver's knex `config.client` is a client CLASS (knex's bring-your-own-dialect hatch) or a client string the ceremony does not recognise.
  
  **FROM.** Both arms took the dialect from `String(config.client)` alone, with a reader of their own.
  
  - Such a run was refused (`driver-unsupported`, exit 1) by the plan step, which runs first. A client class was stringified, so the refusal printed the class's source text in place of the driver's name.
  - The apply step and its template lookup each carried a `'sqlite'` default for an unresolved dialect. Neither was reachable, only because the plan step had already refused.
  
  **TO.** The dialect is resolved once, from the stack's driver, before either arm runs a statement. The resolver is the one metadata-core's legacy-row reader uses: the driver's `dialectName` first, then a recognised `config.client` string.
  
  - Refused: a client class with no recognised `dialectName`, an unrecognised client string, `dialectName: 'unknown'` (what `SqlDriver` answers for either), and a driver with no dialect at all. Each gets `driver-unsupported`, exit 1, with no statement run and no plan file written. The refusal names the driver: its name, its `dialectName`, and its client string or client class name.
  - No `'sqlite'` default remains. The plan and the apply take the resolved dialect and never re-derive it.
  - The plan file's `client` field records the client only when it is a string.
  
  Measured on each in-repo SQL driver: `SqlDriver` on better-sqlite3, pg and mysql2, and `TursoDriver`, resolve to the dialect they did before.
  
  **metadata-core.** `dialectOfDriver(driver)` is exported. It is the one resolver behind `readLegacyOrganizationRows`, and answers:
  
  - `'sqlite' | 'postgres' | 'mysql'`;
  - `'none'` for a driver that is not a SQL driver;
  - `'unresolved'` otherwise.
  
  A `dialectName` string is the whole answer, recognised or not. A `config.client` is read only when there is no `dialectName`, and only as a string.
- d050a8f: fix(spec,objectql)!: an installed or stored page carrying a declaration spec 18 retires converts at load instead of stopping the kernel build — `isDefault` off a bound record page is deleted and `template: 'full-width'` re-spelled `default`, each with a named notice; the authoring, save and publish doors keep refusing
  
  Clause-②: yes (widening)
  
  **What changes.** Protocol 18 refused `isDefault: true` on a page that is not a record page bound to an object, and closed the page `template` set (retiring `full-width`), at every door — the page parse (`definePage`, `defineStack`, so `os validate` / `os build`, and the metadata save door) and the kernel's package registration (`SchemaRegistry.installPackage` / `registerItem`, `MisplacedDefaultPageError`). The registration refusal also fired when a kernel was built from a package that was installed BEFORE the retirement: every hosted environment holding such a package failed its kernel build, with no remedy short of upgrading the package in each one. Data at rest now converts, and only data at rest:
  
  | Door | Before | Now |
  | :--- | :--- | :--- |
  | `definePage` / `defineStack` (`os validate`, `os build`), the metadata save door, package publish | refused at `isDefault` / `template` | **unchanged** — refused with the same sentence |
  | a `sys_metadata` page row read back | served with `_diagnostics.valid: false` | converted on read: the flag deleted, `full-width` → `default`, `OS_METADATA_CONVERTED` notice |
  | a compiled artifact inside the window its `engines.protocol` opens | the artifact door refused the artifact | converted before the strict parse, as every retired entry is |
  | a package body registered through `manifest.register` / `ObjectQL.registerApp` that declares `engines.protocol` (an installed package, a marketplace install) | `MisplacedDefaultPageError`, kernel build stopped | converted before anything registers, with one `warn` per (package, conversion) naming the conversion id and the first site; the body is left unchanged on disk |
  | the same body with NO declared range (a manifest a plugin builds in code), or declaring a floor newer than every retirement | refused | **unchanged** — refused |
  
  **The two ADR-0087 D2 entries**, both `retiredFromLoadPath` from the day they land (the authoring funnel never replays them):
  
  - `page-is-default-off-record-page-removed` (`page.isDefault`): deletes `isDefault: true` from exactly the pages `misplacedDefaultPageRefusal` refuses — a `home`, `app`, `utility` or `list` page, or a record page with no `object`. Lossless: nothing read the flag there (an app opens on its first navigation item). A default record page bound to an object keeps its flag.
  - `page-template-full-width-to-default` (`page.template`): `'full-width'` → `'default'`. Lossless: the console drew both names with one template component. An unregistered template name (`centered`, `two-column`) and a region the template does not place have no lossless rewrite and are NOT converted — they stay with the parse, and the D3 entries `page-is-default-off-record-page-refused` / `page-template-closed-region-unplaced-refused` name the hand edits.
  
  **`@objectstack/objectql`** — `ObjectQL.registerApp` (and the `manifest` service, for an artifact carrying `packages[]`) replays the versioned forward conversion (`applyArtifactForwardConversions`, `@objectstack/metadata-core`) over a package body that declares its protocol range, before `installPackage`; the converted copy is what the package record and every registered item carry. Public: `ObjectQL.convertPackageBodyForward(body)`.
  
  **`@objectstack/metadata-core`** — `applyArtifactForwardConversions` reads the declared range off a FLAT package body (the manifest half beside its collections, no `manifest` key) when the definition carries no `manifest`; a definition with a `manifest` object is read there, as before.
  
  Migration: none for authors — the authoring doors refuse exactly what they refused. An installed package converts again at every registration until it is rebuilt (`os build`) and re-published with tooling from a release that ships the retirement; the boot log's warn names the conversion and the site.
  
  <!-- adr-0087: registered page-is-default-off-record-page-removed, page-template-full-width-to-default -->
- 2ec6827: feat(metadata-protocol): the draft save records `draftChanges` — which surface, actor and instant last changed each key path of a pending draft — and the strict draft read serves it
  
  Clause-②: yes (widening)
  
  - **Recorded by the draft save.** `saveMetaItem({ mode: 'draft', surface })` compares the body it writes with the body it replaces, inside the write's own transaction: the draft row, else (the draft's first save) the active row its publish would replace, else nothing, which records `[]`, the whole body. A path is the object keys from the body root to the deepest changed key; an array is one leaf, with no index. Each changed path is stamped `{ by: surface ?? 'api', actor, at }`, where `actor` is the value the save's history event carries (or `null`) and `at` is the write's instant as `toISOString()`.
  - **Kept until publish or discard.** No two entries share a path: a save replaces every entry at or under each path it changes, so the longest prefix answers for a key. A save that changes no key path leaves the entries as they were. Publish and discard delete the draft row, and the entries with it, so the next draft starts clean. A `migrate-stored` rewrite and an active save record nothing.
  - **Served on the strict draft read only.** `getMetaItem({ state: 'draft' })` answering a stored draft row carries `draftChanges` beside `item`. It is absent on the active read, the cached branch, the `?preview=draft` read, and a draft row whose saves recorded none (one saved before this release) — never `[]`.
  - **Stored on the row.** `sys_metadata` gains a nullable `draft_changes` column (`@objectstack/metadata-core`'s `SysMetadataObject`), never inside the stored body. Schema sync adds it to an existing table on boot with no manual step (measured on SQLite and the memory driver).
  - **Translated labels.** `@objectstack/platform-objects`' translation bundles carry the new column's label and help text in every shipped locale.
  - **An unknown `surface` is refused.** In-process, a value outside `copilot | studio | api` is refused `400 INVALID_REQUEST` before anything is written.

### Patch Changes

- 78b1a63: Clause-②: no
  
  The `source` describe on `MetadataEventSchema` no longer lists `"fs"`, `"studio"`, `"rest"`, `"ai"` and
  `"git-import"` as origin labels: of those, only `fs` is written by any producer (`FileSystemRepository`),
  and no write path stamps an authoring surface there. It now says what the field is: the write path that
  produced the event, an open label its writer stamps rather than an enum to pick from or match against, for
  example `protocol.saveMetaItem`, `protocol.publishMetaItem`, `migrate-stored`, `sys-metadata-repo`
  (`SysMetadataRepository`'s default) or `fs`. The field stays `z.string()`, so no key, type, export or
  accepted value changes, and every repository emits exactly what it emitted before.
- 56c8844: `@objectstack/spec/ui` now exports the rule that decides which forms a `view` body opens to anonymous intake, so a console reads "published" from the same rule the server's anonymous form doors serve
  
  Clause-②: yes (widening)
  
  - **New on `@objectstack/spec/ui`:** `publicFormSlug`, `anonymousFormIntakeSlug`, `anonymousFormIntakeCandidates`, `anonymousFormIntakeSlugs` and the `AnonymousFormIntakeCandidate` type. They lived only in `@objectstack/metadata-core`, which a browser console should not depend on. They are pure functions with no imports, beside the `SharingConfigSchema` they read.
  - **What they decide is unchanged.** A form is open when its `sharing` has `enabled === true`, `allowAnonymous === true` and a non-empty `publicLink`. The scan covers the same three shapes in the same order: the nested `form`, every `formViews` entry, then the `config` of a `viewKind: 'form'` item.
  - **`@objectstack/metadata-core` re-exports the same functions** from `@objectstack/spec/ui`. They are the spec's own bindings, not wrappers or copies, so there is still one copy of the rule. Its exports, names and types are unchanged, and `@objectstack/rest` and `@objectstack/metadata-protocol` keep importing from it. Its built output now loads `@objectstack/spec/ui` to get them.
  - **Not covered by the new export:** whether another metadata layer withdraws a form (`anonymousFormIntakeWithdrawnIn`), and whether the deployment's tenancy posture lets the form take an anonymous submission (`anonymousFormIntakeUnavailability`). These two read server state and stay in `@objectstack/metadata-core`. `anonymousFormObjectName`, which names the object a form submits into, stays there beside them; it is a pure read of the form and the view, not of server state. A form the new functions call open can still be withheld by a withdrawal in another layer or by the posture.
- 3d886ee: A field can declare cell formatting rules: `conditionalFormatting: [{ condition, style }]`, the rule a list view already declares for its rows
  
  Clause-②: yes (widening)
  
  - **`FieldSchema.conditionalFormatting`** (optional) is an ordered list of `{ condition, style }` rules. The first rule whose CEL `condition` holds applies its CSS `style` map to that field's cell, wherever the field renders. A list view's row rules still style the row, and both may apply to one record. Example: `amount: Field.currency({ conditionalFormatting: [{ condition: P\`value < 0\`, style: { color: '#b91c1c' } }] })`.
  - **One rule element, no second style vocabulary.** The `{ condition, style }` element moved out of `ListViewSchema` into its own spec module, and both `ListViewSchema.conditionalFormatting` and `FieldSchema.conditionalFormatting` mount it. The list view accepts exactly what it accepted before. Its refusal of an unknown rule key now reads the same on both members: for a `color` written beside `style`, it says to put the colour in `style` first, then points a list view at `rowColor`.
  - **The scope is `value` and `record`.** `value` is this field's value on the record and `record` is the row. `@objectstack/lint` judges each condition at `objectstack build`, `objectstack validate` and the object save: it must parse, read fields as `record.<field>`, name declared fields, and read no other root (`previous`, `parent` and the user roots are refused, naming the field and the rule).
  - **For presentation only.** Use it for rules that carry no meaning of their own, such as an amount below zero in red or stock under its safety level in amber. A deadline's overdue state stays a declaration (`dueLike` with `settledWhen`).
  - **Display only.** Nothing on the write path reads the key, and every metadata that parsed before parses unchanged. Field-level security drops a rule whose condition reads a field the caller cannot read, keeping the other rules in order (`@objectstack/metadata-core`). The SQL driver classifies the key as presentation, so it never reaches column DDL (`@objectstack/driver-sql`).
  - **Who reads it.** objectui's cell renderers read the rules in a follow-up release, once this spec version is published. Until then a rule is validated when it is authored and styles no cell.
- 9af0005: The shared build validator (`@objectstack/lint`'s expression rule over `@objectstack/formula`) judges `record.<block>.<leaf>` against an object's declared read attachments (`ObjectSchema.attachedOnRead`)
  
  - **`@objectstack/lint`.** The field index the expression rule builds now adds each block an object declares under `attachedOnRead` to the names `record.<x>` resolves to, and hands the shared validator the block's declared leaves. A predicate such as `record.viewer.can_act` on an object that declares the `viewer` block is accepted where it was refused as an unknown field.
  - **`@objectstack/formula`.** `ExprSchemaHint` gains an optional `attachedOnRead` (block name → declared leaf keys). When a `record.` or `previous.` reference names a declared block, its next segment must be a leaf the block declares. Anything else is refused with the existing `unknown-field` code: `field` is the dotted path as written (`viewer.can_actt`), `suggestion` the nearest declared leaf (`viewer.can_act`), and the new optional `block` and `leaves` params carry the leaves the block declares, which the message names. No new refusal code.
  - **`@objectstack/metadata-core`.** The ADR-0106 field-level-security masker classifies the new top-level key as passed through unchanged (`OBJECT_REFERENCE_POSITIONS.attachedOnRead`): a block name and its leaf keys never name a field, so no caller's served object definition loses or gains anything.
  - **Unchanged.** An object that declares no block keeps every verdict it had, and a second segment off any other field is not judged. Index access, a method call on a block and a third segment stay unjudged.
- e5687cb: An `email` field can declare that it identifies a correspondent for inbound mail: `mailAssociation`
  
  Clause-②: yes (widening)
  
  - **`mailAssociation: boolean`** (optional, no default) on a field definition. TRUE marks this email field as identifying a message correspondent: when a mailbox service ingests a message, it associates the message with every record of the object whose value in this field equals one of the message's participant addresses (From, Sender, Reply-To, To and Cc, plus those of a forwarded message it carries; ASCII case-insensitive; the receiving mailbox's own addresses excluded; only within the mailbox's organization). A message no record matches waits in the mailbox's unassociated pool. Absent or FALSE: the field takes no part in matching.
  - **The platform learns which fields carry a correspondent's address, never what a contact is.** Every object that flags a field is treated alike; no app code and no resolver service is involved.
  - **The door that judges it.** `FieldSchema` refuses the key on any type other than `email`, naming the field's type and the fix (change the type to `email`, or drop the key). Every metadata that parsed before parses unchanged.
  - **Who reads it.** Nothing yet: the mailbox service's ingest is the reader, and it ships separately. Until then `objectstack validate` and `objectstack lint` warn an author who sets it (`liveness-planned-property`) that no mailbox service reads it yet.
  - **Where to author it.** The field designer offers it on email fields as "Match Inbound Mail".
  - **`@objectstack/driver-sql`.** `FIELD_KEY_STORAGE_CLASS` classifies `mailAssociation` as `presentation`: the mailbox service reads it, never `createColumn`, so a declaration on a builtin column name is not reported as discarded storage. No behaviour changes.
  - **`@objectstack/metadata-core`.** `FIELD_REFERENCE_POSITIONS` classifies `mailAssociation` as `keep`: the FLS scrub of a served object definition passes the flag through unchanged, because it names no field.
  - **`@objectstack/platform-objects`.** The field designer's new row carries its label and help text in the metadata-form translation bundles for en, zh-CN, ja-JP and es-ES.
- 5677add: fix(metadata-protocol): two locales of one email template saved through the metadata door both survive a restart — an overlay row is keyed by its bundle member (#22877)
  
  Clause-②: no
  
  **What an administrator sees.** Saving the same email template in two languages through the metadata door (`PUT /api/v1/meta/email_template/:name`, the Studio editor's save) keeps both. Before, the store kept one overlay row per template name, so the second language's save replaced the first language's row: both read back until the next restart, and then the first language mailed the package wording again. Each language now keeps its own wording across restarts, and each send in that language uses it.
  
  **What changed in the store.**
  
  - `sys_metadata` gains one nullable column, `bundle_member`. It holds the member of a metadata type whose identity is a pair — today `email_template`, identified by `(name, locale)`. NULL is the canonical member (`en-US`, the locale a send falls back to). Every other row stays NULL, so rows of every other type, and an `en-US` template row, are byte-identical to before.
  - The value is taken from the saved body's `locale`; it is never authored. A body that declares no `locale` is the `en-US` member.
  - The overlay uniqueness index becomes `(type, name, organization_id, COALESCE(package_id, ''), COALESCE(bundle_member, ''))`, for active rows and for draft rows, and the declared index in `metadata-core` carries the column too. A second row for the same template, language, package and state is refused by the index.
  
  **What a read or a door addresses.** A save addresses the language its body names. A read, delete, publish, history or revert by name that names no language addresses the `en-US` member: `GET /meta/email_template/:name` serves the `en-US` wording (the stored one when it was customized, else the package's), where before it served whichever row the name had. The layered list and the send path serve every language as before. A non-`en-US` language's own customization is reached through the list, and is replaced by a save that names its `locale`; a by-name reset (`DELETE`) removes the `en-US` customization only. The lineage counter stays one per template name, so a version number names one saved snapshot, and a revert by name restores only a version of the `en-US` member. Resetting, publishing or reading a non-`en-US` language by name needs the by-name member selector, which arrives with stage 2 of #22877; until then those doors address the `en-US` member.
  
  **What happens on the first boot after upgrading.** Nothing to configure.
  
  1. The schema sync adds the `bundle_member` column.
  2. Boot hydration gives every `email_template` row stored before the column existed the member its body declares, so a row an earlier save left holding a second language's wording becomes that language's row, not the `en-US` one. Rows of every other type are not read or written.
  3. The first metadata write rebuilds the overlay index with the new key, through the existing probe-then-replace order. Adding a key part only relaxes uniqueness, so no rows a store already holds can block the rebuild; a store that was already blocked is reported as before, with the duplicate-listing query and `os migrate duplicates`.
  
  **On a database without partial indexes (MySQL).** The rebuild above is refused there, as before, and reported in the server log at the first metadata write. A store that booted an earlier version keeps the four-column declared index under `idx_sys_metadata_overlay_active`, because the schema sync skips an index whose name already exists. That index has never constrained an environment-wide overlay row: those rows store no organization, and a UNIQUE key does not collide NULLs. So two languages of one template coexist there too, and no save is refused. `os migrate plan` lists the declaration change on that index as a destructive `recreate_index`. To bring the index to the five-column declaration, run `os migrate apply --allow-destructive`. A fresh store gets the five-column declaration.
  
  `os migrate duplicates` boots read-only and adds no column. Run against a store this version has not booted yet, it lists the two overlay indexes with every row read as the empty member — the value the column will hold — so a duplicate that will block the rebuild is still reported, and the entry's `duplicateSql` is the member-less statement that ran there.
- c5b43b6: fix(metadata-core, runtime): a multi-package artifact built before a retirement boots at `os dev -a` and `os start`. The ADR-0087 forward conversion walks every `packages[].manifest` body, and the runtime's artifact load converts the bundle once, before any reader sees it
  
  Clause-②: no
  
  **What an operator saw.** A multi-package release artifact (ADR-0130 D4: `os build` of a `composeStacks(…, { manifest: 'preserve' })` project) carries its collections in `packages[i].manifest`. Take such an artifact built before a retirement, for example with a dashboard still spelled `refreshInterval`. `os dev -a dist/objectstack.json` and `os start` exited at boot with "`packages[1]` is not a package entry (ADR-0130 D4): manifest.dashboards.0.refreshInterval: `dashboard.refreshInterval` was renamed to `refreshIntervalSeconds`…". The metadata plugin's artifact door refused the same artifact at its strict parse. The ADR-0087 conversion converted that dashboard when it sat in the artifact's own `dashboards`, but it never read a package body, and the runtime read the bundle raw before any conversion ran.
  
  **What an operator sees now.** The same artifact boots at `os dev -a` and at `os start`. Each body's items are served converted (`refreshIntervalSeconds: 300`, valid), each owned by its own package. The boot log names each conversion once, with the body it found it in: `[MetadataPlugin] artifact '…' … converted 2 site(s) forward via ADR-0087 conversion 'dashboard-refresh-interval-to-refresh-interval-seconds' (first at packages[0].manifest.dashboards[0].refreshIntervalSeconds) …`. The artifact file itself is unchanged, so it converts again on every boot until it is rebuilt with `os build`. A body built after the retirement converts nothing and logs nothing. An artifact authored past every retirement is still refused with the tombstone inside its body.
  
  - **`@objectstack/metadata-core`.** `applyArtifactForwardConversions` runs the same conversion over each package body as over the artifact's own collections. It uses the same registry and the same window, decided once from the artifact's own `engines.protocol`; a body's own `engines.protocol` is not read. A notice from a body is located from the artifact root (`packages[1].manifest.…`).
  - **`@objectstack/runtime`.** `loadArtifactBundle` converts the loaded artifact once, before it merges the runtime module and before the stack, `AppPlugin` or the `manifest` service read it. The database resolver reads the artifact file itself, and it runs the same conversion on what it reads. So a multi-package artifact that declares its default datasource in a package body opens that database, not the unified default.
  
  **Unchanged.** An artifact without `packages[]` converts exactly as before, with the same notices, paths and messages, and it is served the same way.
- 8c10776: fix(metadata-protocol): a stored-metadata migration records the user who ran it, or nobody, never a label
  
  Clause-②: no
  
  - **What was wrong.** The stored-metadata migration pass (`os migrate meta --stored`, `POST /api/v1/meta/_migrate-stored`, the runtime dispatcher's `POST /metadata/_migrate-stored`, and `migrateStoredMetadata()` called in process) recorded a label as the writer of every row it rewrote: `'os migrate meta --stored'`, `'<user id> (POST /api/v1/meta/_migrate-stored)'`, `'POST /api/v1/meta/_migrate-stored'`, or `'migrate-stored'`. The writer lands in `sys_metadata_history.recorded_by` and in the row's `updated_by`. Both columns are references to `sys_user`, so the label pointed at no user. Nothing refused it, because metadata writes run as the system.
  - **What it does now.** The pass records the id of the user who ran it, exactly as every other metadata write does. A REST or runtime call by a signed-in user with `manage_metadata` records that user's id. A run with no user records `null`, which means "system-initiated". That covers the CLI, which opens the database directly with no session, and a system caller. The pass still names itself on each history row's `source` (`migrate-stored`), as it did before.
  - **What an operator sees.** History rows and rewritten rows written by a migration from this release on name the person who ran it, or nobody. They never name a command or a route. Rows a migration rewrote before this release keep the label they were given.
  - **Contract text.** `MetadataItem.authoredBy`'s description now gives the same rule as `PutOptions.actor`: the acting user's id, or `null` for a system-initiated write, never a label such as `"system"` or `"cli"`. The schema accepts the same values as before.
- 105902f: feat(spec)!: retire the view form's `visibleOn` and the page component's `visibility` as keys; their ADR-0089 renames leave the load path
  
  Clause-②: yes (narrowing)
  
  **BREAKING (authoring):** ADR-0089 made `visibleWhen` the one conditional-visibility key, and through 17 the old spellings were declared `[DEPRECATED]` keys that the parse folded onto `visibleWhen` without a word: `visibleOn` on a form view's fields and sections, and `visibility` on a page component. At 18 all three positions carry a `retiredKey()` tombstone naming `visibleWhen`, the parse-time fold is gone, and the two ADR-0087 D2 conversions `view-visibleOn-to-visibleWhen` and `page-component-visibility-to-visibleWhen` (protocol 15) are retired from the load path (`retiredAfter: '17.7.0'`).
  
  ## FROM → TO
  
  | you wrote (17.7 and earlier) | write instead |
  | --- | --- |
  | `visibleOn: "…"` on a form field (`view.form.sections[].fields[]`) | `visibleWhen: "…"` |
  | `visibleOn: "…"` on a form section (`view.form.sections[]`) | `visibleWhen: "…"` |
  | `visibility: "…"` on a page component (`page.components[]`, slots and nested containers included) | `visibleWhen: "…"` |
  
  **The one-line fix:** rename the key to `visibleWhen`; the CEL predicate is unchanged. Where a node wrote both keys, `visibleWhen` was the one in effect: delete the old key.
  
  **What an author who still writes it sees.** `tsc` fails at a typed authoring site (`FormFieldInput`, `FormSection`, `PageComponent` type the key as retired), and the parse refuses it by name at its own path — `defineStack` throws `STACK_SCHEMA_INVALID` (422), `os validate` / `os build` print the issue, and the metadata save door answers 422:
  
  > `page.components[].visibility` was removed in @objectstack/spec 18 (ADR-0089 D2) — it was the page component's deprecated spelling of the conditional-visibility predicate, which the parse folded into `visibleWhen` until this release. Use `visibleWhen`. Rename the key; the value (a CEL predicate) is unchanged. Where a component writes both, `visibleWhen` is the one that was in effect: delete `visibility`.
  
  **No tool makes the rename.** Both conversions belong to protocol 15, below the migration floor, so `os migrate meta --from 17` applies no edit for either key and `--write` writes none: it prints each written key among the refusals the migrated stack still has, and lists the D3 entry `ui-visibility-alias-keys-retired` as the hand edit.
  
  **Stored metadata needs no edit.** Stored-row rehydration and the artifact-ingestion door inside its window still replay both conversions, so a `sys_metadata` view or page row written with the old key keeps loading with `visibleWhen`. A script that saves a view or page through the metadata API with the old key is refused and needs the same rename.
  
  ## The retirement kit
  
  - **Tombstones** on `FormFieldSchema`, `FormSectionSchema` and `PageComponentSchema`; `RETIRED_KEYS_BY_MAJOR[18]`: `ui/FormField:visibleOn`, `ui/FormSection:visibleOn`, `ui/PageComponent:visibility`; the authorable-surface rows read `[RETIRED]`.
  - **The fold is gone.** The three shapes are plain closed objects again (no `.transform` pipe): a section's group-reference rule no longer lists `visibleOn` (the tombstone answers it first), and a slotted page node's `type` refusal now arrives at its own path instead of nested in an `invalid_union`.
  - **The D3 entry `ui-visibility-alias-keys-retired`**, one for both keys.
  - **No deprecation window**, per the project's startup-stage posture.
  
  `@objectstack/lint`: the visibility-predicate rules (`visibility-root-mislayered`, `visibility-bare-identifier`, `visibility-predicate-syntax`) and the predicate-path rules read `visibleWhen` only. `os validate`, `os build`, `os verify`, `defineStack` and the metadata save door parse first and refuse either retired key by name, so a body they judge cannot carry one. `os lint` is the one door that hands these rules an unparsed stack: there a predicate written under a retired key is not judged, by design — the parsing doors refuse the key itself, and `os lint` reports no refused shape.
  
  `@objectstack/metadata-core`: `detectUnboundFormViewPredicateRoots` reads `visibleWhen` only. Its caller scans an artifact after `applyArtifactForwardConversions`, which renames a legacy `visibleOn` first.
  
  Not part of it: `normalizeVisibleWhen` and `VISIBILITY_ALIAS_KEYS` stay exported (no schema here calls them any more); objectui's renderer reads of the old keys leave on the objectui side.
  
  ⚠️ **The out-of-repo consumer population is NOT MEASURED.** `@objectstack/spec` is published, so this is breaking for consumers no telemetry was consulted for.
  
  <!-- adr-0087: registered ui-visibility-alias-keys-retired -->
- 8776119: **Shipped in 18.0.0-next.2**, whose CHANGELOG missed this entry (#23818); listed here one prerelease late.
  
  feat(spec): `referenceDeletedWhen` beside `referenceVia` marks a polymorphic pointer's target as platform-deleted
  
  Clause-②: yes
  
  `FieldSchema` gains one optional key beside `referenceVia`: `referenceDeletedWhen: { field, value }`. On rows where the sibling `select` field `field` holds the option `value`, the record the pointer names was deleted by the platform's own assertion, and a renderer draws a tombstone from that option's own label instead of a link. Example: `record_id: Field.text({ referenceVia: 'object_name', referenceDeletedWhen: { field: 'cancel_reason', value: 'record_deleted' } })`.
  
  Any other shape is refused at parse, naming the field and the option:
  
  - the key on a field that declares no `referenceVia` (`FieldSchema`), or an unknown key inside it;
  - a `field` that is the declaring field itself, is not declared on the object, is not a `select`, is a `multiple: true` select, or declares no inline `options` (a `picklist`-backed select); a `value` that is not one of the sibling's option values (`ObjectSchema`, at every door: `ObjectSchema.create()`, `defineStack`, raw `.parse()` and the metadata save door).
  
  Nothing that parsed before is refused: the key is new. Its liveness row is `planned` until the renderer that reads it ships.
  
  The other packages classify the new key where every field key is classified:
  
  - **`@objectstack/metadata-core`.** `FIELD_REFERENCE_POSITIONS` deletes a served field's `referenceDeletedWhen` when its `field` names a field the caller cannot read (field-level security); `value` is an option value and never a field name.
  - **`@objectstack/driver-sql`.** `FIELD_KEY_STORAGE_CLASS` classifies it `presentation`: no DDL reads it.
  - **`@objectstack/platform-objects`.** The field form's new `referenceDeletedWhen` row carries its labels and help text in zh-CN, ja-JP and es-ES.
- 30ce56e: Clause-②: no
  
  Setup pages describe their records in plain admin sentences. Business Units now reads "Your
  company structure — divisions, departments, regions and offices — used to scope data and
  reports.", Notification Events "Every notification the platform sent, one row per event.",
  Notification Preferences "Which topics and channels each user receives; admins set the
  defaults.", Notification Templates "The subject and body each notification topic sends, per
  channel and language." and HTTP Deliveries "Outgoing HTTP calls made by webhooks and flows, one
  row per call, with its delivery status." Field help on Users, Organizations, Invitations and SSO
  Providers, and the metadata-storage and notification-delivery object descriptions, no longer
  carry design-record numbers; those references stay in the code comments. The zh-CN, ja-JP and
  es-ES translations follow. Wording only: no field, permission or behaviour changes.
- df2c551: fix(metadata-core): the package installs on npm 10 again, and into projects that use vitest 5, because it no longer declares an optional `vitest` peer
  
  Clause-②: no
  
  On npm 10, the npm that Node 22 bundles, `npm install @objectstack/metadata-core` exited 1 with `Cannot read properties of null (reading 'edgesOut')`. So did installing a package that depends on it, such as `@objectstack/objectql`. The cause was this package's optional peer `vitest: ^4.0.0`. It led npm 10 to vitest 4.1.12, whose own peer declarations contradict each other, and npm 10's resolver crashes on that. The same peer also made npm refuse (`ERESOLVE`) to install the package into a project that already uses vitest 5.
  
  The package's main entry never imports `vitest`. Only the test-only `@objectstack/metadata-core/testing` entry does, so the peer is removed. Nothing the package exports changes.
  
  If you import `@objectstack/metadata-core/testing`, list `vitest` in your own `devDependencies`, as that entry's documentation already says. This package runs that suite on vitest 4. In a pnpm workspace with hoisting turned off (`hoist=false`), that entry can no longer find `vitest` from inside a workspace package. Declare the peer back in your `pnpm-workspace.yaml`:
  
  ```yaml
  packageExtensions:
    '@objectstack/metadata-core':
      peerDependencies:
        vitest: '*'
  ```
  
  `@objectstack/plugin-auth` still fails the same way on npm 10, because its `better-auth` dependency declares its own optional `vitest` peer. Install it with npm 11, or add `"overrides": { "vitest": "~4.0.0" }` to your project's `package.json`.
- adad73f: feat(spec)!: a select option declares its lifecycle `kind` (`open` / `won` / `lost`), and every option of an object's `stageField` must declare it
  
  Clause-②: yes (narrowing)
  
  `SelectOptionSchema` gains one optional key, `kind`, a closed vocabulary of three lifecycle categories that means the same on every object: `open` (a step on the way), `won` (the successful end: a deal's Closed Won, a lead's Converted, a task's Done, a case's Resolved) and `lost` (the unsuccessful end: Closed Lost, Unqualified, Cancelled). It is the spelling `record:path` `stages[].terminal` already takes, so the data layer and the page say one thing one way. Example: `{ label: 'Closed Lost', value: 'closed_lost', kind: 'lost' }`. The exported type `SelectOptionKind` names the three values.
  
  - On a plain single-value `select` / `radio` the key is optional, and an absent kind reads as `open`. Nothing is written in at parse: an option without `kind` parses without it.
  - On any other field's options (`multiselect`, `checkboxes`, `tags`, a `multiple: true` select, a lookup's static options) `FieldSchema` refuses it at `options.<i>.kind`: a lifecycle is one value per record.
  - A shared `picklist`'s options accept it (the same option shape). A form view's option list does not (`FormSelectOptionSchema`): it is refused there as an unknown key whose message points at the object field's own option.
  
  **BREAKING (authoring):** when an object's `stageField` names a field, every option of that field must declare `kind`. `ObjectSchema` refuses the object otherwise, at every door that parses one (`ObjectSchema.create()`, `defineStack`, `os validate`, `os build`, the metadata save door), with one issue per option at `fields.<field>.options.<i>.kind` naming the field and the option. There is no default under `stageField`. Also refused, at `stageField`: a stage field that takes its options from a `picklist` (the object cannot see them to check), and a stage field carrying options that holds no single option code per record (`multiselect`, a `multiple: true` select). Unchanged: `stageField: false`, a `stageField` naming no declared field, and one naming a field with no options.
  
  Migration: add `kind` to each option of the stage field, marking each terminal state `won` or `lost` and every other state `open`:
  
  - `status: Field.select({ options: [{ label: 'New', value: 'new' }, { label: 'Converted', value: 'converted' }, { label: 'Unqualified', value: 'unqualified' }] })` with `stageField: 'status'` → the same options with `kind: 'open'`, `kind: 'won'` and `kind: 'lost'`.
  - A picklist-backed stage field → declare its options inline on the field.
  - An object with no linear lifecycle → `stageField: false`.
  
  No conversion makes this edit, because which option ends a record's life successfully is the author's to say. `os migrate meta` lists the D3 entry `stage-field-option-kind-required` with the prescription.
  
  The Studio object designer's options repeater offers `kind`; the field form's options repeater lists it.
  
  The other packages follow the new key:
  
  - **`@objectstack/platform-objects`.** The metadata-form translation bundles (`./metadata-translations`) carry the options repeater's new `kind` row, with its label and help text in zh-CN, ja-JP and es-ES.
  - **`@objectstack/metadata-core`.** The published contract fixture `FLS_CONTRACT_OBJECT` (`@objectstack/metadata-core/testing`) names `salary_grade` as its `stageField`, so its two options now declare `kind: 'open'`, and the fixture meets the stage-field rule: `ObjectSchema` raises no issue at `stageField` or under `fields.salary_grade.options`. The fixture is not otherwise a spec-valid object (its `script` actions carry no `body` or `target`), and this change leaves that as it was.
  
  <!-- adr-0087: registered stage-field-option-kind-required -->
- 077b75f: fix(metadata-core): the protocol handshake reads an `engines.protocol` `||` union, so `'^17.7.0 || ^18.0.0'` loads on protocol 18 instead of being refused as incompatible
  
  Clause-②: no
  
  - **What was wrong.** `rangeAdmitsMajor` had no branch for `||`. A union reached the caret branch and was read as a caret on its first alternative, so `'^17.7.0 || ^18.0.0'` answered `OS_PROTOCOL_INCOMPATIBLE` on protocol 18. Every door that runs the ADR-0087 D1 handshake refused it: `sys_packages` boot rehydration, the marketplace install-local POST and rehydrate, and `protocol.installPackage`.
  - **What it does now.** A union admits a major when any alternative admits it. When none does and any alternative is unrecognized (an empty one included, `'^17 ||'`), the union answers `unparsed-range`: the package loads with the existing `[protocol]` warning and is never refused. A union whose every alternative refuses is refused as before. Each alternative is read with the unchanged single-range grammar (caret, tilde, hyphen, comparators, `x`, `*`), so a range without `||` reads exactly as it did.
  - **The refusal's `targetMajor`.** For a refused union it is the lowest alternative's major, whatever order the alternatives are written in, so `'^17 || ^16'` and `'^16 || ^17'` both name `objectstack migrate meta --from 16`. It used to read the first alternative.
  - **The artifact forward-conversion floor.** `parseRangeFloor` reads a union's floor as its lowest alternative's (`'^18.0.0 || ^17.1.0'` → `17.1.0`, as for `'^17.1.0 || ^18.0.0'`), and `null` when an alternative is unreadable. It used to read the first alternative, so a union written high-first opened a narrower conversion window than the same range written low-first.
- 31e7d0b: feat(spec): an object can declare its default row scope, `defaultRowScope`, the row-level security policy shape without `object`
  
  Clause-②: yes (widening)
  
  `ObjectSchema` gains one optional key, `defaultRowScope`: one row-level security policy, written like a permission set's `rowLevelSecurity` entry without `object`, which the declaring object implies. The shape is exported as `DefaultRowScopeSchema` from `@objectstack/spec/security` (types `DefaultRowScope` and `DefaultRowScopeParsed`).
  
  - **What it parses.** Every member of `RowLevelSecurityPolicySchema` except `object`, the same member schemas: `name`, `label`, `description`, `operation`, `using`, `check`, `positions` and `enabled` (default `true`). The policy's two rules hold as written: at least one of `using` / `check`, and no `check` on a `select` or `delete` policy.
  - **What it refuses.** `object` is refused by name, with a prescription to delete it: the target is implied. Any other unknown key is refused too, the policy's retired `priority` and `tags` included.
  - **What it does.** The security plugin's row-policy collection (`collectRLSPolicies`), the one step every read, write and explain passes through, applies the key: when the permission sets the caller holds carry no row policy for the object and the operation (a `'*'` policy counts; one switched off, outside the caller's positions, or for another operation does not), the object's default is used in their place and judged like a held policy. A policy an authored set carries for the object is used as authored, with the default not added to it; a principal whose superuser bypass skips row policies is unaffected; an object without the key keeps its behaviour. A `using` the row-filter compiler cannot lower makes the reads it governs return no rows, with one server warning. The platform's identity objects are to declare it for their own tables in a separate change. See the `@objectstack/plugin-security` entry in this release for the reader.
  - **`composeStacks` with `objectConflict: 'merge'`** now refuses two stacks that declare a different `defaultRowScope` on the same object, the way it refuses every other fixed-shape config object (`access`, `enable`, `publicSharing`, …). The refusal message's list of those objects names `defaultRowScope` too. Nothing composed before is affected, because no stack declared the key.
  - **`@objectstack/metadata-core`: the field-level-security projection classifies the new key.** When an object document is served to a caller who cannot read some of its fields, `defaultRowScope` is treated like a validation rule: the whole policy is dropped from the served document when its `using`, `check` or prose names a field that caller cannot read, and served unchanged otherwise. No behaviour moves until an object declares the key, and no object declares it yet.
  - Additive: every object that parsed before still parses, and its parsed output is unchanged.
- ef1fcb2: A declared index states its uniqueness scope: bare `unique: true` on `indexes[]` is refused (protocol 18, ADR-0120 D1/D7), stored metadata converts it to `unique: 'global'` with zero drift, and `VISIBILITY_STRICT_OPTIONS` leaves `@objectstack/spec`'s public surface.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered declared-index-bare-unique-true-retired, visibility-strict-options-unexported -->
  
  **BREAKING**: an accept-set narrowing on a published authoring surface and one export removal, shipped as `minor` under the launch-window convention for accept-set narrowings (Changesets pre mode is not in on `main`).
  
  **Why.** On a declared index, bare `unique: true` was the one `unique` spelling whose scope was positional. It built the index over exactly `fields`, one holder across the whole installation, while reading like "unique per organization" to an author who knew the field-level meaning. 17.x warned (lint `unique/unscoped-declared-index`). Protocol 18 refuses it, so the scope is always stated.
  
  **What is refused.** A declared index (`objects[].indexes[]`, `objectExtensions[].indexes[]`) whose `unique` is bare `true`. The refusal names both replacements, and says which one keeps the index bare `true` built. It is raised by:
  
  - the schema (`IndexSchema.unique`, now `false | 'global' | 'organization'`), at every door that parses: `ObjectSchema.create()` and `ObjectSchema.parse()`, `defineStack`, `os validate`, `os build`, and the runtime save door (`422 INVALID_METADATA`). `tsc` refuses it too, because the input type no longer admits `true`;
  - lint `unique/unscoped-declared-index`, now an `error` and a gating rule on all three commands. It is what refuses the spelling under `os lint`, which never parses.
  
  **What converts.** The protocol-18 ADR-0087 conversion `declared-index-unique-scope` rewrites a declared index's bare `true` to `'global'` on every data-at-rest seam: stored `sys_metadata` rows (`applyConversionsToStoredItem`), built artifacts inside their declared-floor window, and `os migrate meta --from 17`. `'global'` is exactly the index bare `true` built, so the physical index is byte-identical and the drift plan is empty. It is retired from the authoring funnel, so a live author is refused and taught instead of converted silently.
  
  **What stays accepted.** Field-level `unique: true` still means one holder per organization and stays valid indefinitely. On a declared index, `unique: false` or omitted, `'global'` and `'organization'` parse exactly as before.
  
  ## FROM → TO
  
  | you wrote | write instead |
  |:--|:--|
  | `indexes: [{ fields: [...], unique: true }]` | `indexes: [{ fields: [...], unique: 'global' }]`: the same index, nothing on disk changes |
  | …the same, when you meant one holder per organization | `unique: 'organization'`: the driver prepends the NULL-safe organization key part at registration, and `os migrate plan` shows the index change |
  | `import { VISIBILITY_STRICT_OPTIONS } from '@objectstack/spec/shared'` (or the root entry) | delete the import: it was an internal option bag for the spec's own visibility-carrying schemas, and those schemas are unchanged |
  
  **The one-line fix: on every declared index, write `unique: 'global'` where you wrote `unique: true`.** Run `os migrate meta --from 17` to list the mechanical edits for existing sources; apply them by hand.
  
  **Who is affected, measured.** At `e67ba80049`, an AST census found 48 declared indexes with bare `unique: true` in 39 source files of this repository, all platform and plugin objects. Every one is respelled `'global'` in this change, and the nine-key S5 corpus is pinned to build byte-identical indexes before and after (`driver-sql`'s `sql-driver-unique-tenancy.test.ts`). `examples/**` and `apps/**` carry none. Deployed metadata and other repositories were not measured.
  
  ### The kit
  
  - **The refusal.** `IndexSchema.unique` in `data/object.zod.ts`, with its own prescription. The lint rule moved from `warning` to `error` and from advisory to gating.
  - **The conversion.** `declared-index-unique-scope` (`toMajor: 18`, retired from the load path, `retiredAfter: '17.7.0'`), with its S4/S5 fixture.
  - **The ledger.** The D3 semantic entries `declared-index-bare-unique-true-retired` (the scope each respelled index really meant is the author's call) and `visibility-strict-options-unexported`, plus a step-18 rationale fragment.
  - **The export.** `VISIBILITY_STRICT_OPTIONS` moved to the unbarrelled `shared/visibility-strict-options.ts`, beside its type `StrictObjectOptions`. `check:api-surface` counts the removal.
  - **The pins.** The "`'global'` is a synonym of `true`" driver pin retired with the bare spelling. The verbatim pin is stated in `'global'`.
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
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
- Updated dependencies [fec87e7]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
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
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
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
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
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
- Updated dependencies [584e737]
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
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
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
  - @objectstack/spec@18.0.0

## 18.0.0-next.5

### Minor Changes

- 2ec6827: feat(metadata-protocol): the draft save records `draftChanges` — which surface, actor and instant last changed each key path of a pending draft — and the strict draft read serves it
  
  Clause-②: yes (widening)
  
  - **Recorded by the draft save.** `saveMetaItem({ mode: 'draft', surface })` compares the body it writes with the body it replaces, inside the write's own transaction: the draft row, else (the draft's first save) the active row its publish would replace, else nothing, which records `[]`, the whole body. A path is the object keys from the body root to the deepest changed key; an array is one leaf, with no index. Each changed path is stamped `{ by: surface ?? 'api', actor, at }`, where `actor` is the value the save's history event carries (or `null`) and `at` is the write's instant as `toISOString()`.
  - **Kept until publish or discard.** No two entries share a path: a save replaces every entry at or under each path it changes, so the longest prefix answers for a key. A save that changes no key path leaves the entries as they were. Publish and discard delete the draft row, and the entries with it, so the next draft starts clean. A `migrate-stored` rewrite and an active save record nothing.
  - **Served on the strict draft read only.** `getMetaItem({ state: 'draft' })` answering a stored draft row carries `draftChanges` beside `item`. It is absent on the active read, the cached branch, the `?preview=draft` read, and a draft row whose saves recorded none (one saved before this release) — never `[]`.
  - **Stored on the row.** `sys_metadata` gains a nullable `draft_changes` column (`@objectstack/metadata-core`'s `SysMetadataObject`), never inside the stored body. Schema sync adds it to an existing table on boot with no manual step (measured on SQLite and the memory driver).
  - **Translated labels.** `@objectstack/platform-objects`' translation bundles carry the new column's label and help text in every shipped locale.
  - **An unknown `surface` is refused.** In-process, a value outside `copilot | studio | api` is refused `400 INVALID_REQUEST` before anything is written.

### Patch Changes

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

## 18.0.0-next.4

### Patch Changes

- 31e7d0b: feat(spec): an object can declare its default row scope, `defaultRowScope`, the row-level security policy shape without `object`
  
  Clause-②: yes (widening)
  
  `ObjectSchema` gains one optional key, `defaultRowScope`: one row-level security policy, written like a permission set's `rowLevelSecurity` entry without `object`, which the declaring object implies. The shape is exported as `DefaultRowScopeSchema` from `@objectstack/spec/security` (types `DefaultRowScope` and `DefaultRowScopeParsed`).
  
  - **What it parses.** Every member of `RowLevelSecurityPolicySchema` except `object`, the same member schemas: `name`, `label`, `description`, `operation`, `using`, `check`, `positions` and `enabled` (default `true`). The policy's two rules hold as written: at least one of `using` / `check`, and no `check` on a `select` or `delete` policy.
  - **What it refuses.** `object` is refused by name, with a prescription to delete it: the target is implied. Any other unknown key is refused too, the policy's retired `priority` and `tags` included.
  - **What it does today: nothing.** No server reads the key in this release, so declaring it filters no rows. The describe states the contract the security plugin's row-policy collection is to meet once it reads the key: the default is to apply when no permission set the caller holds carries a row policy for the object; a policy an authored set carries is to be used as authored; a superuser-bypass principal is to be unaffected; an object without the key keeps its behaviour. No object declares the key yet; the platform's identity objects are to declare it for their own tables. Authoring the key raises the liveness lint's `liveness-planned-property` warning until then. Restrict rows with a permission set's `rowLevelSecurity` policy in the meantime.
  - **`composeStacks` with `objectConflict: 'merge'`** now refuses two stacks that declare a different `defaultRowScope` on the same object, the way it refuses every other fixed-shape config object (`access`, `enable`, `publicSharing`, …). The refusal message's list of those objects names `defaultRowScope` too. Nothing composed before is affected, because no stack declared the key.
  - **`@objectstack/metadata-core`: the field-level-security projection classifies the new key.** When an object document is served to a caller who cannot read some of its fields, `defaultRowScope` is treated like a validation rule: the whole policy is dropped from the served document when its `using`, `check` or prose names a field that caller cannot read, and served unchanged otherwise. No behaviour moves until an object declares the key, and no object declares it yet.
  - Additive: every object that parsed before still parses, and its parsed output is unchanged.
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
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
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/spec@18.0.0-next.4

## 18.0.0-next.3

### Minor Changes

- d050a8f: fix(spec,objectql)!: an installed or stored page carrying a declaration spec 18 retires converts at load instead of stopping the kernel build — `isDefault` off a bound record page is deleted and `template: 'full-width'` re-spelled `default`, each with a named notice; the authoring, save and publish doors keep refusing
  
  Clause-②: yes (widening)
  
  **What changes.** Protocol 18 refused `isDefault: true` on a page that is not a record page bound to an object, and closed the page `template` set (retiring `full-width`), at every door — the page parse (`definePage`, `defineStack`, so `os validate` / `os build`, and the metadata save door) and the kernel's package registration (`SchemaRegistry.installPackage` / `registerItem`, `MisplacedDefaultPageError`). The registration refusal also fired when a kernel was built from a package that was installed BEFORE the retirement: every hosted environment holding such a package failed its kernel build, with no remedy short of upgrading the package in each one. Data at rest now converts, and only data at rest:
  
  | Door | Before | Now |
  | :--- | :--- | :--- |
  | `definePage` / `defineStack` (`os validate`, `os build`), the metadata save door, package publish | refused at `isDefault` / `template` | **unchanged** — refused with the same sentence |
  | a `sys_metadata` page row read back | served with `_diagnostics.valid: false` | converted on read: the flag deleted, `full-width` → `default`, `OS_METADATA_CONVERTED` notice |
  | a compiled artifact inside the window its `engines.protocol` opens | the artifact door refused the artifact | converted before the strict parse, as every retired entry is |
  | a package body registered through `manifest.register` / `ObjectQL.registerApp` that declares `engines.protocol` (an installed package, a marketplace install) | `MisplacedDefaultPageError`, kernel build stopped | converted before anything registers, with one `warn` per (package, conversion) naming the conversion id and the first site; the body is left unchanged on disk |
  | the same body with NO declared range (a manifest a plugin builds in code), or declaring a floor newer than every retirement | refused | **unchanged** — refused |
  
  **The two ADR-0087 D2 entries**, both `retiredFromLoadPath` from the day they land (the authoring funnel never replays them):
  
  - `page-is-default-off-record-page-removed` (`page.isDefault`): deletes `isDefault: true` from exactly the pages `misplacedDefaultPageRefusal` refuses — a `home`, `app`, `utility` or `list` page, or a record page with no `object`. Lossless: nothing read the flag there (an app opens on its first navigation item). A default record page bound to an object keeps its flag.
  - `page-template-full-width-to-default` (`page.template`): `'full-width'` → `'default'`. Lossless: the console drew both names with one template component. An unregistered template name (`centered`, `two-column`) and a region the template does not place have no lossless rewrite and are NOT converted — they stay with the parse, and the D3 entries `page-is-default-off-record-page-refused` / `page-template-closed-region-unplaced-refused` name the hand edits.
  
  **`@objectstack/objectql`** — `ObjectQL.registerApp` (and the `manifest` service, for an artifact carrying `packages[]`) replays the versioned forward conversion (`applyArtifactForwardConversions`, `@objectstack/metadata-core`) over a package body that declares its protocol range, before `installPackage`; the converted copy is what the package record and every registered item carry. Public: `ObjectQL.convertPackageBodyForward(body)`.
  
  **`@objectstack/metadata-core`** — `applyArtifactForwardConversions` reads the declared range off a FLAT package body (the manifest half beside its collections, no `manifest` key) when the definition carries no `manifest`; a definition with a `manifest` object is read there, as before.
  
  Migration: none for authors — the authoring doors refuse exactly what they refused. An installed package converts again at every registration until it is rebuilt (`os build`) and re-published with tooling from a release that ships the retirement; the boot log's warn names the conversion and the site.
  
  <!-- adr-0087: registered page-is-default-off-record-page-removed, page-template-full-width-to-default -->

### Patch Changes

- 105902f: feat(spec)!: retire the view form's `visibleOn` and the page component's `visibility` as keys; their ADR-0089 renames leave the load path
  
  Clause-②: yes (narrowing)
  
  **BREAKING (authoring):** ADR-0089 made `visibleWhen` the one conditional-visibility key, and through 17 the old spellings were declared `[DEPRECATED]` keys that the parse folded onto `visibleWhen` without a word: `visibleOn` on a form view's fields and sections, and `visibility` on a page component. At 18 all three positions carry a `retiredKey()` tombstone naming `visibleWhen`, the parse-time fold is gone, and the two ADR-0087 D2 conversions `view-visibleOn-to-visibleWhen` and `page-component-visibility-to-visibleWhen` (protocol 15) are retired from the load path (`retiredAfter: '17.7.0'`).
  
  ## FROM → TO
  
  | you wrote (17.7 and earlier) | write instead |
  | --- | --- |
  | `visibleOn: "…"` on a form field (`view.form.sections[].fields[]`) | `visibleWhen: "…"` |
  | `visibleOn: "…"` on a form section (`view.form.sections[]`) | `visibleWhen: "…"` |
  | `visibility: "…"` on a page component (`page.components[]`, slots and nested containers included) | `visibleWhen: "…"` |
  
  **The one-line fix:** rename the key to `visibleWhen`; the CEL predicate is unchanged. Where a node wrote both keys, `visibleWhen` was the one in effect: delete the old key.
  
  **What an author who still writes it sees.** `tsc` fails at a typed authoring site (`FormFieldInput`, `FormSection`, `PageComponent` type the key as retired), and the parse refuses it by name at its own path — `defineStack` throws `STACK_SCHEMA_INVALID` (422), `os validate` / `os build` print the issue, and the metadata save door answers 422:
  
  > `page.components[].visibility` was removed in @objectstack/spec 18 (ADR-0089 D2) — it was the page component's deprecated spelling of the conditional-visibility predicate, which the parse folded into `visibleWhen` until this release. Use `visibleWhen`. Rename the key; the value (a CEL predicate) is unchanged. Where a component writes both, `visibleWhen` is the one that was in effect: delete `visibility`.
  
  **No tool makes the rename.** Both conversions belong to protocol 15, below the migration floor, so `os migrate meta --from 17` applies no edit for either key and `--write` writes none: it prints each written key among the refusals the migrated stack still has, and lists the D3 entry `ui-visibility-alias-keys-retired` as the hand edit.
  
  **Stored metadata needs no edit.** Stored-row rehydration and the artifact-ingestion door inside its window still replay both conversions, so a `sys_metadata` view or page row written with the old key keeps loading with `visibleWhen`. A script that saves a view or page through the metadata API with the old key is refused and needs the same rename.
  
  ## The retirement kit
  
  - **Tombstones** on `FormFieldSchema`, `FormSectionSchema` and `PageComponentSchema`; `RETIRED_KEYS_BY_MAJOR[18]`: `ui/FormField:visibleOn`, `ui/FormSection:visibleOn`, `ui/PageComponent:visibility`; the authorable-surface rows read `[RETIRED]`.
  - **The fold is gone.** The three shapes are plain closed objects again (no `.transform` pipe): a section's group-reference rule no longer lists `visibleOn` (the tombstone answers it first), and a slotted page node's `type` refusal now arrives at its own path instead of nested in an `invalid_union`.
  - **The D3 entry `ui-visibility-alias-keys-retired`**, one for both keys.
  - **No deprecation window**, per the project's startup-stage posture.
  
  `@objectstack/lint`: the visibility-predicate rules (`visibility-root-mislayered`, `visibility-bare-identifier`, `visibility-predicate-syntax`) and the predicate-path rules read `visibleWhen` only. `os validate`, `os build`, `os verify`, `defineStack` and the metadata save door parse first and refuse either retired key by name, so a body they judge cannot carry one. `os lint` is the one door that hands these rules an unparsed stack: there a predicate written under a retired key is not judged, by design — the parsing doors refuse the key itself, and `os lint` reports no refused shape.
  
  `@objectstack/metadata-core`: `detectUnboundFormViewPredicateRoots` reads `visibleWhen` only. Its caller scans an artifact after `applyArtifactForwardConversions`, which renames a legacy `visibleOn` first.
  
  Not part of it: `normalizeVisibleWhen` and `VISIBILITY_ALIAS_KEYS` stay exported (no schema here calls them any more); objectui's renderer reads of the old keys leave on the objectui side.
  
  ⚠️ **The out-of-repo consumer population is NOT MEASURED.** `@objectstack/spec` is published, so this is breaking for consumers no telemetry was consulted for.
  
  <!-- adr-0087: registered ui-visibility-alias-keys-retired -->
- 8776119: **Shipped in 18.0.0-next.2**, whose CHANGELOG missed this entry (#23818); listed here one prerelease late.
  
  feat(spec): `referenceDeletedWhen` beside `referenceVia` marks a polymorphic pointer's target as platform-deleted
  
  Clause-②: yes
  
  `FieldSchema` gains one optional key beside `referenceVia`: `referenceDeletedWhen: { field, value }`. On rows where the sibling `select` field `field` holds the option `value`, the record the pointer names was deleted by the platform's own assertion, and a renderer draws a tombstone from that option's own label instead of a link. Example: `record_id: Field.text({ referenceVia: 'object_name', referenceDeletedWhen: { field: 'cancel_reason', value: 'record_deleted' } })`.
  
  Any other shape is refused at parse, naming the field and the option:
  
  - the key on a field that declares no `referenceVia` (`FieldSchema`), or an unknown key inside it;
  - a `field` that is the declaring field itself, is not declared on the object, is not a `select`, is a `multiple: true` select, or declares no inline `options` (a `picklist`-backed select); a `value` that is not one of the sibling's option values (`ObjectSchema`, at every door: `ObjectSchema.create()`, `defineStack`, raw `.parse()` and the metadata save door).
  
  Nothing that parsed before is refused: the key is new. Its liveness row is `planned` until the renderer that reads it ships.
  
  The other packages classify the new key where every field key is classified:
  
  - **`@objectstack/metadata-core`.** `FIELD_REFERENCE_POSITIONS` deletes a served field's `referenceDeletedWhen` when its `field` names a field the caller cannot read (field-level security); `value` is an option value and never a field name.
  - **`@objectstack/driver-sql`.** `FIELD_KEY_STORAGE_CLASS` classifies it `presentation`: no DDL reads it.
  - **`@objectstack/platform-objects`.** The field form's new `referenceDeletedWhen` row carries its labels and help text in zh-CN, ja-JP and es-ES.
- 30ce56e: Clause-②: no
  
  Setup pages describe their records in plain admin sentences. Business Units now reads "Your
  company structure — divisions, departments, regions and offices — used to scope data and
  reports.", Notification Events "Every notification the platform sent, one row per event.",
  Notification Preferences "Which topics and channels each user receives; admins set the
  defaults.", Notification Templates "The subject and body each notification topic sends, per
  channel and language." and HTTP Deliveries "Outgoing HTTP calls made by webhooks and flows, one
  row per call, with its delivery status." Field help on Users, Organizations, Invitations and SSO
  Providers, and the metadata-storage and notification-delivery object descriptions, no longer
  carry design-record numbers; those references stay in the code comments. The zh-CN, ja-JP and
  es-ES translations follow. Wording only: no field, permission or behaviour changes.
- df2c551: fix(metadata-core): the package installs on npm 10 again, and into projects that use vitest 5, because it no longer declares an optional `vitest` peer
  
  Clause-②: no
  
  On npm 10, the npm that Node 22 bundles, `npm install @objectstack/metadata-core` exited 1 with `Cannot read properties of null (reading 'edgesOut')`. So did installing a package that depends on it, such as `@objectstack/objectql`. The cause was this package's optional peer `vitest: ^4.0.0`. It led npm 10 to vitest 4.1.12, whose own peer declarations contradict each other, and npm 10's resolver crashes on that. The same peer also made npm refuse (`ERESOLVE`) to install the package into a project that already uses vitest 5.
  
  The package's main entry never imports `vitest`. Only the test-only `@objectstack/metadata-core/testing` entry does, so the peer is removed. Nothing the package exports changes.
  
  If you import `@objectstack/metadata-core/testing`, list `vitest` in your own `devDependencies`, as that entry's documentation already says. This package runs that suite on vitest 4. In a pnpm workspace with hoisting turned off (`hoist=false`), that entry can no longer find `vitest` from inside a workspace package. Declare the peer back in your `pnpm-workspace.yaml`:
  
  ```yaml
  packageExtensions:
    '@objectstack/metadata-core':
      peerDependencies:
        vitest: '*'
  ```
  
  `@objectstack/plugin-auth` still fails the same way on npm 10, because its `better-auth` dependency declares its own optional `vitest` peer. Install it with npm 11, or add `"overrides": { "vitest": "~4.0.0" }` to your project's `package.json`.
- adad73f: feat(spec)!: a select option declares its lifecycle `kind` (`open` / `won` / `lost`), and every option of an object's `stageField` must declare it
  
  Clause-②: yes (narrowing)
  
  `SelectOptionSchema` gains one optional key, `kind`, a closed vocabulary of three lifecycle categories that means the same on every object: `open` (a step on the way), `won` (the successful end: a deal's Closed Won, a lead's Converted, a task's Done, a case's Resolved) and `lost` (the unsuccessful end: Closed Lost, Unqualified, Cancelled). It is the spelling `record:path` `stages[].terminal` already takes, so the data layer and the page say one thing one way. Example: `{ label: 'Closed Lost', value: 'closed_lost', kind: 'lost' }`. The exported type `SelectOptionKind` names the three values.
  
  - On a plain single-value `select` / `radio` the key is optional, and an absent kind reads as `open`. Nothing is written in at parse: an option without `kind` parses without it.
  - On any other field's options (`multiselect`, `checkboxes`, `tags`, a `multiple: true` select, a lookup's static options) `FieldSchema` refuses it at `options.<i>.kind`: a lifecycle is one value per record.
  - A shared `picklist`'s options accept it (the same option shape). A form view's option list does not (`FormSelectOptionSchema`): it is refused there as an unknown key whose message points at the object field's own option.
  
  **BREAKING (authoring):** when an object's `stageField` names a field, every option of that field must declare `kind`. `ObjectSchema` refuses the object otherwise, at every door that parses one (`ObjectSchema.create()`, `defineStack`, `os validate`, `os build`, the metadata save door), with one issue per option at `fields.<field>.options.<i>.kind` naming the field and the option. There is no default under `stageField`. Also refused, at `stageField`: a stage field that takes its options from a `picklist` (the object cannot see them to check), and a stage field carrying options that holds no single option code per record (`multiselect`, a `multiple: true` select). Unchanged: `stageField: false`, a `stageField` naming no declared field, and one naming a field with no options.
  
  Migration: add `kind` to each option of the stage field, marking each terminal state `won` or `lost` and every other state `open`:
  
  - `status: Field.select({ options: [{ label: 'New', value: 'new' }, { label: 'Converted', value: 'converted' }, { label: 'Unqualified', value: 'unqualified' }] })` with `stageField: 'status'` → the same options with `kind: 'open'`, `kind: 'won'` and `kind: 'lost'`.
  - A picklist-backed stage field → declare its options inline on the field.
  - An object with no linear lifecycle → `stageField: false`.
  
  No conversion makes this edit, because which option ends a record's life successfully is the author's to say. `os migrate meta` lists the D3 entry `stage-field-option-kind-required` with the prescription.
  
  The Studio object designer's options repeater offers `kind`; the field form's options repeater lists it.
  
  The other packages follow the new key:
  
  - **`@objectstack/platform-objects`.** The metadata-form translation bundles (`./metadata-translations`) carry the options repeater's new `kind` row, with its label and help text in zh-CN, ja-JP and es-ES.
  - **`@objectstack/metadata-core`.** The published contract fixture `FLS_CONTRACT_OBJECT` (`@objectstack/metadata-core/testing`) names `salary_grade` as its `stageField`, so its two options now declare `kind: 'open'`, and the fixture meets the stage-field rule: `ObjectSchema` raises no issue at `stageField` or under `fields.salary_grade.options`. The fixture is not otherwise a spec-valid object (its `script` actions carry no `body` or `target`), and this change leaves that as it was.
  
  <!-- adr-0087: registered stage-field-option-kind-required -->
- 077b75f: fix(metadata-core): the protocol handshake reads an `engines.protocol` `||` union, so `'^17.7.0 || ^18.0.0'` loads on protocol 18 instead of being refused as incompatible
  
  Clause-②: no
  
  - **What was wrong.** `rangeAdmitsMajor` had no branch for `||`. A union reached the caret branch and was read as a caret on its first alternative, so `'^17.7.0 || ^18.0.0'` answered `OS_PROTOCOL_INCOMPATIBLE` on protocol 18. Every door that runs the ADR-0087 D1 handshake refused it: `sys_packages` boot rehydration, the marketplace install-local POST and rehydrate, and `protocol.installPackage`.
  - **What it does now.** A union admits a major when any alternative admits it. When none does and any alternative is unrecognized (an empty one included, `'^17 ||'`), the union answers `unparsed-range`: the package loads with the existing `[protocol]` warning and is never refused. A union whose every alternative refuses is refused as before. Each alternative is read with the unchanged single-range grammar (caret, tilde, hyphen, comparators, `x`, `*`), so a range without `||` reads exactly as it did.
  - **The refusal's `targetMajor`.** For a refused union it is the lowest alternative's major, whatever order the alternatives are written in, so `'^17 || ^16'` and `'^16 || ^17'` both name `objectstack migrate meta --from 16`. It used to read the first alternative.
  - **The artifact forward-conversion floor.** `parseRangeFloor` reads a union's floor as its lowest alternative's (`'^18.0.0 || ^17.1.0'` → `17.1.0`, as for `'^17.1.0 || ^18.0.0'`), and `null` when an alternative is unreadable. It used to read the first alternative, so a union written high-first opened a narrower conversion window than the same range written low-first.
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
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- dd29bbe: feat(metadata-core,metadata-protocol)!: the `sys_metadata` family declares no organization column — `sys_metadata`, `sys_metadata_audit`, `sys_metadata_commit` and `sys_metadata_history` (ADR-0131 D6/D7)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered sys-metadata-organization-column-retired, sys-metadata-audit-organization-column-retired, sys-metadata-commit-organization-column-retired, sys-metadata-history-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  Metadata is the environment's (ADR-0131 D6). The four tables of the metadata family no longer declare `organization_id`, and each sets `systemFields.tenant: false`, so the engine injects none back. The engine refuses an undeclared field, so nothing reads or writes the column any more.
  
  FROM → TO:
  
  - An authored filter, list-view column, report grouping, formula or seed key naming `organization_id` on one of the four tables → delete it; no organization owns a row. The field resolver answers it as an unknown field.
  - `new SysMetadataRepository({ engine, organizationId, orgLabel })` → `new SysMetadataRepository({ engine, orgLabel })`. The `organizationId` option is gone: every repository reads and writes the environment's rows.
  - `DatabaseLoader`'s `organizationId` option (and so `MetadataManager.setDatabaseDriver` / `setDataEngine`'s `organizationId` argument) → accepted and ignored, like `environmentId`: no write stamps it and no read filters on it. Drop the argument.
  - `@objectstack/spec`: the published `ApiError.code` / `ErrorCode` enum widens by `LEGACY_ORGANIZATION_ROWS_UNREADABLE`, registered under `@objectstack/metadata-core`.
  - `isLegacyOrganizationRow(row)` (`@objectstack/metadata-core`) → `readLegacyOrganizationRows(driver, table?)`. The row-value test read a key the engine no longer returns, so it is removed. The new read answers from the physical column, through the table's driver (`engine.getDriverForObject`): id → organization, empty on a migrated or fresh database. A seam that cannot answer is refused (`LegacyOrganizationRowsUnreadable`), never read as "none".
  - An existing database → run `os migrate organization-ownership` (review its plan), then `os migrate organization-ownership --apply --plan-file FILE` with that plan file. The ceremony promotes or reports the legacy organization rows, then drops the physical column. Until it has run, the v18 runtime refuses to start against the database.
  
  The indexes are re-keyed with the column:
  
  - The overlay unique key is (`type`, `name`, `package_id`, `bundle_member`): the declared `idx_sys_metadata_overlay_active` and the runtime partial indexes of the same names. Removing the organization TIGHTENS uniqueness. On a database the ceremony has not cleared, two legacy organizations' rows, or an organization's row and the environment's, can share a key. There the runtime index migration keeps the previous index and names the duplicates (ADR-0120 D4); it never drops a row. `os migrate duplicates` and the boot report group by the same key.
  - `sys_metadata_history` is unique on (`event_seq`) and on (`type`, `name`, `version`). Its other indexes, and those of `sys_metadata_audit` and `sys_metadata_commit`, lose their organization prefix.
  - `idx_sys_metadata_org_type` is gone.
  
  What else changes:
  
  - The boot line `[metadata_org_scoped_unserved]` is gone with the column it read. A database still holding legacy organization rows is refused at boot instead, until the ceremony has run.
  - The package uninstall no longer removes a legacy organization's row of the package's name: no row carries an organization.
  - Who reads the family through the generic data door (`/data/sys_metadata_*`), before → after:
    - `sys_metadata_audit`, `sys_metadata_history`, `sys_metadata_commit`, **under a wall** (`isolated` / `group`): before, the tenant wall filtered each caller to its own organization's rows, and an `organization_admin` read its organization's. With the column gone the wall has nothing to filter on, so without a gate that admin would read every organization's trail, history bodies and commit ranges. After: each requires `studio.access` (`requiredPermissions`, the #22107 precedent). The capability is platform-scoped, so an `organization_admin` holding it by role does not exist, and that admin is refused.
    - The same three, **under `single`**: before, any caller whose grant covered the table (a read wildcard) read it. After: `studio.access` is required there too. A Studio author (the platform admin among them) reads as before; a plain member is refused.
    - Every `/meta` door serving these rows admits `studio.access`: `/meta/:type/:name/history`, `/audit` and `/diff` admit `studio.access` or `manage_metadata`, and `/packages/:id/commits` admits `studio.access` alone; `setup.access` alone is refused at all four. `requiredPermissions` is an AND-gate and cannot name an any-of set, and `setup.access` is held by organization admins, so it could not be the gate. A caller holding only `manage_metadata` therefore still reads the history and audit rows through `/meta`, but not the commit rows, and none of them through the data door.
    - `sys_metadata` stays ungated, before and after: its rows are what `/meta` already serves to every organization.
  - On a database the ceremony has not migrated (which `os serve` refuses, but every `os migrate` boot opens, the ceremony's own among them), the legacy organization rows are still told apart, off the physical column:
    - every read the metadata protocol makes of the family goes through one seam that leaves them out. That covers boot hydration; the `/meta` list, by-name, layered and draft-preview reads; the item lock (`_lock`) the reads report and the save and delete gates enforce; the package-less write and read address; and the package, commit, audit, history and diff reads. Two reads keep them on purpose and read the column themselves: `os migrate meta --stored` reports such a row, and the commit revert refuses a legacy commit by name. The authored hook and action binders leave them out too;
    - the metadata repository's write never resolves to one: before, a save of an address that only a legacy organization's row held rewrote that row in place (measured on the ceremony's template promotion). Now the write targets the environment's row, and with none it creates one, which the re-keyed unique index refuses beside the organization's row until the ceremony settles it;
    - `os migrate meta --stored` reports such a row `skipped` and never re-saves it;
    - `os migrate security-catalog-overlays` neither lists nor deletes it;
    - a commit recorded in a legacy organization's layer is still refused by the revert;
    - the runtime-datasource reads, the packaged permission-set overlay reading, the kernel:ready security-catalog echo, the stored flow-credential move and a `DatabaseLoader` (engine- or driver-backed) leave them out.
  - `SqlDriver.listPhysicalColumns(object, options?)` (new, read-only): a table's physical column names, from the catalog, joining `options.transaction`. `TursoDriver`'s remote face answers it from the remote catalog. Every boot asks whether the family still carries the retired column, and it asks this way, not through `execute()`. So `os migrate plan` keeps its "a plan writes nothing" line on a migrated or fresh database. The legacy rows themselves are read with a raw statement only where the column exists.
  - `GET /forms/:slug` and `POST /forms/:slug/submit` no longer read the Default Organization's legacy layer. Every metadata read is now environment → code. The doors judge each candidate against the environment's view list, which holds one item per package of a view name. So a withdrawal in one package still closes that name's form in every package. On a deployment with no organization this closes more than before, which is the fail-closed direction. A withdrawal saved only at the organization layer is carried onto the environment by the ceremony's `metadata-promotion` step, which the runtime requires before it starts.
  - The protocol's `getMetaItems` drops its undocumented `legacyFormOrganizationId` request key. It was never in the spec's `GetMetaItemsRequest`, and only those doors passed it. A caller that still passes it now gets the environment's list.
- c2bb302: fix(cli): `os migrate organization-ownership` reads its SQL dialect once, through the driver resolver it shares with metadata-core, and refuses an unresolved dialect before any statement, naming the driver, with no SQLite default left
  
  Clause-②: yes (widening)
  
  **Who this is for.** An operator who runs the organization-ownership ceremony (plan or `--apply`) on a PostgreSQL or MySQL database whose driver's knex `config.client` is a client CLASS (knex's bring-your-own-dialect hatch) or a client string the ceremony does not recognise.
  
  **FROM.** Both arms took the dialect from `String(config.client)` alone, with a reader of their own.
  
  - Such a run was refused (`driver-unsupported`, exit 1) by the plan step, which runs first. A client class was stringified, so the refusal printed the class's source text in place of the driver's name.
  - The apply step and its template lookup each carried a `'sqlite'` default for an unresolved dialect. Neither was reachable, only because the plan step had already refused.
  
  **TO.** The dialect is resolved once, from the stack's driver, before either arm runs a statement. The resolver is the one metadata-core's legacy-row reader uses: the driver's `dialectName` first, then a recognised `config.client` string.
  
  - Refused: a client class with no recognised `dialectName`, an unrecognised client string, `dialectName: 'unknown'` (what `SqlDriver` answers for either), and a driver with no dialect at all. Each gets `driver-unsupported`, exit 1, with no statement run and no plan file written. The refusal names the driver: its name, its `dialectName`, and its client string or client class name.
  - No `'sqlite'` default remains. The plan and the apply take the resolved dialect and never re-derive it.
  - The plan file's `client` field records the client only when it is a string.
  
  Measured on each in-repo SQL driver: `SqlDriver` on better-sqlite3, pg and mysql2, and `TursoDriver`, resolve to the dialect they did before.
  
  **metadata-core.** `dialectOfDriver(driver)` is exported. It is the one resolver behind `readLegacyOrganizationRows`, and answers:
  
  - `'sqlite' | 'postgres' | 'mysql'`;
  - `'none'` for a driver that is not a SQL driver;
  - `'unresolved'` otherwise.
  
  A `dialectName` string is the whole answer, recognised or not. A `config.client` is read only when there is no `dialectName`, and only as a string.

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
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
- Updated dependencies [c03077e]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2

## 18.0.0-next.1

### Minor Changes

- 430e5f5: fix(security)!: under a walled posture every environment-metadata write is the platform operator's, whatever its type (ADR-0131 D12 items 7–8, D11)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered walled-environment-metadata-writes-retired -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes. ADR-0131 D12 item 7: a walled deployment is "one environment, one schema, one catalog … The metadata-authoring capability (`manage_metadata` / `studio.access`) is what headquarters IT holds and plant admins do not." Item 8: a plant "cannot create a position, a permission set, a capability, a template or any metadata … A plant that needs its own catalog is given its own environment." D11: the rules are identical in every posture; only whether the wall is enforced differs.
  
  **Why.** The environment definition ledger carries no organization column, so a write lands for every organization. Measured on booted `isolated` and `group` stacks before this change: an organization owner granted `manage_metadata` inside their own organization created an object, a view and a flow at `/api/v1/meta`, edited, published, rolled back and reset the operator's view, ran `POST /api/v1/meta/_migrate-stored`, passed all thirteen `/api/v1/packages` write doors, installed, upgraded and uninstalled packages through `install-local`, and created a flow at `/api/v1/automation`, each with `2xx`; another organization's owner read every result. The security catalog was refused at these doors already; every other type was not.
  
  **FROM → TO**, on a `group` or `isolated` deployment, for a caller below the platform operator (the `PLATFORM_ADMIN` rung: the deployment's declared `OS_PLATFORM_OWNER_EMAIL` owner):
  
  - `PUT`, `DELETE`, `POST …/publish` and `POST …/rollback` of `/api/v1/meta/:type/:name` on `@objectstack/rest`, and `PUT /meta/:type/:name` on the runtime dispatcher, for a type outside the security catalog (`object`, `view`, `flow`, `app`, `dashboard`, `translation` and every other type): **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` (the dispatcher answers `403 PERMISSION_DENIED`).
  - Every `/api/v1/packages` write on the runtime dispatcher — create, the manifest `PATCH`, enable, disable, publish, publish-drafts, discard-drafts, revert, rollback, `commits/:commitId/revert`, duplicate, adopt-orphans and delete — for a package carrying no position, permission set or capability: **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before anything is read or written. The refusal no longer reads the package's items.
  - `POST /api/v1/marketplace/install-local` (install and upgrade) and `DELETE /api/v1/marketplace/install-local/:id` (uninstall) on `@objectstack/cloud-connection`, for a package carrying no catalog item: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN`. The refusal's `error.details` no longer carries `catalogItems`; it carries `manifestId`.
  - `POST /api/v1/automation`, `PUT /api/v1/automation/:name`, `DELETE /api/v1/automation/:name` and `POST /api/v1/automation/:name/clone`: **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before the automation service is touched.
  - `POST /api/v1/meta/_migrate-stored`, the install-wide rewrite of the stored metadata, preview and apply alike: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` on `@objectstack/rest` and `403 PERMISSION_DENIED` on the runtime dispatcher, before a row is read.
  - Every one of these refusals carries one sentence: it names the written type (`a package` at the package doors, `the environment's stored metadata` at the rewrite), the posture and "ADR-0131 D3, D12 items 7–8, D11", and points at an environment of the organization's own. The catalog refusals that shipped before keep their envelopes and now read the same sentence.
  - The activation refusals under a wall (`POST /api/v1/automation/:name/toggle`, `POST /api/v1/actions/_activation/…`, `POST /api/v1/security/_activation/permission/…`) no longer recommend cloning a flow or a permission set, or authoring a sibling action, since those writes are the operator's under a wall too; they name the platform operator.
  
  **Unchanged.** Reads. Assignments: `sys_user_position` and `sys_user_permission_set` rows stay organization rows. The platform operator and the engine's own writes (seeders, installers, migrations) write as before. Under `single` (and with no `tenancy` service), a `manage_metadata` holder writes exactly as before.
  
  **The remedy.** The platform operator authors the environment's metadata, in Studio or through a managed package; an organization that needs metadata of its own is given an environment of its own. `@objectstack/spec` registers the change as the ADR-0087 semantic entry `walled-environment-metadata-writes-retired`. `walledCatalogWriteVerdict` (`@objectstack/metadata-core`) now judges every type alike: a custom door that writes environment metadata asks it after its capability gate, with no `isSecurityCatalogType` pre-filter.

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [777eed2]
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

## 18.0.0-next.0

### Minor Changes

- 06cc45d: Under a walled posture the security catalog is the platform operator's: tenants are refused creating, changing or deleting positions, permission sets and capabilities, and may only assign them
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered walled-catalog-tenant-writes-retired -->
  
  **BREAKING** accept-set narrowing, shipped as `minor` under the repo's launch-window convention for breaking changes (ADR-0131 D3: "Shared-DB multi-tenant (`group` / `isolated`): tenant admins cannot create or edit catalog items; the operator defines the catalog for every tenant … Creation through Setup or the API is refused with a message naming the posture and the capability.").
  
  **Why.** The catalog is environment-level, and every organization resolves it by name. Measured on a booted `isolated` and `group` stack: an organization owner granted `manage_metadata` inside their own organization saved `PUT /meta/permission/:name` over a permission set another organization's member holds, and that member's next resolution carried the change. One organization's write changed what another organization's members resolve.
  
  **FROM → TO**, on a `group` or `isolated` deployment, for a caller below the platform operator (the `PLATFORM_ADMIN` rung: the deployment's declared `OS_PLATFORM_OWNER_EMAIL` owner):
  
  - `PUT /meta/:type/:name`, `DELETE /meta/:type/:name`, `POST /meta/:type/:name/publish` and `POST /meta/:type/:name/rollback` on `@objectstack/rest`, and `PUT /meta/:type/:name` on the runtime dispatcher, for `position` or `permission`: **FROM** admitted to any `manage_metadata` holder **TO** `403 FORBIDDEN` (the dispatcher's `PUT` answers `403 PERMISSION_DENIED`). The message names the posture and the capability.
  - The same doors for `capability`: admitted where they were admitted. `capability` is a code-only type, so these doors already refused its writes before this change; only the sentence the caller reads changes, to the posture refusal. For `capability`, the accept set narrows at the data door on `sys_capability`, below.
  - `POST /security/permission-sets/:name/clone` (the permission-set clone door): **FROM** admitted to any `manage_metadata` holder **TO** `403 PERMISSION_DENIED`, before the source is read.
  - A data-door insert, update or delete on `sys_position`, `sys_permission_set` or `sys_capability`: **FROM** admitted to any caller whose grants admit the table (a `sys_permission_set` create landed in the environment ledger; a `sys_position` create landed as an organization row with no definition) **TO** `403 PERMISSION_DENIED`, before anything is written. This includes an ADR-0090 D12 delegate whose `adminScope` carries `authorEnvironmentSets`: under a wall it can no longer author environment permission sets at the data door. Its assignment and binding paths are untouched.
  
  **Unchanged.** Assignments: `sys_user_position` and `sys_user_permission_set` rows stay organization rows that an organization's administrators write for their own members. The platform operator and the engine's own writes (seeders, installers, migrations) write the catalog as before. Every other metadata type is untouched. Under `single` (and with no `tenancy` service), catalog writes stay with `manage_metadata` holders, exactly as before. The catalog activation door already required the platform operator under a wall.
  
  **The remedy.** A tenant that needs a position or permission set asks the platform operator to define it in Studio, or through a managed package. The tenant's administrators then assign it to their members. `@objectstack/spec` registers the change as the ADR-0087 semantic entry `walled-catalog-tenant-writes-retired`. `@objectstack/metadata-core` exports the one predicate every door asks, `walledCatalogWriteVerdict`, beside `isSecurityCatalogType`, `SECURITY_CATALOG_TYPES` and `PLATFORM_OPERATOR_POSTURE`. A custom door that writes catalog items asks it after `metaWriteCapabilityVerdict`.
- 7895671: feat(metadata-core,rest,runtime,plugin-email,spec)!: the `/meta` doors carry no organization; organization-admin metadata authoring closes and `manage_org_presentation` retires (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered manage-org-presentation-retired, meta-doors-organization-scope-retired -->
  
  **BREAKING**, graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N`.
  
  ADR-0131 D6 retires the per-organization overlay axis: environment metadata written by Studio belongs to the whole deployment. The `/meta` doors of both transports (`@objectstack/rest` and the runtime dispatcher's `/meta` branch) used to thread the caller's active organization into writes and reads of the five `allowOrgOverride: true` types (`view`, `dashboard`, `report`, `translation`, `email_template`). They no longer do, for any type, and the read and the write flip together.
  
  **What changes.**
  
  - **Writes land environment-wide.** `PUT`, `DELETE`, `POST …/publish` and `POST …/rollback` on `/api/v1/meta/:type/:name` hand the protocol no organization, so the row and its audit and history rows carry `organization_id` NULL, whatever the caller's active organization.
  - **Reads are environment → code.** The item read (both cache arms), the list, the layered view (`/layers` and `?layers=true`), `/published`, `?state=draft`, `GET /meta/_drafts`, `/history`, `/diff`, `/audit` (the environment rows, `organizationId: null`), `GET /meta/diagnostics` and `/references` name no organization.
  - **An organization admin's metadata write is refused.** `metaWriteCapabilityVerdict` admits `isSystem` or `manage_metadata` only. A caller holding `manage_org_presentation` and not `manage_metadata` is answered `403` on all four item doors (`FORBIDDEN` on REST, `PERMISSION_DENIED` on the dispatcher) with `… requires the \`manage_metadata\` capability.`, for every type and whatever its active organization.
  - **`manage_org_presentation` retires** from `PLATFORM_CAPABILITIES` (`@objectstack/spec/security`). A permission set naming it still parses and loads, and its other grants still apply; the grant itself admits nothing. The `sys_capability` row seeded for it earlier is not pruned (the seeder upserts only); an operator may delete it in Setup.
  - **The email-template boot sweep** (`@objectstack/plugin-email`) reads the effective templates environment → code, as the door serves them; it no longer reads in the Default Organization.
  
  **What moves for consumers.**
  
  - FROM `import { organizationIdForMetaWrite } from '@objectstack/metadata-core'` TO nothing: a `/meta` write carries no organization. Delete the call and the `organizationId` it fed.
  - FROM `import { ORG_PRESENTATION_AUTHORING_CAPABILITY } from '@objectstack/metadata-core'` TO nothing: delete the import.
  - FROM `metaWriteCapabilityVerdict({ isSystem, systemPermissions, canonicalType, activeOrganizationId, operation })` TO `metaWriteCapabilityVerdict({ isSystem, systemPermissions, operation })`: drop the two members.
  - FROM `import { metaReadOrganizationId } from '@objectstack/rest'` TO nothing: a `/meta` read carries no organization. `metaCallerOrganizationId` stays.
  - FROM `bootstrapEffectiveEmailTemplates(engine, metadataService, { protocol, tenancy })` TO `{ protocol }`: the `tenancy` source is gone.
  - A permission set granting `manage_org_presentation`: grant `manage_metadata` to whoever must author those five types, and delete the stale grant.
  
  **What a deployment observes.** An overlay row an earlier release stored under an organization stays in `sys_metadata` untouched, and is no longer served by any `/meta` read or projected by the email-template sweep until the promotion ceremony (ADR-0131 C7) carries it to the environment layer. Under the `single` posture that is every earlier Studio save of the five types, because it was filed under the Default Organization: on the `/meta` doors such an edit reads as reverted to the environment or code definition. Re-save the item in Studio to make the edit live on the `/meta` doors now. Public forms are the exception: until that ceremony the anonymous form doors read a form `view` in the Default Organization and prefer its overlay for the form's body, while a withdrawal in either layer closes the form, fail-closed. So a legacy organization overlay of a public form keeps serving its body there: a Studio re-save of that body (an environment row) does not change the body the public form serves, and a Studio withdrawal (an environment row) still closes it.
  
  **What does not change.** Saves of every other type were already environment-wide. Flow saves, the capability gate's answer for `manage_metadata` holders and `isSystem`, the protocol's own organization-scoped refusals, and the `/packages` doors are untouched by this change.
- c8b062f: feat(metadata-protocol,metadata-core,objectql,rest,plugin-security,spec)!: every metadata read is environment → code; legacy organization rows and overlays of sealed managed content are reported at boot, not served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered metadata-read-organization-scope-retired -->
  
  **BREAKING (narrowing).** No read that is refused today is admitted. Graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N`.
  
  ADR-0131 D6 retires the per-organization overlay axis. The doors carry no organization and the protocol refuses every organization-scoped write; now every protocol read is environment → code as well.
  
  **What changes.**
  
  - The item, list, layered, cached (ETag), history, diff, audit, drafts and commit-timeline reads, the `_lock` gate's overlay layer, search's page sweep, diagnostics and references serve the environment's stored row, else the code packages' definition — whatever organization a caller names. A row stored organization-scoped by an earlier release is served by no read and loaded by no boot.
  - `overlayScope` on the layered read is `'env'` or `null`; `'org'` is gone.
  - `listDrafts` lists the environment's drafts only, and its rows carry no `organizationId`.
  - `listCommits` lists the environment's commits only, for every caller: a legacy organization commit is not shown, so an operator on the packages door no longer sees every organization's legacy commits, and a rollback plan never contains one.
  - [Triage ruling Q1 → C] An environment row that overlays an item a managed package ships, on a type sealed against overlays (any type whose registry entry admits no overlay — a managed flow, action, hook, object or datasource, for example — written through the `OS_METADATA_WRITABLE` hatch before the seal), is not served: the package's definition is. An `object` such row is not loaded at boot either, so the engine keeps the packaged schema. A stored fork of a code-declared permission set keeps its own ruling instead: the reads do not decline it, a cold boot refuses a deployment that holds one (ADR-0048), and the offline `os migrate security-catalog-overlays` removes it.
  - `@objectstack/objectql` binds the environment's authored hook and action rows only; a legacy organization-scoped hook or action row is no longer bound.
  - Boot names both populations, once each: `[metadata_org_scoped_unserved]` lists every legacy organization row per type (active and draft), plus the legacy rows of `sys_metadata_commit`, `sys_metadata_history` and `sys_metadata_audit`, and names the v18 migration ceremony (`os migrate`, ADR-0131 D10) that carries them; `[metadata_sealed_overlay_unserved]` lists the sealed overlays per type with the two remedies. Nothing is deleted or rewritten.
  - The anonymous public-form doors keep reading the Default Organization's legacy `view` layer, fail-closed, until that ceremony (triage ruling Q3 A) — through the protocol-internal `legacyFormOrganizationId` key, which no spec request declares and which the protocol honours for `view` alone.
  - The seed loader's refusal of an unowned record now prescribes `organization_id` on the record first: a seed published through a package carries no caller organization.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | `organizationId` on a `GetMetaItems` / `GetMetaItem` / `GetMetaItemLayered` / `AuditMetaItem` / `HistoryMetaItem` / `GetMetaItemCached` request (`@objectstack/spec`) | drop it: the read is the environment's. The key is stripped at a spec parse (the schemas are not strict) and no longer type-checks |
  | `organizationId` on a `listDrafts` / `listCommits` / `diffMetaItem` / `getMetaDiagnostics` / `findReferencesToMeta` request (`@objectstack/metadata-protocol`) | drop it |
  | `ListDraftsResponse` draft `organizationId` | gone: every listed draft is the environment's |
  | `SysMetadataRepository.listDrafts` row `organizationId` (`@objectstack/metadata-protocol`) | gone: every listed row is an environment draft, whichever repository asks |
  | `overlayScope: 'org'` (`GetMetaItemLayeredResponse`) | only `'env'` or `null` |
  | `declaresOrgOverride`, `organizationIdForMetaRead` (`@objectstack/metadata-core`) | removed — no read takes an organization. Read `allowOrgOverride` off `DEFAULT_METADATA_TYPE_REGISTRY` where a type's overlay channel is the question |
  | `MetadataAuthoringGateContext.organizationId` (`@objectstack/metadata-protocol`) | removed — no write is organization-scoped, and no gate read it |
  | `organizationId` on `projectPermissionMutation`'s `evt` (`@objectstack/plugin-security`) | drop it: the projection reads the environment → code layered read, whatever organization the event names |
  | a legacy organization-scoped `sys_metadata` row a deployment relied on | re-save the item in Studio to make it environment-wide now, or wait for the v18 migration ceremony, which promotes it |
  | an environment overlay of a managed item on a sealed type (flow, action, hook, object, datasource …) | re-express the change as a new item under a new name (a linkage-free clone), then delete the stored row; or delete the row |
  
  **What does not change.** No stored row is deleted, rewritten or migrated. The anonymous form doors' read of organization-layer withdrawals is unchanged.
- 117d34d: feat(metadata-core,metadata-protocol,metadata,platform-objects,spec)!: `sys_view_definition` retires as inert (ADR-0131 D13)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered sys-view-definition-retired -->
  
  **BREAKING**, graded `minor` on the v18 prerelease line: Changesets is in pre mode with the tag `next`, and the fixed group is already majored by the line's opening marker, so this ships in an `18.0.0-next.N` like every other stage.
  
  `sys_view_definition` was declared for runtime-authored shared and personal views (ADR-0017) and never used for them: no framework code writes or reads its rows, and the Studio console's view doors write the ADR-0005 `view` overlay in `sys_metadata` through the metadata API. ADR-0131 D13 retires it. A runtime-authored view is a `view` metadata item, written through `PUT /api/v1/meta/view/<name>` (the client's `meta.saveItem` for type `view`); nothing about that path changes.
  
  **What moves for consumers.**
  
  - **The object.** FROM `import { SysViewDefinitionObject } from '@objectstack/metadata-core'` (or from `@objectstack/platform-objects`, or its `/metadata` subpath) TO nothing: delete the import. Neither `MetadataPlugin` nor the metadata protocol assembly registers the object any more, so the generic data door no longer serves it.
  - **The migration exports** of `@objectstack/metadata-protocol`. FROM `ensureViewDefinitionActiveIndex`, `resolveIndexExec`, `buildActiveIndexSql`, `VIEW_DEFINITION_TABLE`, `VIEW_ACTIVE_INDEX_NAME`, `VIEW_ACTIVE_PROBE_INDEX_NAME`, `VIEW_ACTIVE_INDEX_COLUMNS`, `EnsureViewIndexLogger`, `EnsureViewIndexStatus` and `EnsureViewIndexResult` TO nothing: delete the import. `classifyIndexFailure` and the `IndexExec` type are still exported, unchanged, from the shared index-migration module.
  - **The name.** `PLATFORM_OBJECTS_BY_PACKAGE['metadata-core']` (`@objectstack/spec/system`) lists four objects, and `isPlatformProvidedObjectName` answers `false` for `sys_view_definition`. A stack that names it (a lookup target, a flow trigger, a permission entry, a platform-global declaration) is now flagged as naming an unknown object: remove the reference.
  - **`os migrate duplicates`.** `runtimeIndexPreflight` carries three entries (the two `sys_metadata` overlay indexes and `sys_setting`'s row identity), with no `idx_sys_view_def_active` entry. A serving boot no longer runs the active-row index migration for the table, and no longer logs its `sys_view_definition active-row index` lines.
  - **Translations.** The platform translation bundles no longer carry `sys_view_definition` keys.
  
  **Existing databases.** Schema sync is additive and never drops a table, so a database an earlier release provisioned keeps `sys_view_definition`, with any rows a caller wrote through the generic data door; nothing reads them. `os migrate apply --allow-destructive` does not drop it either, because it reconciles declared objects only (measured on one database: it dropped an orphaned column of a declared table and left this table and its row in place). On a project with a host config, `os migrate plan` lists it among the platform-prefixed tables nothing declares. Export any row worth keeping; dropping the table is the operator's call, by hand: `DROP TABLE sys_view_definition`.
- f4069c5: fix(metadata): the object read's `sortability` follows the caller's field permission for every caller class
  
  Clause-②: yes (widening)
  
  - **What was wrong.** ADR-0106 D4 serves a caller holding `manage_metadata`, `studio.access` or `setup.access` (a platform admin, and an organization admin through `setup.access`) the object schema UNMASKED, because Studio and Setup authoring need the whole definition. The `sortability` projection served beside it on `GET /meta/object/:name` (and the runtime dispatcher's `/metadata/object/:name`) was derived from that unmasked document, so it marked a field `sortable: true` that the same caller's field permission marks unreadable, while the data route refuses a sort or filter on that field with `403 PERMISSION_DENIED`. A client building its sort picker from the projection offered a click the server refuses.
  - **What changes.** `sortability` is now derived from the caller's runtime view: the served document for every caller the mask projects (unchanged), and for a D4-exempt caller the fields their own field permission reads. The definition (`item.fields`) is unchanged for every class: whole for an exempt caller, masked for everyone else. The data route and `/auth/me/permissions` are unchanged.
  - **Caching.** On the cached `GET /meta/object/:name` branch an exempt caller's ETag folds a fingerprint of the fields withheld from their projection, and the conditional request is judged after it is folded. An exempt caller whose permission withholds nothing keeps the byte-identical ETag. An exempt caller and a projected caller denied the same field never share a validator.
  - **Failure posture.** The exempt caller's field permission is asked lazily, only by the item read that serves `sortability`, and never turns their definition read into a fault: if the security service throws or cannot answer, `sortability` is derived from the served document as before, with one `warn`.
  - **New in `@objectstack/metadata-core`.** `resolveObjectSchemaRuntimeView(document, posture)` returns `{ document, withheld, fingerprint }`, the view the runtime projections beside an object schema are derived from. The types `ObjectSchemaRuntimeView` and `ObjectSchemaRuntimeFieldPosture` are exported with it, and the `passthrough` member of `ObjectSchemaMaskPosture` gains an optional `runtime` (set on an `exempt` posture for a capability-exempt caller in a deployment with a `security` service).
  - **New in `@objectstack/rest`.** `translateMetaEnvelope` takes an optional fifth argument, `runtimeDocument` (default: the served document), and `MetaItemAnswerSources.translateEnvelope` an optional third. Nothing is removed, renamed or narrowed.
- 8532783: feat(service-datasource,metadata-core)!: the datasource-admin plugin reads the environment's stored `datasource` rows only; a legacy organization-scoped row is neither loaded at boot nor served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered metadata-read-organization-scope-retired) That entry retires every metadata read of a row stored organization-scoped, the boot hydration included, and states that such a row is served by no read and loaded by no boot. This changeset carries the same rule to the datasource-admin plugin's own reads of sys_metadata: no key, export or stored shape is removed, renamed or re-shaped, and nothing is rewritten. -->
  
  **BREAKING (narrowing).** Graded `minor` on the v18 prerelease line, as the read narrowing it completes.
  
  **What changes.** `DatasourceAdminServicePlugin` reads stored `datasource` rows in five places — the boot restore (`restoreRuntimeDatasources`), the by-name read behind cluster convergence and the `/meta` door's datasource projection, and the existence probes behind its own create, update and remove. Each now reads the environment's rows only, judged by the same row-value test the metadata reads apply. A row stored organization-scoped by an earlier release:
  
  - is no longer registered at boot, so the datasource-admin door and the metadata read door no longer serve it, and no live pool is opened from it;
  - is never updated or deleted by an admin create, update or remove under its name — those write and remove an environment row of their own;
  - stays at rest, and the boot report `[metadata_org_scoped_unserved]` keeps naming it. Nothing is deleted or rewritten; the v18 migration ceremony (`os migrate`, ADR-0131 D10) carries it.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | a legacy organization-scoped runtime datasource a deployment relied on | re-create it through the datasource-admin door or save it through the `/meta` door to make it environment-wide now, or wait for the v18 migration ceremony |
  
  `@objectstack/metadata-core` exports `isLegacyOrganizationRow`, the one row-value test for such a row; `@objectstack/objectql`'s authored hook and action binders now read it from there, with no change in what they bind.
- 58f5c90: fix(metadata-core): an artifact declaring `engines.protocol: '^18'` that was built during the v18 prerelease boots on a later runtime that retired one of its shapes — the artifact door replays every retired conversion of protocol 18's step for a floor of `18.0.0`
  
  Clause-②: yes
  
  **What an operator saw.** A compiled artifact (`os build` → `dist/objectstack.json`) that declares `engines.protocol: '^18'` and was built before a protocol-18 retirement landed carries the retired shape, for example a defaulted key that every earlier parse emitted. Booted on a runtime that enforces the retirement, the metadata plugin's startup refused it at the strict parse and the boot rolled back. The artifact door compared the floor `18.0.0` with each retirement's `retiredAfter` stamp, and every retirement that lands during the v18 prerelease is stamped with the last 17.x release, below that floor, so nothing was replayed.
  
  **What an operator sees now.** The same artifact boots. One warning per conversion names it and its site count: `[MetadataPlugin] artifact 'LABEL' declares the first release of protocol 18 (authored engines.protocol floor 18.0.0), which a build from any 18.0.0 prerelease declares too, so it may predate retirements in the conversion step into protocol 18 that this runtime enforces (runtime spec VERSION) — converted N site(s) forward via ADR-0087 conversion 'ID' …`. The artifact file itself is unchanged, so it converts again on every boot until it is rebuilt with `os build`. An artifact built after the retirement boots exactly as before: the replay finds nothing to convert, and nothing is logged.
  
  - **`@objectstack/metadata-core`.** `applyArtifactForwardConversions` opens its window on a third condition. A declared floor of `M.0.0` at or above the runtime label replays every retired entry whose `toMajor` is `M`, except the default flips the door already refuses. An artifact cannot say which of those entries it predates: it carries no field naming the spec or CLI that built it. Each entry rewrites only its own old shape, so the replay changes nothing in an artifact that lacks that shape. `ArtifactForwardConversionVerdict` gains `'converted-major-step'`, so a consumer that switches exhaustively over the verdict adds that arm. `replayedRetirements` still lists only the entries the per-entry rule opened. The rule holds for every 18.0.0 prerelease label and at 18.0.0 itself. From 18.0.1 on, the label half replays the whole chain for such an artifact, as before.
  - **`@objectstack/metadata`.** The artifact door places the new verdict on the open side of its window table and gives it its own clause, so the summary never claims that a `^18` artifact "predates" a runtime labelled below it. The bare-root form-predicate notice uses the same window.
  
  **Unchanged.** The protocol handshake still refuses a `^17` artifact on a protocol-18 runtime and prescribes `objectstack migrate meta --from 17`. A floor above `M.0.0` (such as `^18.0.1`) and a 17.x floor keep their previous verdicts.

### Patch Changes

- 56c8844: `@objectstack/spec/ui` now exports the rule that decides which forms a `view` body opens to anonymous intake, so a console reads "published" from the same rule the server's anonymous form doors serve
  
  Clause-②: yes (widening)
  
  - **New on `@objectstack/spec/ui`:** `publicFormSlug`, `anonymousFormIntakeSlug`, `anonymousFormIntakeCandidates`, `anonymousFormIntakeSlugs` and the `AnonymousFormIntakeCandidate` type. They lived only in `@objectstack/metadata-core`, which a browser console should not depend on. They are pure functions with no imports, beside the `SharingConfigSchema` they read.
  - **What they decide is unchanged.** A form is open when its `sharing` has `enabled === true`, `allowAnonymous === true` and a non-empty `publicLink`. The scan covers the same three shapes in the same order: the nested `form`, every `formViews` entry, then the `config` of a `viewKind: 'form'` item.
  - **`@objectstack/metadata-core` re-exports the same functions** from `@objectstack/spec/ui`. They are the spec's own bindings, not wrappers or copies, so there is still one copy of the rule. Its exports, names and types are unchanged, and `@objectstack/rest` and `@objectstack/metadata-protocol` keep importing from it. Its built output now loads `@objectstack/spec/ui` to get them.
  - **Not covered by the new export:** whether another metadata layer withdraws a form (`anonymousFormIntakeWithdrawnIn`), and whether the deployment's tenancy posture lets the form take an anonymous submission (`anonymousFormIntakeUnavailability`). These two read server state and stay in `@objectstack/metadata-core`. `anonymousFormObjectName`, which names the object a form submits into, stays there beside them; it is a pure read of the form and the view, not of server state. A form the new functions call open can still be withheld by a withdrawal in another layer or by the posture.
- 3d886ee: A field can declare cell formatting rules: `conditionalFormatting: [{ condition, style }]`, the rule a list view already declares for its rows
  
  Clause-②: yes (widening)
  
  - **`FieldSchema.conditionalFormatting`** (optional) is an ordered list of `{ condition, style }` rules. The first rule whose CEL `condition` holds applies its CSS `style` map to that field's cell, wherever the field renders. A list view's row rules still style the row, and both may apply to one record. Example: `amount: Field.currency({ conditionalFormatting: [{ condition: P\`value < 0\`, style: { color: '#b91c1c' } }] })`.
  - **One rule element, no second style vocabulary.** The `{ condition, style }` element moved out of `ListViewSchema` into its own spec module, and both `ListViewSchema.conditionalFormatting` and `FieldSchema.conditionalFormatting` mount it. The list view accepts exactly what it accepted before. Its refusal of an unknown rule key now reads the same on both members: for a `color` written beside `style`, it says to put the colour in `style` first, then points a list view at `rowColor`.
  - **The scope is `value` and `record`.** `value` is this field's value on the record and `record` is the row. `@objectstack/lint` judges each condition at `objectstack build`, `objectstack validate` and the object save: it must parse, read fields as `record.<field>`, name declared fields, and read no other root (`previous`, `parent` and the user roots are refused, naming the field and the rule).
  - **For presentation only.** Use it for rules that carry no meaning of their own, such as an amount below zero in red or stock under its safety level in amber. A deadline's overdue state stays a declaration (`dueLike` with `settledWhen`).
  - **Display only.** Nothing on the write path reads the key, and every metadata that parsed before parses unchanged. Field-level security drops a rule whose condition reads a field the caller cannot read, keeping the other rules in order (`@objectstack/metadata-core`). The SQL driver classifies the key as presentation, so it never reaches column DDL (`@objectstack/driver-sql`).
  - **Who reads it.** objectui's cell renderers read the rules in a follow-up release, once this spec version is published. Until then a rule is validated when it is authored and styles no cell.
- 9af0005: The shared build validator (`@objectstack/lint`'s expression rule over `@objectstack/formula`) judges `record.<block>.<leaf>` against an object's declared read attachments (`ObjectSchema.attachedOnRead`)
  
  - **`@objectstack/lint`.** The field index the expression rule builds now adds each block an object declares under `attachedOnRead` to the names `record.<x>` resolves to, and hands the shared validator the block's declared leaves. A predicate such as `record.viewer.can_act` on an object that declares the `viewer` block is accepted where it was refused as an unknown field.
  - **`@objectstack/formula`.** `ExprSchemaHint` gains an optional `attachedOnRead` (block name → declared leaf keys). When a `record.` or `previous.` reference names a declared block, its next segment must be a leaf the block declares. Anything else is refused with the existing `unknown-field` code: `field` is the dotted path as written (`viewer.can_actt`), `suggestion` the nearest declared leaf (`viewer.can_act`), and the new optional `block` and `leaves` params carry the leaves the block declares, which the message names. No new refusal code.
  - **`@objectstack/metadata-core`.** The ADR-0106 field-level-security masker classifies the new top-level key as passed through unchanged (`OBJECT_REFERENCE_POSITIONS.attachedOnRead`): a block name and its leaf keys never name a field, so no caller's served object definition loses or gains anything.
  - **Unchanged.** An object that declares no block keeps every verdict it had, and a second segment off any other field is not judged. Index access, a method call on a block and a third segment stay unjudged.
- e5687cb: An `email` field can declare that it identifies a correspondent for inbound mail: `mailAssociation`
  
  Clause-②: yes (widening)
  
  - **`mailAssociation: boolean`** (optional, no default) on a field definition. TRUE marks this email field as identifying a message correspondent: when a mailbox service ingests a message, it associates the message with every record of the object whose value in this field equals one of the message's participant addresses (From, Sender, Reply-To, To and Cc, plus those of a forwarded message it carries; ASCII case-insensitive; the receiving mailbox's own addresses excluded; only within the mailbox's organization). A message no record matches waits in the mailbox's unassociated pool. Absent or FALSE: the field takes no part in matching.
  - **The platform learns which fields carry a correspondent's address, never what a contact is.** Every object that flags a field is treated alike; no app code and no resolver service is involved.
  - **The door that judges it.** `FieldSchema` refuses the key on any type other than `email`, naming the field's type and the fix (change the type to `email`, or drop the key). Every metadata that parsed before parses unchanged.
  - **Who reads it.** Nothing yet: the mailbox service's ingest is the reader, and it ships separately. Until then `objectstack validate` and `objectstack lint` warn an author who sets it (`liveness-planned-property`) that no mailbox service reads it yet.
  - **Where to author it.** The field designer offers it on email fields as "Match Inbound Mail".
  - **`@objectstack/driver-sql`.** `FIELD_KEY_STORAGE_CLASS` classifies `mailAssociation` as `presentation`: the mailbox service reads it, never `createColumn`, so a declaration on a builtin column name is not reported as discarded storage. No behaviour changes.
  - **`@objectstack/metadata-core`.** `FIELD_REFERENCE_POSITIONS` classifies `mailAssociation` as `keep`: the FLS scrub of a served object definition passes the flag through unchanged, because it names no field.
  - **`@objectstack/platform-objects`.** The field designer's new row carries its label and help text in the metadata-form translation bundles for en, zh-CN, ja-JP and es-ES.
- 5677add: fix(metadata-protocol): two locales of one email template saved through the metadata door both survive a restart — an overlay row is keyed by its bundle member (#22877)
  
  Clause-②: no
  
  **What an administrator sees.** Saving the same email template in two languages through the metadata door (`PUT /api/v1/meta/email_template/:name`, the Studio editor's save) keeps both. Before, the store kept one overlay row per template name, so the second language's save replaced the first language's row: both read back until the next restart, and then the first language mailed the package wording again. Each language now keeps its own wording across restarts, and each send in that language uses it.
  
  **What changed in the store.**
  
  - `sys_metadata` gains one nullable column, `bundle_member`. It holds the member of a metadata type whose identity is a pair — today `email_template`, identified by `(name, locale)`. NULL is the canonical member (`en-US`, the locale a send falls back to). Every other row stays NULL, so rows of every other type, and an `en-US` template row, are byte-identical to before.
  - The value is taken from the saved body's `locale`; it is never authored. A body that declares no `locale` is the `en-US` member.
  - The overlay uniqueness index becomes `(type, name, organization_id, COALESCE(package_id, ''), COALESCE(bundle_member, ''))`, for active rows and for draft rows, and the declared index in `metadata-core` carries the column too. A second row for the same template, language, package and state is refused by the index.
  
  **What a read or a door addresses.** A save addresses the language its body names. A read, delete, publish, history or revert by name that names no language addresses the `en-US` member: `GET /meta/email_template/:name` serves the `en-US` wording (the stored one when it was customized, else the package's), where before it served whichever row the name had. The layered list and the send path serve every language as before. A non-`en-US` language's own customization is reached through the list, and is replaced by a save that names its `locale`; a by-name reset (`DELETE`) removes the `en-US` customization only. The lineage counter stays one per template name, so a version number names one saved snapshot, and a revert by name restores only a version of the `en-US` member. Resetting, publishing or reading a non-`en-US` language by name needs the by-name member selector, which arrives with stage 2 of #22877; until then those doors address the `en-US` member.
  
  **What happens on the first boot after upgrading.** Nothing to configure.
  
  1. The schema sync adds the `bundle_member` column.
  2. Boot hydration gives every `email_template` row stored before the column existed the member its body declares, so a row an earlier save left holding a second language's wording becomes that language's row, not the `en-US` one. Rows of every other type are not read or written.
  3. The first metadata write rebuilds the overlay index with the new key, through the existing probe-then-replace order. Adding a key part only relaxes uniqueness, so no rows a store already holds can block the rebuild; a store that was already blocked is reported as before, with the duplicate-listing query and `os migrate duplicates`.
  
  **On a database without partial indexes (MySQL).** The rebuild above is refused there, as before, and reported in the server log at the first metadata write. A store that booted an earlier version keeps the four-column declared index under `idx_sys_metadata_overlay_active`, because the schema sync skips an index whose name already exists. That index has never constrained an environment-wide overlay row: those rows store no organization, and a UNIQUE key does not collide NULLs. So two languages of one template coexist there too, and no save is refused. `os migrate plan` lists the declaration change on that index as a destructive `recreate_index`. To bring the index to the five-column declaration, run `os migrate apply --allow-destructive`. A fresh store gets the five-column declaration.
  
  `os migrate duplicates` boots read-only and adds no column. Run against a store this version has not booted yet, it lists the two overlay indexes with every row read as the empty member — the value the column will hold — so a duplicate that will block the rebuild is still reported, and the entry's `duplicateSql` is the member-less statement that ran there.
- c5b43b6: fix(metadata-core, runtime): a multi-package artifact built before a retirement boots at `os dev -a` and `os start`. The ADR-0087 forward conversion walks every `packages[].manifest` body, and the runtime's artifact load converts the bundle once, before any reader sees it
  
  Clause-②: no
  
  **What an operator saw.** A multi-package release artifact (ADR-0130 D4: `os build` of a `composeStacks(…, { manifest: 'preserve' })` project) carries its collections in `packages[i].manifest`. Take such an artifact built before a retirement, for example with a dashboard still spelled `refreshInterval`. `os dev -a dist/objectstack.json` and `os start` exited at boot with "`packages[1]` is not a package entry (ADR-0130 D4): manifest.dashboards.0.refreshInterval: `dashboard.refreshInterval` was renamed to `refreshIntervalSeconds`…". The metadata plugin's artifact door refused the same artifact at its strict parse. The ADR-0087 conversion converted that dashboard when it sat in the artifact's own `dashboards`, but it never read a package body, and the runtime read the bundle raw before any conversion ran.
  
  **What an operator sees now.** The same artifact boots at `os dev -a` and at `os start`. Each body's items are served converted (`refreshIntervalSeconds: 300`, valid), each owned by its own package. The boot log names each conversion once, with the body it found it in: `[MetadataPlugin] artifact '…' … converted 2 site(s) forward via ADR-0087 conversion 'dashboard-refresh-interval-to-refresh-interval-seconds' (first at packages[0].manifest.dashboards[0].refreshIntervalSeconds) …`. The artifact file itself is unchanged, so it converts again on every boot until it is rebuilt with `os build`. A body built after the retirement converts nothing and logs nothing. An artifact authored past every retirement is still refused with the tombstone inside its body.
  
  - **`@objectstack/metadata-core`.** `applyArtifactForwardConversions` runs the same conversion over each package body as over the artifact's own collections. It uses the same registry and the same window, decided once from the artifact's own `engines.protocol`; a body's own `engines.protocol` is not read. A notice from a body is located from the artifact root (`packages[1].manifest.…`).
  - **`@objectstack/runtime`.** `loadArtifactBundle` converts the loaded artifact once, before it merges the runtime module and before the stack, `AppPlugin` or the `manifest` service read it. The database resolver reads the artifact file itself, and it runs the same conversion on what it reads. So a multi-package artifact that declares its default datasource in a package body opens that database, not the unified default.
  
  **Unchanged.** An artifact without `packages[]` converts exactly as before, with the same notices, paths and messages, and it is served the same way.
- 8c10776: fix(metadata-protocol): a stored-metadata migration records the user who ran it, or nobody, never a label
  
  Clause-②: no
  
  - **What was wrong.** The stored-metadata migration pass (`os migrate meta --stored`, `POST /api/v1/meta/_migrate-stored`, the runtime dispatcher's `POST /metadata/_migrate-stored`, and `migrateStoredMetadata()` called in process) recorded a label as the writer of every row it rewrote: `'os migrate meta --stored'`, `'<user id> (POST /api/v1/meta/_migrate-stored)'`, `'POST /api/v1/meta/_migrate-stored'`, or `'migrate-stored'`. The writer lands in `sys_metadata_history.recorded_by` and in the row's `updated_by`. Both columns are references to `sys_user`, so the label pointed at no user. Nothing refused it, because metadata writes run as the system.
  - **What it does now.** The pass records the id of the user who ran it, exactly as every other metadata write does. A REST or runtime call by a signed-in user with `manage_metadata` records that user's id. A run with no user records `null`, which means "system-initiated". That covers the CLI, which opens the database directly with no session, and a system caller. The pass still names itself on each history row's `source` (`migrate-stored`), as it did before.
  - **What an operator sees.** History rows and rewritten rows written by a migration from this release on name the person who ran it, or nobody. They never name a command or a route. Rows a migration rewrote before this release keep the label they were given.
  - **Contract text.** `MetadataItem.authoredBy`'s description now gives the same rule as `PutOptions.actor`: the acting user's id, or `null` for a system-initiated write, never a label such as `"system"` or `"cli"`. The schema accepts the same values as before.
- ef1fcb2: A declared index states its uniqueness scope: bare `unique: true` on `indexes[]` is refused (protocol 18, ADR-0120 D1/D7), stored metadata converts it to `unique: 'global'` with zero drift, and `VISIBILITY_STRICT_OPTIONS` leaves `@objectstack/spec`'s public surface.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: registered declared-index-bare-unique-true-retired, visibility-strict-options-unexported -->
  
  **BREAKING**: an accept-set narrowing on a published authoring surface and one export removal, shipped as `minor` under the launch-window convention for accept-set narrowings (Changesets pre mode is not in on `main`).
  
  **Why.** On a declared index, bare `unique: true` was the one `unique` spelling whose scope was positional. It built the index over exactly `fields`, one holder across the whole installation, while reading like "unique per organization" to an author who knew the field-level meaning. 17.x warned (lint `unique/unscoped-declared-index`). Protocol 18 refuses it, so the scope is always stated.
  
  **What is refused.** A declared index (`objects[].indexes[]`, `objectExtensions[].indexes[]`) whose `unique` is bare `true`. The refusal names both replacements, and says which one keeps the index bare `true` built. It is raised by:
  
  - the schema (`IndexSchema.unique`, now `false | 'global' | 'organization'`), at every door that parses: `ObjectSchema.create()` and `ObjectSchema.parse()`, `defineStack`, `os validate`, `os build`, and the runtime save door (`422 INVALID_METADATA`). `tsc` refuses it too, because the input type no longer admits `true`;
  - lint `unique/unscoped-declared-index`, now an `error` and a gating rule on all three commands. It is what refuses the spelling under `os lint`, which never parses.
  
  **What converts.** The protocol-18 ADR-0087 conversion `declared-index-unique-scope` rewrites a declared index's bare `true` to `'global'` on every data-at-rest seam: stored `sys_metadata` rows (`applyConversionsToStoredItem`), built artifacts inside their declared-floor window, and `os migrate meta --from 17`. `'global'` is exactly the index bare `true` built, so the physical index is byte-identical and the drift plan is empty. It is retired from the authoring funnel, so a live author is refused and taught instead of converted silently.
  
  **What stays accepted.** Field-level `unique: true` still means one holder per organization and stays valid indefinitely. On a declared index, `unique: false` or omitted, `'global'` and `'organization'` parse exactly as before.
  
  ## FROM → TO
  
  | you wrote | write instead |
  |:--|:--|
  | `indexes: [{ fields: [...], unique: true }]` | `indexes: [{ fields: [...], unique: 'global' }]`: the same index, nothing on disk changes |
  | …the same, when you meant one holder per organization | `unique: 'organization'`: the driver prepends the NULL-safe organization key part at registration, and `os migrate plan` shows the index change |
  | `import { VISIBILITY_STRICT_OPTIONS } from '@objectstack/spec/shared'` (or the root entry) | delete the import: it was an internal option bag for the spec's own visibility-carrying schemas, and those schemas are unchanged |
  
  **The one-line fix: on every declared index, write `unique: 'global'` where you wrote `unique: true`.** Run `os migrate meta --from 17` to list the mechanical edits for existing sources; apply them by hand.
  
  **Who is affected, measured.** At `e67ba80049`, an AST census found 48 declared indexes with bare `unique: true` in 39 source files of this repository, all platform and plugin objects. Every one is respelled `'global'` in this change, and the nine-key S5 corpus is pinned to build byte-identical indexes before and after (`driver-sql`'s `sql-driver-unique-tenancy.test.ts`). `examples/**` and `apps/**` carry none. Deployed metadata and other repositories were not measured.
  
  ### The kit
  
  - **The refusal.** `IndexSchema.unique` in `data/object.zod.ts`, with its own prescription. The lint rule moved from `warning` to `error` and from advisory to gating.
  - **The conversion.** `declared-index-unique-scope` (`toMajor: 18`, retired from the load path, `retiredAfter: '17.7.0'`), with its S4/S5 fixture.
  - **The ledger.** The D3 semantic entries `declared-index-bare-unique-true-retired` (the scope each respelled index really meant is the author's call) and `visibility-strict-options-unexported`, plus a step-18 rationale fragment.
  - **The export.** `VISIBILITY_STRICT_OPTIONS` moved to the unbarrelled `shared/visibility-strict-options.ts`, beside its type `StrictObjectOptions`. `check:api-surface` counts the removal.
  - **The pins.** The "`'global'` is a synonym of `true`" driver pin retired with the bare spelling. The verbatim pin is stated in `'global'`.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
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
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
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
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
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
  - @objectstack/spec@18.0.0-next.0

## 17.7.0

### Minor Changes

- 83b3d32: Public forms on a walled tenancy posture: saving or publishing a view whose public form cannot take anonymous intake now tells the author why, on the response.
  
  Clause-②: yes (widening)
  
  On a walled posture (`group` or `isolated` in force), an open public form whose object is walled by an organization column cannot take an anonymous submission: the submission carries no organization, and an insert without one into a walled object is refused. The two anonymous form endpoints already answer such a form as a withdrawn one (`404 FORM_NOT_FOUND`), and the administrator's read of the view (`GET /meta/view/:name`) already states why in `_diagnostics.warnings`.
  
  - **`@objectstack/metadata-protocol`**: saving the view (`PUT /meta/view/:name`) or publishing its draft (`POST /meta/view/:name/publish`, and a package's batch publish) now answers success with one `warning` advisory per such form, under `advisories`, with rule `public-form-intake-unavailable`. It is located at the form's `sharing` (for example `views[0].formViews.contact.sharing`), its `message` is the same text the administrator's read states, and its `hint` is the remedy: if the object's rows belong to no organization, declare `tenancy: { enabled: false }` on it. The write is never refused. The advisory reads the posture in force from the `tenancy` service, which is what the anonymous endpoints read: a single-posture deployment, a deployment whose walled posture is degraded to `single`, a deployment with no tenancy service, and a form bound to a tenancy-disabled object get no advisory, and a draft save is not judged. The publish refusal for an unstamped platform schedule flow still reads the requested posture, as before.
  - **`@objectstack/metadata-core`**: the intake-availability rule moved here from `@objectstack/rest` and is exported, so the anonymous endpoints, the administrator's read and the publish advisory read one answer: `anonymousFormIntakeUnavailability(object, posture, readObjectSchema)` (`null` when the form can take intake, otherwise the object, the posture and the wall column; it judges the object's effective schema, with the injected `organization_id`), `anonymousFormIntakePosture(tenancy)` (the posture in force, as a tenancy service reports it), `anonymousFormIntakeUnavailableMessage` and `anonymousFormIntakeUnavailableRemedy` (the reason and its remedy), `anonymousFormSharingPath` and `anonymousFormObjectName`, and the type `AnonymousFormIntakeUnavailable`.
  - **`@objectstack/rest`**: the anonymous form endpoints and the administrator's read import that rule instead of holding their own copy. Their answers are unchanged.
- a6a7547: The object-schema field mask (ADR-0106 D1) now removes a denied field's references from the rest of the served object document, not only its `fields` entry.
  
  Clause-②: no
  
  A caller who cannot read a field was served a document without that field's definition, but other parts of the document could still name the field. Those parts are now projected too, on every exit that serves an object schema to a restricted caller: the by-name read, the list read and the layered view. What happens to each kind of position:
  
  - **Object-level rule entries** (`validations`, `indexes`, `activityMilestones`). An entry that names or reads a denied field is dropped whole. The platform still evaluates the stored rule on every write.
  - **Role pointers** (`nameField`, `displayNameField`, `imageField`, `stageField`, `tenancy.tenantField`, `lifecycle.ttl.field`). A pointer to a denied field is deleted, so the role falls back to its default.
  - **Name lists** (`highlightFields`, `searchableFields`, `publicSharing.redactFields`, list-view column lists, `external.columnMap` entries, and a readable field's `relatedListColumns` / `dependsOn`). The denied entries are filtered out. A list-view column in object form is dropped when any of its facets names a denied field: its own `field`, its `prefix.field` or its `summary.field`. A `dependsOn` entry's `param` is the lookup target's key and is not read as a field here. A list left empty is deleted.
  - **The inline master-detail grid** (`inlineColumns`, `inlineAmountField`). These are declared on the child object's own `master_detail` field and name the child's own fields. A column that is a denied field, or is computed from one (`expr`), is dropped. A denied `inlineAmountField` is deleted.
  - **Expressions** (`titleFormat`, field-group `visibleWhen`, row-CRUD `visibleWhen` / `disabledWhen`, `publicSharing.eligibility`, lifecycle `onlyWhen`, and a readable field's formula `expression`, `visibleWhen` / `readonlyWhen` / `requiredWhen`, `relatedListFilter`, `defaultValue`, `autonumberFormat` and per-option `visibleWhen`). An expression that reads a denied field is deleted. The readable field itself stays.
  - **List views and actions.** An entry whose filter, sort, predicate, params or `patch` read a denied field is dropped. So is a list view whose key is a denied field's name.
  
  In these positions an object key counts as a field reference only where keys are field names: a `FilterCondition`, a lifecycle `onlyWhen` map, an action's `patch`. A denied field named like a schema word (`type`, `source`, `name`) no longer removes every rule, view, action or CEL envelope. A dotted path whose root segment is a denied field counts as a reference to it, whether it is a field-keyed key, a name-list entry or a pointer. The mask also terminates on a cyclic document.
  
  Names of another object's fields (`lookupColumns`, `displayField`, `summaryOperations`, …) are left alone, because that object's own projection governs them. A key that is not classified is deleted when it mentions a denied field in any string or key, so a new key over-masks until it is classified. A test holds the classification equal to the live `ObjectSchema`, `FieldSchema`, `InlineGridColumnSchema`, `ListColumnSchema`, `ColumnPrefixSchema` and `ColumnSummaryConfigSchema` key sets. A caller who is denied nothing still gets the same document reference, so nothing changes for unrestricted callers.
  
  The shared contract fixture in `@objectstack/metadata-core/testing` (`FLS_CONTRACT_OBJECT`) now names its fields in each of these positions, including list views (one with object-form columns), actions and the inline grid, and its formula field uses the real `expression` key. The contract's residue check matches a denied name as an identifier token anywhere in the served document, so a name inside an expression fails it. Projection cases also check what must survive (`retained`), so a mask that deletes too much fails as well.
- e83c9f6: A package install refused by the ADR-0087 D1 protocol handshake now answers `422 OS_PROTOCOL_INCOMPATIBLE`, with its structured diagnostic in `error.details`. It used to answer the `500` server-fault fallback, with the diagnostic only inside the message.
  
  Clause-②: yes
  
  - **`POST /api/v1/packages`:** a manifest whose declared range (`engines.protocol`, then `engines.platform`, then `engine.objectstack`) excludes this runtime's protocol major answers `422`, with `error.code: 'OS_PROTOCOL_INCOMPATIBLE'` and `error.details: { requiredRange, rangeSource, protocolVersion, targetMajor, migrateCommand }`. `error.message` is unchanged, and the command after its `Run:` equals `migrateCommand`. Nothing is installed, so a later `GET /api/v1/packages/{id}` still answers `404`.
  - **The no-protocol-service fallback:** in a composition without a `protocol` service, `POST /api/v1/packages` used to install such a manifest. It now runs the same handshake and answers the same `422`.
  - **`@objectstack/metadata-core`:** `ProtocolIncompatibleError` declares `status` and `statusCode` `422`, with `code` as the literal `'OS_PROTOCOL_INCOMPATIBLE'`. It also carries a `Symbol.for` brand, and the new `isProtocolIncompatibleError(e)` recognises it across module instances, where `instanceof` would not. Any other caller that resolves the error (the boot-time `AppPlugin` load included) reads `422` rather than the `500` fallback.
  - **`@objectstack/spec`:** the error-code ledger's `OS_PROTOCOL_INCOMPATIBLE` row states its status (422) and the door that carries the diagnostic. The vocabulary does not change.
  
  A client that branched on `500` for this code should branch on `422`, or on `error.code`. None was found in this repository, the SDK or the console.
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable key, spelling, export or stored shape is removed or renamed, so `objectstack migrate meta` has nothing to rewrite. The refusal's HTTP status and envelope change and one export is added, but the protocol range check itself is unchanged, and the no-protocol-service fallback now refuses what the composed door already refused. The other categories are closed on facts: the three packages publish (not unpublished); no ADR-0087 id covers this refusal and this diff adds none (not registered or already-registered); and the change moves a wire answer, not only a TS declaration (not runtime-interface-only or type-surface-only). -->
- 75ddcd1: `POST /api/v1/marketplace/install-local` now runs the ADR-0087 D1 protocol handshake. A manifest whose declared range excludes this runtime's protocol major is refused with `422 OS_PROTOCOL_INCOMPATIBLE`, the answer `POST /api/v1/packages` already gives. It used to install with a `200` (#21762).
  
  Clause-②: yes (widening)
  
  - **Install.** The handshake runs after the manifest id is parsed and before anything is registered, written or synced. The range is read from `engines.protocol`, then `engines.platform`, then `engine.objectstack`. The refusal answers `422` with `error.code: 'OS_PROTOCOL_INCOMPATIBLE'`, the handshake's own `error.message`, and `error.details: { requiredRange, rangeSource, protocolVersion, targetMajor, migrateCommand }`. It is the same on the inline-manifest branch and the cloud-snapshot branch. No ledger file is written, and an installed earlier version stays as it was. A manifest with no range, or a range the handshake cannot read, still installs, and the handshake's warning goes to the plugin's logger.
  - **Restart.** On `kernel:ready`, a ledger entry whose range excludes this runtime's major is not loaded. Nothing is registered, synced, bound or seeded for it. One `error` line names the package, `OS_PROTOCOL_INCOMPATIBLE` and the replay command (`objectstack migrate meta --from N`). The boot continues with the other entries. The entry stays in the ledger, so `DELETE /api/v1/marketplace/install-local/{id}` still removes it, and installing a compatible version replaces it. Before, it was registered and its schemas synced, with no warning.
  - **`@objectstack/metadata-core`:** a new export, `protocolIncompatibleAnswer(err)`, with its return type `ProtocolIncompatibleAnswer`. It turns a `ProtocolIncompatibleError` into the status, code, message and five-member `details` an HTTP door answers. Both install doors call it, so their answers are the same bytes.
  - **`@objectstack/runtime`:** `POST /api/v1/packages` answers through that helper. Its response is unchanged.
  
  A client that relied on install-local accepting a package built for another protocol major gets `422` now. Install a version built for this runtime's protocol, or migrate the package with the `migrateCommand` in the refusal.
- e1790fd: The content hash keeps the order of an object's `fields`, so a pure field reorder is a new version instead of "no change" (#21790).
  
  Clause-②: yes
  
  - **`canonicalize(value, type?)` and `hashSpec(value, type?)`** take the metadata type. For a type whose body has a map the spec declares ordered, that map keeps its insertion order in the canonical form. Today that is one map: `object.fields`, whose traversal order is the field order the platform presents. Every other map stays key-order independent, including the keys around `fields` and the keys inside each field definition. Called without a type, both functions return exactly what they returned before.
  - **`orderedMapKeys(type?)`** is a new export. It returns the top-level keys of a `type` body whose map keeps its order (`['fields']` for `object`, `[]` otherwise).
  - `InMemoryRepository` and the repository contract suite hash as `ref.type`. Invariant 4 now reads `item.hash === hashSpec(item.body, item.ref.type)`.
  - **Stored hashes.** An object whose `fields` are already in sorted key order hashes exactly as before. Any other object hashes differently from the hash stored before this release. A stored hash is still that row's version token: `@objectstack/metadata-protocol` keeps it as written and compares content to decide whether a save changed anything.
  
  `minor` because two exports widen: a new parameter and a new function. No metadata key, accepted value, wire payload or error code changes.
- e6dc7a2: The object-schema field mask (ADR-0106 D1) judges an action param that names another object's field through `objectOverride` against that object, not the one being served.
  
  Clause-②: yes (widening)
  
  **What a user saw.** A `delegated_admin` may invite members, and the invite door admits them, but `GET /meta/object/sys_user` served that principal no `invite_user` action. The action's `role` param is `{ field: 'role', objectOverride: 'sys_member' }`: it names `sys_member.role`. The mask read every param's `field` as a field of the served object, so a caller denied `sys_user.role` lost the whole action. A plain `member` lost it the same way. The member is now served the action too, and still not offered it: the action's `requiresMembershipReach` predicate excludes the member grade.
  
  **The rule.** A param whose `objectOverride` names another object reads that object's field. It is judged against the caller's readable fields on that object, and it is not a reference to the served object's fields. The action is still dropped when the caller cannot read the field there, and when that object's readable fields cannot be determined (no answer from the security service, a security service that throws, or an object that does not exist). Nothing about the other object is served on a guess. The rest of the param is still read against the served object: `visible`, an option's `visibleWhen`, `defaultValue`, and an explicit `name` that differs from `field`. A `name` that only repeats `field` is read as that field. With `defaultFromRow`, the param also reads `field` from the served object's row, so `field` is judged against the served object too. An exempt caller (platform admin, `isSystem`) is served the whole schema, as before.
  
  **The API (`@objectstack/metadata-core`), additive.**
  
  - `relateObjectSchemaMaskPosture(posture, ...documents)` completes a `project` posture for the documents it is about to mask. It reads the caller's readable fields on each other object their action params name through `objectOverride`. It runs after the fetch, because only the document names those objects. It returns every other posture, and any document with no such param, unchanged, and it never throws.
  - The `project` member of `ObjectSchemaMaskPosture` gains two optional fields. `relate` asks the posture's question (same caller, same security service) about another object. `resolveObjectSchemaMaskPosture` sets it. `related` holds the answers. A `project` posture built without `related` gets no answers, so `applyObjectSchemaMask` drops every action with such a param.
  - `applyObjectSchemaMask` folds each related read it withholds into the fingerprint, written as `object.field`. Two callers who are denied the same fields on the served object but differ on the other object get different validators. An unrestricted caller's ETag is unchanged.
  - The shared contract fixture `FLS_CONTRACT_OBJECT` (`@objectstack/metadata-core/testing`) gains two actions whose params read `contact` fields through `objectOverride`. The contract's projection cases now require the readable one to be served and the denied one to be dropped. An exit that never relates its posture fails the contract by name.
  
  **Every exit relates its posture (`@objectstack/rest`, `@objectstack/runtime`).** These exits relate the posture after the fetch, before the projection: the shared item, layered and list chains, `RestServer`'s cached read and published read, and the runtime dispatcher's mask. The `/meta` diff route masks `fields` only and needs no relate step.
  
  **Measured on a showcase boot.** We read every object schema (78 objects, by-name read and list read) as five principals: a platform admin, an org owner, an admin, a `delegated_admin` and a `member`. Before and after this change, the only served action that moved is `sys_user.invite_user`, which is now served to the `delegated_admin` and the `member`. This repository has two authored params with `objectOverride`: `sys_user.invite_user`'s `role` and `sys_member.invite_user`'s `email` (on `sys_invitation`). The second was served to all five principals before and after.
- 3c7785d: A public form's explicit intake withdrawal at any metadata layer now holds: layering can only narrow anonymous intake, never re-open it
  
  Clause-②: yes (widening)
  
  - **What counts as a withdrawal.** A withdrawal keeps the form's `publicLink` and sets `sharing.enabled: false` or `sharing.allowAnonymous: false`. Only an explicit `false` counts: a switch that is absent is not a withdrawal. Removing the `sharing` block, clearing the `publicLink`, or deleting the view at one layer is not a withdrawal either. A sharing that names no public link withdraws nothing.
  - **Organization-scoped saves and publishes.** A `view` save or draft promotion in the organization the anonymous form doors read is refused with `403 NOT_OVERRIDABLE` if it would leave open a form that the environment-wide definition withdraws. This check judges by the stored row: the organization's body is compared with the env-wide body of the row it is keyed by (the active env-wide row, else the package's artifact), and also with the env-wide view list the way the doors read it (a container-shaped body is expanded the way the list read expands it). Inside the row, a withdrawn form matches by its place (`form`, the same `formViews` entry, or `config`) or by its public slug, and either match is enough. So a renamed `formViews` key, a `form.name`, a move to another place, a listViews collision rename in the expansion, and a new or re-cased slug are all judged as the same form. A form that differs from every withdrawn form in both place and slug, such as a sibling in the same container, stays independent. The check also covers an organization copy that was already open before the withdrawal, the next time it is saved. The message names the remedies: save the overlay withdrawn, or publish the form from its environment-wide definition. An organization-scoped save that keeps the form withdrawn is still accepted.
  - **Anonymous form doors.** `GET /forms/:slug` and `POST /forms/:slug/submit` judge by the name of the view item they serve. Beneath the organization's read they read the env-wide view list, and they serve a form only when the env-wide item of the same name does not explicitly withdraw a form in the same place or with the same slug. A withdrawn form answers `404 FORM_NOT_FOUND` on both doors and creates no record. A form that is open at every layer is served as before. A form that only an organization carries is still served there. A different view that uses the same slug is a different form, and the two never close each other.
  - **Package-shipped forms.** A package's form is part of the env-wide definition, not a separate layer beneath it. A package artifact that was parsed by the stack schema (strict `defineStack`, the default) carries the schema's default `enabled: false`, so a shipped form that keeps its link without switching `enabled` on is an explicit withdrawal (fail closed). An artifact that reached the runtime without that parse (`defineStack(..., { strict: false })` or a hand-built manifest) is judged as written: there a switch it omits is absent, which is not a withdrawal. The env-wide definition is the administrator's switch: an env-wide save may open a form the package ships closed.
  - **Known limit: packages and names.** A withdrawal of a view name closes that name in every package. When two packages ship a view of the same name, one package's withdrawal also closes the other package's form of that name: it may over-close, never under-close. Per-package precision is tracked in #21934. A publish judges the draft it promotes under the same package key: with two packages holding a draft of the same view in one organization, each draft is judged on its own publish.
  - **Known limit.** The doors match by served item name, and the save check runs only on an organization-scoped save or publish. An organization overlay that was stored before the env-wide withdrawal, or that a rollback or commit-revert restores, can still be served if it keeps the form open under a different key or place than the env-wide definition. Withdraw the form in that overlay to close it. Rollback and commit-revert restores are not gated by the save check.
  - **Behaviour change.** Between 17.6.0 and this fix, an organization overlay that published a form the environment-wide (package) definition withdrew was honoured: the doors served the organization's copy. That behaviour never shipped in a release, and it is reversed on purpose. The environment-wide withdrawal now wins.
  - **`@objectstack/metadata-core`** exports the shared judgement `anonymousFormIntakeWithdrawnIn` (a new, additive public export). Both the doors and the save path read it.
- 6dd99b8: Public forms: every declared means of withdrawing a form from anonymous intake is now honoured by every anonymous form door. Which forms a `view` opens to anonymous intake is now decided by one rule, `anonymousFormIntakeCandidates` (new in `@objectstack/metadata-core`, alongside `anonymousFormIntakeSlugs`, `anonymousFormIntakeSlug` and `publicFormSlug`), read by both the anonymous form endpoints in `@objectstack/rest` and the organization-scoped `view` write check in `@objectstack/metadata-protocol`, so the two can no longer disagree. A form is served anonymously only when its `sharing` config declares public sharing as `SharingConfigSchema` defines it: `sharing.enabled: true`, `sharing.allowAnonymous: true` and a `sharing.publicLink` slug. `enabled` defaults to `false`, so a form that set only `allowAnonymous` and `publicLink` is no longer served on the anonymous endpoints (`404 FORM_NOT_FOUND`). Migration: add `enabled: true` to the form's `sharing` block (and to any stored overlay of it) to keep it public; see the public forms guide.

### Patch Changes

- c98a72d: Provenance comments in `@objectstack/metadata-core` cite the commits that decided them, not tracker numbers that no longer resolve
  
  Clause-②: no
  
  Docblocks and comments across the package cited issue-tracker numbers that now answer 404 on GitHub.
  Each now cites the commit in this repository's history that made the decision it describes, with two
  exceptions: two comments on `retiredFromLoadPath`'s jurisdiction (in `artifact-forward-conversion.ts`
  and its test) cite ADR-0087, which records that determination, and five comments that meant an
  objectui issue now spell it `objectui#6111`, as they already spelled `objectui#6110` beside it. One
  commit citation sits inside a maintainer ruling quoted in `record-organization.ts`: the number there
  became the bracketed editorial substitution `[commit 7901b2dd2]`, the commit that landed the ruling it
  names, and the rest of the quotation is unchanged. Some of these docblocks sit on exported members, so
  the reworded text appears in the published declaration files (`index.d.ts` / `index.d.cts`,
  `testing.d.ts` and a shared declaration chunk); the JavaScript output and its sourcemaps do not change.
  
  Comment only: no export, type, error code, status, message text or runtime behaviour changes.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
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
- Updated dependencies [f83d066]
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
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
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

## 17.6.0

### Patch Changes

- 3572916: The shared engine case tables and the published contract suites in metadata-core no longer cite tracker numbers in their case labels; each label states its case in words
  
  Clause-②: no
  
  Several labels these tables and suites ship ended with an issue-tracker number where the case belonged. A
  test driven from them printed that number as part of its name, and a failing assertion quoted it as the
  reason. The number goes; where the label did not already say what the case is, it now does.
  
  - `ENGINE_DELETE_DISPATCH_CASES`, `ENGINE_UPDATE_DISPATCH_CASES` and `ENGINE_FINDONE_PREDICATE_CASES`:
    the `what` labels of 22 rows. Among them, the compare-and-set rows now say the by-id path would drop the
    CAS guard; the payload-id rows say which declared `where.id` would be silently dropped; and the falsy
    `where.id` boundary says it is a scalar, so neither the different-row refusal nor the non-scalar refusal
    applies.
  - `@objectstack/metadata-core/testing`: the repository contract suite's `serialized-form identity` group
    title, and two `why` texts of `OBJECT_SCHEMA_MASK_CASES` (the empty-readable-set refusal, and the
    write-capable exemption, which now names the schema write gate, `manage_metadata`).
  
  Text only: no case is added, removed or re-ordered, and no `options`, `data`, `expect`, `expectId`, `id`,
  `readable` or `context` value moves. A suite that selects or skips these cases by their label text (a
  `-t` filter, a skip list) needs the new spelling.
- 3fbf3ca: Refusals, log lines and field help in core, the in-memory and MongoDB drivers, formula, metadata, metadata-core, objectql and platform-objects no longer cite tracker numbers; each states the reason in words
  
  Clause-②: no
  
  Many messages these packages show to authors, administrators and operators ended with an issue-tracker
  number where the reason belonged. The number goes, and where the sentence did not already say what was
  decided, it now does. Where an ADR stood beside the number, the ADR stays.
  
  - Refusals and prescriptions: the retired health-check keys, the `IMetadataService.register` refusals
    (the contract refuses loudly and names the mismatch, never coerces a value into storability), the
    kernel's plugin-ordering errors (registration order is not a contract), the in-memory and MongoDB
    filter and aggregation refusals, formula's empty field constraint, the retired `artifact-api`
    source, and the by-id update and delete refusals. The MongoDB retired-aggregate refusal now says the
    function left `AggregationFunction` because no SQL backend compiled it; its undeclared-aggregate
    refusal says the builder used to sum an unrecognised name before this refusal existed.
  - The `findOne` no-predicate refusal loses its citation in `objectql` and in `metadata-core`'s
    `engineFindOnePredicateRefusalMessage` together, so the two still read byte for byte the same.
  - The in-memory and MongoDB drivers' multi-tenancy refusals (`MEMORY_MULTI_TENANT_UNSUPPORTED`,
    `MONGODB_MULTI_TENANT_UNSUPPORTED`) no longer end with a `Tracking:` line linking a tracker card;
    the sentence above it already says the driver refuses rather than run or answer unisolated.
  - Field help and protection text: the `sys_account` token help (and its es-ES, ja-JP and zh-CN
    translations), the `sys_email` headers help and the SCIM credential store's protection reason.
  - Log lines: the superseded-registration warning, the authz cache posture line, the endpoint matcher's
    excluded-item error, the metadata history and loader-read failure errors, and the fresh-datastore
    attestation info lines.
  
  Text only: no error code, field name, status or behaviour changes.
- f3b16fc: Raise the published dependency floors to the 2026-10 production dependency group. No API changes. A consumer install resolves these ranges:
  
  Clause-②: no
  
  - `zod` `^4.6.1` → `^4.6.5`: `@objectstack/spec`, `@objectstack/core`, `@objectstack/objectql`, `@objectstack/rest`, `@objectstack/runtime`, `@objectstack/cli`, `@objectstack/mcp`, `@objectstack/metadata`, `@objectstack/metadata-core`, `@objectstack/metadata-protocol`, `@objectstack/driver-turso`.
  - `@libsql/client` `^0.17.3` → `^0.18.0`: `@objectstack/driver-turso`. Every behaviour the driver documents was re-measured on 0.18.0 and holds unchanged. That covers the URL scheme routing, the `URL_INVALID` and `URL_SCHEME_NOT_SUPPORTED` refusals, the WebSocket transport having no `fetch` or timeout seam, `syncUrl` being read only by the embedded-replica client, and the `?authToken=` precedence on `url` and `syncUrl`. The driver's refusal messages now name 0.18.0 as the measured version. 0.18.0 changes only the local `file:` client, which now pools connections. The driver creates that client only for an embedded replica, and calls only `sync()` on it.
  - `@modelcontextprotocol/sdk` `^1.30.0` → `^1.30.1`: `@objectstack/connector-mcp`, `@objectstack/mcp`.
  - `chalk` `^6.0.0` → `^6.0.1`: `@objectstack/cli`, `create-objectstack`. `yaml` `^2.9.0` → `^2.9.1` and `tsx` `^4.23.12` → `^4.23.15`: `@objectstack/cli`.
  - `mongodb` `^7.5.0` → `^7.6.0`: `@objectstack/driver-mongodb`.
  - `sql.js` `^1.14.1` → `^1.14.2`: `@objectstack/driver-sqlite-wasm`.
  - `@noble/hashes` `^2.3.0` → `^2.4.0` and `jose` `^6.2.8` → `^6.2.12`: `@objectstack/plugin-auth`. The better-auth family stays at exactly `1.7.3`.
  - `hono` `^4.13.5` → `^4.13.9`: `@objectstack/plugin-hono-server`.
  - `pinyin-pro` `^3.29.1` → `^3.29.4`: `@objectstack/plugin-pinyin-search`.
  - `@noble/ciphers` `^2.3.0` → `^2.4.0`: `@objectstack/service-settings`.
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
- Updated dependencies [24d521e]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [1a75e39]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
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
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [32d3b3c]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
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
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [27c0cf3]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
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

## 17.5.0

### Minor Changes

- 502f179: **BREAKING** — retire `object.tenancy.organizationField`, the stamp-only column
  declaration the whole protocol declared exactly once, on a table this platform ships.
  
  The key answered "which column says who this platform row is ABOUT", where
  `tenancy.tenantField` answers "what is this object WALLED by". The spec's own docblock
  stated the consequence: *"For ordinary objects the two coincide and `organizationField`
  is never needed."* Measured on `main` before this change, the entire repository declared
  it **once** — `packages/platform-objects/src/identity/sys-api-key.object.ts`, the
  better-auth credential table — and zero business objects declared it anywhere. Its
  readers were three platform-row writers, scope-pinned **by name** (audit stamping, the
  approval-row writer, the automation-run recorder), so an application declaration was
  inert by construction while still being authorable on every object, which made every
  future piece of organization logic owe the question "what if somebody set this?".
  ADR-0049 enforce-or-remove; maintainer ruling 2026-09-18, verbatim and untranslated:
  「organizationField 撤出可授权面 同意你的建议」.
  
  ## FROM → TO
  
  | you wrote (17.4 and earlier) | write instead |
  | --- | --- |
  | `tenancy: { enabled: false, organizationField: 'active_organization_id' }` | `tenancy: { enabled: false }` — delete the key. Nothing read it on an application object |
  | `tenancy: { enabled: true, organizationField: 'about_org_id' }` on an object whose tenant column really is `about_org_id` | `tenancy: { enabled: true, tenantField: 'about_org_id' }` — the surviving key both walls the object and stamps its platform rows |
  | you declared it to make one platform table's rows stamp differently | nothing to write. That divergence is a platform fact now, not a knob |
  
  The `tenancy` block is `.strict()`, so the key is **refused** with its prescription
  rather than stripped, and `os migrate meta --from 17` lists the mechanical edits for
  existing sources.
  
  ## What does NOT change
  
  The `sys_api_key` divergence is intact, and that is the point of the shape this takes.
  The credential table is `managedBy: 'better-auth'`, so `resolveInjectedSystemColumns`
  bails before tenancy is consulted and no `organization_id` is ever injected; the column
  it really carries is better-auth's `active_organization_id`. Its audit, approval and
  automation-run rows still stamp that column. What moved is only where the fact is
  written: `PLATFORM_STAMP_ORGANIZATION_COLUMNS` in `@objectstack/metadata-core`, one row,
  keyed by object name and read by the STAMP face alone. The WALL face
  (`resolveRecordWallOrganizationField`) never read the key and is untouched, so the
  stamp/wall divergence pin stands unchanged.
  
  ⛔ The column is **not** renamed to `organization_id` and must never be: in this platform
  "has an `organization_id` column" IS the wall, so the rename would wall the credential
  table on an equality that excludes NULL and every pre-existing key would vanish from its
  own owner's key list.
  
  ## For `@objectstack/metadata-core` consumers
  
  `resolveRecordOrganizationField` and `createRecordOrganizationResolver` keep their
  signatures and their four-limb precedence. Limb 0 is now keyed by the object's
  registered NAME against the platform table instead of by a declaration on the definition:
  the engine-bound resolver passes the name it was asked about, and the two-argument
  function reads `objectDef.name` when the definition carries one. A caller that fed it a
  hand-built definition carrying `tenancy.organizationField` — only reachable by
  reimplementing a platform writer — now gets limbs 1 to 4.
  
  The retirement kit, in the shape the playbook prescribes:
  
  - the key is DELETED from `TenancyConfigSchema` (the block is a `strictObject`), and a
    `TENANCY_RETIRED_KEY_GUIDANCE` row carries the prescription beside the two v15.0
    precedents (`tenancy.strategy`, `tenancy.crossTenantAccess`)
  - D2 conversion `object-tenancy-organization-field-removed` (`toMajor: 18`,
    `retiredFromLoadPath: true`) strips the key from authored sources and stored
    `sys_metadata` rows; D3 wires it into the protocol-18 chain step, and
    `RETIRED_KEYS_BY_MAJOR[18]` declares `data/TenancyConfig:organizationField`
  - the `authorable-surface/data.json` row is deleted in this same commit — the strict
    route's tripwire — with the build computing the guidance-route proof for itself
  - the liveness ledger row is deleted, since the key leaves the walked shape entirely
  - pin tests: the authored shape is refused with its prescription, and the `sys_api_key`
    stamp is pinned end to end beside the closed-set control (the same shape under any
    other object name takes the ordinary limbs)
  
  Clause-②: no
  
  <!-- adr-0087: registered object-tenancy-organization-field-removed -->
- e956924: feat(spec,metadata-core)!: every retired ADR-0087 conversion carries `retiredAfter`, and the artifact door opens its window per entry (#20390)
  
  Clause-②: yes
  
  <!-- adr-0087: not-required (runtime-interface-only packages/spec/src/conversions/types.ts#MetadataConversion) a TypeScript type with no Zod schema, no stored row and no authorable key; the compiler reports the missing member to every implementer, and no metadata shape changes -->
  
  **BREAKING** for code that implements `MetadataConversion` itself — shipped as `minor` under the launch-window convention (`check-changeset-no-major` refuses `major` until GA; breaking-ness is carried by this banner and the ADR-0087 disposition above). `MetadataConversion` is now a type alias of a live-or-retired union: an entry with `retiredFromLoadPath: true` must also carry `retiredAfter`, a stable `x.y.z` string, and a live entry carries neither. tsc names the missing member (`Property 'retiredAfter' is missing`). No in-repo conversion is left unstamped, and no metadata an author writes changes.
  
  **What the field means.** `retiredAfter` is the last published `@objectstack/spec` version whose authoring surface still accepted the entry's old shape. It is a fact when the entry lands: the package's own version label at that moment, because `main` carries the last release's label until the next release is cut. Every published retired entry is stamped from the published tarballs — the stable release just before the first tarball that carries it retired — and each entry not yet in any published tarball carries the current label, `17.4.0`.
  
  **Why the artifact door needed it.** Between two releases, `main` refuses keys that the next release retires while its label still reads the last release. The artifact-ingestion door (`applyArtifactForwardConversions`) compared an artifact's `engines.protocol` floor with that label alone, so an artifact built by the last published CLI — floor `^17.4.0`, dashboard `chartConfig.type`/`xAxis`/`yAxis` and page `assignedProfiles` — read as "authored current": nothing was converted and the strict parse refused the boot. The door now replays a registry entry when the floor is below the runtime label, **or** at or below that entry's `retiredAfter`. After a release the rule reduces to the old one, and an artifact whose floor is above an entry's `retiredAfter` still meets that entry's tombstone — a floor of `^17.5.0` on a 17.5.0 runtime is refused, not converted. `DEFAULT_FLIPS_NOT_REPLAYED_HERE` is still read first.
  
  **`@objectstack/metadata-core`.** `ArtifactForwardConversionVerdict` gains `'converted-retired-after'`: the floor is at or above the runtime label, but at or below the `retiredAfter` of at least one retired entry, and only those entries are replayed. `ArtifactForwardConversionResult` gains `replayedRetirements` (exported element type `ArtifactReplayedRetirement`): under that verdict, each retirement this runtime enforces past the artifact's floor, with its `retiredAfter`; empty for every other verdict. A consumer that switches exhaustively over the verdict adds that arm.
  
  **`@objectstack/metadata`, the artifact door — the arm added.** `MetadataPlugin` now reads which verdicts open the window from one total table over `ArtifactForwardConversionVerdict`, with `'converted-retired-after'` on the open side. The #12915 unbound form-predicate notice rides that same reading, so a 17.4.0-built artifact carrying a bare-root form predicate on `main` is announced now, rather than only once the package label moves past 17.4.0. A verdict added later fails to compile until it is placed on one side of the window. Under the new verdict the conversion summary no longer says the artifact "predates this runtime's spec" beside a runtime version equal to its floor: it names the retirement this runtime enforces past the artifact's floor, with the release that last accepted the shape, and says the artifact converts again on every boot until it is rebuilt with tooling from a release that ships the retirement. Summaries are still one per conversion per artifact, naming the site count.
  
  **Census.** 94 retired entries when this landed: 73 published (first retired in 15.1.0: 5, 17.0.0: 45, 17.1.0: 5, 17.2.0: 2, 17.3.0: 8, 17.4.0: 8) and 21 unpublished. `packages/spec/src/conversions/retired-after.census.json` holds the raw per-release facts, and `retired-after.census.test.ts` pins every value against it, offline. `packages/spec/scripts/build-retired-after-census.ts` re-derives the census from the npm registry (tarball integrity checked). Run it after each stable publish; `docs/releases-maintenance.md` lists that step in the GA release flow.
- 2bed4c3: fix(objectql)!: a field whose `type` is absent or is not a `FieldType` member is refused at the registration door, and every downstream family default becomes a refusal (#16319)
  
  <!-- adr-0087: not-required (no-migration-prescription) nothing an author can write is removed or renamed, and no conversion could repair these bodies: a field with no `type` carries no statement of intent for a conversion to rewrite, which is exactly the finding — the platform cannot know whether the author meant a bounded VARCHAR or an unbounded TEXT, and the two producers guessed differently. The remedy is a human decision per field, so it is prescribed in prose and in the refusal text rather than registered as a mechanical rewrite. -->
  
  **BREAKING** for stored metadata only: an object whose declaration carries a field with no `type`, or with a `type` that is not a `FieldType` member, **no longer loads**. Shipped as `minor` under the repo's launch-window convention. Maintainer ruling, 2026-09-10, verbatim: 「16319 一个没写 type(或拼错)的字段 应该禁止加载。这个才是合理的吧?其他同意」.
  
  **What you have to do.** Nothing, unless a `sys_metadata` row in your deployment carries such a field. If one does, the startup log names it at `error` level — object, field and reason — and the row is left untouched and still reachable: open it in Studio and give the field a real `FieldType` member, or delete it (`DELETE /api/v1/metadata/object/NAME`). Nothing that passes `FieldSchema` is affected: it has always required `type` and always refused a non-member, so only the doors that skip Zod could ever deliver one.
  
  ## What was wrong
  
  One declaration produced two different columns. Measured on live PostgreSQL 16.13, driving all three producers from one object:
  
  | declaration | driver | `os generate migration --format sql` | `--format ts` |
  |:---|:---|:---|:---|
  | `{ maxLength: 100 }`, no `type` | `character varying(100)` | `TEXT` | `TEXT` |
  | `{ type: 'this_is_not_a_field_type', maxLength: 100 }` | `character varying(255)` | `TEXT` | `TEXT` |
  
  `SqlDriver.createColumn` read `field.type || 'string'`, which heads its STRING-family arm and sizes the column from the declared `maxLength` (knex's 255 without one). All four generator loops in `os generate` read `String(fieldDef.type || 'text')`, which heads the TEXT family — unbounded unless the column is keyed. Both directions of harm are in the first row: the platform refuses a 101-character value that both generated tables accept, and a table generated from the same object accepts values the platform will not store.
  
  ## What it does now
  
  - **One point of closure, at the registration door.** `SchemaRegistry.registerObject` refuses the WHOLE object declaration, with the ADR-0112 envelope (`INVALID_METADATA` + `422`), naming the object, the field and the reason — and offering the spec's own "did you mean?" for a mis-spelling. ⛔ The offending field is never dropped on its own: an object loaded one field short reports success at every authoring surface while the column is never created and every read of it answers `undefined`. Every door goes through this one — declared stacks, package and plugin manifests, `saveMetaItem`, the `sys_metadata` boot rehydration, and raw `registerObject` calls — and all three contributor kinds (`own`, `overlay`, `extend`) are judged, because `ObjectSchema.fields` and `ObjectExtensionSchema.fields` are both `z.record(z.string(), FieldSchema)`.
  - **The startup policy is revised for this class.** `loadMetaFromDb`'s 「Registered anyway so it stays serveable and fixable」 no longer applies to it. The row does not register; the startup log states the consequence and the fix once, at `error`. The row itself is untouched, and the metadata API's raw-row path still lists it, still serves it with the offending field visible, still accepts a corrected write, and still deletes it — pinned, because a refused row that vanished from Studio would be unfixable.
  - **Downstream guesses become refusals.** `createColumn` refuses a field that declares no `type` instead of building `varchar(255)` for it. All four `os generate` loops — both migration formats and both `os generate types` loops — refuse an absent or non-member `type` and generate nothing for that object, rather than emitting a table one column short. `fieldTypeToSql`'s docblock is rewritten in the same stroke: its `TEXT` miss branch is now dead residue of a total table, ⛔ not a family default to route anything new to.
  
  ## Scope, stated rather than left to be inferred
  
  `SqlDriver.createColumn` refuses `type` ABSENCE, not `FieldType` MEMBERSHIP. Membership is refused for the whole object at the registration door, which fronts every route into `syncSchema`, so a non-member cannot reach the driver from a runtime at all. `driver-sql`'s own test corpus declares 388 non-member spellings across ~100 files that drive `initObjects` directly, and `'string'` is a declared `case` arm of that switch whose column shape differs from every member's — so closing that half is a corpus migration with column consequences, deliberately not folded into this change. A pin holds the boundary in both directions.
  
  ONE fixture in that corpus is migrated here, because it is the one that crosses the door. `CROSS_FIELD_OBJECT_FIELDS` — exported from this package's root, so a published export and not only a local literal — declared `stage` and `owner` as `'string'`. Four of its five consumers hand it to `driver.initObjects`, which the paragraph above leaves alone; the fifth hands it to `ql.registerObject`, which now refuses the whole object. Both fields are re-spelled `'text'`. That is not a re-typing: `canonicalizeSqlType('varchar(255)')` is `'text'` and `suggestFieldTypeForSqlType('varchar(255)')` is `'text'`, both pinned in `spec/data/type-compat.test.ts`, so `'text'` is the spelling of the column `'string'` was already producing. It does move the emitted column from `varchar(255)` to `TEXT` (measured on sqlite-wasm: `stage varchar(255)` becomes `stage text`), which is inert for this fixture — no index keys either column, `initObjects` is passed no indexes, and the corpus's longest value in them is four characters.
- 0a56d3b: feat(spec,types,triggers)!: `group` runs package-authored scheduled work without a declaration, owning each run's writes per record (#18378)
  
  <!-- adr-0087: not-required (already-registered schedule-flow-acting-organization-required) This amends the EXISTING semantic entry rather than adding one: same authorable key, same deployment switch, same surface, and the entry predates this diff at the merge base. Nothing is renamed, retired or re-typed — the start node's `config` is an open record (ADR-0018), so every flow that parses today parses byte-identically afterwards and `objectstack migrate meta` has nothing new to rewrite. What moves is the BIND-time accept set (it WIDENS) and the RUN-time organization such a flow's writes carry; the entry's own surface/replacement/reason/acceptanceCriteria each gained their `group` row in this diff. -->
  
  `Clause-②: yes (widening)`
  
  **ADR-0087 disposition — `not-required (already-registered)`, not `registered`.**
  The ledger entry this change belongs to already exists
  (`schedule-flow-acting-organization-required`, entry 18) and predates this diff
  at the merge base, so `registered` would assert a registration this PR did not
  make. The entry's `surface`, `replacement`, `reason` and `acceptanceCriteria`
  each gained their `group` row here, the rejected bootstrap-organization arm
  included — recorded because it is the one a later reader will re-propose.
  
  **Marked breaking (`!`) for the behaviour change, not for a narrowing.** Nothing
  that worked stops working and nothing that was admitted becomes refused — the
  accept set WIDENS in one cell. What earns the banner is the other direction: on a
  `group` deployment with the switch already on, flows that were refused at bind
  now arm and run, so clock-driven work appears where an operator had none. That is
  worth reading before upgrading even though no consumer has to change anything.
  
  ## What changes
  
  With `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` on and tenancy posture `group`, a
  time-triggered flow that declares no `config.organization` now **binds and
  runs**, where it was previously refused at bind. The organization its writes
  carry follows the record:
  
  | posture | declaration | a bound run's writes act as |
  |---|---|---|
  | `single` | not read | nothing — the install's one organization resolves beneath each write |
  | `group` | **optional** | declared ⇒ the declaration; undeclared ⇒ **the swept record's own organization** |
  | `isolated` | **required** | the declaration; undeclared ⇒ not armed, unchanged |
  
  A `timeRelative` sweep under `group` reads group-wide — inherent to the posture
  (ADR-0105 D1) — and stamps each run it launches with that record's organization:
  sweep contracts across four plants and each plant's contract yields a run acting
  as that plant, whose notifications reach that plant's inboxes.
  
  ## Why this is not a fallback that guesses
  
  It is the order `sys_automation_run` was **already** ruled to use.
  `ObjectStoreSuspendedRunStore` resolves a run's organization as
  `organizationOf(<subject record>) ?? ctx.tenantId` — subject first, acting
  context as the fallback and never the primary. Before this change those two
  halves disagreed under `group`: the history row was stamped from the record while
  the inbox and delivery rows followed an acting context that could not exist
  there, so they were refused while the tick summarised itself as healthy.
  
  ⚠️ With one stated exception, because the two halves ask different questions:
  the history row is STAMPED (`tenancy.organizationField` wins there) while the
  run's acting organization is a WALL reading that never consults that key. They
  agree on every object where the two coincide — which is every ordinary object,
  since a declared stamp column is what makes them differ and one shipped object
  declares one (`sys_api_key`, deliberately unwalled). Sweeping that object under
  `group` stamps its history row while the run itself acts as nothing: the correct
  pair of answers, not a residue of the old disagreement, and recorded rather than
  smoothed over.
  
  ⛔ A record-less run under `group` that declared nothing still resolves
  **nothing** and is refused at its first tenant-scoped write (`walled-posture`,
  ADR-0112), loudly and by name. The rejected alternative was a fallback to the
  bootstrap organization (`slug='default'`): under a wall that organization is
  minted admin-keyed by the enterprise organizations runtime and may not exist at
  all, and where it does it is whichever organization the platform owner
  registered under — plausibly one plant of many, not the group's head office.
  
  ## Upgrading
  
  **Most deployments: nothing to do.** The switch this depends on is OFF by default
  and ships unreleased alongside this change, so the `group`-is-walled behaviour
  being amended has never appeared in a published version — no released consumer
  can be relying on it.
  
  If you run posture `group` **and** turn the switch on, read your boot log: each
  time-triggered flow's bind line now names which of the three shapes it bound as
  ("as organization '…'", "with per-record acting organization", or "with NO
  acting organization"). Two things to check:
  
  - A flow you expected to act as ONE organization but which binds per-record is
    missing its `config.organization`. Add it — declaring still narrows, bounding
    the sweep's query as well as its identity.
  - A plain `schedule` cron flow that binds "with NO acting organization" has no
    record to derive one from. If it writes notifications, inbox messages or any
    other per-organization row, declare `organization` on its start node; the bind
    line says so, and so does the refusal at the first tick.
  
  ## Which organization a record belongs to — the WALL question, not the stamp one
  
  `@objectstack/metadata-core` gains a second face on the record→organization
  resolver, and the split is the point: `resolveRecordOrganizationField` /
  `createRecordOrganizationResolver` answer **"who is this row ABOUT"** (the STAMP
  question, whose `tenancy.organizationField` limb stays pinned to the three
  sanctioned platform-row writers), while the new
  `resolveRecordWallOrganizationField` / `createRecordWallOrganizationResolver`
  answer **"what is this row WALLED by"** — `tenancy.enabled: false` ⇒ nothing,
  then a declared `tenancy.tenantField`, then the kernel's `organization_id`.
  
  The sweep uses the WALL face, because "which organization does this run act as"
  is a question about the wall. ⛔ It never reads `tenancy.organizationField`: that
  key is declared on exactly one shipped object (`sys_api_key`, deliberately
  unwalled, #8287), and reading it here would turn "the audit trail should follow
  this row's own organization even though nothing walls it" into an acting
  identity. A sweep over such an object resolves **nothing** and takes the
  `walled-posture` refusal at its first tenant-scoped write, which is the honest
  answer. Limbs 1 to 4 are one implementation shared by both faces, pinned as
  such, so the half they agree on cannot drift apart.
  
  **API:** `ScheduledWorkPolicy` gains `runOwnership: 'unscoped' | 'per-record' |
  'declared'`, and `requiresActingOrganization` narrows from "any walled posture"
  to `isolated` only. The two are deliberately separate axes: the boolean decides
  whether BIND refuses, `runOwnership` decides what a run that DID bind carries.
  Inside `@objectstack/trigger-schedule`, both triggers share one bind-line
  vocabulary (`describeScheduleRunOwnership`) so they cannot describe one
  deployment differently. ⚠️ That helper is module-level, NOT a package export: it
  is not re-exported from the package barrel, whose own note says an export whose
  only consumers live inside its own package belongs in a non-barrel module. The
  new PUBLIC surface in this change is `ScheduledRunOwnership` and the
  `runOwnership` key on `@objectstack/types`, plus
  `resolveRecordWallOrganizationField` and
  `createRecordWallOrganizationResolver` on `@objectstack/metadata-core` — and
  those four are what put `Clause-②` at `yes`. Nothing existing is renamed or
  re-typed: both stamp-face exports keep their names, their signatures and their
  answers, limb 0 included.
- cca1dc0: <!-- adr-0087: not-required (no-migration-prescription) both renamed members are RUNTIME OUTPUT, not authored metadata: a CLI `--json` key emitted from an inline object literal, and a member of a TypeScript diagnostic object built at throw time. Neither has a Zod schema, a `packages/spec` declaration or a stored representation, so `objectstack migrate meta` has nothing to reach and a ledger entry would project into `spec-changes.json` and the upgrade guide as an instruction no metadata upgrader can act on. The prescription in this body addresses a SOURCE-CODE and stdout-reading consumer, whose delivery channel is the compiler and this changelog (ADR-0087 D8) -- the same disposition and the same argument as the `specVersionGap` to `protocolVersionGap` rename that shipped from this repo. -->
  
  feat(cli,metadata-core)!: the protocol version is emitted under `protocolVersion`, never under a `runtime`-shaped name (#15585)
  
  **BREAKING** — two published machine surfaces change a key name. There is **no alias
  and no dual-key transition window**: one axis, one name.
  
  | Surface | Was | Now |
  |:--|:--|:--|
  | `os migrate meta --json` payload | `runtime` | `protocolVersion` |
  | `OS_PROTOCOL_INCOMPATIBLE` diagnostic (`ProtocolIncompatibleError.diagnostic`) | `runtimeVersion` | `protocolVersion` |
  | `checkProtocolCompat()` / `assertProtocolCompat()` 2nd parameter | `runtimeVersion` | `protocolVersion` |
  
  The **value** is unchanged on every one of them: it is `PROTOCOL_VERSION`, the protocol
  major padded to a semver (`'17.0.0'`), exactly as before. Nothing else on either payload
  moves — no other key is added, removed or reshaped, and both text faces are byte-identical.
  The parameter rename is positional, so no call site changes.
  
  ## Why the name had to move
  
  `PROTOCOL_VERSION` is the protocol major padded to a semver and never tracks the installed
  `@objectstack/cli` or runtime package version. Printed or emitted under the word *runtime*
  it read as one: on a 17.3.0 install `runtime: "17.0.0"` reads as an apparent downgrade or
  a stale install, next to the real package versions of the same upgrade session.
  
  The human line was repaired first and now reads
  `Chain:  protocol 17 → 17 (this runtime implements protocol 17)`. The machine face is the
  worse half and was left standing, because a key on a published payload is a contract
  change: an agent scripting an upgrade has no prose to disambiguate at all, and the
  diagnostic's own `message` — which *is* unambiguous — is the one part a machine consumer
  does not parse.
  
  ## What a consumer should do
  
  Read the new key. The old one is absent, so a consumer that does not move reads
  `undefined` rather than a wrong value.
  
  ```diff
  - const v = payload.runtime;                  // os migrate meta --json
  + const v = payload.protocolVersion;
  
  - const v = err.diagnostic.runtimeVersion;    // OS_PROTOCOL_INCOMPATIBLE
  + const v = err.diagnostic.protocolVersion;
  ```
  
  The diagnostic surfaces through every package that re-emits it — `@objectstack/runtime`
  spreads it into `ArtifactReferenceError.detail`, `@objectstack/metadata-protocol` throws it
  from the package install boundary, and `@objectstack/services-package` reads it during
  hydration — so a consumer reading it from any of those reads the new name too.
  
  `runtimeMajor` on the same diagnostic is deliberately **unchanged**: it is an integer
  protocol major, not a semver in a version position, and it does not carry the ambiguity
  this rename closes.
  
  The breaking surface was measured before the rename and is closed inside this repository:
  the only reader of the `--json` key was this repo's own e2e pin and the only reader of the
  diagnostic member was `metadata-core`'s own unit test, both of which move in this same
  change; the published `skills/objectstack-upgrade/SKILL.md` documents `--json` without ever
  naming the field. **Zero external consumers were found.** Graded `minor` rather than
  `major` for the launch window; the banner above carries the breaking-ness the level cannot.

### Patch Changes

- 0283cb9: feat(automation)!: an edge-branched `decision` is exclusive — the first out-edge whose condition holds, in declaration order, wins; `mode: 'inclusive'` takes every one (#15429)
  
  <!-- adr-0087: registered flow-decision-mode-inclusive-explicit -->
  
  Clause-②: yes
  
  **BREAKING** — the run-time semantics of a shipped node type change. A `decision` node that
  declares no `config.conditions` and branches on its out-edges used to take EVERY out-edge whose
  condition held, one after another, while its schema, the docs and the engine's own comment all
  called it an exclusive gateway; hotcrm#1555 rendered a refusal screen AND ran the conversion in
  one execution. Maintainer ruling on #15429 (2026-09-23, 「跟主流对齐」): the gateway follows
  BPMN's exclusive gateway, Salesforce Flow's Decision and n8n's Switch default, and taking every
  true branch is a declaration the author writes down.
  
  | | before | after |
  |:--|:--|:--|
  | two conditioned out-edges, both hold | both successors run, sequentially, nothing reported | the FIRST declared one runs; the second records a `skipped` step |
  | `config: { mode: 'inclusive' }` | accepted, never read | every out-edge whose condition holds runs, sequentially |
  | none holds | the `isDefault` edge runs | unchanged |
  | `mode` beside a non-empty `conditions` list, or outside `'exclusive' \| 'inclusive'` | refused by a direct parse only | refused at `registerFlow` and by `os validate`, with the schema's own sentence |
  
  ## Migration: FROM → TO
  
  `os migrate meta --from 17` lists the mechanical edits for existing sources and applies them
  to the migrated stack: the ADR-0087 D2 conversion `flow-decision-mode-inclusive-explicit`
  writes `mode: 'inclusive'` onto every decision that has no `conditions` list and two or more
  conditioned out-edges, inside ADR-0031 regions included, so a migrated flow runs exactly as it
  did.
  
  ```ts
  // FROM — every true out-edge ran
  { id: 'verdict', type: 'decision', label: 'Verdict?' }
  // TO — what the conversion writes; delete the key where the conditions partition
  { id: 'verdict', type: 'decision', label: 'Verdict?', config: { mode: 'inclusive' } }
  ```
  
  Then review each written key (the paired D3 entry `flow-decision-edge-branching-first-match`
  carries the acceptance criteria): delete it where the conditions partition (`== 'a'` beside
  `!= 'a'`, `>` beside `<=`, a guard beside `isDefault: true`), keep it where the flow relies on
  more than one branch running for one record, and where the overlap was accidental narrow the
  conditions into a partition and delete the key. `os validate` reports
  `flow-decision-inclusive-overlap` on every decision that keeps the key with two or more
  conditioned out-edges, so the review list is the lint output.
  
  ## BREAKING for flows stored in `sys_metadata` — maintainer ruling letter C on #15429
  
  A `decision` node stored in `sys_metadata` (a flow built or edited in the Studio designer) with
  **no `config.conditions`, no `mode`, and two or more out-edges carrying a `condition`** evaluates
  **first-match** after this upgrade: where it took every out-edge whose condition held, it now takes
  only the first one that holds, in the order the flow declares its edges. Nothing rewrites that row
  — no stored-row migration, no cutoff, no read-path completion — because nothing about a stored row
  says it was saved before the flip. The one-line fix, for a node that meant every branch:
  
  ```ts
  { id: 'route', type: 'decision', label: 'Route', config: { mode: 'inclusive' } }
  ```
  
  `os migrate meta --stored` (and `POST /api/v1/meta/_migrate-stored`) lists every such node under
  `decisionModeReview` — flow row, node id, label and path — on a preview and an `--apply` run
  alike, and writes nothing for it: the list moves no row outcome, no count and no exit code, so an
  operator can review the candidates before and after the upgrade. A node leaves the list once it
  declares `mode`, either member. Every such node in the measured corpus below is a partition, where
  the new meaning runs exactly what the old one did.
  
  Authored sources and built artifacts keep the old behaviour instead, where the source's age is a
  fact: `os migrate meta --from 17` writes `mode: 'inclusive'` (above), while the authoring funnel,
  the automation engine's flow rehydration seam and the artifact-ingestion door all refuse the
  conversion by id — a default flip replayed there would turn a decision written today against this
  contract, where an omitted `mode` means exclusive, into an inclusive gateway.
  
  ## Reach, measured at landing
  
  - Release state: the npm registry's `latest` `@objectstack/spec` is `17.4.0` (`npm view`,
    2026-09-27), whose `json-schema/automation/DecisionConfig.json` declares `conditions` only —
    `mode` has not shipped; `.changeset/19867-decision-config-mode.md` and
    `.changeset/20168-decision-mode-beside-conditions-refused.md` are still unconsumed in this
    tree. So `mode` reaches its first release together with the traversal that reads it and the
    conversion that writes it; no published accept set narrows, and the registration and
    `os validate` refusals narrow nothing that shipped.
  - Corpus census (this repository at the branch base and `objectstack-ai/hotcrm` at `2f7b2326`,
    read-only): 30 decision nodes across 48 flows; 17 have two or more conditioned out-edges and
    no `mode` (the conversion's positives — every one a hand-written partition, including
    hotcrm's `lead_conversion.decision_duplicate`, the #1555 node), 13 have one conditioned
    out-edge (left alone), and no node of any other type carries a conditioned out-edge, so the
    exclusive traversal is scoped to `decision` with nothing else to migrate.
  - What the published surface gains: the D2 conversion and its D3 entry in the protocol-18
    chain (`spec-changes.json`, the upgrade guide), `DecisionConfigSchema.mode`'s describe and
    docblock now state the run-time semantics, and `@objectstack/lint` gains
    `flow-decision-mode-invalid` (gating) and `flow-decision-inclusive-overlap` (advisory).
  
  The traversal change is scoped to `decision` nodes: conditioned out-edges of any other node
  type keep the every-true-edge traversal they had (none was measured to exist).
- 134b410: The artifact-ingestion door no longer replays the **default-flip** class of ADR-0087 conversion, so an artifact carrying `defineApp({ hidden: true })` is registered with `hidden: true` — not as an unpublished app (#17885, #4829).
  
  `app-hidden-to-unpublished` rewrites `app.hidden: true` into `app._unpublished: true`. Both keys are live and they mean opposite kinds of thing: `hidden` is navigation presentation and *"never an access gate"* (`ui/app.zod.ts`), while `_unpublished` is the machine-managed publish gate `filterAppForUser` drops the app on for every user without `studio.access` / `setup.access`. Measured before the change, on an artifact declaring `engines.protocol: ^17.0.0` — the range `create-objectstack` stamps — against a 17.4.0 runtime: the door emitted the `app-hidden-to-unpublished` notice and the object that reached registration carried `hidden: undefined`, `_unpublished: true`. So an author who asked for "keep this out of the App Switcher" got "nobody but a builder can see this" — the incident the `_unpublished` split was introduced to end, arriving through the conversion layer.
  
  - **The entry is not withdrawn and no key moves.** It still fires where its precondition is a fact — the stored-row rehydration seams (a pre-split `hidden: true` row can only have come from the materialization path) and `os migrate meta`, where the operator asserts the source's age. What changed is that the artifact door, whose evidence is the artifact's **declared `engines.protocol` floor** rather than its age, no longer treats that guess as sufficient for a rewrite that reinterprets a live authorable key.
  - **The retired window stays open.** Closing it wholesale would fix this and re-break #12772: an artifact built by 17.1.0 tooling carrying `allowRestore` / `allowPurge` would again be refused at the tombstone with no operator remedy. The door refuses one named class by id, with its reason written beside it, and the pin drives a retired conversion and a non-retired one through the same window to prove it.
  - **New seam option, no new export.** `applyConversions` accepts `excludeConversionIds` — the seat-level spelling of "my evidence cannot carry this entry". `retiredFromLoadPath` cannot express it: that flag's jurisdiction is the authoring funnel and nothing else.
  - ⛔ **The consumer is unchanged.** `filterAppForUser` withholding on `_unpublished` is correct; the defect was who writes `_unpublished`.
  
  Deployments whose apps were being served as unpublished purely because of a permissive `engines.protocol` range will see those apps again, for every user, on the next boot. No artifact file changes and no stored row is rewritten.
- 95fb417: **The declared `zod` floor moves from `^4.4.3` to `^4.6.1`**, because on zod below 4.6.1 the three standard error formatters — `z.treeifyError()`, `error.format()` and `error.flatten()` — cannot render a refusal these packages actually emit (#19581).
  
  Clause-②: no
  
  **What breaks below the new floor.** All three formatters walked an issue's `path` by reading `curr[el]` and testing it for truthiness before creating a node, so a path element naming a member of `Object.prototype` was answered by the prototype and no node was ever created. Two different failures follow:
  
  | path shape | what happened on `^4.4.3` |
  |:---|:---|
  | terminal element (`['assignments','__proto__']`, `['x','toString']`) | the inherited member is adopted as the node, then `node._errors.push(...)` runs on it — `TypeError: Cannot read properties of undefined (reading 'push')` |
  | non-terminal element (`['__proto__', …]`) | the walk continues **into** `Object.prototype` and writes the next segment onto it — the message is silently dropped from the returned tree and the process gains a global prototype key |
  
  **Why it reached this platform's consumers.** `@objectstack/spec` refuses a `__proto__` key on its open-key authoring surfaces, and that refusal's issue path is `['assignments','__proto__']` — precisely the terminal shape. Anything that formatted one of these refusals for display crashed on it, and the crash was in the formatter, not in the guard. The guards themselves are unchanged and still necessary: 4.6.1 still drops a `__proto__` key from `z.record()` and `.catchall()` output, which is what they exist to refuse.
  
  **What an upgrading consumer must do.** Nothing, if `zod` is resolved through these packages — the floor does it. A consumer that pins `zod` itself must move that pin to `^4.6.1` or higher; a pin below it reintroduces the crash on any refusal whose path names an `Object.prototype` member, including the ones these packages emit.
  
  `@objectstack/lint` also moves, but only in `devDependencies`, so nothing it publishes changes for a consumer and it takes no release here.
  
  ## The second half the floor move needs: an unknown key refuses TERMINALLY again
  
  From zod 4.5.0 an `unrecognized_keys` issue carries `continue: true`, so it no
  longer aborts the shape that raised it. Two things follow, and both were
  measured on this package with the same bodies on 4.4.3 and 4.6.1:
  
  1. **A closed shape's own refinements now run after the refusal**, adding a
     second complaint that contradicts the first.
  2. **A union containing that shape loses its envelope.** zod's
     `handleUnionResults` returns a single non-aborted member's issues
     *unwrapped* instead of raising `invalid_union`, so the union's message
     becomes whichever branch zod judged closest.
  
  At `PUT /api/v1/meta/view` that turned a retired-value refusal into the wrong
  branch's prescription. Writing `type: 'page'` on a ViewItem answered:
  
  ```
  Unrecognized key(s) on this view container: `viewKind`, `config`.
    • `viewKind` belongs to a single VIEW, not to the container. Wrap it: …
  ```
  
  — naming neither `page` nor its removal. It now answers, as it did before:
  
  ```
  config.type: 'page' was removed from the list-view `type` enum in
  @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — …
  ```
  
  **What an upgrading consumer must do.** Nothing. No key or value changed
  status: everything this package accepted before it accepts now, and everything
  it refused it still refuses. What changed is which of several competing
  complaints an author reads, and that a refusal behind a union is again
  reported as `invalid_union` with its branches, which is what `z.treeifyError()`
  and this package's own `formatZodError` expand.
  
  ⚠️ A closed shape declared with a bare `z.object(…).strict()` or
  `z.strictObject(…)` — zod's own, not this package's `strictObject` — does NOT
  get this and will still collapse its union. Build closed authoring shapes with
  `strictObject`, or re-declare an existing one through `closedObject`.
- 8cbc3c0: docs(metadata-core): the `item-key-discriminators` module docblock quoted a spec sentence that no longer exists and that the contract denies ("best match") (#19592)
  
  Clause-②: no — no accept set moves, no published payload key changes, no
  export is added or removed. The corrected prose ships as TSDoc in
  `@objectstack/metadata-core`'s `dist/index.d.ts` and `dist/index.d.cts` (the
  package publishes `dist`), which is why this is a changeset rather than
  `skip-changeset`.
  
  The module docblock of `packages/metadata-core/src/item-key-discriminators.ts`
  put a sentence inside quotation marks and attributed it to
  `EmailTemplateDefinitionSchema` in `packages/spec/src/system/email-template.zod.ts`:
  that the service "picks the best match for the recipient's locale". That
  sentence occurs nowhere in `packages/spec/src` today, and it states the opposite
  of the contract: `SendTemplateInput.template` in
  `packages/spec/src/contracts/email-service.ts` says there is no "best match" and
  no language-subtag folding.
  
  The docblock now cites the spec by file and symbol instead of quoting it. It
  says the `locale` key is the second half of the bundle key, that resolution is
  exact, and that `SendTemplateInput.locale` holds the ladder: the named tag matched
  exactly, then the literal `en-US`, then, only for a call that named no locale and
  only when the bundle has no `en-US` row, the bundle's lowest locale tag. The one
  quotation left in the docblock ("is resolved by `(name, locale)`", from the
  schema's header) still exists verbatim in the spec.
  
  No behaviour changes: the edit is prose. `ITEM_KEY_DISCRIMINATORS`,
  `readDiscriminatorValue`, `itemDiscriminator` and the `en-US` canonical are
  untouched.
- 7536721: `ENGINE_DELETE_DISPATCH_CASES` and `ENGINE_UPDATE_DISPATCH_CASES` retire their three ARRAY `where.id` rows (#19757)
  
  The engine-double conformance tables no longer carry these three rows:
  
  - delete's `array id, no multi`
  - update's `array id, no multi`
  - update's `a SCALAR data.id beside an ARRAY where.id`
  
  Each row puts `where: { id: ['a', 'b'] }` in the equality slot. Since this release's `@objectstack/spec` change, the shared comparand-shape face refuses an array in that slot with `INVALID_FILTER` / 400. The face runs at the engine's lowering seam, which every verb crosses before the dispatch runs, so the real engine never reaches the dispatch predicate with such an input. A row claiming a dispatch verdict for it would pin a branch the engine cannot reach. It was measured red against the real engine: `ObjectQL.delete` / `ObjectQL.update` refused the input with the face's words, not the dispatch's.
  
  The predicates themselves are unchanged. `resolveEngineDeleteDispatch` / `resolveEngineUpdateDispatch` and the `assert*` helpers still answer an array `where.id` with `reject`, and `scalarDeleteId` / `scalarUpdateId` still treat an array as not-an-id. A test double bound to them therefore still refuses such a call, with the dispatch's sentence. No double runs the shared filter face, for this shape or for any other face refusal. The `$in` rows keep the "a non-scalar `where.id` is not an id" coverage, including the #11230 refusal beside a scalar payload id.
  
  If you run these tables against your own engine double, it has three fewer cases to answer. Nothing else changes.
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
- Updated dependencies [75237a9]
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
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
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
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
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
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [b8ec127]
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

## 17.4.0

### Patch Changes

- c5d6803: Published `.js.map` files no longer embed the complete original source text (`sourcesContent`) — comments included. `sourcemap: true` was esbuild shorthand, and esbuild's own default for `sourcesContent` is `true`; nobody had decided to publish every package's full source (including `@internal`/test-only comments) to npm inside its source maps, it fell out of a default nobody had looked at. Measured before this change: 55 of 57 publishable packages shipped embedded source text, and maps were roughly half of `@objectstack/spec`'s published bytes.
  
  `sourcesContent: false` is now set at one shared place (`scripts/tsup-drop-sources-content.mjs`, wired into every `tsup.config.ts` via tsup's `esbuildOptions` hook — most packages build through the repo-root config directly and pick this up with no config change of their own). `mappings` are untouched, so stack-trace positions still resolve correctly to the original file/line/column; only the embedded source text is gone.
  
  `@objectstack/cli` (built with `tsc`, not `tsup`) never embedded source text to begin with — its maps' `sources` entries point at `src/**` paths that are not part of the published tarball either way. That is not a defect unique to `cli`: every `tsup`-built package's `sources` entries are `../src/**`-relative paths that are equally outside `files: ["dist", …]`, and were merely masked by the embedded content that just stopped shipping. Shipping `src/**` in `files[]` to make `sources` resolve was rejected — it would put most of the removed bytes straight back. So `cli`'s maps are left exactly as `tsc` emits them: this is now the fleet-consistent shape (accurate `mappings`, non-resolving-but-honest `sources` labels, no embedded text), not an outlier.
  
  A new gate, `pnpm check:sourcemap-no-sources-content`, sweeps every built, non-private package's `dist/**/*.map` and fails if any of them carries a non-empty `sourcesContent` array — so a future `tsup.config.ts` that skips the shared hook, or a toolchain upgrade that changes esbuild's default back, is caught rather than silently re-publishing source text.
- 4df2a98: `sys_metadata_commit` and `sys_http_delivery` stop declaring `maxLength: 64` on `id` — the last two platform-shipped declarations that made a clean boot warn about the platform's own tables.
  
  The driver emits `id`, `created_at` and `updated_at` itself and skips any declared field colliding with one, so the STORAGE half of such a declaration is discarded. #12015 made that discard loud instead of silent, and #12131 then cleared 45 system objects declaring `id` as `text`. These two survived that sweep because their residue was an attribute rather than a type: nothing can honour a `maxLength: 64` on a column the platform emits as `varchar(255)`.
  
  Measured on `origin/main` at `70f7d6d735`, over all 112 `*.object.ts` files in the repo (117 object declarations, 215 fields declared on a platform-emitted builtin column): exactly **2** declarations still tripped the diagnostic, and both are these. Fed through the real `SqlDriver` DDL path — one create pass, then one alter pass over the now-existing tables — those two produced **4** `[sql-driver]` collision warning blocks; after this change the same two runs produce **0**, with the 215-field sweep unchanged so the empty result is a measurement and not an empty loop.
  
  **No behaviour changes.** The attribute was already being discarded before it reached DDL, so the physical columns, the accept set and every write path are byte-for-byte what they were. What changes is that the platform's own declarations no longer trip a diagnostic aimed at author code.
  
  ⛔ The warning itself is untouched, on purpose. It is working as designed — it is the diagnostic #12015 was filed for, because a declared `id` used to be discarded in silence. Quieting, suppressing or narrowing it was never the remedy; the platform's declarations getting clean is.
  
  Each package gains an in-package pin (`builtin-column-storage-attributes.test.ts`) holding every object schema it ships to that shape, with a positive control in the same run.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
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
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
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
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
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
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0

## 17.3.0

### Minor Changes

- fa5d137: feat(devx,datasource,automation): published `src/**` may only import workspace packages it declares (#10062)
  
  A package's non-test `src/**` was free to import any workspace package,
  declared or not, and nothing checked it. The class was filed with one member
  and a mitigation — the import was type-only, so nothing reached the emitted
  JavaScript and rollup-plugin-dts inlined the declaration rather than naming an
  unresolvable module. It grew to four members with no signal, and one of them
  killed the mitigation: `service-automation/src/flow-precedence.ts` **value**
  imports from `@objectstack/objectql`, which it does not declare, and because
  the shared tsup config externalises only `dependencies`/`peerDependencies`, the
  bundler answered by inlining objectql's implementation into
  `service-automation/dist/index.js` — a second copy of another package's code,
  kept correct by build configuration alone.
  
  `pnpm check:undeclared-dep-imports` is the gate, and the per-member fixes here
  are decided one at a time rather than by a uniform policy — declaring makes a
  coupling real and installable, routing it away removes it, and the two are not
  interchangeable:
  
  * **`@objectstack/service-datasource`** now declares `@objectstack/driver-sql`
    and `@objectstack/driver-memory` as **dependencies**. Both are loaded through
    an *unguarded* `await import(...)` on the postgres, mysql, sqlite and memory
    arms, so a consumer reaching one of those paths needed a package it was never
    told to install, and would have met `ERR_MODULE_NOT_FOUND` rather than a
    diagnosis. The three *guarded* driver arms — `@objectstack/driver-sqlite-wasm`,
    `@objectstack/driver-mongodb`, `@objectstack/driver-turso` — are deliberately
    left undeclared: each load sits in a `try`/`catch` that answers an absent
    package with the fault, the consequence and the install command, and each
    rides as an optional install. Declaring them would install them (turso drags
    `@libsql/client`'s native bindings) and, measured on this branch, takes a live
    assertion out of the tree: `default-datasource-driver-factory.test.ts` reaches
    the missing-package arm with no stub precisely because the package does not
    resolve from here.
  * **`@objectstack/metadata-core`** now owns the ADR-0029 D9.6 provenance pair,
    `isCodeArtifactBody` and `isTenantAuthored`, sunk out of
    `@objectstack/objectql`'s registry by the same criterion as the write-verb
    dispatch predicates and the audit governance table beside them: a second layer
    needs the answer and the reverse import would either close a cycle or make the
    consumer depend on the whole data engine for one predicate. `objectql`
    re-exports `isCodeArtifactBody` from its original path, so its public API is
    unchanged; `service-automation` imports it from `metadata-core`, which it
    already declared, and its bundle no longer carries a copy of objectql's code.
  
  Two members stay recorded rather than remediated, because the tree already
  carries the decision not to declare them together with its reason
  (`@objectstack/runtime` → `@objectstack/driver-turso`, whose bare `import()` is
  a host-replaceable default thunk under #6268; `@objectstack/rest` →
  `@objectstack/objectql`, whose absence must degrade to `501 NOT_IMPLEMENTED`
  rather than fail module load). Their ledger rows carry mechanical evidence and
  go red the moment that evidence stops holding — in particular, a `type-only`
  row reds on the day its import becomes a value import, which is exactly the
  transition nothing caught the first time.
- 0fd4899: feat(metadata-core,objectql): publish `assertEngineFindOnePredicate` — the read-side member of the engine-double contract family (#11957)
  
  `ObjectQL.findOne` applies `limit: 1`, so a query naming no particular record
  would return an ARBITRARY row. `requireFindOnePredicate` (#4419) REFUSES that
  call. Every in-memory test double in the repo instead read an absent filter as
  "match everything" and answered happily, so a production call site that violates
  #4419 read as *working* under every unit suite and only failed on a real engine.
  
  That is measured, not hypothetical. `AuthManager.isBootstrapCreation` probed the
  bootstrap population with `findOne({ where: [] })` inside a `try/catch`; on a
  real engine that throws, the `catch` read the refusal as "users exist", and the
  declared first-run bypass became permanently inert on real deployments — while a
  641-line unit matrix over the double stayed green, including a case named
  "bootstrap: the very first signup is admitted" (#11767).
  
  New public API, mirroring the two write-side dispatch predicates
  (`assertEngineDeleteDispatch`, `assertEngineUpdateDispatch`) exactly — the
  implementation lives in `@objectstack/metadata-core` so that packages
  `@objectstack/objectql` itself depends on can reach it, and `@objectstack/objectql`
  re-exports every symbol:
  
  - `assertEngineFindOnePredicate(object, query)` — the line a fake engine's
    `findOne` opens with; throws the engine's own message, object name included.
  - `resolveEngineFindOnePredicate(object, query)` — the same decision without the
    throw, for a double that wants to classify.
  - `engineFindOnePredicateRefusalMessage(object)` — the refusal text, so an
    assertion pins the producer's wording rather than a paraphrase.
  - `ENGINE_FINDONE_PREDICATE_CASES` — the shared conformance case-set, driven
    against the REAL engine by
    `packages/objectql/src/engine-findone-predicate.test.ts`, so the predicate
    cannot drift from `engine.ts` unnoticed.
  
  Nothing is removed and no existing behaviour changes: the engine's own guard is
  untouched, and this publishes the decision it already makes so a double can
  import it instead of re-deriving it.
- 15eb2c9: feat(security,meta): org-scoped presentation authoring capability `manage_org_presentation` (#12702)
  
  A tenant org admin in a walled posture can now be granted org-scoped authoring
  of exactly the org-overridable presentation types (ADR-0005 tier A: view /
  dashboard / report / translation / email_template today — the registry is the
  authority) without holding platform-wide `manage_metadata` (maintainer
  direction 2026-08-27, quoted in #12701).
  
  - **spec**: new curated `PLATFORM_CAPABILITIES` entry `manage_org_presentation`
    (`scope: 'org'`), seeded into `sys_capability` at boot like its siblings.
    Granted by NO shipped permission set — the SaaS operator grants it per
    deployment, so existing postures (`single` included) are byte-unchanged by
    its existence.
  - **metadata-core**: new `metaWriteCapabilityVerdict` — the capability half of
    the `/meta` write decision, beside the existing org-scope half
    (`organizationIdForMetaWrite`). It admits `isSystem` and `manage_metadata`
    exactly as before, and `manage_org_presentation` ONLY when the target type's
    registry entry declares `allowOrgOverride: true` (registry-derived via
    `declaresOrgOverride`, never a hand-written list) AND the session has an
    active organization — the very organization the doors thread, so an admitted
    write can only land org-scoped in the caller's own partition: never tier-B,
    never env-wide, never another org's.
  - **rest**: the four `/meta` item write doors (`PUT` save, `DELETE` reset,
    `POST /publish`, `POST /rollback`) run the shared verdict.
    `POST /meta/_migrate-stored` stays `manage_metadata`-only — an install-wide
    rewrite is env-wide by definition.
  - **runtime**: the dispatcher `/meta` `PUT` door runs the same shared verdict
    (its `_migrate-stored` twin likewise stays `manage_metadata`-only).
  
  Refusals keep their transports' existing envelopes (REST `403 FORBIDDEN`,
  dispatcher `403 PERMISSION_DENIED`); the tier-B refusal sentence is
  byte-identical to before, and the tier-A sentences name the sanctioned path
  without disclosing the caller's own grants (#7450). Platform `manage_metadata`
  behaviour is unchanged on every door.
- 1272f0a: Promote `resolveRecordOrganizationField` to the shared platform-row organization resolver (the cloud#1395 Option A ruling): a platform row's organization is the SUBJECT record's organization; actor context is the fallback, never the primary.
  
  - `@objectstack/metadata-core` now owns the resolver (`resolveRecordOrganizationField`, `createFieldPresenceProbe`, and the new memoized `createRecordOrganizationResolver` factory) so all three sanctioned writers share one precedence.
  - `@objectstack/plugin-approvals`: `openNodeRequest` stamps `sys_approval_request`, `sys_approval_action` and the `sys_approval_approver` index from the subject record's organization (acting context as fallback). Fixes the measured defect where every schedule / time-relative / api triggered approval persisted `organization_id = NULL` — locking the record it was about while being invisible in every inbox, its owner's included.
  - `@objectstack/service-automation`: `sys_automation_run` rows (paused and terminal) resolve their organization from the trigger-record snapshot, with the acting tenant as fallback. Terminal rows previously never carried an organization at all.
  - `@objectstack/plugin-audit`: the resolver moved out; the package re-exports it from the original paths, behavior unchanged.
  
  The `sys_api_key` divergence is preserved and pinned: `tenancy.organizationField` (who a row is ABOUT) still wins over the tenant wall answer, and the credential table stays unwalled.
- d41d166: fix: the `./testing` subpaths are ESM-only — they no longer advertise a `require` condition vitest refuses to serve (#12985)
  
  Both packages published their test-harness subpath as a dual entry point:
  
  ```jsonc
  // FROM — @objectstack/metadata-core and @objectstack/service-cluster
  "./testing": {
    "types": "./dist/testing.d.ts",
    "import": "./dist/testing.js",
    "require": "./dist/testing.cjs"
  }
  
  // TO
  "./testing": {
    "types": "./dist/testing.d.ts",
    "import": "./dist/testing.js"
  }
  ```
  
  The `require` half was a promise neither package could keep. Both subpaths
  re-export `vitest`, and vitest **refuses** to be loaded from CommonJS by
  design — its CJS entry is a single `throw`:
  
  ```
  node -e "require('@objectstack/metadata-core/testing')"
  Error: Vitest cannot be imported in a CommonJS module using require(). Please use "import" instead.
  ```
  
  The emitted bytes parse; the load fails inside vitest's own entry, for every
  consumer and every code path. So the condition could never resolve to working
  code, on any release, since it was first declared. It is removed rather than
  repaired because the failure is not ours to fix: a test harness has no business
  advertising a `require` condition when the test runner it re-exports does not
  serve one.
  
  **Nothing that worked stops working**, and that is why this is not filed as a
  breaking removal. A CJS consumer that resolved through the old condition got a
  hard `Error` at load; it now gets a resolution error from node instead — a
  different message for the same non-working call, and an earlier and clearer
  one. The `import` condition, the types and the runtime API are untouched, and
  every in-repo consumer already reaches these subpaths through `import`
  (`@objectstack/metadata-fs`, `@objectstack/metadata-protocol`,
  `@objectstack/rest`, `@objectstack/runtime`, `@objectstack/service-cluster-redis`).
  
  **If you did spell it as `require`** — `require('@objectstack/metadata-core/testing')`
  or `require('@objectstack/service-cluster/testing')` — switch the call to
  `await import('@objectstack/metadata-core/testing')`, or move the calling
  module to ESM. That is the same change the old condition already forced on
  you, one error message earlier.
  
  `dist/testing.cjs` is still emitted (both packages build every entry in both
  formats) and still parsed by `pnpm check:dual-build-cjs-loads`; it is simply no
  longer reachable through the manifest. Removing it from the build is a
  tsup-config change with its own risks and is not folded in here.
- 5d16379: **BREAKING (accept-set tightening)**: a by-id `update` whose bound truthy scalar payload `data.id` stands beside a DECLARED but non-scalar `options.where.id` — `{ $in: [...] }`, an array, `null` — is now refused loudly (`UPDATE_ID_MISMATCH`, HTTP 400) instead of silently binding the payload row and discarding both the id predicate and any declared `multi: true` (#11230).
  
  `update(obj, { id: 'rec_1', title: 'x' }, { where: { id: { $in: ['a', 'b'] } }, multi: true })` used to write exactly one row — `rec_1` — with no diagnostic: the payload id outranked `where` and `multi` alike (#5748), so the declared row SET and the declared bulk intent were both dropped, and `rec_1` need not even have been a member of the set. This was the LAST silent member of the dropped-declaration family (#5748 payload operator-objects, #11009 extra `where` keys, #11142 unequal scalar `where.id`); closing it reverses the remaining half of the #5748-pinned verdict `a SCALAR data.id still outranks where and multi`, which the maintainer ruling on #11230 (2026-08-23) authorizes.
  
  What changes, per call shape (`resolveEngineUpdateDispatch`, so every pinned test double inherits the same verdict):
  
  - A truthy scalar `data.id` beside a **non-scalar** `where.id` — an operator object, an array, `null`, or an explicitly-`undefined` `id` key — now **throws** `UPDATE_ID_MISMATCH` with `status: 400`, naming the payload id and the KIND of predicate the caller wrote. `multi: true` does not rescue the call (the payload id outranks `multi` per #5748, so the contradiction stands). Previously the write landed on the payload row with both declarations silently ignored.
  - Boundaries that do **not** move: a **falsy** scalar `where.id` (`0`, `''`) is a scalar and keeps its #11142 verdict (by-id); a `where` that declares **no** `id` key at all (`{}`, or no `where`) is untouched; and with **no** scalar payload id the ladder is exactly as #5748 left it (`multi` when declared, otherwise `reject`) — the refusal lives only on the payload-sourced by-id arm.
  - The refusal shares the #11142 error code deliberately — one ADR-0112 ledger member for one defect class, two messages. No new code is registered.
  
  A caller hitting the new refusal declared a row address and a row-set predicate in one call and meant one of them; each fix is a one-line edit at the call site: drop `id` from the payload to write EVERY row the predicate selects (`update(object, fields, { where: { id: { $in: [...] } }, multi: true })`), or drop `where.id` to write the single row the payload names (`update(object, { id, ...fields })`). The refusal text names both. Measured before shipping: **no in-repo call site constructs the pair** — every production `where.id` predicate (the outbox sweeps) carries a payload with no `id` — so the in-repo blast radius is nil; an external SDK caller can still write it, and today that silently drops both declarations.
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable surface is removed or renamed — no spec key, no export, no config field changes spelling, so `objectstack migrate meta` has nothing to rewrite and no ledger entry could serve an upgrader. The newly-refused call shape is a self-contradictory input whose declared condition was never evaluated; deciding whether the caller meant the payload row or the predicate's row set is a per-site intent decision a mechanical rewrite must not make, and the refusal text itself names both call-site fixes. -->

### Patch Changes

- 54e2d36: Artifacts built by released 17.x tooling boot again on ≥17.2 runtimes: the artifact-ingestion door now runs a versioned ADR-0087 forward conversion before the strict parse (#12772).
  
  A compiled artifact whose declared `engines.protocol` floor predates the running `@objectstack/spec` version replays the full conversion chain — retired entries included — before validation, exactly the policy the stored-row read path already applies to `sys_metadata` rows. Measured incident: `dist/objectstack.json` built by `@objectstack/cli` 17.1.0 carries the then-legal `allowRestore`/`allowPurge` permission bits (75 of each, injected by the released builder), and spec 17.2.0's `retiredKey` tombstone refused the boot with no operator remedy (`os migrate meta` targets sources, not built artifacts).
  
  The conversion is versioned, not a blanket amnesty: an artifact authored at the current (or a newer) spec version converts nothing and still refuses at the tombstone — the retired keys return with the M2 lifecycle initiative (#1883), and artifacts authored against that surface are never stripped by history. Conversion notices surface operator-visibly and deduped, one summary line per conversion per artifact. New exports from `@objectstack/metadata-core`: `applyArtifactForwardConversions`, `resolveInstalledSpecVersion`, `parseRangeFloor`, `resolveDeclaredRange`.
- b745157: feat(metadata-core,metadata): warn the operator when a pre-current-era artifact carries form-view predicates that fault open (#12915)
  
  A form-view predicate binds `record` (+ `previous`, `parent`) in runtime record
  forms, or `data` in metadata-editing forms. The contract states the failure mode
  beside the vocabulary: **a bare identifier is unbound, the predicate faults, and
  `visibleWhen`'s fault fallback is `true`** — so a field the predicate was
  authored to hide renders for everyone.
  
  That is quiet alone and lethal in combination with the authoring pattern it
  serves. Measured on a real deployment: an artifact built by released
  `@objectstack/cli` 17.1.0 authors
  `{ field: 'disqualification_reason', required: true, visibleWhen: 'status == "unqualified"' }`
  — the era's working spelling. On a 17.2 runtime the predicate faults open, the
  conditionally hidden field renders, and its unconditional `required: true`
  blocks **every** record creation through the console, while the same payload
  POSTs 201 through REST. Nothing refused and nothing logged, so the operator —
  the only person who can rebuild the artifact — had no signal at all.
  
  The framework artifact door now emits **one deduped `warn` line per artifact**
  naming the authored `engines.protocol` floor and the runtime spec version, how
  many predicates on which views (with the first path as an anchor), the
  fault-open consequence, and the remedy (`os build`). It rides the same funnel
  that already carries the forward-conversion summaries, so both SaaS shapes are
  covered: a single-DB multi-org runtime warns once at boot, and per-tenant-DB
  kernels each warn at their own.
  
  **No behaviour change.** No refusal, no rewrite, no schema or contract edit —
  the predicate keeps faulting open exactly as before, and the artifact bytes are
  untouched. Rewriting a bare root to `record.` is a separate, deferred ADR-0087
  conversion.
  
  **Scoped to legacy artifacts by construction.** The notice fires only inside the
  versioned window the forward conversion already opens (declared floor below the
  running spec, or undeclared), read off that pass's own verdict rather than
  recomputed. An artifact declaring the current or a newer floor gets zero notices
  from this feature even when it carries bare roots — the boundary that keeps a
  notice about legacy artifacts out of contract territory.
  
  Detection is exported from `@objectstack/metadata-core` as
  `detectUnboundFormViewPredicateRoots` (with `BOUND_FORM_VIEW_PREDICATE_ROOTS`)
  so other composed artifact doors can reuse one policy rather than fork it. It is
  pure, read-only, and tuned to prefer silence over a false accusation: string
  literals are stripped before the scan, only root position counts, call targets
  are not roots, comprehension macros (whose iteration variable is locally bound)
  are skipped whole, and AST-only envelopes pass.
- d23ebb9: fix(metadata-core,service-cluster): stop emitting and publishing the CJS half of `./testing` (#13013)
  
  #13001 made both `./testing` subpaths ESM-only, dropping the `require` condition
  that pointed at `dist/testing.cjs`. The build kept emitting those files and
  `files: ["dist"]` kept packing them, so every release shipped bytes no exports
  condition could reach. Measured with `npm pack --dry-run`, before → after:
  
  | package | files | unpacked | dropped |
  |---|---|---|---|
  | `@objectstack/metadata-core` | 22 → 16 | 3.3 MB → 3.2 MB | `testing.cjs` (28.0 kB), `testing.cjs.map` (48.4 kB), `testing.d.cts` (9.4 kB), `chunk-H2D6OJ76.cjs` (4.2 kB) + map (10.6 kB), `repository-*.d.cts` |
  | `@objectstack/service-cluster` | 15 → 12 | 364.1 kB → 336.9 kB | `testing.cjs` (11.9 kB), `testing.cjs.map` (14.5 kB), `testing.d.cts` (794 B) |
  
  Nothing reachable changed. The whole ESM surface of both packages — `index.js`,
  `testing.js`, their maps, the shared chunk, and every declaration the manifest
  names — is **byte-for-byte identical** to the previous build (sha256, before vs
  after). `index.cjs` changes only because what was a shared CJS chunk is now
  inlined into the sole remaining CJS entry.
  
  Each `tsup.config.ts` becomes an array of two configs split **by format** —
  ESM keeps both entries, CJS takes `src/index.ts` alone. The split is by format
  and never by entry: `index` and `testing` share a chunk carrying the error
  classes, and one config per entry would give `testing.js` its own copies, so
  `ConflictError` reached through `@objectstack/metadata-core/testing` would stop
  being the class thrown by `@objectstack/metadata-core` — which the published
  contract suite asserts (`.rejects.toBeInstanceOf(ConflictError)`).
  
  `clean` moves out of tsup and into the `build` script (`rm -rf dist && tsup`).
  tsup runs an array config through `Promise.all`, so the halves build
  concurrently and a `clean` in either races the other's writes; the script-level
  clean is also stronger than tsup's own, which preserves `*.d.{ts,cts,mts}` and
  would therefore have left a stale `dist/testing.d.cts` behind on every rebuild
  of an existing worktree.
- e7191ce: fix(build): give each `exports` condition its own `types` target in the 28 dual-build packages (#13112)
  
  **Published-surface change, zero runtime change.** No emitted byte moves; what
  moves is which declaration file a resolver READS. Maintainer ruling 2026-08-29
  (decision batch #3, verbatim 「同意」) chose declaring the files over deleting
  them.
  
  ## What was wrong
  
  These 28 packages are `"type": "module"` and dual-built, and each spelled one
  `types` condition as a **sibling** of `import`/`require`:
  
  ```json
  "exports": { ".": {
    "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs"
  } }
  ```
  
  A sibling `types` answers for **both** conditions, so a CommonJS consumer was
  handed `dist/index.d.ts` — an ES-module declaration, because the package is
  `"type": "module"` — for an entry point it reaches with `require`. Measured with
  `tsc --traceResolution` on a `"type": "commonjs"` fixture at `moduleResolution:
  node16`:
  
  ```
  error TS1479: The current file is a CommonJS module whose imports will produce
  'require' calls; however, the referenced file is an ECMAScript module and cannot
  be imported with 'require'.
  ```
  
  The JavaScript at `dist/index.cjs` loads perfectly (`check:dual-build-cjs-loads`
  has asserted that for months). It is the **types** that told the consumer the
  supported `require` entry point could not be required. The `dist/index.d.cts`
  twin tsup emits beside it — 36 files, 5,517,701 B on this build — was named by
  no condition at all and shipped in every tarball unreachable.
  
  ## What changed
  
  Each condition now names its own declaration, the shape TypeScript documents:
  
  ```json
  "exports": { ".": {
    "import":  { "types": "./dist/index.d.ts",  "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  } }
  ```
  
  33 entry points across 27 packages, subpaths included. The root `types` field is
  untouched, so `node10` resolvers are unaffected; the `import` condition resolves
  exactly what it resolved before, measured as an unchanged control in the same
  run.
  
  ## `@objectstack/core` is deliberately NOT changed
  
  Splitting a declaration in two makes TypeScript compare it nominally, and
  `ObjectKernel` carries a `private plugins` member that reaches every plugin
  through `PluginContext.getKernel()`. With core split, whole-repo `pnpm build`
  fails in `@objectstack/verify` with 5 × TS2345 ("Types have separate
  declarations of a private property 'plugins'"); with core held back and the
  other 27 split, 71/71 tasks pass. So core keeps the sibling-`types` shape and
  its two `.d.cts` files (220,854 B) stay unreachable, declared as such in
  `check:dual-build-cjs-loads`. Splitting it needs a decision about core's public
  types, not about an exports map.
  
  ## For consumers
  
  - **ESM consumers: nothing changes.** Same declaration file, byte for byte.
  - **CJS consumers under `node16`/`nodenext`: TS1479 goes away** and the
    declarations they get are the ones built for CommonJS.
  - **`node10` / `moduleResolution: node` consumers: nothing changes** — they never
    read `exports`.
  - Nothing is removed: every path that resolved before still resolves.
  
  Packages that are CJS-first (`require` → `./dist/index.js`, no `"type": "module"`)
  were already correct and are untouched — their `dist/index.d.ts` really is the
  CommonJS declaration. Their ESM mirror (an unreachable `.d.mts` under the
  `import` condition) is a separate, larger population and is filed separately per
  the ruling, not fixed here.
  
  `check:dual-build-cjs-loads` grew a fourth invariant (TYPED) that reds on the old
  shape, so the drift cannot return silently.
- 00d8f65: docs(metadata-core): correct `createFieldPresenceProbe`'s stated reason — the `organization_id` column is provisioned unconditionally (#13416)
  
  `createFieldPresenceProbe` is a published export, and its docstring is emitted
  verbatim into the built declarations (`dist/index.d.ts` and `dist/index.d.cts`),
  so it is what a consumer's editor shows on hover. That docstring recorded a
  falsified fact as the probe's reason for existing: *"the SchemaRegistry
  auto-injects `organization_id` only in multi-tenant mode … so on single-tenant
  stacks the `sys_audit_log` / `sys_activity` tables have no such column."*
  
  The column has since been decoupled from the posture flag. It is provisioned
  **unconditionally**, subject only to the explicit opt-outs (`systemFields:
  false`, `systemFields.tenant: false`, `managedBy: 'better-auth'`,
  `tenancy.enabled: false`); the multi-tenant flag now governs only whether the
  column is **INDEXED**, never whether it EXISTS. Three sources in the tree agree:
  `applySystemFields` says so at the injection site (`objectql/src/registry.ts`),
  the derivation it consumes (`resolveInjectedSystemColumns`,
  `spec/src/data/injected-system-columns.ts`) accepts no `multiTenant` input to
  decide with, and `objectql/src/registry-tenancy-posture.test.ts` pins it
  executably. Both tables the old sentence named resolve the column on every
  posture.
  
  Read literally, the stale sentence invited two wrong moves — deleting the probe
  as dead once someone checked that the column is always provisioned, or
  hand-rolling a fresh posture-conditional probe elsewhere on the same false
  premise. The sentence is therefore corrected and its history kept, rather than
  dropped: the probe never read the posture flag, and what it still answers is
  provenance, not posture (an ADR-0015 `external` object, the explicit opt-outs,
  and an engine with no `getSchema`).
  
  Prose only. No runtime behaviour, no exported signature and no accept/reject
  decision moves; the probe's implementation is byte-identical.
- 200d255: fix(metadata-core,metadata): a form SECTION binds `current_user` too, so the unbound-root notice stops flagging one (#13072)
  
  Second correction to the unbound-root boot notice, and the same defect as the
  first one a surface later. The notice judged a SECTION-level predicate against
  `record` / `previous` / `parent` / `data`, sourced faithfully from the section
  contract prose — which was stale.
  
  `current_user` and its ADR-0068 alias roots (`user`, `ctx.user`, `os.user`)
  **resolve on a section-level `visibleWhen`**: objectui#6110 threads the host
  shell's predicate scope into `isSectionVisible` where it used to pass
  `undefined`, and objectui#6111 copies the authored `visibleWhen` onto the
  `section-divider` pseudo-field whose predicate the SDUI form renderer evaluates
  with that scope bound. #12914 re-measured the contract text accordingly. Until
  this change, a legacy artifact carrying a legitimate section-level
  `current_user.role == "admin"` predicate was reported at boot as an unbound root
  that faults open — a notice about a predicate that resolves, which is the
  cry-wolf failure the module's own doc forbids and the one that trains operators
  to ignore the channel.
  
  **What changes:** one vocabulary now serves both form-view predicate surfaces —
  `record`, `previous`, `parent`, `data`, `current_user`, `user`, `ctx`, `os`. A
  section predicate rooted at the `current_user` family is silent; a section
  predicate rooted at a bare field identifier is still reported, and the operator
  line still prints the rule per surface for the surfaces the findings implicate.
  
  **Blast radius, stated without inflation:** this is a **notice**, not a refusal
  — no parse change, no gate, no behaviour change, and it only runs inside the
  versioned window `applyArtifactForwardConversions` opens. The cost it removes is
  a false operator signal on legacy artifacts, not a broken runtime.
  
  **Removed export, with its migration:** `FIELD_ONLY_BOUND_PREDICATE_ROOTS` is
  gone from `@objectstack/metadata-core`. The section binding empties it, and an
  exported constant named `FIELD_ONLY_…` holding `[]` asserts a per-surface
  difference that no renderer makes. FROM → TO: read
  `BOUND_FORM_VIEW_PREDICATE_ROOTS` (every root bound on any form-view predicate)
  or `BOUND_FORM_FIELD_PREDICATE_ROOTS` (the field question, the same list today).
  No consumer can be carrying it: the notice has never shipped — the two
  changesets that introduce it are still pending in `.changeset/`, the newest
  published `@objectstack/metadata-core` is 17.2.0, and the commit that added
  `form-predicate-root-policy.ts` is in no release tag. This was the last moment
  at which the removal cost nothing.
  
  **Why the vocabulary is no longer justified by quoting the contract.** Both
  times this list has been wrong, it was wrong by transcribing a correct-looking
  sentence that the renderer had already moved past. The prose is a transcription
  of a renderer and can only lag one, so membership is now stated as the mechanism
  — *a root is bound on a surface iff some renderer threads a scope carrying it
  into that surface's evaluator* — with the threading site named per entry, and
  the module's test reads the LIVE `.describe()` text of
  `FormFieldSchema.visibleWhen` / `FormSectionSchema.visibleWhen` out of
  `@objectstack/spec` instead of copying it into a comment. A comment quoting that
  sentence goes stale in silence, twice now; an assertion that fetches it cannot.
  
  <!-- adr-0087: not-required (unpublished) the removed export FIELD_ONLY_BOUND_PREDICATE_ROOTS was added after 17.2.0 and is in no release tag, so no upgrader can be holding it and there is nothing to migrate from. -->
- 2852acc: fix(metadata-core,metadata): split the form-view predicate root vocabulary per surface, so a field-level `current_user` test is not false-flagged (#12915)
  
  Same-day correction to the unbound-root boot notice. The notice judged **every**
  form-view predicate against one vocabulary (`record` / `previous` / `parent` /
  `data`), sourced faithfully from the contract prose — which, for the field-level
  slot, was stale.
  
  `current_user` and its ADR-0068 alias roots (`user`, `ctx.user`, `os.user`)
  **resolve on a field-level `visibleWhen`** since objectui#6010; three spec text
  sites still said otherwise until #12930 re-measured them, and one of those sites
  was the sentence this policy was written against. A legacy artifact carrying a
  legitimate `current_user.role == "admin"` field predicate was therefore reported
  as faulting open — the cry-wolf failure the notice is explicitly built to avoid,
  and the one that trains operators to ignore the channel.
  
  The vocabulary is now per surface, which is what the contract actually says:
  
  - **Field-level** (`BOUND_FORM_FIELD_PREDICATE_ROOTS`): the shared base plus
    `current_user`, `user`, `ctx`, `os`. Silent on all of them.
  - **Section-level** (`BOUND_FORM_VIEW_PREDICATE_ROOTS`, unchanged in name and
    value): the base alone. `current_user` is still flagged there — the section
    docblock states it is unbound at that level and faults open.
  
  Two limits of the field binding deliberately do **not** change the answer: it is
  a rendering rule rather than authorization (an authoring hazard, not a
  version-drift one), and the scope is empty on the console's public `/f/:slug`
  route (equally true of a freshly built current artifact, so it says nothing
  about the artifact's era — the only thing this notice claims to detect).
  
  The emitted warn line now prints the bound roots **per surface, and only for the
  surfaces the findings implicate**, so an operator is never shown a rule their
  artifact has no instance of. Findings carry a `surface` field.
  
  `unboundRootsInCelSource` takes the vocabulary as an optional second argument;
  its default is unchanged (the stricter base), so existing callers behave exactly
  as before.
- 15d55fb: fix(metadata-core): the CJS entry point loads again — `import.meta` is no longer emitted into `dist/index.cjs` (#12971)
  
  `@objectstack/metadata-core` declares `"type": "module"` with a dual `exports`
  map, so `require('@objectstack/metadata-core')` is a published, supported entry
  point. Since 17.2.0 it was **unloadable**: `resolveInstalledSpecVersion()`
  anchors its `@objectstack/spec` lookup with `createRequire(import.meta.url)` —
  correct for the ESM output — and tsup emitted that identifier **verbatim** into
  `dist/index.cjs`. `import.meta` outside an ES module is a **parse-time** error,
  so the module never began executing:
  
  ```
  node -e "require('@objectstack/metadata-core')"
  SyntaxError: Cannot use 'import.meta' outside a module
  ```
  
  The failure was total, not partial. Neither the `typeof require === 'function'`
  fast path above the line nor the `try`/`catch` around it ever ran, so **every**
  CJS consumer and **every** code path in the package was affected, not just
  callers of `resolveInstalledSpecVersion()`. Measured downstream: a walled
  enterprise runtime refused to boot because `@objectstack/organizations`
  resolves through this condition and the fail-closed tenancy wall correctly
  refuses to serve when the organization wall cannot load.
  
  **The fix** is `shims: true` in this package's `tsup.config.ts` — the same one
  line, for the same measured reason, already carried by `@objectstack/runtime`
  and `@objectstack/metadata-protocol`. tsup rewrites `import.meta.url` in the
  CJS output to a real `__filename`-derived URL, so both formats anchor on the
  module's own file and resolve the same `@objectstack/spec/package.json`. Both
  conditions now load and `resolveInstalledSpecVersion()` returns the identical
  value in each.
  
  No API, type or behaviour change, and the ESM half is untouched — measured
  rather than assumed: rebuilding with and without the shim, the emitted ESM code
  bytes are identical in every file, and the whole difference is the shared
  chunk's content-hashed **filename** (`chunk-DDDKWTSW.js` → `chunk-46MG4YHS.js`)
  and the `sourceMappingURL` line naming it. Chunk names are internal to the
  package; no `exports` target moves. Nothing an author writes moves either.
  
  **The class is now gated.** `pnpm check:dual-build-cjs-loads` (a step in the
  required **Build Core** job) parses every emitted CommonJS file and `require()`s
  every published `require` entry point in the workspace — 105 entries across 67
  packages — so the next package to leak ESM-only syntax into its CJS output
  fails at the commit that introduces it rather than in a consumer's release.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [40a93b5]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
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
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [4635f3e]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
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
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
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

## 17.2.0

### Minor Changes

- 8cc8401: **BREAKING (accept-set tightening)**: a by-id `update`/`delete` whose `options.where` carries predicate keys beyond `id` is now refused loudly instead of silently dropping the predicate (#11009).
  
  The by-id dispatch routes to `driver.update(object, id, …)` / `driver.delete(object, id, …)`, which bind ONLY the primary key — every other `where` key was discarded with no diagnostic. A compare-and-set written as `{ where: { id, status: { $in: [...] } }, multi: false }` therefore evaluated to nothing and the write landed unconditionally, reading exactly like a working conditional write. Measured on `better-sqlite3` through a real `ObjectQL` + `SqlDriver`: `SqlHttpOutbox.redeliver`'s terminal-status guard was inert, so a delivery row claimed `in_flight` mid-redeliver was reset anyway and the redelivery reported success while the in-flight attempt kept running.
  
  What changes, per call shape (`resolveEngineUpdateDispatch` / `resolveEngineDeleteDispatch`, so every pinned test double inherits the same verdicts):
  
  - A `where` naming a scalar `id` **and nothing else** is unchanged — by-id, with or without `multi: true` (the `LifecycleService` guarded-reap idiom keeps its per-record cascade path).
  - A `where` carrying a scalar `id` **plus other keys**, with a declared `multi: true` (id sourced from `where`): now routes to the **predicate path** (`driver.updateMany` / `driver.deleteMany`), which compiles EVERY `where` key — the compare-and-set spelling. Previously this dispatched by-id and dropped the extra keys.
  - The same shape **without** `multi: true` — and any by-id call via a scalar `data.id` beside extra `where` keys, `multi` or not (the payload id outranks `multi` per #5748 and cannot be demoted onto the predicate path): now **throws**, naming the keys the by-id path would have dropped. Previously it succeeded with the condition ignored.
  
  A caller hitting the new refusal decides which of two things it meant, and each is a one-line edit at the call site: declare the predicate path (`multi: true`) so the full `where` is honoured and the result is the matched count, or drop the extra `where` keys to keep an unconditional single-row write. Flow authors reach this through `update_record` / `delete_record` nodes whose `filter` names `id` plus other keys without declaring `multi` — those configs were silently unconditional before and refuse loudly now.
  
  `SqlHttpOutbox.redeliver` itself now rides the predicate path, and `MemoryHttpOutbox.redeliver` re-checks terminal status after its guard, so both `IHttpOutbox` implementations agree: a row claimed between redeliver's read and its write is NOT reset, and `redeliver` reports `DELIVERY_NOT_ELIGIBLE` instead of success.
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable surface is removed or renamed — no spec key, no export, no config field changes spelling, so `objectstack migrate meta` has nothing to rewrite and no ledger entry could serve an upgrader. The newly-refused call shapes were silently broken before this change (their declared condition was never evaluated); the refusal text itself names the two call-site choices, and choosing between them is a per-site intent decision (conditional vs unconditional write) that a mechanical rewrite must not make. -->
- 05bc692: `runRepositoryContractTests` gains two narrow options so the shared invariant
  table can be applied to `SysMetadataRepository` — the implementation that backs
  every production metadata write, and the one that had never been handed to the
  suite (#10420). Both are additive and optional; every existing call site is
  unchanged.
  
  - **`primaryType` / `secondaryType`** move the suite's two *fixture* metadata
    types (previously hard-coded `'view'` and `'object'`), defaulting to exactly
    those. This is a fixture knob, not an invariant knob: no clause is added,
    removed or weakened by moving it. It exists because an implementation may sit
    behind a write-authorization door keyed on the type —
    `SysMetadataRepository.assertAllowed()` refuses any type whose registry entry
    lacks `allowOrgOverride`, `'object'` included — so a hard-coded fixture type
    silently decided which implementations could be held to the table at all.
  - **`declaredDivergences`** records an issue-tracked exception to the table.
    It does **not** skip the clause it names — a skipped clause is
    indistinguishable from coverage in a green run, which is the one failure a
    shared contract suite must not have. It swaps in a clause that *pins the
    divergent behaviour*, so the suite reds the day the implementation starts
    conforming and whoever fixes it is told to delete the declaration in the same
    PR. Shrink-only, audited in the fixing direction, like the repo's other
    ledgers. The only member today is `resumableWatch` (contract invariant 6), and
    the only declaration is `SysMetadataRepository` — see #10842.
  
  Publishable behaviour is otherwise untouched: `packages/metadata-protocol` gains
  a test file only, and 32 of the suite's 34 clauses were already satisfied by
  `SysMetadataRepository` on the first run.
- f334d66: `MetadataRepository.watch()` — a numeric `since` now replays from the durable
  log, and what a bare `watch(filter)` owes is written into the contract.
  
  **`SysMetadataRepository.watch(filter, since)`** read `since` only as a drop
  filter on live events, so an event that had already committed was unreachable
  through `watch()` however low `since` was set — even though the repository holds
  a durable per-org `event_seq` log in `sys_metadata_history` and already reads it
  org-wide in `nextEventSeq()`. Invariant 6 of the repository contract
  ("`watch(_, since)` MUST replay all events with `seq > since` before delivering
  live events") was therefore unimplemented in the repository backing every
  production metadata write. It now replays through that same query, using the
  row-to-event mapping extracted out of `history()`. The live listener is
  registered before the durable read is issued and a set of delivered `seq`
  numbers closes the replay-to-live seam, so an event committing mid-read arrives
  exactly once; a failed durable read is raised to the consumer rather than
  degraded into a silent live-only tail.
  
  **No behaviour change for a `watch()` with no `since`** — deliberately. Both
  in-repo production subscribers (`MetadataManager.startRepositoryWatch()` and
  `MetadataCache.start()`) attach that way, and replaying for them would push an
  org's entire history through cache invalidation and HMR as "this just changed"
  at every attach.
  
  **Contract text (`@objectstack/metadata-core`, `repository.ts`).** Invariant 6
  now states its own boundary: a `watch()` with no `since` is owed **live events
  only**; an implementation MAY additionally deliver events that had already
  committed, but a caller MUST NOT rely on it, and a caller that needs the
  already-committed prefix passes a numeric `since` or reads `history()`. That
  half was previously unwritten and load-bearing — "no `since` replays
  everything" existed only as `InMemoryRepository`'s implementation, and the
  shared contract suite silently depended on it.
  
  **If you run `runRepositoryContractTests` from
  `@objectstack/metadata-core/testing` against your own implementation**, one
  clause changed shape. `watch filters by type and name` (which wrote twice, then
  opened a watch and expected the match back) is replaced by `watch filters by
  type and name — over the live stream`, which opens the subscription first and
  writes after. FROM: an implementation passed by replaying its whole matching log
  on a bare `watch(filter)`. TO: it passes by delivering, and filtering, the
  events that commit after the subscription is established. An implementation that
  replays as well still passes — the new clause asserts the floor, not the
  maximum. If yours only replayed and never delivered live events, it was relying
  on unspecified behaviour and now needs a live path.
- 2810695: **BREAKING (accept-set tightening)**: a by-id `update` whose truthy scalar `options.where.id` names a DIFFERENT row than the truthy scalar payload `data.id` is now refused loudly — `UPDATE_ID_MISMATCH`, HTTP 400 — instead of silently binding the payload row and discarding the `where.id` predicate (#11142).
  
  `update(obj, { id: 'rec_1', title: 'x' }, { where: { id: 'rec_2' } })` used to write `rec_1` with no diagnostic: the caller declared "update rec_1 where id = rec_2" — a condition that can never hold — and the by-id path dropped the losing spelling exactly the way #11009's extra `where` keys were dropped. This was the one unhonoured-predicate shape #11009's refusal deliberately left standing, because refusing it partially reverses the #5748-pinned verdict (`a SCALAR data.id still wins over a scalar where.id`). The maintainer ruling on #11142 (2026-08-23) authorizes that reversal for the UNEQUAL truthy scalar shape only.
  
  What changes, per call shape (`resolveEngineUpdateDispatch`, so every pinned test double inherits the same verdict):
  
  - `data.id === where.id` (both truthy scalars) is **unchanged** — by-id. This is the normal REST spelling: the ingress folds the path id into the payload, so redundant-but-agreeing pairs are routine.
  - `data.id` and `where.id` both truthy scalars and **different** — including differing only in type, e.g. `42` beside `'42'` — now **throws** `UPDATE_ID_MISMATCH` with `status: 400`, naming both ids. A declared `multi: true` does not rescue the call (the payload id outranks `multi` per #5748, so the contradiction stands). Previously the write landed on the payload row with the condition silently ignored.
  - A **falsy** scalar `where.id` (`0`, `''`) beside a payload id is unchanged (a falsy id identifies no row on this ladder, so there is no second row address to conflict with), and a **non-scalar** `where.id` (`{ $in: [...] }`, an array, `null`) beside a payload id keeps its #5748 by-id verdict — widening over either is a separate decision, deliberately not taken here.
  
  A caller hitting the new refusal wrote two row addresses and meant one of them; each fix is a one-line edit at the call site: make the two ids equal (or drop `where.id`) to keep addressing the row by the payload id, or remove `id` from the payload to address the row by `where.id`. The refusal is decorated with `code: 'UPDATE_ID_MISMATCH'` and `status: 400` on the thrown error (registered in the ADR-0112 error-code ledger; the spec's `ErrorCode` union gains the member), so REST callers get a located 400 instead of a sanitised 500, and doubles pinned to `assertEngineUpdateDispatch` throw the identical envelope.
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable surface is removed or renamed — no spec key, no export, no config field changes spelling, so `objectstack migrate meta` has nothing to rewrite and no ledger entry could serve an upgrader. The newly-refused call shape was a self-contradictory input whose declared condition was never evaluated; deciding which of the two ids the caller meant is a per-site intent decision a mechanical rewrite must not make, and the refusal text itself names both call-site fixes. -->

### Patch Changes

- 26f3588: **Fix:** the REST `/meta` doors now decide **organization scope on the folded type**, never on the raw URL spelling (#10340).
  
  Storage folds `/meta/:type` through `META_URL_TO_SINGULAR` — the complete spelling map — while the doors' scope predicate (`declaresOrgOverride`) tolerates only the manifest-collection spellings. For the two registry-derived spellings, `translations` and `email_templates`, the doors therefore read and wrote **env-wide** where the singular twin was org-scoped: an org-active author's `PUT /meta/translations/:name` landed an env-wide row their own org-scoped read then shadowed (persisted, receipted as live, served by nothing), and `GET` under one spelling answered a different partition than the other — one item, two namespaces, addressed by spelling (#4432 / #7894's defect one layer down).
  
  - All nine `/meta` org-scope call sites (list, single read, layers view, compound read, save, compound save, delete, publish, rollback) fold the segment through `canonicalMetaUrlType` **before** calling `organizationIdForMetaRead` / `organizationIdForMetaWrite`, exactly as `metadata-url-spelling.ts` mandates: folding happens at the boundary and only there.
  - The `GET /meta/:type/:name/published` code-store fallback folds too — the smaller second site of the same class: it reads a registry keyed by canonical types, so a recognised plural of a code-published item answered 404 while the singular answered 200.
  - **Deliberately unchanged:** `GET /meta/_drafts` still applies no fold (it filters by the draft row's *stored* type, which is canonical because the protocol folds on save), the request `type` handed to the protocol stays the raw segment (the protocol owns its own fold), and `declaresOrgOverride` does **not** absorb the URL map — a predicate below the boundary consuming the URL spelling contract is the repair #7894 forbids. `@objectstack/metadata-core` changes are documentation and pins only: the predicate's header no longer claims parity with the protocol's normalization (measured false), and new tests pin both the composed fold→predicate contract and the predicate's deliberate limit.
  
  No stored rows move: rows previously minted env-wide through a plural spelling stay env-wide and keep serving org-less callers (and org-active callers until an org overlay exists), which is the same layering the singular spelling always had.
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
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

## 17.1.0

### Patch Changes

- b6c7690: fix(rest): org-overridable metadata is served back by every `/meta` read door, not just persisted (#9454)
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable key is
  added, renamed, retired or tombstoned. One new exported predicate in
  `metadata-core` (`organizationIdForMetaRead`), one widened optional request
  member on an existing protocol method (`getMetaItemCached`'s `organizationId`),
  and caller-side threading in `packages/rest`. The accept/reject behaviour of
  every write door is unchanged — this card is read-side only. -->
  
  A runtime `PUT` of an org-overridable metadata type — `view`, `dashboard`,
  `report`, `translation`, `email_template` — answered **200** with a receipt
  reporting `state: 'active'` plus a version and sequence number, **persisted the
  row with its `organization_id`**, and was then served back by **nothing**: the
  direct `GET` answered 404, the scoped listing was unchanged, the unfiltered
  listing was missing it, and the browser rendered an empty view or "Dashboard Not
  Found". The platform reported success in the same breath as not delivering the
  work, which is declared ≠ enforced in the direction hardest for an author to
  notice — the write path says everything worked.
  
  **The write door was correct as-is.** The row really is persisted, so the
  receipt is truthful; this was persisted-but-not-served, never a silent write
  no-op. **The overlay-resolution layer was correct too**, and type-agnostic:
  `getMetaItem` resolves `(orgId ? findOverlay(orgId) : undefined) ??
  findOverlay(null)`, `getMetaItems` unions both scopes under org-wins precedence,
  and `getMetaItemLayered` even reports `overlayScope`. The defect was that the
  REST read doors **never stated the scope**, so every one of them asked for the
  env-wide partition and the org partition was never consulted.
  
  **The repair is one registry-derived predicate, threaded at the read doors.**
  `organizationIdForMetaRead` joins `organizationIdForMetaWrite` in
  `metadata-core`, deriving from the same `allowOrgOverride` registry flag, so
  read scope and write scope cannot drift and a registry entry flipping the flag
  moves both doors together. It is threaded through the **already-memoised**
  `resolveExecCtx`, so no new per-request organization resolution is introduced.
  
  ⛔ **Not a bare `ctx?.tenantId` at each site**, and the reason is measurable
  rather than stylistic: deployments predating the #6190 ruling hold **phantom
  org-scoped rows for types the registry declares non-overridable** (the runtime
  used to stamp `organization_id` on every type). Boot hydration deliberately
  walks past those rows, so they are dead. A read door naming the org for *every*
  type would resolve them again — serving, on the read side, a document that
  vanishes at the next restart.
  
  **`getMetaItemCached` gains an `organizationId` member** — it was the only meta
  read verb that could not express one, having hard-coded a two-key delegation to
  `getMetaItem`. The organization is also folded into its **ETag**. The mechanism
  differs from `locale` and the difference is stated rather than glossed: `locale`
  is invisible to the hash (the body is translated after the validator runs), so
  folding it in was the only way it could vary the validator at all, whereas the
  org-resolved document *is* the thing hashed. No cache leak is claimed — the
  directive is `private, no-cache` and there is no server-side cache entry keyed by
  type+name. It is folded in because that makes scope a **declared** property of
  the validator instead of an emergent property of the body.
  
  **Both REST branches are fixed, which is the half-fix this card could easily
  have shipped instead.** `view` and `dashboard` share one mechanism but reach it
  through two different arms: `view` takes the cached arm (`getMetaItemCached`),
  while `dashboard` bypasses the cache via `isDashboardType` and takes the
  uncached arm. Both omitted the org, so a fix applied to one arm would have
  fixed exactly one type while the receipt kept claiming success for the other.
  The scope is now resolved **above** the fork, so the two arms cannot disagree.
  
  The regression proof drives real REST routes against a real protocol over a stub
  engine — write-then-read agreement on **one boot**, for all five types, through
  both arms. Its most important assertions are the ones that do **not** merely
  check the item comes back: an org-less caller and a **second organization** must
  each be refused it. An org-blind overlay fallback would satisfy every other
  assertion in the file while matching an arbitrary tenant's row.
- 845e164: fix(metadata-protocol): a package publish refused by the namespace-prefix rule now leaves an audit row per violation (#8595)
  
  `publishPackageDrafts` refuses a whole batch pre-flight when an object draft's
  name is missing its package namespace prefix (ADR-0028). That refusal returns
  ABOVE the batch's `engine.transaction()`, so it reached neither the post-commit
  `allowed` rows nor the rollback handler's `batch_aborted` row: it wrote nothing
  to `sys_metadata_audit` at all. The compliance consequence is the defect — a
  package rejected for a bad object name was **indistinguishable in the trail from
  a package nobody ever pressed Publish on**, so a compliance query could not tell
  a refused publish from one that never happened.
  
  Each violation now leaves its own `publish` / `denied` row keyed on the
  offending draft's `(type, name)` — the tuple `auditMetaItem` reads, so the
  refusal is visible on that item's own audit-log tab via
  `GET /api/v1/meta/:type/:name/audit`. The row carries the violated rule
  (`namespace_prefix`) as its `code`, and the rule's actionable message as `note`.
  Rows are keyed on the draft's own organization scope, matching the promoted
  rows: an env-wide draft audits env-wide even when the publishing session carries
  an active org.
  
  One row per violation rather than one per batch: a pre-flight refusal names N
  violating items and no single causal one, so a batch-level row would have had to
  mint a synthetic identity — exactly what the `batch_aborted` row declines to do
  for its own unattributable case.
- 1a7f907: fix(metadata): a package publish refuses a draft stored under a non-canonical metadata type, and the ADR-0010 audit writer asserts its `type` instead of folding it (#8908)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable is
  renamed, retired or tombstoned — no spec key changes shape, so there is no
  conversion to register. Two accept sets are narrowed at runtime (the batch
  publish's pre-flight, and `recordMetadataAudit`'s `type` argument), and two
  error codes are added to the ADR-0112 ledger. The rows this refuses are
  pre-#7894 residue that no current writer can mint. -->
  
  **Two tightenings, one card, because they are the same defect at two layers.**
  
  `publishPackageDrafts` reads `sys_metadata` rows **at rest**, so #7894's `/meta`
  boundary fold never reached it. `promoteDraftForPublish` folds the stored
  spelling through `PLURAL_TO_SINGULAR` — the *manifest-collection* map, which
  legitimately omits types that are not stack collections. For those the fold is a
  **no-op**: the lookup key equals the stored spelling, the draft resolves, and the
  publish mints an ACTIVE row in the namespace `PUT /meta/field/…` answers
  403 NOT_OVERRIDABLE for. Measured on the card with the real repository over a
  stub engine:
  
  ```
  publishPackageDrafts({ packageId: 'app.demo' })
    → { success: true, publishedCount: 1, published: [{ type: 'fields', name: 'legacy_field' }] }
  active row: { type: 'fields', name: 'legacy_field', package_id: 'app.demo' }
  audit row:  { type: 'fields', name: 'legacy_field', outcome: 'allowed', code: 'ok' }
  ```
  
  Every registry read and every compliance query on `field` misses an item the
  platform just reported as published — the #4432 shadowing shape, minted at
  publish time instead of at the URL, and the last route by which a pre-#7894 row
  could be re-promoted rather than migrated.
  
  **1. The publish refuses it, at the pre-flight, batch-atomically.** Same shape as
  the ADR-0028 namespace-prefix gate that already stands there: found before
  anything is promoted, failing the whole batch (`publishedCount: 0`,
  `published: []`) rather than publishing the healthy siblings around it, with one
  audit row per violation. The refusal names the row, names the canonical type, and
  states the re-author path; `failed[].code` is the new
  `STORED_TYPE_NOT_CANONICAL`, and the audit column's spelling is
  `stored_type_not_canonical`.
  
  The rule is **derived, not a list**: a spelling the platform's URL/registry map
  folds elsewhere *and* the manifest map leaves unchanged. Against the real maps
  that is **six** spellings — `fields`, `seeds`, `external_catalogs`,
  `externalCatalogs`, `translations`, `email_templates` — where the card named
  four; the last two would have been missing from any hand-written list, and a
  newly declared type that never reaches the manifest map is covered on the day it
  is declared. A manifest-**present** plural (`objects`) is deliberately *not* in
  the class: it is already fail-closed at the promote (`NO_DRAFT`, batch aborted)
  and keeps that verdict.
  
  ⛔ Deliberately **not** included: migrating the row (a `_migrate-stored` /
  boot-reconciliation conversion). That was the other option on the card and is
  explicitly unruled — it stays available as a follow-up with its own appetite.
  
  **2. `recordMetadataAudit` refuses a non-canonical `type` (`AUDIT_TYPE_NOT_CANONICAL`)
  instead of folding it.** The writer used to open with
  `type: PLURAL_TO_SINGULAR[entry.type] ?? entry.type` — a lenient consumer, and a
  **tolerant-and-incomplete** one: the fold read the same manifest map, so the
  compliance trail came out canonical for the 29 types that never needed it and
  non-canonical for exactly the ones that did. Ruled the same direction as the
  refusal above: **fold at the boundary, assert at the writer.** Every call site
  that builds a row out of an at-rest `type` — all of them on
  `publishPackageDrafts` — now folds with `canonicalMetaType`; the `/meta` routes
  were already canonical by the time they got there. The throw sits **outside** the
  writer's best-effort `try`, because inside it the method's own `catch` would
  degrade the assert into a `console.warn`.
  
  The assert cannot refuse a canonical type (no canonical spelling folds
  elsewhere — 33 of 33, measured) nor a plugin-registered or otherwise
  unrecognised kind (`canonicalMetaType` is the identity for anything the static
  map does not carry), so it narrows the accept set without closing it.
  
  **Reachability was enumerated before the assert landed**, as the ruling required:
  `recordMetadataAudit` is private to `protocol.ts` with 11 call sites, `sys_metadata`
  rows have exactly one producer in the repository (`saveMetaItem` → `repo.put`,
  post-fold), and no current write path can mint a non-canonical stored type. The
  only non-canonical types that ever reached an audit write came from the batch
  publish's at-rest rows, which is what the boundary folds now cover.
  
  Also fixed, as a consequence of that fold rather than as a separate change: on
  the batch route `getEffectiveLock`'s overlay limb was queried with the raw stored
  spelling, so an ADR-0010 `_lock` carried by the canonical active row was looked
  up under a `type` no row has and came back `'none'` — the verdict "the author
  declared no protection". That is the batch twin of the hole #8769 closed on
  `publishMetaItem`.
- 7fc01db: REST `/meta` write doors now carry the caller's organization, so audit rows are no longer stamped environment-wide
  
  `PUT /meta/:type/:name` (both arities), `DELETE /meta/:type/:name`,
  `POST /meta/:type/:name/publish` and `POST /meta/:type/:name/rollback` passed no
  organization, so every `sys_metadata_audit` row a REST-authored metadata write produced was
  stamped `organization_id: null`. Composed with the scoped audit read shipped alongside it —
  which returns own-org rows **plus** environment-wide ones, a limb that is required rather
  than optional — that left every REST-authored audit row readable by every tenant, carrying
  its `actor`, `note`, `lock_state` and `request_id`. The read side could not close this: the
  rows were genuinely unscoped, so no filter could separate them.
  
  The organization is taken from the execution context these doors already resolve, and is
  threaded through `organizationIdForMetaWrite` — the same registry-derived predicate the
  runtime `/metadata` dispatcher uses. Types the registry declares `allowOrgOverride: true`
  (`view`, `dashboard`, `report`, `translation`, `email_template`) now scope both the overlay
  row and its audit row to the caller's organization; every other type continues to write
  environment-wide, because its write genuinely is environment-wide and the protocol refuses
  an org-scoped write for it. `null` is now reserved for writes that really are
  environment-wide.
  
  Two behaviour changes ride along, both required for the fix to be usable rather than
  separate improvements: `publish` and `rollback` resolve their row through the organization,
  so scoping the save without scoping them would have broken the draft → publish loop; and
  `GET /meta/:type/:name/published` is now organization-scoped (organization-first, then
  environment-wide), without which it would answer 404 for an item the same caller had just
  published through the same transport.
  
  `organizationIdForMetaWrite` / `declaresOrgOverride` moved from `@objectstack/runtime` into
  `@objectstack/metadata-core` so both doors share one implementation — `@objectstack/rest`
  cannot import from `runtime`, which depends on it. Runtime behaviour is unchanged.
- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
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
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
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
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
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
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0

## 17.0.0

### Major Changes

- 65f184b: fix(metadata)!: `sys_metadata_history.recorded_by` stores NULL, not the sentinel string `'system'` (#4556)

  `recorded_by` is declared `Field.lookup('sys_user', { readonly: true })` — a
  foreign key. The write path filled it with `actor ?? 'system'`, so every
  metadata write without a caller actor (boot sync, migration, an internal call)
  stored the **string** `'system'` in a column whose declared type says "the id
  of a `sys_user` row". No such row exists, and `SystemUserId.SYSTEM`
  (`'usr_system'`) is not auto-provisioned on the current runtime either, so the
  value resolved to nothing under any reading. Any consumer that read the field
  by its declaration — `expand`, an owner column in a report, an audit timeline
  showing "who changed this" — got an id that could not be dereferenced.

  It had already cost twice. #4441 had to exempt every `readonly` field from the
  write-path referential-integrity check, because otherwise ordinary metadata
  authoring (package create / publish / clone) was rejected. #4551's
  dangling-reference audit had to skip the same set for the same reason. The
  field ended up the platform's only reference column that is neither enforced
  nor audited.

  **The fix is on the write path, not the declaration.** `recorded_by` stays a
  `lookup('sys_user')`; an actor-less write now stores `NULL`, and `NULL` means
  "system-initiated (boot sync, migration, scheduled job)" — the standard
  expression of "no link", and already what this column's `set_null` delete
  behaviour means. No magic system-user account (a row that can never sign in yet
  holds an identity is a new security surface), and no `actor_kind` companion
  column.

  **Breaking — the repository contract is now explicitly nullable.**

  | Surface                                   | Before   | After                                 |
  | :---------------------------------------- | :------- | :------------------------------------ |
  | `PutOptions.actor`, `DeleteOptions.actor` | `string` | `string \| null` (still **required**) |
  | `MetadataEvent.actor`                     | `string` | `string \| null`                      |
  | `MetadataItem.authoredBy`                 | `string` | `string \| null`                      |

  `actor` stays required rather than becoming optional on purpose: every call
  site must state which of the two it is, so a forgotten actor cannot silently
  become a fake foreign key. Migrating a caller:

  - **Writers** — passing a real identity: unchanged. Passing `'system'`, `''`,
    or a label to satisfy the type: pass `null` instead.
  - **Readers** — `event.actor` and `item.authoredBy` can be `null`. Handle it at
    the point of display (`actor ?? 'System'` in a UI string is fine — the fix is
    that the _stored_ value no longer lies, not that no label may ever be shown).

  Two read paths also stopped inventing a value: `SysMetadataRepository.history()`
  and `getByHash()` rendered an absent actor as the string `'unknown'`, which is
  indistinguishable from a real user id to anything that resolves the field. They
  now surface `null`.

  **Existing rows: `os migrate recorded-by`.** The stored `'system'` values are
  rewritten to `NULL` by a new command, which runs the conversion through the
  ADR-0119 D2 migration journal (chunk-atomic, resumable via `os migrate resume`).
  It is a dry run by default and safe to re-run — it selects only rows still
  holding the sentinel, so a second `--apply` converts nothing.

  The rewrite is **semantically equivalent, not a reinterpretation**: this column
  has only ever held that one sentinel, written by exactly one expression
  (`actor ?? 'system'`), and both spellings mean "no actor" — only `NULL` is
  expressible in the declared type.

  Deliberately unchanged: `sys_metadata_audit.actor` is a `text` column whose
  declaration already says "user id, system id, or `'system'`", so its `'system'`
  default is honest and stays. The #4441 `readonly` narrowing and the #4551 audit
  skip also stay — see the PR for why they are still correct.

- ce92674: feat(spec)!: retire the standalone `validation` metadata kind (#4509, ADR-0088)

  A validation rule authored as its own artifact bound to nothing and gated no
  write. `ValidationRuleSchema` carries **no object-binding key** — no `object`,
  no `objectName` — and all six variants are `strictObject`, so an author could
  not supply one either. No merge step existed. The only code that expected such a
  key was a reference-tracker row scanning a field the schema would have stripped.
  Meanwhile the engine evaluates exactly one shape: the object's own
  `validations[]` array, on insert and on every matched update row.

  So a rule created through the standalone door — a `*.validation.ts` file, or
  Studio's Validations list — parsed, saved, reported success, and intercepted
  nothing. Including a `state_machine` rule, which ADR-0020 routes through this
  same vocabulary: an author could believe they had locked down record state
  transitions and have changed nothing at all.

  Under ADR-0088 the kind fails the admission test on its first clause: a rule has
  no independent lifecycle, because it only means something against an object. And
  unlike the sibling disconnects closed in this batch, it could not be bridged into
  one — the shape has nowhere to name its object.

  **The rule vocabulary is untouched.** `ValidationRuleSchema` and all six
  variants are unchanged and fully live; the engine's evaluation path is not
  modified by this change. It is the _kind_ that was inert, not the schema. The
  liveness ledger keeps governing it through the gate's `SPEC_ONLY_SCHEMAS`
  override (alongside `webhook` and `query`), because an ungoverned live schema is
  exactly how the next drift would hide.

  **Migration.** Move the rule into the owning object's `validations:` array — the
  rule body is identical, same schema, same six variants:

  ```ts
  // before — a standalone *.validation.ts, which never ran
  export default defineValidation({ name: 'amount_positive', type: 'script', … })

  // after — on the object, where rules are evaluated
  ObjectSchema.create({
    name: 'invoice',
    validations: [{ name: 'amount_positive', type: 'script', … }],
  })
  ```

  Removed: the registry entry (and its `*.validation.ts` / `*.validation.yml`
  patterns), the `MetadataTypeSchema` member, the metadata-core lockstep enum
  member, the schema-map entry, the create seed, Studio's Validations nav item and
  its hand-crafted form, and the dangling reference-tracker row. Standalone rows
  already in `sys_metadata` are left alone — they were never evaluated, so nothing
  changes behaviorally.

### Minor Changes

- f5a4ef0: refactor!: ADR-0112 batch 2 — sweep the lowercase error-code emitters (#4003)

  Continues #3841 per ADR-0112. Batch 1 (#3988) settled the vocabulary and closed
  the set; this batch moves the emitters that still spoke lowercase `snake_case`
  onto it.

  **Wire-visible change.** Error codes on these surfaces change spelling. Generic
  conditions collapse onto the standard catalog rather than keeping a synonym:
  `unauthorized`/`unauthenticated` → `UNAUTHENTICATED`, `forbidden` →
  `PERMISSION_DENIED`, `not_found` → `RESOURCE_NOT_FOUND`, `internal` →
  `INTERNAL_ERROR`, `unavailable` → `SERVICE_UNAVAILABLE`, `not_supported` →
  `NOT_IMPLEMENTED`, `bad_request` → `INVALID_REQUEST`. Domain conditions get codes
  registered in `ERROR_CODE_LEDGER` (`MARKETPLACE_STORAGE_FAILED`,
  `PLUGIN_MANIFEST_INVALID`, `ITEM_LOCKED`, `DELIVERY_NOT_ELIGIBLE`, …). Swept:
  `cloud-connection`, `plugin-auth`, `hono`, `metadata-protocol`, `rest`,
  `service-messaging`, `service-automation`, `trigger-api`.

  Branch on `error.code` values rather than pattern-matching their case: the
  console's fix for the same rename (objectui#2977) reads codes case-insensitively
  for exactly this reason, and that is the pattern to copy in your own consumers if
  you support servers on both sides of the change.

  **Four routes stop putting a code in the message slot.** The webhook redeliver
  route, the API-trigger webhook, and two `rest` routes answered
  `{ success: false, error: '<code>', message }` — the code occupying `error`, the
  declared object envelope nowhere. They now emit `error: { code, message }`, and
  three API-trigger branches gained a message they never had. Clients reading
  `body.error` as a string on those routes must read `body.error.code`.

  **`ConnectorErrorCategory` / `ConnectorRetryStrategy`** (ADR-0112 D9a):
  `@objectstack/spec` exported two mutually incompatible `ErrorCategory` types and
  two `RetryStrategy` types. The connector-side pair is renamed; importers of the
  `integration` subpath update the name. Side effect: the api-side `ErrorCategory`
  and `RetryStrategy` now appear in the generated API reference at all — the name
  collision had been silently dropping them.

  **`OAUTH_REGISTER_FAILED` replaces an unbounded code source.** The OAuth client
  registration route put better-auth's arbitrary `body.error` string straight into
  `error.code`. The code is now ours and the upstream discriminator moved to
  `details.upstreamError`.

  **Not swept, deliberately.** `sys_metadata_audit.code` keeps its lowercase values
  (ADR-0112 D6b): it is persisted audit history, and the same column holds
  non-error outcomes (`ok`, `lock_override`). Diagnostics records that ship inside a
  200 keep theirs (D6c), as do field-level codes (D6, #3977) and the CLI's
  `--json` output contract.

  A `check:error-code-casing` CI guard now fails on a new lowercase literal in a
  code position, since the ledger's casing rule can only police codes that someone
  registers.

- 121852d: Metadata-plane FLS: the ADR-0106 D4 read exemption is now **derived** from the #6603 write-capability gate, so "whoever can write a schema can see all of it" is enforced by construction (#7020).

  The two sets used to be maintained separately and were in fact different: the write gate demands `manage_metadata`, while the D4 exemption listed `studio.access` / `setup.access`. They met only on the shipped `admin_full_access` set, which carries all three — so the invariant #6603's ruling stated held by coincidence, not by construction. A caller holding `manage_metadata` alone passed every metadata write gate and still read a **masked** object schema, and its GET, edit and PUT round trip then deleted the fields it was never shown.

  `OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES` is now the union of two named halves — `OBJECT_SCHEMA_WRITE_CAPABILITIES` (the write gate's key, spelled once) and `OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES` (`studio.access` / `setup.access`) — both newly exported from `@objectstack/metadata-core`.

  **Behaviour change:** a caller holding `manage_metadata` now reads object schemas unmasked on every schema-serving exit. This widens read access for that cohort and is the ruled intent (maintainer, 2026-08-10). The derivation is one-directional: no principal loses read access, and the `/packages` read cohort (#7033 / #7023) keeps its own separately-ruled set.

- c7e7900: fix(metadata-core,metadata-fs): hash the serialized form, so `put().version` identifies the bytes actually stored (#7856)

  `hashSpec` canonicalised a `Date` to `{}`, because `canonicalize` walked a
  value's own enumerable keys and a `Date` has none. `JSON.stringify` — what every
  repository actually writes — turns the same `Date` into an ISO string. So the
  hash of the in-memory spec and the hash of the bytes on disk were **different
  hashes for the same item**, and the version handed back to a caller did not
  identify what had been stored.

  Measured on `main`, one spec carrying one `Date`:

  ```
  canonicalize(in-memory) : {"createdAt":{},"label":"Home"}
  JSON.stringify (bytes)  : {"label":"Home","createdAt":"2024-01-01T00:00:00.000Z"}
  ```

  `canonicalize` now honours `toJSON` exactly as `JSON.stringify` does —
  consulted once per position, its result serialised as-is and never
  re-consulted — which makes a new guarantee true by construction:

  ```
  canonicalize(x) === canonicalize(JSON.parse(JSON.stringify(x)))
  ```

  **Both repository implementations were wrong, in different places**, which is
  why the fix is one function rather than two patches. `FileSystemRepository`
  broke `put().version === get().hash`: it hashed the spec it was handed, wrote
  `JSON.stringify` of it, and re-hashed the parse on the way back out.
  `InMemoryRepository` broke the repository contract's invariant 4
  (`item.hash === hashSpec(item.body)`): it stores `body` already serialised
  (`clonePlain`) while hashing the in-memory spec, so the item it returns
  disagreed with its own hash. `SysMetadataRepository` inherits the fix through
  the same function.

  Downstream, an incoherent version meant a repository could report an
  `{op:'update', actor:'fs'}` for a file nothing outside the process had touched:
  the head index held a hash the disk could never reproduce, so re-reading one's
  own write looked like somebody else's edit. That surfaces without any watcher —
  a restart rebuilds the index from disk and the version the caller was handed no
  longer matches it.

  **Ordinary specs hash exactly as before, and this is not a migration.** The new
  path diverges only at a position carrying a callable `toJSON`; a graph without
  one is byte-identical through `canonicalize`. Verified against this repository's
  entire checked-in JSON corpus — 1973 files hashed under both the old and the new
  implementation, **0 hashes changed** — and the `hashSpec({})` regression guard
  in `metadata-core` is unmoved. Stored versions for ordinary specs keep their
  meaning. Versions for `toJSON`-carrying specs do change, and those are exactly
  the versions that never identified their stored bytes in the first place.

  Also supported as a consequence: a class instance with a `toJSON` now hashes as
  whatever it serialises to, rather than as its private fields. One without a
  `toJSON` still hashes as its own enumerable keys — which is what
  `JSON.stringify` writes for it.

  The pin is table-driven and lives in the shared repository contract suite, so
  every `MetadataRepository` implementation is held to it: `Date` at a key, `Date`
  under an array index, a class whose `toJSON` yields a string, an object literal
  carrying its own `toJSON`, a nested case, and a plain-JSON control row that
  proves the fix did not simply change every hash.

- 3670cf9: feat(metadata-core, objectql): machine-readable provenance for injected system columns — one authoritative answer to "is this column actually provisioned by the platform?" (#7865)

  `applySystemFields` injects the platform anchors (`organization_id`,
  `owner_id`, `owning_business_unit_id`, the audit family) into every object that
  has not opted out — **including federated ones** (ADR-0015 `external`), for
  which the platform provisions no storage: `Engine.syncObjectSchema` returns
  early and issues no DDL. On such an object those anchors exist in the
  registered schema and nowhere else, and a predicate over one degrades silently
  on SQLite (unresolvable identifier → string literal → constant-false: HTTP 200,
  zero rows, no error). Three consumers had independently re-derived that fact
  (engine `DriverOptions.tenantId` withholding, plugin-security's Layer-0 phantom
  guard, plugin-sharing's proposed `owner_id` twin).

  Per the 2026-08-12 maintainer ruling (direction B), the injection keeps running
  and the injected anchors now carry a machine-readable provenance marker, spelled
  as an exported derivation in `@objectstack/metadata-core` (re-exported by
  `@objectstack/objectql`, the injecting registry):

  - `platformProvisionsStorage(def)` — `false` exactly for ADR-0015 `external`
    objects (the same predicate `syncObjectSchema` routes by, exported once).
  - `resolveInjectedColumnProvenance(def, column)` —
    `'author' | 'injected-provisioned' | 'injected-unprovisioned' | 'absent'`;
    `'injected-unprovisioned'` is the marker: the platform's own injected anchor
    with no storage behind it.
  - `unprovisionedInjectedColumns(def)` — the enumerable form.

  The marker is deliberately **not** a `provisioned: false` key on the field
  definitions: `FieldSchema` is strict (an undeclared key would stamp
  `_diagnostics: { valid: false }` on every served federated object, and
  declaring it would hand authors a forgeable switch over their own tenant wall),
  and the anchor definitions are read by exact identity in the #4326 round-trip
  strip and plugin-security's Layer-0 guard — a data key would flip both. No
  document byte changes anywhere: registered, served (`/meta`), or stored. The
  existing consumer guards are unchanged and converge on this API opportunistically
  as they are next touched, per the ruling.

  An author-declared column of the same name — including a real remote
  `organization_id` on a federated object — answers `'author'`, never the marker,
  so a consumer acting on the marker can never suppress a tenant wall the author
  deliberately made real. Any inexact match fails toward `'author'`: toward
  enforcement, never exposure.

- 5e247fd: fix(metadata-protocol): a `/meta` object read serves the effective runtime schema, whichever layer answered (#6562)

  `GET /api/v1/meta/object/:name` answered a **different set of fields** depending
  on which link of its resolution chain produced the answer, for the same object:

  - **registry-backed** → the schema AFTER `applySystemFields`, so it carried the
    injected system columns — `created_at`, `created_by`, `updated_at`,
    `updated_by`, `organization_id`, `owner_id`, `owning_business_unit_id` — even
    when the author declared none of them;
  - **overlay-backed** (a `sys_metadata` customization row, or a MetadataService
    body) → the stored document VERBATIM, so every one of those columns was simply
    absent.

  Whether an object carries an overlay is invisible to the caller, so the same
  request reported the platform's own columns or not, and nothing in the response
  said which had happened. `/meta` is the machine-readable contract clients and AI
  authors code against: an author reading an overlay-backed object saw no
  `created_at` / `owner_id` / `organization_id` and reasonably concluded the
  columns do not exist — while every one of them is real in the database,
  filterable, orderable, and enforced read-only on write.

  **Every `/meta` object read exit now serves the effective schema.** The
  single-item read, the list, the cached/ETag branch, both draft reads and the
  layered read's `effective` layer all report the injected columns, with the same
  `readonly` / `system` markers the engine enforces (`owner_id` stays
  `readonly: false` — ownership is transferable). This is the presence half of the
  seam #4513 closed the value half of.

  Three things deliberately did **not** change:

  - **`?layers=1`'s `overlay` layer stays byte-verbatim.** Injection happens at the
    read exits only, so Studio's "what you customised" diff never shows a column
    nobody wrote. Only `effective` is injected.
  - **A `GET` → `PUT` round-trip still persists a byte-identical body** (#4326).
    The write path gained the strip counterpart: a field byte-identical to the
    platform's own definition is removed again on save, so a served document handed
    straight back stores exactly what it stored before — same checksum, same
    history diff. A declared `owner_id` carrying the author's own label is _not_
    the platform's definition and survives untouched.
  - **A declared system column stays the author's.** Injection only ever adds a
    column nobody declared; it never rewrites one that was.

  Which columns an object carries is `resolveInjectedSystemColumns`
  (`@objectstack/spec/data`, #5378) — the same derivation `applySystemFields`
  consumes — so every opt-out (`systemFields: false`, `managedBy: 'better-auth'`,
  `systemFields.audit`/`.tenant`, `tenancy.enabled: false`, the per-tier
  `ownership` table, the `sys_*` namespace) is answered in one place and re-derived
  in none. **What** each column looks like moves to `@objectstack/metadata-core`
  (`AUDIT_FIELD_DEFS` and the three tenancy/ownership anchors, re-exported from
  `@objectstack/objectql` so the symbols still resolve there) — the same relocation,
  for the same dependency cycle, as the audit-governance table in #4513:
  `@objectstack/objectql` depends on `@objectstack/metadata-protocol`, so the read
  path could not import the definitions from the registry that provisions them.
  One table now feeds the injection pass and the read exits, so they cannot drift.

  One key is deliberately not carried onto a served document: `organization_id`'s
  `indexed`. It is not a `FieldSchema` key — removed in the 16.x line (#2377,
  ADR-0049) and rejected by name by the strict schema — and its only consumer is
  `driver-mongodb`'s schema builder, which reads the registered schema and never a
  served document. It stays at the injection site; that the registry-backed read
  answers `_diagnostics: { valid: false }` because of it is filed as #6810.

- a954634: feat(meta): object schemas served by `/meta` and `/metadata` are masked per caller (ADR-0106, #3682)

  The data plane has enforced field-level security everywhere it matters for
  several releases — list reads mask values, exports project columns, and the
  write path 403s forbidden fields. The **metadata** plane did not: any
  authenticated caller who asked `GET /meta/object/:name` received the full object
  schema, including fields they have no read access to at all.

  That is more than a list of names. A field carries its label, type, **picklist
  option values** (often a sensitive operational taxonomy), its **formula**
  expression (pricing and scoring IP), its `visibleWhen` predicate, its
  `defaultValue`, and — via ADR-0066 D3 — the `requiredPermissions` capability
  names guarding it. For a customer running a dealer, supplier or patient portal
  on ObjectStack, the only remediation available in their own tier was modelling
  discipline: keep sensitive fields off portal-visible objects, or split one
  business entity into an internal object and a portal object and synchronize
  them. This is a platform-side fix, so every deployment inherits it.

  **What changes.** Serving an object schema now projects `fields` onto the set
  the caller may read, and a field outside that set is removed **whole** — no
  name, no label, no options, no formula, no `requiredPermissions`. Partial
  redaction was rejected: keeping the name still leaks existence and invites
  clients to render ghost columns. Masking keys on the `readable` bit only; a
  readable-but-not-editable field stays in the schema, because the UI must render
  it and the `editable` affordance is already served per caller by
  `/auth/me/permissions`.

  Every outlet that serves an object schema goes through one shared projection,
  so coverage is not a per-route promise:

  - `GET /meta/object/:name` — the cached branch (the default) **and** the
    uncached branch, which is what `?state=draft`, `?preview=draft` and
    `?package=` take;
  - `GET /meta/object/:name?layers=true` — the layered diagnostic view, all three
    of `code` / `overlay` / `effective`;
  - `GET /meta/:type/:section/:name` — the compound-name read;
  - `GET /meta/object` — the list read, each item projected independently;
  - the runtime `/metadata` catch-all — the protocol-backed, registry-backed and
    last-ditch single reads, the `/metadata/objects` list (protocol and registry),
    and the legacy one-segment `/metadata/:objectName` spelling.

  **Caching is unchanged in cost and correct per cohort.** The shared metadata
  cache still stores one full schema per (type, name, locale, environment) — no
  caller dimension in the key — and the mask runs after retrieval. What varies
  per caller is the validator: a stable hash of the caller's _denied_ field set is
  folded into the ETag. A caller who can read everything denies nothing, so their
  fingerprint is empty and both their ETag and their response body are
  **byte-identical** to previous releases. Callers in one permission cohort share
  `304`s; a permission change moves the fingerprint and self-invalidates the stale
  `304`, so nothing needs purging after a permission-set edit.

  **Exemptions** are a property of the caller, not of the route: `isSystem` and
  platform-admin callers (holders of `studio.access` / `setup.access`, the same
  judgement the app filter uses) receive the full schema on any route, because
  Studio and Setup authoring cannot work against a projected schema.

  **Failure posture is explicit and three-tiered.** With no `security` service
  registered the schema is served unmasked — that deployment has no FLS posture at
  all and tightening only the metadata plane would be theater. When field
  visibility cannot be _determined_ (a registry-hydration window), the schema is
  served unmasked but loudly: a structured warning, a new
  `objectstack_meta_field_visibility_undetermined_total` counter, and a response
  downgraded to `Cache-Control: private, no-store` with no shared ETag. Failing
  closed there would brick every render of the object for every user and can
  deadlock console bootstrap, since permission sets are themselves metadata. When
  permission evaluation **throws**, the request fails with `503
FIELD_VISIBILITY_UNRESOLVED` — an unhealthy security service must not auto-open
  a disclosure hole, and an empty-fields `200` would be both a silently wrong UI
  and cacheable poison.

  **Guest and public deployments** get a deliberate posture rather than an
  accidental one: `@objectstack/plugin-security` gains
  `getMetadataReadableFields`, which resolves the configured fallback permission
  set (`security.fallbackPermissionSet`, default `member_default`) for a caller
  who resolves to zero sets, exactly as `/auth/me/permissions` does.
  `getReadableFields` is unchanged — on the data plane, mirroring the engine
  middleware's fall-open is what keeps it drift-free.

  **Escape hatch.** Masking is the platform default. A deployment that explicitly
  wants an unmasked metadata plane sets `OS_ALLOW_UNMASKED_OBJECT_METADATA=1`, or
  `metadata.maskObjectFields: false` on the REST server. Toggling it changes
  disclosure only: the console reads every field affordance from
  `/auth/me/permissions`, so UI correctness is unaffected either way.

  Operators fronting the runtime with a CDN or reverse proxy should read the new
  "CDN / reverse-proxy caching of `/meta` object schemas" section in the
  production-readiness guide before tuning anything — in particular, do not
  configure a proxy to ignore `Cache-Control: private`, and do not strip or
  rewrite `ETag` on these routes.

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

- db0d53c: `resolveEngineDeleteDispatch` 末尾改真值测试:假值标量 `where.id` 不再答 `by-id`

  `engine-delete-dispatch.ts` 的自我描述是「what does `ObjectQLEngine.delete` do with this call」的**唯一**答案,其测试文件头把赌注写得很明白:一份漂移的共享判定比没有判定更糟——每个钉在它上面的假引擎都会自信地、一致地错,而门禁照样报绿。这条性质此前在**假值标量 id** 上不成立,实测(origin/main,记录型 driver 驱动真实引擎):

  | 调用                                 | 真实 `ObjectQL.delete` | 判定(修改前) |
  | :----------------------------------- | :--------------------- | :----------- |
  | `{ where: { id: 0 } }`               | `reject`               | `by-id`      |
  | `{ where: { id: '' } }`              | `reject`               | `by-id`      |
  | `{ where: { id: 0 }, multi: true }`  | `multi`                | `by-id`      |
  | `{ where: { id: '' }, multi: true }` | `multi`                | `by-id`      |

  原因是两侧问了不同的问题:判定读 `scalarDeleteId(...) !== undefined`,而 `engine.ts` 把判定结果落进 `id` 之后按 `if (hookContext.input.id)` 分支——**真值**测试,`0` / `''` 落到 multi/reject 阶梯。于是按 `assertEngineDeleteDispatch(options)` 钉死的替身会**接受** `delete(o, { where: { id: '' } })`,而真服务器抛 `Delete requires an ID or options.multi=true`:pinned 替身在这一个输入上仍比生产者宽松,正是本模块存在的理由(#4434 形状)。`id: ''`(路径段为空 / 表单字段未填直传 `where.id`)是可达形状,不是猎奇。

  本次改的是**判定,不是引擎**。`resolveEngineDeleteDispatch` 是对 `ObjectQL.delete` 的描述,错的是描述:`delete(o, { where: { id: 0 } })` 改动前抛错,改动后照样抛错,**生产者行为零变化**,`engine.ts` 一字未动。反向做法(让 `{ id: 0 }` 变成真的按 id 删)是改生产者行为,已作为 #5747 的 B 方案明确不取。

  同时给 `ENGINE_DELETE_DISPATCH_CASES` 补上 `{ id: 0 }` / `{ id: '' }` 的有/无 `multi` 四例——此前这套逐例对照**结构上够不到**这个输入(#4868 家族:一次逐例跑不可能反驳一个没人列出来的输入),这才是判定能悄悄漂移一年的原因。`scalarDeleteId` 保持值忠实(`{ where: { id: 0 } }` 仍返回 `0`),真值测试只加在判定这一层,与 update 侧孪生模块 `scalarUpdateId` 的分法一致。

- 72c3c86: refactor(spec)!: retire `indexes[].type` and `indexes[].partial` — two authorable index keys no driver ever read (#5248, #4943)

  `IndexSchema` declared five keys; only three of them ever reached a `CREATE
INDEX`. `SqlDriver.syncDeclaredIndexes` builds every declared index through
  knex's `table.index(fields, name)` / `table.unique(fields, { indexName })`, and
  the drift differ's `DeclaredIndexInput` carries `name` / `fields` / `unique` /
  `nullSafeColumns`. So:

  - **`partial`** — documented as _"Partial index condition (SQL WHERE clause)"_ —
    produced a **full** index with the predicate silently discarded. This was the
    damaging half, because it reads as a correctness control: the platform's own
    `sys_metadata` declared `partial: "state = 'active'"` for overlay uniqueness,
    and what the declaration alone materialized was an _unrestricted_ unique index.
  - **`type`** additionally carried `.default('btree')`, so it appeared in **every**
    parse output of **every** index — an access-method knob that had never
    influenced a single statement, rendered as live configuration. (It was pinned
    as such in a `sys_presence` test, on an object that never declared it.)

  Both are the ADR-0078 no-silently-inert / ADR-0049 enforce-or-remove shape.
  Remove was chosen over enforce: enforcing needs per-dialect algorithm mapping
  (`gin`/`gist` Postgres-only, `fulltext` MySQL-family), raw-SQL `CREATE INDEX …
WHERE` on the dialects that have partial indexes at all (MySQL does not), and a
  redesign of how `isSyncReproducibleIndex` excludes partial indexes from
  incremental sync — design cost for a capability with no demand. If a real need
  appears it returns enforce-first.

  ## Migration

  | FROM                                                      | TO                                                                                              |
  | :-------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
  | `indexes: [{ fields: […], type: 'gin' }]`                 | `indexes: [{ fields: […] }]` — create the specialised index from a database-layer migration     |
  | `indexes: [{ fields: […], partial: "state = 'active'" }]` | `indexes: [{ fields: […] }]` — issue `CREATE [UNIQUE] INDEX … WHERE …` from a runtime migration |

  **One-line fix: delete the key.** Neither removal changes any DDL, because no
  DDL ever depended on them — verified byte-for-byte against the `CREATE INDEX`
  statements SQLite actually stores
  (`packages/drivers/driver-sql/src/declared-index-retired-keys.test.ts`).

  Both capabilities remain available where they are implementable. The index
  method is the driver/dialect's choice. A partial index is issued as raw SQL from
  a runtime migration — exactly what `metadata-protocol`'s `ensureOverlayIndex`
  already does for `sys_metadata`, and what actually delivers that table's
  active-row-scoped uniqueness today.

  ⚠️ **Not affected:** driver-sql's own `partial` flag (`parseIndexDdl` /
  `introspectIndexes` / `isSyncReproducibleIndex`). That is a boolean parsed back
  out of the _database's own_ DDL for drift detection — the opposite direction —
  so migration-created partial indexes stay recognized and exempt from incremental
  sync, unchanged.

  ## The retirement kit

  - `retiredKey()` tombstones at `IndexSchema` (the shape is deliberately
    `.strip()`, so a plain delete would swap one silent no-op for another): writing
    either key is now a `tsc` error and a parse error carrying the prescription.
    They sit at the bottom of the shape per the #5606 renderer note.
  - **ADR-0087 D2 conversion + D3 chain step** (`object-index-type-partial-removed`,
    `toMajor: 17`, wired into the existing step-17 chain): strips both keys from
    `objects[]` and `objectExtensions[]`; `os migrate meta --from 16` rewrites sources
    mechanically. A pure lossless delete — there was no effect to lose.
  - **Producers flipped:** `sys_metadata` (`idx_sys_metadata_overlay_active`, the
    case #4943 named) and `sys_view_definition` (`idx_sys_view_def_active`), both
    with their comments corrected to say what is actually materialized.
  - Published skill (`objectstack-data`), `content/docs/data-modeling/objects.mdx`,
    liveness ledger note and generated baselines updated.

- 2d8dba3: Author-time warning for unprovisioned injected anchors on external objects (#8116). The injected-system-column definition tables and the #7865 provenance derivation (`platformProvisionsStorage`, `resolveInjectedColumnProvenance`, `unprovisionedInjectedColumns`, plus the newly exported identity predicate `isInjectedColumnDefinition`) moved from `@objectstack/metadata-core` into `@objectstack/spec/data`; `@objectstack/metadata-core` re-exports every previously-public name unchanged, so no downstream import changes. Built on the spec export, `@objectstack/lint` now warns when an expression, field conditional rule, formula, `stageField` or `highlightFields` entry references an injected system column (`owner_id`, `organization_id`, the audit family, `owning_business_unit_id`) on an ADR-0015 `external` object: the platform registers the anchor but provisions no storage behind it, so the reference silently degrades at query time (on SQLite: constant-false, HTTP 200, zero rows, no error). New advisory rule id `semantic-role-field-unprovisioned`; the expression finding is warning-severity and never fails the build. An author-declared column of the same name is treated as the author's real remote column and never warned.
- 7372d46: fix(metadata-protocol): keep every i18n bundle member through the `/meta` list merge (#7774)

  #7730 taught the `SchemaRegistry` that an `email_template`'s identity is
  `(name, locale)`, so `listItems('email_template')` returns every member of a
  declared i18n bundle. `GET /meta/<type>` then merges that listing with two
  higher layers, and both merges keyed by `(package, name)` with no
  discriminator — so the bundle survived registration only to collapse one layer
  later, and the list served a single locale.

  **Both merges now key on the pair.** `metaItemKey` takes an optional third
  component and `mergePackageAwareOverlay` buckets per slot rather than per name;
  both derive the value from the shared discriminator table, and both are
  byte-identical for a type that declares no discriminator — which is every type
  except `email_template` today.

  - **The MetadataService merge** is the path the issue named: with a `metadata`
    service installed and answering non-empty for the type, the second member's
    `Map.set` overwrote the first.
  - **The `sys_metadata` overlay merge** was predicted to need no change, on the
    ground that overlay rows are unique on `type+name+organization_id+package_id`
    and carry no locale column. That is true of the rows and beside the point:
    the base of that merge is the registry's bundle, so bucketing by bare name
    dropped a locale as soon as a single overlay row existed for the type — and
    the row that survived was the overlay body, whichever member it customizes.
    An overlay (or a draft preview) now lands on its own locale member and the
    rest of the bundle is served untouched. Across the env-wide and org tiers,
    rows that customize different members are likewise two slots instead of one;
    org-over-env precedence is unchanged within a member.

  **The discriminator table moved to `@objectstack/metadata-core`.**
  `ITEM_KEY_DISCRIMINATORS` was declared in `@objectstack/objectql`'s
  `registry.ts`, and `@objectstack/objectql` depends on
  `@objectstack/metadata-protocol`, so the protocol package could not import it
  without closing a dependency cycle. metadata-core is the package both already
  depend on and depends on neither — the same criterion that sank the engine
  write-verb dispatch predicates (#5619) and the audit-field governance table
  (#4513) there. **No public surface changes:** `registry.ts` re-exports
  `ITEM_KEY_DISCRIMINATORS` under its original name from its original module, so
  every existing import keeps working; `@objectstack/metadata-core` gains it plus
  `readDiscriminatorValue` / `itemDiscriminator` as additive exports. The
  registry's storage-key _format_ (`name@<locale>` composite keys and their
  parser) deliberately did not move — it encodes the registry's own Map keys,
  which no other package reads.

  For an app this is Studio's metadata list and `GET /meta/email_template`
  showing both the en-US and the zh-CN copy of a template instead of whichever
  one the merge happened to keep.

- 1a53a02: fix(meta): `/meta` object reads stop reporting `readonly: false` on fields the write path refuses (#4513)

  `#4447` made the audit-provenance family (`created_at`, `created_by`,
  `updated_at`, `updated_by`) engine-owned on the **write** path: the registry's
  `applySystemFields` forces `{ readonly: true, system: true }` over a _declared_
  audit field, and `ObjectQL.update` strips a non-system caller's write to it.

  The **read** path never learned it. A `/meta` object read resolves through
  `sys_metadata` overlay → MetadataService → SchemaRegistry, and only the last of
  those three has been through `applySystemFields` — so an object whose built
  artifact ships a materialized `created_at` carrying FieldSchema defaults
  (`readonly: false`) reported that value to every client while writes to that
  same field were being refused. Measured before the fix, all of the read exits
  agreed with each other and disagreed with the engine:

  ```
  single  read: {"type":"datetime","label":"Created At","readonly":false}
  list    read: {"type":"datetime","label":"Created At","readonly":false}
  cached  read: {"type":"datetime","label":"Created At","readonly":false}
  layered read: {"type":"datetime","label":"Created At","readonly":false}
  ```

  One field, two answers — and the machine-readable one, the only face a client
  or an AI author writing code off `/meta` can see, was the wrong one.

  **What changes.** Every `/meta` object read exit now reports the audit family
  the way the engine enforces it. That covers the single-item read (both the
  singular and plural type spelling), the list read, the cached/ETag branch, the
  `?preview=draft` and `?state=draft` reads, and the layered read's `effective`
  layer. `GET` bodies for objects that declare an audit field will show
  `readonly: true, system: true` where they previously showed `readonly: false`
  or omitted the keys; nothing else about the document changes, and the ETag for
  such an object changes once.

  **What deliberately does not change.**

  - The layered read's `code` and `overlay` layers stay raw — showing the
    package's declaration beside the governed `effective` value is the
    diagnostic's whole point.
  - `sys_metadata` still stores exactly what the author saved; the correction is
    applied on the way out, so no phantom customization appears in the diff.
  - An object that opts out of the audit family (`systemFields: false`,
    `systemFields.audit: false`, `managedBy: 'better-auth'`) is untouched — the
    engine enforces nothing there, so a read that claimed otherwise would be the
    same lie pointing the other way.
  - Only `readonly` and `system` are forced. Every other key an author writes —
    `label`, `description`, `hidden`, `group`, and `type` for an external object
    mapping a differently-typed remote column — stays theirs.

  The governance table moved from `packages/objectql/src/registry.ts` to
  `@objectstack/metadata-core` (`AUDIT_FIELD_GOVERNANCE`, plus the
  `applyAuditFieldGovernance` normalizer the read path applies), by the same
  criterion and for the same cycle as the `#5619` engine-dispatch predicates:
  `@objectstack/objectql` depends on `@objectstack/metadata-protocol`, so the
  read path cannot import the table from the registry that enforces it, and a
  second copy would agree only until someone edited one side. `objectql`
  re-exports the symbol from its original path, so its public API is unchanged.

- fda61e4: fix(metadata-protocol): `publishPackageDrafts` now writes the audit rows a batch publish always owed

  Studio's "publish whole app" (`POST /packages/:id/publish-drafts`) promoted every
  draft in a package and wrote **no `sys_metadata_audit` rows at all** — neither the
  allowed-outcome `publish` rows nor a `denied` row for a refusal. The route calls
  `promoteDraftForPublish` directly rather than `publishMetaItem`, so the row added
  for the single-item routes never ran for it: a batch that published twenty
  artifacts left the compliance trail exactly as empty as a batch nobody ran.

  Both outcomes are now recorded, and **where** they are recorded is the fix:

  - **allowed** — one `publish` / `allowed` row per promoted item, written in Phase 2
    off `promoted[]`, with `source: 'protocol.publishPackageDrafts'` so the trail
    distinguishes "publish whole app" from a single-item publish. The row is keyed on
    the scope the draft was promoted in, not the request's active org, because
    env-wide drafts are promoted env-wide.
  - **denied** — one `publish` / `denied` row with `code: 'batch_aborted'` when the
    batch rolls back, written from the rollback handler, **outside** the
    `engine.transaction()`. Written inside it, the refusal's own row would roll back
    with the batch it records — leaving nothing behind about a refused publish, which
    is the defect the single-item audit rows exist to close.

  The causal reason rides in `note`, which is served by `GET /api/v1/meta/:type/:name/audit`
  and therefore carries the client-facing text rather than raw driver output.

- db48ad5: fix(security,approvals,metadata-core): restore batch routes on the eight objects the #3391 P1 companion fix missed (#3026)

  The #3391 P1 contract made the bulk gate `bulk ∧ derived(child)`: a batch
  request is admitted only when the object grants the `bulk` **primitive** and the
  batched child operation is itself allowed. Before that, the `*Many` routes
  checked only the child verb, so a boilerplate CRUD-five whitelist
  (`['get','list','create','update','delete']`) batched fine.

  The companion fix — adding the `bulk` primitive wherever an explicit whitelist
  survived — was applied only inside `platform-objects`. Eight objects carrying
  the same boilerplate live in other packages and kept the gap, so `/batch`,
  `createMany`, `updateMany` and `deleteMany` answered `405
OBJECT_API_METHOD_NOT_ALLOWED` on objects whose single-record create/update/
  delete were wide open. `data-objectstack` rethrows that 405 without falling back
  to per-row writes, which surfaced as a hard error on multi-select delete in the
  Setup grids.

  Objects reclaimed (whitelist now `['get','list','create','update','delete','bulk']`):
  `sys_capability`, `sys_permission_set`, `sys_position`,
  `sys_position_permission_set`, `sys_user_permission_set`, `sys_user_position`
  (plugin-security); `sys_approval_delegation` (plugin-approvals);
  `sys_view_definition` (metadata-core).

  No new authority is granted: `bulk` only permits batching verbs each object
  already exposes one record at a time, and every batched row still passes the
  same row- and field-level permission checks. The whitelists stay explicit rather
  than being deleted — seven of the eight are `managedBy`, and
  `reconcileManagedApiMethods` (ADR-0103 D3) early-returns on a non-array
  `apiMethods`, so dropping the line would silently disable the managed-write
  backstop.

- 51a587d: 两个写动词的派发判定下沉到 `@objectstack/metadata-core` —— 公共 API 零变化,一次关闭 26 条 engine-double 基线条目

  `ObjectQL.delete` / `ObjectQL.update` 的三分支派发判定(`engine-delete-dispatch.ts` #4550、
  `engine-update-dispatch.ts` #5480)从 `packages/objectql/src/` **原样搬到**
  `packages/metadata-core/src/`。这是一次搬移,不是重构:两个模块本来就零 import、纯自包含,
  判定逻辑一个字未改。

  **为什么搬。** `@objectstack/objectql` 的 `dependencies` 含 `@objectstack/metadata-protocol`,
  所以那个包里 13 个假引擎结构性地无法 import 这两个谓词 —— 反向 devDependency 即成环,
  turbo 2.10.7 直接拒绝任务图。判据来自门禁台账里
  `packages/spec/src/contracts/data-engine.test.ts` 那条 EXEMPT:反向 import 不可行时,唯一
  出路是下沉到**两边都已依赖**的包。`@objectstack/metadata-core` 正是这个包
  (`objectql -> metadata-core` 与 `metadata-protocol -> metadata-core` 都是既有边),而它自己
  的 `dependencies` 只有 `{ @objectstack/spec, zod }`,不含 objectql,故不引入新环。

  **公共 API 与既有调用点零变化。** `packages/objectql/src/engine-delete-dispatch.ts` /
  `engine-update-dispatch.ts` 保留在原路径,改为 re-export shim,因此
  `@objectstack/objectql` 仍然导出
  `resolveEngineDeleteDispatch` / `assertEngineDeleteDispatch` / `scalarDeleteId` /
  `ENGINE_DELETE_REJECT_MESSAGE` / `ENGINE_DELETE_DISPATCH_CASES` 及 update 侧的五个同名对应物
  (与全部类型),`engine.ts` 与 37 个既有 pinned 调用点一行未动。同一批符号现在也从
  `@objectstack/metadata-core` 导出。

  搭配的门禁改动:`scripts/check-engine-double-contract.mjs` 的两个 slice 现在同时接受
  `@objectstack/metadata-core` 与 `@objectstack/objectql` 两种拼写(它们指向同一个函数),
  失败提示也改为在「objectql 依赖该包」时优先建议 metadata-core。

- c073b8c: refactor(metadata-core): drop `sys_view_definition`'s all-six `apiMethods` whitelist (#3026)

  #3745 completed this object's boilerplate CRUD-five whitelist to all six
  primitives so its batch routes stopped 405-ing. A whitelist naming all six is
  equivalent to no whitelist — except it stops tracking primitives the enum grows
  later — so the #3543 audit rule applies and the declaration is removed.

  No behaviour change: `undefined` resolves to `unrestricted`, whose effective
  operation set is identical to `restricted` holding all six.

  Removing it is safe HERE specifically because the object has no `managedBy`:
  `reconcileManagedApiMethods` (ADR-0103 D3) early-returns on a non-array
  `apiMethods`, so for a managed object an absent whitelist would take the
  managed-write backstop with it. That is why the RBAC objects reclaimed by #3745
  keep their explicit arrays and this one does not.

- 946a131: fix(metadata-core,objectql): `ObjectQL.update` 的 `data.id` 同过标量测试,不再把载荷里的算子对象当主键 (#5748)

  `ObjectQL.update(object, data, options)` 用两处取主键,而这两处此前用的是**两套规则**:

  - `options.where.id` 走**标量测试** —— `{ id: { $in: [...] } }` / `{ id: [...] }` /
    `{ id: null }` 是多行谓词,不算 id(#4434 / #4550);
  - `data.id` **不做任何测试**,只要为真就原样当主键,并且先于 `where`、也先于
    `options.multi`。

  于是同一个算子对象,写在 `where.id` 里被正确识别为谓词,写在 `data.id` 里却被
  当成主键绑进 `driver.update(object, id, …)` 的主键位置,**显式声明的
  `multi: true` 被无声忽略**。后果不是数据被覆盖,而是静默失灵或难读的驱动错误:
  SQLite 侧报参数绑定错误,别的驱动可能只匹配零行 —— 两种都不会告诉调用方
  「你的 `multi` 被忽略了」。这是 declared ≠ enforced 的一种,#5393 刚给 flow 的
  `update_record` 补上的 `multi` 批量意图键正是被这条更早的规则盖掉的。

  现在 `data.id` 与 `where.id` **共用同一个标量测试**(判定在
  `packages/metadata-core/src/engine-update-dispatch.ts` 定义一次,`engine.ts` 与
  全部 fake engine 经 `resolveEngineUpdateDispatch` /
  `assertEngineUpdateDispatch` 复用同一份)。非标量 `data.id` 不算 id,因此不再
  盖住任何东西:判定按 `where.id` → `multi` → `reject` 的原有阶梯继续往下走。

  **行为矩阵(FROM → TO)。标量 `data.id` 的按 id 写法完全不受影响。**

  | 调用                                                                | FROM                       | TO                                                                |
  | :------------------------------------------------------------------ | :------------------------- | :---------------------------------------------------------------- |
  | `update(o, { id: 'rec_1', …f })`                                    | by-id `'rec_1'`            | **不变**                                                          |
  | `update(o, { id: 'rec_1', …f }, { multi: true })`                   | by-id `'rec_1'`            | **不变**(标量 `data.id` 仍先于 `multi`)                           |
  | `update(o, { id: 'rec_1', …f }, { where: { id: 'rec_2' } })`        | by-id `'rec_1'`            | **不变**(标量 `data.id` 仍先于 `where`)                           |
  | `update(o, { id: 0, …f }, { multi: true })`                         | multi                      | **不变**(真值判定,`0` 不标识行)                                   |
  | `update(o, { id: { $in: [...] }, …f }, { multi: true })`            | by-id,算子对象被绑进主键位 | **multi** —— 声明的批量意图被执行                                 |
  | `update(o, { id: ['a','b'], …f }, { multi: true })`                 | by-id,数组被绑进主键位     | **multi**                                                         |
  | `update(o, { id: { $in: [...] }, …f })`(**无** `multi`)             | by-id,算子对象被绑进主键位 | **reject**,消息不变:`Update requires an ID or options.multi=true` |
  | `update(o, { id: { $in: [...] }, …f }, { multi: false })`           | 同上                       | **reject**                                                        |
  | `update(o, { id: { $in: [...] }, …f }, { where: { id: 'rec_1' } })` | by-id,绑的是**算子对象**   | by-id,绑的是 **`'rec_1'`**                                        |

  最后一格是这次修复里唯一「判定不变、绑定值变了」的一格 —— 前后都是 `by-id`,
  变的是哪一个 id 源胜出。`ENGINE_UPDATE_DISPATCH_CASES` 因此新增可选的
  `expectId`,把落进主键位的值本身也钉住,避免用例因为「什么都没产出」而绿。

  **「无 `multi` 的非标量 `data.id`」被明确定成响亮拒绝**,不会静默升级成一次真的
  批量写 —— 这是裁决(维护者 2026-08-06)对方案 B 那条顾虑的处置:把算子对象写进
  载荷大概率是写错了位置,那就报错,而不是替作者决定他想批量写。

  无 API 变更:导出符号、类型与 `ENGINE_UPDATE_REJECT_MESSAGE` 的文案均不变。

- 3d4c545: fix(metadata): `sys_view_definition` 的「活跃行唯一」真正生效——归档视图不再占用 (name, organization_id, owner) 名额

  `sys_view_definition` 的 `idx_sys_view_def_active` 索引注释一直承诺「among active rows」，但这个语义从未在任何一层交付：声明面的 `partial: "state = 'active'"` 没有任何 driver 消费者（`syncDeclaredIndexes` 走 knex 的 `table.unique()`，无法表达 `WHERE`），该键已随 #5248 / #4943 退役；而与 `sys_metadata` 不同，这张表背后**没有**任何等价的运行时迁移。结果是建出来的一直是无谓词的全量 UNIQUE 索引——用户归档（或软删、重置）一个视图后，**无法再新建同名视图**，被一条自己刚扔掉的记录挡住。

  现在补上运行时迁移 `ensureViewDefinitionActiveIndex`（照 `metadata-protocol` 既有的 `ensureOverlayIndex` 范式），在 `kernel:ready` 用 raw SQL 发 `CREATE UNIQUE INDEX idx_sys_view_def_active … WHERE state = 'active'`：

  - **名额可回收**——归档视图不再占用名额，同名视图可以重建；
  - **唯一性不放宽**——两条 `state='active'` 的同名同域行仍然被拒；
  - **复用声明的索引名**——`syncDeclaredIndexes` 按名跳过，后续每次启动都不会把全量 UNIQUE 索引重新加回来；
  - **降级只会退回今天的行为，不会更低**——迁移先用一个临时探针索引验证当前方言与数据确实能建出部分索引，成功后才替换既有索引。因此 MySQL / MariaDB（无部分索引）上原有的全量 UNIQUE 索引原样保留（归档行在该方言上仍占名额，以 `info` 记录），不会出现「旧索引已删、新索引没建成」的无约束窗口。

  `metadata-core` 侧只更新了 `sys-view-definition.object.ts` 的注释：该声明现在被明确记为**降级形态**（供无部分索引的方言与不跑该迁移的宿主使用），不应删除。

  已知未涵盖：`owner` 为 NULL 的共享视图与 `organization_id` 为 NULL 的环境级视图，因 SQL UNIQUE 的 NULL-distinct 语义本来就不受该索引约束。这是早于本次修复的既有缺口，本迁移只改变**行范围**（`WHERE state = 'active'`）而不动键的拼写——这也正是它严格弱于被替换的索引、因而不可能在存量数据上建失败的原因。该缺口已另单记录。

- bb7cb41: fix(metadata): two same-name active SHARED views can no longer coexist — `sys_view_definition`'s active-row index gets a NULL-safe key (#6417)

  #5839 / PR #6415 delivered "unique among ACTIVE rows" for `sys_view_definition`
  as a runtime partial UNIQUE index, and deliberately changed only the index's
  **row scope** — that is what made it strictly weaker than the index it replaced
  and therefore incapable of failing on existing data. It also left the other
  half of the same index broken, and pinned that gap honestly rather than closing
  it.

  SQL UNIQUE treats NULLs as mutually **distinct**. `owner` is NULL for SHARED
  views and `organization_id` is NULL for environment-level ones, so
  `(name, organization_id, owner)` constrained **personal views only**. Measured
  on real SQLite over the driver's own DDL:

  ```text
  two ACTIVE personal views, same (name, org, owner) : REJECTED
  two ACTIVE shared views    (owner NULL)            : OK   ← unconstrained
  two ACTIVE env-level views (organization_id NULL)  : OK   ← unconstrained
  ```

  Two same-name shared views inside one tenant were therefore reachable, while
  `name` is declared as the globally unique qualified view id (`object.viewKey`)
  — so the view switcher, which aggregates and de-duplicates by `name`, and every
  read path that locates a view by name, had no defined answer about which row
  they got.

  **What changes.** Per the maintainer ruling of 2026-08-08 this is now forbidden.
  The same runtime migration materializes the key NULL-safe, folding each nullable
  part's NULLs into one bucket that is unique among itself:

  ```sql
  CREATE UNIQUE INDEX idx_sys_view_def_active ON sys_view_definition
    (name, COALESCE(organization_id, '__global__'), COALESCE(owner, ''))
    WHERE state = 'active'
  ```

  Both spellings are copied from an existing in-repo precedent rather than
  invented: `'__global__'` is ADR-0120 D3's reserved sentinel for the tenant
  column (the driver's `GLOBAL_TENANT`), and `COALESCE(owner, '')` is
  `ensureOverlayIndex`'s `COALESCE(package_id, '')` form for a non-tenant nullable
  discriminator. Neither can collide with real data — an organization id may never
  equal `'__global__'`, and an owner is a user id, never the empty string.
  **Storage is untouched**: rows keep their NULLs, only the index folds them, so
  `WHERE owner = ''` still matches nothing.

  Unchanged: archived rows stay exempt (#5839's active-only scoping survives, on
  shared views too), a shared view and a personal view may still share a name, and
  so may two tenants' or two environments' rows.

  **This is a tightening, so it can fail to build.** Unlike #5839, rows that
  violate the new key exist in the wild today, precisely because nothing rejected
  them. The migration probes before it replaces anything, and on a conflict takes
  ADR-0120 D4's disposition: the previous index is left in place (the table is
  never left unconstrained), the report names the key that is not enforced, ships
  the exact `GROUP BY … HAVING COUNT(*) > 1` query that lists the offending rows,
  points at `os migrate plan` — and the boot continues. Resolve the duplicate
  active shared views, restart, and the tightening applies itself.

  Dialects with no partial indexes (MySQL/MariaDB) keep the declared bare
  composite, which is ADR-0120 D3's own degradation. That report is **raised from
  `info` to `error`**: under #5839 alone the dialect lost slot recycling, a
  functional degradation the next user hits immediately, but it now loses an
  integrity guarantee the platform states it enforces while continuing to look
  healthy — AGENTS.md's durability arm. The line names both gaps that stay open
  there and the duplicate-listing query. The unclassifiable-failure arm is raised
  with it, so the failure nobody can name is never reported more quietly than the
  one that has a name.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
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
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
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
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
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
- Updated dependencies [cf2c9b7]
- Updated dependencies [d127ff0]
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
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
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
  - @objectstack/spec@17.0.0

## 17.0.0-rc.6

### Minor Changes

- 121852d: Metadata-plane FLS: the ADR-0106 D4 read exemption is now **derived** from the #6603 write-capability gate, so "whoever can write a schema can see all of it" is enforced by construction (#7020).

  The two sets used to be maintained separately and were in fact different: the write gate demands `manage_metadata`, while the D4 exemption listed `studio.access` / `setup.access`. They met only on the shipped `admin_full_access` set, which carries all three — so the invariant #6603's ruling stated held by coincidence, not by construction. A caller holding `manage_metadata` alone passed every metadata write gate and still read a **masked** object schema, and its GET, edit and PUT round trip then deleted the fields it was never shown.

  `OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES` is now the union of two named halves — `OBJECT_SCHEMA_WRITE_CAPABILITIES` (the write gate's key, spelled once) and `OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES` (`studio.access` / `setup.access`) — both newly exported from `@objectstack/metadata-core`.

  **Behaviour change:** a caller holding `manage_metadata` now reads object schemas unmasked on every schema-serving exit. This widens read access for that cohort and is the ruled intent (maintainer, 2026-08-10). The derivation is one-directional: no principal loses read access, and the `/packages` read cohort (#7033 / #7023) keeps its own separately-ruled set.

- 5e247fd: fix(metadata-protocol): a `/meta` object read serves the effective runtime schema, whichever layer answered (#6562)

  `GET /api/v1/meta/object/:name` answered a **different set of fields** depending
  on which link of its resolution chain produced the answer, for the same object:

  - **registry-backed** → the schema AFTER `applySystemFields`, so it carried the
    injected system columns — `created_at`, `created_by`, `updated_at`,
    `updated_by`, `organization_id`, `owner_id`, `owning_business_unit_id` — even
    when the author declared none of them;
  - **overlay-backed** (a `sys_metadata` customization row, or a MetadataService
    body) → the stored document VERBATIM, so every one of those columns was simply
    absent.

  Whether an object carries an overlay is invisible to the caller, so the same
  request reported the platform's own columns or not, and nothing in the response
  said which had happened. `/meta` is the machine-readable contract clients and AI
  authors code against: an author reading an overlay-backed object saw no
  `created_at` / `owner_id` / `organization_id` and reasonably concluded the
  columns do not exist — while every one of them is real in the database,
  filterable, orderable, and enforced read-only on write.

  **Every `/meta` object read exit now serves the effective schema.** The
  single-item read, the list, the cached/ETag branch, both draft reads and the
  layered read's `effective` layer all report the injected columns, with the same
  `readonly` / `system` markers the engine enforces (`owner_id` stays
  `readonly: false` — ownership is transferable). This is the presence half of the
  seam #4513 closed the value half of.

  Three things deliberately did **not** change:

  - **`?layers=1`'s `overlay` layer stays byte-verbatim.** Injection happens at the
    read exits only, so Studio's "what you customised" diff never shows a column
    nobody wrote. Only `effective` is injected.
  - **A `GET` → `PUT` round-trip still persists a byte-identical body** (#4326).
    The write path gained the strip counterpart: a field byte-identical to the
    platform's own definition is removed again on save, so a served document handed
    straight back stores exactly what it stored before — same checksum, same
    history diff. A declared `owner_id` carrying the author's own label is _not_
    the platform's definition and survives untouched.
  - **A declared system column stays the author's.** Injection only ever adds a
    column nobody declared; it never rewrites one that was.

  Which columns an object carries is `resolveInjectedSystemColumns`
  (`@objectstack/spec/data`, #5378) — the same derivation `applySystemFields`
  consumes — so every opt-out (`systemFields: false`, `managedBy: 'better-auth'`,
  `systemFields.audit`/`.tenant`, `tenancy.enabled: false`, the per-tier
  `ownership` table, the `sys_*` namespace) is answered in one place and re-derived
  in none. **What** each column looks like moves to `@objectstack/metadata-core`
  (`AUDIT_FIELD_DEFS` and the three tenancy/ownership anchors, re-exported from
  `@objectstack/objectql` so the symbols still resolve there) — the same relocation,
  for the same dependency cycle, as the audit-governance table in #4513:
  `@objectstack/objectql` depends on `@objectstack/metadata-protocol`, so the read
  path could not import the definitions from the registry that provisions them.
  One table now feeds the injection pass and the read exits, so they cannot drift.

  One key is deliberately not carried onto a served document: `organization_id`'s
  `indexed`. It is not a `FieldSchema` key — removed in the 16.x line (#2377,
  ADR-0049) and rejected by name by the strict schema — and its only consumer is
  `driver-mongodb`'s schema builder, which reads the registered schema and never a
  served document. It stays at the injection site; that the registry-backed read
  answers `_diagnostics: { valid: false }` because of it is filed as #6810.

- a954634: feat(meta): object schemas served by `/meta` and `/metadata` are masked per caller (ADR-0106, #3682)

  The data plane has enforced field-level security everywhere it matters for
  several releases — list reads mask values, exports project columns, and the
  write path 403s forbidden fields. The **metadata** plane did not: any
  authenticated caller who asked `GET /meta/object/:name` received the full object
  schema, including fields they have no read access to at all.

  That is more than a list of names. A field carries its label, type, **picklist
  option values** (often a sensitive operational taxonomy), its **formula**
  expression (pricing and scoring IP), its `visibleWhen` predicate, its
  `defaultValue`, and — via ADR-0066 D3 — the `requiredPermissions` capability
  names guarding it. For a customer running a dealer, supplier or patient portal
  on ObjectStack, the only remediation available in their own tier was modelling
  discipline: keep sensitive fields off portal-visible objects, or split one
  business entity into an internal object and a portal object and synchronize
  them. This is a platform-side fix, so every deployment inherits it.

  **What changes.** Serving an object schema now projects `fields` onto the set
  the caller may read, and a field outside that set is removed **whole** — no
  name, no label, no options, no formula, no `requiredPermissions`. Partial
  redaction was rejected: keeping the name still leaks existence and invites
  clients to render ghost columns. Masking keys on the `readable` bit only; a
  readable-but-not-editable field stays in the schema, because the UI must render
  it and the `editable` affordance is already served per caller by
  `/auth/me/permissions`.

  Every outlet that serves an object schema goes through one shared projection,
  so coverage is not a per-route promise:

  - `GET /meta/object/:name` — the cached branch (the default) **and** the
    uncached branch, which is what `?state=draft`, `?preview=draft` and
    `?package=` take;
  - `GET /meta/object/:name?layers=true` — the layered diagnostic view, all three
    of `code` / `overlay` / `effective`;
  - `GET /meta/:type/:section/:name` — the compound-name read;
  - `GET /meta/object` — the list read, each item projected independently;
  - the runtime `/metadata` catch-all — the protocol-backed, registry-backed and
    last-ditch single reads, the `/metadata/objects` list (protocol and registry),
    and the legacy one-segment `/metadata/:objectName` spelling.

  **Caching is unchanged in cost and correct per cohort.** The shared metadata
  cache still stores one full schema per (type, name, locale, environment) — no
  caller dimension in the key — and the mask runs after retrieval. What varies
  per caller is the validator: a stable hash of the caller's _denied_ field set is
  folded into the ETag. A caller who can read everything denies nothing, so their
  fingerprint is empty and both their ETag and their response body are
  **byte-identical** to previous releases. Callers in one permission cohort share
  `304`s; a permission change moves the fingerprint and self-invalidates the stale
  `304`, so nothing needs purging after a permission-set edit.

  **Exemptions** are a property of the caller, not of the route: `isSystem` and
  platform-admin callers (holders of `studio.access` / `setup.access`, the same
  judgement the app filter uses) receive the full schema on any route, because
  Studio and Setup authoring cannot work against a projected schema.

  **Failure posture is explicit and three-tiered.** With no `security` service
  registered the schema is served unmasked — that deployment has no FLS posture at
  all and tightening only the metadata plane would be theater. When field
  visibility cannot be _determined_ (a registry-hydration window), the schema is
  served unmasked but loudly: a structured warning, a new
  `objectstack_meta_field_visibility_undetermined_total` counter, and a response
  downgraded to `Cache-Control: private, no-store` with no shared ETag. Failing
  closed there would brick every render of the object for every user and can
  deadlock console bootstrap, since permission sets are themselves metadata. When
  permission evaluation **throws**, the request fails with `503
FIELD_VISIBILITY_UNRESOLVED` — an unhealthy security service must not auto-open
  a disclosure hole, and an empty-fields `200` would be both a silently wrong UI
  and cacheable poison.

  **Guest and public deployments** get a deliberate posture rather than an
  accidental one: `@objectstack/plugin-security` gains
  `getMetadataReadableFields`, which resolves the configured fallback permission
  set (`security.fallbackPermissionSet`, default `member_default`) for a caller
  who resolves to zero sets, exactly as `/auth/me/permissions` does.
  `getReadableFields` is unchanged — on the data plane, mirroring the engine
  middleware's fall-open is what keeps it drift-free.

  **Escape hatch.** Masking is the platform default. A deployment that explicitly
  wants an unmasked metadata plane sets `OS_ALLOW_UNMASKED_OBJECT_METADATA=1`, or
  `metadata.maskObjectFields: false` on the REST server. Toggling it changes
  disclosure only: the console reads every field affordance from
  `/auth/me/permissions`, so UI correctness is unaffected either way.

  Operators fronting the runtime with a CDN or reverse proxy should read the new
  "CDN / reverse-proxy caching of `/meta` object schemas" section in the
  production-readiness guide before tuning anything — in particular, do not
  configure a proxy to ignore `Cache-Control: private`, and do not strip or
  rewrite `ETag` on these routes.

### Patch Changes

- 1a53a02: fix(meta): `/meta` object reads stop reporting `readonly: false` on fields the write path refuses (#4513)

  `#4447` made the audit-provenance family (`created_at`, `created_by`,
  `updated_at`, `updated_by`) engine-owned on the **write** path: the registry's
  `applySystemFields` forces `{ readonly: true, system: true }` over a _declared_
  audit field, and `ObjectQL.update` strips a non-system caller's write to it.

  The **read** path never learned it. A `/meta` object read resolves through
  `sys_metadata` overlay → MetadataService → SchemaRegistry, and only the last of
  those three has been through `applySystemFields` — so an object whose built
  artifact ships a materialized `created_at` carrying FieldSchema defaults
  (`readonly: false`) reported that value to every client while writes to that
  same field were being refused. Measured before the fix, all of the read exits
  agreed with each other and disagreed with the engine:

  ```
  single  read: {"type":"datetime","label":"Created At","readonly":false}
  list    read: {"type":"datetime","label":"Created At","readonly":false}
  cached  read: {"type":"datetime","label":"Created At","readonly":false}
  layered read: {"type":"datetime","label":"Created At","readonly":false}
  ```

  One field, two answers — and the machine-readable one, the only face a client
  or an AI author writing code off `/meta` can see, was the wrong one.

  **What changes.** Every `/meta` object read exit now reports the audit family
  the way the engine enforces it. That covers the single-item read (both the
  singular and plural type spelling), the list read, the cached/ETag branch, the
  `?preview=draft` and `?state=draft` reads, and the layered read's `effective`
  layer. `GET` bodies for objects that declare an audit field will show
  `readonly: true, system: true` where they previously showed `readonly: false`
  or omitted the keys; nothing else about the document changes, and the ETag for
  such an object changes once.

  **What deliberately does not change.**

  - The layered read's `code` and `overlay` layers stay raw — showing the
    package's declaration beside the governed `effective` value is the
    diagnostic's whole point.
  - `sys_metadata` still stores exactly what the author saved; the correction is
    applied on the way out, so no phantom customization appears in the diff.
  - An object that opts out of the audit family (`systemFields: false`,
    `systemFields.audit: false`, `managedBy: 'better-auth'`) is untouched — the
    engine enforces nothing there, so a read that claimed otherwise would be the
    same lie pointing the other way.
  - Only `readonly` and `system` are forced. Every other key an author writes —
    `label`, `description`, `hidden`, `group`, and `type` for an external object
    mapping a differently-typed remote column — stays theirs.

  The governance table moved from `packages/objectql/src/registry.ts` to
  `@objectstack/metadata-core` (`AUDIT_FIELD_GOVERNANCE`, plus the
  `applyAuditFieldGovernance` normalizer the read path applies), by the same
  criterion and for the same cycle as the `#5619` engine-dispatch predicates:
  `@objectstack/objectql` depends on `@objectstack/metadata-protocol`, so the
  read path cannot import the table from the registry that enforces it, and a
  second copy would agree only until someone edited one side. `objectql`
  re-exports the symbol from its original path, so its public API is unchanged.

- 3d4c545: fix(metadata): `sys_view_definition` 的「活跃行唯一」真正生效——归档视图不再占用 (name, organization_id, owner) 名额

  `sys_view_definition` 的 `idx_sys_view_def_active` 索引注释一直承诺「among active rows」，但这个语义从未在任何一层交付：声明面的 `partial: "state = 'active'"` 没有任何 driver 消费者（`syncDeclaredIndexes` 走 knex 的 `table.unique()`，无法表达 `WHERE`），该键已随 #5248 / #4943 退役；而与 `sys_metadata` 不同，这张表背后**没有**任何等价的运行时迁移。结果是建出来的一直是无谓词的全量 UNIQUE 索引——用户归档（或软删、重置）一个视图后，**无法再新建同名视图**，被一条自己刚扔掉的记录挡住。

  现在补上运行时迁移 `ensureViewDefinitionActiveIndex`（照 `metadata-protocol` 既有的 `ensureOverlayIndex` 范式），在 `kernel:ready` 用 raw SQL 发 `CREATE UNIQUE INDEX idx_sys_view_def_active … WHERE state = 'active'`：

  - **名额可回收**——归档视图不再占用名额，同名视图可以重建；
  - **唯一性不放宽**——两条 `state='active'` 的同名同域行仍然被拒；
  - **复用声明的索引名**——`syncDeclaredIndexes` 按名跳过，后续每次启动都不会把全量 UNIQUE 索引重新加回来；
  - **降级只会退回今天的行为，不会更低**——迁移先用一个临时探针索引验证当前方言与数据确实能建出部分索引，成功后才替换既有索引。因此 MySQL / MariaDB（无部分索引）上原有的全量 UNIQUE 索引原样保留（归档行在该方言上仍占名额，以 `info` 记录），不会出现「旧索引已删、新索引没建成」的无约束窗口。

  `metadata-core` 侧只更新了 `sys-view-definition.object.ts` 的注释：该声明现在被明确记为**降级形态**（供无部分索引的方言与不跑该迁移的宿主使用），不应删除。

  已知未涵盖：`owner` 为 NULL 的共享视图与 `organization_id` 为 NULL 的环境级视图，因 SQL UNIQUE 的 NULL-distinct 语义本来就不受该索引约束。这是早于本次修复的既有缺口，本迁移只改变**行范围**（`WHERE state = 'active'`）而不动键的拼写——这也正是它严格弱于被替换的索引、因而不可能在存量数据上建失败的原因。该缺口已另单记录。

- bb7cb41: fix(metadata): two same-name active SHARED views can no longer coexist — `sys_view_definition`'s active-row index gets a NULL-safe key (#6417)

  #5839 / PR #6415 delivered "unique among ACTIVE rows" for `sys_view_definition`
  as a runtime partial UNIQUE index, and deliberately changed only the index's
  **row scope** — that is what made it strictly weaker than the index it replaced
  and therefore incapable of failing on existing data. It also left the other
  half of the same index broken, and pinned that gap honestly rather than closing
  it.

  SQL UNIQUE treats NULLs as mutually **distinct**. `owner` is NULL for SHARED
  views and `organization_id` is NULL for environment-level ones, so
  `(name, organization_id, owner)` constrained **personal views only**. Measured
  on real SQLite over the driver's own DDL:

  ```text
  two ACTIVE personal views, same (name, org, owner) : REJECTED
  two ACTIVE shared views    (owner NULL)            : OK   ← unconstrained
  two ACTIVE env-level views (organization_id NULL)  : OK   ← unconstrained
  ```

  Two same-name shared views inside one tenant were therefore reachable, while
  `name` is declared as the globally unique qualified view id (`object.viewKey`)
  — so the view switcher, which aggregates and de-duplicates by `name`, and every
  read path that locates a view by name, had no defined answer about which row
  they got.

  **What changes.** Per the maintainer ruling of 2026-08-08 this is now forbidden.
  The same runtime migration materializes the key NULL-safe, folding each nullable
  part's NULLs into one bucket that is unique among itself:

  ```sql
  CREATE UNIQUE INDEX idx_sys_view_def_active ON sys_view_definition
    (name, COALESCE(organization_id, '__global__'), COALESCE(owner, ''))
    WHERE state = 'active'
  ```

  Both spellings are copied from an existing in-repo precedent rather than
  invented: `'__global__'` is ADR-0120 D3's reserved sentinel for the tenant
  column (the driver's `GLOBAL_TENANT`), and `COALESCE(owner, '')` is
  `ensureOverlayIndex`'s `COALESCE(package_id, '')` form for a non-tenant nullable
  discriminator. Neither can collide with real data — an organization id may never
  equal `'__global__'`, and an owner is a user id, never the empty string.
  **Storage is untouched**: rows keep their NULLs, only the index folds them, so
  `WHERE owner = ''` still matches nothing.

  Unchanged: archived rows stay exempt (#5839's active-only scoping survives, on
  shared views too), a shared view and a personal view may still share a name, and
  so may two tenants' or two environments' rows.

  **This is a tightening, so it can fail to build.** Unlike #5839, rows that
  violate the new key exist in the wild today, precisely because nothing rejected
  them. The migration probes before it replaces anything, and on a conflict takes
  ADR-0120 D4's disposition: the previous index is left in place (the table is
  never left unconstrained), the report names the key that is not enforced, ships
  the exact `GROUP BY … HAVING COUNT(*) > 1` query that lists the offending rows,
  points at `os migrate plan` — and the boot continues. Resolve the duplicate
  active shared views, restart, and the tightening applies itself.

  Dialects with no partial indexes (MySQL/MariaDB) keep the declared bare
  composite, which is ADR-0120 D3's own degradation. That report is **raised from
  `info` to `error`**: under #5839 alone the dialect lost slot recycling, a
  functional degradation the next user hits immediately, but it now loses an
  integrity guarantee the platform states it enforces while continuing to look
  healthy — AGENTS.md's durability arm. The line names both gaps that stay open
  there and the duplicate-listing query. The unclassifiable-failure arm is raised
  with it, so the failure nobody can name is never reported more quietly than the
  one that has a name.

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
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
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

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5

## 17.0.0-rc.4

### Patch Changes

- db0d53c: `resolveEngineDeleteDispatch` 末尾改真值测试:假值标量 `where.id` 不再答 `by-id`

  `engine-delete-dispatch.ts` 的自我描述是「what does `ObjectQLEngine.delete` do with this call」的**唯一**答案,其测试文件头把赌注写得很明白:一份漂移的共享判定比没有判定更糟——每个钉在它上面的假引擎都会自信地、一致地错,而门禁照样报绿。这条性质此前在**假值标量 id** 上不成立,实测(origin/main,记录型 driver 驱动真实引擎):

  | 调用                                 | 真实 `ObjectQL.delete` | 判定(修改前) |
  | :----------------------------------- | :--------------------- | :----------- |
  | `{ where: { id: 0 } }`               | `reject`               | `by-id`      |
  | `{ where: { id: '' } }`              | `reject`               | `by-id`      |
  | `{ where: { id: 0 }, multi: true }`  | `multi`                | `by-id`      |
  | `{ where: { id: '' }, multi: true }` | `multi`                | `by-id`      |

  原因是两侧问了不同的问题:判定读 `scalarDeleteId(...) !== undefined`,而 `engine.ts` 把判定结果落进 `id` 之后按 `if (hookContext.input.id)` 分支——**真值**测试,`0` / `''` 落到 multi/reject 阶梯。于是按 `assertEngineDeleteDispatch(options)` 钉死的替身会**接受** `delete(o, { where: { id: '' } })`,而真服务器抛 `Delete requires an ID or options.multi=true`:pinned 替身在这一个输入上仍比生产者宽松,正是本模块存在的理由(#4434 形状)。`id: ''`(路径段为空 / 表单字段未填直传 `where.id`)是可达形状,不是猎奇。

  本次改的是**判定,不是引擎**。`resolveEngineDeleteDispatch` 是对 `ObjectQL.delete` 的描述,错的是描述:`delete(o, { where: { id: 0 } })` 改动前抛错,改动后照样抛错,**生产者行为零变化**,`engine.ts` 一字未动。反向做法(让 `{ id: 0 }` 变成真的按 id 删)是改生产者行为,已作为 #5747 的 B 方案明确不取。

  同时给 `ENGINE_DELETE_DISPATCH_CASES` 补上 `{ id: 0 }` / `{ id: '' }` 的有/无 `multi` 四例——此前这套逐例对照**结构上够不到**这个输入(#4868 家族:一次逐例跑不可能反驳一个没人列出来的输入),这才是判定能悄悄漂移一年的原因。`scalarDeleteId` 保持值忠实(`{ where: { id: 0 } }` 仍返回 `0`),真值测试只加在判定这一层,与 update 侧孪生模块 `scalarUpdateId` 的分法一致。

- 72c3c86: refactor(spec)!: retire `indexes[].type` and `indexes[].partial` — two authorable index keys no driver ever read (#5248, #4943)

  `IndexSchema` declared five keys; only three of them ever reached a `CREATE
INDEX`. `SqlDriver.syncDeclaredIndexes` builds every declared index through
  knex's `table.index(fields, name)` / `table.unique(fields, { indexName })`, and
  the drift differ's `DeclaredIndexInput` carries `name` / `fields` / `unique` /
  `nullSafeColumns`. So:

  - **`partial`** — documented as _"Partial index condition (SQL WHERE clause)"_ —
    produced a **full** index with the predicate silently discarded. This was the
    damaging half, because it reads as a correctness control: the platform's own
    `sys_metadata` declared `partial: "state = 'active'"` for overlay uniqueness,
    and what the declaration alone materialized was an _unrestricted_ unique index.
  - **`type`** additionally carried `.default('btree')`, so it appeared in **every**
    parse output of **every** index — an access-method knob that had never
    influenced a single statement, rendered as live configuration. (It was pinned
    as such in a `sys_presence` test, on an object that never declared it.)

  Both are the ADR-0078 no-silently-inert / ADR-0049 enforce-or-remove shape.
  Remove was chosen over enforce: enforcing needs per-dialect algorithm mapping
  (`gin`/`gist` Postgres-only, `fulltext` MySQL-family), raw-SQL `CREATE INDEX …
WHERE` on the dialects that have partial indexes at all (MySQL does not), and a
  redesign of how `isSyncReproducibleIndex` excludes partial indexes from
  incremental sync — design cost for a capability with no demand. If a real need
  appears it returns enforce-first.

  ## Migration

  | FROM                                                      | TO                                                                                              |
  | :-------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
  | `indexes: [{ fields: […], type: 'gin' }]`                 | `indexes: [{ fields: […] }]` — create the specialised index from a database-layer migration     |
  | `indexes: [{ fields: […], partial: "state = 'active'" }]` | `indexes: [{ fields: […] }]` — issue `CREATE [UNIQUE] INDEX … WHERE …` from a runtime migration |

  **One-line fix: delete the key.** Neither removal changes any DDL, because no
  DDL ever depended on them — verified byte-for-byte against the `CREATE INDEX`
  statements SQLite actually stores
  (`packages/drivers/driver-sql/src/declared-index-retired-keys.test.ts`).

  Both capabilities remain available where they are implementable. The index
  method is the driver/dialect's choice. A partial index is issued as raw SQL from
  a runtime migration — exactly what `metadata-protocol`'s `ensureOverlayIndex`
  already does for `sys_metadata`, and what actually delivers that table's
  active-row-scoped uniqueness today.

  ⚠️ **Not affected:** driver-sql's own `partial` flag (`parseIndexDdl` /
  `introspectIndexes` / `isSyncReproducibleIndex`). That is a boolean parsed back
  out of the _database's own_ DDL for drift detection — the opposite direction —
  so migration-created partial indexes stay recognized and exempt from incremental
  sync, unchanged.

  ## The retirement kit

  - `retiredKey()` tombstones at `IndexSchema` (the shape is deliberately
    `.strip()`, so a plain delete would swap one silent no-op for another): writing
    either key is now a `tsc` error and a parse error carrying the prescription.
    They sit at the bottom of the shape per the #5606 renderer note.
  - **ADR-0087 D2 conversion + D3 chain step** (`object-index-type-partial-removed`,
    `toMajor: 17`, wired into the existing step-17 chain): strips both keys from
    `objects[]` and `objectExtensions[]`; `os migrate meta --from 16` rewrites sources
    mechanically. A pure lossless delete — there was no effect to lose.
  - **Producers flipped:** `sys_metadata` (`idx_sys_metadata_overlay_active`, the
    case #4943 named) and `sys_view_definition` (`idx_sys_view_def_active`), both
    with their comments corrected to say what is actually materialized.
  - Published skill (`objectstack-data`), `content/docs/data-modeling/objects.mdx`,
    liveness ledger note and generated baselines updated.

- 51a587d: 两个写动词的派发判定下沉到 `@objectstack/metadata-core` —— 公共 API 零变化,一次关闭 26 条 engine-double 基线条目

  `ObjectQL.delete` / `ObjectQL.update` 的三分支派发判定(`engine-delete-dispatch.ts` #4550、
  `engine-update-dispatch.ts` #5480)从 `packages/objectql/src/` **原样搬到**
  `packages/metadata-core/src/`。这是一次搬移,不是重构:两个模块本来就零 import、纯自包含,
  判定逻辑一个字未改。

  **为什么搬。** `@objectstack/objectql` 的 `dependencies` 含 `@objectstack/metadata-protocol`,
  所以那个包里 13 个假引擎结构性地无法 import 这两个谓词 —— 反向 devDependency 即成环,
  turbo 2.10.7 直接拒绝任务图。判据来自门禁台账里
  `packages/spec/src/contracts/data-engine.test.ts` 那条 EXEMPT:反向 import 不可行时,唯一
  出路是下沉到**两边都已依赖**的包。`@objectstack/metadata-core` 正是这个包
  (`objectql -> metadata-core` 与 `metadata-protocol -> metadata-core` 都是既有边),而它自己
  的 `dependencies` 只有 `{ @objectstack/spec, zod }`,不含 objectql,故不引入新环。

  **公共 API 与既有调用点零变化。** `packages/objectql/src/engine-delete-dispatch.ts` /
  `engine-update-dispatch.ts` 保留在原路径,改为 re-export shim,因此
  `@objectstack/objectql` 仍然导出
  `resolveEngineDeleteDispatch` / `assertEngineDeleteDispatch` / `scalarDeleteId` /
  `ENGINE_DELETE_REJECT_MESSAGE` / `ENGINE_DELETE_DISPATCH_CASES` 及 update 侧的五个同名对应物
  (与全部类型),`engine.ts` 与 37 个既有 pinned 调用点一行未动。同一批符号现在也从
  `@objectstack/metadata-core` 导出。

  搭配的门禁改动:`scripts/check-engine-double-contract.mjs` 的两个 slice 现在同时接受
  `@objectstack/metadata-core` 与 `@objectstack/objectql` 两种拼写(它们指向同一个函数),
  失败提示也改为在「objectql 依赖该包」时优先建议 metadata-core。

- 946a131: fix(metadata-core,objectql): `ObjectQL.update` 的 `data.id` 同过标量测试,不再把载荷里的算子对象当主键 (#5748)

  `ObjectQL.update(object, data, options)` 用两处取主键,而这两处此前用的是**两套规则**:

  - `options.where.id` 走**标量测试** —— `{ id: { $in: [...] } }` / `{ id: [...] }` /
    `{ id: null }` 是多行谓词,不算 id(#4434 / #4550);
  - `data.id` **不做任何测试**,只要为真就原样当主键,并且先于 `where`、也先于
    `options.multi`。

  于是同一个算子对象,写在 `where.id` 里被正确识别为谓词,写在 `data.id` 里却被
  当成主键绑进 `driver.update(object, id, …)` 的主键位置,**显式声明的
  `multi: true` 被无声忽略**。后果不是数据被覆盖,而是静默失灵或难读的驱动错误:
  SQLite 侧报参数绑定错误,别的驱动可能只匹配零行 —— 两种都不会告诉调用方
  「你的 `multi` 被忽略了」。这是 declared ≠ enforced 的一种,#5393 刚给 flow 的
  `update_record` 补上的 `multi` 批量意图键正是被这条更早的规则盖掉的。

  现在 `data.id` 与 `where.id` **共用同一个标量测试**(判定在
  `packages/metadata-core/src/engine-update-dispatch.ts` 定义一次,`engine.ts` 与
  全部 fake engine 经 `resolveEngineUpdateDispatch` /
  `assertEngineUpdateDispatch` 复用同一份)。非标量 `data.id` 不算 id,因此不再
  盖住任何东西:判定按 `where.id` → `multi` → `reject` 的原有阶梯继续往下走。

  **行为矩阵(FROM → TO)。标量 `data.id` 的按 id 写法完全不受影响。**

  | 调用                                                                | FROM                       | TO                                                                |
  | :------------------------------------------------------------------ | :------------------------- | :---------------------------------------------------------------- |
  | `update(o, { id: 'rec_1', …f })`                                    | by-id `'rec_1'`            | **不变**                                                          |
  | `update(o, { id: 'rec_1', …f }, { multi: true })`                   | by-id `'rec_1'`            | **不变**(标量 `data.id` 仍先于 `multi`)                           |
  | `update(o, { id: 'rec_1', …f }, { where: { id: 'rec_2' } })`        | by-id `'rec_1'`            | **不变**(标量 `data.id` 仍先于 `where`)                           |
  | `update(o, { id: 0, …f }, { multi: true })`                         | multi                      | **不变**(真值判定,`0` 不标识行)                                   |
  | `update(o, { id: { $in: [...] }, …f }, { multi: true })`            | by-id,算子对象被绑进主键位 | **multi** —— 声明的批量意图被执行                                 |
  | `update(o, { id: ['a','b'], …f }, { multi: true })`                 | by-id,数组被绑进主键位     | **multi**                                                         |
  | `update(o, { id: { $in: [...] }, …f })`(**无** `multi`)             | by-id,算子对象被绑进主键位 | **reject**,消息不变:`Update requires an ID or options.multi=true` |
  | `update(o, { id: { $in: [...] }, …f }, { multi: false })`           | 同上                       | **reject**                                                        |
  | `update(o, { id: { $in: [...] }, …f }, { where: { id: 'rec_1' } })` | by-id,绑的是**算子对象**   | by-id,绑的是 **`'rec_1'`**                                        |

  最后一格是这次修复里唯一「判定不变、绑定值变了」的一格 —— 前后都是 `by-id`,
  变的是哪一个 id 源胜出。`ENGINE_UPDATE_DISPATCH_CASES` 因此新增可选的
  `expectId`,把落进主键位的值本身也钉住,避免用例因为「什么都没产出」而绿。

  **「无 `multi` 的非标量 `data.id`」被明确定成响亮拒绝**,不会静默升级成一次真的
  批量写 —— 这是裁决(维护者 2026-08-06)对方案 B 那条顾虑的处置:把算子对象写进
  载荷大概率是写错了位置,那就报错,而不是替作者决定他想批量写。

  无 API 变更:导出符号、类型与 `ENGINE_UPDATE_REJECT_MESSAGE` 的文案均不变。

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
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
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

## 17.0.0-rc.2

### Major Changes

- 65f184b: fix(metadata)!: `sys_metadata_history.recorded_by` stores NULL, not the sentinel string `'system'` (#4556)

  `recorded_by` is declared `Field.lookup('sys_user', { readonly: true })` — a
  foreign key. The write path filled it with `actor ?? 'system'`, so every
  metadata write without a caller actor (boot sync, migration, an internal call)
  stored the **string** `'system'` in a column whose declared type says "the id
  of a `sys_user` row". No such row exists, and `SystemUserId.SYSTEM`
  (`'usr_system'`) is not auto-provisioned on the current runtime either, so the
  value resolved to nothing under any reading. Any consumer that read the field
  by its declaration — `expand`, an owner column in a report, an audit timeline
  showing "who changed this" — got an id that could not be dereferenced.

  It had already cost twice. #4441 had to exempt every `readonly` field from the
  write-path referential-integrity check, because otherwise ordinary metadata
  authoring (package create / publish / clone) was rejected. #4551's
  dangling-reference audit had to skip the same set for the same reason. The
  field ended up the platform's only reference column that is neither enforced
  nor audited.

  **The fix is on the write path, not the declaration.** `recorded_by` stays a
  `lookup('sys_user')`; an actor-less write now stores `NULL`, and `NULL` means
  "system-initiated (boot sync, migration, scheduled job)" — the standard
  expression of "no link", and already what this column's `set_null` delete
  behaviour means. No magic system-user account (a row that can never sign in yet
  holds an identity is a new security surface), and no `actor_kind` companion
  column.

  **Breaking — the repository contract is now explicitly nullable.**

  | Surface                                   | Before   | After                                 |
  | :---------------------------------------- | :------- | :------------------------------------ |
  | `PutOptions.actor`, `DeleteOptions.actor` | `string` | `string \| null` (still **required**) |
  | `MetadataEvent.actor`                     | `string` | `string \| null`                      |
  | `MetadataItem.authoredBy`                 | `string` | `string \| null`                      |

  `actor` stays required rather than becoming optional on purpose: every call
  site must state which of the two it is, so a forgotten actor cannot silently
  become a fake foreign key. Migrating a caller:

  - **Writers** — passing a real identity: unchanged. Passing `'system'`, `''`,
    or a label to satisfy the type: pass `null` instead.
  - **Readers** — `event.actor` and `item.authoredBy` can be `null`. Handle it at
    the point of display (`actor ?? 'System'` in a UI string is fine — the fix is
    that the _stored_ value no longer lies, not that no label may ever be shown).

  Two read paths also stopped inventing a value: `SysMetadataRepository.history()`
  and `getByHash()` rendered an absent actor as the string `'unknown'`, which is
  indistinguishable from a real user id to anything that resolves the field. They
  now surface `null`.

  **Existing rows: `os migrate recorded-by`.** The stored `'system'` values are
  rewritten to `NULL` by a new command, which runs the conversion through the
  ADR-0119 D2 migration journal (chunk-atomic, resumable via `os migrate resume`).
  It is a dry run by default and safe to re-run — it selects only rows still
  holding the sentinel, so a second `--apply` converts nothing.

  The rewrite is **semantically equivalent, not a reinterpretation**: this column
  has only ever held that one sentinel, written by exactly one expression
  (`actor ?? 'system'`), and both spellings mean "no actor" — only `NULL` is
  expressible in the declared type.

  Deliberately unchanged: `sys_metadata_audit.actor` is a `text` column whose
  declaration already says "user id, system id, or `'system'`", so its `'system'`
  default is honest and stays. The #4441 `readonly` narrowing and the #4551 audit
  skip also stay — see the PR for why they are still correct.

- ce92674: feat(spec)!: retire the standalone `validation` metadata kind (#4509, ADR-0088)

  A validation rule authored as its own artifact bound to nothing and gated no
  write. `ValidationRuleSchema` carries **no object-binding key** — no `object`,
  no `objectName` — and all six variants are `strictObject`, so an author could
  not supply one either. No merge step existed. The only code that expected such a
  key was a reference-tracker row scanning a field the schema would have stripped.
  Meanwhile the engine evaluates exactly one shape: the object's own
  `validations[]` array, on insert and on every matched update row.

  So a rule created through the standalone door — a `*.validation.ts` file, or
  Studio's Validations list — parsed, saved, reported success, and intercepted
  nothing. Including a `state_machine` rule, which ADR-0020 routes through this
  same vocabulary: an author could believe they had locked down record state
  transitions and have changed nothing at all.

  Under ADR-0088 the kind fails the admission test on its first clause: a rule has
  no independent lifecycle, because it only means something against an object. And
  unlike the sibling disconnects closed in this batch, it could not be bridged into
  one — the shape has nowhere to name its object.

  **The rule vocabulary is untouched.** `ValidationRuleSchema` and all six
  variants are unchanged and fully live; the engine's evaluation path is not
  modified by this change. It is the _kind_ that was inert, not the schema. The
  liveness ledger keeps governing it through the gate's `SPEC_ONLY_SCHEMAS`
  override (alongside `webhook` and `query`), because an ungoverned live schema is
  exactly how the next drift would hide.

  **Migration.** Move the rule into the owning object's `validations:` array — the
  rule body is identical, same schema, same six variants:

  ```ts
  // before — a standalone *.validation.ts, which never ran
  export default defineValidation({ name: 'amount_positive', type: 'script', … })

  // after — on the object, where rules are evaluated
  ObjectSchema.create({
    name: 'invoice',
    validations: [{ name: 'amount_positive', type: 'script', … }],
  })
  ```

  Removed: the registry entry (and its `*.validation.ts` / `*.validation.yml`
  patterns), the `MetadataTypeSchema` member, the metadata-core lockstep enum
  member, the schema-map entry, the create seed, Studio's Validations nav item and
  its hand-crafted form, and the dangling reference-tracker row. Standalone rows
  already in `sys_metadata` are left alone — they were never evaluated, so nothing
  changes behaviorally.

### Patch Changes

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
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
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

## 17.0.0-rc.1

### Minor Changes

- f5a4ef0: refactor!: ADR-0112 batch 2 — sweep the lowercase error-code emitters (#4003)

  Continues #3841 per ADR-0112. Batch 1 (#3988) settled the vocabulary and closed
  the set; this batch moves the emitters that still spoke lowercase `snake_case`
  onto it.

  **Wire-visible change.** Error codes on these surfaces change spelling. Generic
  conditions collapse onto the standard catalog rather than keeping a synonym:
  `unauthorized`/`unauthenticated` → `UNAUTHENTICATED`, `forbidden` →
  `PERMISSION_DENIED`, `not_found` → `RESOURCE_NOT_FOUND`, `internal` →
  `INTERNAL_ERROR`, `unavailable` → `SERVICE_UNAVAILABLE`, `not_supported` →
  `NOT_IMPLEMENTED`, `bad_request` → `INVALID_REQUEST`. Domain conditions get codes
  registered in `ERROR_CODE_LEDGER` (`MARKETPLACE_STORAGE_FAILED`,
  `PLUGIN_MANIFEST_INVALID`, `ITEM_LOCKED`, `DELIVERY_NOT_ELIGIBLE`, …). Swept:
  `cloud-connection`, `plugin-auth`, `hono`, `metadata-protocol`, `rest`,
  `service-messaging`, `service-automation`, `trigger-api`.

  Branch on `error.code` values rather than pattern-matching their case: the
  console's fix for the same rename (objectui#2977) reads codes case-insensitively
  for exactly this reason, and that is the pattern to copy in your own consumers if
  you support servers on both sides of the change.

  **Four routes stop putting a code in the message slot.** The webhook redeliver
  route, the API-trigger webhook, and two `rest` routes answered
  `{ success: false, error: '<code>', message }` — the code occupying `error`, the
  declared object envelope nowhere. They now emit `error: { code, message }`, and
  three API-trigger branches gained a message they never had. Clients reading
  `body.error` as a string on those routes must read `body.error.code`.

  **`ConnectorErrorCategory` / `ConnectorRetryStrategy`** (ADR-0112 D9a):
  `@objectstack/spec` exported two mutually incompatible `ErrorCategory` types and
  two `RetryStrategy` types. The connector-side pair is renamed; importers of the
  `integration` subpath update the name. Side effect: the api-side `ErrorCategory`
  and `RetryStrategy` now appear in the generated API reference at all — the name
  collision had been silently dropping them.

  **`OAUTH_REGISTER_FAILED` replaces an unbounded code source.** The OAuth client
  registration route put better-auth's arbitrary `body.error` string straight into
  `error.code`. The code is now ours and the upstream discriminator moved to
  `details.upstreamError`.

  **Not swept, deliberately.** `sys_metadata_audit.code` keeps its lowercase values
  (ADR-0112 D6b): it is persisted audit history, and the same column holds
  non-error outcomes (`ok`, `lock_override`). Diagnostics records that ship inside a
  200 keep theirs (D6c), as do field-level codes (D6, #3977) and the CLI's
  `--json` output contract.

  A `check:error-code-casing` CI guard now fails on a new lowercase literal in a
  code position, since the ledger's casing rule can only police codes that someone
  registers.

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
- Updated dependencies [65a3a84]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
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

## 17.0.0-rc.0

### Patch Changes

- db48ad5: fix(security,approvals,metadata-core): restore batch routes on the eight objects the #3391 P1 companion fix missed (#3026)

  The #3391 P1 contract made the bulk gate `bulk ∧ derived(child)`: a batch
  request is admitted only when the object grants the `bulk` **primitive** and the
  batched child operation is itself allowed. Before that, the `*Many` routes
  checked only the child verb, so a boilerplate CRUD-five whitelist
  (`['get','list','create','update','delete']`) batched fine.

  The companion fix — adding the `bulk` primitive wherever an explicit whitelist
  survived — was applied only inside `platform-objects`. Eight objects carrying
  the same boilerplate live in other packages and kept the gap, so `/batch`,
  `createMany`, `updateMany` and `deleteMany` answered `405
OBJECT_API_METHOD_NOT_ALLOWED` on objects whose single-record create/update/
  delete were wide open. `data-objectstack` rethrows that 405 without falling back
  to per-row writes, which surfaced as a hard error on multi-select delete in the
  Setup grids.

  Objects reclaimed (whitelist now `['get','list','create','update','delete','bulk']`):
  `sys_capability`, `sys_permission_set`, `sys_position`,
  `sys_position_permission_set`, `sys_user_permission_set`, `sys_user_position`
  (plugin-security); `sys_approval_delegation` (plugin-approvals);
  `sys_view_definition` (metadata-core).

  No new authority is granted: `bulk` only permits batching verbs each object
  already exposes one record at a time, and every batched row still passes the
  same row- and field-level permission checks. The whitelists stay explicit rather
  than being deleted — seven of the eight are `managedBy`, and
  `reconcileManagedApiMethods` (ADR-0103 D3) early-returns on a non-array
  `apiMethods`, so dropping the line would silently disable the managed-write
  backstop.

- c073b8c: refactor(metadata-core): drop `sys_view_definition`'s all-six `apiMethods` whitelist (#3026)

  #3745 completed this object's boilerplate CRUD-five whitelist to all six
  primitives so its batch routes stopped 405-ing. A whitelist naming all six is
  equivalent to no whitelist — except it stops tracking primitives the enum grows
  later — so the #3543 audit rule applies and the declaration is removed.

  No behaviour change: `undefined` resolves to `unrestricted`, whose effective
  operation set is identical to `restricted` holding all six.

  Removing it is safe HERE specifically because the object has no `managedBy`:
  `reconcileManagedApiMethods` (ADR-0103 D3) early-returns on a non-array
  `apiMethods`, so for a managed object an absent whitelist would take the
  managed-write backstop with it. That is why the RBAC objects reclaimed by #3745
  keep their explicit arrays and this one does not.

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

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
  - @objectstack/spec@16.1.0

## 16.0.0

### Patch Changes

- 62a2117: **Split the overloaded `managedBy: 'system'` bucket with an explicit `engine-owned` value (ADR-0103 addendum, #3343).** ADR-0103 deferred the enum split ("revisitable later as a rename") because a new `managedBy` value would fall through to the fully-editable `platform` default on deployed Console clients. Both reasons against it are now retired — the server-side write guard / `apiMethods` reconciliation / `/me/permissions` clamp make that fallthrough cosmetic (the write is rejected regardless of what the client renders), and objectui#2712 closed the UI union — so v16 lands it, **additively**.

  - **New enum value `engine-owned`** with the same all-locked default affordance row as `system` (`create/import/edit/delete: false`, `exportCsv: true`). It joins `ENGINE_OWNED_BUCKETS` (the engine write guard) and `GUARDED_WRITE_BUCKETS` (the `/me/permissions` clamp); the guard, `reconcileManagedApiMethods`, and the clamp mechanisms are unchanged — `engine-owned` is an explicit member of the set they already covered by resolved affordance.
  - **20 objects relabelled `system → engine-owned`** — the ones the engine owns end to end and that declared no write-opening `userActions` (the metadata store, jobs, approval runtime rows, sharing rows, `sys_automation_run`, the messaging delivery/receipt pipeline, `sys_secret`, settings). One-line, behaviour-identical per object.
  - **8 admin/user-writable objects keep `managedBy: 'system'`** (the RBAC link tables, `sys_user_preference`, `sys_approval_delegation`, the messaging config grids) — `system` now reads as "engine-managed schema, writable via `userActions`".

  Behaviour-, enforcement- and wire-identical: resolved affordances, the guard verdict, the 405 `apiMethods` reconciliation, and the permissions clamp are the same before and after — this is a self-documenting relabel, not a policy change. No data migration (`managedBy` is schema metadata) and no code branches on the `'system'` literal. Retiring the overloaded `system` entirely (moving the 8 writable objects to a dedicated bucket) is a breaking rename deferred to v17.

- 06cb319: fix(identity): close the generic-write apiMethods hole on sys_presence and sys_metadata (#3220)

  Follow-through on #1591/#3213 (better-auth apiMethods reconciliation) for two
  non-better-auth managed objects that shipped the same contradiction: their
  `enable.apiMethods` advertised generic `create`/`update`/`delete` while their
  `managedBy` bucket forbids user-context writes, leaving the generic `/data`
  route open to a write the bucket does not permit.

  - `sys_presence` (`managedBy: 'append-only'`) advertised `create`/`update`/`delete`
    (update/delete on an append-only object at that) but is written only over the
    realtime websocket/in-memory path, never through ObjectQL. Narrowed to
    `['get', 'list']`.
  - `sys_metadata` (`managedBy: 'system'`) advertised full CRUD but customization
    overlays are authored only through the metadata-protocol RPC (engine writes
    carry a transaction context, not a user session); neither the framework nor
    the Console (objectui) POSTs `/data/sys_metadata`. Narrowed to `['get', 'list']`.

  Reads stay open. The metadata-protocol / realtime write paths are engine-level
  and bypass the HTTP exposure gate, so they are unaffected — verified by the
  metadata-authoring dogfood and the objectql overlay tests.

  A blast-radius audit confirmed the broader `system`/`append-only` buckets are NOT
  safe to guard wholesale: several `system` objects (`sys_user_position`,
  `sys_user_permission_set`, `sys_position_permission_set`, `sys_user_preference`,
  `sys_import_job`) are legitimately user-writable by design (delegated
  administration, user preferences, imports). Generalizing the engine write guard
  to those buckets is intentionally NOT done here — see #3220 for the bucket-taxonomy
  root cause.

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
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

## 16.0.0-rc.1

### Patch Changes

- 62a2117: **Split the overloaded `managedBy: 'system'` bucket with an explicit `engine-owned` value (ADR-0103 addendum, #3343).** ADR-0103 deferred the enum split ("revisitable later as a rename") because a new `managedBy` value would fall through to the fully-editable `platform` default on deployed Console clients. Both reasons against it are now retired — the server-side write guard / `apiMethods` reconciliation / `/me/permissions` clamp make that fallthrough cosmetic (the write is rejected regardless of what the client renders), and objectui#2712 closed the UI union — so v16 lands it, **additively**.

  - **New enum value `engine-owned`** with the same all-locked default affordance row as `system` (`create/import/edit/delete: false`, `exportCsv: true`). It joins `ENGINE_OWNED_BUCKETS` (the engine write guard) and `GUARDED_WRITE_BUCKETS` (the `/me/permissions` clamp); the guard, `reconcileManagedApiMethods`, and the clamp mechanisms are unchanged — `engine-owned` is an explicit member of the set they already covered by resolved affordance.
  - **20 objects relabelled `system → engine-owned`** — the ones the engine owns end to end and that declared no write-opening `userActions` (the metadata store, jobs, approval runtime rows, sharing rows, `sys_automation_run`, the messaging delivery/receipt pipeline, `sys_secret`, settings). One-line, behaviour-identical per object.
  - **8 admin/user-writable objects keep `managedBy: 'system'`** (the RBAC link tables, `sys_user_preference`, `sys_approval_delegation`, the messaging config grids) — `system` now reads as "engine-managed schema, writable via `userActions`".

  Behaviour-, enforcement- and wire-identical: resolved affordances, the guard verdict, the 405 `apiMethods` reconciliation, and the permissions clamp are the same before and after — this is a self-documenting relabel, not a policy change. No data migration (`managedBy` is schema metadata) and no code branches on the `'system'` literal. Retiring the overloaded `system` entirely (moving the 8 writable objects to a dedicated bucket) is a breaking rename deferred to v17.

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- 06cb319: fix(identity): close the generic-write apiMethods hole on sys_presence and sys_metadata (#3220)

  Follow-through on #1591/#3213 (better-auth apiMethods reconciliation) for two
  non-better-auth managed objects that shipped the same contradiction: their
  `enable.apiMethods` advertised generic `create`/`update`/`delete` while their
  `managedBy` bucket forbids user-context writes, leaving the generic `/data`
  route open to a write the bucket does not permit.

  - `sys_presence` (`managedBy: 'append-only'`) advertised `create`/`update`/`delete`
    (update/delete on an append-only object at that) but is written only over the
    realtime websocket/in-memory path, never through ObjectQL. Narrowed to
    `['get', 'list']`.
  - `sys_metadata` (`managedBy: 'system'`) advertised full CRUD but customization
    overlays are authored only through the metadata-protocol RPC (engine writes
    carry a transaction context, not a user session); neither the framework nor
    the Console (objectui) POSTs `/data/sys_metadata`. Narrowed to `['get', 'list']`.

  Reads stay open. The metadata-protocol / realtime write paths are engine-level
  and bypass the HTTP exposure gate, so they are unaffected — verified by the
  metadata-authoring dogfood and the objectql overlay tests.

  A blast-radius audit confirmed the broader `system`/`append-only` buckets are NOT
  safe to guard wholesale: several `system` objects (`sys_user_position`,
  `sys_user_permission_set`, `sys_position_permission_set`, `sys_user_preference`,
  `sys_import_job`) are legitimately user-writable by design (delegated
  administration, user preferences, imports). Generalizing the engine write guard
  to those buckets is intentionally NOT done here — see #3220 for the bucket-taxonomy
  root cause.

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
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

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1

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

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0

## 14.4.0

### Minor Changes

- 7953832: ADR-0057 data lifecycle P1–P4 (#2786): platform-generated data is now bounded by construction.

  - **P1 — contract**: new `lifecycle` object property (`class: record | audit | telemetry | transient | event` + `retention` / `ttl` / `storage(rotation)` / `archive` / `reclaim`), enforced by the platform-owned **LifecycleService** registered by `ObjectQLPlugin` (default-on; disable via `OS_LIFECYCLE_DISABLED=1` or plugin `lifecycle.enabled=false`). The Reaper batch-deletes rows past `retention.maxAge` / `ttl` under a system context and reclaims space (`SqlDriver.reclaimSpace()` → SQLite `PRAGMA incremental_vacuum`). Non-`record` classes must declare a bounding policy (parse-time invariant + spec-liveness gate + dogfood storage-growth gate).
  - **P2 — rotation**: `storage: { strategy: 'rotation', shards, unit }` physically time-shards the table on SQLite — writes land in the current shard, reads go through a UNION-ALL view under the base name, expiry is an O(1) `DROP` of shards past the window. A legacy table is adopted as the first shard on upgrade. Other dialects fall back to an equivalent age-based reap.
  - **P3 — separation + Archiver**: registering a datasource named `telemetry` routes telemetry/event/audit objects to it (opt-in by existence; `transient` deliberately stays on the primary). Audit objects with `archive` declared get retain → archive → delete once the archive datasource exists; without it rows are retained, never dropped unarchived.
  - **P4 — governance**: new `lifecycle` settings namespace — runtime enable switch, per-object retention overrides (tenant-scoped: regulated tenants set years, dev sets days), per-object/per-class row quotas and growth alerts (observe-and-alert only).

  **Behavior change**: 11 platform objects now carry lifecycle declarations and their telemetry is bounded by default — `sys_activity` 14d (rotated), `sys_audit_log` 90d hot → archive (retained forever until an `archive` datasource is registered), `sys_metadata_audit` 365d → archive, `sys_job_run` / `sys_automation_run` / `sys_http_delivery` 30d, notification pipeline (`sys_notification`, delivery, receipt, inbox) 90d, `sys_device_code` expires_at + 1d. Extend windows per environment/tenant via the `lifecycle.retention_overrides` setting.

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0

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

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
  - @objectstack/spec@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0

## 12.4.0

### Minor Changes

- 60dc3ba: ADR-0087 P0 — enforce the protocol version handshake (make `engines.protocol` real).

  `PluginEnginesSchema.protocol` (ADR-0025 §3.2, protocol-first per §3.10 #3) was declared, documented, and checked by no loader or installer — an ADR-0078 "declarable-but-inert" violation. A package built against an incompatible protocol major failed deep in a schema `.parse()` or a renderer contract instead of at the boundary.

  - **`@objectstack/spec`**: exports `PROTOCOL_VERSION` / `PROTOCOL_MAJOR` (`kernel`) — the single source of truth the handshake checks against. A drift test keeps it in lockstep with the package major.
  - **`@objectstack/metadata-core`**: adds `checkProtocolCompat()` (pure, major-grained range check), `assertProtocolCompat()`, and the structured `ProtocolIncompatibleError` (`OS_PROTOCOL_INCOMPATIBLE`, carrying both versions and the `objectstack migrate meta --from N` command). It refuses only on a _positive_ mismatch determination; absent ranges are grandfathered (warn) and unrecognized ranges never cause a false rejection.
  - **`@objectstack/metadata-protocol`**: `installPackage` runs the handshake before writing to the registry — an incompatible package is refused with a machine-actionable diagnostic instead of crashing later.

  Additive and backward compatible: packages that declare no `engines.protocol` range keep loading (with a warning). Part of the ADR-0087 epic (#2643); resolves #2644.

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0

## 12.2.0

### Minor Changes

- da807f7: feat(spec)!: retire the placeholder metadata kinds `trigger`, `router`, `function`, `service` (ADR-0088).

  The registry is the contract authors — human and AI — read to learn what can be authored, and these four kinds had no authoring surface, no loader, no schema, and no (or a dead) consumer. `MetadataTypeSchema` + `DEFAULT_METADATA_TYPE_REGISTRY` shrink 30 → 26; `OPS_FILE_SUFFIX_REGEX` drops the four suffixes; the dormant objectql load path that registered QL functions from `type: 'function'` metadata items is removed (`defineStack({ functions })` / plugin `contributes.functions` remain the delivered forms); the metadata-core lockstep enum follows. `external_catalog` stays and is now annotated RUNTIME-CREATED (ADR-0062): its lack of an authoring surface is correct design. The delivered replacements: `hook` / `record_change` flows (trigger), plugin `contributes.routes` + declarative `apis:` (router), `defineStack({ functions })` (function), the plugin/service registry (service). Persisted `sys_metadata` rows are unaffected — no production read path re-parses stored `type` values through the enum.

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
  - @objectstack/spec@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0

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

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/spec@11.1.0

## 11.0.0

### Minor Changes

- 4d99a5c: Package-scoped commit history & rollback for AI authoring (ADR-0067)

  Each authoring apply now lands as one revertible **commit** on a package timeline, on top of `sys_metadata_history`:

  - New `sys_metadata_commit` object groups a turn's metadata changes (by `event_seq` range).
  - `publishPackageDrafts` records each publish as one commit (best-effort) with a per-artifact revert plan and an optional `message` / `aiModel`.
  - New protocol methods `listCommits`, `revertCommit`, `rollbackToPackageCommit` (reusing `restoreVersion` + delete; a revert is itself an append-only commit).
  - New REST routes: `GET /packages/:id/commits`, `POST /packages/:id/commits/:commitId/revert`, `POST /packages/:id/rollback`.

### Patch Changes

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
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0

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

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1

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

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0

## 9.4.0

### Minor Changes

- fef38ec: feat(metadata): package-scoped customization overlays (ADR-0048 #1824)

  A `sys_metadata` customization overlay is now keyed by `(type, name,
organization_id, package_id)`, so two installed packages shipping an item of the
  same `type`/`name` can each carry their **own** overlay. Previously the overlay
  uniqueness key was `(type, name, organization_id)` — physically one row per
  name — so customizing one package's item shadowed both, and a package-scoped
  read fell back to whichever row existed.

  - **Index**: `idx_sys_metadata_overlay_active` / `…_draft` now include
    `package_id`. The runtime migration (`ensureOverlayIndex`) uses
    `COALESCE(package_id, '')` so package-less (global) overlays stay unique among
    themselves (a plain unique index treats NULLs as distinct). DROP-then-CREATE,
    idempotent; existing rows migrate safely (the old key already guaranteed one
    row per `(type, name, org)`).
  - **Write**: `SysMetadataRepository.whereFor`/`put`/`get` scope the upsert to the
    requested package, so a save bound to package B no longer finds and overwrites
    package A's same-name overlay. A package-less save (`packageId` null) targets
    the global row.
  - **Read**: `getMetaItem` / `getMetaItemLayered` overlay lookups already prefer
    the package-scoped row; the fallback now resolves only the **global**
    (`package_id IS NULL`) overlay, never a _different_ package's row. Package-less
    readers are unchanged (match-any, back-compat).

  Verified live against a real collision (two packages each shipping
  `page/showcase_task_workbench`): two overlay rows coexist, and `?package=` single
  reads + the `?layers=true` Studio editor view each return that package's own
  overlay; the unique index migrated in place.

  Known follow-up: the _unscoped list_ (`GET /meta/:type` with no `?package=`)
  still dedupes by bare name, so when two packages both carry an overlay on the
  same name the list collapses them — the per-package single-item and editor paths
  are unaffected. Tracked for the list-dedup-by-name work.

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0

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

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0

## 7.7.0

### Patch Changes

- 764c747: fix(metadata): home the metadata-storage objects in metadata-core and register them from ObjectQL

  Standalone "host config" apps boot without `@objectstack/metadata`'s MetadataPlugin, so nobody registered the metadata-storage objects (`sys_metadata`, `_history`, `_audit`, `sys_view_definition`) into ObjectQL — their tables were never schema-synced and ObjectQL's own protocol (`loadMetaFromDb` / `getMetaItems`) failed with `no such table: sys_metadata` on every read.

  - Move the four storage-object definitions from `@objectstack/platform-objects/metadata` to `@objectstack/metadata-core` (the lowest package shared by their real consumers); `platform-objects/metadata` now re-exports them for back-compat.
  - `ObjectQLPlugin` registers these objects itself (gated on `environmentId === undefined`, mirroring `restoreMetadataFromDb`) so their tables always sync on platform/standalone kernels.
  - Gate the SQL driver's tenant-audit warning on actual multi-tenant mode — `organization_id` now exists on every table, so column presence alone no longer implies "tenant-scoped"; single-tenant boots no longer spam the warning for system writes.

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0

## 7.6.0

## 7.5.0

## 7.4.1

## 7.4.0

## 7.3.0

## 7.2.1

## 7.2.0

## 7.1.0

## 7.0.0

## 6.9.0

## 6.8.1

## 6.8.0

## 6.7.1

## 6.7.0

## 6.6.0

## 6.5.1

## 6.5.0

## 6.4.0

## 6.3.0

## 6.2.0

## 6.1.1

## 6.1.0

## 6.0.0

## 5.2.0

### Patch Changes

- bab2b20: feat(approvals): execution-pinned approval processes (ADR-0009)

  When an approval request is submitted, the engine now records a `process_hash`
  on `sys_approval_request` — the sha256 of the approval process body resolved
  through `MetadataRepository`. While the request is in flight, `approve` /
  `reject` / `recall` resolve the pinned process body via
  `MetadataRepository.getByHash`. Upgrading the approval process definition
  mid-flight therefore no longer affects requests that already started against
  the previous version.

  Behavior:

  - `sys_approval_request` gains a `process_hash` column (text, nullable,
    read-only). Existing rows keep working — the engine falls back to the
    current `sys_approval_process` projection when the column is empty.
  - `ApprovalServiceOptions` accepts an optional `metadataRepo`. When omitted
    (e.g. defining processes purely through the runtime API or in unit tests),
    pinning is silently disabled and the service behaves as before.
  - `ApprovalsServicePlugin` looks up the metadata service from the kernel
    and wires its repository automatically.
  - The metadata-core local `MetadataTypeSchema` enum was realigned with the
    canonical `@objectstack/spec/kernel` enum (drift fix: `approval`, `field`,
    `function`, `service`, …).

  This is the first user-visible consumer of the `executionPinned` capability
  introduced in ADR-0009.

## 5.1.0

### Minor Changes

- 75f4ee6: feat(metadata): introduce `executionPinned` capability for runtime version pinning (ADR-0009)

  Adds a new capability flag on the metadata type registry so that types whose runtime
  transaction rows reference a specific historical version (flow, workflow, approval)
  get unified pinning behavior — instead of every business table re-implementing its
  own snapshot column.

  - `MetadataTypeRegistryEntrySchema` gains `executionPinned: boolean`, enforced
    invariant `executionPinned ⇒ supportsVersioning`.
  - `flow`, `workflow`, `approval` flipped to `executionPinned: true`. `approval`
    also corrected to `supportsVersioning: true` (it was wrongly `false`).
  - `MetadataRepository.getByHash(ref, hash)` added to the interface. Production
    implementation in `SysMetadataRepository` resolves historical bodies through
    `sys_metadata_history` keyed by `(organization_id, type, name, checksum)`.
    In-memory and FS repositories serve HEAD-only matches.
  - `sys_metadata_history` gains an index on `(organization_id, type, name, checksum)`
    to keep hash lookups O(log n).
  - `HistoryCleanupManager` skips pinned types entirely (both age-based and
    count-based retention) — pinned-type history must never be GC'd.

  See `docs/adr/0009-execution-pinned-metadata.md` for full rationale and the
  list of rejected alternatives (no shared snapshot table, no inlined snapshot column).

## 5.0.0

### Minor Changes

- 5e9dcb4: **BREAKING — metadata: remove `project` and `branch` from `MetaRef`**

  The metadata layer no longer models project or branch. Customisation is now
  scoped purely to **organisation**. Project remains exclusively as an artifact
  packaging concept (the `objectstack.json` bundle envelope); branching is left
  to Git.

  What changed:

  - `MetaRef` is now `{ org, type, name, version? }` (was
    `{ org, project, branch, type, name, version? }`). `refKey()` is the two
    segment string `${org}/${type}/${name}` (was five segments).
  - `MetadataItem.seq` is monotonic **per org** (was per branch).
  - `BranchRef`, `MergeStrategy`, `MergeResult` types and the optional
    `fork`/`merge` methods on `MetadataRepository` are removed.
  - `ListFilter` / `WatchFilter` / `HistoryOptions` no longer accept `project`
    or `branch`.
  - `FileSystemRepository` disk layout simplified to
    `<root>/<type>/<name>.json` (was `<root>/<project>/<branch>/<type>/<name>.json`);
    change-log path is now `.objectstack/.log/main.jsonl` regardless of any
    branch concept. Constructor no longer accepts `project` / `branch`.
  - `SysMetadataRepository`: removed `projectLabel` / `branchLabel` options;
    the `sys_metadata` schema's `project_id` / `branch` columns (if present)
    are ignored. A future major release will `DROP` them.
  - `MetadataManager.setRepository(repo, opts)` no longer takes an opts object
    with `branch`.

  Migration:

  ```diff
  -const ref = { org: 'acme', project: 'crm', branch: 'main', type: 'view', name: 'home' };
  +const ref = { org: 'acme', type: 'view', name: 'home' };

  -new FileSystemRepository({ root, org: 'acme', project: 'crm', branch: 'main' });
  +new FileSystemRepository({ root, org: 'acme' });
  ```

  Existing `sys_metadata` rows continue to load; the deprecated columns are
  ignored at read time.

- 4150fe4: Add `MetadataCache` — bounded, event-invalidated LRU sitting in front of
  any `MetadataRepository`. Features:

  - Bounded by `maxEntries` and `maxBytes` (default 1024 / 8 MiB).
  - LRU eviction with touch-on-read.
  - Lazy fill on read miss; negative caching for known-absent items.
  - Subscribes to `repo.watch(filter)` and invalidates affected entries
    (including rename: both old and new keys).
  - Coalesces concurrent reads for the same key onto a single backend
    fetch (thundering-herd safe).
  - Generation counter discards in-flight fetches that race an
    invalidation, preventing stale-cache poisoning.
  - Diagnostics via `getStats()` (entries, bytes, hits, misses,
    invalidations, coalesced).

  Includes a property-based test that verifies cache→repo convergence
  under randomly-generated update sequences.

  See ADR-0008 §10 PR-3.

- 8337cdb: Add `InMemoryRepository` (reference implementation) and a parameterised
  Repository contract test suite. The contract suite, exposed at
  `@objectstack/metadata-core/testing`, verifies the seven invariants every
  backend must satisfy (atomic put, monotonic seq per branch, optimistic
  locking, canonical hashing, event ordering, watch resumability,
  tombstones).

  Includes implementation-specific tests covering the injected clock,
  canonical-hash insertion-order independence, and deep-copy isolation
  between caller and store.

  See ADR-0008 §10 PR-2.

- 58835a6: Add `LayeredRepository` — composes N `MetadataRepository`s into a
  read-through stack. Reads walk top-to-bottom; writes route to the
  topmost writable layer; `list()` deduplicates by `refKey` preferring
  the top; `history()` and `watch()` merge events from all layers,
  tagging each event's `source` with `<layer>:<original-source>`. The
  multiplexed `watch()` correctly cancels all child iterators when the
  consumer calls `return()`.

  Enables the canonical "system built-ins under user overlay" pattern
  described in ADR-0008.

  See ADR-0008 §10 PR-5.

- 8cc30b4: New package: Repository contracts for the metadata lifecycle (ADR-0008).

  Definitions only — no I/O. Exports Zod schemas, the
  `MetadataRepository` interface, canonical-form helpers
  (`canonicalize`, `hashSpec`), and typed errors (`ConflictError`,
  `NotFoundError`, `SchemaValidationError`).

  This is M0 PR-1 of the four-layer metadata refactor. Subsequent PRs
  add `InMemoryRepository`, `MetadataCache`, `FileSystemRepository`
  and migrate the existing `MetadataManager` / HMR plumbing onto the
  new contracts.

### Patch Changes

- 32ce912: Add `@objectstack/metadata-fs` — Node-only `FileSystemRepository`
  implementation of the M0 Repository contract.

  Layout:

  ```
  <root>/
    <type>/<name>.json          # canonical body (atomic rename writes)
    .objectstack/.log/<branch>.jsonl   # append-only change log
  ```

  Features:

  - All 17 contract tests pass (`singleBranch: true`).
  - Per-key serialization via `KeyedMutex`.
  - Atomic writes via tmpfile + rename.
  - Heads and `seq` recovered from the JSONL log on `start()` — survives
    process restart.
  - chokidar watcher translates external edits (e.g. VSCode saves) into
    `MetadataEvent`s with `source: 'fs'`.
  - Self-write suppression: 200ms window prevents the watcher from
    re-emitting events for files we wrote ourselves.
  - Manual `AsyncIterator` for `watch()` to mirror the in-memory pattern.

  Also (`metadata-core`):

  - Add `singleBranch` option to `runRepositoryContractTests` so
    single-branch backends (like the FS one) skip the cross-branch test.
  - Switch tsup `splitting: true` so `index.js` and `testing.js` share a
    single `ConflictError` class identity (was double-bundled before).

  See ADR-0008 §10 PR-4.
