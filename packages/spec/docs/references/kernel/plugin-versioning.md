# Plugin Versioning — Kernel Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Plugin Versioning and Compatibility Protocol

Defines comprehensive versioning, compatibility checking, and dependency
resolution mechanisms for the plugin ecosystem.

Based on semantic versioning (SemVer) with extensions for:
- Compatibility matrices
- Breaking change detection
- Migration paths
- Multi-version support

> **Source:** `packages/spec/src/kernel/plugin-versioning.zod.ts`

## TypeScript Usage

```typescript
import { BreakingChangeSchema, CompatibilityLevelSchema, CompatibilityMatrixEntrySchema, DependencyConflictSchema, DeprecationNoticeSchema, MultiVersionSupportSchema, PluginCompatibilityMatrixSchema, PluginDependencyResolutionResultSchema, PluginVersionMetadataSchema, SemanticVersionSchema, VersionConstraintSchema } from '@objectstack/spec/kernel';
import type { BreakingChange, CompatibilityLevel, CompatibilityMatrixEntry, DependencyConflict, DeprecationNotice, MultiVersionSupport, PluginCompatibilityMatrix, PluginDependencyResolutionResult, PluginVersionMetadata, SemanticVersion, VersionConstraint } from '@objectstack/spec/kernel';

// Validate data
const result = BreakingChangeSchema.parse(data);
```

---

## BreakingChange

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **introducedIn** | `string` | ✅ | Version that introduced this breaking change |
| **type** | `Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| 'dependency-changed' \| 'configuration-changed' \| 'protocol-changed'>` | ✅ |  |
| **description** | `string` | ✅ |  |
| **migrationGuide** | `string` | optional | How to migrate from old to new |
| **deprecatedIn** | `string` | optional | Version where old API was deprecated |
| **removedIn** | `string` | optional | Version where old API will be removed |
| **automatedMigration** | `boolean` | optional (default: `false`) | Whether automated migration tool is available |
| **severity** | `Enum<'critical' \| 'major' \| 'minor'>` | ✅ | Impact severity |


---

## CompatibilityLevel

Compatibility level between versions

### Allowed Values

* `fully-compatible`
* `backward-compatible`
* `deprecated-compatible`
* `breaking-changes`
* `incompatible`


---

## CompatibilityMatrixEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **from** | `string` | ✅ | Version being upgraded from |
| **to** | `string` | ✅ | Version being upgraded to |
| **compatibility** | `Enum<'fully-compatible' \| 'backward-compatible' \| 'deprecated-compatible' \| 'breaking-changes' \| 'incompatible'>` | ✅ | Compatibility level between versions |
| **breakingChanges** | `{ introducedIn: string; type: Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>; description: string; migrationGuide?: string; … }[]` | optional |  |
| **migrationRequired** | `boolean` | optional (default: `false`) |  |
| **migrationComplexity** | `Enum<'trivial' \| 'simple' \| 'moderate' \| 'complex' \| 'major'>` | optional |  |
| **estimatedMigrationTimeHours** | `number` | optional | Estimated migration time in hours |
| **estimatedMigrationTime** | `never` | optional | [REMOVED] `CompatibilityMatrixEntry.estimatedMigrationTime` was renamed to `estimatedMigrationTimeHours` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in prose. Rename the key to `estimatedMigrationTimeHours`; the value (hours) is unchanged. |
| **migrationScript** | `string` | optional | Path to migration script |
| **testCoverage** | `number` | optional | Percentage of migration covered by tests |

### Nested Shape: `CompatibilityMatrixEntry.breakingChanges[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **introducedIn** | `string` | ✅ | Version that introduced this breaking change |
| **type** | `Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>` | ✅ |  |
| **description** | `string` | ✅ |  |
| **migrationGuide** | `string` | optional | How to migrate from old to new |
| **deprecatedIn** | `string` | optional | Version where old API was deprecated |
| **removedIn** | `string` | optional | Version where old API will be removed |
| **automatedMigration** | `boolean` | optional (default: `false`) | Whether automated migration tool is available |
| **severity** | `Enum<'critical' \| 'major' \| 'minor'>` | ✅ | Impact severity |


