// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { ConnectorAuthConfigSchema, ConnectorInstanceAuthSchema } from '../shared/connector-auth.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { acceptRetiredDefaultResidue, retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/**
 * Connector Protocol - LEVEL 3: Enterprise Connector
 * 
 * Defines the standard connector specification for external system integration.
 * Connectors enable ObjectStack to call SaaS apps, databases, file storage and
 * message queues through a unified protocol.
 * 
 * **Positioning in the sync/integration layering** — this file is now the ONLY
 * layer. Both layers above it were retired under ADR-0049 for the same measured
 * reason, that no engine ever executed them: L1 "Simple Sync"
 * (`automation/sync.zod.ts`) in #4738, and L2 "ETL Pipeline"
 * (`automation/etl.zod.ts`) in #6414. See
 * `packages/spec/docs/SYNC_ARCHITECTURE.md`:
 * - **Enterprise Connector** (THIS FILE) - System integrators - Full SAP integration
 * 
 * **SCOPE: Most comprehensive integration layer.**
 * Includes authentication, actions, retry policies and lifecycle management.
 *
 * This protocol supports multiple authentication strategies and an executed
 * retry policy. It declares no health probe, no circuit breaker, no authored
 * status, no webhooks, no triggers and no sync of its own — see "What this
 * layer does NOT provide" below.
 *
 * ## What this layer does NOT provide
 *
 * **There is no outbound rate limiting.** This header used to advertise "rate
 * limiting" twice — once in the SCOPE line, once as "comprehensive rate limiting" —
 * and no engine ever backed either. `connector.rateLimitConfig`, and the entire
 * `ConnectorRateLimitConfig` / `RateLimitStrategy` shape behind it, was removed in
 * `@objectstack/spec` 17.0.0 (#4911, ADR-0049 D2), because **no outbound
 * rate-limiting engine ever existed**. The platform's only token bucket (runtime
 * `security/rate-limit.ts`) throttles **INBOUND** requests *to* us; nothing throttles
 * the calls a connector makes *out*. Do **not** substitute `shared`'s
 * `RateLimitConfig` — that is the inbound limiter and would cap the wrong direction.
 * **Until an outbound throttle exists, rate-limit at the connector provider or
 * upstream gateway.**
 *
 * **What you MAY reach for is `retryConfig` — ADR-0049 ruled `实现` and the
 * platform now executes it.** A connector's declared policy is applied at the
 * one place the platform makes an outbound call, `shared/resilientFetch`, via
 * the single mapping in `integration/connector-fetch-policy.ts`: the backoff
 * shape (`strategy`, `initialDelayMs`, `backoffMultiplier`, `maxDelayMs`,
 * `jitter`), the attempt count (`maxAttempts`, which counts TOTAL calls with
 * the first included), what is retried (`retryableStatusCodes`, whose default
 * `[408, 429, 500, 502, 503, 504]` includes `429`, and `retryOnNetworkError`),
 * and `requestTimeoutMs` as each attempt's deadline. It reaches a provider
 * factory through `ConnectorProviderContext`, so a custom provider doing its
 * own I/O honours the same policy the built-in HTTP providers honour by
 * construction. ⚠️ Retrying a `429` is not throttling it: a retry policy
 * spaces out the calls you already made, it does not cap the rate, so the
 * sentence above about rate limiting stands unchanged.
 *
 * **There is no connector health probe and no circuit breaker.** The
 * `health` block (`healthCheck` and `circuitBreaker`) was removed in
 * `@objectstack/spec` 17 (ADR-0049 enforce-or-remove) together with the
 * authored `status` and the nested `webhooks` array: nothing ever scheduled a
 * probe, opened a breaker, read an authored status or delivered a webhook
 * declared inside a connector. Implement probes and circuit breaking in the
 * connector provider or an upstream gateway; whether a registered connector can
 * be dispatched is the computed `state` (`ready` / `degraded`) that
 * `GET /api/v1/automation/connectors` reports; and a webhook that is actually
 * delivered is declared in the stack's top-level `webhooks:` collection. The
 * "REMOVED: `health`, `status` and the nested `webhooks`" section below records
 * the measurement.
 *
 * **There are no connector triggers.** The `triggers` array (`polling` /
 * `webhook`) was removed in `@objectstack/spec` 17 (ADR-0049 enforce-or-remove):
 * nothing ever registered, polled or received one, so a declared trigger never
 * started a flow. Work starts from a FLOW that calls the connector's action in a
 * `connector_action` node — an `api` flow for an external event, a `schedule`
 * flow for a scheduled pull. The "REMOVED: `triggers`" section below records the
 * measurement.
 *
 * `connectionTimeoutMs` used to be the second exception and is now **removed**
 * (ADR-0049, the narrower second decision that surface was owed): it was
 * carried to a provider factory but never applied as a deadline anywhere, and
 * it is not implementable where it was declared, because a WHATWG `fetch`
 * exposes one `AbortSignal` over the whole operation and never the connection
 * phase alone. `requestTimeoutMs` is the bound the platform can keep. The full
 * removal reasoning is recorded at each removal site: the "REMOVED:
 * `connectionTimeoutMs`" and "REMOVED: outbound rate limiting" blocks in
 * `integration/connector.zod.ts`, and `packages/spec/docs/SYNC_ARCHITECTURE.md`.
 *
 * **There is no connector-attached sync and no connector field mapping.**
 * `syncConfig` and `fieldMappings` were removed in `@objectstack/spec` 17
 * (ADR-0049 enforce-or-remove): no engine ever ran a sync or moved a value
 * through a connector field mapping. A sync is defined on its TARGET — a
 * `mapping` (`data/mapping.zod.ts`) whose `connectorSource` names the
 * connector it pulls from, with a `job` for the cadence; per-field value
 * conversion is that mapping's `fieldMapping[].transform`, applied row by row
 * by the REST import path. The "REMOVED: connector-attached sync" section
 * below records the measurement.
 *
 * ## Runtime contract — descriptor vs. registered connector (#2612)
 *
 * This schema serves TWO distinct consumers; do not conflate them:
 *
 * 1. **Runtime registration (plugin-only).** The automation engine's connector
 *    registry — what `GET /connectors` lists and the `connector_action` flow
 *    node dispatches — is populated exclusively by plugins calling
 *    `engine.registerConnector(def, handlers)` with a handler per declared
 *    action (ADR-0018 §Addendum). The definition is validated against this
 *    schema at registration.
 * 2. **Declarative `connectors:` stack entries (catalog descriptors).** Stack
 *    metadata validated against this schema is registered as kind 'connector'
 *    for discovery/documentation/marketplace purposes only — it never reaches
 *    the runtime registry, because an action here carries no execution binding
 *    (deliberately: ADR-0023 rejected re-inventing OpenAPI inside this schema).
 *    The automation service warns at boot about declared entries with `actions`
 *    that lack a same-name runtime registration; mark deliberate catalog-only
 *    entries with `enabled: false`. Provider-bound declarative instances that
 *    a generic executor (connector-openapi / connector-mcp) materializes at
 *    boot are tracked in #2977 (ADR-0097).
 *
 * Authentication is now imported from the canonical auth/config.zod.ts.
 * 
 * ## When to Use This Layer
 * 
 * **Use Enterprise Connector when:**
 * - Building enterprise-grade connectors (e.g., Salesforce, SAP, Oracle)
 * - Complex OAuth2/SAML authentication required
 * - Full CRUD operations through the connector's actions
 * - Need comprehensive retry strategies and error handling
 *
 * **Examples:**
 * - Full Salesforce integration
 * - SAP ERP connector with CDC (Change Data Capture)
 * - Microsoft Dynamics 365 connector
 * 
 * **When to downgrade:**
 * - Per-field value conversion on import only → the import mapping's own
 *   `transform` (`data/mapping.zod.ts`), which the REST import path executes
 *   row by row. (This used to point at `automation/etl.zod.ts`; L2 was retired
 *   at #6414 for having no executor, so the pointer would have been a signpost
 *   landing nowhere — the same defect class this header names below.)
 * 
 * ## There is no "Trigger Registry" alternative
 *
 * This header used to carry a "When to use Integration Connector vs. Trigger
 * Registry?" comparison, steering "lightweight" cases to
 * `automation/trigger-registry.zod.ts`. That file was a third declaration of
 * the connector vocabulary with zero consumers — nothing registered, validated
 * or executed against it — so the guidance pointed authors, with the
 * platform's authority, at a dead end (#4499; removed alongside the #4480
 * per-provider template cluster). The same defect class as the
 * `capabilities.readOnly` prescription #4487 corrected: a signpost must land
 * somewhere enforced. Lightweight cases are served HERE — a connector instance
 * with simple `auth`. (Both automation-side layers were themselves retired as
 * dead ends of the same class: L1 "Simple Sync" in #4738, L2 `etl.zod.ts` in
 * #6414. This paragraph named L2 as the transformation destination until the
 * second retirement; a signpost that must land somewhere enforced cannot make
 * an exception for itself.)
 */

// ============================================================================
// Authentication Schemas - IMPORTED FROM CANONICAL SOURCE
// Use ConnectorAuthConfigSchema from shared/connector-auth.zod.ts
// ============================================================================

import { lazySchema } from '../shared/lazy-schema';
import { findConnectorUrlCredentials, type ConnectorUrlCredential } from './connector-url-credentials';

// ============================================================================
// REMOVED: connector-attached sync — `syncConfig` and `fieldMappings`
// (ADR-0049 enforce-or-remove; ADR-0087 D2/D3)
// ============================================================================
//
// `DataSyncConfigSchema` (`strategy`, `direction`, `realtimeSync`,
// `timestampField`, `conflictResolution`, `batchSize`, `deleteMode`,
// `filters`), its `SyncStrategySchema` and `ConnectorConflictResolutionSchema`
// enums, and `ConnectorFieldMappingSchema` (the shared base `FieldMapping`
// extended with `dataType`, `required` and `syncMode`) used to live here,
// authorable only through `ConnectorSchema.syncConfig` and
// `ConnectorSchema.fieldMappings`. Fourteen keys, and NOTHING executed any of
// them. Measured on `origin/main` before the removal: outside `packages/spec`
// the word `syncConfig` appeared only in two comments and `fieldMappings` not
// at all; the automation service's declared-connector item and its
// re-materialization fingerprint carry neither key, and the def a provider
// registers is the provider's own, so neither ever reached the connector
// registry; and no engine ran a strategy, a direction, a batch, a watermark, a
// conflict policy or a delete policy. The defaults read as configured policy
// and did nothing: `latest_wins` resolved no conflict, and `soft_delete` named
// a delete mode no sync engine ran. (The recycle bin that shipped later,
// ADR-0148, keeps a by-id delete of a business object restorable; it is not a
// sync delete policy, and a platform object's delete is still permanent.)
//
// The capability is mainstream, so it was ruled ENFORCE rather than RETIRE —
// but not on the connector. Every mainstream platform binds a sync definition
// to its TARGET (the table it writes), never to the connection it reads
// through, and the target side already had a live, executed half: the
// `mapping` type's `targetObject`, `fieldMapping`, `mode` and `upsertKey`,
// which the REST import path runs row by row with upsert-by-match-key. So the
// definition moved there: `mapping.connectorSource` (`data/mapping.zod.ts`)
// names the connector a mapping pulls from, and the cadence is a `job` — the
// 2026-09-10 ruling that deleted `syncConfig.schedule` stands, and no schedule
// key returns to the connector. The policy values with no runtime
// (`deleteMode`, `conflictResolution`) have no counterpart on the binding:
// version 1 is a one-way pull, full or timestamp-incremental.
//
// `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent
// strip (ADR-0104): both keys are `retiredKey()` tombstones on
// `ConnectorBaseSchema` below, inherited by `DeclarativeConnectorEntrySchema`.
// The four defs leave whole (`RETIRED_DEFS_BY_MAJOR[18]`), because an exported
// value schema with no carrier reads as a capability. Registered as
// `integration/Connector:{syncConfig,fieldMappings}` and
// `integration/DeclarativeConnectorEntry:{syncConfig,fieldMappings}` in
// `RETIRED_KEYS_BY_MAJOR[18]`; authored sources and stored rows are rewritten
// by the D2 conversion `connector-sync-keys-removed`, which STRIPS both keys
// and never writes a `mapping` (a mapping that is pulled would START writes
// that never happened), and the family's judgement lives in the D3 entry
// `connector-sync-keys-retired`. The `integration/ConnectorFieldMapping:transform`
// registration of the earlier `transform` retirement stays as its record.

