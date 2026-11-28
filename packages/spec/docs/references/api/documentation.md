# Documentation schema — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

API Documentation & Testing Interface Protocol

Provides schemas for describing API documentation and test collections.

Features:
- OpenAPI/Swagger specification generation
- API test requests and collections
- API versioning and changelog
- Code generation templates
- Mock server configuration

Architecture Alignment:
- OpenAPI: the machine-readable API description
- Postman: API testing collections

The platform serves no HTML documentation viewer: the API origin publishes
the OpenAPI document (`GET {basePath}/openapi.json`) and nothing else, so
this module declares no viewer — the retired `ui` key is refused at parse
with that prescription.

**Documentation Config**
```typescript
const docConfig: ApiDocumentationConfig = {
  enabled: true,
  title: 'ObjectStack API',
  version: '1.0.0',
  servers: [{ url: 'https://api.example.com', description: 'Production' }],
}
```

> **Source:** `packages/spec/src/api/documentation.zod.ts`

## TypeScript Usage

```typescript
import { ApiChangelogEntrySchema, ApiDocumentationConfigSchema, ApiTestCollectionSchema, ApiTestRequestSchema, CodeGenerationTemplateSchema, GeneratedApiDocumentationSchema, OpenApiSecuritySchemeSchema, OpenApiServerSchema, OpenApiSpecSchema } from '@objectstack/spec/api';
import type { ApiChangelogEntry, ApiDocumentationConfig, ApiTestCollection, ApiTestRequest, CodeGenerationTemplate, GeneratedApiDocumentation, OpenApiSecurityScheme, OpenApiServer, OpenApiSpec } from '@objectstack/spec/api';

// Validate data
const result = ApiChangelogEntrySchema.parse(data);
```

---

## ApiChangelogEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **version** | `string` | ✅ | API version |
| **date** | `string` | ✅ | Release date |
| **changes** | `{ added?: string[]; changed?: string[]; deprecated?: string[]; removed?: string[]; … }` | ✅ | Version changes |
| **migrationGuide** | `string` | optional | Migration guide URL or text |

### Nested Shape: `ApiChangelogEntry.changes`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **added** | `string[]` | optional (default: `[]`) | New features |
| **changed** | `string[]` | optional (default: `[]`) | Changes |
| **deprecated** | `string[]` | optional (default: `[]`) | Deprecations |
| **removed** | `string[]` | optional (default: `[]`) | Removed features |
| **fixed** | `string[]` | optional (default: `[]`) | Bug fixes |
| **security** | `string[]` | optional (default: `[]`) | Security fixes |


---

## ApiDocumentationConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable API documentation |
| **title** | `string` | optional (default: `"API Documentation"`) | Documentation title |
| **version** | `string` | ✅ | API version |
| **description** | `string` | optional | API description |
| **servers** | `{ url: string; description?: string; variables?: Record<string, object> }[]` | optional (default: `[]`) | API server URLs |
| **ui** | `never` | optional | [REMOVED] `ApiDocumentationConfig.ui` was removed in @objectstack/spec 18.1.0 (ADR-0049 enforce-or-remove) — nothing ever read it: no viewer was ever mounted from it, and the platform serves no HTML API documentation viewer at all, only the machine-readable OpenAPI document. Delete the key. The OpenAPI document is served at `GET /api/v1/openapi.json` under the REST server's default `api.basePath` and `api.version` (the path follows both) while `api.enableOpenApi` is on; point any viewer or client generator you run yourself at that document. |
| **generateOpenApi** | `boolean` | optional (default: `true`) | Generate OpenAPI 3.0 specification |
| **generateTestCollections** | `boolean` | optional (default: `true`) | Generate API test collections |
| **testCollections** | `{ name: string; description?: string; variables?: Record<string, any>; requests: object[]; … }[]` | optional (default: `[]`) | Predefined test collections |
| **changelog** | `{ version: string; date: string; changes: object; migrationGuide?: string }[]` | optional (default: `[]`) | API version changelog |
| **codeTemplates** | `{ language: string; name: string; template: string; variables?: string[] }[]` | optional (default: `[]`) | Code generation templates |
| **termsOfService** | `string` | optional | Terms of service URL |
| **contact** | `{ name?: string; url?: string; email?: string }` | optional | Contact information |
| **license** | `{ name: string; url?: string }` | optional | API license |
| **externalDocs** | `{ description?: string; url: string }` | optional | External documentation link |
| **securitySchemes** | `Record<string, { type: Enum<'apiKey' \| 'http' \| 'oauth2' \| 'openIdConnect'>; scheme?: string; bearerFormat?: string; name?: string; … }>` | optional | Security scheme definitions |
| **tags** | `{ name: string; description?: string; externalDocs?: object }[]` | optional | Global tag definitions |

