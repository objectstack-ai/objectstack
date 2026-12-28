# Discovery schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/api/discovery.zod.ts`

## TypeScript Usage

```typescript
import { ApiRoutesSchema, AuthFamiliesSchema, CapabilityDescriptorSchema, DiscoverySchema, DiscoveryEnvironmentSchema, EnvironmentTypeSchema, RouteHealthEntrySchema, RouteHealthReportSchema, ServiceInfoSchema, ServiceSelfInfoSchema, ServiceStatus, WellKnownCapabilitiesSchema } from '@objectstack/spec/api';
import type { ApiRoutes, AuthFamilies, CapabilityDescriptor, DiscoveryEnvironment, EnvironmentType, RouteHealthEntry, RouteHealthReport, ServiceInfo, ServiceSelfInfo, ServiceStatus, WellKnownCapabilities } from '@objectstack/spec/api';

// Validate data
const result = ApiRoutesSchema.parse(data);
```

---

## ApiRoutes

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **data** | `string` | ✅ | e.g. /api/v1/data |
| **metadata** | `string` | ✅ | e.g. /api/v1/meta |
| **discovery** | `string` | optional | e.g. /api/v1/discovery |
| **ui** | `string` | optional | e.g. /api/v1/ui |
| **auth** | `string` | optional | e.g. /api/v1/auth |
| **automation** | `string` | optional | e.g. /api/v1/automation |
| **storage** | `string` | optional | e.g. /api/v1/storage |
| **analytics** | `string` | optional | e.g. /api/v1/analytics |
| **packages** | `string` | optional | e.g. /api/v1/packages |
| **datasources** | `string` | optional | e.g. /api/v1/datasources — base for the datasources/:name/external/* federation-admin family; absent when no host mounts it |
| **email** | `string` | optional | e.g. /api/v1/email — base for the email/send endpoint; absent when no host mounts it |
| **approvals** | `string` | optional | e.g. /api/v1/approvals |
| **realtime** | `string` | optional | e.g. /api/v1/realtime — present only when a realtime transport is actually mounted |
| **notifications** | `string` | optional | e.g. /api/v1/notifications |
| **ai** | `string` | optional | e.g. /api/v1/ai |
| **i18n** | `string` | optional | e.g. /api/v1/i18n |
| **mcp** | `string` | optional | e.g. /api/v1/mcp — always the unscoped base; absent when MCP is disabled or unserveable |


---

## AuthFamilies

Which optional better-auth route families are mounted under routes.auth

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **admin** | `boolean` | ✅ | Whether the better-auth admin family (`{routes.auth}`/admin/*: list-users, set-role, update-user, impersonate-user, …) is mounted. Same value as features.admin on GET `{routes.auth}`/config, read from the same source; false means those routes answer a plain 404 on this deployment. ban-user and unban-user are not in the family: they are ObjectStack mounts, served whatever this says. |


---

## CapabilityDescriptor

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether this capability is available |
| **features** | `Record<string, boolean>` | optional | Sub-feature flags within this capability |
| **description** | `string` | optional | Human-readable capability description |


---

## Discovery

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ |  |
| **version** | `string` | ✅ |  |
| **environment** | `Enum<'production' \| 'sandbox' \| 'development'>` | ✅ | Deployment posture a discovery response advertises. Deliberately three coarse buckets — a client reads this to answer "am I talking to production?", not to identify a specific environment (that is `sys_environment` / EnvironmentTypeSchema, a richer 7-member taxonomy). |
| **routes** | `{ data: string; metadata: string; discovery?: string; ui?: string; … }` | ✅ |  |
| **locale** | `{ default: string; supported: string[]; timezone: string }` | ✅ |  |
| **services** | `Record<string, { enabled: boolean; status: Enum<'available' \| 'registered' \| 'unavailable' \| 'degraded' \| 'stub'>; handlerReady?: boolean; route?: string; … }>` | ✅ | Per-service availability map keyed by CoreServiceName |
| **capabilities** | `{ comments: object; automation: object; cron: object; search: object; … }` | ✅ | Hierarchical capability descriptors — the full WellKnownCapabilities vocabulary, every key present |
| **schemaDiscovery** | `{ openapi?: string; jsonSchema?: string }` | optional | Schema discovery endpoints for API toolchain integration |
| **scoping** | `{ enabled: boolean; resolution: Enum<'required' \| 'optional' \| 'auto'>; scoped: boolean; environmentId?: string }` | optional | Environment-scoping posture, added by the REST discovery endpoint |
| **authFamilies** | `{ admin: boolean }` | optional | Which optional better-auth route families are mounted under routes.auth — the same source as GET `{routes.auth}`/config features; absent when no auth service answers |
| **metadata** | `Record<string, any>` | optional | Custom metadata key-value pairs for extensibility |

### Nested Shape: `Discovery.routes`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **data** | `string` | ✅ | e.g. /api/v1/data |
| **metadata** | `string` | ✅ | e.g. /api/v1/meta |
| **discovery** | `string` | optional | e.g. /api/v1/discovery |
| **ui** | `string` | optional | e.g. /api/v1/ui |
| **auth** | `string` | optional | e.g. /api/v1/auth |
| **automation** | `string` | optional | e.g. /api/v1/automation |
| **storage** | `string` | optional | e.g. /api/v1/storage |
| **analytics** | `string` | optional | e.g. /api/v1/analytics |
| **packages** | `string` | optional | e.g. /api/v1/packages |
| **datasources** | `string` | optional | e.g. /api/v1/datasources — base for the datasources/:name/external/* federation-admin family; absent when no host mounts it |
| **email** | `string` | optional | e.g. /api/v1/email — base for the email/send endpoint; absent when no host mounts it |
| **approvals** | `string` | optional | e.g. /api/v1/approvals |
| **realtime** | `string` | optional | e.g. /api/v1/realtime — present only when a realtime transport is actually mounted |
| **notifications** | `string` | optional | e.g. /api/v1/notifications |
| **ai** | `string` | optional | e.g. /api/v1/ai |
| **i18n** | `string` | optional | e.g. /api/v1/i18n |
| **mcp** | `string` | optional | e.g. /api/v1/mcp — always the unscoped base; absent when MCP is disabled or unserveable |

### Nested Shape: `Discovery.services[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether the slot is filled by something this host delivers. NOT "a channel exists": subscribing requires handlerReady:true AND a connectable route (isSubscribableChannel). |
| **status** | `Enum<'available' \| 'registered' \| 'unavailable' \| 'degraded' \| 'stub'>` | ✅ | available = fully operational, registered = route declared but handler unverified, unavailable = not installed, degraded = partial, stub = placeholder that returns 501 |
| **handlerReady** | `boolean` | optional | Whether the HTTP handler is confirmed to be mounted. Omitted = readiness unknown/unverified; true = handler mounted; false = handler missing or stub (likely 501). |
| **route** | `string` | optional | e.g. /api/v1/analytics |
| **provider** | `string` | optional | e.g. "objectql", "plugin-redis", "driver-memory" |
| **version** | `string` | optional | Semantic version of the service implementation (e.g. "3.0.6") |
| **message** | `string` | optional | e.g. "Install plugin-workflow to enable" |
| **rateLimit** | `{ requestsPerMinute?: integer; requestsPerHour?: integer; burstLimit?: integer; retryAfterMs?: integer }` | optional | Rate limit and quota info for this service |

### Nested Shape: `Discovery.capabilities`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comments** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports record comments / chatter (the `sys_comment` object served via the data API) |
| **automation** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports Automation CRUD (flows, triggers) |
| **cron** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports cron scheduling |
| **search** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports full-text search |
| **export** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports async export |
| **chunkedUpload** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend supports chunked (multipart) uploads |
| **transactionalBatch** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend exposes the atomic cross-object batch endpoint (POST `{basePath}`/batch, /ADR-0034): all ops commit or roll back together in one transaction. Lets clients skip non-atomic client-side simulation instead of runtime-probing 404/405/501. True ⟺ the /batch route is mounted AND the runtime can honour a transaction. |
| **idempotentBatch** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether an atomic batch sent twice under one Idempotency-Key header is stored once, and the repeat answered with the ids of the first. A client may repeat a save by itself only when this is true: elsewhere the header is not read. |
| **websockets** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend mounts a realtime push surface (WebSocket/SSE) clients can subscribe to. Derived from isSubscribableChannel(services.realtime): handlerReady true AND a connectable route. |
| **files** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether a file-storage surface (upload/download/attachments) is served |
| **analytics** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the analytics / BI query surface |
| **ai** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the AI surface (NLQ, chat, agents, suggest) |
| **notifications** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the notification surface (inbox, delivery) |
| **i18n** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the backend serves the i18n surface (translations, locale negotiation) |
| **hierarchyScopes** | `{ enabled: boolean; features?: Record<string, boolean>; description?: string }` | ✅ | Whether the hierarchy record-scope depths (unit, unit_and_below, own_and_reports) are enforced: true exactly when a hierarchy scope resolver is mounted. Without one such a grant is enforced as own (owner-only), and the publish gate and the permission-set adjustment door refuse it. |

### Nested Shape: `Discovery.schemaDiscovery`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **openapi** | `string` | optional | URL to OpenAPI (Swagger) specification (e.g., "/api/v1/openapi.json") |
| **jsonSchema** | `string` | optional | URL to JSON Schema definitions |

### Nested Shape: `Discovery.scoping`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether environment-scoped routes are mounted at all |
| **resolution** | `Enum<'required' \| 'optional' \| 'auto'>` | ✅ | How the environment id is resolved when scoping is enabled (mirrors RestApiConfig.projectResolution) |
| **scoped** | `boolean` | ✅ | Whether THIS response was served from the environment-scoped mount |
| **environmentId** | `string` | optional | The resolved environment id — present only on a scoped mount |

### Nested Shape: `Discovery.authFamilies`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **admin** | `boolean` | ✅ | Whether the better-auth admin family (`{routes.auth}`/admin/*: list-users, set-role, update-user, impersonate-user, …) is mounted. Same value as features.admin on GET `{routes.auth}`/config, read from the same source; false means those routes answer a plain 404 on this deployment. ban-user and unban-user are not in the family: they are ObjectStack mounts, served whatever this says. |


---

## DiscoveryEnvironment

Deployment posture a discovery response advertises. Deliberately three coarse buckets — a client reads this to answer "am I talking to production?", not to identify a specific environment (that is `sys_environment` / EnvironmentTypeSchema, a richer 7-member taxonomy).

### Allowed Values

* `production`
* `sandbox`
* `development`


---

## EnvironmentType

Environment categorical tag (prod/sandbox/dev/test/…)

### Allowed Values

* `production`
* `sandbox`
* `development`
* `test`
* `staging`
* `preview`
* `trial`


---

## RouteHealthEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **route** | `string` | ✅ | Route path pattern |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH' \| 'HEAD' \| 'OPTIONS'>` | ✅ | HTTP method (GET, POST, etc.) |
| **service** | `string` | ✅ | Target service name |
| **declared** | `boolean` | ✅ | Whether the route is declared in discovery/metadata |
| **handlerRegistered** | `boolean` | ✅ | Whether the HTTP handler is registered |
| **healthStatus** | `Enum<'pass' \| 'fail' \| 'missing' \| 'skip'>` | ✅ | pass = handler responds, fail = 501/503, missing = no handler (404), skip = not checked |
| **message** | `string` | optional | Diagnostic message |


---

## RouteHealthReport

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **timestamp** | `string` | ✅ | ISO 8601 timestamp of report generation |
| **adapter** | `string` | ✅ | Adapter or runtime that produced this report |
| **totalDeclared** | `integer` | ✅ | Total routes declared in discovery |
| **totalRegistered** | `integer` | ✅ | Routes with confirmed handler |
| **totalMissing** | `integer` | ✅ | Routes missing a handler |
| **routes** | `{ route: string; method: Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH' \| 'HEAD' \| 'OPTIONS'>; service: string; declared: boolean; … }[]` | ✅ | Per-route health entries |

### Nested Shape: `RouteHealthReport.routes[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **route** | `string` | ✅ | Route path pattern |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH' \| 'HEAD' \| 'OPTIONS'>` | ✅ | HTTP method (GET, POST, etc.) |
| **service** | `string` | ✅ | Target service name |
| **declared** | `boolean` | ✅ | Whether the route is declared in discovery/metadata |
| **handlerRegistered** | `boolean` | ✅ | Whether the HTTP handler is registered |
| **healthStatus** | `Enum<'pass' \| 'fail' \| 'missing' \| 'skip'>` | ✅ | pass = handler responds, fail = 501/503, missing = no handler (404), skip = not checked |
| **message** | `string` | optional | Diagnostic message |


---

## ServiceInfo

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | ✅ | Whether the slot is filled by something this host delivers. NOT "a channel exists": subscribing requires handlerReady:true AND a connectable route (isSubscribableChannel). |
| **status** | `Enum<'available' \| 'registered' \| 'unavailable' \| 'degraded' \| 'stub'>` | ✅ | available = fully operational, registered = route declared but handler unverified, unavailable = not installed, degraded = partial, stub = placeholder that returns 501 |
| **handlerReady** | `boolean` | optional | Whether the HTTP handler is confirmed to be mounted. Omitted = readiness unknown/unverified; true = handler mounted; false = handler missing or stub (likely 501). |
| **route** | `string` | optional | e.g. /api/v1/analytics |
| **provider** | `string` | optional | e.g. "objectql", "plugin-redis", "driver-memory" |
| **version** | `string` | optional | Semantic version of the service implementation (e.g. "3.0.6") |
| **message** | `string` | optional | e.g. "Install plugin-workflow to enable" |
| **rateLimit** | `{ requestsPerMinute?: integer; requestsPerHour?: integer; burstLimit?: integer; retryAfterMs?: integer }` | optional | Rate limit and quota info for this service |

### Nested Shape: `ServiceInfo.rateLimit`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **requestsPerMinute** | `integer` | optional | Maximum requests per minute |
| **requestsPerHour** | `integer` | optional | Maximum requests per hour |
| **burstLimit** | `integer` | optional | Maximum burst request count |
| **retryAfterMs** | `integer` | optional | Suggested retry-after delay in milliseconds when rate-limited |


---

## ServiceSelfInfo

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **status** | `Enum<'stub' \| 'degraded'>` | ✅ | stub = placeholder or dev fake (do not use for real work); degraded = functional fallback with reduced capability |
| **handlerReady** | `boolean` | optional | Whether the HTTP handler genuinely serves requests. Defaults: false for stub, true for degraded. |
| **message** | `string` | optional | Human-readable explanation, e.g. what to install for the full implementation |


---

## ServiceStatus

available = fully operational, registered = route declared but handler unverified, unavailable = not installed, degraded = partial, stub = placeholder that returns 501

### Allowed Values

* `available`
* `registered`
* `unavailable`
* `degraded`
* `stub`


---

## WellKnownCapabilities

Well-known capability flags for frontend intelligent adaptation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **comments** | `boolean` | ✅ | Whether the backend supports record comments / chatter (the `sys_comment` object served via the data API) |
| **automation** | `boolean` | ✅ | Whether the backend supports Automation CRUD (flows, triggers) |
| **cron** | `boolean` | ✅ | Whether the backend supports cron scheduling |
| **search** | `boolean` | ✅ | Whether the backend supports full-text search |
| **export** | `boolean` | ✅ | Whether the backend supports async export |
| **chunkedUpload** | `boolean` | ✅ | Whether the backend supports chunked (multipart) uploads |
| **transactionalBatch** | `boolean` | ✅ | Whether the backend exposes the atomic cross-object batch endpoint (POST `{basePath}`/batch, /ADR-0034): all ops commit or roll back together in one transaction. Lets clients skip non-atomic client-side simulation instead of runtime-probing 404/405/501. True ⟺ the /batch route is mounted AND the runtime can honour a transaction. |
| **idempotentBatch** | `boolean` | ✅ | Whether an atomic batch sent twice under one Idempotency-Key header is stored once, and the repeat answered with the ids of the first. A client may repeat a save by itself only when this is true: elsewhere the header is not read. |
| **websockets** | `boolean` | ✅ | Whether the backend mounts a realtime push surface (WebSocket/SSE) clients can subscribe to. Derived from isSubscribableChannel(services.realtime): handlerReady true AND a connectable route. |
| **files** | `boolean` | ✅ | Whether a file-storage surface (upload/download/attachments) is served |
| **analytics** | `boolean` | ✅ | Whether the backend serves the analytics / BI query surface |
| **ai** | `boolean` | ✅ | Whether the backend serves the AI surface (NLQ, chat, agents, suggest) |
| **notifications** | `boolean` | ✅ | Whether the backend serves the notification surface (inbox, delivery) |
| **i18n** | `boolean` | ✅ | Whether the backend serves the i18n surface (translations, locale negotiation) |
| **hierarchyScopes** | `boolean` | ✅ | Whether the hierarchy record-scope depths (unit, unit_and_below, own_and_reports) are enforced: true exactly when a hierarchy scope resolver is mounted. Without one such a grant is enforced as own (owner-only), and the publish gate and the permission-set adjustment door refuse it. |


---

