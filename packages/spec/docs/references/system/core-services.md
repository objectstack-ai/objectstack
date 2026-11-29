# Core Services — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Service Registry Protocol

Defines the standard built-in services that constitute the ObjectStack Kernel.
This registry is used by the `ObjectKernel` and `HttpDispatcher` to:
1. Verify service availability.
2. Route requests to the correct service handler.
3. Type-check service interactions.

> **Source:** `packages/spec/src/system/core-services.zod.ts`

## TypeScript Usage

```typescript
import { CoreServiceName, KernelServiceMapSchema, KernelServiceStatusSchema, ServiceConfigSchema, ServiceCriticalitySchema } from '@objectstack/spec/system';
import type { CoreServiceName, KernelServiceMap, KernelServiceStatus, ServiceConfig, ServiceCriticality } from '@objectstack/spec/system';

// Validate data
const result = CoreServiceName.parse(data);
```

---

## CoreServiceName

### Allowed Values

* `metadata`
* `data`
* `auth`
* `storage`
* `file-storage`
* `search`
* `cache`
* `queue`
* `automation`
* `analytics`
* `realtime`
* `job`
* `notification`
* `ai`
* `i18n`
* `ui`


---

## KernelServiceMap

**Type:** `Record<string, any>`


---

## KernelServiceStatus

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `Enum<'metadata' \| 'data' \| 'auth' \| 'storage' \| 'file-storage' \| 'search' \| 'cache' \| 'queue' \| 'automation' \| 'analytics' \| 'realtime' \| 'job' \| 'notification' \| 'ai' \| 'i18n' \| 'ui'>` | ✅ |  |
| **enabled** | `boolean` | ✅ |  |
| **status** | `Enum<'running' \| 'stopped' \| 'degraded' \| 'initializing'>` | ✅ |  |
| **version** | `string` | optional |  |
| **provider** | `string` | optional | Implementation provider (e.g. "s3" for storage) |
| **features** | `string[]` | optional | List of supported sub-features |


---

## ServiceConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ |  |
| **name** | `Enum<'metadata' \| 'data' \| 'auth' \| 'storage' \| 'file-storage' \| 'search' \| 'cache' \| 'queue' \| 'automation' \| 'analytics' \| 'realtime' \| 'job' \| 'notification' \| 'ai' \| 'i18n' \| 'ui'>` | ✅ |  |
| **options** | `Record<string, any>` | optional |  |


---

## ServiceCriticality

### Allowed Values

* `required`
* `core`
* `optional`


---