---

## DependencyConflict

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'version-mismatch' \| 'missing-dependency' \| 'circular-dependency' \| 'incompatible-versions' \| 'conflicting-interfaces'>` | ✅ |  |
| **plugins** | `{ pluginId: string; version: string; requirement?: string }[]` | ✅ |  |
| **description** | `string` | ✅ |  |
| **resolutions** | `{ strategy: Enum<'upgrade' \| 'downgrade' \| 'replace' \| 'disable' \| 'manual'>; description: string; automaticResolution?: boolean; riskLevel: Enum<'low' \| 'medium' \| 'high'> }[]` | optional |  |
| **severity** | `Enum<'critical' \| 'error' \| 'warning' \| 'info'>` | ✅ |  |

### Nested Shape: `DependencyConflict.plugins[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **pluginId** | `string` | ✅ |  |
| **version** | `string` | ✅ |  |
| **requirement** | `string` | optional | What this plugin requires |


---

## DeprecationNotice

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **feature** | `string` | ✅ | Deprecated feature identifier |
| **deprecatedIn** | `string` | ✅ |  |
| **removeIn** | `string` | optional |  |
| **reason** | `string` | ✅ |  |
| **alternative** | `string` | optional | What to use instead |
| **migrationPath** | `string` | optional | How to migrate to alternative |


---

## MultiVersionSupport

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) |  |
| **maxConcurrentVersions** | `integer` | optional (default: `2`) | How many versions can run at the same time |
| **selectionStrategy** | `Enum<'latest' \| 'stable' \| 'compatible' \| 'pinned' \| 'canary' \| 'custom'>` | optional (default: `"latest"`) |  |
| **routing** | `{ condition: string \| object; version: string; priority?: integer }[]` | optional |  |
| **rollout** | `{ enabled?: boolean; strategy: Enum<'percentage' \| 'blue-green' \| 'canary'>; percentage?: number; durationMs?: integer }` | optional |  |

### Nested Shape: `MultiVersionSupport.routing[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **condition** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | ✅ | Routing predicate (CEL). |
| **version** | `string` | ✅ | Version to use when condition matches |
| **priority** | `integer` | optional (default: `100`) | Rule priority |