/**
 * The prescription an author meets when they write `syncConfig` on a
 * connector — in `tsc` (the key's input type is `never`) and at parse (this
 * string is the issue message).
 */
const SYNC_CONFIG_RETIRED =
  '`connector.syncConfig` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'no engine ever ran a connector-attached sync: nothing read `strategy`, `direction`, '
  + '`realtimeSync`, `timestampField`, `conflictResolution`, `batchSize`, `deleteMode` or '
  + '`filters`, so the `latest_wins` and `soft_delete` defaults resolved and deleted nothing. '
  + 'Delete the key; the `DataSyncConfig` shape leaves with it. A sync is defined on its TARGET: '
  + 'a `mapping` (`targetObject`, `fieldMapping`, `mode`, `upsertKey`) whose `connectorSource` '
  + 'names the `rest` or `openapi` connector it pulls from, the read action and an optional '
  + 'timestamp `watermark`, with a `job` for the cadence. Its pull runs when a `job` drives it — '
  + 'a `job` whose `pull: { mapping }` names that mapping; the binding alone moves no rows. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The prescription an author meets when they write `fieldMappings` on a
 * connector. It points at the TARGET-side field map, which the REST import
 * path executes.
 */
const FIELD_MAPPINGS_RETIRED =
  '`connector.fieldMappings` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'no engine ever moved a value through a connector field mapping: nothing read `source`, '
  + '`target`, `defaultValue`, `dataType`, `required` or `syncMode`. Delete the key; the '
  + '`ConnectorFieldMapping` shape leaves with it. Map fields on the sync\'s TARGET instead: a '
  + '`mapping`\'s `fieldMapping` (`source` → `target`, with a `transform` the import path '
  + 'executes), which its `connectorSource` pulls through. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';
// ============================================================================
// REMOVED: the connector-nested webhook shape (ADR-0049 enforce-or-remove)
// ============================================================================
//
// `WebhookConfigSchema` (the canonical `WebhookSchema` `.extend()`ed with
// `events` and `signatureAlgorithm`), its `WebhookEventSchema` event vocabulary
// (`record.*`, `sync.*`, `auth.expired`, `rate_limit.exceeded`) and the
// `WebhookSignatureAlgorithmSchema` enum used to live here, authorable only
// through `ConnectorSchema.webhooks`. They left whole with that key: a webhook
// nested inside a connector was never registered as a `webhook` metadata item
// (the stack decomposition registers a connector entry WHOLE), so
// `@objectstack/plugin-webhooks`' dispatcher, which reads declared `webhook`
// items from the metadata registry, never read it and nothing ever delivered
// it — and no code path emits a connector lifecycle event (`sync.completed`,
// `auth.expired`, …) for `events` to have subscribed to. The three defs are declared in `RETIRED_DEFS_BY_MAJOR[18]`; the carrier
// key is the `webhooks` tombstone on `ConnectorBaseSchema` below, and the
// section "REMOVED: `health`, `status` and the nested `webhooks`" records the
// measurement. A webhook that is actually delivered is declared in the stack's
// top-level `webhooks:` collection (`automation/webhook.zod.ts`).

// ============================================================================
// Retry Configuration
// ============================================================================
//
// ─── REMOVED: outbound rate limiting (#4911, ADR-0049) ──────────────────
//
// `ConnectorRateLimitConfigSchema` / `ConnectorRateLimitConfig` and the
// `RateLimitStrategySchema` / `RateLimitStrategy` enum it embedded were removed
// wholesale in @objectstack/spec 17.0.0. The key that carried them
// (`ConnectorSchema.rateLimitConfig`) is tombstoned below.
//
// The reason is not "no reader yet" — it is that **the engine does not exist**.
// The platform's only token bucket is `packages/runtime/src/security/
// rate-limit.ts`, and it is INBOUND: the dispatcher calls `consume(key)` with a
// request fingerprint and short-circuits with 429. Nothing anywhere throttles
// the calls *we* make to an external system, so `strategy` / `maxRequests` /
// `windowSeconds` / `burstCapacity` / `respectUpstreamLimits` /
// `rateLimitHeaders` were six well-formed knobs wired to nothing, on the most
// safety-shaped surface a connector has: an author who set them believed they
// had capped their outbound call rate. ADR-0049 says such a property is
// enforced, marked `experimental`, or absent; with no implementation and no
// committed roadmap, absent is the honest disposition. The vocabulary comes
// back **with** the engine, in the same change — implementation-first, the
// #4834 / PR #4878 precedent.
//
// Do NOT reach for `shared/http.zod.ts`'s `RateLimitConfig` as a replacement:
// that one is the INBOUND limiter (`enabled` / `windowMs` / `maxRequests`) and
// limits the calls *others* make to us. The two describe opposite directions and
// were separated by name for exactly that reason (#4684, ADR-0112 D9a) — the
// rename is absorbed by this removal (`scripts/lib/renamed-defs.ts`).
//
// Until an outbound throttle exists, rate-limit an integration where the calls
// are actually made: at the connector provider / upstream gateway.

/**
 * Retry Strategy — connector-side.
 *
 * `Connector`-prefixed because `api/errors.zod.ts` exports a different
 * `RetryStrategy` (`no_retry`, `retry_immediate`, `retry_backoff`,
 * `retry_after`) for HTTP error responses. The two value sets are not
 * interchangeable, so they may not share a name (ADR-0112 D9a).
 */
export const ConnectorRetryStrategySchema = lazySchema(() => z.enum([
  'exponential_backoff',
  'linear_backoff',
  'fixed_delay',
  'no_retry',
]).describe('Retry strategy'));

export type ConnectorRetryStrategy = z.input<typeof ConnectorRetryStrategySchema>;

/**
 * What a credential-shaped key meets on an authored connector entry. A
 * connector entry holds no secret at any key: a provider-bound instance names
 * its credential with `auth.credentialRef` and the value lives in the secrets
 * layer (ADR-0097 §3, ADR-0143 D3).
 */
const ENTRY_CREDENTIAL_KEY_GUIDANCE =
  'Not authorable on a connector entry — connector metadata never holds a credential. A provider-bound '
  + 'instance names its secret with `auth: { type, credentialRef }`, and the administrator sets the value '
  + 'under that name (a server environment variable the operator lists, or Setup → Integrations & Developer → Connector Credentials).';

/**
 * The credential-shaped keys an authored connector entry answers with
 * {@link ENTRY_CREDENTIAL_KEY_GUIDANCE} — at its top level and inside each of
 * its closed nested shapes (`retryConfig`, an `actions` element), so a secret
 * misplaced one level down meets the same prescription.
 */
const ENTRY_CREDENTIAL_KEYS_GUIDANCE: Readonly<Record<string, string>> = Object.freeze({
  apiKey: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  key: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  token: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  accessToken: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  secret: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  clientSecret: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  password: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  credentials: ENTRY_CREDENTIAL_KEY_GUIDANCE,
  credentialRef: ENTRY_CREDENTIAL_KEY_GUIDANCE,
});

/**
 * What an execution binding written on an authored connector action meets: an
 * action carries none (ADR-0097 §5). A provider-bound instance derives its
 * actions from the upstream; a catalog descriptor's actions describe, and
 * dispatch nothing.
 */
const ENTRY_ACTION_EXECUTION_BINDING_GUIDANCE =
  'Not authorable on a connector action — an action carries no execution binding (ADR-0097 §5). A '
  + 'provider-bound instance derives its actions from the upstream (the OpenAPI document, or the MCP '
  + "server's tools), and a catalog descriptor's actions describe an integration without dispatching.";

/**
 * `make()`'s result, built on the first call and handed to every later one — so
 * two carriers built from it share each field INSTANCE, not only its spelling.
 */
function sharedFields<T>(make: () => T): () => T {
  let built: { value: T } | undefined;
  return () => (built ??= { value: make() }).value;
}

/**
 * The retry configuration's declared keys — one declaration, two carriers: the
 * open {@link RetryConfigSchema} and the closed retry shape of an AUTHORED
 * connector entry ({@link AuthoredRetryConfigSchema}). Built ONCE, so both
 * carriers hold the same field instances: the closed twin is module-private
 * and emits no def of its own, and the authorable-surface gate
 * (`computeSurfaceReachability()`, `scripts/build-schemas.ts`) recognises the
 * open `integration/RetryConfig` as authorable through the twin by exactly
 * that identity (its derived-clone bridge). Built per carrier instead, the
 * open def was reached by no metadata root and a bare deletion from this
 * declaration read as unreachable.
 *
 * The cost `connectorBaseShape` below avoids at the top level — the guidance
 * census pairing the open def with the closed declaration's `guidance` — is
 * read here and does not bite: that pairing is consulted only for a deleted
 * baseline key the guidance NAMES, and every key the twin's guidance names
 * (credential-shaped keys) is one the open def has never declared.
 */
const retryConfigShape = sharedFields(() => ({
  /**
   * Retry strategy
   */
  strategy: ConnectorRetryStrategySchema.optional().default('exponential_backoff'),
  
  /**
   * Maximum retry attempts
   */
  maxAttempts: z.number().min(0).max(10).optional().default(3).describe('Maximum retry attempts'),
  
  /**
   * Initial delay in milliseconds
   */
  initialDelayMs: z.number().min(100).optional().default(1000).describe('Initial retry delay in ms'),
  
  /**
   * Maximum delay in milliseconds
   */
  maxDelayMs: z.number().min(1000).optional().default(60000).describe('Maximum retry delay in ms'),
  
  /**
   * Backoff multiplier (for exponential backoff)
   */
  backoffMultiplier: z.number().min(1).optional().default(2).describe('Exponential backoff multiplier'),
  
  /**
   * HTTP status codes to retry
   */
  retryableStatusCodes: z.array(z.number()).optional().default([408, 429, 500, 502, 503, 504]).describe('HTTP status codes to retry'),
  
  /**
   * Retry on network errors
   */
  retryOnNetworkError: z.boolean().optional().default(true).describe('Retry on network errors'),
  
  /**
   * Jitter to add randomness to retry delays
   */
  jitter: z.boolean().optional().default(true).describe('Add jitter to retry delays'),
}));