### Nested Shape: `ApiDocumentationConfig.servers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Server base URL |
| **description** | `string` | optional | Server description |
| **variables** | `Record<string, { default: string; description?: string; enum?: string[] }>` | optional | URL template variables |

### Nested Shape: `ApiDocumentationConfig.testCollections[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Collection name |
| **description** | `string` | optional | Collection description |
| **variables** | `Record<string, any>` | optional (default: `{}`) | Shared variables |
| **requests** | `{ name: string; description?: string; method: Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'>; url: string; … }[]` | ✅ | Test requests in this collection |
| **folders** | `{ name: string; description?: string; requests: object[] }[]` | optional | Request folders for organization |

### Nested Shape: `ApiDocumentationConfig.changelog[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **version** | `string` | ✅ | API version |
| **date** | `string` | ✅ | Release date |
| **changes** | `{ added?: string[]; changed?: string[]; deprecated?: string[]; removed?: string[]; … }` | ✅ | Version changes |
| **migrationGuide** | `string` | optional | Migration guide URL or text |

### Nested Shape: `ApiDocumentationConfig.codeTemplates[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **language** | `string` | ✅ | Target language/framework (e.g., typescript, python, curl) |
| **name** | `string` | ✅ | Template name |
| **template** | `string` | ✅ | Code template with placeholders |
| **variables** | `string[]` | optional | Required template variables |

### Nested Shape: `ApiDocumentationConfig.securitySchemes[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'apiKey' \| 'http' \| 'oauth2' \| 'openIdConnect'>` | ✅ | Security type |
| **scheme** | `string` | optional | HTTP auth scheme (bearer, basic, etc.) |
| **bearerFormat** | `string` | optional | Bearer token format (e.g., JWT) |
| **name** | `string` | optional | API key parameter name |
| **in** | `Enum<'header' \| 'query' \| 'cookie'>` | optional | API key location |
| **flows** | `{ implicit?: any; password?: any; clientCredentials?: any; authorizationCode?: any }` | optional | OAuth2 flows |
| **openIdConnectUrl** | `string` | optional | OpenID Connect discovery URL |
| **description** | `string` | optional | Security scheme description |


---

## ApiTestCollection

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Collection name |
| **description** | `string` | optional | Collection description |
| **variables** | `Record<string, any>` | optional (default: `{}`) | Shared variables |
| **requests** | `{ name: string; description?: string; method: Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'>; url: string; … }[]` | ✅ | Test requests in this collection |
| **folders** | `{ name: string; description?: string; requests: object[] }[]` | optional | Request folders for organization |

### Nested Shape: `ApiTestCollection.requests[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Test request name |
| **description** | `string` | optional | Request description |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'>` | ✅ | HTTP method |
| **url** | `string` | ✅ | Request URL (can include variables) |
| **headers** | `Record<string, string>` | optional (default: `{}`) | Request headers |
| **queryParams** | `Record<string, string \| number \| boolean>` | optional (default: `{}`) | Query parameters |
| **body** | `any` | optional | Request body |
| **variables** | `Record<string, any>` | optional (default: `{}`) | Template variables |
| **expectedResponse** | `{ statusCode: integer; body?: any }` | optional | Expected response for validation |


---

## ApiTestRequest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Test request name |
| **description** | `string` | optional | Request description |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'>` | ✅ | HTTP method |
| **url** | `string` | ✅ | Request URL (can include variables) |
| **headers** | `Record<string, string>` | optional (default: `{}`) | Request headers |
| **queryParams** | `Record<string, string \| number \| boolean>` | optional (default: `{}`) | Query parameters |
| **body** | `any` | optional | Request body |
| **variables** | `Record<string, any>` | optional (default: `{}`) | Template variables |
| **expectedResponse** | `{ statusCode: integer; body?: any }` | optional | Expected response for validation |


---

## CodeGenerationTemplate

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **language** | `string` | ✅ | Target language/framework (e.g., typescript, python, curl) |
| **name** | `string` | ✅ | Template name |
| **template** | `string` | ✅ | Code template with placeholders |
| **variables** | `string[]` | optional | Required template variables |


---

