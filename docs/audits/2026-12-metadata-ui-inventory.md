# Metadata UI inventory — declared vs hard-coded, per Studio type

**Date:** 2026-12-17 · **Base:** `origin/main` `476f386ca9be305204131a8d5f5acb0b33ba68e0` · **Scope:** a
read-only reading. It changes no product code, no spec and no generated file. It is step 1 of the
epic #41772 (card #41773). Steps 2, 3 and 4 of that epic are filed from the gap list at the end
of this file.

For every metadata type that Studio or the console shows, this file records where four things
come from: the list columns, the detail form, the buttons and actions, and the type-specific
config. Each cell says whether the thing is declared in the protocol (`packages/spec`) or written
by hand in the console (`ui/**`).

## Method

1. **The type list.** `docs/audits/2026-06-metadata-functional-completeness.md` lists no metadata
   types: it catalogs authored constructs (A1–A5, Tier B, Tier C), not types. So this file
   does not build a new list either. It takes the list Studio itself declares:
   `STUDIO_MENU_PLACEMENT` in `ui/packages/app-shell/src/views/studio-design/studioMenuPlacement.ts`,
   which names every listable type in menu order. Two more types are added. `datasource` is a
   listable type that the menu draws no row for (`STUDIO_MENU_NO_ROW_TYPES`), and Setup →
   Integrations shows it. `field` is a type that the directory hides, but it has its own
   console list and its own declared form. That makes 36 rows.
2. **The declared side.** These are the four protocol registries that `/meta/types` serves:
   - `METADATA_LIST_REGISTRY` for list columns;
   - `METADATA_FORM_REGISTRY` for detail-form layouts;
   - the `actions` slot of `MetadataTypeRegistryEntrySchema`, plus `registerMetadataTypeActions`, for type-level actions;
   - `BUILTIN_METADATA_CREATE_SEEDS` for create defaults.

   Each type's Zod schema comes from `BUILTIN_METADATA_TYPE_SCHEMAS`.
3. **The hard-coded side.** These are every `registerMetadataResource(...)` call under
   `ui/packages/app-shell/src`, the per-type preview and inspector registrations, the Studio
   area's routing tables (`metadataArea.ts`, `StudioMetadataArea.tsx`) and the two generic
   pages (`ResourceListPage.tsx`, `ResourceEditPage.tsx`).
4. **Spot-check.** Every `FILE:SYMBOL` below was resolved with `git grep` on the base sha before
   the commit. The citation forms are defined in the next section.

Liveness is read from the code, not from a browser. This is the same discipline as the
`*-property-liveness` audits in this directory.

### Citation forms and path aliases

| Alias | Path |
|:--|:--|
| `SPEC/` | `packages/spec/src/` |
| `MA/` | `ui/packages/app-shell/src/views/metadata-admin/` |
| `SD/` | `ui/packages/app-shell/src/views/studio-design/` |
| `SVC/` | `ui/packages/app-shell/src/services/` |

- `FILE:SYMBOL` names a function, const, class or type that FILE declares.
- `FILE:SYMBOL.key` names the entry `key` of the object SYMBOL. For example,
  `SPEC/system/metadata-list-registry.ts:METADATA_LIST_REGISTRY.view`.
- `FILE:SYMBOL#type` names the `registerMetadataResource({ type: 'type', … })` call inside
  SYMBOL. When SYMBOL is `registerMetadataResource`, the call is at the module's top level.

### The shell, cited once

Three hard-coded pieces apply to every row. The table writes them as **SHELL**:

- **List toolbar:** `MA/ResourceListPage.tsx:DefaultMetadataList`. It holds New, Refresh,
  search, the source filter and the loose-item Move.
- **Detail toolbar:** `MA/ResourceEditPage.tsx:MetadataResourceEditPageImpl`, its `actionsNode`.
  It holds Save, Delete (Reset on an overlay), Discard draft and Publish. Save's greyed state
  is a local computation, `saveDisabled`.
- **Declared-action slot:** `MA/MetadataTypeActions.tsx:MetadataTypeActions`. This slot draws
  the type-level `ActionSchema` actions that `/meta/types` serves. It filters them by
  `locations` only, through `actionRendersAt`, and it runs only `type: 'api'`.

