# Metadata Plugin — Kernel Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Metadata Plugin Protocol

Defines the specification for the **Metadata Plugin** — the central authority
responsible for managing ALL metadata across the ObjectStack platform.

### Architecture
The Metadata Plugin consolidates all scattered metadata operations into a single,
cohesive plugin that "takes over" the entire platform's metadata management:

```
┌──────────────────────────────────────────────────────────────────┐
│                     Metadata Plugin                             │
│                                                                  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ Type Registry │  │  Loader      │  │ Customization Layer  │  │
│  │ (all types)   │  │  (file/db/s3)│  │ (overlay / merge)    │  │
│  └──────────────┘  └──────────────┘  └──────────────────────┘  │
│                                                                  │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐  │
│  │ Persistence  │  │  Query       │  │ Lifecycle            │  │
│  │ (db records) │  │  (search)    │  │ (validate/deploy)    │  │
│  └──────────────┘  └──────────────┘  └──────────────────────┘  │
└──────────────────────────────────────────────────────────────────┘
```

### Alignment
- **Salesforce**: Metadata API (deploy, retrieve, describe)
- **ServiceNow**: System Dictionary + Metadata API
- **Kubernetes**: API Server + CRD Registry

### References
- [kernel/metadata-loader.zod.ts](metadata-loader.md) — MetadataManager wiring (datasource, cache, write gates)
- [system/metadata-persistence.zod.ts](../system/metadata-persistence.md) — Database record format + loader/watch envelope types
- contracts/metadata-service.ts — Service interface

> **Source:** `packages/spec/src/kernel/metadata-plugin.zod.ts`

## TypeScript Usage

```typescript
import { MetadataBulkResultSchema, MetadataDependencySchema, MetadataPluginConfigSchema, MetadataPluginManifestSchema, MetadataQuerySchema, MetadataQueryResultSchema, MetadataTypeSchema, MetadataTypeRegistryEntrySchema, MetadataValidationResultSchema } from '@objectstack/spec/kernel';
import type { MetadataBulkResult, MetadataDependency, MetadataPluginConfig, MetadataPluginManifest, MetadataQuery, MetadataQueryResult, MetadataType, MetadataTypeRegistryEntry, MetadataValidationResult } from '@objectstack/spec/kernel';

// Validate data
const result = MetadataBulkResultSchema.parse(data);
```

---

## MetadataBulkResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **total** | `integer` | ✅ | Total items processed |
| **succeeded** | `integer` | ✅ | Successfully processed |
| **failed** | `integer` | ✅ | Failed items |
| **errors** | `{ type: string; name: string; error: string }[]` | optional | Per-item errors |

### Nested Shape: `MetadataBulkResult.errors[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type |
| **name** | `string` | ✅ | Item name |
| **error** | `string` | ✅ | Error message |


---

## MetadataDependency

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **sourceType** | `string` | ✅ | Dependent metadata type |
| **sourceName** | `string` | ✅ | Dependent metadata name |
| **targetType** | `string` | ✅ | Referenced metadata type |
| **targetName** | `string` | ✅ | Referenced metadata name |
| **kind** | `Enum<'reference' \| 'extends' \| 'includes' \| 'triggers'>` | ✅ | How the dependency is formed |


---

## MetadataPluginConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **storage** | `{ datasource?: string; tableName?: string; fallback?: Enum<'filesystem' \| 'memory' \| 'none'>; rootDir?: string; … }` | ✅ | Storage backend configuration |
| **customizationPolicies** | `never` | optional | [REMOVED] `config.customizationPolicies` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: no code ever read a customization policy, and the overlay protocol it configured was itself unreachable from any served surface (ADR-0126 supersedes it on the record). Delete the key. What a customization may touch is governed by the real mechanisms: ADR-0005's environment overlay (opt-in via `allowEnvironmentOverlay` on `DEFAULT_METADATA_TYPE_REGISTRY`, enforced at the metadata protocol's write doors and its served read) and ADR-0126's packaged-metadata model (clone + ledger disable). |
| **mergeStrategy** | `never` | optional | [REMOVED] `config.mergeStrategy` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: no 3-way merge engine ever existed to read it, and package upgrades do not merge customizations (ADR-0126: upgrades rewrite the packaged base; customer choices live in the ledger and are never merged). Delete the key. There is no replacement — upgrade-vs-customization separation is the model, not a configurable strategy. |
| **additionalTypes** | `never` | optional | [REMOVED] `config.additionalTypes` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: the only production writer of the metadata type registry is `setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY)`, which replaces the array outright, so nothing ever merged these entries and the live type set was exactly the built-in registry whatever you declared here. Delete the key. There is no declared-kind channel: a kind enters the live metadata-type set as a side effect of registering an ITEM of that kind (`SchemaRegistry.registerItem` during app/manifest registration, or `MetadataManager.register` at runtime); bind its schema with `registerMetadataTypeSchema(type, schema)` from your plugin's `init(ctx)` so `GET /api/v1/meta` serves a real JSON Schema for it. |
| **enableEvents** | `boolean` | optional (default: `true`) | Emit metadata change events |
| **validateOnWrite** | `boolean` | optional (default: `true`) | Validate metadata on write |
| **enableVersioning** | `boolean` | optional (default: `false`) | Track metadata version history |
| **cacheMaxItems** | `integer` | optional (default: `10000`) | Max items in memory cache |
| **bootstrap** | `Enum<'eager' \| 'lazy' \| 'artifact-only'>` | optional (default: `"eager"`) | How metadata is primed at plugin start (eager / lazy / artifact-only) |