/**
 * Retry Configuration — the open shape: the retry policy a plugin's connector
 * def carries (`ConnectorSchema`), and the shape the runtime parses a policy
 * with (`resolveConnectorFetchPolicy`, the instance materialization). An
 * AUTHORED entry's `retryConfig` is the closed {@link AuthoredRetryConfigSchema}.
 */
export const RetryConfigSchema = lazySchema(() => z.object(retryConfigShape()));

/**
 * The CLOSED retry shape of an authored connector entry
 * ({@link DeclarativeConnectorEntrySchema}): the keys {@link RetryConfigSchema}
 * declares — the same field instances ({@link retryConfigShape}) — refusing
 * every other, a credential-shaped key with the entry's own prescription. An
 * authored entry is stored as the body the save door accepts (ADR-0005
 * appendix (c), ruling B), so on an open shape an undeclared key here parsed
 * green, was kept, and meant nothing to the runtime. Module private: the
 * published carrier stays {@link RetryConfigSchema}, which the runtime keeps
 * parsing a stored policy with.
 */
const AuthoredRetryConfigSchema = lazySchema(() => strictObject({
  surface: "this connector entry's `retryConfig`",
  history: 'Until this shape was closed, an undeclared key here was accepted without effect.',
  guidance: { ...ENTRY_CREDENTIAL_KEYS_GUIDANCE },
}, retryConfigShape()));

export type RetryConfig = z.input<typeof RetryConfigSchema>;
/** Post-parse shape of {@link RetryConfig} — defaults applied, transforms run (ADR-0122). */
export type RetryConfigParsed = z.infer<typeof RetryConfigSchema>;

// ============================================================================
// Error Mapping Configuration — RETIRED (ADR-0049 enforce-or-remove)
// ============================================================================
//
// This section declared `ConnectorErrorCategorySchema` (an 8-value enum),
// `ErrorMappingRuleSchema` (7 keys: `sourceCode`, `sourceMessage`, `targetCode`,
// `targetCategory`, `severity`, `retryable`, `userMessage`) and
// `ErrorMappingConfigSchema` (4 keys: `rules`, `defaultCategory`,
// `unmappedBehavior`, `logUnmapped`), authorable through
// `ConnectorSchema.errorMapping` below. Measured on `origin/main` before the
// removal: outside this file and its unit test, the only reference in the tree
// was a type-identity pin — no provider, dispatcher or materializer ever mapped
// an external error through the rules, so `unmappedBehavior` configured nothing
// and a rule's `userMessage` was never shown to anyone. That last spelling is
// what made the surface worse than ordinary dead metadata: it is the name of the
// LIVE API-error channel (`ApiError.userMessage`, read off a thrown HTTP error),
// so an author who had read that documentation and wrote a rule here reasonably
// believed they were marking a refusal for an end user, and the failure was
// silent in both directions (it validated, it published, nothing was shown).
//
// Removal resolved the collision by deletion. The three defs left whole
// (`integration/ErrorMappingConfig`, `integration/ErrorMappingRule`,
// `integration/ConnectorErrorCategory` in `RETIRED_DEFS_BY_MAJOR[18]` — the
// enum's only consumers were the two removed shapes, and an exported value
// schema with no consumer reads as a capability); the carrier key is a
// `retiredKey()` tombstone (`ERROR_MAPPING_RETIRED`, on `ConnectorSchema`), and
// the D2 conversion `connector-error-mapping-removed` strips the block from
// existing sources. `api/errors.zod.ts`'s `ErrorCategory` — the HTTP-response
// vocabulary the retired enum was deliberately NOT allowed to share a name
// with (ADR-0112 D9a) — is unaffected.

/**
 * The prescription an author meets when they write `errorMapping` — in `tsc`
 * (the key's input type is `never`) and at parse (this string is the issue
 * message). It IS the migration doc for whoever hits it; the closing sentence
 * is the house `os migrate meta` form pinned by
 * `shared/retired-key-migrate-sentence.test.ts`.
 */
const ERROR_MAPPING_RETIRED =
  '`connector.errorMapping` was removed in @objectstack/spec 17 (ADR-0049 '
  + 'enforce-or-remove) — nothing ever read it: no provider, dispatcher or materializer '
  + 'mapped an external error through the rules, so `unmappedBehavior` configured nothing '
  + "and a rule's `userMessage` was never shown to anyone (that spelling is the live "
  + 'API-error channel, `ApiError.userMessage`, which a thrown HTTP error declares — not '
  + 'connector metadata). Delete the key; the whole shape leaves with it (`ErrorMappingConfig`, '
  + '`ErrorMappingRule` and the `ConnectorErrorCategory` enum). There is no replacement, '
  + "because no error-mapping engine exists: a connector's failures reach callers as the "
  + "provider's own errors (ADR-0097). "
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// ============================================================================
// REMOVED: `connectionTimeoutMs` — the connect-phase deadline (ADR-0049)
// ============================================================================
//
// A bounded (`min(1000).max(300000)`), defaulted (`30000`), `.describe()`d key
// on this schema and — because both published carriers are built from the same
// private connector shape (`connectorBaseShape`) — on
// `DeclarativeConnectorEntrySchema`, so it was authorable from `stack.connectors[]`,
// from `PUT /meta/connector/:name`, and served back by `/meta/connector`. Every
// signal an authoring surface can give said it worked.
//
// ⚠️ It was not merely unimplemented — it is NOT IMPLEMENTABLE AT THE SITE IT
// NAMES, which is why ADR-0049's `实现` arm was unavailable and the second
// decision came out `retire`. A connector's outbound call is a WHATWG `fetch`,
// whose only cancellation surface is ONE `AbortSignal` covering the whole
// operation; nothing in that interface observes the connection phase
// separately. The two honest readings were both losses: bound "time until the
// response arrives" with this key — which kills a slow-but-connected upstream
// the author meant to allow with a large `requestTimeoutMs`, breaking the very
// promise the key makes — or leave it unenforced and say so. (Node's undici
// exposes `connectTimeout` through a custom dispatcher; Node-only, and a new
// subsystem underneath every connector, which the #18975 ruling forbids.)
//
// ⚠️ The carry was real and is what this removal actually withdraws, so do not
// read it as a zero-mention retirement. #18975 put the key on
// `ConnectorProviderContext`, and five sites outside `packages/spec` READ it:
// the materialization fingerprint and the context build in
// `services/service-automation/src/plugin.ts`, `ctx.connectionTimeoutMs` in the
// `rest` and `openapi` provider factories, and the `?? 30000` fallbacks that
// deposited it back onto the reported def. Measured across all five, the
// value's only termini were the def `GET /connectors` echoes and the
// fingerprint that decides whether to re-materialize — never a deadline.
// `connectorFetchOptions()` (`integration/connector-fetch-policy.ts`) is the one
// mapping from authored policy onto the platform's outbound `fetch`, and it was
// handed `{ retryConfig, requestTimeoutMs }` only. Carrying a number is not
// honouring it: ADR-0049 forbids the parsed-unmarked-unenforced state whether
// the inert value travels or sits still.
//
// `requestTimeoutMs` is the replacement and the lit control for every reading
// above — same schema, same census, same files — because it resolves to a real
// read. The live record is in the tree, not in a card number:
// `integration/connector-fetch-policy.ts` maps it onto `opts.timeoutMs`,
// `resilientFetch`'s per-attempt deadline, and `connector-fetch-policy.test.ts`
// pins that mapping. Bound the connect phase at a provider or gateway that can
// see it.
//
// `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent
// strip (ADR-0104); the tombstone below makes the removal audible in the two
// channels an upgrading author actually hits — `tsc` and the parse. Registered
// as `integration/Connector:connectionTimeoutMs` and
// `integration/DeclarativeConnectorEntry:connectionTimeoutMs` in
// `RETIRED_KEYS_BY_MAJOR[18]`; stored rows and authored sources are rewritten by
// the D2 conversion `connector-connection-timeout-ms-removed`, and the withdrawn
// `ConnectorProviderContext` member by the D3 semantic entry
// `connector-provider-context-connection-timeout-ms-retired`.
//
// No orphaned def leaves with it: the key was a bare `z.number()`, not a
// `ConfigSchema` shape, so `RETIRED_DEFS_BY_MAJOR[18]` gains nothing here.

/**
 * The prescription an author meets when they write `connectionTimeoutMs` — in
 * `tsc` (the key's input type is `never`) and at parse (this string is the
 * issue message). It IS the migration doc for whoever hits it; the closing
 * sentence is the house `os migrate meta` form pinned by
 * `shared/retired-key-migrate-sentence.test.ts`.
 */
