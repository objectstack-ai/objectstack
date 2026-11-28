# Object Storage — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Object Storage Protocol

Unified storage protocol that combines:
- Object storage systems (S3, Azure Blob, GCS, MinIO)
- Scoped storage configuration (temp, cache, data, logs, config)
- Multi-cloud storage providers
- Bucket/container configuration
- Access control and permissions
- Lifecycle policies for data retention
- Presigned URLs for secure direct access
- Multipart uploads for large files

> **Source:** `packages/spec/src/system/object-storage.zod.ts`

## TypeScript Usage

```typescript
import { AccessControlConfigSchema, BucketConfigSchema, FileMetadataSchema, LifecycleActionSchema, LifecyclePolicyConfigSchema, LifecyclePolicyRuleSchema, MultipartUploadConfigSchema, ObjectMetadataSchema, ObjectStorageConfigSchema, PresignedUrlConfigSchema, StorageAclSchema, StorageClassSchema, StorageConnectionSchema, StorageProviderSchema, StorageScopeSchema } from '@objectstack/spec/system';
import type { AccessControlConfig, BucketConfig, FileMetadata, LifecycleAction, LifecyclePolicyConfig, LifecyclePolicyRule, MultipartUploadConfig, ObjectMetadata, ObjectStorageConfig, PresignedUrlConfig, StorageAcl, StorageClass, StorageConnection, StorageProvider, StorageScope } from '@objectstack/spec/system';

// Validate data
const result = AccessControlConfigSchema.parse(data);
```

---

## AccessControlConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **acl** | `Enum<'private' \| 'public_read' \| 'public_read_write' \| 'authenticated_read' \| 'bucket_owner_read' \| 'bucket_owner_full_control'>` | optional (default: `"private"`) | Default access control level |
| **allowedOrigins** | `string[]` | optional | CORS allowed origins |
| **allowedMethods** | `Enum<'GET' \| 'PUT' \| 'POST' \| 'DELETE' \| 'HEAD'>[]` | optional | CORS allowed HTTP methods |
| **allowedHeaders** | `string[]` | optional | CORS allowed headers |
| **exposeHeaders** | `string[]` | optional | CORS exposed headers |
| **maxAgeSeconds** | `number` | optional | CORS preflight cache duration in seconds |
| **maxAge** | `never` | optional | [REMOVED] `AccessControlConfig.maxAge` was renamed to `maxAgeSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Every bucket-CORS standard this value is forwarded to already spells the unit (S3 MaxAgeSeconds, GCS maxAgeSeconds, Azure MaxAgeInSeconds), so the bare name was a deviation from them rather than a mirror of them. Rename the key to `maxAgeSeconds`; the value (seconds) is unchanged. The unrelated `CorsConfig.maxAge` on the shared HTTP surface keeps its name — that one mirrors the Access-Control-Max-Age response header, which carries no unit token. |
| **corsEnabled** | `boolean` | optional (default: `false`) | Enable CORS configuration |
| **publicAccess** | `{ allowPublicRead?: boolean; allowPublicWrite?: boolean; allowPublicList?: boolean }` | optional | Public access control |
| **allowedIps** | `string[]` | optional | Allowed IP addresses/CIDR blocks |
| **blockedIps** | `string[]` | optional | Blocked IP addresses/CIDR blocks |

### Nested Shape: `AccessControlConfig.publicAccess`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **allowPublicRead** | `boolean` | optional (default: `false`) | Allow public read access |
| **allowPublicWrite** | `boolean` | optional (default: `false`) | Allow public write access |
| **allowPublicList** | `boolean` | optional (default: `false`) | Allow public bucket listing |


---

## BucketConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Bucket identifier in ObjectStack (snake_case) |
| **label** | `string` | ✅ | Display label |
| **bucketName** | `string` | ✅ | Actual bucket/container name in storage provider |
| **region** | `string` | optional | Storage region (e.g., us-east-1, westus) |
| **provider** | `Enum<'s3' \| 'azure_blob' \| 'gcs' \| 'minio' \| 'r2' \| 'spaces' \| 'wasabi' \| 'backblaze' \| 'local'>` | ✅ | Storage provider |
| **endpoint** | `string` | optional | Custom endpoint URL (for S3-compatible providers) |
| **pathStyle** | `boolean` | optional (default: `false`) | Use path-style URLs (for S3-compatible providers) |
| **versioning** | `boolean` | optional (default: `false`) | Enable object versioning |
| **encryption** | `{ enabled?: boolean; algorithm?: Enum<'AES256' \| 'aws:kms' \| 'azure:kms' \| 'gcp:kms'>; kmsKeyId?: string }` | optional | Server-side encryption configuration |
| **accessControl** | `{ acl?: Enum<'private' \| 'public_read' \| 'public_read_write' \| 'authenticated_read' \| …>; allowedOrigins?: string[]; allowedMethods?: Enum<'GET' \| 'PUT' \| 'POST' \| 'DELETE' \| 'HEAD'>[]; allowedHeaders?: string[]; … }` | optional | Access control configuration |
| **lifecyclePolicy** | `{ enabled?: boolean; rules?: object[] }` | optional | Lifecycle policy configuration |
| **multipartConfig** | `{ enabled?: boolean; partSize?: number; maxParts?: number; threshold?: number; … }` | optional | Multipart upload configuration |
| **tags** | `Record<string, string>` | optional | Bucket tags for organization |
| **description** | `string` | optional | Bucket description |
| **enabled** | `boolean` | optional (default: `true`) | Enable this bucket |

### Nested Shape: `BucketConfig.encryption`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable server-side encryption |
| **algorithm** | `Enum<'AES256' \| 'aws:kms' \| 'azure:kms' \| 'gcp:kms'>` | optional (default: `"AES256"`) | Encryption algorithm |
| **kmsKeyId** | `string` | optional | KMS key ID for managed encryption |

### Nested Shape: `BucketConfig.accessControl`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **acl** | `Enum<'private' \| 'public_read' \| 'public_read_write' \| 'authenticated_read' \| …>` | optional (default: `"private"`) | Default access control level |
| **allowedOrigins** | `string[]` | optional | CORS allowed origins |
| **allowedMethods** | `Enum<'GET' \| 'PUT' \| 'POST' \| 'DELETE' \| 'HEAD'>[]` | optional | CORS allowed HTTP methods |
| **allowedHeaders** | `string[]` | optional | CORS allowed headers |
| **exposeHeaders** | `string[]` | optional | CORS exposed headers |
| **maxAgeSeconds** | `number` | optional | CORS preflight cache duration in seconds |
| **maxAge** | `never` | optional | [REMOVED] `AccessControlConfig.maxAge` was renamed to `maxAgeSeconds` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Every bucket-CORS standard this value is forwarded to already spells the unit (S3 MaxAgeSeconds, GCS maxAgeSeconds, Azure MaxAgeInSeconds), so the bare name was a deviation from them rather than a mirror of them. Rename the key to `maxAgeSeconds`; the value (seconds) is unchanged. The unrelated `CorsConfig.maxAge` on the shared HTTP surface keeps its name — that one mirrors the Access-Control-Max-Age response header, which carries no unit token. |
| **corsEnabled** | `boolean` | optional (default: `false`) | Enable CORS configuration |
| **publicAccess** | `{ allowPublicRead?: boolean; allowPublicWrite?: boolean; allowPublicList?: boolean }` | optional | Public access control |
| **allowedIps** | `string[]` | optional | Allowed IP addresses/CIDR blocks |
| **blockedIps** | `string[]` | optional | Blocked IP addresses/CIDR blocks |

### Nested Shape: `BucketConfig.lifecyclePolicy`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable lifecycle policies |
| **rules** | `{ id: string; enabled?: boolean; action: Enum<'transition' \| 'delete' \| 'abort'>; prefix?: string; … }[]` | optional (default: `[]`) | Lifecycle rules |

### Nested Shape: `BucketConfig.multipartConfig`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable multipart uploads |
| **partSize** | `number` | optional (default: `10485760`) | Part size in bytes (min 5MB, max 5GB) |
| **maxParts** | `number` | optional (default: `10000`) | Maximum number of parts (max 10,000) |
| **threshold** | `number` | optional (default: `104857600`) | File size threshold to trigger multipart upload (bytes) |
| **maxConcurrent** | `number` | optional (default: `4`) | Maximum concurrent part uploads |
| **abortIncompleteAfterDays** | `number` | optional | Auto-abort incomplete uploads after N days |


---

## FileMetadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | File path |
| **name** | `string` | ✅ | File name |
| **size** | `integer` | ✅ | File size in bytes |
| **mimeType** | `string` | ✅ | MIME type |
| **lastModified** | `string` | ✅ | Last modified timestamp |
| **created** | `string` | ✅ | Creation timestamp |
| **etag** | `string` | optional | Entity tag |
| **fileId** | `string` | optional | Opaque sys_file id (ADR-0104 D3 file-as-reference) |


---

## LifecycleAction

Lifecycle policy action type

### Allowed Values

* `transition`
* `delete`
* `abort`


---

## LifecyclePolicyConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `false`) | Enable lifecycle policies |
| **rules** | `{ id: string; enabled?: boolean; action: Enum<'transition' \| 'delete' \| 'abort'>; prefix?: string; … }[]` | optional (default: `[]`) | Lifecycle rules |

### Nested Shape: `LifecyclePolicyConfig.rules[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Rule identifier |
| **enabled** | `boolean` | optional (default: `true`) | Enable this rule |
| **action** | `Enum<'transition' \| 'delete' \| 'abort'>` | ✅ | Action to perform |
| **prefix** | `string` | optional | Object key prefix filter (e.g., "uploads/") |
| **tags** | `Record<string, string>` | optional | Object tag filters |
| **daysAfterCreation** | `number` | optional | Days after object creation |
| **daysAfterModification** | `number` | optional | Days after last modification |
| **targetStorageClass** | `Enum<'standard' \| 'intelligent' \| 'infrequent_access' \| 'glacier' \| 'deep_archive'>` | optional | Target storage class for transition action |


---

## LifecyclePolicyRule

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Rule identifier |
| **enabled** | `boolean` | optional (default: `true`) | Enable this rule |
| **action** | `Enum<'transition' \| 'delete' \| 'abort'>` | ✅ | Action to perform |
| **prefix** | `string` | optional | Object key prefix filter (e.g., "uploads/") |
| **tags** | `Record<string, string>` | optional | Object tag filters |
| **daysAfterCreation** | `number` | optional | Days after object creation |
| **daysAfterModification** | `number` | optional | Days after last modification |
| **targetStorageClass** | `Enum<'standard' \| 'intelligent' \| 'infrequent_access' \| 'glacier' \| 'deep_archive'>` | optional | Target storage class for transition action |


---

## MultipartUploadConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **enabled** | `boolean` | optional (default: `true`) | Enable multipart uploads |
| **partSize** | `number` | optional (default: `10485760`) | Part size in bytes (min 5MB, max 5GB) |
| **maxParts** | `number` | optional (default: `10000`) | Maximum number of parts (max 10,000) |
| **threshold** | `number` | optional (default: `104857600`) | File size threshold to trigger multipart upload (bytes) |
| **maxConcurrent** | `number` | optional (default: `4`) | Maximum concurrent part uploads |
| **abortIncompleteAfterDays** | `number` | optional | Auto-abort incomplete uploads after N days |


---

## ObjectMetadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **contentType** | `string` | ✅ | MIME type (e.g., image/jpeg, application/pdf) |
| **contentLength** | `number` | ✅ | File size in bytes |
| **contentEncoding** | `string` | optional | Content encoding (e.g., gzip) |
| **contentDisposition** | `string` | optional | Content disposition header |
| **contentLanguage** | `string` | optional | Content language |
| **cacheControl** | `string` | optional | Cache control directives |
| **etag** | `string` | optional | Entity tag for versioning/caching |
| **lastModified** | `string` | optional | Last modification timestamp |
| **versionId** | `string` | optional | Object version identifier |
| **storageClass** | `Enum<'standard' \| 'intelligent' \| 'infrequent_access' \| 'glacier' \| 'deep_archive'>` | optional | Storage class/tier |
| **encryption** | `{ algorithm: string; keyId?: string }` | optional | Server-side encryption configuration |
| **custom** | `Record<string, string>` | optional | Custom user-defined metadata |

### Nested Shape: `ObjectMetadata.encryption`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **algorithm** | `string` | ✅ | Encryption algorithm (e.g., AES256, aws:kms) |
| **keyId** | `string` | optional | KMS key ID if using managed encryption |


---

## ObjectStorageConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Storage configuration identifier |
| **label** | `string` | ✅ | Display label |
| **provider** | `Enum<'s3' \| 'azure_blob' \| 'gcs' \| 'minio' \| 'r2' \| 'spaces' \| 'wasabi' \| 'backblaze' \| 'local'>` | ✅ | Primary storage provider |
| **scope** | `Enum<'global' \| 'tenant' \| 'user' \| 'session' \| 'temp' \| 'cache' \| 'data' \| 'logs' \| 'config'>` | optional (default: `"global"`) | Storage scope |
| **connection** | `{ accessKeyId?: string; secretAccessKey?: string; sessionToken?: string; accountName?: string; … }` | ✅ | Connection credentials |
| **buckets** | `{ name: string; label: string; bucketName: string; region?: string; … }[]` | optional (default: `[]`) | Configured buckets |
| **defaultBucket** | `string` | optional | Default bucket name for operations |
| **location** | `string` | optional | Root path (local) or base location |
| **quota** | `integer` | optional | Max size in bytes |
| **options** | `Record<string, any>` | optional | Provider-specific configuration options |
| **enabled** | `boolean` | optional (default: `true`) | Enable this storage configuration |
| **description** | `string` | optional | Configuration description |

### Nested Shape: `ObjectStorageConfig.connection`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **accessKeyId** | `string` | optional | AWS access key ID or MinIO access key |
| **secretAccessKey** | `string` | optional | AWS secret access key or MinIO secret key |
| **sessionToken** | `string` | optional | AWS session token for temporary credentials |
| **accountName** | `string` | optional | Azure storage account name |
| **accountKey** | `string` | optional | Azure storage account key |
| **sasToken** | `string` | optional | Azure SAS token |
| **environmentId** | `string` | optional | GCP project ID |
| **credentials** | `string` | optional | GCP service account credentials JSON |
| **endpoint** | `string` | optional | Custom endpoint URL |
| **region** | `string` | optional | Default region |
| **useSSL** | `boolean` | optional (default: `true`) | Use SSL/TLS for connections |
| **timeoutMs** | `number` | optional | Connection timeout in milliseconds |
| **timeout** | `never` | optional | [REMOVED] `StorageConnection.timeout` was renamed to `timeoutMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `timeoutMs`; the value (milliseconds) is unchanged. |

### Nested Shape: `ObjectStorageConfig.buckets[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Bucket identifier in ObjectStack (snake_case) |
| **label** | `string` | ✅ | Display label |
| **bucketName** | `string` | ✅ | Actual bucket/container name in storage provider |
| **region** | `string` | optional | Storage region (e.g., us-east-1, westus) |
| **provider** | `Enum<'s3' \| 'azure_blob' \| 'gcs' \| 'minio' \| 'r2' \| 'spaces' \| 'wasabi' \| 'backblaze' \| 'local'>` | ✅ | Storage provider |
| **endpoint** | `string` | optional | Custom endpoint URL (for S3-compatible providers) |
| **pathStyle** | `boolean` | optional (default: `false`) | Use path-style URLs (for S3-compatible providers) |
| **versioning** | `boolean` | optional (default: `false`) | Enable object versioning |
| **encryption** | `{ enabled?: boolean; algorithm?: Enum<'AES256' \| 'aws:kms' \| 'azure:kms' \| 'gcp:kms'>; kmsKeyId?: string }` | optional | Server-side encryption configuration |
| **accessControl** | `{ acl?: Enum<'private' \| 'public_read' \| 'public_read_write' \| 'authenticated_read' \| …>; allowedOrigins?: string[]; allowedMethods?: Enum<'GET' \| 'PUT' \| 'POST' \| 'DELETE' \| 'HEAD'>[]; allowedHeaders?: string[]; … }` | optional | Access control configuration |
| **lifecyclePolicy** | `{ enabled?: boolean; rules?: object[] }` | optional | Lifecycle policy configuration |
| **multipartConfig** | `{ enabled?: boolean; partSize?: number; maxParts?: number; threshold?: number; … }` | optional | Multipart upload configuration |
| **tags** | `Record<string, string>` | optional | Bucket tags for organization |
| **description** | `string` | optional | Bucket description |
| **enabled** | `boolean` | optional (default: `true`) | Enable this bucket |


---

## PresignedUrlConfig

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **operation** | `Enum<'get' \| 'put' \| 'delete' \| 'head'>` | ✅ | Allowed operation |
| **expiresIn** | `number` | ✅ | Expiration time in seconds (max 7 days) (unit per AWS S3 presigned URL `expiresIn` (@aws-sdk/s3-request-presigner)) |
| **contentType** | `string` | optional | Required content type for PUT operations |
| **maxSize** | `number` | optional | Maximum file size in bytes for PUT operations |
| **responseContentType** | `string` | optional | Override content-type for GET operations |
| **responseContentDisposition** | `string` | optional | Override content-disposition for GET operations |


---

## StorageAcl

Storage access control level

### Allowed Values

* `private`
* `public_read`
* `public_read_write`
* `authenticated_read`
* `bucket_owner_read`
* `bucket_owner_full_control`


---

## StorageClass

Storage class/tier for cost optimization

### Allowed Values

* `standard`
* `intelligent`
* `infrequent_access`
* `glacier`
* `deep_archive`


---

## StorageConnection

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **accessKeyId** | `string` | optional | AWS access key ID or MinIO access key |
| **secretAccessKey** | `string` | optional | AWS secret access key or MinIO secret key |
| **sessionToken** | `string` | optional | AWS session token for temporary credentials |
| **accountName** | `string` | optional | Azure storage account name |
| **accountKey** | `string` | optional | Azure storage account key |
| **sasToken** | `string` | optional | Azure SAS token |
| **environmentId** | `string` | optional | GCP project ID |
| **credentials** | `string` | optional | GCP service account credentials JSON |
| **endpoint** | `string` | optional | Custom endpoint URL |
| **region** | `string` | optional | Default region |
| **useSSL** | `boolean` | optional (default: `true`) | Use SSL/TLS for connections |
| **timeoutMs** | `number` | optional | Connection timeout in milliseconds |
| **timeout** | `never` | optional | [REMOVED] `StorageConnection.timeout` was renamed to `timeoutMs` in @objectstack/spec 17 — the unit of a duration-shaped number lives in the key name, not only in the describe prose. Rename the key to `timeoutMs`; the value (milliseconds) is unchanged. |


---

## StorageProvider

Storage provider type

### Allowed Values

* `s3`
* `azure_blob`
* `gcs`
* `minio`
* `r2`
* `spaces`
* `wasabi`
* `backblaze`
* `local`


---

## StorageScope

Storage scope classification

### Allowed Values

* `global`
* `tenant`
* `user`
* `session`
* `temp`
* `cache`
* `data`
* `logs`
* `config`


---

