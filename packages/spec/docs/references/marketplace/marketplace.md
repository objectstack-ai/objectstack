# Marketplace — Marketplace Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Marketplace Protocol

Defines the core schemas for the plugin marketplace ecosystem, covering:
- **Developer Side**: Package publishing, submission, and version releases
- **Platform Side**: Marketplace listing, review, approval, and discovery

This protocol defines the contract between plugin developers, the marketplace
platform, and customers who install plugins.

### Architecture Alignment
- **Salesforce AppExchange**: Security review, managed packages, listing profiles
- **VS Code Marketplace**: Extension publishing, ratings, verified publishers
- **npm Registry**: Package publishing, versioning, scoped packages
- **Shopify App Store**: App review process, billing integration, merchant installs

### Developer Publishing Flow
```
1. Develop   → Build the project locally using ObjectStack CLI
2. Validate  → Run `os validate` (schema + security checks)
3. Build     → Run `os build` (compile to dist/objectstack.json)
4. Submit    → Run `os projects bind <id> --artifact dist/objectstack.json`
5. Review    → Platform conducts automated + manual review
6. Publish   → Approved listing goes live on marketplace
```

### What a published package declares
Exactly one anchor-safe default permission set (ADR-0090 D5): `isDefault: true`,
and `describeAnchorForbiddenBits(set, 'everyone')` from `@objectstack/spec/security`
returns `null`. That set is the one mechanism by which default access reaches the
members an organization invites; a package that declares none reaches no invited
member until an admin assigns a set to each person. Lint rule
`security-anchor-high-privilege` refuses an `isDefault` set that is not anchor-safe;
no gate refuses a package that declares none, or more than one. An anchor-safe set
may let a member delete the records they own (`allowDeleteOwn`, with
`allowRestoreOwnDeleted` for the restore); it never carries `allowDelete`.

### Platform Management Flow
```
1. Receive   → Accept submissions from verified publishers
2. Scan      → Automated security scan and compatibility check
3. Review    → Human review for quality and policy compliance
4. Catalog   → Index in marketplace search catalog
5. Monitor   → Track installs, ratings, issues, and enforce SLAs
```

> **Source:** `packages/spec/src/marketplace/marketplace.zod.ts`

## TypeScript Usage

```typescript
import { ArtifactDownloadResponseSchema, ArtifactReferenceSchema, ListingStatusSchema, MarketplaceInstallRequestSchema, MarketplaceInstallResponseSchema, MarketplaceListingSchema, MarketplaceSearchRequestSchema, MarketplaceSearchResponseSchema, PackageSubmissionSchema, PricingModelSchema, PublisherSchema, PublisherVerificationSchema } from '@objectstack/spec/marketplace';
import type { ArtifactDownloadResponse, ArtifactReference, ListingStatus, MarketplaceInstallRequest, MarketplaceInstallResponse, MarketplaceListing, MarketplaceSearchRequest, MarketplaceSearchResponse, PackageSubmission, PricingModel, Publisher, PublisherVerification } from '@objectstack/spec/marketplace';

// Validate data
const result = ArtifactDownloadResponseSchema.parse(data);
```

---

## ArtifactDownloadResponse

Artifact download response with integrity metadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **downloadUrl** | `string` | ✅ | Artifact download URL (may be pre-signed) |
| **sha256** | `string` | ✅ | SHA256 checksum for verification |
| **size** | `integer` | ✅ | Artifact size in bytes |
| **format** | `Enum<'tgz' \| 'zip'>` | ✅ | Artifact format |
| **expiresAt** | `string` | optional | URL expiration timestamp for pre-signed URLs |


---

## ArtifactReference

Reference to a downloadable package artifact

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Artifact download URL |
| **sha256** | `string` | ✅ | SHA256 checksum |
| **size** | `integer` | ✅ | Artifact size in bytes |
| **format** | `Enum<'tgz' \| 'zip'>` | optional (default: `"tgz"`) | Artifact format |
| **uploadedAt** | `string` | ✅ | Upload timestamp |


---

## ListingStatus

Marketplace listing status

### Allowed Values

* `draft`
* `submitted`
* `in-review`
* `approved`
* `published`
* `rejected`
* `suspended`
* `deprecated`
* `unlisted`


---

## MarketplaceInstallRequest