const CONNECTION_TIMEOUT_MS_RETIRED =
  '`connector.connectionTimeoutMs` was removed in @objectstack/spec 17 (ADR-0049 '
  + 'enforce-or-remove) — the platform never honoured it and cannot honour it where it was '
  + "declared: a connector's outbound call is a WHATWG `fetch`, whose only cancellation "
  + 'surface is one `AbortSignal` over the whole operation, so nothing there observes the '
  + 'connection phase separately, and the value only ever travelled (onto the reported def '
  + 'and the materialization fingerprint) without ever bounding a connect. Delete the key. '
  + 'Use `requestTimeoutMs` for the deadline the platform does keep — it is applied as '
  + "`resilientFetch`'s per-attempt timeout — and bound the connect phase at a connector "
  + 'provider or upstream gateway on a transport that can separate the phases. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The retired default the published 17.x toolchain MATERIALIZED, captured as a
 * literal because nothing else records it once the declaration is gone
 * (#12840, maintainer ruling 2026-08-28; the class rule is
 * `shared/retired-key.ts` — "the next retirement of a defaulted key reuses this
 * helper with its own captured literal instead of re-inventing the judgement").
 *
 * ⭐ WHY THIS RETIREMENT IS OWED THE STAGE, measured rather than argued by
 * analogy. `connectionTimeoutMs` was declared `.optional().default(30000)`, so a
 * 17.x parse emitted it into EVERY connector — authored or not. Measured across
 * two builds: on the base build `ObjectStackSchema.parse({ connectors: [{ name,
 * label, type }] })` returns an entry whose keys are `authentication`,
 * `connectionTimeoutMs`, `enabled`, `label`, `name`, `requestTimeoutMs`,
 * `status`, `type` — the author typed three of those. Feed that exact emitted
 * object back to the tombstoned build and it is refused at
 * `connectors.0.connectionTimeoutMs`.
 *
 * That residue is not hypothetical, because this schema has TWO DOORS (the fact
 * `liveness/connector.json` records at the top of its `_note`): besides the
 * authoring doors, `AutomationEngine.registerConnector` parses `ConnectorSchema`
 * for a def a PLUGIN or an ADR-0097 provider factory builds IN CODE. A connector
 * package still compiled against 17.x carries the materialized `30000` in that
 * def literal — every one of the four shipped connectors did, which is what the
 * card counted as its five hardcoded writes — so without this stage a 17.x
 * plugin fails registration on a value its author never typed.
 *
 * ⛔ Nothing is un-retired: `z.input` stays `never` (authoring it is still a tsc
 * error), the `[RETIRED]` authorable-surface row stays, and any OTHER value —
 * `15000`, `1000` — keeps the tombstone's refusal with the prescription
 * byte-for-byte. Only the emitted default is accepted, and it is STRIPPED, so a
 * parse → serialize round-trip converges on the clean shape.
 *
 * ⭐ `status: 'inactive'` joined the stage when `status` was retired, for the
 * same measured reason and by the same class rule: the key was declared
 * `.optional().default('inactive')`, so the same 17.x parse above emitted
 * `status: 'inactive'` into every connector too (it is in that emitted key
 * list), and a def built by a released toolchain carries it back to
 * `registerConnector`. `'active'`, `'error'` and `'configuring'` were never
 * materialized by anything but an author (or a plugin's own literal), so they
 * keep the tombstone's refusal with the prescription.
 */
const CONNECTOR_RETIRED_KEY_RESIDUE = {
  connectionTimeoutMs: 30000,
  status: 'inactive',
} as const;

// ============================================================================
// REMOVED: `health`, `status` and the nested `webhooks` (ADR-0049)
// ============================================================================
//
// Sixteen authorable keys on this schema, in three families, that NOTHING read —
// retired together under ADR-0049 enforce-or-remove, by the maintainer's
// criterion for a declared-but-unenforced family: does the mainstream platform
// offer this capability? Yes ⇒ build the consumer once, correctly; no ⇒ retire.
// Measured on `origin/main` before the removal, with a lit control beside each
// zero:
//
//  - `health.healthCheck` (`enabled`, `intervalMs`, `timeoutMs`, `endpoint`,
//    `method`, `expectedStatus`, `unhealthyThreshold`, `healthyThreshold`) and
//    `health.circuitBreaker` (`enabled`, `failureThreshold`, `resetTimeoutMs`,
//    `halfOpenMaxRequests`, `monitoringWindowMs`, `fallbackStrategy`): zero
//    reads outside `packages/spec`. No loop ever polled a connector endpoint,
//    counted consecutive failures or crossed a threshold, and no state machine
//    ever opened, half-opened or closed a breaker; `fallbackStrategy` named four
//    behaviours none of which was implemented. The only `healthCheck` code
//    outside this package is the KERNEL's plugin health contract — a different
//    shape on a different subject. (Control: `retryConfig`, the executed
//    sibling policy, is read in the same scope.) Mainstream connector metadata
//    (Salesforce Named Credentials, Power Platform custom connectors,
//    Retool / Appsmith resources) carries no author-configured probe or
//    breaker; breakers live in API-gateway infrastructure.
//  - `status` (`active` / `inactive` / `error` / `configuring`, defaulted
//    `'inactive'`): zero reads. `GET /api/v1/automation/connectors` publishes
//    `state` (`ready` / `degraded`), which the runtime COMPUTES and no authored
//    value can set — two names one letter apart on one payload, only one of
//    them real. What decides participation is `enabled` (and `provider` on a
//    declarative instance). The four shipped connector packages and the
//    automation service's degraded husk WROTE the key (`'active'` / `'error'`)
//    and nothing read it back; those writes were deleted with it.
//  - `webhooks` (the nested `WebhookConfig[]`): zero reads of a connector's own
//    array. The stack decomposition registers a connector entry WHOLE, so a
//    webhook nested in it never became a `webhook` item, was never read by
//    `@objectstack/plugin-webhooks`' declared-webhook reader and was never
//    delivered — the top-level `webhooks:` collection is the delivered one.
//
// `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent
// strip (ADR-0104): each carrier key is a `retiredKey()` tombstone below,
// inherited by `DeclarativeConnectorEntrySchema` because both published
// carriers are built from the same private `connectorBaseShape`. The shapes behind them
// leave whole — `integration/ConnectorHealth`, `integration/HealthCheckConfig`,
// `integration/CircuitBreakerConfig`, `integration/ConnectorStatus`,
// `integration/WebhookConfig`, `integration/WebhookEvent` and
// `integration/WebhookSignatureAlgorithm` in `RETIRED_DEFS_BY_MAJOR[18]` —
// because an exported value schema with no consumer reads as a capability.
// Registered as `integration/Connector:{health,status,webhooks}` and
// `integration/DeclarativeConnectorEntry:{health,status,webhooks}` in
// `RETIRED_KEYS_BY_MAJOR[18]`; authored sources and stored rows are rewritten
// by the D2 conversion `connector-resilience-keys-removed`, and the family's
// judgement lives in the D3 entry `connector-resilience-keys-retired`.
//
// `circuitBreaker.monitoringWindow` → `monitoringWindowMs` was renamed earlier
// in this same unreleased protocol step; the rename's breaker half is ABSORBED
// by this removal (`spec-property-retirement` §0): a renamed key that is then
// stripped with its whole block is unobservable, and the conversion table's
// disjoint-fixture contract cannot hold both. The same rename's other half,
// `triggers[].interval` → `intervalSeconds`, was a different family and was
// left standing here; it was absorbed in turn when the whole `triggers` array
// was retired — see "REMOVED: `triggers`" below.

/**
 * The prescription an author meets when they write `health` — in `tsc` (the
 * key's input type is `never`) and at parse (this string is the issue
 * message). It IS the migration doc for whoever hits it, including the author
 * who still holds the pre-rename `monitoringWindow` spelling; the closing
 * sentence is the house `os migrate meta` form pinned by
 * `shared/retired-key-migrate-sentence.test.ts`.
 */
const HEALTH_RETIRED =
  '`connector.health` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'no connector health probe or circuit breaker ever existed: nothing scheduled a '
  + '`healthCheck` request, counted consecutive failures against a threshold, or opened, '
  + 'half-opened or closed a `circuitBreaker`, and no `fallbackStrategy` was ever applied, so '
  + 'every key in the block configured nothing. That includes `circuitBreaker.monitoringWindowMs` '
  + 'and the `monitoringWindow` spelling it was renamed from: the renamed key is removed with the '
  + 'rest. Delete the key; the whole shape leaves with it (`ConnectorHealth`, '
  + '`HealthCheckConfig`, `CircuitBreakerConfig`). Whether a connector can be dispatched is '
  + 'computed, not authored: `GET /api/v1/automation/connectors` reports each connector\'s '
  + '`state` (`ready` or `degraded`). Put health probes and circuit breaking in the connector '
  + 'provider or an upstream gateway. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The prescription an author meets when they write `status` — in `tsc` and at
 * parse. Only a NON-default value reaches it at parse: the emitted default
 * `'inactive'` is accepted and stripped as inert residue by
 * {@link CONNECTOR_RETIRED_KEY_RESIDUE}.
 */
const STATUS_RETIRED =
  '`connector.status` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + "nothing ever read it: `status: 'active'` neither enabled nor advertised a connector, and "
  + "`'error'` or `'configuring'` changed nothing either. Delete the key; the "
  + '`ConnectorStatus` enum leaves with it. On a declarative entry, `enabled: false` is what '
  + 'withdraws a materialized instance or marks a catalog-only descriptor, and whether a '
  + 'registered connector can be dispatched is computed by the runtime and reported as `state` '
  + '(`ready` or `degraded`) on `GET /api/v1/automation/connectors` — no authored value sets it. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The prescription an author meets when they write `webhooks` on a connector —
 * in `tsc` and at parse.
 */
const WEBHOOKS_RETIRED =
  '`connector.webhooks` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'a webhook nested inside a connector was never registered as a `webhook` item, so the '
  + 'webhook dispatcher never read it and never delivered it, and nothing emits the connector '
  + 'events its `events` list could name (`sync.completed`, `auth.expired` and the rest). Delete '
  + 'the key; the nested shape leaves with it (`WebhookConfig`, `WebhookEvent`, '
  + '`WebhookSignatureAlgorithm`). To have a webhook actually sent, declare it in the stack\'s '
  + 'top-level `webhooks:` collection. The platform reads a declared webhook from the metadata '
  + 'registry and delivers it on record events; it writes no `sys_webhook` row for it '
  + '(`sys_webhook` holds only the webhooks an organization authors at runtime). Note that '
  + 'declaring it STARTS deliveries this connector never made. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// ============================================================================
// REMOVED: `triggers` (ADR-0049)
// ============================================================================
//
// `connector.triggers` — the `ConnectorTrigger` shape (`key`, `label`,
// `description`, `type: 'polling' | 'webhook'`, `intervalSeconds`) — declared a
// connector-owned way to start an automation, and NOTHING ever read it. Its own
// docblock said so ("NOT YET ENFORCED — declared but never read by the
// runtime"). Measured on `origin/main` before the removal:
// `AutomationEngine.registerConnector` walks `parsed.actions` only and stores the
// rest of the def unread; the engine's trigger registry holds FLOW trigger kinds
// (`record_change`, `time_relative`, `schedule`, `api` — a closed set) and no
// connector trigger ever entered it; no polling loop read `intervalSeconds`; no
// receiver was driven by a `webhook` trigger; and no connector package, provider
// or example declared one. The only runtime touch was a REFUSAL on a
// provider-bound declarative instance, whose reason ("the provider derives them
// from the upstream at boot") was itself untrue — no provider derives a trigger.
//
// Retired rather than built, by ruling on the maintainer's criterion for a
// declared-but-unenforced family: the accepted ADR-0041 places connector-event
// triggers (webhook-subscribe and poll) in its third tier, as their own trigger
// package, promoted only when real projects ask for it. When that happens the
// family returns in the mainstream shape — a subscribe / unsubscribe lifecycle,
// signature verification, a dedupe cursor — which these five keys could not
// carry. What works today, and what the prescription below names, is a FLOW that
// calls the connector's action: an external event starts an `api` flow, and a
// scheduled pull is a `schedule` flow.
//
// `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent strip
// (ADR-0104): `triggers` is a `retiredKey()` tombstone below, inherited by
// `DeclarativeConnectorEntrySchema` because both published carriers wrap the same
// private `ConnectorBaseSchema`. That made the provider-bound refusal unreachable
// (every carrier now refuses the key outright, with the prescription), so the
// rule and its untrue reason left with it. `integration/ConnectorTrigger` leaves
// whole (`RETIRED_DEFS_BY_MAJOR[18]`), because an exported value schema with no
// consumer reads as a capability. Registered as `integration/Connector:triggers`
// and `integration/DeclarativeConnectorEntry:triggers` in
// `RETIRED_KEYS_BY_MAJOR[18]`; authored sources and stored rows are rewritten by
// the D2 conversion `connector-triggers-removed`, and the family's judgement
// lives in the D3 entry `connector-triggers-retired`.
//
// `triggers[].interval` → `intervalSeconds` was renamed earlier in this same
// unreleased protocol step; that rename is ABSORBED by this removal
// (`spec-property-retirement` §0), as its breaker half was by the `health`
// removal above: a key renamed and then stripped with its whole array is
// unobservable, and the conversion table's disjoint-fixture contract cannot hold
// both. The `integration/ConnectorTrigger:interval` registration stays — it is
// still the record that the bare `interval` spelling was retired.

/**
 * The prescription an author meets when they write `triggers` on a connector —
 * in `tsc` (the key's input type is `never`) and at parse (this string is the
 * issue message). It serves the author who still holds the pre-rename
 * `interval` spelling too; the closing sentence is the house `os migrate meta`
 * form pinned by `shared/retired-key-migrate-sentence.test.ts`.
 */
const TRIGGERS_RETIRED =
  '`connector.triggers` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'a connector trigger never started anything: `AutomationEngine.registerConnector` registers '
  + 'a connector\'s actions only, no polling loop read `intervalSeconds` (or the `interval` '
  + 'spelling it was renamed from), and no receiver was driven by a `webhook` trigger. Delete '
  + 'the key; the `ConnectorTrigger` shape leaves with it. To start work from an external '
  + 'system, write a flow that calls the connector\'s action in a `connector_action` node: for '
  + 'an external event, an `api` flow that the event\'s sender calls; for a scheduled pull, a '
  + '`schedule` flow. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

// ============================================================================
// Base Connector Schema
// ============================================================================

/**
 * Connector Type
 */
export const ConnectorTypeSchema = lazySchema(() => z.enum([
  'saas',           // SaaS application connector
  'database',       // Database connector
  'file_storage',   // File storage connector
  'message_queue',  // Message queue connector
  'api',            // Generic REST API
  'custom',         // Custom connector
]).describe('Connector type'));

export type ConnectorType = z.input<typeof ConnectorTypeSchema>;

// `ConnectorStatusSchema` / `ConnectorStatus` (`active` / `inactive` / `error` /
// `configuring`) used to be declared here. It left whole with the `status` key
// it was the only carrier of — see "REMOVED: `health`, `status` and the nested
// `webhooks`" above; the runtime's dispatchability answer is the computed
// `ConnectorState` (`ready` / `degraded`) in `connector-descriptor.ts`.

/**
 * What one connector action does **upstream** (#4395).
 *
 *  - `'read'` — the action never mutates the external system (a lookup, a
 *    search, a fetch). Its step reports a real `acted: 0`.
 *  - `'write'` — it mutates (a create, an update, a delete, an enqueue). A
 *    step whose dispatch SUCCEEDED reports `acted: 1`.
 *
 * Absent is the third answer and stays the default: the platform reports
 * `ExecutionStepMetrics.unmeasuredEffect`, i.e. "this may have caused an effect
 * I cannot count" — never `acted: 0`, which would claim it did nothing.
 *
 * ## Why the runtime needs this declared rather than inferred
 *
 * `connector_action` dispatches to a handler that reaches an external system;
 * nothing on this side can see what happened there. #4354's per-run summary
 * reports `selected` / `acted`, and a broken sweep is FIRST FILTERED by
 * `selected > 0 AND acted = 0 AND unmeasured = 0` — a filter, not a verdict
 * (#12685: a healthy idempotent sweep matches it on every run too, and what
 * discriminates is the per-node fold in `FlowRunSummary.nodes[]` / `gates[]`).
 * The two guesses are wrong in a costly direction even so: a blanket `acted: 0`
 * puts every healthy connector sweep into that candidate set until operators
 * learn to ignore it, and a blanket `acted: 1` makes a read-only sweep look
 * busy forever so it never becomes a candidate at all. `http` gets to skip this
 * question because the HTTP method answers it
 * (`GET` reads, anything else mutates); a connector action's key does not.
 *
 * ## Why the vocabulary differs from `FlowFunctionEffectSchema`
 *
 * That one (`'pure' | 'writes'`, #4396) classifies a *local* compute step and
 * deliberately has no `reads` member, because a `script` node's writes are
 * downstream declarative nodes that count themselves. Here BOTH members are
 * countable facts about a remote call, which is exactly what makes declaring
 * `read` worth writing: it converts an uncountable step into a measured zero.
 */
export const ConnectorActionEffectSchema = lazySchema(() => z.enum([
  'read',
  'write',
]).describe("What the action does upstream: 'read' never mutates (reports acted:0); 'write' does (a successful dispatch reports acted:1). Omit when the effect is not knowable — the step is then reported as unmeasured, not as zero"));

export type ConnectorActionEffect = z.input<typeof ConnectorActionEffectSchema>;

/**
 * A connector action's declared keys — one declaration, two carriers: the open
 * {@link ConnectorActionSchema} and the closed action shape of an AUTHORED
 * connector entry ({@link AuthoredConnectorActionSchema}). Built ONCE, so both
 * carriers hold the same field instances, for the reason
 * {@link retryConfigShape} records.
 */
const connectorActionShape = sharedFields(() => ({
  key: z.string().describe('Action key (machine name)').meta({ title: 'Key' }),
  label: z.string().describe('Human readable label').meta({ title: 'Label' }),
  description: z.string().optional().meta({ title: 'Description' }),
  inputSchema: z.record(z.string(), z.unknown()).optional().describe('Input parameters schema (JSON Schema)').meta({ title: 'Input' }),
  outputSchema: z.record(z.string(), z.unknown()).optional().describe('Output schema (JSON Schema)').meta({ title: 'Output' }),
  /**
   * What this action does upstream (#4395) — see
   * {@link ConnectorActionEffectSchema}. Optional on purpose: every connector
   * written before this key keeps working and reports exactly what it reported
   * before (`unmeasuredEffect`), so declaring it is a strict improvement rather
   * than a migration.
   *
   * This is the ONLY producer of the effect. `AutomationEngine.registerConnector`
   * stores `ConnectorSchema.parse(def)`, and the designer-facing
   * `ConnectorActionDescriptor` is projected from that stored def — so both the
   * hand-registered path and the ADR-0097 declarative materialization path read
   * the declaration from right here.
   */
  effect: ConnectorActionEffectSchema.optional().meta({ title: 'Effect' }),
}));

/**
 * Connector Action Definition — the open shape: the actions a plugin's
 * connector def carries and a provider derives (`ConnectorSchema`). An
 * AUTHORED entry's `actions` elements are the closed
 * {@link AuthoredConnectorActionSchema}.
 */
export const ConnectorActionSchema = lazySchema(() => z.object(connectorActionShape()));

/**
 * The CLOSED action shape of an authored connector entry
 * ({@link DeclarativeConnectorEntrySchema}): the keys
 * {@link ConnectorActionSchema} declares — the same field instances — refusing
 * every other, for the reason {@link AuthoredRetryConfigSchema} records. A
 * credential-shaped key meets the entry's own prescription; an execution
 * binding — `method`, `path`, `url` — meets ADR-0097 §5's: an action carries
 * none. Module private: the published carrier stays {@link ConnectorActionSchema}.
 */
const AuthoredConnectorActionSchema = lazySchema(() => strictObject({
  surface: 'this connector action',
  history: 'Until this shape was closed, an undeclared key here was accepted without effect.',
  guidance: {
    // `key` is the action's own declared machine name here, not a misplaced
    // credential, so the entry's credential table is taken without it.
    ...Object.fromEntries(Object.entries(ENTRY_CREDENTIAL_KEYS_GUIDANCE).filter(([name]) => name !== 'key')),
    method: ENTRY_ACTION_EXECUTION_BINDING_GUIDANCE,
    path: ENTRY_ACTION_EXECUTION_BINDING_GUIDANCE,
    url: ENTRY_ACTION_EXECUTION_BINDING_GUIDANCE,
  },
}, connectorActionShape()));
export type ConnectorAction = z.input<typeof ConnectorActionSchema>;

// `ConnectorTriggerSchema` / `ConnectorTrigger` (`key`, `label`, `description`,
// `type: 'polling' | 'webhook'`, `intervalSeconds`, and the `interval` tombstone
// of its unit rename) used to be declared here. It left whole with the
// `triggers` key it was the only carrier of — see "REMOVED: `triggers`" above.

/**
 * The connector's declared keys — the one declaration both published carriers
 * are built from: the open {@link ConnectorBaseSchema} behind
 * {@link ConnectorSchema} and the closed {@link DeclarativeConnectorEntryBaseSchema}
 * behind {@link DeclarativeConnectorEntrySchema}.
 *
 * A FUNCTION, so each carrier gets its own field instances. The strict entry's
 * `guidance` is a promise about the shape it was declared with, and
 * `computeGuidanceRoutes()` (`scripts/build-schemas.ts`) pairs an emitted def
 * with its declaration by the identity of each field: one shared field set would
 * pair the OPEN `Connector` def with the closed declaration too, and charge it
 * prescriptions an open shape never delivers (the `shared/` ledger row's
 * one-declaration, two-doors finding).
 *
 * `authored` selects the closed nested shapes the closed entry is built with
 * ({@link AuthoredRetryConfigSchema}, {@link AuthoredConnectorActionSchema}),
 * so the entry refuses an undeclared key inside `retryConfig` and inside each
 * `actions` element as it does at its own top level; the open carrier keeps
 * the open nested shapes.
 */
const connectorBaseShape = (authored = false) => ({
  /**
   * Machine name (snake_case)
   */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Unique connector identifier'),
  
  /**
   * Human-readable label
   */
  label: z.string().describe('Display label'),
  
  /**
   * Connector type
   */
  type: ConnectorTypeSchema.describe('Connector type'),
  
  /**
   * Description
   */
  description: z.string().optional().describe('Connector description'),
  
  /**
   * Icon identifier
   */
  icon: z.string().optional().describe('Icon identifier'),
  
  /**
   * Authentication configuration (runtime shape — carries resolved secrets
   * inline, supplied by a plugin at `registerConnector`). Optional and defaults
   * to `{ type: 'none' }` so a declarative entry can reference credentials
   * through {@link auth}/`credentialRef` instead of inlining them here
   * (ADR-0097). Hand-written / plugin connectors keep setting it at
   * `registerConnector` as before — but the AUTHORING door refuses any
   * non-`none` value: since #7990 `DeclarativeConnectorEntrySchema` (the shape
   * behind `defineStack({ connectors })` and `PUT /meta/connector/:name`)
   * rejects an inline credential on every entry, descriptor or instance,
   * because a published row lands whole in `sys_metadata`.
   */
  authentication: ConnectorAuthConfigSchema.optional().default({ type: 'none' }).describe(
    'Authentication configuration (runtime shape with inline secrets — plugin-supplied at registerConnector). Authored entries must not inline secrets: use `auth.credentialRef` on a provider-bound instance.',
  ),

  /**
   * ADR-0097 — provider key naming the installed **generic executor** that
   * materializes this declarative entry into a live, dispatchable connector at
   * boot (`openapi`, `mcp`, `rest`, or any provider a connector plugin
   * contributes). Presence flips the entry from an inert catalog **descriptor**
   * (#2612) to an **instance declaration**: the automation service resolves the
   * matching provider factory at boot and registers the result on the connector
   * registry. A declared `provider` with no installed factory is a hard boot
   * error. Omit `provider` to keep the entry a pure descriptor.
   */
  provider: z.string().regex(/^[a-z][a-z0-9_]*$/).optional().describe(
    'Generic-executor key that materializes this declarative entry at boot (e.g. openapi/mcp/rest). Omit for a catalog-only descriptor. Unknown provider ⇒ hard boot error (ADR-0097).',
  ),

  /**
   * ADR-0097 — provider-specific configuration, **validated by the provider
   * factory** (not by this schema): the OpenAPI provider expects `{ spec,
   * baseUrl? }` — where `spec` is an inline OpenAPI document object, a file
   * path resolved relative to the declaring stack/package root (reads are
   * confined to that root; #3016), or an http(s) URL — the MCP provider a
   * `{ transport }`, the REST provider a `{ baseUrl }`. Deliberately untyped
   * here — re-modelling each provider's inputs in the stack schema (an OpenAPI
   * document, an MCP transport) is exactly what ADR-0023 rejected. Ignored
   * unless `provider` is set.
   */
  providerConfig: z.record(z.string(), z.unknown()).optional().describe(
    'Provider-specific config validated by the provider factory at boot (e.g. { spec, baseUrl } for openapi, ' +
      "where spec is an inline document, a package-relative file path like './billing-openapi.json', or an http(s) URL). " +
      'Requires `provider`.',
  ),

  /**
   * ADR-0097 — declarative auth for a provider-bound instance: secret-bearing
   * variants carry a `credentialRef` the automation service resolves through the
   * secrets/env layer at materialization, never an inline secret (§3). Distinct
   * from {@link authentication}, which is the runtime shape with the resolved
   * secret inline. Requires `provider`.
   */
  auth: ConnectorInstanceAuthSchema.optional().describe(
    'Declarative instance auth — references credentials via `credentialRef` (resolved when the instance materializes), never inline secrets. Requires `provider` (ADR-0097).',
  ),

  /** Zapier-style Capabilities */
  actions: z.array(authored ? AuthoredConnectorActionSchema : ConnectorActionSchema).optional(),

  /**
   * `triggers` — RETIRED (ADR-0049 enforce-or-remove). A connector trigger never
   * started anything: `registerConnector` registers actions only, no polling
   * loop or receiver was driven by one, and no provider derives one. What starts
   * work from an external system is a flow calling the connector's action — an
   * `api` flow for an external event, a `schedule` flow for a scheduled pull.
   * `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent
   * strip (ADR-0104); the tombstone makes the removal audible in `tsc` and at
   * parse. See "REMOVED: `triggers`" above.
   */
  triggers: retiredKey(TRIGGERS_RETIRED),

  /**
   * `syncConfig` — RETIRED (ADR-0049 enforce-or-remove). No engine ever ran a
   * connector-attached sync; a sync is defined on its TARGET, a `mapping`
   * whose `connectorSource` names this connector, and a `job` sets its
   * cadence. `ConnectorSchema` is NOT `.strict()`, so a plain delete would be
   * a silent strip (ADR-0104); the tombstone makes the removal audible in
   * `tsc` and at parse. See "REMOVED: connector-attached sync" above.
   */
  syncConfig: retiredKey(SYNC_CONFIG_RETIRED),

  /**
   * `fieldMappings` — RETIRED (ADR-0049 enforce-or-remove), with `syncConfig`:
   * nothing moved a value through it. The target-side field map is
   * `mapping.fieldMapping`. Tombstoned rather than deleted (non-strict
   * schema, ADR-0104). See "REMOVED: connector-attached sync" above.
   */
  fieldMappings: retiredKey(FIELD_MAPPINGS_RETIRED),

  /**
   * `webhooks` — RETIRED (ADR-0049 enforce-or-remove). A webhook nested in a
   * connector was never registered as a `webhook` item, so the webhook
   * dispatcher never read it and never delivered it; the delivered surface is
   * the stack's top-level `webhooks:` collection, read from the metadata
   * registry (no `sys_webhook` row is written for a declared webhook).
   * `ConnectorSchema` is NOT `.strict()`, so a plain delete would be a silent
   * strip (ADR-0104); the tombstone makes the removal audible in `tsc` and at parse. See "REMOVED:
   * `health`, `status` and the nested `webhooks`" above.
   */
  webhooks: retiredKey(WEBHOOKS_RETIRED),
  
  /**
   * REMOVED (#4911) — outbound rate limiting. See the block above
   * "REMOVED: outbound rate limiting" for why the whole shape went, not just
   * this key. `ConnectorSchema` is NOT `.strict()`, so a plain delete would be
   * a silent strip (ADR-0104); the tombstone makes the removal audible in the
   * two channels an upgrading author actually hits — `tsc` and the parse.
   */
  rateLimitConfig: retiredKey(
    '`connector.rateLimitConfig` was removed in @objectstack/spec 17.0.0 (ADR-0049 D2) — ' +
    'the entire shape is gone, not just this key: `ConnectorRateLimitConfig` and its ' +
    '`RateLimitStrategy` enum were removed with it, because no outbound rate-limiting engine ' +
    'ever existed. The platform\'s only token bucket (runtime `security/rate-limit.ts`) throttles ' +
    'INBOUND requests to us; nothing throttled the calls a connector makes out, so every knob ' +
    'here was inert while reading like a configured cap. Delete the key. Do NOT substitute ' +
    '`shared` `RateLimitConfig` — that is the inbound limiter and would cap the wrong direction; ' +
    'until an outbound throttle exists, rate-limit at the connector provider or upstream gateway. ' +
    'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  ),

  /**
   * Retry configuration
   */
  retryConfig: (authored ? AuthoredRetryConfigSchema : RetryConfigSchema).optional().describe('Retry configuration'),
  
  /**
   * `connectionTimeoutMs` — RETIRED (ADR-0049 enforce-or-remove). A bounded,
   * defaulted, served-back key that no site ever applied as a deadline, and one
   * that is not implementable where it was declared: a WHATWG `fetch` exposes a
   * single `AbortSignal` over the whole operation and never the connect phase.
   * `requestTimeoutMs` below is the bound the platform can keep. The section
   * comment above `CONNECTION_TIMEOUT_MS_RETIRED` records the measurement,
   * including the five reader sites #18975 created and what this withdraws.
   */
  connectionTimeoutMs: retiredKey(CONNECTION_TIMEOUT_MS_RETIRED),

  /**
   * Request timeout in milliseconds
   */
  requestTimeoutMs: z.number().min(1000).max(300000).optional().default(30000).describe('Request timeout in ms'),
  
  /**
   * `status` — RETIRED (ADR-0049 enforce-or-remove). Declared with a
   * `.default('inactive')` and read by nothing: the runtime's dispatchability
   * answer is the COMPUTED `state` (`ready` / `degraded`) that
   * `GET /api/v1/automation/connectors` publishes, and participation is
   * `enabled` below. Tombstoned rather than deleted (non-strict schema,
   * ADR-0104); its emitted default `'inactive'` is accepted and stripped as
   * inert residue by {@link CONNECTOR_RETIRED_KEY_RESIDUE}, every other value
   * meets the prescription.
   */
  status: retiredKey(STATUS_RETIRED),
  
  /**
   * Enable connector. On a declarative `connectors:` stack entry, `false`
   * additionally marks a deliberate catalog-only descriptor — it suppresses
   * the boot audit warning for declared-but-unregistered connectors (#2612).
   */
  enabled: z.boolean().optional().default(true).describe(
    'Enable connector. On declarative stack entries, false marks a deliberate catalog-only descriptor.',
  ),
  
  /**
   * `errorMapping` — RETIRED (ADR-0049 enforce-or-remove). Eleven authorable
   * keys (`ErrorMappingConfig` x4, `ErrorMappingRule` x7) that nothing in the
   * tree ever read, one of them spelled `userMessage` — the name of the LIVE
   * API-error channel — so writing a rule here validated, published and showed
   * nobody anything. `ConnectorSchema` is NOT `.strict()`, so a plain delete
   * would be a silent strip (ADR-0104); the tombstone makes the removal audible
   * in the two channels an upgrading author actually hits — `tsc` and the
   * parse — and `DeclarativeConnectorEntrySchema` carries it too (both
   * published carriers are built from the same private `connectorBaseShape`; until the
   * `connectionTimeoutMs` retirement the entry schema was literally
   * `ConnectorSchema.superRefine(...)`), so `stack.connectors[]` and the
   * `/meta/connector` door refuse
   * it too. Registered as `integration/Connector:errorMapping` and
   * `integration/DeclarativeConnectorEntry:errorMapping` in
   * `RETIRED_KEYS_BY_MAJOR[18]`; sources are rewritten by the D2 conversion
   * `connector-error-mapping-removed`. The section comment above
   * `ERROR_MAPPING_RETIRED` records what the shape was.
   */
  errorMapping: retiredKey(ERROR_MAPPING_RETIRED),
  
  /**
   * `health` — RETIRED (ADR-0049 enforce-or-remove). The `healthCheck` probe
   * and the `circuitBreaker` blocks (fourteen keys) had no engine: nothing
   * polled, counted or tripped. Tombstoned rather than deleted (non-strict
   * schema, ADR-0104); the three shapes behind it left whole. See "REMOVED:
   * `health`, `status` and the nested `webhooks`" above.
   */
  health: retiredKey(HEALTH_RETIRED),
  
  /**
   * Custom metadata
   */
  metadata: z.record(z.string(), z.unknown()).optional().describe('Custom connector metadata'),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  //
  // [commit b5404f496, the connector half #6245 left] Declared for the reason `webhook.zod.ts` and
  // `sharing.zod.ts` state for their own spreads: BOTH metadata load paths call
  // `applyProtection` on EVERY type, so a package-loaded connector already
  // carries these keys by the time anything re-parses it — and `/meta/connector`
  // has re-parsed them since #6245 bound `DeclarativeConnectorEntrySchema` to
  // that door.
  //
  // The failure mode here is the QUIET half of the pair, which is exactly why
  // it outlived its two siblings. `sharing_rule` is `.strict()`, so its
  // undeclared envelope was REJECTED — a hard 422, fixed in #6245 the moment
  // the door was bound. This shape is a plain (non-strict) `z.object`, so it
  // TOLERATES the envelope and returns `success` — then strips it. Tolerate is
  // not preserve: measured on `origin/main` before this spread, a stamped
  // catalog descriptor round-tripping through the bound schema came back having
  // lost all seven keys (`_lock`, `_lockReason`, `_lockSource`, `_provenance`,
  // `_packageId`, `_packageVersion`, `_lockDocsUrl`), so every consumer of
  // `extractProtection` / `resolveLockState` downstream of a parse saw an
  // unlocked, unattributed, org-provenance item. No error anywhere.
  //
  // `webhook` was measured in the same pass and needs nothing: it has carried
  // this spread since #4001 batch 11, and all seven keys survive its
  // round-trip. See `connector.test.ts` → 'ADR-0010 protection envelope' for
  // the pins that hold both readings.
  //
  // Pure-additive and internal: every key is `_`-prefixed and optional, so no
  // author-facing field changes and nothing that parsed before stops parsing.
  ...MetadataProtectionFields,
});

/**
 * Base Connector Schema — the OPEN carrier: core connector configuration shared
 * across all connector types, behind {@link ConnectorSchema} (the def a plugin
 * hands to `registerConnector`). Its posture is unchanged; the closed carrier
 * for an AUTHORED entry — and the shape `defineConnector()` parses — is
 * {@link DeclarativeConnectorEntryBaseSchema} below.
 */
const ConnectorBaseSchema = lazySchema(() => z.object(connectorBaseShape()));

/**
 * What a provider setting written at the top level of an entry meets: it
 * belongs under `providerConfig`, which the provider validates at
 * materialization (ADR-0097).
 */
const ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE =
  'Not a top-level connector key — provider settings go under `providerConfig` (`{ baseUrl }` for `rest`, '
  + '`{ spec, baseUrl? }` for `openapi`, `{ transport }` for `mcp`), which the provider validates when the '
  + 'instance materializes.';

/**
 * The CLOSED carrier behind {@link DeclarativeConnectorEntrySchema}: the same
 * declared keys as {@link ConnectorBaseSchema}, refusing every key it does not
 * declare.
 *
 * An authored entry is a stored, served metadata type, not a wire payload: the
 * `PUT /meta/connector/:name` door keeps the request body it accepts (ADR-0005
 * appendix (c), ruling B — every type but `view` stores its body, not the
 * parse), and every read exit serves that body. On an open shape an undeclared
 * key therefore parsed green and was kept, while `defineStack`, `os validate`
 * and `os compile` dropped it without a word. Closed, every door that parses
 * this schema refuses it by name: `defineConnector()`,
 * `defineStack({ connectors })`, `os validate` / `os compile`, the artifact load
 * at boot and reload, and the save door with `422 INVALID_METADATA`. The refusal
 * is ONE zod `unrecognized_keys` issue located at the entry, not at the key: its
 * path is the entry's own (empty when the entry is parsed alone, `connectors.N`
 * inside a stack), and it names every undeclared key in its `keys` and in its
 * message. The ADR-0010 protection envelope
 * is declared in the shape, so a stamped, package-loaded entry still parses.
 *
 * The refusal is terminal ({@link strictObject}): a body with an undeclared key
 * meets that one refusal, not the ADR-0097 refinements below as well.
 */
const DeclarativeConnectorEntryBaseSchema = lazySchema(() => strictObject({
  surface: 'this connector entry',
  history: 'Until this shape was closed, an undeclared key here was accepted without effect.',
  aliases: {
    config: 'providerConfig',
    providerOptions: 'providerConfig',
    timeout: 'requestTimeoutMs',
    timeoutMs: 'requestTimeoutMs',
    retry: 'retryConfig',
  },
  guidance: {
    ...ENTRY_CREDENTIAL_KEYS_GUIDANCE,
    baseUrl: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
    url: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
    spec: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
    transport: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
    headers: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
    defaultHeaders: ENTRY_PROVIDER_CONFIG_KEY_GUIDANCE,
  },
}, connectorBaseShape(true)));

/**
 * Core connector configuration — the authorable shape behind the ruled
 * retired-default residue stage (see {@link CONNECTOR_RETIRED_KEY_RESIDUE}).
 *
 * The wrapper is a `z.preprocess` PIPE, not a `ZodObject`: it keeps a
 * read-through `shape` so the schema walkers and shape-reading consumers see
 * the inner authorable truth, but the `ZodObject` combinators do NOT survive
 * it. Measured on the built entry against a plain-object control
 * (`RetryConfigSchema`, which keeps all nine — the control was
 * `WebhookConfigSchema` until that shape was retired with the nested
 * `webhooks`): `.extend()`, `.omit()`, `.pick()`, `.partial()`, `.merge()`,
 * `.strict()`, `.keyof()` and `.safeExtend()` are gone.
 *
 * ⚠️ `.superRefine()` is the exception and the trap — it lives on zod's base
 * type, so it is still CALLABLE here and silently returns a schema with no
 * read-through `shape`, which is precisely what the authorable-surface and
 * liveness walkers duck-test. So: build on `ConnectorBaseSchema` and re-wrap,
 * the way `DeclarativeConnectorEntrySchema` below does (the
 * `EffectiveObjectPermissionSchema` precedent).
 */
export const ConnectorSchema = lazySchema(() =>
  acceptRetiredDefaultResidue(ConnectorBaseSchema, CONNECTOR_RETIRED_KEY_RESIDUE),
);

export type Connector = z.input<typeof ConnectorSchema>;
/** Post-parse shape of {@link Connector} — defaults applied, transforms run (ADR-0122). */
export type ConnectorParsed = z.infer<typeof ConnectorSchema>;

/**
 * The shape {@link defineConnector} parses: the CLOSED carrier
 * {@link DeclarativeConnectorEntryBaseSchema} behind the same retired-default
 * residue stage as {@link ConnectorSchema} and
 * {@link DeclarativeConnectorEntrySchema}, so a retired key's emitted default
 * stays accepted as inert residue here exactly as it is at those two.
 *
 * Closed because the helper's value is an AUTHORED entry: every documented and
 * in-repo `defineConnector({ … })` is a `connectors:` stack entry, and the
 * helper parsed first. On the open shape an undeclared top-level key was
 * dropped here, so the closed entry behind `defineStack({ connectors })` never
 * saw it and the author met no refusal at any door. Now the helper refuses it
 * by name with the entry's own message, aliases and guidance.
 *
 * Not the full {@link DeclarativeConnectorEntrySchema}: its ADR-0097 / ADR-0143
 * cross-field rules (no inline `authentication`, `providerConfig` / `auth`
 * need a `provider`, …) bind a connector authored inside a stack, and every
 * stack door still applies them to the value this helper returns. Module
 * private on purpose — the published carriers stay {@link ConnectorSchema} and
 * {@link DeclarativeConnectorEntrySchema}.
 */
const DefineConnectorSchema = lazySchema(() =>
  acceptRetiredDefaultResidue(DeclarativeConnectorEntryBaseSchema, CONNECTOR_RETIRED_KEY_RESIDUE),
);

/**
 * Type-safe factory for an external-system connector. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Connector` literal.
 *
 * The parse is CLOSED: a top-level key the connector does not declare is
 * refused by name, in one `unrecognized_keys` issue located at the root (path
 * `[]`, not the key's) that lists every such key in `keys`, with the
 * prescription the authored entry gives (a credential-shaped key →
 * `auth.credentialRef`, a provider setting → `providerConfig`, `timeout` →
 * `requestTimeoutMs`). The def a plugin
 * hands to `registerConnector` is parsed there by the open
 * {@link ConnectorSchema}, whose posture this does not change.
 */
export function defineConnector(config: z.input<typeof ConnectorSchema>): ConnectorParsed {
  return DefineConnectorSchema.parse(config);
}

/**
 * What an authored connector URL holding a credential part meets at every door
 * that runs the {@link DeclarativeConnectorEntrySchema} refinement: one issue
 * per URL, located at the URL, naming the parts it holds — never the URL or
 * its value — and the reference to use instead. What a credential part is —
 * the userinfo, a credential query parameter — and the walk that finds every
 * URL holding one are defined once, in `./connector-url-credentials.ts`, which
 * the connector read redactor runs too. No rule per provider: a URL is
 * recognised by its value, wherever under `providerConfig` or `auth` it sits.
 */
function connectorUrlCredentialRefusal(name: string, found: ConnectorUrlCredential): string {
  const at = found.path.map(String).join('.');
  const parts = [
    ...(found.userinfo ? ['a userinfo (`user@` or `user:password@` before the host)'] : []),
    ...found.params.map((param) => `the \`${param}\` query parameter`),
  ];
  return `Connector instance '${name}' keeps a credential in the URL at \`${at}\`: ${parts.join(' and ')}. `
    + 'Connector metadata never holds a credential, in a URL or anywhere else. Remove it from the URL and name the '
    + "secret with `auth: { type, credentialRef }` — `bearer` for a token, `api-key` for a key (`paramName` when the "
    + 'API takes it as a query parameter, which the provider then adds to every request), `basic` for a user and '
    + 'password — and set the value under that name: a server environment variable the operator lists, or '
    + 'Setup → Integrations & Developer → Connector Credentials.';
}

/**
 * A declarative `connectors:` **stack entry** (ADR-0097) — {@link ConnectorSchema}
 * plus the cross-field rules that apply only when a connector is *authored inside
 * a stack*, as opposed to a def a plugin builds at runtime and hands to
 * `registerConnector`. `stack.zod.ts` validates the `connectors:` array against
 * this.
 *
 * ⚠️ This used to end "the base {@link ConnectorSchema} stays a plain object so
 * connector *subtypes* (github / database / …) can still `.extend()` it". That
 * is NO LONGER TRUE and the sentence is corrected rather than deleted, because
 * it was quoted verbatim downstream: both published exports are now
 * `z.preprocess` PIPES (the ADR-0049 retired-default residue stage), and a pipe
 * is not a `ZodObject`. Measured on the built entry, against a plain-object
 * control (`RetryConfigSchema`; `WebhookConfigSchema` until its retirement)
 * that keeps all nine: `.extend()`, `.omit()`,
 * `.pick()`, `.partial()`, `.merge()`, `.strict()`, `.keyof()` and
 * `.safeExtend()` are all gone from `ConnectorSchema` and from this schema.
 * `.superRefine()` is the one that survives — it lives on zod's base type — but
 * ⛔ calling it on a pipe returns a schema with NO read-through `shape`, which
 * is what the authorable-surface and liveness walkers duck-test, so a
 * refinement still belongs on the inner object.
 *
 * **Subtype route:** extend `ConnectorBaseSchema` and re-wrap the result with
 * `acceptRetiredDefaultResidue(…, CONNECTOR_RETIRED_KEY_RESIDUE)` — the
 * `EffectiveObjectPermissionSchema` precedent. This schema refines the CLOSED
 * twin, {@link DeclarativeConnectorEntryBaseSchema}, the same way.
 *
 * **Closed.** An authored entry refuses every key the shape does not declare,
 * at every door that parses it; {@link ConnectorSchema} keeps its open posture
 * for the defs plugins register. See {@link DeclarativeConnectorEntryBaseSchema}.
 *
 * One rule applies to EVERY authored entry (#7990, maintainer-ruled 2026-08-12):
 *  - NO entry may inline secrets via `authentication`. A published connector
 *    row lands whole in `sys_metadata` (`apiMethods: ['get','list']`), so an
 *    inline `token`/`key`/`password`/`clientSecret` is cleartext at rest,
 *    readable through the ordinary data API. Until #7990 this rule bound only
 *    provider-bound instances (ADR-0097 §3) and a catalog DESCRIPTOR could
 *    still publish an inline credential — the ①-d hole of the #7902 survey.
 *
 * The remaining rules key off `provider` — instance vs. catalog descriptor:
 *  - `providerConfig` / `auth` require a `provider`; on a pure descriptor they
 *    are meaningless materialization inputs, so they are rejected.
 *  - A provider-bound instance must NOT author `actions` — the provider derives
 *    them from the upstream (OpenAPI document / MCP `tools/list`); authoring both
 *    the instance and its actions reintroduces drift (§5 non-goals).
 *  - A URL under an instance's `providerConfig` or `auth` holds no credential
 *    part — no userinfo, no credential query parameter — refused at the URL
 *    (`connectorUrlCredentialRefusal`, judged by the walk the read redactor
 *    runs too); the secret is named with `auth.credentialRef`.
 *
 * `triggers` used to be the second key of that last rule, refused with the
 * reason that the provider derives triggers too. That reason was untrue — no
 * provider ever derived a trigger — and the rule is gone rather than corrected:
 * `triggers` is now a `retiredKey()` tombstone on the shared base, so every
 * carrier — descriptor and instance alike — refuses any value with the
 * retirement prescription, and a provider-bound refusal could only ever repeat
 * that verdict with a wrong reason (see "REMOVED: `triggers`" above).
 */
/**
 * True for a `provider: 'mcp'` instance whose `providerConfig.transport` is an
 * http transport — the one place an `oauth2` instance may leave its endpoints
 * and client id to the MCP authorization flow (ADR-0143 D2.1). Read
 * structurally: the provider owns `providerConfig`'s vocabulary and validates
 * it at materialization, so anything else answers false here.
 */
function isMcpHttpInstance(entry: { provider?: string; providerConfig?: Record<string, unknown> }): boolean {
  if (entry.provider !== 'mcp') return false;
  const transport = entry.providerConfig?.transport;
  return typeof transport === 'object' && transport !== null && (transport as { kind?: unknown }).kind === 'http';
}

export const DeclarativeConnectorEntrySchema = lazySchema(() =>
  // [#12840 precedent] The ADR-0097 refusals ride on the (closed) BASE, INSIDE the
  // residue stage, for the reason `ObjectPermissionSchema` records: in zod 4
  // `.superRefine()` on a `ZodObject` returns a `ZodObject` that keeps
  // `.shape`, while the same call on the residue PIPE returns a schema with no
  // `.shape` — and the pipe's read-through `shape` is exactly what the
  // authorable-surface / liveness walkers duck-test. Wrapping second also keeps
  // this door's residue tolerance identical to the base's rather than a second
  // dialect.
  acceptRetiredDefaultResidue(DeclarativeConnectorEntryBaseSchema.superRefine((entry, ctx) => {
    const isInstance = typeof entry.provider === 'string' && entry.provider.length > 0;
    // #7990 — the one rule that binds EVERY authored entry, descriptor and
    // instance alike: `authentication` is the RUNTIME shape (its secret fields
    // are required and inline), so any non-`none` value published through this
    // door puts a cleartext credential into `sys_metadata`. The two messages
    // differ because the fixes differ; both name the mechanism to use instead.
    if (entry.authentication && entry.authentication.type !== 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['authentication'],
        message: isInstance
          ? `Provider-bound connector instance '${entry.name}' must not inline secrets via \`authentication\`; reference credentials with \`auth: { type, credentialRef }\` instead (ADR-0097 §3).`
          : `Connector '${entry.name}' must not inline secrets via \`authentication\` — a published connector row is stored whole in \`sys_metadata\`, so the credential would land in cleartext. A catalog descriptor holds no live credentials: drop \`authentication\` (or set \`{ type: 'none' }\`) and describe the auth scheme in \`description\`. A dispatchable instance declares \`provider\` and references its credential with \`auth: { type, credentialRef }\` (ADR-0097 §3).`,
      });
    }
    if (!isInstance) {
      if (entry.providerConfig !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['providerConfig'],
          message: '`providerConfig` requires a `provider` — a connector entry with no provider is a catalog descriptor (ADR-0097).',
        });
      }
      if (entry.auth !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['auth'],
          message: '`auth` requires a `provider` — declarative instance auth applies only to a provider-bound entry (ADR-0097).',
        });
      }
      return;
    }
    // An authored URL holds no credential part, under `providerConfig` or
    // `auth`, at any depth (see `connectorUrlCredentialRefusal`).
    for (const found of findConnectorUrlCredentials(entry as Record<string, unknown>)) {
      ctx.addIssue({
        code: 'custom',
        path: found.path,
        message: connectorUrlCredentialRefusal(entry.name, found),
      });
    }
    if (entry.actions && entry.actions.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['actions'],
        message: `Provider-bound connector instance '${entry.name}' must not author \`actions\` — the '${entry.provider}' provider derives them from the upstream at boot (ADR-0097 §5).`,
      });
    }
    // ADR-0143 D2.1 — an `oauth2` instance names its endpoints and its client,
    // except on `provider: 'mcp'` over an http transport, where the provider
    // runs the MCP authorization flow (protected-resource and
    // authorization-server metadata, dynamic client registration) and keeps
    // the registered client in the connection record, never in metadata. The
    // rule needs the provider, so it lives here rather than on the auth shape.
    //
    // ADR-0143 D2.1, amended 2026-11-02: an `authorization_code` instance
    // that declares `clientSource: 'installer'` takes its client from the
    // administrator of each deployment, entered on the instance's connection.
    // It names no `clientId` on any provider, and a `clientId` beside it is
    // refused, because the definition would then name two clients. The
    // endpoints stay the definition's (or the MCP flow's): the installer owns
    // the client, not the vendor's authorization server. This exclusion sits
    // here with the other client-key rules and not on the auth shape, because
    // the published JSON Schema has no form for a shape-level exclusion
    // (`shared/refinement-projection.ts`), while this refinement is already one
    // the published file marks as not stated.
    if (entry.auth?.type === 'oauth2') {
      const installerClient = entry.auth.grant === 'authorization_code' && entry.auth.clientSource === 'installer';
      if (installerClient && entry.auth.clientId !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['auth', 'clientId'],
          message: `Connector instance '${entry.name}' declares \`clientSource: 'installer'\` and a packaged \`clientId\`. An installer-supplied client is registered with the vendor by the administrator of each deployment, against that deployment's callback, and entered on the instance's connection, so the definition names no client. Delete \`clientId\` (and its \`credentialRef\`), or delete \`clientSource\` if the package's author registers the callback of every deployment that installs it, as for a private app (ADR-0143 D2.1).`,
        });
      }
      if (!isMcpHttpInstance(entry)) {
        const missing: Array<[key: 'tokenUrl' | 'clientId' | 'authorizationUrl', why: string]> = [];
        if (entry.auth.tokenUrl === undefined) missing.push(['tokenUrl', 'its token endpoint']);
        if (entry.auth.clientId === undefined && !installerClient) {
          missing.push(['clientId', entry.auth.grant === 'authorization_code'
            ? "its pre-registered client id, or declare `clientSource: 'installer'` so the administrator of each deployment enters their own client on the connection"
            : 'its pre-registered client id']);
        }
        if (entry.auth.grant === 'authorization_code' && entry.auth.authorizationUrl === undefined) {
          missing.push(['authorizationUrl', "its authorization endpoint (`grant: 'authorization_code'`)"]);
        }
        for (const [key, why] of missing) {
          ctx.addIssue({
            code: 'custom',
            path: ['auth', key],
            message: `Connector instance '${entry.name}' declares \`auth: { type: 'oauth2' }\` without \`${key}\`: name ${why}. \`provider: 'mcp'\` over an http transport may omit the endpoints and the client id, because that provider discovers its endpoints and can register a client itself (ADR-0143 D2.1).`,
          });
        }
      }
    }
    // ADR-0143 D2.3 — a `signed` instance is signed by the HTTP providers
    // (`openapi`, `rest`), which apply the host's request signer to every
    // request. An MCP server authenticates its clients with a token, never a
    // per-request signature, so the mcp provider has no signer to apply: the
    // instance would be called unsigned. Refused here, where the provider is
    // known; the host refuses any other provider that does not apply the
    // signer when it materializes the instance.
    if (entry.auth?.type === 'signed' && entry.provider === 'mcp') {
      ctx.addIssue({
        code: 'custom',
        path: ['auth', 'type'],
        message: `Connector instance '${entry.name}' declares \`auth: { type: 'signed' }\` on \`provider: 'mcp'\`. An MCP server authenticates its clients with a token, not a per-request signature, so the request would go out unsigned. Declare the signing vendor's API through \`provider: 'openapi'\` or \`provider: 'rest'\`, or give the MCP instance the auth its server asks for (ADR-0143 D2.3).`,
      });
    }
  }), CONNECTOR_RETIRED_KEY_RESIDUE),
);

