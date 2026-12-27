// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * Package Identity Protocol
 *
 * A **package** (also called a Solution in Power Platform, an Unlocked Package
 * in Salesforce, or an Application in ServiceNow) is the first-class unit of
 * distribution in ObjectStack. It groups related metadata — objects, views,
 * flows, translations, agents — into a named, versioned artifact.
 *
 * Architecture:
 * - `sys_package`         — identity (one row per logical package)
 * - `sys_package_version` — immutable release snapshots (see package-version.zod.ts)
 * - `sys_package_installation` — env ↔ version pairing; a cloud control-plane row,
 *   declared in the cloud repo since #16325 (it left `@objectstack/spec` with the
 *   `./cloud` subpath)
 *
 * See `docs/adr/0003-package-as-first-class-citizen.md` for the full rationale.
 */

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/**
 * Package visibility — controls who can discover and install the package.
 */
import { lazySchema } from '../shared/lazy-schema';
// The reverse-domain rule is declared ONCE, on the authoring surface that owns
// it (`ManifestSchema.id`), and referenced here. This registry field and that
// authoring key name the same identity; two independent copies of the pattern
// are what let them drift apart in the first place.
import { MANIFEST_ID_PATTERN, manifestIdRefusal } from '../kernel/manifest.zod';
import { retiredKey } from '../shared/retired-key';
import { PLATFORM_LOCALE_TAGS } from '../system/platform-locales';
import {
  MarketplaceBusinessFunctionsSchema,
  MarketplaceIndustriesSchema,
  MarketplaceSolutionTypeSchema,
  PackageMaturitySchema,
  retiredCategoryGuidance,
} from './taxonomy.zod';
export const PackageVisibilitySchema = lazySchema(() => z
  .enum(['private', 'org', 'marketplace'])
  .describe(
    'Package visibility: private = owner org only; org = all envs in owner org; marketplace = public registry'
  ));

export type PackageVisibility = z.input<typeof PackageVisibilitySchema>;

// `PackageCategorySchema` (an open `category` string) was RETIRED with the
// listing's closed `MarketplaceCategorySchema`: the marketplace taxonomy is the
// facets in `./taxonomy.zod.ts`, and every `category` key below is a
// `retiredKey()` tombstone whose refusal names them (ADR-0087).

/**
 * Provenance tier of a package publisher.
 * Used by Studio/Console UI to display trust badges and by the Marketplace
 * to gate listing privileges.
 *
 * - `objectstack` — first-party, maintained by the ObjectStack core team
 * - `partner`     — verified third-party (signed publisher agreement)
 * - `community`   — public open submission, unverified
 * - `private`     — internal to the owner organization
 */
export const PackagePublisherSchema = lazySchema(() => z
  .enum(['objectstack', 'partner', 'community', 'private'])
  .describe('Package publisher provenance tier'));

export type PackagePublisher = z.input<typeof PackagePublisherSchema>;

// ---------------------------------------------------------------------------
// Per-locale translations for package listings
// ---------------------------------------------------------------------------

/**
 * The platform table's tags that carry a script (`zh-Hans`, `zh-Hant`): the
 * ones the language / language-region form does not spell. Read off the table,
 * so a language added there is a legal listing key without an edit here.
 */
const scriptTags = (): string[] =>
  PLATFORM_LOCALE_TAGS.filter((tag) => !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(tag));

/**
 * The locale a listing translation is written in. Three forms are accepted:
 *
 * - a language: `en`, `zh`, `ja`
 * - a language and a two-letter region: `en-US`, `zh-CN`, `zh-TW`
 * - a tag of the platform locale table that carries a script: `zh-Hans`,
 *   `zh-Hant`
 *
 * So every tag of the platform locale table is accepted. A script is accepted
 * only as the table spells it: `zh-Latn`, `en-Hans` and `zh-Hant-TW` are
 * refused.
 *
 * Used as the key in {@link PackageTranslationsSchema}. Which key serves a
 * requested locale is `resolvePackageL10nField`'s answer (`./package-l10n.ts`).
 */
export const PackageLocaleSchema = lazySchema(() => z
  .string()
  .regex(
    new RegExp(`^(?:${['[a-z]{2,3}(-[A-Z]{2})?', ...scriptTags()].join('|')})$`),
    `must be a language (en, zh), a language and region (en-US, zh-CN), or one of: ${scriptTags().join(', ')}`,
  )
  .describe(`Locale tag: a language (en, zh), a language and region (en-US, zh-CN), or one of: ${scriptTags().join(', ')}`));

