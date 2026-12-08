// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Settings route ledger — the audited disposition of every HTTP route
 * `SettingsServicePlugin` mounts (#7526, closing the largest unledgered live
 * mount the route-ledger ↔ live-mount parity gate measured).
 *
 * WHY THIS EXISTS. Same shape as tranche 3 (`service-storage`,
 * `service-i18n`): this plugin reaches for the `http-server` service and
 * registers straight on `IHttpServer`, so neither the dispatcher ledger nor
 * the REST ledger has ever seen these four routes and nothing anywhere
 * recorded a disposition for them. They were found the only way an unledgered
 * mount CAN be found — by reading the live mount table off a booted server and
 * asking which rows nobody claims (PENDING-GAPS §E; the gate is
 * `packages/qa/dogfood/test/route-ledger-live-mount-parity.dogfood.test.ts`).
 *
 * WHAT GUARDS IT. Two layers, since commit 50b6f17d4. The dogfood parity gate above
 * checks both directions too — a row here whose route the plugin stops
 * mounting fails it, and any live mount without a row in the union of the
 * ledgers it reads fails it — but only as part of a full boot, in a
 * different package's suite, gated on whatever plugins that specific boot
 * composes. `settings-route-ledger.conformance.test.ts`, alongside this
 * file, is the package-local guard every OTHER `*-route-ledger.ts` in the
 * tree already pairs itself with: it drives `registerSettingsRoutes` against
 * a capturing mock `IHttpServer` (the same seam `storage-routes.ts` and
 * datasource's `admin-routes.ts` use — `registerSettingsRoutes` is an
 * exported, synchronous, top-level function that touches neither argument
 * before a request arrives, so a bare stub of each enumerates the real
 * surface), runs on every `pnpm test` for this package alone, and fails by
 * name in both directions without needing a boot.
 *
 * SCOPE & SHAPE. Rows carry full wire paths at the DEFAULT base
 * (`/api/settings` — note NOT under `/api/v1`; this surface predates the
 * versioned prefix and `SettingsRoutesOptions.basePath` can move the family).
 * The gate enumerates a boot that leaves the default in place.
 *
 * NOT SDK SURFACE, all four. `@objectstack/client` expresses no settings
 * method: the consumer is the Setup/admin UI over plain HTTP, and the values
 * here are deployment configuration (mail credentials, storage drivers, SMS
 * providers) rather than application data. That is a `server-only` disposition
 * and not a `gap` — a gap row is an acknowledged debt with an owner, and
 * nothing has ever asked the SDK for this.
 *
 * This module is package-internal (not exported from the index): it is the
 * guard's data, not public API. It must stay import-free — the gate imports it
 * as a relative SOURCE file.
 */

/** Disposition of a single settings route. Same vocabulary as the REST ledger. */
export type SettingsRouteDisposition =
  /** Expressed by the SDK — `client` names the method (dotted path). */
  | 'sdk'
  /** Should be in the SDK and is not — an open, acknowledged gap. */
  | 'gap'
  /** Deliberately not SDK surface. */
  | 'server-only'
  /** Public, unauthenticated browser-facing route. */
  | 'public'
  /** Server and client disagree on the shape — needs reconciliation. */
  | 'mismatch';

export interface SettingsRouteLedgerEntry {
  /** `VERB /api/settings/...` — full wire path at the default base. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  disposition: SettingsRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

export const SETTINGS_ROUTE_LEDGER: readonly SettingsRouteLedgerEntry[] = [
  { route: 'GET /api/settings', family: 'settings', disposition: 'server-only',
    note: 'manifests the caller may see, filtered by their capabilities (ADR-0007 §REST) — the Setup UI\'s namespace index' },
  { route: 'GET /api/settings/:namespace', family: 'settings', disposition: 'server-only',
    note: 'one namespace as { manifest, values }; secret-typed keys come back masked' },
  { route: 'PUT /api/settings/:namespace', family: 'settings', disposition: 'server-only',
    note: 'batch upsert of one namespace, validated against its manifest; refuses locked keys' },
  { route: 'POST /api/settings/:namespace/:actionId', family: 'settings', disposition: 'server-only',
    note: 'invoke an action the namespace manifest declares (test-connection probes and the like), not a data write' },
  { route: 'GET /api/settings/deployment/notice', family: 'settings', disposition: 'server-only',
    note: 'what a production deployment keeps on its own disk by default, for administrators (manage_platform_settings) — the Console home and System Overview notice' },
  { route: 'POST /api/settings/deployment/notice/hide', family: 'settings', disposition: 'server-only',
    note: 'an administrator acknowledges the current notice; writes a config_change row to sys_audit_log, refused where no audit log is mounted' },
  { route: 'GET /api/v1/branding/logo', family: 'branding-logo', disposition: 'public',
    note: 'anonymous by design: the image bytes of the uploaded logo branding.logo_url names, and of no other file, for the sign-in page, the loading screen and og:image (branding-logo-door.ts); mounted beside the family, at a fixed path, outside its anonymous floor' },
];