Install from marketplace request

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **listingId** | `string` | ✅ | Marketplace listing ID |
| **version** | `string` | optional | Version to install |
| **licenseKey** | `string` | optional | License key for paid packages |
| **settings** | `Record<string, any>` | optional | User-provided settings at install time |
| **enableOnInstall** | `boolean` | optional | Whether to enable immediately after install — the marketplace channel's own install option, not the platform install-door key (api/PackageInstallRequest); `true` asks the channel to enable, `false` not to, and ABSENT leaves the package's current lifecycle state alone |
| **artifactRef** | `{ url: string; sha256: string; size: integer; format?: Enum<'tgz' \| 'zip'>; … }` | optional | Artifact reference for direct installation |
| **tenantId** | `string` | optional | Tenant identifier |

### Nested Shape: `MarketplaceInstallRequest.artifactRef`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **url** | `string` | ✅ | Artifact download URL |
| **sha256** | `string` | ✅ | SHA256 checksum |
| **size** | `integer` | ✅ | Artifact size in bytes |
| **format** | `Enum<'tgz' \| 'zip'>` | optional (default: `"tgz"`) | Artifact format |
| **uploadedAt** | `string` | ✅ | Upload timestamp |


---

## MarketplaceInstallResponse

Install from marketplace response

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **success** | `boolean` | ✅ | Whether installation succeeded |
| **packageId** | `string` | optional | Installed package identifier |
| **version** | `string` | optional | Installed version |
| **message** | `string` | optional | Installation status message |


---

## MarketplaceListing