export type PackageLocale = z.input<typeof PackageLocaleSchema>;

/**
 * Per-locale overrides for a package's display metadata.
 *
 * Any field omitted falls back to the base column on {@link PackageSchema}
 * (or {@link MarketplaceListingSchema}). Publishers are encouraged to ship
 * at least the `en` base copy in the base columns and add additional
 * locales here; the resolver always prefers the requested locale before
 * falling back.
 *
 * `screenshotCaptions` is keyed by **screenshot array index as a string**
 * (`"0"`, `"1"`, …) so it survives JSON round-trips without coupling to a
 * separate id.
 */
export const PackageTranslationSchema = lazySchema(() => z.object({
  /** Localized display name (overrides {@link PackageSchema}.displayName) */
  displayName: z.string().min(1).max(128).optional()
    .describe('Localized display name'),

  /** Localized short description (overrides PackageSchema.description) */
  description: z.string().max(512).optional()
    .describe('Localized short description'),

  /** Localized long-form README markdown (overrides PackageSchema.readme) */
  readme: z.string().optional()
    .describe('Localized long-form readme (markdown)'),

  /**
   * Localized tagline. Only meaningful on MarketplaceListing; safe to omit
   * on raw PackageSchema. Mirrors {@link MarketplaceListingSchema}.tagline.
   */
  tagline: z.string().max(120).optional()
    .describe('Localized short tagline (marketplace listing only)'),

  /**
   * Localized screenshot captions, keyed by screenshot array index as a
   * string (e.g. `{ "0": "Dashboard", "1": "Inbox" }`). Captures the same
   * data as {@link MarketplaceListingSchema}.screenshots[].caption but
   * keeps it locale-keyed without forcing publishers to duplicate the
   * full screenshots array per locale.
   */
  screenshotCaptions: z.record(z.string(), z.string()).optional()
    .describe('Per-index screenshot caption overrides'),
}).describe('Per-locale overrides for a package listing'));

export type PackageTranslation = z.input<typeof PackageTranslationSchema>;

/**
 * Locale-keyed translation map.
 *
 * `{ "zh": { displayName: "客户管理", ... }, "ja": { ... } }`
 *
 * Resolution order for a requested locale `req`:
 *   1. exact match (e.g. `zh-CN`)
 *   2. a key that means the same platform language (`zh-TW` reads `zh-Hant`)
 *   3. language-only fallback (e.g. `zh`), then the language's other keys
 *   4. caller-supplied `fallbackLocale` (default `en`)
 *   5. the base column on the parent schema
 */
export const PackageTranslationsSchema = lazySchema(() => z
  .record(PackageLocaleSchema, PackageTranslationSchema)
  .describe('Locale-keyed overrides; missing keys fall back to base columns'));

export type PackageTranslations = z.input<typeof PackageTranslationsSchema>;

// ---------------------------------------------------------------------------
// sys_package — Package identity
// ---------------------------------------------------------------------------

/**
 * One row per logical package in the Control Plane.
 *
 * The package itself carries only identity and publishing metadata.
 * Actual content (objects, views, flows…) lives in {@link PackageVersion}.
 *
 * Addressable by `manifest_id` (globally unique reverse-domain string).
 */
