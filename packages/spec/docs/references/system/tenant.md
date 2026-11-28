# Tenant schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Tenant Schema (Multi-Tenant Architecture)

Defines the tenant/tenancy model for ObjectStack SaaS deployments.
Supports different levels of data isolation to meet varying security,
performance, and compliance requirements.

Isolation Levels:
- shared_schema: All tenants share the same database and schema (row-level isolation)
- isolated_schema: Tenants have separate schemas within a shared database
- isolated_db: Each tenant has a completely separate database

> **Source:** `packages/spec/src/system/tenant.zod.ts`

## TypeScript Usage

```typescript
import { DatabaseLevelIsolationStrategySchema, DatabaseProviderSchema, QuotaEnforcementResultSchema, RowLevelIsolationStrategySchema, SchemaLevelIsolationStrategySchema, TenantSchema, TenantConnectionConfigSchema, TenantIsolationConfigSchema, TenantIsolationLevel, TenantQuotaSchema, TenantSecurityPolicySchema, TenantUsageSchema } from '@objectstack/spec/system';
import type { DatabaseLevelIsolationStrategy, DatabaseProvider, QuotaEnforcementResult, RowLevelIsolationStrategy, SchemaLevelIsolationStrategy, Tenant, TenantConnectionConfig, TenantIsolationConfig, TenantIsolationLevel, TenantQuota, TenantSecurityPolicy, TenantUsage } from '@objectstack/spec/system';

// Validate data
const result = DatabaseLevelIsolationStrategySchema.parse(data);
```

---

## DatabaseLevelIsolationStrategy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'isolated_db'` | ✅ | Database-level isolation strategy |
| **database** | `{ namingPattern?: string; serverStrategy?: Enum<'shared' \| 'sharded' \| 'dedicated'>; separateCredentials?: boolean; autoCreateDatabase?: boolean }` | optional | Database configuration |
| **connectionPool** | `{ poolSize?: integer; maxActivePools?: integer; idleTimeoutSeconds?: integer; usePooler?: boolean }` | optional | Connection pool configuration |
| **backup** | `{ strategy?: Enum<'individual' \| 'consolidated' \| 'on_demand'>; frequencyHours?: integer; retentionDays?: integer }` | optional | Backup configuration |
| **encryption** | `{ perTenantKeys?: boolean; algorithm?: string; keyManagement?: Enum<'aws_kms' \| 'azure_key_vault' \| 'gcp_kms' \| 'hashicorp_vault' \| 'custom'> }` | optional | Encryption configuration |

### Nested Shape: `DatabaseLevelIsolationStrategy.database`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namingPattern** | `string` | optional (default: `"tenant_{tenant_id}"`) | Database naming pattern |
| **serverStrategy** | `Enum<'shared' \| 'sharded' \| 'dedicated'>` | optional (default: `"shared"`) | Server assignment strategy |
| **separateCredentials** | `boolean` | optional (default: `true`) | Separate credentials per tenant |
| **autoCreateDatabase** | `boolean` | optional (default: `true`) | Auto-create database |

### Nested Shape: `DatabaseLevelIsolationStrategy.connectionPool`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **poolSize** | `integer` | optional (default: `10`) | Connection pool size |
| **maxActivePools** | `integer` | optional (default: `100`) | Max active pools |
| **idleTimeoutSeconds** | `integer` | optional (default: `300`) | Idle pool timeout in seconds |
| **idleTimeout** | `never` | optional | [REMOVED] `connectionPool.idleTimeout` was removed from `DatabaseLevelIsolationStrategy` in @objectstack/spec 17 — its unit (seconds) lived in a source comment only and the published description named none, so a reader of the reference page could not tell 300 seconds from 300 milliseconds. Rename the key to `idleTimeoutSeconds`; the value (seconds) is unchanged. |
| **usePooler** | `boolean` | optional (default: `true`) | Use connection pooler |

### Nested Shape: `DatabaseLevelIsolationStrategy.backup`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `Enum<'individual' \| 'consolidated' \| 'on_demand'>` | optional (default: `"individual"`) | Backup strategy |
| **frequencyHours** | `integer` | optional (default: `24`) | Backup frequency in hours |
| **retentionDays** | `integer` | optional (default: `30`) | Backup retention days |

