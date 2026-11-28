# Metadata Persistence — System Protocol

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/metadata-persistence.zod.ts`

## TypeScript Usage

```typescript
import { MetadataCollectionInfoSchema, MetadataDiffResultSchema, MetadataFallbackStrategySchema, MetadataFormatSchema, MetadataHistoryQueryOptionsSchema, MetadataHistoryQueryResultSchema, MetadataHistoryRecordSchema, MetadataHistoryRetentionPolicySchema, MetadataLoadOptionsSchema, MetadataLoadResultSchema, MetadataLoaderContractSchema, MetadataManagerConfigSchema, MetadataRecordSchema, MetadataSaveOptionsSchema, MetadataSaveResultSchema, MetadataScopeSchema, MetadataSourceSchema, MetadataStateSchema, MetadataStatsSchema, MetadataWatchEventSchema, PackagePublishResultSchema } from '@objectstack/spec/system';
import type { MetadataCollectionInfo, MetadataDiffResult, MetadataFallbackStrategy, MetadataFormat, MetadataHistoryQueryOptions, MetadataHistoryQueryResult, MetadataHistoryRecord, MetadataHistoryRetentionPolicy, MetadataLoadOptions, MetadataLoadResult, MetadataLoaderContract, MetadataManagerConfig, MetadataRecord, MetadataSaveOptions, MetadataSaveResult, MetadataScope, MetadataSource, MetadataState, MetadataStats, MetadataWatchEvent, PackagePublishResult } from '@objectstack/spec/system';