### Nested Shape: `MetadataPluginConfig.storage`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **datasource** | `string` | optional | Datasource name reference for database persistence |
| **tableName** | `string` | optional (default: `"sys_metadata"`) | Database table name for metadata storage |
| **fallback** | `Enum<'filesystem' \| 'memory' \| 'none'>` | optional (default: `"none"`) | Fallback strategy when datasource is unavailable |
| **rootDir** | `string` | optional | Root directory path |
| **formats** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>[]` | optional (default: `["typescript","json","yaml"]`) | Enabled formats |
| **cache** | `{ databaseLoader?: object }` | optional | Cache settings — only `databaseLoader` is read at runtime; the outer keys are retired |
| **watch** | `boolean` | optional (default: `false`) | Enable file watching |
| **watchOptions** | `{ ignored?: string[]; persistent?: boolean; ignoreInitial?: boolean }` | optional | File watcher options |
| **validation** | `{ strict?: boolean; throwOnError?: boolean }` | optional | Validation settings |
| **loaderOptions** | `Record<string, any>` | optional | Loader-specific configuration |
| **persistence** | `{ writable?: boolean }` | optional | Persistence write gates |


---

## MetadataPluginManifest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `'com.objectstack.metadata'` | ✅ | Metadata plugin ID |
| **name** | `'ObjectStack Metadata Service'` | ✅ | Plugin name |
| **version** | `string` | ✅ | Plugin version (SemVer 2.0.0 — e.g. 1.2.3, 2.0.0-beta.1) |
| **type** | `'standard'` | ✅ | Plugin type |
| **description** | `string` | optional (default: `"Core metadata management service for ObjectStack platform"`) | Plugin description |
| **capabilities** | `{ crud?: boolean; query?: boolean; overlay?: boolean; watch?: boolean; … }` | ✅ | Plugin capabilities |
| **config** | `{ storage: object; enableEvents?: boolean; validateOnWrite?: boolean; enableVersioning?: boolean; … }` | optional | Plugin configuration |

### Nested Shape: `MetadataPluginManifest.capabilities`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **crud** | `boolean` | optional (default: `true`) | Supports metadata CRUD |
| **query** | `boolean` | optional (default: `true`) | Supports metadata query |
| **overlay** | `boolean` | optional (default: `true`) | Supports customization overlays |
| **watch** | `boolean` | optional (default: `false`) | Supports file watching |
| **importExport** | `boolean` | optional (default: `true`) | Supports import/export |
| **validation** | `boolean` | optional (default: `true`) | Supports schema validation |
| **versioning** | `boolean` | optional (default: `false`) | Supports version history |
| **events** | `boolean` | optional (default: `true`) | Emits metadata events |

### Nested Shape: `MetadataPluginManifest.config`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **storage** | `{ datasource?: string; tableName?: string; fallback?: Enum<'filesystem' \| 'memory' \| 'none'>; rootDir?: string; … }` | ✅ | Storage backend configuration |
| **customizationPolicies** | `never` | optional | [REMOVED] `config.customizationPolicies` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: no code ever read a customization policy, and the overlay protocol it configured was itself unreachable from any served surface (ADR-0126 supersedes it on the record). Delete the key. What a customization may touch is governed by the real mechanisms: ADR-0005's environment overlay (opt-in via `allowEnvironmentOverlay` on `DEFAULT_METADATA_TYPE_REGISTRY`, enforced at the metadata protocol's write doors and its served read) and ADR-0126's packaged-metadata model (clone + ledger disable). |
| **mergeStrategy** | `never` | optional | [REMOVED] `config.mergeStrategy` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: no 3-way merge engine ever existed to read it, and package upgrades do not merge customizations (ADR-0126: upgrades rewrite the packaged base; customer choices live in the ledger and are never merged). Delete the key. There is no replacement — upgrade-vs-customization separation is the model, not a configurable strategy. |
| **additionalTypes** | `never` | optional | [REMOVED] `config.additionalTypes` was removed from `MetadataPluginConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it never had an effect: the only production writer of the metadata type registry is `setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY)`, which replaces the array outright, so nothing ever merged these entries and the live type set was exactly the built-in registry whatever you declared here. Delete the key. There is no declared-kind channel: a kind enters the live metadata-type set as a side effect of registering an ITEM of that kind (`SchemaRegistry.registerItem` during app/manifest registration, or `MetadataManager.register` at runtime); bind its schema with `registerMetadataTypeSchema(type, schema)` from your plugin's `init(ctx)` so `GET /api/v1/meta` serves a real JSON Schema for it. |
| **enableEvents** | `boolean` | optional (default: `true`) | Emit metadata change events |
| **validateOnWrite** | `boolean` | optional (default: `true`) | Validate metadata on write |
| **enableVersioning** | `boolean` | optional (default: `false`) | Track metadata version history |
| **cacheMaxItems** | `integer` | optional (default: `10000`) | Max items in memory cache |
| **bootstrap** | `Enum<'eager' \| 'lazy' \| 'artifact-only'>` | optional (default: `"eager"`) | How metadata is primed at plugin start (eager / lazy / artifact-only) |