### Nested Shape: `DatabaseLevelIsolationStrategy.encryption`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **perTenantKeys** | `boolean` | optional (default: `false`) | Per-tenant encryption keys |
| **algorithm** | `string` | optional (default: `"AES-256-GCM"`) | Encryption algorithm |
| **keyManagement** | `Enum<'aws_kms' \| 'azure_key_vault' \| 'gcp_kms' \| 'hashicorp_vault' \| 'custom'>` | optional | Key management service |


---

## DatabaseProvider

Database provider for tenant data

### Allowed Values

* `turso`
* `postgres`
* `memory`


---

## QuotaEnforcementResult

Quota enforcement check result

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowed** | `boolean` | ✅ | Whether the operation is within quota |
| **exceededQuota** | `string` | optional | Name of the exceeded quota |
| **currentUsage** | `number` | optional | Current usage value |
| **limit** | `number` | optional | Quota limit |
| **message** | `string` | optional | Human-readable quota message |


---

## RowLevelIsolationStrategy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'shared_schema'` | ✅ | Row-level isolation strategy |
| **database** | `{ enableRLS?: boolean; contextMethod?: Enum<'session_variable' \| 'search_path' \| 'application_name'>; contextVariable?: string; applicationValidation?: boolean }` | optional | Database configuration |
| **performance** | `{ usePartialIndexes?: boolean; usePartitioning?: boolean; poolSizePerTenant?: integer }` | optional | Performance settings |

### Nested Shape: `RowLevelIsolationStrategy.database`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enableRLS** | `boolean` | optional (default: `true`) | Enable PostgreSQL Row-Level Security |
| **contextMethod** | `Enum<'session_variable' \| 'search_path' \| 'application_name'>` | optional (default: `"session_variable"`) | How to set tenant context |
| **contextVariable** | `string` | optional (default: `"app.current_tenant"`) | Session variable name |
| **applicationValidation** | `boolean` | optional (default: `true`) | Application-level tenant validation |

### Nested Shape: `RowLevelIsolationStrategy.performance`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **usePartialIndexes** | `boolean` | optional (default: `true`) | Use partial indexes per tenant |
| **usePartitioning** | `boolean` | optional (default: `false`) | Use table partitioning by tenant_id |
| **poolSizePerTenant** | `integer` | optional | Connection pool size per tenant |


---

## SchemaLevelIsolationStrategy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'isolated_schema'` | ✅ | Schema-level isolation strategy |
| **schema** | `{ namingPattern?: string; includePublicSchema?: boolean; sharedSchema?: string; autoCreateSchema?: boolean }` | optional | Schema configuration |
| **migrations** | `{ strategy?: Enum<'parallel' \| 'sequential' \| 'on_demand'>; maxConcurrent?: integer; rollbackOnError?: boolean }` | optional | Migration configuration |
| **performance** | `{ poolPerSchema?: boolean; schemaCacheTtlSeconds?: integer }` | optional | Performance settings |

### Nested Shape: `SchemaLevelIsolationStrategy.schema`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namingPattern** | `string` | optional (default: `"tenant_{tenant_id}"`) | Schema naming pattern |
| **includePublicSchema** | `boolean` | optional (default: `true`) | Include public schema |
| **sharedSchema** | `string` | optional (default: `"public"`) | Schema for shared resources |
| **autoCreateSchema** | `boolean` | optional (default: `true`) | Auto-create schema |

### Nested Shape: `SchemaLevelIsolationStrategy.migrations`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `Enum<'parallel' \| 'sequential' \| 'on_demand'>` | optional (default: `"parallel"`) | Migration strategy |
| **maxConcurrent** | `integer` | optional (default: `10`) | Max concurrent migrations |
| **rollbackOnError** | `boolean` | optional (default: `true`) | Rollback on error |