export const PackageSchema = lazySchema(() => z.object({
  /** UUID of the package (stable, never reused). */
  id: z.string().uuid().describe('UUID of the package (stable, never reused)'),

  /**
   * Globally unique reverse-domain identifier (e.g. `com.acme.crm`).
   * Immutable once set — renaming a package requires creating a new package.
   */
  manifestId: z
    .string()
    .regex(MANIFEST_ID_PATTERN, { error: (iss) => manifestIdRefusal('manifestId', iss.input) })
    .describe('Globally unique reverse-domain package identifier (e.g. com.acme.crm)'),

  /**
   * Metadata namespace the artifact installs under — the mandatory prefix of
   * every object name it ships (`crm` → `crm_account`). Mirrors
   * `manifest.namespace` (`packages/spec/src/kernel/manifest.zod.ts`) and is
   * carried here so the namespace leaves the artifact at publish time.
   *
   * ADR-0048 addendum §A.2 (Phase A1): the publish-time namespace exclusivity
   * gate is keyed on the **bare namespace** (D1) and can check nothing unless
   * the namespace travels on the publish payload. This field is that input.
   *
   * **Optional, deliberately.** `manifest.namespace` is itself optional today,
   * and §A.2's algorithm opens with `if (namespace is absent) -> allow`. A
   * package that declares no namespace makes no reservation and is not gated.
   *
   * The value is written from the compiled artifact's manifest by
   * `objectstack package publish` — it is never authored separately, because a
   * reservation is only meaningful if it names the prefix the package really
   * ships.
   */
  namespace: z
    .string()
    // Kept byte-identical to `ManifestSchema.shape.namespace`'s pattern and
    // refusal sentence; the two are pinned against each other by
    // `package-namespace.test.ts` so the publish payload and the manifest
    // cannot drift into disagreeing about what a namespace is, or into
    // prescribing it differently (addendum §A.7 "two gates, one vocabulary").
    .regex(/^[a-z][a-z0-9_]{1,19}$/, 'Namespace must be 2-20 chars, start with a lowercase letter, and contain only lowercase letters, digits and underscores')
    .optional()
    .describe('Metadata namespace claimed by the package (mirrors manifest.namespace; e.g. "crm" → object names "crm_account")'),

  /** Organization that owns and publishes this package. */
  ownerOrgId: z.string().describe('Organization ID of the package owner/publisher'),

  /** Human-readable name shown in Studio and Marketplace. */
  displayName: z.string().min(1).max(128).describe('Display name shown in App Studio and Marketplace'),

  /** Short description shown in search results and install dialogs. */
  description: z.string().max(512).optional().describe('Short package description'),

  /** Long-form documentation (markdown). */
  readme: z.string().optional().describe('Long-form package documentation (markdown)'),

  /**
   * Package visibility.
   * - `private`     — only the owner org can see and install it
   * - `org`         — all environments within the owner org
   * - `marketplace` — publicly discoverable in the ObjectStack Marketplace
   *
   * Defaults to `org`, the create-time default ruled for ADR-0006 v4 open
   * question 2: a package published from one environment is installable in
   * the owner organization's other environments. It is also what the cloud
   * control plane gives a new package whose create request omits the key —
   * `CreatePackageRequestSchema.visibility` stays optional, and neither
   * `os package publish` nor `os plugin publish` sends it unless
   * `--visibility` is passed — so the declared default and the runtime agree.
   */
  visibility: PackageVisibilitySchema.default('org'),

  /**
   * REMOVED — the single marketplace category. It had to say both who the
   * package is for and what it is, and the platform and the cloud catalog
   * kept lists that disagreed. Replaced by {@link businessFunctions},
   * {@link industries} and {@link solutionType} (the maintainer's taxonomy
   * ruling, recorded on the card that retired it). Tombstoned rather than
   * deleted: this object is not strict, so a bare deletion would strip the
   * key silently. No D2 conversion — a package row is not a stack collection
   * member; the cloud catalog migrates its stored rows once, reading
   * `LEGACY_CATEGORY_MAPPING`. The D3 record is `marketplace-category-retired`.
   */
  category: retiredKey(retiredCategoryGuidance('Package.category')),

  /**
   * Business functions the package serves — 1 to 3, the primary one first
   * (see `./taxonomy.zod.ts`). Optional here; the marketplace requires it at
   * submission.
   */
  businessFunctions: MarketplaceBusinessFunctionsSchema.optional(),

  /** Industries the package is built for — up to 3; absent means cross-industry. */
  industries: MarketplaceIndustriesSchema.optional(),

  /**
   * What the package is: `app` (managed), `template` (unmanaged, the
   * customer's to change) or `connector`. Cross-checked at publish against
   * the built package (`explainSolutionTypeContradiction`).
   */
  solutionType: MarketplaceSolutionTypeSchema.default('app'),

  /** `beta` shows a badge on the listing; a separate flag, never a facet. */
  maturity: PackageMaturitySchema.default('stable'),

  /** Additional tags for search and filtering (e.g. ["salesforce", "sync", "crm"]). */
  tags: z.array(z.string()).optional().describe('Search and filter tags'),

  /** URL to the package icon image. */
  iconUrl: z.string().url().optional().describe('Package icon URL'),

  /** URL to the package homepage or documentation site. */
  homepageUrl: z.string().url().optional().describe('Package homepage URL'),

  /** SPDX license identifier (e.g. "MIT", "Apache-2.0"). */
  license: z.string().optional().describe('SPDX license identifier (e.g. MIT, Apache-2.0)'),

  /**
   * Publisher provenance tier — surfaced as a trust badge in the Marketplace
   * and Studio. Defaults to `private` for org-scoped packages; the
   * `os package publish` command sets it explicitly when promoting first-party
   * or partner content.
   */
  publisher: PackagePublisherSchema.default('private'),

  /**
   * If true, this package is offered as a starting blueprint when creating a
   * new project (the "Choose a template" picker in Console). Starters are
   * regular packages — there is no separate `template` concept. CI promotes
   * `examples/app-*` packages by setting this flag during publish.
   */
  isStarter: z.boolean().default(false).describe(
    'If true, surfaces in the Create Project blueprint picker as a starter template'
  ),

  /**
   * Locale-keyed overrides for {@link displayName}, {@link description},
   * and {@link readme}. Missing locales / fields fall back to the base
   * columns. See {@link PackageTranslationsSchema}.
   */
  translations: PackageTranslationsSchema.optional()
    .describe('Locale-keyed overrides for display_name / description / readme'),

  /** Creation timestamp (ISO-8601). */
  createdAt: z.string().datetime().describe('Creation timestamp (ISO-8601)'),

  /** Last update timestamp (ISO-8601). */
  updatedAt: z.string().datetime().describe('Last update timestamp (ISO-8601)'),

  /** User ID that created the package entry. */
  createdBy: z.string().describe('User ID that created the package'),
}));

