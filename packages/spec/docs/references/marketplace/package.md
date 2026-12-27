# Package — Marketplace Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Package Identity Protocol

A **package** (also called a Solution in Power Platform, an Unlocked Package
in Salesforce, or an Application in ServiceNow) is the first-class unit of
distribution in ObjectStack. It groups related metadata — objects, views,
flows, translations, agents — into a named, versioned artifact.

Architecture:
- `sys_package`         — identity (one row per logical package)
- `sys_package_version` — immutable release snapshots (see [package-version.zod.ts](package-version.md))
- `sys_package_installation` — env ↔ version pairing; a cloud control-plane row,
  declared in the cloud repo since #16325 (it left `@objectstack/spec` with the
  `./cloud` subpath)

See `docs/adr/0003-package-as-first-class-citizen.md` for the full rationale.

> **Source:** `packages/spec/src/marketplace/package.zod.ts`

## TypeScript Usage

```typescript
import { CreatePackageRequestSchema, PackageSchema, PackageLocaleSchema, PackagePublisherSchema, PackageTranslationSchema, PackageTranslationsSchema, PackageVisibilitySchema, UpdatePackageRequestSchema } from '@objectstack/spec/marketplace';
import type { CreatePackageRequest, Package, PackageLocale, PackagePublisher, PackageTranslation, PackageTranslations, PackageVisibility, UpdatePackageRequest } from '@objectstack/spec/marketplace';

// Validate data
const result = CreatePackageRequestSchema.parse(data);
```

---

## CreatePackageRequest

Register a new package in the Control Plane

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifestId** | `string` | ✅ | Globally unique reverse-domain package identifier (e.g. com.acme.crm) |
| **namespace** | `string` | optional | Metadata namespace claimed by the package (mirrors manifest.namespace; e.g. "crm" → object names "crm_account") |
| **ownerOrgId** | `string` | ✅ | Owner organization ID |
| **displayName** | `string` | ✅ | Display name shown in App Studio and Marketplace |
| **description** | `string` | optional | Short package description |
| **visibility** | `Enum<'private' \| 'org' \| 'marketplace'>` | optional | Package visibility: private = owner org only; org = all envs in owner org; marketplace = public registry |
| **category** | `never` | optional | [REMOVED] `CreatePackageRequest.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| 'administration' \| 'project' \| 'legal' \| 'it' \| 'collaboration'>[]` | optional | Business functions the package serves: 1-3 distinct values, the first is primary |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| 'professional_services' \| 'financial_services' \| 'healthcare' \| 'education' \| 'public_sector' \| 'real_estate_construction'>[]` | optional | Industries the package is built for: up to 3 distinct values; absent means cross-industry |
| **solutionType** | `Enum<'app' \| 'template' \| 'connector'>` | optional | What a marketplace package is: a managed app, an unmanaged template, or a connector |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional | Package maturity: beta shows a badge on the listing; absent means stable |
| **tags** | `string[]` | optional |  |
| **iconUrl** | `string` | optional |  |
| **homepageUrl** | `string` | optional |  |
| **license** | `string` | optional |  |
| **publisher** | `Enum<'objectstack' \| 'partner' \| 'community' \| 'private'>` | optional | Package publisher provenance tier |
| **isStarter** | `boolean` | optional |  |
| **translations** | `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>` | optional | Locale-keyed overrides; missing keys fall back to base columns |
| **createdBy** | `string` | ✅ | User ID creating the package |

### Nested Shape: `CreatePackageRequest.translations[string]`

Per-locale overrides for a package listing

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Localized display name |
| **description** | `string` | optional | Localized short description |
| **readme** | `string` | optional | Localized long-form readme (markdown) |
| **tagline** | `string` | optional | Localized short tagline (marketplace listing only) |
| **screenshotCaptions** | `Record<string, string>` | optional | Per-index screenshot caption overrides |


---

## Package

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | UUID of the package (stable, never reused) |
| **manifestId** | `string` | ✅ | Globally unique reverse-domain package identifier (e.g. com.acme.crm) |
| **namespace** | `string` | optional | Metadata namespace claimed by the package (mirrors manifest.namespace; e.g. "crm" → object names "crm_account") |
| **ownerOrgId** | `string` | ✅ | Organization ID of the package owner/publisher |
| **displayName** | `string` | ✅ | Display name shown in App Studio and Marketplace |
| **description** | `string` | optional | Short package description |
| **readme** | `string` | optional | Long-form package documentation (markdown) |
| **visibility** | `Enum<'private' \| 'org' \| 'marketplace'>` | optional (default: `"org"`) | Package visibility: private = owner org only; org = all envs in owner org; marketplace = public registry |
| **category** | `never` | optional | [REMOVED] `Package.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| 'administration' \| 'project' \| 'legal' \| 'it' \| 'collaboration'>[]` | optional | Business functions the package serves: 1-3 distinct values, the first is primary |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| 'professional_services' \| 'financial_services' \| 'healthcare' \| 'education' \| 'public_sector' \| 'real_estate_construction'>[]` | optional | Industries the package is built for: up to 3 distinct values; absent means cross-industry |
| **solutionType** | `Enum<'app' \| 'template' \| 'connector'>` | optional (default: `"app"`) | What a marketplace package is: a managed app, an unmanaged template, or a connector |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional (default: `"stable"`) | Package maturity: beta shows a badge on the listing; absent means stable |
| **tags** | `string[]` | optional | Search and filter tags |
| **iconUrl** | `string` | optional | Package icon URL |
| **homepageUrl** | `string` | optional | Package homepage URL |
| **license** | `string` | optional | SPDX license identifier (e.g. MIT, Apache-2.0) |
| **publisher** | `Enum<'objectstack' \| 'partner' \| 'community' \| 'private'>` | optional (default: `"private"`) | Package publisher provenance tier |
| **isStarter** | `boolean` | optional (default: `false`) | If true, surfaces in the Create Project blueprint picker as a starter template |
| **translations** | `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>` | optional | Locale-keyed overrides for display_name / description / readme |
| **createdAt** | `string` | ✅ | Creation timestamp (ISO-8601) |
| **updatedAt** | `string` | ✅ | Last update timestamp (ISO-8601) |
| **createdBy** | `string` | ✅ | User ID that created the package |