### Nested Shape: `SchemaLevelIsolationStrategy.performance`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **poolPerSchema** | `boolean` | optional (default: `false`) | Separate pool per schema |
| **schemaCacheTtlSeconds** | `integer` | optional (default: `3600`) | Schema cache TTL in seconds |
| **schemaCacheTTL** | `never` | optional | [REMOVED] `performance.schemaCacheTTL` was renamed to `schemaCacheTtlSeconds` on `SchemaLevelIsolationStrategy` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source comment only and the published description named none, so a reader of the reference page could not tell 3600 seconds from 3600 milliseconds. Rename the key to `schemaCacheTtlSeconds`; the value (seconds) is unchanged. |


---

## Tenant

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Unique tenant identifier |
| **name** | `string` | ✅ | Tenant display name |
| **isolationLevel** | `Enum<'shared_schema' \| 'isolated_schema' \| 'isolated_db'>` | ✅ |  |
| **databaseProvider** | `Enum<'turso' \| 'postgres' \| 'memory'>` | optional | Database provider |
| **connectionConfig** | `{ url: string; authToken?: string; group?: string }` | optional | Database connection config |
| **provisioningStatus** | `Enum<'provisioning' \| 'active' \| 'suspended' \| 'failed' \| 'destroying'>` | optional | Current provisioning lifecycle status |
| **plan** | `Enum<'free' \| 'pro' \| 'enterprise'>` | optional | Subscription plan |
| **customizations** | `Record<string, any>` | optional | Custom configuration values |
| **quotas** | `{ maxUsers?: integer; maxStorage?: integer; apiRateLimit?: integer; maxObjects?: integer; … }` | optional |  |

### Nested Shape: `Tenant.connectionConfig`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Database connection URL |
| **authToken** | `string` | optional | Database auth token (encrypted at rest) |
| **group** | `string` | optional | Turso database group name |

### Nested Shape: `Tenant.quotas`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **maxUsers** | `integer` | optional | Maximum number of users |
| **maxStorage** | `integer` | optional | Maximum storage in bytes |
| **apiRateLimit** | `integer` | optional | API requests per minute |
| **maxObjects** | `integer` | optional | Maximum number of custom objects |
| **maxRecordsPerObject** | `integer` | optional | Maximum records per object |
| **maxDeploymentsPerDay** | `integer` | optional | Maximum deployments per day |
| **maxStorageBytes** | `integer` | optional | Maximum storage in bytes |


---

## TenantConnectionConfig

Tenant database connection configuration

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Database connection URL |
| **authToken** | `string` | optional | Database auth token (encrypted at rest) |
| **group** | `string` | optional | Turso database group name |


---