---

## MetadataQuery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **types** | `Enum<'object' \| 'object_extension' \| 'field' \| 'hook' \| 'seed' \| 'mapping' \| 'picklist' \| 'picklist_extension' \| 'view' \| 'form' \| 'page' \| 'dashboard' \| 'app' \| 'action' \| 'report' \| 'dataset' \| 'flow' \| 'job' \| 'datasource' \| 'external_catalog' \| 'translation' \| 'api' \| 'email_template' \| 'doc' \| 'book' \| 'permission' \| 'position' \| 'position_extension' \| 'permission_extension' \| 'capability' \| 'sharing_rule' \| 'queue' \| 'assignment_rule' \| 'agent' \| 'tool' \| 'skill' \| 'ai_context' \| 'knowledge_source'>[]` | optional | Filter by metadata types |
| **namespaces** | `string[]` | optional | Filter by namespaces |
| **packageId** | `string` | optional | Filter by owning package |
| **search** | `string` | optional | Full-text search query |
| **scope** | `Enum<'system' \| 'platform' \| 'user'>` | optional | Filter by scope |
| **state** | `Enum<'draft' \| 'active' \| 'archived' \| 'deprecated'>` | optional | Filter by lifecycle state |
| **tags** | `string[]` | optional | Filter by tags |
| **sortBy** | `Enum<'name' \| 'type' \| 'updatedAt' \| 'createdAt'>` | optional (default: `"name"`) | Sort field |
| **sortOrder** | `Enum<'asc' \| 'desc'>` | optional (default: `"asc"`) | Sort direction |
| **page** | `integer` | optional (default: `1`) | Page number |
| **pageSize** | `integer` | optional (default: `50`) | Items per page |


---

## MetadataQueryResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **items** | `{ type: string; name: string; namespace?: string; label?: string; … }[]` | ✅ | Matched metadata items |
| **total** | `integer` | ✅ | Total matching items |
| **page** | `integer` | ✅ | Current page |
| **pageSize** | `integer` | ✅ | Page size |

### Nested Shape: `MetadataQueryResult.items[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ | Metadata type |
| **name** | `string` | ✅ | Item name |
| **namespace** | `string` | optional | Namespace |
| **label** | `string` | optional | Display label |
| **scope** | `Enum<'system' \| 'platform' \| 'user'>` | optional |  |
| **state** | `Enum<'draft' \| 'active' \| 'archived' \| 'deprecated'>` | optional |  |
| **packageId** | `string` | optional |  |
| **updatedAt** | `string` | optional |  |


---

## MetadataType

### Allowed Values

* `object`
* `object_extension`
* `field`
* `hook`
* `seed`
* `mapping`
* `picklist`
* `picklist_extension`
* `view`
* `form`
* `page`
* `dashboard`
* `app`
* `action`
* `report`
* `dataset`
* `flow`
* `job`
* `datasource`
* `external_catalog`
* `translation`
* `api`
* `email_template`
* `doc`
* `book`
* `permission`
* `position`
* `position_extension`
* `permission_extension`
* `capability`
* `sharing_rule`
* `queue`
* `assignment_rule`
* `agent`
* `tool`
* `skill`
* `ai_context`
* `knowledge_source`


---

## MetadataTypeRegistryEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'object' \| 'object_extension' \| 'field' \| 'hook' \| 'seed' \| 'mapping' \| 'picklist' \| 'picklist_extension' \| 'view' \| 'form' \| 'page' \| 'dashboard' \| 'app' \| … +25 more>` | ✅ | Metadata type identifier |
| **label** | `string` | ✅ | Display label for the metadata type |
| **description** | `string` | optional | Description of the metadata type |
| **filePatterns** | `string[]` | ✅ | Glob patterns to discover files of this type |
| **supportsOverlay** | `boolean` | optional (default: `true`) | Whether a stored overlay row of an item a managed package ships may be removed through the ordinary delete door without the type's environment-overlay permission: the removal removes no managed definition, and changes what is served for permission alone; it opens no save and it decides no read |
| **allowEnvironmentOverlay** | `boolean` | optional (default: `false`) | Whether an environment may overlay an item of this type that a managed package ships (ADR-0131 D6 regime O). Decides the save door, the managed-content seal on write and on read, and App Studio's write gate; the OS_METADATA_WRITABLE hatch does not reach a managed item. Default false. |
| **allowOrgOverride** | `never` | optional | [REMOVED] `MetadataTypeRegistryEntry.allowOrgOverride` was renamed to `allowEnvironmentOverlay` in @objectstack/spec 18 (ADR-0131 D6) — the per-organization overlay axis was retired, and the key now names the one scope it governs: whether an environment may overlay an item of this type that a managed package ships. Rename the key to `allowEnvironmentOverlay`; the value is unchanged. |
| **allowRuntimeCreate** | `boolean` | optional (default: `true`) | Allow runtime creation via API |
| **supportsVersioning** | `boolean` | optional (default: `false`) | Whether version history is tracked |
| **executionPinned** | `boolean` | optional (default: `false`) | Transaction rows reference a specific version_hash; history GC is disabled and getByHash() MUST resolve old hashes (ADR-0009) |
| **loadOrder** | `integer` | optional (default: `100`) | Loading priority (lower = earlier) |
| **domain** | `Enum<'data' \| 'ui' \| 'automation' \| 'system' \| 'security' \| 'ai'>` | ✅ | Protocol domain |
| **actions** | `{ name: string; label: string \| Record<string, string>; description?: string \| object \| string \| Record<string, string>; objectName?: string; … }[]` | optional | Declarative type-level actions (e.g. datasource "Test connection"), reusing ActionSchema; merged with plugin-registered actions when emitted |