export type DeclarativeConnectorEntry = z.input<typeof DeclarativeConnectorEntrySchema>;
/** Post-parse shape of {@link DeclarativeConnectorEntry} — defaults applied, transforms run (ADR-0122). */
export type DeclarativeConnectorEntryParsed = z.infer<typeof DeclarativeConnectorEntrySchema>;

// Re-export the declarative-instance auth surface (ADR-0097) so consumers reach
// it through `@objectstack/spec/integration` alongside the connector schema.
export {
  ConnectorInstanceAuthSchema,
  ConnectorInstanceNoAuthSchema,
  ConnectorInstanceBearerAuthSchema,
  ConnectorInstanceAPIKeyAuthSchema,
  ConnectorInstanceBasicAuthSchema,
  ConnectorInstanceOAuth2AuthSchema,
  ConnectorInstanceOAuth2AuthorizationCodeAuthSchema,
  ConnectorInstanceOAuth2ClientCredentialsAuthSchema,
  ConnectorInstanceAppCredentialAuthSchema,
  ConnectorOAuth2GrantSchema,
  ConnectorAppCredentialVendorSchema,
  ConnectorInstanceSignedAuthSchema,
  ConnectorInstanceSignedAliyunAcs3AuthSchema,
  ConnectorInstanceSignedTencentCloudTc3AuthSchema,
  ConnectorInstanceSignedAlipayV3AuthSchema,
  ConnectorSigningSchemeSchema,
} from '../shared/connector-auth.zod';
export type {
  ConnectorInstanceAuth,
  ResolvedConnectorAuth,
  // The four member aliases travel with the four schema consts above: each is a
  // documented JSON Schema whose reference page lives under `integration/`, so
  // the type has to reach the same entry point or the page's `import type` line
  // has nothing to name (#4593).
  ConnectorInstanceNoAuth,
  ConnectorInstanceBearerAuth,
  ConnectorInstanceAPIKeyAuth,
  ConnectorInstanceBasicAuth,
  ConnectorInstanceOAuth2Auth,
  ConnectorInstanceOAuth2AuthorizationCodeAuth,
  ConnectorInstanceOAuth2ClientCredentialsAuth,
  ConnectorInstanceAppCredentialAuth,
  ConnectorOAuth2Grant,
  ConnectorAppCredentialVendor,
  ConnectorInstanceSignedAuth,
  ConnectorInstanceSignedAliyunAcs3Auth,
  ConnectorInstanceSignedTencentCloudTc3Auth,
  ConnectorInstanceSignedAlipayV3Auth,
  ConnectorSigningScheme,
} from '../shared/connector-auth.zod';