## TenantIsolationConfig

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'shared_schema'` | ✅ | Row-level isolation strategy |
| **database** | `{ enableRLS?: boolean; contextMethod?: Enum<'session_variable' \| 'search_path' \| 'application_name'>; contextVariable?: string; applicationValidation?: boolean }` | optional | Database configuration |
| **performance** | `{ usePartialIndexes?: boolean; usePartitioning?: boolean; poolSizePerTenant?: integer }` | optional | Performance settings |

### Nested Shape: `TenantIsolationConfig[strategy='shared_schema'].database`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enableRLS** | `boolean` | optional (default: `true`) | Enable PostgreSQL Row-Level Security |
| **contextMethod** | `Enum<'session_variable' \| 'search_path' \| 'application_name'>` | optional (default: `"session_variable"`) | How to set tenant context |
| **contextVariable** | `string` | optional (default: `"app.current_tenant"`) | Session variable name |
| **applicationValidation** | `boolean` | optional (default: `true`) | Application-level tenant validation |

### Nested Shape: `TenantIsolationConfig[strategy='shared_schema'].performance`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **usePartialIndexes** | `boolean` | optional (default: `true`) | Use partial indexes per tenant |
| **usePartitioning** | `boolean` | optional (default: `false`) | Use table partitioning by tenant_id |
| **poolSizePerTenant** | `integer` | optional | Connection pool size per tenant |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'isolated_schema'` | ✅ | Schema-level isolation strategy |
| **schema** | `{ namingPattern?: string; includePublicSchema?: boolean; sharedSchema?: string; autoCreateSchema?: boolean }` | optional | Schema configuration |
| **migrations** | `{ strategy?: Enum<'parallel' \| 'sequential' \| 'on_demand'>; maxConcurrent?: integer; rollbackOnError?: boolean }` | optional | Migration configuration |
| **performance** | `{ poolPerSchema?: boolean; schemaCacheTtlSeconds?: integer }` | optional | Performance settings |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_schema'].schema`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namingPattern** | `string` | optional (default: `"tenant_{tenant_id}"`) | Schema naming pattern |
| **includePublicSchema** | `boolean` | optional (default: `true`) | Include public schema |
| **sharedSchema** | `string` | optional (default: `"public"`) | Schema for shared resources |
| **autoCreateSchema** | `boolean` | optional (default: `true`) | Auto-create schema |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_schema'].migrations`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `Enum<'parallel' \| 'sequential' \| 'on_demand'>` | optional (default: `"parallel"`) | Migration strategy |
| **maxConcurrent** | `integer` | optional (default: `10`) | Max concurrent migrations |
| **rollbackOnError** | `boolean` | optional (default: `true`) | Rollback on error |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_schema'].performance`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **poolPerSchema** | `boolean` | optional (default: `false`) | Separate pool per schema |
| **schemaCacheTtlSeconds** | `integer` | optional (default: `3600`) | Schema cache TTL in seconds |
| **schemaCacheTTL** | `never` | optional | [REMOVED] `performance.schemaCacheTTL` was renamed to `schemaCacheTtlSeconds` on `SchemaLevelIsolationStrategy` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Its unit (seconds) lived in a source comment only and the published description named none, so a reader of the reference page could not tell 3600 seconds from 3600 milliseconds. Rename the key to `schemaCacheTtlSeconds`; the value (seconds) is unchanged. |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `'isolated_db'` | ✅ | Database-level isolation strategy |
| **database** | `{ namingPattern?: string; serverStrategy?: Enum<'shared' \| 'sharded' \| 'dedicated'>; separateCredentials?: boolean; autoCreateDatabase?: boolean }` | optional | Database configuration |
| **connectionPool** | `{ poolSize?: integer; maxActivePools?: integer; idleTimeoutSeconds?: integer; usePooler?: boolean }` | optional | Connection pool configuration |
| **backup** | `{ strategy?: Enum<'individual' \| 'consolidated' \| 'on_demand'>; frequencyHours?: integer; retentionDays?: integer }` | optional | Backup configuration |
| **encryption** | `{ perTenantKeys?: boolean; algorithm?: string; keyManagement?: Enum<'aws_kms' \| 'azure_key_vault' \| 'gcp_kms' \| 'hashicorp_vault' \| 'custom'> }` | optional | Encryption configuration |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_db'].database`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namingPattern** | `string` | optional (default: `"tenant_{tenant_id}"`) | Database naming pattern |
| **serverStrategy** | `Enum<'shared' \| 'sharded' \| 'dedicated'>` | optional (default: `"shared"`) | Server assignment strategy |
| **separateCredentials** | `boolean` | optional (default: `true`) | Separate credentials per tenant |
| **autoCreateDatabase** | `boolean` | optional (default: `true`) | Auto-create database |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_db'].connectionPool`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **poolSize** | `integer` | optional (default: `10`) | Connection pool size |
| **maxActivePools** | `integer` | optional (default: `100`) | Max active pools |
| **idleTimeoutSeconds** | `integer` | optional (default: `300`) | Idle pool timeout in seconds |
| **idleTimeout** | `never` | optional | [REMOVED] `connectionPool.idleTimeout` was removed from `DatabaseLevelIsolationStrategy` in @objectstack/spec 17 — its unit (seconds) lived in a source comment only and the published description named none, so a reader of the reference page could not tell 300 seconds from 300 milliseconds. Rename the key to `idleTimeoutSeconds`; the value (seconds) is unchanged. |
| **usePooler** | `boolean` | optional (default: `true`) | Use connection pooler |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_db'].backup`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **strategy** | `Enum<'individual' \| 'consolidated' \| 'on_demand'>` | optional (default: `"individual"`) | Backup strategy |
| **frequencyHours** | `integer` | optional (default: `24`) | Backup frequency in hours |
| **retentionDays** | `integer` | optional (default: `30`) | Backup retention days |