### Allowed Values: `MetadataTypeRegistryEntry.type`

* `object`
* `object_extension`
* `field`
* `hook`
* `seed`
* `mapping`
* `picklist`
* `picklist_extension`
* `view`
* `form`
* `page`
* `dashboard`
* `app`
* `action`
* `report`
* `dataset`
* `flow`
* `job`
* `datasource`
* `external_catalog`
* `translation`
* `api`
* `email_template`
* `doc`
* `book`
* `permission`
* `position`
* `position_extension`
* `permission_extension`
* `capability`
* `sharing_rule`
* `queue`
* `assignment_rule`
* `agent`
* `tool`
* `skill`
* `ai_context`
* `knowledge_source`

### Nested Shape: `MetadataTypeRegistryEntry.actions[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Machine name (lowercase snake_case) |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **description** | `string \| { dialect: 'template'; source?: string; ast?: any; meta?: object } \| string \| Record<string, string>` | optional | Explanatory line shown under the title in the action's param dialog. Carries the confirm question for an action that collects params (one dialog, not two). Not the LLM-facing `ai.description`. It is a `template` slot (ADR-0032): a bare string is shorthand for `{ dialect: 'template', source }`, and text with no hole is shown as written. Holes are `{{ path }}` or `{{ path \| formatter[:arg] }}` over `record`, the record the action runs against (the clicked row on a list, else the page's record); the values the dialog collects are not bound, since the line shows before they exist. Formatters come from the template engine's whitelist (`TEMPLATE_FORMATTERS`, `@objectstack/formula`); a hole holds no logic (no CEL, no arithmetic). Example: 'Choose the new role for `{{ record.name }}`.'. A hole over any other root, a `${…}` or single-brace `{x}` token (each named with its `{{ }}` spelling), a hole holding logic or an unknown formatter, and a blank sentence are named and refused at `objectstack validate`, `compile` and the publish gate; the text still parses, so a stored one loads until its next save. An inline locale map (`{ en, "zh-CN" }`) is accepted too, each value such a sentence. |
| **objectName** | `string` | optional | Target object this action belongs to. When set, the action is auto-merged into the object's actions array by defineStack(). |
| **icon** | `string` | optional | Icon name |
| **locations** | `Enum<'list' \| 'record' \| 'record_page' \| 'record_row' \| 'record_related' \| …>[]` | optional | Locations where this action is visible. `record_section` is drawn only by an authored record page block that renders it; the standard record page (on a phone, in the side preview, and for an object with no authored page) does not draw it, so an action that must reach every surface adds `record_page` as well, with `component: 'action:menu'` to sit in the record page's ⋯ menu rather than be a header button. `list` acts on no record (the list page toolbar); `record` acts on one record, on the record page and on each list row; `record_page` and `record_row` are one of those two only. `selection` acts on many records: the selection bar a grid shows once two or more rows are selected, on every grid view of the object, run once per selected record (the object's `actionLayout.selection` orders that bar). |
| **component** | `Enum<'action:button' \| 'action:icon' \| 'action:menu' \| 'action:group'>` | optional | Visual component override |
| **type** | `Enum<'script' \| 'url' \| 'modal' \| 'flow' \| 'api' \| 'form'>` | optional (default: `"script"`) | Action functionality type — the dispatch route. The declarative single-record field write is not a type: it is `operation: 'update'` + `patch` on the default `script` route. |
| **target** | `string` | optional | URL, Script Name, Flow ID, or API Endpoint. Supports $`{param.X}` and $`{ctx.X}` interpolation (ctx: origin, apiBase, user, org, recordId, record, selection, browserTimeZone — the viewer's IANA zone, e.g. ?timezone=$`{ctx.browserTimeZone}`). For type:'url': an http:// or https:// URL, a mailto: address, or an in-app path starting with / or ./ (a console route; a record is /apps/APP/OBJECT/record/ID, APP being the app's route segment — see onSuccess.navigate) — every other scheme and a protocol-relative //host are refused. |
| **openIn** | `Enum<'self' \| 'new-tab'>` | optional | For type:'url' — where to open `target`. 'new-tab' opens a new browser tab; 'self' navigates in place. When omitted, external/absolute URLs open in a new tab and relative URLs navigate in place. Static execution option — keep it OUT of `params` (which is user-input-collection only). |
| **handler** | `any` | optional | The code of a `script` action: a function `(input, ctx)` exported by a file in `logic/`, with `capabilities` beside it. `os build` bundles it with its imports into `body` and fails when it cannot. Refused beside `body`, `target` or `operation: 'update'`, and on any other `type`. |
| **capabilities** | `Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]` | optional | What the function in `handler` may use, the same tokens as `body.capabilities` (`[]` when it uses nothing). Required beside `handler`; refused without it. Not a permission gate: who may run the action is `requiredPermissions`. The build refuses a capability the code uses and this list does not name. |
| **timeoutMs** | `number` | optional | Time limit of the function in `handler`, in milliseconds (1 to 30000); the build moves it into `body.timeoutMs`. Refused without a `handler` function: a hand-written `body` states its own. |
| **memoryMb** | `integer` | optional | Memory limit of the function in `handler`, in megabytes (1 to 256; 32 when absent); the build moves it into `body.memoryMb`. Refused without a `handler` function that has `capabilities` beside it: a hand-written `body` states its own. |
| **handlerReads** | `Record<string, string>` | optional | Hidden fields the handler was checked for: field name to the reason the handler's answer shows nothing of it. Each entry settles the build warning `security-action-handler-reads-hidden-field` for this action and that field, whichever permission set hides it; an entry that settles no warning is reported as `security-action-handler-reads-unmatched`. Write one only after reading what the whole handler returns, shared code included: a later change of the handler is not checked again. A note for the build: it grants nothing and the runtime does not read it. Served only to callers who may read the handler's source. |
| **body** | `{ language: 'expression'; source: string } \| { language: 'js'; source: string; capabilities?: Enum<'api.read' \| 'api.write' \| 'api.transaction' \| 'crypto.uuid' \| 'log' \| …>[]; timeoutMs?: integer; … }` | optional | Action body — expression (L1) or sandboxed JS (L2). Only used when type is `script`. An action body runs as system, and its update, transfer, delete, purge or restore of an object declared managedBy: 'append-only' is refused with PERMISSION_DENIED, and so is its insert into one unless the app that owns the action owns the object. Its system elevation does not lift the organization wall: the body has its reads and writes judged by the invoking user's organization wall. A write whose own data names an organization outside it, or empties a record's organization, is refused with PERMISSION_DENIED. Where the wall denies the user (no active organization under isolated, no membership under group), its reads of an organization's records return none, its deletes remove none, and its other writes are refused with PERMISSION_DENIED. |
| **refusals** | `Record<string, { message: string; status?: integer; reasons?: Record<string, object>; params?: string[] }>` | optional | Refusal catalogue keyed by the SCREAMING_SNAKE code the action's js body throws: `{ message, status?, reasons?, params? }`. The body refuses by code only, optionally with a declared reason and params; the runtime answers with the declared message (translated through objects.`<object>`._actions.`<action>`.refusals.`<CODE>`.message, or globalActions.`<action>`.refusals.`<CODE>`.message for an object-less action, ….reasons.`<REASON>`.message for a reason, in the caller's locale, holes filled from params) and status. A code not declared here, or a reason a code with reasons does not declare, is refused loudly — at save when the body throws it literally, otherwise at run time. Only a type: 'script' action with a js body declares one |
| **texts** | `Record<string, { message: string; params?: string[]; locale?: 'caller' }>` | optional | Texts the action's js body writes into records or shows, keyed by the snake_case key it asks for with ctx.text(KEY, params): `{ message, params?, locale? }`. ctx.text answers the sentence in the organization's language (the Localization setting when somebody set it, else the app's i18n.defaultLocale), or in the caller's for an entry with locale 'caller', which is for a sentence that is shown and never stored; translated through objects.`<object>`._actions.`<action>`.texts.`<key>`.message (globalActions.`<action>`.texts.`<key>`.message for an object-less action) with the declared message as the fallback, its holes filled from params. A key not declared here is refused — at save when the body asks for it literally, otherwise at run time. Only a type: 'script' action with a js body declares one |
| **operation** | `Enum<'update'>` | optional | The declarative single-record field write, mirroring a list view's `bulkActionDefs`: `'update'` applies `patch` (merged under the collected `params`) to the current record on the data plane AS THE CALLER — never system-elevated — so the caller's permissions, the object's hooks and its validations fire as for a user edit. `type` stays at its default `'script'` (the platform action route the write is performed on); `target`/`body`/`method`/`bodyExtra` are refused beside it. `'delete'` and `'custom'` have no row-level form. |
| **patch** | `Record<string, any>` | optional | For `operation: 'update'` — static field values written to the current record, merged UNDER the user-supplied `params` so a fixed value can be declared without exposing it in the dialog. Written on the data plane as the caller: object permissions, hooks and validations fire as for a user edit. Refused on an action without `operation: 'update'` (it would be silently dropped). |
| **execution** | `Enum<'perRecord' \| 'aggregate'>` | optional | The bulk dispatch contract this action's BODY is written for, in `bulkActionDefs`' own vocabulary: 'perRecord' = one dispatch per selected row carrying that row's `recordId` (the action placed at `selection`); 'aggregate' = ONE dispatch for the whole selection carrying every id in `params._selectedIds` (a `bulkActionDefs` entry with `execution: 'aggregate'`). Optional with NO default — omit it only when the body genuinely serves both. An action placed at `selection` that declares 'aggregate', or a list view wiring a declared action under the other contract, is refused by `@objectstack/lint` (`action-dispatch-contract-mismatch`). |
| **params** | `{ name?: string; field?: string; objectOverride?: string; label?: string \| Record<string, string>; … }[]` | optional | Input parameters required from user — an ActionParam[] DEFINITION array, never a payload map (a static request body goes in `bodyExtra`). A param name (its `name`, or the `field` a field-backed param reads) may repeat only for per-gate variants of ONE input (declarations that differ in `visible` / `requiresFeature`, e.g. one optional and one required); the params check treats the name as `required` only when EVERY declaration of it requires it, and judges its value by the FIRST declaration's shape (`type`, `multiple`, `options`), so keep that shape identical across them. |
| **submitText** | `string \| Record<string, string>` | optional | Label of the submit button in the action's param dialog, the verb the button performs (e.g. "Send", "Log Call"), in place of the default "Confirm" — the default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.submitText` (`globalActions.ACTION.submitText` for an object-less action). Only on an action with a non-empty `params`: without one no param dialog opens, so it is refused. Not `confirmText`, which is the message of a param-less action's confirm dialog. A blank label is refused. |
| **cancelText** | `string \| Record<string, string>` | optional | Label of the dismiss button on the dialog the action opens before it runs — the confirm dialog of a param-less action that declares `confirmText`, or the param dialog of an action with a non-empty `params` — in place of the default "Cancel". Name what dismissing keeps where the action's own verb is "Cancel …" or "Close …" (e.g. "Keep invitation" beside "Cancel Invitation"). The default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.cancelText` (`globalActions.ACTION.cancelText` for an object-less action). Only on an action that opens one of those dialogs: with neither `confirmText` nor a non-empty `params` no dialog opens, so it is refused. The dismiss twin of `submitText`, as on `object-form`. A blank label is refused. |
| **notices** | `Record<string, { severity?: Enum<'info' \| 'warning' \| 'error' \| 'success'>; title?: string \| Record<string, string>; body?: string \| Record<string, string>; visible?: boolean \| string \| object }>` | optional | Notices the dialog the action opens before it runs (the confirm dialog of a param-less action that declares `confirmText`, or the param dialog of an action with a non-empty `params`) draws above its description, each while its condition holds — keyed by a snake_case notice name, drawn in declared order. Each notice takes `record:alert`'s vocabulary: `severity` (info / warning / error / success), `title` and `body` (plain text, a string or an inline locale map, at least one of the two; translated at `objects.OBJECT._actions.ACTION.notices.NAME.title` / `.body`, `globalActions.ACTION.notices.NAME.*` for an object-less action), and `visible`, a condition in the shape and scope of the action's own `visible`, without the dialog's typed values. Display only: the action runs and answers the same with or without a notice. Only on an action that opens one of those dialogs, else refused. |
| **variant** | `Enum<'primary' \| 'secondary' \| 'danger' \| 'ghost' \| 'link'>` | optional | Button visual variant for styling (primary = highlighted, danger = destructive, ghost = transparent) |
| **order** | `number` | optional | Sort order within a location group (lower = higher). Promotes/demotes an action toward the record page header's primary button; stable, so actions without `order` keep their registration order. |
| **confirmText** | `string \| { dialect: 'template'; source?: string; ast?: any; meta?: object } \| string \| Record<string, string>` | optional | Confirmation message before execution — a `template` slot (ADR-0032): a bare string is shorthand for `{ dialect: 'template', source }`, and text with no hole is shown as written. Holes are `{{ path }}` or `{{ path \| formatter[:arg] }}` over `record`, the record the action runs against (the clicked row on a list, else the page's record), and — only when the action's `params` is an object of static values — `params` (`{{ params.tier }}`); an input list binds nothing, since its values are collected after the confirmation. Formatters come from the template engine's whitelist (`TEMPLATE_FORMATTERS`, `@objectstack/formula`); a hole holds no logic (no CEL, no arithmetic). Example: 'Delete `{{ record.name }}`?'. A hole over any other root, a `${…}` or single-brace `{x}` token (each named with its `{{ }}` spelling), a hole holding logic or an unknown formatter, and a blank sentence are named and refused at `objectstack validate`, `compile` and the publish gate; the text still parses, so a stored one loads until its next save. An inline locale map (`{ en, "zh-CN" }`) is accepted too, each value such a sentence. Pairing this with a non-empty `params` is refused — that opens a second dialog for one decision; put the question on `description` instead. Correct on a param-LESS action, where the confirm is the only dialog there is. |
| **successMessage** | `string \| { dialect: 'template'; source?: string; ast?: any; meta?: object } \| string \| Record<string, string>` | optional | Success message shown after the action succeeds — a `template` slot (ADR-0032): a bare string is shorthand for `{ dialect: 'template', source }`, and text with no hole is shown as written. Holes are `{{ path }}` or `{{ path \| formatter[:arg] }}` over `result`, the payload the action's handler answered (`{{ result.email }}`; for an `api` or `script` action the server response), and `record`, the record the action ran against. Formatters come from the template engine's whitelist (`TEMPLATE_FORMATTERS`, `@objectstack/formula`); a hole holds no logic (no CEL, no arithmetic). Example: 'Invitation sent to `{{ result.email }}`'. A hole over any other root, a `${…}` or single-brace `{x}` token (each named with its `{{ }}` spelling), a hole holding logic or an unknown formatter, and a blank sentence are named and refused at `objectstack validate`, `compile` and the publish gate; the text still parses, so a stored one loads until its next save. An inline locale map (`{ en, "zh-CN" }`) is accepted too, each value such a sentence. On a registered action that declares `outcomeMessages`, the entry named by the response's `outcome` is shown instead, and this message is the fallback. |
| **outcomeMessages** | `Record<string, string \| { dialect: 'template'; source?: string; ast?: any; meta?: object } \| string \| Record<string, string>>` | optional | Result copy per handler outcome, for type:'api' and type:'script' actions: keys are the snake_case `outcome` values the handler returns in its success payload (e.g. archived, already_archived, not_delivered), values the message shown for that outcome. An outcome means the work was done and says how it went (its toast tone is `outcomeSeverity`'s, success when unset); when the work was not done the handler answers a refusal instead, shown by the error path. Each message is a `template` slot (ADR-0032): a bare string is shorthand for `{ dialect: 'template', source }`, and text with no hole is shown as written. Holes are `{{ path }}` or `{{ path \| formatter[:arg] }}` over `result`, the payload the action's handler answered (`{{ result.email }}`), and `record`, the record the action ran against — the roots `successMessage` reads. Formatters come from the template engine's whitelist (`TEMPLATE_FORMATTERS`, `@objectstack/formula`); a hole holds no logic (no CEL, no arithmetic). Example: 'Invitation resent to `{{ result.email }}`'. A hole over any other root, a `${…}` or single-brace `{x}` token (each named with its `{{ }}` spelling), a hole holding logic or an unknown formatter, and a blank sentence are named and refused at `objectstack validate`, `compile` and the publish gate; the text still parses, so a stored one loads until its next save. An inline locale map (`{ en, "zh-CN" }`) is accepted too, each value such a sentence. An outcome with no entry here falls back to `successMessage`, then to the default text. Not allowed beside `resultDialog` (which suppresses the success toast) or `operation: 'update'` (no handler, so no outcome). |
| **outcomeSeverity** | `Record<string, Enum<'info' \| 'warning' \| 'error' \| 'success'>>` | optional | Toast tone per handler outcome, for type:'api' and type:'script' actions: keys are outcome names the action's `outcomeMessages` declares, values one of info, success, warning, error. An outcome with no entry is shown as success. The tone changes the toast's style only: the action still succeeded, so refresh, onSuccess, chains and undo run as for any success; when the work was NOT done, the handler answers a refusal (the error path) instead of an outcome. Not allowed where `outcomeMessages` is not. |
| **errorMessage** | `string \| Record<string, string>` | optional | Error message to show when the action fails (overrides the raw error). |
| **refreshAfter** | `boolean` | optional (default: `false`) | Refresh view after execution |
| **undoable** | `boolean` | optional | Offer an Undo affordance after this single-record update action succeeds. `operation: 'update'` is the one declared operation and the declared form of that action: what the undo captures is the prior value of EVERY field the action writes — the merged write bag, `patch` UNDER the collected `params`, not `patch` alone. An action with no `operation` declares no write set here, but `type: 'api'` is fulfilled by the console, which builds the undo envelope from `undoable` alone. Those two shapes — `operation: 'update'` and `type: 'api'` — are the whole fulfillable set; on a registered action `undoable` beside any other shape is refused, because nothing would anchor the capture. |
| **resultDialog** | `{ title?: string \| Record<string, string>; description?: string \| Record<string, string>; acknowledge?: string \| Record<string, string>; format?: Enum<'qrcode' \| 'code-list' \| 'secret' \| 'text' \| 'json' \| 'datetime'>; … }` | optional | Render API response in a one-shot reveal dialog (suppresses successMessage when set). |
| **preflight** | `{ read: object; path?: string; fields?: object[]; seed?: object[] }` | optional | Preflight read for the action's param dialog: `{ read: { url }, path?, fields?, seed? }` sends one same-origin `GET` (holes `${param.NAME}`, `${ctx.recordId}`, `${ctx.record.FIELD}`) before submit, shows the selected answer above the params and fills the `seed` params from it. Only on an action with a non-empty `params`, and not beside `execution: 'aggregate'`. UX, not authorization: the action's endpoint still judges what it receives. |
| **visible** | `boolean \| string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Visibility predicate — `true`/`false` literal, CEL string, or `{dialect, source}` envelope. The action is offered when it evaluates TRUE. Omit = always visible. |
| **requiresFeature** | `Enum<'twoFactor' \| 'organization' \| 'multiOrgEnabled' \| 'degradedTenancy' \| …>` | optional | Public auth feature flag gating this action; lowered into `visible` at parse time. |
| **requiresMembershipReach** | `Enum<'invite_member' \| 'cancel_invitation' \| 'update_member_role' \| …>` | optional | Organization endpoint (a MEMBERSHIP_REACH row) whose membership-grade gate this action follows; lowered into `visible` over current_user.positions at parse time. |
| **disabled** | `boolean \| string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Disabled predicate — `true`/`false` literal, CEL string, or `{dialect, source}` envelope. While it evaluates TRUE the console shows the action greyed and does not run it. The server does not read it, so it stops no call from the API or an agent: put a rule that must hold there in a validation, a hook, `requiredPermissions` or the action itself. Omit = never disabled. |
| **disabledReason** | `string \| Record<string, string>` | optional | Display-only reason a greyed action shows (its hover title and accessible description, or a menu item's second line) while `disabled` evaluates TRUE — the default-language string, or an inline locale map; translated at `objects.OBJECT._actions.ACTION.disabledReason` (`globalActions.ACTION.disabledReason` for an object-less action). Not a gate: the server refuses a call on its own rules (hooks, `requiredPermissions`), and nothing reads this as a condition. Omit = the default reason, "Not available for this record". A blank reason is refused. |
| **pressed** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Pressed-state predicate (CEL string or `{dialect, source}` envelope) over the same scope as `visible`: the action surface draws the button as already pressed for this reader (a toggle face, `aria-pressed`) while it evaluates TRUE. Display only — it never gates, greys or routes the action. A per-reader fact (e.g. the reader's own vote) is read from a block the object declares under `attachedOnRead`, as `has(record.viewer) && record.viewer.vote == 'helpful'`. A boolean literal is refused: a constant is a style, not a reader's state. Omit = never drawn pressed. |
| **requiredPermissions** | `string[]` | optional | [ADR-0066 D4] Capabilities required to invoke this action. Enforced with 403 on every call the platform action door (`POST /actions/:object/:action` and MCP `run_action`) dispatches, and mirrored as a UI hide. ADR-0066 D4, as amended 2026-10-29, brings a `type: api` action whose declared `target` is a same-origin platform path (exactly one leading `/`, followed by neither `/` nor a backslash, with a path after it) under that door; its `target` endpoint stays directly reachable, so it MUST still enforce this capability itself, the door's gate being the added check. A `type: api` action with an off-origin `target` is browser-only and not gated server-side. |
| **ai** | `{ exposed?: boolean; description?: string; category?: Enum<'data' \| 'action' \| 'flow' \| 'integration' \| 'vector_search' \| 'analytics' \| 'utility'>; paramHints?: Record<string, object>; … }` | optional | AI exposure (opt-in). Set ai.exposed=true + ai.description to make this callable by agents. |
| **recordIdParam** | `string` | optional | Body key to inject the row id into when running from a list row (`record_row` / `record`). |
| **recordIdField** | `string` | optional | Row field whose value seeds recordIdParam. Defaults to "id". |
| **bodyShape** | `'flat' \| { wrap: string }` | optional | Body wrapping: flat (default) or `{ wrap: key }` to nest user-collected params under a key. |
| **method** | `Enum<'POST' \| 'PATCH' \| 'PUT' \| 'DELETE'>` | optional | HTTP method for type:"api" actions. Defaults to POST. |
| **bodyExtra** | `Record<string, any>` | optional | Static request-body fields for a type:"api" action, merged last (overrides user params). `{{page.<var>}}` tokens are resolved by the runtime. This — not `params` — is where a payload goes. |
| **mode** | `Enum<'create' \| 'edit' \| 'delete' \| 'custom'>` | optional | Semantic mode of the action. |
| **opensInNewTab** | `boolean` | optional | Open the action result in a new tab. The renderer pre-opens the tab synchronously on click (popup-blocker-safe) and navigates it to the handler's redirectUrl. |
| **newTabUrl** | `string` | optional | New-tab path template on this backend, starting with / (`{recordId}` placeholder). When set with opensInNewTab, the renderer navigates the pre-opened tab to the backend origin + this path immediately — no action POST. The endpoint must enforce auth itself. An absolute URL is refused; an external page is a type:'url' action with openIn: 'new-tab'. |
| **onSuccess** | `{ navigate: string; openIn?: Enum<'self' \| 'newTab'> }` | optional | Post-success navigation for type:'api', type:'script' and type:'flow' actions. `navigate` is a route/URL template interpolating $`{param.*}`, $`{ctx.*}` and $`{result.*}` (the server response; for a flow, the completed run's answer); `openIn` defaults 'self'. A flow run that pauses at a screen or ends refused performs no navigation, and neither does an action whose user opened a record in this window from a `recordLink` of its result. The handler-return convention (`{ redirectUrl }` without openIn) keeps its 17.0.0 new-tab behavior. |
| **aria** | `never` | optional | [REMOVED] `action.aria` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — no action surface ever applied it: the button, icon, menu, group and bar renderers, the row and bulk action menus and the record quick-actions toolbar all take the accessible name from the action's `label` and never read this block, so ARIA attributes declared here parsed and then silently did not reach the DOM. Delete the key. The accessible name that IS applied is the action's required `label` — the visible button or menu-item text, and the `aria-label` of an icon-only action — so write the name you meant there. To name the region that PLACES the actions, author `ariaLabel` / `ariaDescribedBy` / `role` in the `aria` block of the placing node: `page.components[].aria` (the component that renders the actions) or the list view `aria`. Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand. |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |


---

## MetadataValidationResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **valid** | `boolean` | ✅ | Whether the metadata is valid |
| **errors** | `{ path: string; message: string; code?: string }[]` | optional | Validation errors |
| **warnings** | `{ path: string; message: string; code?: string }[]` | optional | Validation warnings |

### Nested Shape: `MetadataValidationResult.errors[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | JSON path to the invalid field |
| **message** | `string` | ✅ | Error description |
| **code** | `string` | optional | Error code |

### Nested Shape: `MetadataValidationResult.warnings[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | JSON path to the field |
| **message** | `string` | ✅ | Warning description |
| **code** | `string` | optional | Warning code |


---

