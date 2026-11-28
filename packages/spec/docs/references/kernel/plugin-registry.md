# Plugin Registry — Kernel Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Plugin Registry Protocol

Defines the schema for the plugin discovery and registry system.
This enables plugins from different vendors to be discovered, validated,
and composed together in the ObjectStack ecosystem.

> **Source:** `packages/spec/src/kernel/plugin-registry.zod.ts`

## TypeScript Usage

```typescript
import { PluginInstallConfigSchema, PluginQualityMetricsSchema, PluginRegistryEntrySchema, PluginSearchFiltersSchema, PluginStatisticsSchema, PluginVendorSchema } from '@objectstack/spec/kernel';
import type { PluginInstallConfig, PluginQualityMetrics, PluginRegistryEntry, PluginSearchFilters, PluginStatistics, PluginVendor } from '@objectstack/spec/kernel';

// Validate data
const result = PluginInstallConfigSchema.parse(data);
```

---

## PluginInstallConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **pluginId** | `string` | ✅ |  |
| **version** | `string` | optional | Defaults to latest |
| **config** | `Record<string, any>` | optional |  |
| **autoUpdate** | `boolean` | optional (default: `false`) |  |
| **options** | `{ skipDependencies?: boolean; force?: boolean; target?: Enum<'system' \| 'space' \| 'user'> }` | optional |  |


---

## PluginQualityMetrics

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **testCoverage** | `number` | optional |  |
| **documentationScore** | `number` | optional |  |
| **codeQuality** | `number` | optional |  |
| **securityScan** | `never` | optional | [REMOVED] `PluginQualityMetrics.securityScan` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — the block declared a last-scan date, per-severity vulnerability counts and a `passed` verdict, and no scanner, registry, installer or UI ever produced or read one, so a plugin could publish `passed: true` with nothing at all behind it. Delete the key. There is no replacement key: plugin security scanning is not a platform capability, and the scan-result family this block mirrored was retired with it. The sibling quality metrics — `testCoverage`, `documentationScore`, `codeQuality` and `conformanceTests` — are unchanged. Audit dependencies with a tool built for it (npm audit, pnpm audit, Dependabot, the GitHub Advisory Database, OSV). |
| **conformanceTests** | `{ protocolId: string; passed: boolean; totalTests: integer; passedTests: integer; … }[]` | optional |  |

### Nested Shape: `PluginQualityMetrics.conformanceTests[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **protocolId** | `string` | ✅ | Protocol being tested |
| **passed** | `boolean` | ✅ |  |
| **totalTests** | `integer` | ✅ |  |
| **passedTests** | `integer` | ✅ |  |
| **lastRunDate** | `string` | optional |  |


---

## PluginRegistryEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Plugin identifier (reverse domain notation) |
| **version** | `string` | ✅ |  |
| **name** | `string` | ✅ |  |
| **description** | `string` | optional |  |
| **readme** | `string` | optional |  |
| **category** | `Enum<'data' \| 'integration' \| 'ui' \| 'analytics' \| 'security' \| 'automation' \| 'ai' \| 'utility' \| 'driver' \| 'gateway' \| 'adapter'>` | optional |  |
| **tags** | `string[]` | optional |  |
| **vendor** | `{ id: string; name: string; website?: string; email?: string; … }` | ✅ |  |
| **capabilities** | `{ implements?: object[]; provides?: object[]; requires?: object[]; extensionPoints?: object[]; … }` | optional |  |
| **compatibility** | `{ minObjectStackVersion?: string; maxObjectStackVersion?: string; nodeVersion?: string; platforms?: Enum<'linux' \| 'darwin' \| 'win32' \| 'browser'>[] }` | optional |  |
| **links** | `{ homepage?: string; repository?: string; documentation?: string; bugs?: string; … }` | optional |  |
| **media** | `{ icon?: string; logo?: string; screenshots?: string[]; video?: string }` | optional |  |
| **quality** | `{ testCoverage?: number; documentationScore?: number; codeQuality?: number; conformanceTests?: object[] }` | optional |  |
| **statistics** | `{ downloads?: integer; downloadsLastMonth?: integer; activeInstallations?: integer; ratings?: object; … }` | optional |  |
| **license** | `string` | optional | SPDX license identifier |
| **pricing** | `{ model: Enum<'free' \| 'freemium' \| 'paid' \| 'enterprise'>; price?: number; currency?: string; billingPeriod?: Enum<'one-time' \| 'monthly' \| 'yearly'> }` | optional |  |
| **publishedAt** | `string` | optional |  |
| **updatedAt** | `string` | optional |  |
| **deprecated** | `boolean` | optional (default: `false`) |  |
| **deprecationMessage** | `string` | optional |  |
| **replacedBy** | `string` | optional | Plugin ID that replaces this one |
| **flags** | `{ experimental?: boolean; beta?: boolean; featured?: boolean; verified?: boolean }` | optional |  |

