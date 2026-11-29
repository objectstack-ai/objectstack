# Http schema — Shared Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Shared HTTP Schemas

Common HTTP-related schemas used across API and System protocols.
These schemas ensure consistency across different parts of the stack.

> **Source:** `packages/spec/src/shared/http.zod.ts`

## TypeScript Usage

```typescript
import { CorsConfigSchema, HttpMethod, HttpMethodSubsetSchema, HttpRequestSchema, RateLimitConfigSchema, StaticMountSchema } from '@objectstack/spec/shared';
import type { CorsConfig, HttpMethod, HttpMethodSubset, HttpRequest, RateLimitConfig, StaticMount } from '@objectstack/spec/shared';

// Validate data
const result = CorsConfigSchema.parse(data);
```

---

## CorsConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable CORS |
| **origins** | `string \| string[]` | optional (default: `"*"`) | Allowed origins (* for all) |
| **methods** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH' \| 'HEAD' \| 'OPTIONS'>[]` | optional | Allowed HTTP methods |
| **credentials** | `boolean` | optional (default: `false`) | Allow credentials (cookies, authorization headers) |
| **maxAge** | `integer` | optional | Preflight cache duration in seconds (unit per CORS `Access-Control-Max-Age` (WHATWG Fetch)) |


---

## HttpMethod

HTTP method — the full routing vocabulary (`api/*` endpoints, router and REST-server routes). The narrower `HttpMethodSubset` is what view data sources may request.

### Allowed Values

* `GET`
* `POST`
* `PUT`
* `DELETE`
* `PATCH`
* `HEAD`
* `OPTIONS`


---

## HttpMethodSubset

HTTP methods a view data source may request — the subset of `HttpMethod` without `HEAD`/`OPTIONS`.

### Allowed Values

* `GET`
* `POST`
* `PUT`
* `PATCH`
* `DELETE`


---

## HttpRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | API endpoint URL |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE'>` | optional (default: `"GET"`) | HTTP method |
| **headers** | `Record<string, string>` | optional | Custom HTTP headers |
| **params** | `Record<string, any>` | optional | Query parameters |
| **body** | `any` | optional | Request body for POST/PUT/PATCH |


---

## RateLimitConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable rate limiting |
| **windowMs** | `integer` | optional (default: `60000`) | Time window in milliseconds |
| **maxRequests** | `integer` | optional (default: `100`) | Max requests per window |


---

## StaticMount

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | URL path to serve from |
| **directory** | `string` | ✅ | Physical directory to serve |
| **cacheControl** | `string` | optional | Cache-Control header value |


---

