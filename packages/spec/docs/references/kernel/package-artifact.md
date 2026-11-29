# Package Artifact — Kernel Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Package Artifact Format Protocol

Defines the standard structure of a package artifact (.tgz) produced by
the build pipeline. The marketplace uses these schemas to validate, store,
and distribute package artifacts.

### Artifact Internal Structure
```
├── manifest.json          ← ManifestSchema serialized
├── metadata/              ← 30+ metadata types (JSON)
│   ├── objects/            ← *.object.json
│   ├── views/              ← *.view.json
│   ├── pages/              ← *.page.json
│   ├── flows/              ← *.flow.json
│   ├── dashboards/         ← *.dashboard.json
│   ├── permissions/        ← *.permission.json
│   ├── agents/             ← *.agent.json
│   └── ...                 ← Other metadata types
├── assets/                ← Static resources
│   ├── icon.svg
│   └── screenshots/
├── data/                  ← Seed data (SeedSchema serialized)
├── locales/               ← i18n translation files
├── checksums.json         ← SHA256 checksum per file
└── signature.sig          ← RSA-SHA256 package signature
```

### Architecture Alignment
- **Salesforce**: Managed Package .zip with metadata components
- **npm**: .tgz with package.json + contents
- **Helm**: Chart .tgz with Chart.yaml + templates
- **VS Code**: .vsix (zip) with extension manifest + assets

> **Source:** `packages/spec/src/kernel/package-artifact.zod.ts`

## TypeScript Usage

```typescript
import { ArtifactChecksumSchema, ArtifactFileEntrySchema, ArtifactSignatureSchema, MetadataCategoryEnum, PackageArtifactSchema } from '@objectstack/spec/kernel';
import type { ArtifactChecksum, ArtifactFileEntry, ArtifactSignature, PackageArtifact } from '@objectstack/spec/kernel';

// Validate data
const result = ArtifactChecksumSchema.parse(data);
```

---

## ArtifactChecksum

Checksum manifest for artifact integrity verification

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **algorithm** | `Enum<'sha256' \| 'sha384' \| 'sha512'>` | optional (default: `"sha256"`) | Hash algorithm used for checksums |
| **files** | `Record<string, string>` | ✅ | File path to hash value mapping |


---

## ArtifactFileEntry

A single file entry within the artifact

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Relative file path within the artifact |
| **size** | `integer` | ✅ | File size in bytes |
| **category** | `Enum<'objects' \| 'views' \| 'pages' \| 'flows' \| 'dashboards' \| 'permissions' \| 'agents' \| 'reports' \| 'actions' \| 'translations' \| 'themes' \| 'datasets' \| 'apis' \| … +2 more>` | optional | Metadata category this file belongs to |

### Allowed Values: `ArtifactFileEntry.category`

* `objects`
* `views`
* `pages`
* `flows`
* `dashboards`
* `permissions`
* `agents`
* `reports`
* `actions`
* `translations`
* `themes`
* `datasets`
* `apis`
* `triggers`
* `workflows`


---

## ArtifactSignature

Digital signature for artifact authenticity verification

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **algorithm** | `Enum<'RSA-SHA256' \| 'RSA-SHA384' \| 'RSA-SHA512' \| 'ECDSA-SHA256'>` | optional (default: `"RSA-SHA256"`) | Signing algorithm used |
| **publicKeyRef** | `string` | ✅ | Public key reference (URL or fingerprint) for signature verification |
| **signature** | `string` | ✅ | Base64-encoded digital signature |
| **signedAt** | `string` | optional | ISO 8601 timestamp of when the artifact was signed |
| **signedBy** | `string` | optional | Identity of the signer (publisher ID or email) |


---

## MetadataCategoryEnum

Metadata category within the artifact

### Allowed Values

* `objects`
* `views`
* `pages`
* `flows`
* `dashboards`
* `permissions`
* `agents`
* `reports`
* `actions`
* `translations`
* `themes`
* `datasets`
* `apis`
* `triggers`
* `workflows`


---

## PackageArtifact

Package artifact structure and metadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **formatVersion** | `string` | optional (default: `"1.0"`) | Artifact format version (e.g. "1.0") |
| **packageId** | `string` | ✅ | Package identifier from manifest |
| **version** | `string` | ✅ | Package version from manifest |
| **format** | `Enum<'tgz' \| 'zip'>` | optional (default: `"tgz"`) | Archive format of the artifact |
| **size** | `integer` | optional | Total artifact file size in bytes |
| **builtAt** | `string` | ✅ | ISO 8601 timestamp of when the artifact was built |
| **builtWith** | `string` | optional | Build tool identifier (e.g. "os-cli@3.2.0") |
| **files** | `{ path: string; size: integer; category?: Enum<'objects' \| 'views' \| 'pages' \| 'flows' \| 'dashboards' \| 'permissions' \| …> }[]` | optional | List of files contained in the artifact |
| **metadataCategories** | `Enum<'objects' \| 'views' \| 'pages' \| 'flows' \| 'dashboards' \| 'permissions' \| 'agents' \| 'reports' \| 'actions' \| 'translations' \| 'themes' \| 'datasets' \| 'apis' \| 'triggers' \| 'workflows'>[]` | optional | Metadata categories included in this artifact |
| **checksums** | `{ algorithm?: Enum<'sha256' \| 'sha384' \| 'sha512'>; files: Record<string, string> }` | optional | SHA256 checksums for artifact integrity verification |
| **signature** | `{ algorithm?: Enum<'RSA-SHA256' \| 'RSA-SHA384' \| 'RSA-SHA512' \| 'ECDSA-SHA256'>; publicKeyRef: string; signature: string; signedAt?: string; … }` | optional | Digital signature for artifact authenticity verification |

### Nested Shape: `PackageArtifact.files[number]`

A single file entry within the artifact

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **path** | `string` | ✅ | Relative file path within the artifact |
| **size** | `integer` | ✅ | File size in bytes |
| **category** | `Enum<'objects' \| 'views' \| 'pages' \| 'flows' \| 'dashboards' \| 'permissions' \| …>` | optional | Metadata category this file belongs to |

### Nested Shape: `PackageArtifact.checksums`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **algorithm** | `Enum<'sha256' \| 'sha384' \| 'sha512'>` | optional (default: `"sha256"`) | Hash algorithm used for checksums |
| **files** | `Record<string, string>` | ✅ | File path to hash value mapping |

### Nested Shape: `PackageArtifact.signature`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **algorithm** | `Enum<'RSA-SHA256' \| 'RSA-SHA384' \| 'RSA-SHA512' \| 'ECDSA-SHA256'>` | optional (default: `"RSA-SHA256"`) | Signing algorithm used |
| **publicKeyRef** | `string` | ✅ | Public key reference (URL or fingerprint) for signature verification |
| **signature** | `string` | ✅ | Base64-encoded digital signature |
| **signedAt** | `string` | optional | ISO 8601 timestamp of when the artifact was signed |
| **signedBy** | `string` | optional | Identity of the signer (publisher ID or email) |


---