### Nested Shape: `MultiVersionSupport.rollout`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) |  |
| **strategy** | `Enum<'percentage' \| 'blue-green' \| 'canary'>` | ✅ |  |
| **percentage** | `number` | optional | Percentage of traffic to new version |
| **durationMs** | `integer` | optional | Rollout duration in milliseconds |
| **duration** | `never` | optional | [REMOVED] `MultiVersionSupport.rollout.duration` was renamed to `durationMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `durationMs`; the value (milliseconds) is unchanged. |


---

## PluginCompatibilityMatrix

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **pluginId** | `string` | ✅ |  |
| **currentVersion** | `string` | ✅ |  |
| **compatibilityMatrix** | `{ from: string; to: string; compatibility: Enum<'fully-compatible' \| 'backward-compatible' \| 'deprecated-compatible' \| …>; breakingChanges?: object[]; … }[]` | ✅ |  |
| **supportedVersions** | `{ version: string; supported: boolean; endOfLife?: string; securitySupport?: boolean }[]` | ✅ |  |
| **minimumCompatibleVersion** | `string` | optional | Oldest version that can be directly upgraded |

### Nested Shape: `PluginCompatibilityMatrix.compatibilityMatrix[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **from** | `string` | ✅ | Version being upgraded from |
| **to** | `string` | ✅ | Version being upgraded to |
| **compatibility** | `Enum<'fully-compatible' \| 'backward-compatible' \| 'deprecated-compatible' \| …>` | ✅ | Compatibility level between versions |
| **breakingChanges** | `{ introducedIn: string; type: Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>; description: string; migrationGuide?: string; … }[]` | optional |  |
| **migrationRequired** | `boolean` | optional (default: `false`) |  |
| **migrationComplexity** | `Enum<'trivial' \| 'simple' \| 'moderate' \| 'complex' \| 'major'>` | optional |  |
| **estimatedMigrationTimeHours** | `number` | optional | Estimated migration time in hours |
| **estimatedMigrationTime** | `never` | optional | [REMOVED] `CompatibilityMatrixEntry.estimatedMigrationTime` was renamed to `estimatedMigrationTimeHours` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in prose. Rename the key to `estimatedMigrationTimeHours`; the value (hours) is unchanged. |
| **migrationScript** | `string` | optional | Path to migration script |
| **testCoverage** | `number` | optional | Percentage of migration covered by tests |

### Nested Shape: `PluginCompatibilityMatrix.supportedVersions[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **version** | `string` | ✅ |  |
| **supported** | `boolean` | ✅ |  |
| **endOfLife** | `string` | optional | End of support date |
| **securitySupport** | `boolean` | optional (default: `false`) | Still receives security updates |


---

## PluginDependencyResolutionResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ |  |
| **resolved** | `{ pluginId: string; version: string; resolvedVersion: string }[]` | optional |  |
| **conflicts** | `{ type: Enum<'version-mismatch' \| 'missing-dependency' \| 'circular-dependency' \| …>; plugins: object[]; description: string; resolutions?: object[]; … }[]` | optional |  |
| **warnings** | `string[]` | optional |  |
| **installationOrder** | `string[]` | optional | Plugin IDs in order they should be installed |
| **dependencyGraph** | `Record<string, string[]>` | optional | Map of plugin ID to its dependencies |


---

## PluginVersionMetadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **pluginId** | `string` | ✅ |  |
| **version** | `{ major: integer; minor: integer; patch: integer; preRelease?: string; … }` | ✅ | Semantic version number |
| **versionString** | `string` | ✅ | Full version string (e.g., 1.2.3-beta.1+build.123) |
| **releaseDate** | `string` | ✅ |  |
| **releaseNotes** | `string` | optional |  |
| **breakingChanges** | `{ introducedIn: string; type: Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>; description: string; migrationGuide?: string; … }[]` | optional |  |
| **deprecations** | `{ feature: string; deprecatedIn: string; removeIn?: string; reason: string; … }[]` | optional |  |
| **compatibilityMatrix** | `{ from: string; to: string; compatibility: Enum<'fully-compatible' \| 'backward-compatible' \| 'deprecated-compatible' \| …>; breakingChanges?: object[]; … }[]` | optional |  |
| **securityFixes** | `{ cve?: string; severity: Enum<'critical' \| 'high' \| 'medium' \| 'low'>; description: string; fixedIn: string }[]` | optional |  |
| **statistics** | `{ downloads?: integer; installations?: integer; ratings?: number }` | optional |  |
| **support** | `{ status: Enum<'active' \| 'maintenance' \| 'deprecated' \| 'eol'>; endOfLife?: string; securitySupport?: boolean }` | ✅ |  |

### Nested Shape: `PluginVersionMetadata.version`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **major** | `integer` | ✅ | Major version (breaking changes) |
| **minor** | `integer` | ✅ | Minor version (backward compatible features) |
| **patch** | `integer` | ✅ | Patch version (backward compatible fixes) |
| **preRelease** | `string` | optional | Pre-release identifier (alpha, beta, rc.1) |
| **build** | `string` | optional | Build metadata |

### Nested Shape: `PluginVersionMetadata.breakingChanges[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **introducedIn** | `string` | ✅ | Version that introduced this breaking change |
| **type** | `Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>` | ✅ |  |
| **description** | `string` | ✅ |  |
| **migrationGuide** | `string` | optional | How to migrate from old to new |
| **deprecatedIn** | `string` | optional | Version where old API was deprecated |
| **removedIn** | `string` | optional | Version where old API will be removed |
| **automatedMigration** | `boolean` | optional (default: `false`) | Whether automated migration tool is available |
| **severity** | `Enum<'critical' \| 'major' \| 'minor'>` | ✅ | Impact severity |

### Nested Shape: `PluginVersionMetadata.deprecations[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **feature** | `string` | ✅ | Deprecated feature identifier |
| **deprecatedIn** | `string` | ✅ |  |
| **removeIn** | `string` | optional |  |
| **reason** | `string` | ✅ |  |
| **alternative** | `string` | optional | What to use instead |
| **migrationPath** | `string` | optional | How to migrate to alternative |

### Nested Shape: `PluginVersionMetadata.compatibilityMatrix[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **from** | `string` | ✅ | Version being upgraded from |
| **to** | `string` | ✅ | Version being upgraded to |
| **compatibility** | `Enum<'fully-compatible' \| 'backward-compatible' \| 'deprecated-compatible' \| …>` | ✅ | Compatibility level between versions |
| **breakingChanges** | `{ introducedIn: string; type: Enum<'api-removed' \| 'api-renamed' \| 'api-signature-changed' \| 'behavior-changed' \| …>; description: string; migrationGuide?: string; … }[]` | optional |  |
| **migrationRequired** | `boolean` | optional (default: `false`) |  |
| **migrationComplexity** | `Enum<'trivial' \| 'simple' \| 'moderate' \| 'complex' \| 'major'>` | optional |  |
| **estimatedMigrationTimeHours** | `number` | optional | Estimated migration time in hours |
| **estimatedMigrationTime** | `never` | optional | [REMOVED] `CompatibilityMatrixEntry.estimatedMigrationTime` was renamed to `estimatedMigrationTimeHours` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in prose. Rename the key to `estimatedMigrationTimeHours`; the value (hours) is unchanged. |
| **migrationScript** | `string` | optional | Path to migration script |
| **testCoverage** | `number` | optional | Percentage of migration covered by tests |

### Nested Shape: `PluginVersionMetadata.securityFixes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **cve** | `string` | optional | CVE identifier |
| **severity** | `Enum<'critical' \| 'high' \| 'medium' \| 'low'>` | ✅ |  |
| **description** | `string` | ✅ |  |
| **fixedIn** | `string` | ✅ | Version where vulnerability was fixed |


---

## SemanticVersion

Semantic version number

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **major** | `integer` | ✅ | Major version (breaking changes) |
| **minor** | `integer` | ✅ | Minor version (backward compatible features) |
| **patch** | `integer` | ✅ | Patch version (backward compatible fixes) |
| **preRelease** | `string` | optional | Pre-release identifier (alpha, beta, rc.1) |
| **build** | `string` | optional | Build metadata |


---

## VersionConstraint

### Union Options

This schema accepts one of the following structures:

#### Option 1

Exact version: `1.2.3`

Type: `string`

---

#### Option 2

Compatible with: `^1.2.3` (`>=1.2.3 <2.0.0`)

Type: `string`

---

#### Option 3

Approximately: `~1.2.3` (`>=1.2.3 <1.3.0`)

Type: `string`

---

#### Option 4

Greater than or equal: `>=1.2.3`

Type: `string`

---

#### Option 5

Greater than: `>1.2.3`

Type: `string`

---

#### Option 6

Less than or equal: `<=1.2.3`

Type: `string`

---

#### Option 7

Less than: `<1.2.3`

Type: `string`

---

#### Option 8

Range: `1.2.3 - 2.3.4`

Type: `string`

---

#### Option 9

Any version

Type: `'*'`

---

#### Option 10

Latest stable version

Type: `'latest'`

---


---