### Nested Shape: `Package.translations[string]`

Per-locale overrides for a package listing

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Localized display name |
| **description** | `string` | optional | Localized short description |
| **readme** | `string` | optional | Localized long-form readme (markdown) |
| **tagline** | `string` | optional | Localized short tagline (marketplace listing only) |
| **screenshotCaptions** | `Record<string, string>` | optional | Per-index screenshot caption overrides |


---

## PackageLocale

Locale tag: a language (en, zh), a language and region (en-US, zh-CN), or one of: zh-Hans, zh-Hant

**Type:** `string`


---

## PackagePublisher

Package publisher provenance tier

### Allowed Values

* `objectstack`
* `partner`
* `community`
* `private`


---

## PackageTranslation

Per-locale overrides for a package listing

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Localized display name |
| **description** | `string` | optional | Localized short description |
| **readme** | `string` | optional | Localized long-form readme (markdown) |
| **tagline** | `string` | optional | Localized short tagline (marketplace listing only) |
| **screenshotCaptions** | `Record<string, string>` | optional | Per-index screenshot caption overrides |


---

## PackageTranslations

Locale-keyed overrides; missing keys fall back to base columns

**Type:** `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>`


---

## PackageVisibility

Package visibility: private = owner org only; org = all envs in owner org; marketplace = public registry

### Allowed Values

* `private`
* `org`
* `marketplace`


---

## UpdatePackageRequest

Update mutable package metadata

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Display name shown in App Studio and Marketplace |
| **description** | `string` | optional | Short package description |
| **readme** | `string` | optional | Long-form package documentation (markdown) |
| **visibility** | `Enum<'private' \| 'org' \| 'marketplace'>` | optional | Package visibility: private = owner org only; org = all envs in owner org; marketplace = public registry |
| **category** | `never` | optional | [REMOVED] `UpdatePackageRequest.category` was removed in @objectstack/spec 18 (ADR-0087) — one category had to say both who a package is for and what it is, and the platform and the cloud catalog spelled it from lists that disagreed. Delete the key. Declare `businessFunctions` (1-3 business functions, the primary one first), optionally `industries` (up to 3; absent means cross-industry) and `solutionType` (`app`, `template` or `connector`; absent means `app`). `LEGACY_CATEGORY_MAPPING` in @objectstack/spec/marketplace gives the facets for every old category value. |
| **businessFunctions** | `Enum<'sales' \| 'marketing' \| 'customer_service' \| 'finance' \| 'hr' \| 'supply_chain' \| 'administration' \| 'project' \| 'legal' \| 'it' \| 'collaboration'>[]` | optional | Business functions the package serves: 1-3 distinct values, the first is primary |
| **industries** | `Enum<'manufacturing' \| 'trade_distribution' \| 'retail' \| 'logistics' \| 'professional_services' \| 'financial_services' \| 'healthcare' \| 'education' \| 'public_sector' \| 'real_estate_construction'>[]` | optional | Industries the package is built for: up to 3 distinct values; absent means cross-industry |
| **solutionType** | `Enum<'app' \| 'template' \| 'connector'>` | optional | What a marketplace package is: a managed app, an unmanaged template, or a connector |
| **maturity** | `Enum<'beta' \| 'stable'>` | optional | Package maturity: beta shows a badge on the listing; absent means stable |
| **tags** | `string[]` | optional |  |
| **iconUrl** | `string` | optional |  |
| **homepageUrl** | `string` | optional |  |
| **license** | `string` | optional |  |
| **publisher** | `Enum<'objectstack' \| 'partner' \| 'community' \| 'private'>` | optional | Package publisher provenance tier |
| **isStarter** | `boolean` | optional |  |
| **translations** | `Record<string, { displayName?: string; description?: string; readme?: string; tagline?: string; … }>` | optional | Locale-keyed overrides; missing keys fall back to base columns |

### Nested Shape: `UpdatePackageRequest.translations[string]`

Per-locale overrides for a package listing

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **displayName** | `string` | optional | Localized display name |
| **description** | `string` | optional | Localized short description |
| **readme** | `string` | optional | Localized long-form readme (markdown) |
| **tagline** | `string` | optional | Localized short tagline (marketplace listing only) |
| **screenshotCaptions** | `Record<string, string>` | optional | Per-index screenshot caption overrides |


---