// Validate data
const result = MetadataCollectionInfoSchema.parse(data);
```

---

## MetadataCollectionInfo

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ |  |
| **count** | `number` | ✅ |  |
| **namespaces** | `string[]` | ✅ |  |


---

## MetadataDiffResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **version1** | `number` | ✅ |  |
| **version2** | `number` | ✅ |  |
| **checksum1** | `string` | ✅ |  |
| **checksum2** | `string` | ✅ |  |
| **identical** | `boolean` | ✅ |  |
| **patch** | `any[]` | optional | JSON patch operations |
| **summary** | `string` | optional | Human-readable summary of changes |


---

## MetadataFallbackStrategy

### Allowed Values

* `filesystem`
* `memory`
* `none`


---

## MetadataFormat

Metadata file format

### Allowed Values

* `yaml`
* `json`
* `typescript`
* `javascript`


---

## MetadataHistoryQueryOptions

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **limit** | `integer` | optional | Maximum number of history records to return |
| **offset** | `integer` | optional | Number of records to skip |
| **since** | `string` | optional | Only return history after this timestamp |
| **until** | `string` | optional | Only return history before this timestamp |
| **operationType** | `Enum<'create' \| 'update' \| 'publish' \| 'revert' \| 'delete'>` | optional | Filter by operation type |
| **includeMetadata** | `boolean` | optional (default: `true`) | Include full metadata payload |


---

## MetadataHistoryQueryResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **records** | `{ id: string; name: string; type: string; version: number; … }[]` | ✅ |  |
| **total** | `integer` | ✅ |  |
| **hasMore** | `boolean` | ✅ |  |

### Nested Shape: `MetadataHistoryQueryResult.records[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **type** | `string` | ✅ |  |
| **version** | `number` | ✅ | Version number at this snapshot |
| **operationType** | `Enum<'create' \| 'update' \| 'publish' \| 'revert' \| 'delete'>` | ✅ | Type of operation that created this history entry |
| **metadata** | `string \| Record<string, any> \| null` | optional | Snapshot of metadata definition at this version (raw JSON string or parsed object) |
| **checksum** | `string` | ✅ | SHA-256 checksum of metadata content |
| **previousChecksum** | `string` | optional | Checksum of the previous version |
| **changeNote** | `string` | optional | Description of changes made in this version |
| **organizationId** | `string` | optional | Organization identifier for multi-tenant isolation |
| **environmentId** | `string` | optional | Deprecated (ADR-0006 v4): legacy environment_id column. New writes leave unset. |
| **recordedBy** | `string` | optional | User who made this change |
| **recordedAt** | `string` | ✅ | Timestamp when this version was recorded |


---

## MetadataHistoryRecord

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **type** | `string` | ✅ |  |
| **version** | `number` | ✅ | Version number at this snapshot |
| **operationType** | `Enum<'create' \| 'update' \| 'publish' \| 'revert' \| 'delete'>` | ✅ | Type of operation that created this history entry |
| **metadata** | `string \| Record<string, any> \| null` | optional | Snapshot of metadata definition at this version (raw JSON string or parsed object) |
| **checksum** | `string` | ✅ | SHA-256 checksum of metadata content |
| **previousChecksum** | `string` | optional | Checksum of the previous version |
| **changeNote** | `string` | optional | Description of changes made in this version |
| **organizationId** | `string` | optional | Organization identifier for multi-tenant isolation |
| **environmentId** | `string` | optional | Deprecated (ADR-0006 v4): legacy environment_id column. New writes leave unset. |
| **recordedBy** | `string` | optional | User who made this change |
| **recordedAt** | `string` | ✅ | Timestamp when this version was recorded |


---

## MetadataHistoryRetentionPolicy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **maxVersions** | `integer` | optional | Maximum number of versions to retain |
| **maxAgeDays** | `integer` | optional | Maximum age of history records in days |
| **autoCleanup** | `boolean` | optional (default: `false`) | Enable automatic cleanup of old history |
| **cleanupIntervalHours** | `integer` | optional (default: `24`) | How often to run cleanup (in hours) |


---

## MetadataLoadOptions

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **scope** | `Enum<'system' \| 'platform' \| 'user'>` | optional |  |
| **namespace** | `string` | optional |  |
| **raw** | `boolean` | optional | Return raw file content instead of parsed JSON |
| **cache** | `boolean` | optional |  |
| **useCache** | `boolean` | optional |  |
| **validate** | `boolean` | optional |  |
| **ifNoneMatch** | `string` | optional |  |
| **recursive** | `boolean` | optional |  |
| **limit** | `number` | optional |  |
| **patterns** | `string[]` | optional |  |
| **loader** | `string` | optional | Specific loader to use (e.g. filesystem, database) |


---

## MetadataLoadResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **data** | `any` | ✅ |  |
| **stats** | `{ path?: string; size?: number; mtime?: string; hash?: string; … }` | optional |  |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |
| **source** | `string` | optional |  |
| **fromCache** | `boolean` | optional |  |
| **etag** | `string` | optional |  |
| **notModified** | `boolean` | optional |  |
| **loadTime** | `integer` | optional | How long the load took, in milliseconds |

### Nested Shape: `MetadataLoadResult.stats`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | optional |  |
| **size** | `number` | optional |  |
| **mtime** | `string` | optional |  |
| **hash** | `string` | optional |  |
| **etag** | `string` | optional |  |
| **modifiedAt** | `string` | optional |  |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |


---

## MetadataLoaderContract

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ |  |
| **protocol** | `Enum<'file:' \| 'http:' \| 's3:' \| 'datasource:' \| 'memory:'>` | ✅ | Loader protocol identifier |
| **description** | `string` | optional |  |
| **supportedFormats** | `string[]` | optional |  |
| **supportsWatch** | `boolean` | optional |  |
| **supportsWrite** | `boolean` | optional |  |
| **supportsCache** | `boolean` | optional |  |
| **capabilities** | `{ read?: boolean; write?: boolean; watch?: boolean; list?: boolean }` | ✅ |  |


---

## MetadataManagerConfig

### Properties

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

### Nested Shape: `MetadataManagerConfig.cache`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `never` | optional | [REMOVED] `cache.enabled` was removed from `MetadataManagerConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it: the outer `cache` block was declared and documented but consumed by no runtime, so `enabled: false` switched nothing off. Delete the key. The cache that actually runs is the DatabaseLoader read-through LRU under `cache.databaseLoader`; its `enabled` is the switch that is honoured. |
| **ttlSeconds** | `never` | optional | [REMOVED] `cache.ttlSeconds` was removed from `MetadataManagerConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it: the outer `cache` block was declared and documented but consumed by no runtime, so the number expired nothing. Delete the key. The TTL that is honoured is `cache.databaseLoader.ttlMs` (milliseconds, default 60000) on the DatabaseLoader read-through cache. |
| **ttl** | `never` | optional | [REMOVED] `cache.ttl` was removed from `MetadataManagerConfig` in @objectstack/spec 17 — nothing ever read it: the outer `cache` block was declared and documented but consumed by no runtime, and its unit-suffixed respelling `ttlSeconds` was retired with it before it shipped (ADR-0049 enforce-or-remove). Delete the key. The TTL that is honoured is `cache.databaseLoader.ttlMs` (milliseconds, default 60000) on the DatabaseLoader read-through cache. |
| **maxSize** | `never` | optional | [REMOVED] `cache.maxSize` was removed from `MetadataManagerConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — nothing ever read it: the outer `cache` block was declared and documented but consumed by no runtime, so the byte cap capped nothing. Delete the key. The cap that is honoured is `cache.databaseLoader.maxSize` (an entry count, default 500) on the DatabaseLoader read-through cache. |
| **databaseLoader** | `{ enabled?: boolean; maxSize?: integer; ttlMs?: integer }` | optional | DatabaseLoader read-through cache |

### Nested Shape: `MetadataManagerConfig.watchOptions`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ignored** | `string[]` | optional | Patterns to ignore |
| **persistent** | `boolean` | optional (default: `true`) | Keep process running |
| **ignoreInitial** | `boolean` | optional (default: `true`) | Ignore initial add events |

### Nested Shape: `MetadataManagerConfig.validation`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strict** | `boolean` | optional (default: `true`) | Strict validation |
| **throwOnError** | `boolean` | optional (default: `true`) | Throw on validation error |

### Nested Shape: `MetadataManagerConfig.persistence`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **writable** | `boolean` | optional (default: `true`) | Allow base metadata writes via register() |
| **overlayWritable** | `never` | optional | [REMOVED] `persistence.overlayWritable` was removed from `MetadataManagerConfig` in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — the only thing it gated was `MetadataManager.saveOverlay()`, a paper-protocol method no route or UI ever called, removed with the metadata-customization protocol (ADR-0126 supersedes it on the record). Delete the key. The base write gate that remains is `persistence.writable`; the real org-overlay writes (ADR-0005) ride the REST meta write doors' `manage_metadata` permission gate, not this flag. |


---

## MetadataRecord

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **type** | `string` | ✅ |  |
| **namespace** | `string` | optional (default: `"default"`) |  |
| **packageId** | `string` | optional | Package ID that owns/delivered this metadata |
| **managedBy** | `Enum<'package' \| 'platform' \| 'user'>` | optional | Who manages this metadata record lifecycle |
| **scope** | `Enum<'system' \| 'platform' \| 'user'>` | optional (default: `"platform"`) |  |
| **metadata** | `Record<string, any>` | ✅ |  |
| **extends** | `string` | optional | Name of the parent metadata to extend/override |
| **strategy** | `Enum<'merge' \| 'replace'>` | optional (default: `"merge"`) |  |
| **owner** | `string` | optional |  |
| **state** | `Enum<'draft' \| 'active' \| 'archived' \| 'deprecated'>` | optional (default: `"active"`) |  |
| **organizationId** | `string` | optional | Organization identifier for multi-tenant isolation |
| **tenantId** | `string` | optional | Tenant identifier for multi-tenant isolation |
| **environmentId** | `string` | optional | Deprecated (ADR-0006 v4): legacy environment_id column. New code must use organization_id only. |
| **version** | `number` | optional (default: `1`) | Record version for optimistic concurrency control |
| **checksum** | `string` | optional | Content checksum for change detection |
| **source** | `Enum<'filesystem' \| 'database' \| 'api' \| 'migration'>` | optional | Origin of this metadata record |
| **tags** | `string[]` | optional | Classification tags for filtering and grouping |
| **publishedDefinition** | `any` | optional | Snapshot of the last published definition |
| **publishedAt** | `string` | optional | When this metadata was last published |
| **publishedBy** | `string` | optional | Who published this version |
| **createdBy** | `string` | optional |  |
| **createdAt** | `string` | optional | Creation timestamp |
| **updatedBy** | `string` | optional |  |
| **updatedAt** | `string` | optional | Last update timestamp |


---

## MetadataSaveOptions

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |
| **create** | `boolean` | optional (default: `true`) |  |
| **overwrite** | `boolean` | optional (default: `true`) |  |
| **path** | `string` | optional |  |
| **prettify** | `boolean` | optional |  |
| **indent** | `number` | optional |  |
| **sortKeys** | `boolean` | optional |  |
| **backup** | `boolean` | optional |  |
| **atomic** | `boolean` | optional |  |
| **loader** | `string` | optional | Specific loader to use (e.g. filesystem, database) |


---

## MetadataSaveResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ |  |
| **path** | `string` | optional |  |
| **stats** | `{ path?: string; size?: number; mtime?: string; hash?: string; … }` | optional |  |
| **etag** | `string` | optional |  |
| **size** | `number` | optional |  |
| **saveTime** | `integer` | optional | How long the save took, in milliseconds |
| **backupPath** | `string` | optional |  |

### Nested Shape: `MetadataSaveResult.stats`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | optional |  |
| **size** | `number` | optional |  |
| **mtime** | `string` | optional |  |
| **hash** | `string` | optional |  |
| **etag** | `string` | optional |  |
| **modifiedAt** | `string` | optional |  |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |


---

## MetadataScope

### Allowed Values

* `system`
* `platform`
* `user`


---

## MetadataSource

### Allowed Values

* `filesystem`
* `database`
* `api`
* `migration`


---

## MetadataState

### Allowed Values

* `draft`
* `active`
* `archived`
* `deprecated`


---

## MetadataStats

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | optional |  |
| **size** | `number` | optional |  |
| **mtime** | `string` | optional |  |
| **hash** | `string` | optional |  |
| **etag** | `string` | optional |  |
| **modifiedAt** | `string` | optional |  |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |


---

## MetadataWatchEvent

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'added' \| 'changed' \| 'deleted'>` | ✅ |  |
| **path** | `string` | ✅ |  |
| **name** | `string` | optional |  |
| **stats** | `{ path?: string; size?: number; mtime?: string; hash?: string; … }` | optional |  |
| **metadataType** | `string` | optional |  |
| **data** | `any` | optional |  |
| **timestamp** | `string` | optional |  |

### Nested Shape: `MetadataWatchEvent.stats`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | optional |  |
| **size** | `number` | optional |  |
| **mtime** | `string` | optional |  |
| **hash** | `string` | optional |  |
| **etag** | `string` | optional |  |
| **modifiedAt** | `string` | optional |  |
| **format** | `Enum<'yaml' \| 'json' \| 'typescript' \| 'javascript'>` | optional | Metadata file format |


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