## GeneratedApiDocumentation

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **openApiSpec** | `{ openapi?: string; info: object; servers?: object[]; paths: Record<string, any>; … }` | optional | Generated OpenAPI specification |
| **testCollections** | `{ name: string; description?: string; variables?: Record<string, any>; requests: object[]; … }[]` | optional | Generated test collections |
| **markdown** | `string` | optional | Generated markdown documentation |
| **html** | `string` | optional | Generated HTML documentation |
| **generatedAt** | `string` | ✅ | Generation timestamp |
| **sourceApis** | `string[]` | ✅ | Source API IDs used for generation |

### Nested Shape: `GeneratedApiDocumentation.openApiSpec`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **openapi** | `string` | optional (default: `"3.0.0"`) | OpenAPI specification version |
| **info** | `{ title: string; version: string; description?: string; termsOfService?: string; … }` | ✅ | API metadata |
| **servers** | `{ url: string; description?: string; variables?: Record<string, object> }[]` | optional (default: `[]`) | API servers |
| **paths** | `Record<string, any>` | ✅ | API paths and operations |
| **components** | `{ schemas?: Record<string, any>; responses?: Record<string, any>; parameters?: Record<string, any>; examples?: Record<string, any>; … }` | optional | Reusable components |
| **security** | `Record<string, string[]>[]` | optional | Global security requirements |
| **tags** | `{ name: string; description?: string; externalDocs?: object }[]` | optional | Tag definitions |
| **externalDocs** | `{ description?: string; url: string }` | optional | External documentation |

### Nested Shape: `GeneratedApiDocumentation.testCollections[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Collection name |
| **description** | `string` | optional | Collection description |
| **variables** | `Record<string, any>` | optional (default: `{}`) | Shared variables |
| **requests** | `{ name: string; description?: string; method: Enum<'GET' \| 'POST' \| 'PUT' \| 'PATCH' \| 'DELETE' \| 'HEAD' \| 'OPTIONS'>; url: string; … }[]` | ✅ | Test requests in this collection |
| **folders** | `{ name: string; description?: string; requests: object[] }[]` | optional | Request folders for organization |


---

## OpenApiSecurityScheme

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'apiKey' \| 'http' \| 'oauth2' \| 'openIdConnect'>` | ✅ | Security type |
| **scheme** | `string` | optional | HTTP auth scheme (bearer, basic, etc.) |
| **bearerFormat** | `string` | optional | Bearer token format (e.g., JWT) |
| **name** | `string` | optional | API key parameter name |
| **in** | `Enum<'header' \| 'query' \| 'cookie'>` | optional | API key location |
| **flows** | `{ implicit?: any; password?: any; clientCredentials?: any; authorizationCode?: any }` | optional | OAuth2 flows |
| **openIdConnectUrl** | `string` | optional | OpenID Connect discovery URL |
| **description** | `string` | optional | Security scheme description |


---

## OpenApiServer

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Server base URL |
| **description** | `string` | optional | Server description |
| **variables** | `Record<string, { default: string; description?: string; enum?: string[] }>` | optional | URL template variables |


---

## OpenApiSpec

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **openapi** | `string` | optional (default: `"3.0.0"`) | OpenAPI specification version |
| **info** | `{ title: string; version: string; description?: string; termsOfService?: string; … }` | ✅ | API metadata |
| **servers** | `{ url: string; description?: string; variables?: Record<string, object> }[]` | optional (default: `[]`) | API servers |
| **paths** | `Record<string, any>` | ✅ | API paths and operations |
| **components** | `{ schemas?: Record<string, any>; responses?: Record<string, any>; parameters?: Record<string, any>; examples?: Record<string, any>; … }` | optional | Reusable components |
| **security** | `Record<string, string[]>[]` | optional | Global security requirements |
| **tags** | `{ name: string; description?: string; externalDocs?: object }[]` | optional | Tag definitions |
| **externalDocs** | `{ description?: string; url: string }` | optional | External documentation |

### Nested Shape: `OpenApiSpec.info`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **title** | `string` | ✅ | API title |
| **version** | `string` | ✅ | API version |
| **description** | `string` | optional | API description |
| **termsOfService** | `string` | optional | Terms of service URL |
| **contact** | `{ name?: string; url?: string; email?: string }` | optional |  |
| **license** | `{ name: string; url?: string }` | optional |  |

### Nested Shape: `OpenApiSpec.servers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Server base URL |
| **description** | `string` | optional | Server description |
| **variables** | `Record<string, { default: string; description?: string; enum?: string[] }>` | optional | URL template variables |


---