Public-facing package listing on the marketplace

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Listing ID (matches package manifest ID) |
| **packageId** | `string` | ✅ | Package identifier |
| **packageType** | `Enum<'app'>` | optional (default: `"app"`) | Consumer-installable package type (ADR-0019: only `app` is listable) |
| **publisherId** | `string` | ✅ | Publisher ID |
| **status** | `Enum<'draft' \| 'submitted' \| 'in-review' \| 'approved' \| 'published' \| 'rejected' \| 'suspended' \| 'deprecated' \| 'unlisted'>` | optional (default: `"draft"`) | Publication state: draft, published, under-review, suspended, deprecated, or unlisted |
| **name** | `string` | ✅ | Display name |
| **tagline** | `string` | optional | Short tagline (max 120 chars) |
| **description** | `string` | optional | Full description (Markdown) |
| **category** | `never` | optional | [REMOVED] `MarketplaceListing.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| 'administration' \| 'project' \| 'legal' \| 'it' \| 'collaboration'>[]` | ✅ | Business functions the package serves: 1-3 distinct values, the first is primary |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| 'professional_services' \| 'financial_services' \| 'healthcare' \| 'education' \| 'public_sector' \| 'real_estate_construction'>[]` | optional | Industries the package is built for: up to 3 distinct values; absent means cross-industry |
| **solutionType** | `Enum<'app' \| 'template' \| 'connector'>` | optional (default: `"app"`) | What a marketplace package is: a managed app, an unmanaged template, or a connector |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional (default: `"stable"`) | Package maturity: beta shows a badge on the listing; absent means stable |
| **tags** | `string[]` | optional | Search tags |
| **iconUrl** | `string` | optional | Package icon URL |
| **screenshots** | `{ url: string; caption?: string }[]` | optional | Screenshots |
| **documentationUrl** | `string` | optional | Documentation URL |
| **supportUrl** | `string` | optional | Support URL |
| **repositoryUrl** | `string` | optional | Source repository URL |
| **pricing** | `Enum<'free' \| 'freemium' \| 'paid' \| 'subscription' \| 'usage-based' \| 'contact-sales'>` | optional (default: `"free"`) | Pricing model |
| **priceInCents** | `integer` | optional | Price in cents (e.g. 999 = $9.99) |
| **latestVersion** | `string` | ✅ | Latest published version |
| **minPlatformVersion** | `string` | optional | Minimum ObjectStack platform version |
| **versions** | `{ version: string; releaseDate: string; releaseNotes?: string; minPlatformVersion?: string; … }[]` | optional | Published versions |
| **stats** | `{ totalInstalls?: integer; activeInstalls?: integer; averageRating?: number; totalRatings?: integer; … }` | optional | Aggregate marketplace statistics |
| **publishedAt** | `string` | optional | First published timestamp |
| **updatedAt** | `string` | optional | Last updated timestamp |
| **translations** | `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>` | optional | Locale-keyed overrides for name / tagline / description / screenshot captions |

### Nested Shape: `MarketplaceListing.versions[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **version** | `string` | ✅ | Version string |
| **releaseDate** | `string` | ✅ | Release date |
| **releaseNotes** | `string` | optional | Release notes |
| **minPlatformVersion** | `string` | optional | Minimum platform version |
| **deprecated** | `boolean` | optional (default: `false`) | Whether this version is deprecated |
| **artifact** | `{ url: string; sha256: string; size: integer; format?: Enum<'tgz' \| 'zip'>; … }` | optional | Downloadable artifact for this version |

### Nested Shape: `MarketplaceListing.stats`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **totalInstalls** | `integer` | optional (default: `0`) | Total installs |
| **activeInstalls** | `integer` | optional (default: `0`) | Active installs |
| **averageRating** | `number` | optional | Average user rating (0-5) |
| **totalRatings** | `integer` | optional (default: `0`) | Total ratings count |
| **totalReviews** | `integer` | optional (default: `0`) | Total reviews count |

### Nested Shape: `MarketplaceListing.translations[string]`

Per-locale overrides for a package listing

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Localized display name |
| **description** | `string` | optional | Localized short description |
| **readme** | `string` | optional | Localized long-form readme (markdown) |
| **tagline** | `string` | optional | Localized short tagline (marketplace listing only) |
| **screenshotCaptions** | `Record<string, string>` | optional | Per-index screenshot caption overrides |


---

## MarketplaceSearchRequest

Marketplace search request

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **query** | `string` | optional | Full-text search query |
| **category** | `never` | optional | [REMOVED] `MarketplaceSearchRequest.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| 'administration' \| 'project' \| 'legal' \| 'it' \| 'collaboration'>[]` | optional | Filter: any of these business functions |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| 'professional_services' \| 'financial_services' \| 'healthcare' \| 'education' \| 'public_sector' \| 'real_estate_construction'>[]` | optional | Filter: any of these industries |
| **solutionTypes** | `Enum<'app' \| 'template' \| 'connector'>[]` | optional | Filter: any of these solution types |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional | Filter by maturity |
| **tags** | `string[]` | optional | Filter by tags |
| **pricing** | `Enum<'free' \| 'freemium' \| 'paid' \| 'subscription' \| 'usage-based' \| 'contact-sales'>` | optional | Filter by pricing model |
| **publisherVerification** | `Enum<'unverified' \| 'pending' \| 'verified' \| 'trusted' \| 'partner'>` | optional | Filter by publisher verification level |
| **sortBy** | `Enum<'relevance' \| 'popularity' \| 'rating' \| 'newest' \| 'updated' \| 'name'>` | optional (default: `"relevance"`) | Sort field |
| **sortDirection** | `Enum<'asc' \| 'desc'>` | optional (default: `"desc"`) | Sort direction |
| **page** | `integer` | optional (default: `1`) | Page number |
| **pageSize** | `integer` | optional (default: `20`) | Items per page |
| **platformVersion** | `string` | optional | Filter by platform version compatibility |


---

## MarketplaceSearchResponse

Marketplace search response

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **items** | `{ id: string; packageId: string; packageType?: Enum<'app'>; publisherId: string; … }[]` | ✅ | Search result listings |
| **total** | `integer` | ✅ | Total matching results |
| **page** | `integer` | ✅ | Current page number |
| **pageSize** | `integer` | ✅ | Items per page |
| **facets** | `{ businessFunctions?: object[]; industries?: object[]; solutionTypes?: object[]; pricing?: object[] }` | optional | Aggregation facets for refining search |

### Nested Shape: `MarketplaceSearchResponse.items[number]`

Public-facing package listing on the marketplace

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Listing ID (matches package manifest ID) |
| **packageId** | `string` | ✅ | Package identifier |
| **packageType** | `Enum<'app'>` | optional (default: `"app"`) | Consumer-installable package type (ADR-0019: only `app` is listable) |
| **publisherId** | `string` | ✅ | Publisher ID |
| **status** | `Enum<'draft' \| 'submitted' \| 'in-review' \| 'approved' \| 'published' \| 'rejected' \| …>` | optional (default: `"draft"`) | Publication state: draft, published, under-review, suspended, deprecated, or unlisted |
| **name** | `string` | ✅ | Display name |
| **tagline** | `string` | optional | Short tagline (max 120 chars) |
| **description** | `string` | optional | Full description (Markdown) |
| **category** | `never` | optional | [REMOVED] `MarketplaceListing.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| …>[]` | ✅ | Business functions the package serves: 1-3 distinct values, the first is primary |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| …>[]` | optional | Industries the package is built for: up to 3 distinct values; absent means cross-industry |
| **solutionType** | `Enum<'app' \| 'template' \| 'connector'>` | optional (default: `"app"`) | What a marketplace package is: a managed app, an unmanaged template, or a connector |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional (default: `"stable"`) | Package maturity: beta shows a badge on the listing; absent means stable |
| **tags** | `string[]` | optional | Search tags |
| **iconUrl** | `string` | optional | Package icon URL |
| **screenshots** | `{ url: string; caption?: string }[]` | optional | Screenshots |
| **documentationUrl** | `string` | optional | Documentation URL |
| **supportUrl** | `string` | optional | Support URL |
| **repositoryUrl** | `string` | optional | Source repository URL |
| **pricing** | `Enum<'free' \| 'freemium' \| 'paid' \| 'subscription' \| 'usage-based' \| 'contact-sales'>` | optional (default: `"free"`) | Pricing model |
| **priceInCents** | `integer` | optional | Price in cents (e.g. 999 = $9.99) |
| **latestVersion** | `string` | ✅ | Latest published version |
| **minPlatformVersion** | `string` | optional | Minimum ObjectStack platform version |
| **versions** | `{ version: string; releaseDate: string; releaseNotes?: string; minPlatformVersion?: string; … }[]` | optional | Published versions |
| **stats** | `{ totalInstalls?: integer; activeInstalls?: integer; averageRating?: number; totalRatings?: integer; … }` | optional | Aggregate marketplace statistics |
| **publishedAt** | `string` | optional | First published timestamp |
| **updatedAt** | `string` | optional | Last updated timestamp |
| **translations** | `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>` | optional | Locale-keyed overrides for name / tagline / description / screenshot captions |

### Nested Shape: `MarketplaceSearchResponse.facets`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **categories** | `never` | optional | [REMOVED] `MarketplaceSearchResponse.facets.categories` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `{ value: Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| …>; count: integer }[]` | optional |  |
| **industries** | `{ value: Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| …>; count: integer }[]` | optional |  |
| **solutionTypes** | `{ value: Enum<'app' \| 'template' \| 'connector'>; count: integer }[]` | optional |  |
| **pricing** | `{ model: Enum<'free' \| 'freemium' \| 'paid' \| 'subscription' \| 'usage-based' \| 'contact-sales'>; count: integer }[]` | optional |  |


---

## PackageSubmission

Developer submission of a package version for review

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Submission ID |
| **packageId** | `string` | ✅ | Package identifier |
| **version** | `string` | ✅ | Version being submitted |
| **publisherId** | `string` | ✅ | Publisher submitting |
| **status** | `Enum<'pending' \| 'scanning' \| 'in-review' \| 'changes-requested' \| 'approved' \| 'rejected'>` | optional (default: `"pending"`) | Review status |
| **artifactUrl** | `string` | ✅ | Package artifact URL for review |
| **releaseNotes** | `string` | optional | Release notes for this version |
| **isNewListing** | `boolean` | optional (default: `false`) | Whether this is a new listing submission |
| **scanResults** | `{ passed: boolean; securityScore?: number; compatibilityCheck?: boolean; issues?: object[] }` | optional | Automated scan results |
| **reviewerNotes** | `string` | optional | Notes from the platform reviewer |
| **submittedAt** | `string` | optional | Submission timestamp |
| **reviewedAt** | `string` | optional | Review completion timestamp |


---

## PricingModel

Package pricing model

### Allowed Values

* `free`
* `freemium`
* `paid`
* `subscription`
* `usage-based`
* `contact-sales`


---

## Publisher

Developer or organization that publishes packages

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | Publisher ID |
| **name** | `string` | ✅ | Publisher display name |
| **type** | `Enum<'individual' \| 'organization'>` | ✅ | Publisher type |
| **verification** | `Enum<'unverified' \| 'pending' \| 'verified' \| 'trusted' \| 'partner'>` | optional (default: `"unverified"`) | Publisher verification status |
| **email** | `string` | optional | Contact email |
| **website** | `string` | optional | Publisher website |
| **logoUrl** | `string` | optional | Publisher logo URL |
| **description** | `string` | optional | Publisher description |
| **registeredAt** | `string` | optional | Publisher registration timestamp |


---

## PublisherVerification

Publisher verification status

### Allowed Values

* `unverified`
* `pending`
* `verified`
* `trusted`
* `partner`


---