### Nested Shape: `TenantIsolationConfig[strategy='isolated_db'].encryption`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **perTenantKeys** | `boolean` | optional (default: `false`) | Per-tenant encryption keys |
| **algorithm** | `string` | optional (default: `"AES-256-GCM"`) | Encryption algorithm |
| **keyManagement** | `Enum<'aws_kms' \| 'azure_key_vault' \| 'gcp_kms' \| 'hashicorp_vault' \| 'custom'>` | optional | Key management service |

---


---

## TenantIsolationLevel

### Allowed Values

* `shared_schema`
* `isolated_schema`
* `isolated_db`


---

## TenantQuota

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **maxUsers** | `integer` | optional | Maximum number of users |
| **maxStorage** | `integer` | optional | Maximum storage in bytes |
| **apiRateLimit** | `integer` | optional | API requests per minute |
| **maxObjects** | `integer` | optional | Maximum number of custom objects |
| **maxRecordsPerObject** | `integer` | optional | Maximum records per object |
| **maxDeploymentsPerDay** | `integer` | optional | Maximum deployments per day |
| **maxStorageBytes** | `integer` | optional | Maximum storage in bytes |


---

## TenantSecurityPolicy

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **encryption** | `{ atRest?: boolean; inTransit?: boolean; fieldLevel?: boolean }` | optional | Encryption requirements |
| **accessControl** | `{ requireMFA?: boolean; requireSSO?: boolean; ipWhitelist?: string[]; sessionTimeoutSeconds?: integer }` | optional | Access control requirements |
| **compliance** | `{ standards?: Enum<'sox' \| 'hipaa' \| 'gdpr' \| 'pci_dss' \| 'iso_27001' \| 'fedramp'>[]; requireAuditLog?: boolean; auditRetentionDays?: integer; dataResidency?: object }` | optional | Compliance requirements |

### Nested Shape: `TenantSecurityPolicy.encryption`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **atRest** | `boolean` | optional (default: `true`) | Require encryption at rest |
| **inTransit** | `boolean` | optional (default: `true`) | Require encryption in transit |
| **fieldLevel** | `boolean` | optional (default: `false`) | Require field-level encryption |

### Nested Shape: `TenantSecurityPolicy.accessControl`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **requireMFA** | `boolean` | optional (default: `false`) | Require MFA |
| **requireSSO** | `boolean` | optional (default: `false`) | Require SSO |
| **ipWhitelist** | `string[]` | optional | Allowed IP addresses |
| **sessionTimeoutSeconds** | `integer` | optional (default: `3600`) | Session timeout in seconds |
| **sessionTimeout** | `never` | optional | [REMOVED] `accessControl.sessionTimeout` was removed from `TenantSecurityPolicy` in @objectstack/spec 17 — its unit (seconds) lived in a source comment only and the published description named none, so a reader of the reference page could not tell 3600 seconds from 3600 milliseconds. Rename the key to `sessionTimeoutSeconds`; the value (seconds) is unchanged. |

### Nested Shape: `TenantSecurityPolicy.compliance`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **standards** | `Enum<'sox' \| 'hipaa' \| 'gdpr' \| 'pci_dss' \| 'iso_27001' \| 'fedramp'>[]` | optional | Compliance standards |
| **requireAuditLog** | `boolean` | optional (default: `true`) | Require audit logging |
| **auditRetentionDays** | `integer` | optional (default: `365`) | Audit retention days |
| **dataResidency** | `{ region?: string; excludeRegions?: string[] }` | optional | Data residency requirements |


---

## TenantUsage

Current tenant resource usage

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **currentObjectCount** | `integer` | optional (default: `0`) | Current number of custom objects |
| **currentRecordCount** | `integer` | optional (default: `0`) | Total records across all objects |
| **currentStorageBytes** | `integer` | optional (default: `0`) | Current storage usage in bytes |
| **deploymentsToday** | `integer` | optional (default: `0`) | Deployments executed today |
| **currentUsers** | `integer` | optional (default: `0`) | Current number of active users |
| **apiRequestsThisMinute** | `integer` | optional (default: `0`) | API requests in the current minute |
| **lastUpdatedAt** | `string` | optional | Last usage update time |


---

