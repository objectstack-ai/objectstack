# Registry Config — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Registry Configuration Protocol

Defines the configuration for the ObjectStack Registry Service.
Includes federation, synchronization, and storage settings.

> **Source:** `packages/spec/src/system/registry-config.zod.ts`

## TypeScript Usage

```typescript
import { RegistryConfigSchema, RegistrySyncPolicySchema, RegistryUpstreamSchema } from '@objectstack/spec/system';
import type { RegistryConfig, RegistrySyncPolicy, RegistryUpstream } from '@objectstack/spec/system';

// Validate data
const result = RegistryConfigSchema.parse(data);
```

---

## RegistryConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'public' \| 'private' \| 'hybrid'>` | ✅ | Registry deployment type |
| **upstream** | `{ url: string; syncPolicy?: Enum<'manual' \| 'auto' \| 'proxy'>; syncIntervalSeconds?: integer; auth?: object; … }[]` | optional | Upstream registries to sync from or proxy to |
| **scope** | `string[]` | optional | npm-style scopes managed by this registry (e.g., @my-corp, @enterprise) |
| **defaultScope** | `string` | optional | Default scope prefix for new plugins |
| **storage** | `{ backend?: Enum<'local' \| 's3' \| 'gcs' \| 'azure-blob' \| 'oss'>; path?: string; credentials?: Record<string, any> }` | optional |  |
| **visibility** | `Enum<'public' \| 'private' \| 'internal'>` | optional (default: `"private"`) | Who can access this registry |
| **accessControl** | `{ requireAuthForRead?: boolean; requireAuthForWrite?: boolean; allowedPrincipals?: string[] }` | optional |  |
| **cache** | `{ enabled?: boolean; ttlSeconds?: integer; maxSize?: integer }` | optional |  |
| **mirrors** | `{ url: string; priority?: integer }[]` | optional | Mirror registries for redundancy |

### Nested Shape: `RegistryConfig.upstream[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Upstream registry endpoint |
| **syncPolicy** | `Enum<'manual' \| 'auto' \| 'proxy'>` | optional (default: `"auto"`) | Registry synchronization strategy |
| **syncIntervalSeconds** | `integer` | optional | Auto-sync interval in seconds |
| **syncInterval** | `never` | optional | [REMOVED] `RegistryUpstream.syncInterval` was renamed to `syncIntervalSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose, and the `timeout` beside it on this same block is milliseconds. Rename the key to `syncIntervalSeconds`; the value (seconds) and the min-60 bound are unchanged. |
| **auth** | `{ type?: Enum<'none' \| 'basic' \| 'bearer' \| 'api-key' \| 'oauth2'>; username?: string; password?: string; token?: string; … }` | optional |  |
| **tls** | `{ enabled?: boolean; verifyCertificate?: boolean; certificate?: string; privateKey?: string }` | optional |  |
| **timeoutMs** | `integer` | optional (default: `30000`) | Request timeout in milliseconds |
| **timeout** | `never` | optional | [REMOVED] `RegistryUpstream.timeout` was renamed to `timeoutMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose, and `syncIntervalSeconds` on this same block is seconds. Rename the key to `timeoutMs`; the value (milliseconds), the 30000 default and the min-1000 bound are unchanged. |
| **retry** | `{ maxAttempts?: integer; backoff?: Enum<'fixed' \| 'linear' \| 'exponential'> }` | optional |  |

### Nested Shape: `RegistryConfig.cache`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) |  |
| **ttlSeconds** | `integer` | optional (default: `3600`) | Cache TTL in seconds |
| **ttl** | `never` | optional | [REMOVED] `RegistryConfig.cache.ttl` was renamed to `ttlSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose, and the sibling `maxSize` in this same cache block is bytes. Rename the key to `ttlSeconds`; the value (seconds) and the 3600 default are unchanged. |
| **maxSize** | `integer` | optional | Maximum cache size in bytes |


---

## RegistrySyncPolicy

Registry synchronization strategy

### Allowed Values

* `manual`
* `auto`
* `proxy`


---

## RegistryUpstream

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Upstream registry endpoint |
| **syncPolicy** | `Enum<'manual' \| 'auto' \| 'proxy'>` | optional (default: `"auto"`) | Registry synchronization strategy |
| **syncIntervalSeconds** | `integer` | optional | Auto-sync interval in seconds |
| **syncInterval** | `never` | optional | [REMOVED] `RegistryUpstream.syncInterval` was renamed to `syncIntervalSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose, and the `timeout` beside it on this same block is milliseconds. Rename the key to `syncIntervalSeconds`; the value (seconds) and the min-60 bound are unchanged. |
| **auth** | `{ type?: Enum<'none' \| 'basic' \| 'bearer' \| 'api-key' \| 'oauth2'>; username?: string; password?: string; token?: string; … }` | optional |  |
| **tls** | `{ enabled?: boolean; verifyCertificate?: boolean; certificate?: string; privateKey?: string }` | optional |  |
| **timeoutMs** | `integer` | optional (default: `30000`) | Request timeout in milliseconds |
| **timeout** | `never` | optional | [REMOVED] `RegistryUpstream.timeout` was renamed to `timeoutMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose, and `syncIntervalSeconds` on this same block is seconds. Rename the key to `timeoutMs`; the value (milliseconds), the 30000 default and the min-1000 bound are unchanged. |
| **retry** | `{ maxAttempts?: integer; backoff?: Enum<'fixed' \| 'linear' \| 'exponential'> }` | optional |  |


---