export type Package = z.input<typeof PackageSchema>;
/** Post-parse shape of {@link Package} — defaults applied, transforms run (ADR-0122). */
export type PackageParsed = z.infer<typeof PackageSchema>;

// ---------------------------------------------------------------------------
// Request / Response
// ---------------------------------------------------------------------------

/**
 * Request to register a new package in the Control Plane.
 */
export const CreatePackageRequestSchema = lazySchema(() => z.object({
  manifestId: PackageSchema.shape.manifestId,
  // ADR-0048 addendum §A.2 Phase A1 — the namespace travels with the publish
  // payload, or the publish-time exclusivity gate (A2) has nothing to check.
  // Optional, matching `manifest.namespace` and the algorithm's first line
  // (`if (namespace is absent) -> allow`). Sent by `objectstack package
  // publish`, read off the compiled artifact's manifest.
  namespace: PackageSchema.shape.namespace,
  ownerOrgId: z.string().describe('Owner organization ID'),
  displayName: PackageSchema.shape.displayName,
  description: PackageSchema.shape.description,
  visibility: PackageVisibilitySchema.optional(),
  // Retired with `PackageSchema.category` — see that tombstone.
  category: retiredKey(retiredCategoryGuidance('CreatePackageRequest.category')),
  // The taxonomy facets and the maturity flag. No `.default()` on a request:
  // an absent key is "not stated", and the control plane applies the row's
  // default to a new package (the `visibility` lesson — a request default
  // rewrites an existing package on every re-publish).
  businessFunctions: MarketplaceBusinessFunctionsSchema.optional(),
  industries: MarketplaceIndustriesSchema.optional(),
  solutionType: MarketplaceSolutionTypeSchema.optional(),
  maturity: PackageMaturitySchema.optional(),
  tags: z.array(z.string()).optional(),
  iconUrl: z.string().url().optional(),
  homepageUrl: z.string().url().optional(),
  license: z.string().optional(),
  publisher: PackagePublisherSchema.optional(),
  isStarter: z.boolean().optional(),
  translations: PackageTranslationsSchema.optional(),
  createdBy: z.string().describe('User ID creating the package'),
}).describe('Register a new package in the Control Plane'));

export type CreatePackageRequest = z.input<typeof CreatePackageRequestSchema>;

/**
 * Request to update mutable package metadata (visibility, description, tags…).
 * `manifestId` and `ownerOrgId` are immutable once set.
 */
export const UpdatePackageRequestSchema = lazySchema(() => z.object({
  displayName: PackageSchema.shape.displayName.optional(),
  description: PackageSchema.shape.description,
  readme: PackageSchema.shape.readme,
  visibility: PackageVisibilitySchema.optional(),
  // Retired with `PackageSchema.category` — see that tombstone.
  category: retiredKey(retiredCategoryGuidance('UpdatePackageRequest.category')),
  businessFunctions: MarketplaceBusinessFunctionsSchema.optional(),
  industries: MarketplaceIndustriesSchema.optional(),
  solutionType: MarketplaceSolutionTypeSchema.optional(),
  maturity: PackageMaturitySchema.optional(),
  tags: z.array(z.string()).optional(),
  iconUrl: z.string().url().optional(),
  homepageUrl: z.string().url().optional(),
  license: z.string().optional(),
  publisher: PackagePublisherSchema.optional(),
  isStarter: z.boolean().optional(),
  translations: PackageTranslationsSchema.optional(),
}).describe('Update mutable package metadata'));

export type UpdatePackageRequest = z.input<typeof UpdatePackageRequestSchema>;