### Nested Shape: `PluginRegistryEntry.vendor`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Vendor identifier (reverse domain) |
| **name** | `string` | ✅ |  |
| **website** | `string` | optional |  |
| **email** | `string` | optional |  |
| **verified** | `boolean` | optional (default: `false`) | Whether vendor is verified by ObjectStack |
| **trustLevel** | `Enum<'official' \| 'verified' \| 'community' \| 'unverified'>` | optional (default: `"unverified"`) |  |

### Nested Shape: `PluginRegistryEntry.capabilities`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **implements** | `{ protocol: object; conformance?: Enum<'full' \| 'partial' \| 'experimental' \| 'deprecated'>; implementedFeatures?: string[]; features?: object[]; … }[]` | optional | List of protocols this plugin conforms to |
| **provides** | `{ id: string; name: string; description?: string; version: object; … }[]` | optional | Services/APIs this plugin offers to others |
| **requires** | `{ pluginId: string; version: string; optional?: boolean; reason?: string; … }[]` | optional | Required plugins and their capabilities |
| **extensionPoints** | `{ id: string; name: string; description?: string; type: Enum<'action' \| 'hook' \| 'widget' \| 'provider' \| 'transformer' \| 'validator' \| 'decorator'>; … }[]` | optional | Points where other plugins can extend this plugin |
| **extensions** | `{ targetPluginId: string; extensionPointId: string; implementation: string; priority?: integer }[]` | optional | Extensions contributed to other plugins |

### Nested Shape: `PluginRegistryEntry.quality`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **testCoverage** | `number` | optional |  |
| **documentationScore** | `number` | optional |  |
| **codeQuality** | `number` | optional |  |
| **securityScan** | `never` | optional | [REMOVED] `PluginQualityMetrics.securityScan` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — the block declared a last-scan date, per-severity vulnerability counts and a `passed` verdict, and no scanner, registry, installer or UI ever produced or read one, so a plugin could publish `passed: true` with nothing at all behind it. Delete the key. There is no replacement key: plugin security scanning is not a platform capability, and the scan-result family this block mirrored was retired with it. The sibling quality metrics — `testCoverage`, `documentationScore`, `codeQuality` and `conformanceTests` — are unchanged. Audit dependencies with a tool built for it (npm audit, pnpm audit, Dependabot, the GitHub Advisory Database, OSV). |
| **conformanceTests** | `{ protocolId: string; passed: boolean; totalTests: integer; passedTests: integer; … }[]` | optional |  |


---

## PluginSearchFilters

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **query** | `string` | optional |  |
| **category** | `string[]` | optional |  |
| **tags** | `string[]` | optional |  |
| **trustLevel** | `Enum<'official' \| 'verified' \| 'community' \| 'unverified'>[]` | optional |  |
| **implementsProtocols** | `string[]` | optional |  |
| **pricingModel** | `Enum<'free' \| 'freemium' \| 'paid' \| 'enterprise'>[]` | optional |  |
| **minRating** | `number` | optional |  |
| **sortBy** | `Enum<'relevance' \| 'downloads' \| 'rating' \| 'updated' \| 'name'>` | optional |  |
| **sortOrder** | `Enum<'asc' \| 'desc'>` | optional (default: `"desc"`) |  |
| **page** | `integer` | optional (default: `1`) |  |
| **limit** | `integer` | optional (default: `20`) |  |


---

## PluginStatistics

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **downloads** | `integer` | optional (default: `0`) |  |
| **downloadsLastMonth** | `integer` | optional (default: `0`) |  |
| **activeInstallations** | `integer` | optional (default: `0`) |  |
| **ratings** | `{ average?: number; count?: integer; distribution?: object }` | optional |  |
| **stars** | `integer` | optional |  |
| **dependents** | `integer` | optional (default: `0`) |  |


---

## PluginVendor

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Vendor identifier (reverse domain) |
| **name** | `string` | ✅ |  |
| **website** | `string` | optional |  |
| **email** | `string` | optional |  |
| **verified** | `boolean` | optional (default: `false`) | Whether vendor is verified by ObjectStack |
| **trustLevel** | `Enum<'official' \| 'verified' \| 'community' \| 'unverified'>` | optional (default: `"unverified"`) |  |


---