No list or detail page reads the object `ActionSchema` keys `visible`, `disabled` or
`disabledReason`. Those keys are declared at `SPEC/ui/action.zod.ts:ActionSchema`. No type
declares New, Edit, Delete, Duplicate or Export as an action. So the buttons column answers
**ActionSchema keys: no** on all 36 rows, and the column does not repeat it.

## Inventory

Each row's type cell gives Studio's menu tier: **c** for common, **a** for advanced, or **—**
when the type has no menu row.

| Type | List columns | Detail form | Buttons and actions | Type-specific config |
|:--|:--|:--|:--|:--|
| `object` (c) | declared `SPEC/system/metadata-list-registry.ts:METADATA_LIST_REGISTRY.object` | declared `SPEC/data/object.metadata-form.ts:objectForm`. On a package leg, the hard-coded full-screen designer `SD/DataPillar.tsx:DataPillar` takes over (`SD/metadataArea.ts:AREA_DESIGNER_PAGE_TYPES`); its canvas is `MA/previews/ObjectPreview.tsx:ObjectPreview` and its inspectors are `MA/inspectors/ObjectDefaultInspector.tsx:ObjectDefaultInspector` and `MA/inspectors/ObjectFieldInspector.tsx:ObjectFieldInspector` | SHELL on the cross-package leg; on a package leg, hard-coded designer chrome in `SD/DataPillar.tsx:DataPillar` | hard-coded `MA/anchors.ts:registerBuiltinAnchors#object` (createFields, createDerive ×2, createDefaults, searchableFields), `SVC/builtinComponents.tsx:registerMetadataResource#object` (fromDraft), and the embedded Related groups `MA/anchors.ts:registerBuiltinAnchors#__object_field` (and the index and validation groups); declared seed `SPEC/kernel/metadata-create-seeds.ts:BUILTIN_METADATA_CREATE_SEEDS.object` |
| `field` (—) | declared `METADATA_LIST_REGISTRY.field`, plus the hard-coded `object` column `SVC/builtinComponents.tsx:registerMetadataResource#field` (listExtraColumns) | declared `SPEC/data/field.metadata-form.ts:fieldForm`. Inside the object designer, the hard-coded `MA/inspectors/ObjectFieldInspector.tsx:ObjectFieldInspector` | SHELL | hard-coded `SVC/builtinComponents.tsx:registerMetadataResource#field` (searchableFields) |
| `dataset` (c) | declared `METADATA_LIST_REGISTRY.dataset`, plus the hard-coded cell `MA/anchors.ts:registerBuiltinAnchors#dataset` (listCells.object) | declared `SPEC/ui/dataset.metadata-form.ts:datasetForm`, plus hard-coded `MA/inspectors/DatasetDefaultInspector.tsx:DatasetDefaultInspector` and `MA/previews/DatasetPreview.tsx:DatasetPreview`. On a read-only package it opens the Customize editor (`SD/metadataArea.ts:AREA_CUSTOMIZE_EDITOR_TYPES`) | SHELL, plus hard-coded New dataset from the pickers `SD/datasetCreate.tsx:DatasetCreateEntry` | declared seed `BUILTIN_METADATA_CREATE_SEEDS.dataset`; hard-coded skeleton `SD/datasetCreate.tsx:buildDatasetSkeleton` |
| `app` (c) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | declared `SPEC/ui/app.metadata-form.ts:appForm`, plus hard-coded `MA/previews/AppPreview.tsx:AppPreview` and `MA/inspectors/AppNavInspector.tsx:AppNavInspector` | SHELL; the create door is hard-coded `SD/newAppDoor.ts:newAppStep` | hard-coded fallback schema `MA/default-schemas.ts:SCHEMAS.app` with fieldOrder (`MA/default-schemas.ts:registerDefaultMetadataSchemas`) |
| `page` (c) | declared `METADATA_LIST_REGISTRY.page` | declared `SPEC/ui/page.metadata-form.ts:pageForm`, plus hard-coded `MA/previews/PagePreview.tsx:PagePreview`, `MA/inspectors/PageBlockInspector.tsx:PageBlockInspector` and `MA/inspectors/PageDefaultInspector.tsx:PageDefaultInspector`. On a read-only package it opens the Customize editor (`AREA_CUSTOMIZE_EDITOR_TYPES`) | SHELL | hard-coded `MA/anchors.ts:registerBuiltinAnchors#page` (anchor, createFields, createDerive ×2, createSchema with a `type` enum, createDefaults, async createSeed), `SVC/builtinComponents.tsx:registerMetadataResource#page` (fromDraft) and `MA/default-schemas.ts:SCHEMAS.page`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.page` |
| `dashboard` (c) | declared `METADATA_LIST_REGISTRY.dashboard` | declared `SPEC/ui/dashboard.metadata-form.ts:dashboardForm`, but a plain open goes to the app, hard-coded in `SD/StudioAreaAppOpen.tsx:StudioAreaAppGate` (`SD/studioAppEdit.ts:isStudioAppEditType`). The fallback is hard-coded `MA/previews/DashboardPreview.tsx:DashboardPreview`, `MA/inspectors/DashboardDefaultInspector.tsx:DashboardDefaultInspector` and `MA/inspectors/DashboardWidgetInspector.tsx:DashboardWidgetInspector` | SHELL; New is routed to the app's design mode, hard-coded in `SD/StudioMetadataArea.tsx:AreaCreate` | hard-coded `MA/anchors.ts:registerBuiltinAnchors#dashboard` (anchor, createFields, createDerive, createDefaults), `SVC/builtinComponents.tsx:registerMetadataResource#dashboard` and `MA/default-schemas.ts:SCHEMAS.dashboard`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.dashboard` |
| `report` (c) | declared `METADATA_LIST_REGISTRY.report`, plus the hard-coded cell `MA/anchors.ts:registerBuiltinAnchors#report` (listCells.dataset) | declared `SPEC/ui/report.metadata-form.ts:reportForm`, but a plain open goes to the app (`SD/StudioAreaAppOpen.tsx:StudioAreaAppGate`). The fallback is hard-coded `MA/previews/ReportPreview.tsx:ReportPreview` and `MA/inspectors/ReportDefaultInspector.tsx:ReportDefaultInspector` | SHELL; New is routed to the app's new-report page, hard-coded in `SD/StudioMetadataArea.tsx:AreaCreate` | hard-coded `MA/anchors.ts:registerBuiltinAnchors#report` (anchor, createFields, createDerive, createDefaults) and `MA/default-schemas.ts:SCHEMAS.report`; no declared seed (the seed registry leaves report out on purpose) |
| `form` (c) | hard-coded `SD/publicForm/formListColumns.tsx:FORM_LIST_COLUMNS` | hard-coded `SD/publicForm/PublicFormsDesigner.tsx:FormItemEditPage` and `SD/publicForm/PublicFormsDesigner.tsx:FormItemCreatePage`; no form layout; schema `SPEC/ui/view.zod.ts:FormSchema` | SHELL list; the detail toolbar is the designer's own (`FormItemEditPage`) | hard-coded `SVC/builtinComponents.tsx:registerMetadataResource#form` (searchableFields, listColumns, EditPage, CreatePage) |
| `flow` (c) | declared `METADATA_LIST_REGISTRY.flow` | declared `SPEC/automation/flow.metadata-form.ts:flowForm`. On a package leg, the hard-coded full-screen designer `SD/AutomationsPillar.tsx:AutomationsPillar` takes over (`AREA_DESIGNER_PAGE_TYPES`), with `MA/previews/FlowPreview.tsx:FlowPreview` and `MA/inspectors/FlowInspector.tsx:FlowInspector` | SHELL, plus the hard-coded item menu `SD/FlowItemMoreMenu.tsx:useFlowItemMenu` (clone, delete, new similar) | hard-coded `MA/anchors.ts:registerBuiltinAnchors#flow` (anchor, createFields, createDerive, createDefaults); declared seed `BUILTIN_METADATA_CREATE_SEEDS.flow` |
| `permission` (c) | declared `METADATA_LIST_REGISTRY.permission` | declared `SPEC/security/permission.metadata-form.ts:permissionForm`, but it is replaced by the hard-coded EditPage `MA/PermissionMatrixEditor.tsx:PermissionMatrixEditPage` and, on a package leg, by `SD/StudioPermissionSetPage.tsx:StudioPermissionSetPage`; `MA/previews/PermissionPreview.tsx:PermissionPreview` | SHELL, plus the hard-coded Clone `MA/PermissionSetCloneDialog.tsx:PermissionSetCloneDialog` and the active switch `MA/CatalogActiveSwitch.tsx:CatalogActiveCell` (`MA/catalog-scope.ts:SETUP_CATALOG_TYPES`) | hard-coded `SVC/builtinComponents.tsx:registerMetadataResource#permission` (EditPage, searchableFields), `MA/anchors.ts:registerBuiltinAnchors#permission` (anchor, createFields, createDerive, createDefaults, createLive) and `MA/default-schemas.ts:SCHEMAS.permission`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.permission` |
| `position` (c) | declared `METADATA_LIST_REGISTRY.position`, plus the hard-coded Holders and Permission-sets columns `SVC/builtinComponents.tsx:registerMetadataResource#position` (listExtraColumns) | declared `SPEC/identity/position.metadata-form.ts:positionForm`, plus the hard-coded sections `MA/ResourceEditPage.tsx:ENVIRONMENT_SECTIONS` and `MA/previews/PositionPreview.tsx:PositionPreview` | SHELL, plus the hard-coded active switch (`MA/catalog-scope.ts:SETUP_CATALOG_TYPES`) | hard-coded `SVC/builtinComponents.tsx:registerMetadataResource#position` (listInclude, createLive), `MA/default-schemas.ts:registerDefaultMetadataSchemas#position` (createFields) and `MA/default-schemas.ts:SCHEMAS.position` |
| `agent` (c) | declared `METADATA_LIST_REGISTRY.agent` | declared `SPEC/ai/agent.metadata-form.ts:agentForm`, plus hard-coded `MA/previews/AgentItemTabs.tsx:useAgentItemTabs` (top tabs; the `AgentPreview` canvas was retired by #41899) | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#agent` (createFields, createSeedPlaceholders); declared seed `BUILTIN_METADATA_CREATE_SEEDS.agent` |
| `tool` (c) | declared `METADATA_LIST_REGISTRY.tool` | declared `SPEC/ai/tool.metadata-form.ts:toolForm`, plus hard-coded `MA/previews/ToolPreview.tsx:ToolPreview` | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#tool` (createFields) and `MA/default-schemas.ts:SCHEMAS.tool` |
| `skill` (c) | declared `METADATA_LIST_REGISTRY.skill` | declared `SPEC/ai/skill.metadata-form.ts:skillForm`, plus hard-coded `MA/previews/SkillPreview.tsx:SkillPreview` | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#skill` (createFields, createDefaults) and `MA/default-schemas.ts:SCHEMAS.skill`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.skill` |
| `picklist` (a) | declared `METADATA_LIST_REGISTRY.picklist` | declared schema only, with no form layout: `SPEC/data/picklist.zod.ts:PicklistSchema`; plus hard-coded `MA/previews/PicklistPreview.tsx:PicklistPreview` | SHELL | n/a |
| `hook` (a) | declared `METADATA_LIST_REGISTRY.hook` | declared `SPEC/data/hook.metadata-form.ts:hookForm`, plus hard-coded `MA/inspectors/HookDefaultInspector.tsx:HookDefaultInspector` | SHELL | hard-coded `MA/anchors.ts:registerBuiltinAnchors#hook` (anchor, createFields, createDerive, createSchema, createDefaults); declared seed `BUILTIN_METADATA_CREATE_SEEDS.hook` |
| `mapping` (a) | declared `METADATA_LIST_REGISTRY.mapping` | declared schema only: `SPEC/data/mapping.zod.ts:MappingSchema` | SHELL | declared seed `BUILTIN_METADATA_CREATE_SEEDS.mapping`; nothing in the console |
| `object_extension` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns`, keyed by `extend` | schema `SPEC/data/object.zod.ts:ObjectExtensionSchema`, which only the save door binds (`packages/metadata-protocol/src/protocol-meta-type-schema.ts:resolveOverlaySchema`), not `SPEC/kernel/metadata-type-schemas.ts:getMetadataTypeSchema`; no form layout, no preview | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#object_extension` (primaryKey, searchableFields) |
| `seed` (a) | declared `METADATA_LIST_REGISTRY.seed` | declared schema only: `SPEC/data/seed.zod.ts:SeedSchema` | SHELL | n/a |
| `picklist_extension` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | schema `SPEC/data/picklist.zod.ts:PicklistExtensionSchema`, which only the save door binds (`resolveOverlaySchema`); no form layout | SHELL | n/a |
| `view` (a) | declared `METADATA_LIST_REGISTRY.view`, plus the hard-coded `type` cell and row filter `SVC/builtinComponents.tsx:registerMetadataResource#view` (listCells, listFilter) | declared `SPEC/ui/view.metadata-form.ts:viewForm`, plus hard-coded `MA/previews/ViewPreview.tsx:ViewPreview`, `MA/inspectors/ViewInspector.tsx:ViewInspector` and `MA/inspectors/ViewInspector.tsx:ViewDefaultInspector`. On a read-only package it opens the Customize editor (`AREA_CUSTOMIZE_EDITOR_TYPES`) | SHELL | hard-coded `MA/anchors.ts:registerBuiltinAnchors#view` (anchor, createFields, createDerive, createSchema with a `kind` enum, createBuildBody) and `MA/default-schemas.ts:SCHEMAS.view`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.view` |
| `action` (a) | declared `METADATA_LIST_REGISTRY.action`, plus the hard-coded cell `MA/anchors.ts:registerBuiltinAnchors#action` (listCells.objectName) | declared `SPEC/ui/action.metadata-form.ts:actionForm`, plus hard-coded `MA/previews/ActionPreview.tsx:ActionPreview` and `MA/inspectors/ActionDefaultInspector.tsx:ActionDefaultInspector` | SHELL, plus the hard-coded activation switch `MA/ResourceEditPage.tsx:ActionItemLedgerSwitch` | hard-coded `MA/anchors.ts:registerBuiltinAnchors#action` (anchor, createFields, createDerive, createSchema, createDefaults); declared seed `BUILTIN_METADATA_CREATE_SEEDS.action` |
| `job` (a) | declared `METADATA_LIST_REGISTRY.job` | declared schema only: `SPEC/system/job.zod.ts:JobSchema`; plus hard-coded `MA/previews/JobPreview.tsx:JobPreview` | SHELL | n/a |
| `doc` (a) | declared `METADATA_LIST_REGISTRY.doc` | declared schema only: `SPEC/system/doc.zod.ts:DocSchema`; the body is written on the hard-coded canvas `MA/previews/DocPreview.tsx:DocPreview` | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#doc` (createFields, createDerive, createDefaults) |
| `book` (a) | declared `METADATA_LIST_REGISTRY.book`, plus the hard-coded cell `SVC/builtinComponents.tsx:registerMetadataResource#book` (listCells.audience) | declared schema only: `SPEC/system/book.zod.ts:BookSchema`; plus the hard-coded fallback `MA/default-schemas.ts:SCHEMAS.book` and `MA/previews/BookPreview.tsx:BookPreview` | SHELL | hard-coded `SVC/builtinComponents.tsx:registerMetadataResource#book` (searchableFields) |
| `email_template` (a) | declared `METADATA_LIST_REGISTRY.email_template` | declared `SPEC/system/email-template.metadata-form.ts:emailTemplateForm`. On a package leg, the hard-coded `SD/StudioBundleItemEditor.tsx:StudioBundleItemEditor` takes over (`SD/metadataArea.ts:AREA_FORM_EDITOR_TYPES`), with `MA/previews/EmailTemplatePreview.tsx:EmailTemplatePreview` | SHELL | hard-coded `MA/default-schemas.ts:registerDefaultMetadataSchemas#email_template` (bundleMemberField) and `MA/default-schemas.ts:SCHEMAS.email_template`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.email_template` |
| `translation` (a) | declared `METADATA_LIST_REGISTRY.translation` | declared schema only: `SPEC/system/translation.zod.ts:TranslationItemSchema`; plus the hard-coded `SD/StudioBundleItemEditor.tsx:StudioBundleItemEditor` (`AREA_FORM_EDITOR_TYPES`), `SD/StudioTranslationTable.tsx:StudioTranslationTable` and `MA/previews/TranslationPreview.tsx:TranslationPreview` | SHELL | hard-coded `MA/default-schemas.ts:SCHEMAS.translation`; declared seed `BUILTIN_METADATA_CREATE_SEEDS.translation` |
| `api` (a) | declared `METADATA_LIST_REGISTRY.api` | declared schema only: `SPEC/api/endpoint.zod.ts:ApiEndpointSchema` | SHELL | n/a |
| `external_catalog` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | n/a: no schema is bound, and `SPEC/kernel/metadata-type-schemas.ts:getMetadataTypeSchema` names this type as the one that answers `undefined`. The Sync wizard creates it at runtime | SHELL | n/a |
| `assignment_rule` (a) | declared `METADATA_LIST_REGISTRY.assignment_rule` | declared schema only: `SPEC/automation/assignment-rule.zod.ts:AssignmentRuleSchema` | SHELL | n/a |
| `sharing_rule` (a) | declared `METADATA_LIST_REGISTRY.sharing_rule`, plus the hard-coded cells and Package column `MA/anchors.ts:registerBuiltinAnchors#sharing_rule` (listCells, listExtraColumns) | declared schema only: `SPEC/security/sharing.zod.ts:SharingRuleSchema` | SHELL, plus the hard-coded Clone `MA/ResourceListPage.tsx:DECLARATION_CLONE_DIALOGS` (`MA/SharingRuleCloneDialog.tsx:SharingRuleCloneDialog`) and the active switch (`MA/catalog-scope.ts:SETUP_CATALOG_TYPES`) | hard-coded `MA/anchors.ts:registerBuiltinAnchors#sharing_rule` (iconName, searchableFields) |
| `queue` (a) | declared `METADATA_LIST_REGISTRY.queue` | declared schema only: `SPEC/security/queue.zod.ts:QueueSchema` | SHELL | n/a |
| `capability` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | declared schema only: `SPEC/security/capabilities.ts:CapabilityDeclarationSchema` | SHELL | n/a |
| `ai_context` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | declared `SPEC/ai/ai-context.metadata-form.ts:aiContextForm`, plus the hard-coded widget `MA/ContextPackRelatedEntries.tsx:ContextPackRelatedEntries` | SHELL | n/a |
| `knowledge_source` (a) | hard-coded default `MA/ResourceListPage.tsx:defaultColumns` | declared `SPEC/ai/knowledge-source.metadata-form.ts:knowledgeSourceForm` | SHELL | n/a |
| `datasource` (—, Setup → Integrations) | hard-coded ListPage `MA/datasource/DatasourceResourcePage.tsx:DatasourceResourcePage`, registered by `MA/datasource/register.ts:registerDatasourceResource` | declared schema only: `SPEC/data/datasource.zod.ts:DatasourceSchema`; plus hard-coded `MA/previews/DatasourcePreview.tsx:DatasourcePreview` | declared at runtime as `ActionSchema` through `SPEC/kernel/metadata-type-schemas.ts:registerMetadataTypeActions`. The producer is `packages/services/service-datasource/src/datasource-admin-plugin.ts:DatasourceAdminServicePlugin` (Test connection, migrate credential); `locations` is honoured, `visible`, `disabled` and `disabledReason` are not read. Plus SHELL | hard-coded `MA/datasource/register.ts:registerDatasourceResource` (ListPage, label, domain) |

### Column totals

| Column | declared | hard-coded only | n/a |
|:--|:--|:--|:--|
| List columns | 27, eight of them with a hard-coded cell or extra column | 9 (7 default columns, `form`, `datasource`) | 0 |
| Detail form, layout | 19 `METADATA_FORM_REGISTRY` layouts | `form` (designer only) | `external_catalog` |
| Detail form, schema only | 15, of which 2 are bound only by the save door | — | — |
| Buttons and actions | 1, `datasource`'s runtime-registered type actions | 36, all through SHELL | 0 |
| Type-specific config | 14 types with a declared create seed | 24 types with hard-coded console config | 11 types with neither |

## Gap list

The gaps are ordered by how many of the 36 types share each one. Each gap names the epic step it
feeds: **2** is the declarative default action set in the generic shell; **3** moves data-like
type config from console code into protocol declarations; **4** evaluates converging the
metadata form renderer with the object form renderer.

| # | Gap | Types | Count | Step |
|:--|:--|:--|:--|:--|
| G1 | The default buttons are hard-coded in SHELL: list New and Refresh, detail Save, Delete/Reset, Discard draft and Publish. No type declares them as actions, and nothing reads `ActionSchema` `visible`, `disabled` or `disabledReason`. A greyed button's reason is a local string (`saveReason`), not a declared `disabledReason` | all | 36 | 2 |
| G2 | The declared-action slot (`MetadataTypeActions`) honours only `locations`. It ignores `visible`, `disabled` and `disabledReason`, and it runs only `type: 'api'`, toasting every other kind. The slot is shared by every type; today one type has a producer (`datasource`). Step 2 wants unwired kinds refused at validation, and today they reach the toast | all (slot); `datasource` (producer) | 36 / 1 | 2 |
| G3 | The type-specific detail surface is hand-built beside (or instead of) the declared form: a preview canvas, inspectors, a full-screen designer, an `EditPage`, a bundle editor, or an open in the app | object, field, dataset, app, page, dashboard, report, form, flow, permission, position, agent, tool, skill, picklist, hook, view, action, job, doc, book, email_template, translation, ai_context, datasource | 25 | 4 |
| G4 | The create config is hard-coded in the console (`createFields`, `createDerive`, `createDefaults`, `createSchema`, `createBuildBody`, `createSeed`, `createSeedPlaceholders`, `createLive`) | object, dataset, page, dashboard, report, flow, permission, position, agent, tool, skill, hook, view, action, doc | 15 | 3 |
| G5 | No declared form layout: the detail page lays the type out from its Zod schema alone, as one auto section, or has no schema at all | picklist, mapping, object_extension, seed, picklist_extension, form, job, doc, book, translation, api, external_catalog, assignment_rule, sharing_rule, queue, capability, datasource | 17 | 3 (declare the layout); 4 for the renderer it lands on |
| G6 | There are hand-written fallback JSON Schemas with a fixed `fieldOrder`, used when `/meta/types` serves no schema (`MA/default-schemas.ts:SCHEMAS`). They are a second, console-side copy of the type's fields | app, page, dashboard, report, permission, position, tool, skill, view, book, email_template, translation | 12 | 3 |
| G7 | The console's `createDefaults` restate a structure that the spec's `BUILTIN_METADATA_CREATE_SEEDS` already declares for the same type. These are two sources for one create default. The seed registry's own header names this drift family | object, dashboard, flow, permission, hook, view (createBuildBody), action, page, skill | 9 | 3 |
| G8 | The list columns are not declared. The page falls to the console's default name/label/description, or to the console's own columns or page | app, form, object_extension, picklist_extension, external_catalog, capability, ai_context, knowledge_source, datasource | 9 | 3 |
| G9 | A declared list carries a hard-coded overlay: a `listCells` renderer, `listExtraColumns` or `listFilter`. Some are server-stamped values that are not schema keys (field `object`, position `_holderCount` and `_grantedPermissionSets`, sharing_rule `_packageId`). The rest are display renderers over declared keys | field, dataset, report, position, view, action, book, sharing_rule | 8 | 3 |
| G10 | The Related-tab anchors on `object` are hard-coded (`MA/anchors.ts:registerBuiltinAnchors`: which fields of each type point at an object) | hook, page, view, flow, permission, action, dashboard, report (plus the embedded field, index and validation groups of `object`) | 8 | 3 |
| G11 | Type-specific row and item actions are hard-coded, not declared: Clone (permission, sharing_rule), the flow item menu (clone, delete, new similar), the active switches (permission, position, sharing_rule), the action ledger switch, and New routed to the app (dashboard, report) | permission, sharing_rule, flow, position, action, dashboard, report | 7 | 2 |
| G12 | `searchableFields` is hard-coded per type; the default is name, label and description | object, field, permission, form, book, sharing_rule, object_extension | 7 | 3 |
| G13 | A schema exists, but `getMetadataTypeSchema` does not resolve it. Only the save door binds it (`resolveOverlaySchema`); the registry lookup answers no schema for the type | object_extension, picklist_extension | 2 | 3 |

### Reading the gap list

- **Step 2** is fed by G1, G2 and G11. G1 is universal and G11 lists the type-specific
  exceptions that a declared default set must either declare or leave as named extensions.
- **Step 3** is fed by G4–G10, G12 and G13. The largest single move is G5 plus G8: declare a list
  and a form layout for every type that lacks one. G6 and G7 retire console copies of what the
  spec already holds.
- **Step 4** is fed by G3: 25 types carry a hand-built surface beside or instead of the declared
  form. For `object`, `flow`, `permission`, `form`, `dashboard` and `report`, the declared form is
  not what a package-leg open shows at all.

## Notes (not findings)

- `MA/previews/index.ts:registerBuiltinPreviews` still registers previews for `profile`, `role`
  and `validation`. These are types the spec retired (ADR-0090 D2/D3; ADR-0088 for `validation`
  as a standalone kind), and they have no menu row. The registrations are dormant: no list reaches
  them.
- The default column set lives in `MA/ResourceListPage.tsx:defaultColumns`. The spec registry's
  header says the same thing in prose ("A type with no entry here gets the Studio default list
  (name, label, description)"). So the default is stated in the spec and implemented in the
  console.
