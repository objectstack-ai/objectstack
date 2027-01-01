// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29985 codemod] The "Discovery, types, diagnostics, packaged bases,
 * credential carry-forward" facet of `ObjectStackProtocolImplementation`: the
 * bodies of `getProjectId`, `getDiscovery`, `getMetaTypes`,
 * `rethrowUnlessMetadataStoreUnprovisioned`, `getPackagedObjectBase`,
 * `getPackagedDashboardBase`, `getPackagedViewBase`, `getPackagedReportBase`,
 * `packagedArtifactBase`, `objectRegistrationRefusal`,
 * `restoreTranslatedObjectEchoes`, `restoreInjectedColumnEchoes`,
 * `registeredTranslationBundle`, `readCodeLayerForCarryForward` moved out of
 * `protocol.ts` whole (split by #29998).
 *
 * [#30062] Written here from the start, beside their siblings: the page,
 * dataset, app and book packaged bases (`getPackagedPageBase`,
 * `getPackagedDatasetBase`, `getPackagedAppBase`, `getPackagedBookBase`), the
 * served-override reading of a served document (`servedOverrideBaseOf`) and the
 * pair's own translations (`getPairTranslationBundle`). The import-mapping base
 * (`getPackagedMappingBase`) joins them, the label `translateMapping` judges an
 * override against. [#30504] The app base
 * carries the code layer's navigation contributions, folded once.
 *
 * A MOVE, not a redesign. `ProtocolDiscoveryAndBasesFacet` is a stateless facet over the host
 * (ruling 6624345766): each static method below is the body of the class
 * member of the same name as `packages/metadata-protocol/scripts/host-split.mjs`
 * moves one (ruling E, item E1), with `this.<member>` read as `host.<member>`
 * and nothing else changed. The facet holds no state: the fields stay on the
 * class, and a body reaches them through the host (`protocol-host.ts`).
 *
 * The class keeps every member as a one-line delegation. A public member
 * keeps its docblock there, which the published `.d.ts` prints; a private
 * member's docblock moved here with its body (docblock ownership).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import type { SysMetadataRepository } from './sys-metadata-repository.js';
import { unrecognisedMetaTypeRefusal, pluralToSingular } from '@objectstack/spec/shared';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import {
    PLATFORM_LOCALE_TAGS, itemOwnerPackageId, itemTranslateOptions, platformLocaleTagOf,
    type ItemTranslationI18n, type TranslationBundle,
} from '@objectstack/spec/system';
import { FLOW_SCRIPT_RUNNER_SERVICE, type FlowScriptRunner } from '@objectstack/spec/contracts';
import { deepMerge, engineCanSaveWhole, engineStoresSaveOnce, readAuthoredTranslationLayer, readOrganizationTextLocale, resolveOfferedLocale } from '@objectstack/core';
import { restoreTranslatedEchoes } from './protocol-translated-echo.js';
import type { RestoredTranslatedSlot } from './protocol-translated-echo.js';
import {
    DEFAULT_METADATA_TYPE_REGISTRY,
    getMetadataCreateSeed,
    getMetadataTypeActions,
    getMetadataTypeSchema,
} from '@objectstack/spec/kernel';
import { pairsOf } from '@objectstack/metadata-core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { storedBodyForCarryForward } from './protocol-credential-carry-forward.js';
import { registryAnswerAtAddress } from './protocol-meta-item-reads.js';
import { codeLayerOfAnotherPackage } from './carry-forward-code-layer.js';
import type { Equal, MetaTypesListing } from './protocol-meta-types-listing.js';
import {
    HAND_CRAFTED_SCHEMAS,
    TYPE_TO_FORM,
    TYPE_TO_LIST,
    canonicalMetaType,
    toJsonSchemaSafe,
} from './protocol-meta-type-schema.js';
import type { SaveMetaItemRequest } from './protocol-door-requests.js';
import { isMissingTableError } from '@objectstack/metadata/errors';
import { metadataReadFailureError } from './protocol-client-failures.js';
import {
    CHANNEL_SURFACE_SLOTS,
    isSubscribableChannel,
    readAuthFamilies,
    readChannelRoute,
    readServiceSelfInfo,
    resolveDiscoveryEnvironment,
} from '@objectstack/spec/api';
import type { ApiRoutes, CapabilityDescriptor, ServiceInfo, WellKnownCapabilities } from '@objectstack/spec/api';
// [commit 376c70f98] The derived `version` this facet's `getDiscovery()` serves as the
// `DiscoverySchema` "System Identity" field — never a literal again.
import { resolveDiscoveryVersion } from './discovery-version.js';
import { CORE_SERVICE_PROVIDER, serviceUnavailableMessage } from '@objectstack/spec/system';
import { SERVICE_CONFIG } from './protocol-discovery-services.js';
import { hierarchyResolverMounted } from './protocol-authoring-posture-probes.js';
import type { ProtocolHost } from './protocol-host.js';
import { servedOverrideBaseOf } from './served-override.js';
import type { ObjectStackProtocolImplementation } from './protocol.js';

/**
 * [#30062] The types whose packaged base {@link ProtocolDiscoveryAndBasesFacet.packagedArtifactBase}
 * answers: the artifact item IS the packaged declaration for each (none has an
 * extension fold, unlike the object).
 */
export type PackagedArtifactBaseType = 'dashboard' | 'view' | 'report' | 'page' | 'dataset' | 'app' | 'book' | 'mapping' | 'form';

export class ProtocolDiscoveryAndBasesFacet {
    /** The body of `ObjectStackProtocolImplementation#getProjectId`; the method's docblock there is its contract. */
    static getProjectId(host: Pick<ProtocolHost, 'environmentId'>): string | undefined {
        return host.environmentId;
    }

    /** The body of `ObjectStackProtocolImplementation#getDiscovery`; the method's docblock there is its contract. */
    static async getDiscovery(host: Pick<ProtocolHost, 'engine' | 'getServicesRegistry'>, searchAllOnInstance: unknown): Promise<{
            authFamilies?: {
                admin: boolean;
            } | undefined;
            version: string;
            name: string;
            /** @deprecated Use `name`. Removed in protocol 18 (#4828). */
            apiName: string;
            environment: "sandbox" | "production" | "development";
            routes: {
                data: string;
                metadata: string;
                discovery?: string | undefined;
                ui?: string | undefined;
                auth?: string | undefined;
                automation?: string | undefined;
                storage?: string | undefined;
                analytics?: string | undefined;
                packages?: string | undefined;
                datasources?: string | undefined;
                email?: string | undefined;
                approvals?: string | undefined;
                realtime?: string | undefined;
                notifications?: string | undefined;
                ai?: string | undefined;
                i18n?: string | undefined;
                mcp?: string | undefined;
            };
            locale: {
                default: string;
                supported: string[];
                timezone: string;
            };
            services: Record<string, {
                enabled: boolean;
                status: "registered" | "degraded" | "available" | "unavailable" | "stub";
                handlerReady?: boolean | undefined;
                route?: string | undefined;
                provider?: string | undefined;
                version?: string | undefined;
                message?: string | undefined;
                rateLimit?: {
                    requestsPerMinute?: number | undefined;
                    requestsPerHour?: number | undefined;
                    burstLimit?: number | undefined;
                    retryAfterMs?: number | undefined;
                } | undefined;
            }>;
            capabilities: Record<"ai" | "automation" | "cron" | "analytics" | "files" | "search" | "export" | "i18n" | "notifications" | "comments" | "chunkedUpload" | "transactionalBatch" | "idempotentBatch" | "websockets" | "hierarchyScopes", {
                enabled: boolean;
                features?: Record<string, boolean> | undefined;
                description?: string | undefined;
            }>;
        }> {
        // Get registered services from kernel if available
        const registeredServices = host.getServicesRegistry ? host.getServicesRegistry() : new Map();

        // Build dynamic service info with proper typing. Analytics is NOT in
        // this kernel-provided block: since the degraded ObjectQL fallback was
        // retired (#3891) it is an ordinary optional service, computed from the
        // registry via SERVICE_CONFIG below — absent means `unavailable`, and
        // no route is advertised (the pre-#2462 hardcode here is exactly what
        // the fallback was invented to make true).
        //
        // [#4089] The `metadata` slot is reported from whatever fills it, not
        // hardcoded `available`. The kernel auto-registers `createMemoryMetadata`
        // when no MetadataPlugin is present, and plugin-dev registers its own
        // in-memory registry; both self-describe as `degraded` (D12), and
        // hardcoding `available` here overstated them as exactly equivalent to a
        // sys_metadata-backed registry. Absent or unmarked ⇒ `available`, which
        // is what the real MetadataPlugin (carrying no marker) reports.
        //
        // This is also where the two builders stopped disagreeing: the runtime
        // dispatcher hardcoded the opposite verdict for the same slot
        // (`degraded` + "DB persistence pending"), so one host called a persisted
        // registry degraded while the other called an in-memory one available.
        // Both now compute it, and `handlerReady: true` is stated on both sides:
        // `/api/v1/meta` is served by the protocol, not by this service, so it is
        // mounted whichever implementation occupies the slot.
        const metadataSelf = readServiceSelfInfo(registeredServices.get('metadata'));

        // [#4130] `data` was the last self-judging entry in this block. Same
        // reasoning, one degree weaker: its hardcoded `available` is currently
        // true, but only because ObjectQL is the slot's sole producer and
        // plugin-dev (whose `data` stub declares `stub`) always loads
        // ObjectQLPlugin as a child. That is a load-order convention in another
        // package, not something this builder verifies — so verify it here.
        // Unmarked implementation ⇒ `available` + `handlerReady: true`, i.e.
        // exactly what the hardcode said, now derived rather than asserted.
        const dataSelf = readServiceSelfInfo(registeredServices.get('data'));

        const services: Record<string, ServiceInfo> = {
            // --- Kernel-provided (objectql is an example kernel implementation) ---
            metadata:  {
                enabled: true,
                status: metadataSelf?.status ?? ('available' as const),
                handlerReady: true,
                route: '/api/v1/meta',
                provider: 'objectql',
                ...(metadataSelf?.message ? { message: metadataSelf.message } : {}),
            },
            data:      {
                enabled: true,
                status: dataSelf?.status ?? ('available' as const),
                handlerReady: dataSelf?.handlerReady ?? true,
                route: '/api/v1/data',
                provider: 'objectql',
                ...(dataSelf?.message ? { message: dataSelf.message } : {}),
            },
        };

        // [#4000, #4058] The dispatcher answers a self-declared non-handler in
        // one of ITS domains' slots with the same 404/501 an empty slot gets
        // (`isServiceServeable`, runtime/src/service-serveable.ts), so this
        // builder must not advertise a route for one — that would be the
        // `declared ≠ enforced` gap discovery exists to close.
        //
        // Scoped to the dispatcher-owned domains on purpose. For the other
        // entries in SERVICE_CONFIG the route belongs to the plugin that
        // registers the service (service-storage's own `/api/v1/storage`
        // routes, plugin-search, plugin-graphql, …) rather than to a dispatcher
        // domain, so `handlerReady` there says nothing about whether THAT route
        // is mounted, and suppressing it would be a guess. `storage` stays
        // listed as the one entry with no dispatcher domain behind it — #4087
        // retired the `/storage` bridge — because for that slot `handlerReady`
        // is not a proxy for anything, it is the fact itself: an occupant that
        // mounts no HTTP surface must not have `/api/v1/storage` advertised on
        // its behalf. When service-storage is installed it registers a real
        // (unmarked) service and mounts the routes, so the entry never fires.
        const DISPATCHER_GATED_SERVICES = new Set([
            'analytics', 'automation', 'notification', 'ai', 'i18n', 'storage',
        ]);
        const unserveable = (serviceName: string) =>
            DISPATCHER_GATED_SERVICES.has(serviceName)
            && readServiceSelfInfo(registeredServices.get(serviceName))?.handlerReady === false;
        const advertisedRoute = (serviceName: string, route?: string) =>
            unserveable(serviceName) ? undefined : route;

        // Check which services are actually registered
        for (const [serviceName, config] of Object.entries(SERVICE_CONFIG)) {
            if (registeredServices.has(serviceName)) {
                // Registered — but honor a stub/dev/fallback self-description
                // instead of blindly reporting 'available' (ADR-0076 D12).
                const self = readServiceSelfInfo(registeredServices.get(serviceName));
                // [#14646] Channel slots answer a different question than every
                // other row here. `enabled` elsewhere means "the slot is
                // filled"; for a slot whose advertised capability IS a
                // subscribable channel that reading is what let `/discovery`
                // report `enabled: true` beside "no HTTP/WS realtime surface is
                // mounted" — both true, one field, two meanings. Here `enabled`
                // is the shared predicate itself, evaluated on the very entry a
                // consumer reads, so the field and the definition are one
                // computation. The route comes from the occupant because no
                // builder in the open framework mounts a realtime transport.
                if (CHANNEL_SURFACE_SLOTS.has(serviceName)) {
                    const channelRoute = readChannelRoute(registeredServices.get(serviceName));
                    const handlerReady = channelRoute !== undefined;
                    services[serviceName] = {
                        enabled: isSubscribableChannel({ handlerReady, route: channelRoute }),
                        // A mounted channel makes an unmarked occupant plainly
                        // `available`; without one the slot keeps the reduced
                        // status its row declares (`degraded` for realtime — the
                        // capability it advertises IS the missing surface).
                        status: self?.status
                            ?? (handlerReady
                                ? ('available' as const)
                                : (config.noHttpSurface?.statusWhenUnmarked ?? ('available' as const))),
                        route: channelRoute,
                        provider: CORE_SERVICE_PROVIDER[serviceName] ?? undefined,
                        handlerReady,
                        // The "no surface" sentence is only true while there is
                        // no surface; a mounted channel drops it and keeps only
                        // whatever the occupant says about itself.
                        ...(self?.message
                            ? { message: self.message }
                            : !handlerReady && config.noHttpSurface
                                ? { message: config.noHttpSurface.message }
                                : {}),
                    };
                    continue;
                }
                // No HTTP surface at all: the handler can never be ready, and
                // the entry's own `noHttpSurface` declaration says whether that
                // also degrades the slot (realtime) or not (cache/queue/job —
                // in-process contracts, #4318).
                const noHttpSurface = !config.route;
                services[serviceName] = {
                    enabled: true,
                    status: self?.status ?? (config.noHttpSurface?.statusWhenUnmarked ?? ('available' as const)),
                    route: advertisedRoute(serviceName, config.route),
                    provider: CORE_SERVICE_PROVIDER[serviceName] ?? undefined,
                    ...(noHttpSurface || self?.handlerReady !== undefined
                        ? { handlerReady: noHttpSurface ? false : self?.handlerReady }
                        : {}),
                    ...(self?.message
                        ? { message: self.message }
                        : config.noHttpSurface
                            ? { message: config.noHttpSurface.message }
                            : {}),
                };
            } else {
                // Service is not registered
                services[serviceName] = {
                    enabled: false,
                    status: 'unavailable' as const,
                    message: serviceUnavailableMessage(serviceName),
                };
            }
        }

        // [#9683] `file-storage` is the deprecated v17 alias of the `storage`
        // slot, and it is a key existing consumers really read off this
        // document (objectui's console endpoint catalog is keyed by it). The
        // registry resolves both names to the same instance, so discovery
        // mirrors the canonical row VERBATIM under the alias key until the
        // alias retires at the next major — dropping the key would be the
        // silent inside-a-major break the ruling forbids. Deliberately a
        // byte-equal copy, not a second opinion: one slot, two spellings.
        services['file-storage'] = { ...services['storage'] };

        // Build routes from services — a flat convenience map for client routing
        const serviceToRouteKey: Record<string, keyof ApiRoutes> = {
            analytics: 'analytics',
            auth: 'auth',
            automation: 'automation',
            ui: 'ui',
            realtime: 'realtime',
            notification: 'notifications',
            ai: 'ai',
            i18n: 'i18n',
            storage: 'storage',
            // [#6633] The package-management surface. `package` is NOT a
            // CoreServiceName slot, so it must not enter SERVICE_CONFIG — a
            // non-slot row there is the shape of the retired `graphql` defect,
            // and it would also fabricate a `services` availability entry whose
            // remedy line lies. Its route flows through the
            // NON_SLOT_SERVICE_ROUTES loop below instead: same gate
            // (registered service), same mapping table, one hop over.
            package: 'packages',
            // [#38849] The approvals surface. `approvals` is not a
            // CoreServiceName slot either, so it flows through the same
            // non-slot table below.
            approvals: 'approvals',
        };

        // [#6633] Routes advertised for registered services that are not
        // CoreServiceName slots. Advertised iff the service is registered —
        // the same convention every SERVICE_CONFIG row uses, and for `package`
        // it is exactly the predicate that decides the mount on both real host
        // types: the @objectstack/rest direct-mount registrar is gated on this
        // same service (`direct-mount-composition.ts`), and the runtime
        // dispatcher — whose `/packages` domain is unconditional — answers
        // discovery from its own `getDiscoveryInfo()`, never from this
        // builder.
        //
        // `datasources` is deliberately NOT here (same reasoning as `mcp`,
        // #5679): the federation mount belongs to the REST host, which this
        // builder cannot see, and the runtime dispatcher serves no
        // `/datasources` domain at all — advertising it from here would be the
        // advertise-the-unmounted half of ADR-0076 D12. The REST discovery
        // endpoint advertises it from its recorded direct mounts.
        //
        // [#38849, ADR-0076 D12] `approvals` IS here, because its predicate is
        // the service and nothing else: `@objectstack/rest` mounts the
        // `{base}/approvals/*` doors on every boot, and every one of them
        // answers `501 NOT_IMPLEMENTED` exactly when the request's kernel has
        // no `approvals` occupant (`approvals-routes.ts`, `respond501`). This
        // builder reads that same slot on that same kernel (the REST host
        // resolves this protocol through the request's environment, as the
        // approvals doors resolve their service), so "registered" here and
        // "served" there are one fact. Absent means not served: a client (the
        // Console's list lock read) skips the doors instead of collecting the
        // 501. The REST discovery endpoint moves the value onto its mounted
        // base. The runtime dispatcher serves only `/approvals/act` (the
        // session-less action page), and its own `getDiscoveryInfo()` never
        // advertises the key.
        const NON_SLOT_SERVICE_ROUTES: Record<string, string> = {
            package: '/api/v1/packages',
            approvals: '/api/v1/approvals',
        };

        const optionalRoutes: Partial<ApiRoutes> = {};

        // Add routes for available plugin services. Services without an HTTP
        // surface (config.route undefined) advertise no route (D12, #2462).
        for (const serviceName of Object.keys(SERVICE_CONFIG)) {
            // [#14646] Read the route off the entry that was just built rather
            // than re-deriving it from the table. Byte-identical for every
            // table-routed slot, and it is the only spelling that stays correct
            // for a channel slot, whose route comes from the occupant — two
            // derivations of one fact is how `routes` and `services` drift.
            const route = services[serviceName]?.route;
            if (registeredServices.has(serviceName) && route) {
                const routeKey = serviceToRouteKey[serviceName];
                if (routeKey) {
                    optionalRoutes[routeKey] = route;
                }
            }
        }

        // [#6633] Same flow for the non-slot routed services declared above.
        for (const [serviceName, route] of Object.entries(NON_SLOT_SERVICE_ROUTES)) {
            if (registeredServices.has(serviceName)) {
                const routeKey = serviceToRouteKey[serviceName];
                if (routeKey) {
                    optionalRoutes[routeKey] = route;
                }
            }
        }

        const routes: ApiRoutes = {
            data: '/api/v1/data',
            metadata: '/api/v1/meta',
            ...optionalRoutes,
        };

        // Build well-known capabilities from registered services.
        //
        // [#5672] `WellKnownCapabilitiesSchema` is THE capability vocabulary and
        // `DiscoverySchema.capabilities` is now a closed object over it, so this
        // literal must answer EVERY key — a capability this host does not
        // deliver is `enabled: false`, never an absent key (maintainer ruling A,
        // 2026-08-06). The `WellKnownCapabilities` annotation is what enforces
        // that at compile time: adding a key to the vocabulary breaks this line
        // until it is answered here.
        //
        // Each key's basis is recorded next to it. Where a capability is backed
        // by a service slot, the predicate is deliberately the SAME one that
        // decides whether the route is advertised (`advertisedRoute`/
        // `unserveable` above) — what we advertise and what we claim cannot
        // disagree.
        const capabilityServed = (serviceName: string) =>
            registeredServices.has(serviceName) && !unserveable(serviceName);

        const wellKnown: WellKnownCapabilities = {
            // Comments/chatter are served by the `sys_comment` object via the generic
            // data API (ADR-0052 §5) — not a dedicated service. The capability is true
            // iff that object is loaded (the always-on audit slate provides it); this
            // keeps declared === enforced (Prime Directive #10). #3180
            comments: !!host.engine.registry?.getObject?.('sys_comment'),
            automation: registeredServices.has('automation'),
            cron: registeredServices.has('job'),
            // [#7541] Serveability-gated on the protocol's OWN search
            // implementation, was slot presence. This is the same predicate the
            // route refuses on: `registerSearchEndpoints`
            // (packages/rest/src/rest-server.ts) 501s exactly when
            // `typeof protocol.searchAll !== 'function'`, so the two ends can no
            // longer answer the same question differently — the rule stated at
            // the top of this block, applied to the key that was still exempt.
            //
            // The old predicate was wrong in the direction discovery exists to
            // prevent: `searchAll` is implemented by this class unconditionally,
            // nothing in either repository registers the `search` slot
            // (CORE_SERVICE_PROVIDER records that, verified), so every REST host
            // served `GET /api/v1/search` 200 while advertising
            // `capabilities.search = false`. A conforming client — one that
            // trusts the document instead of probing — skipped a working
            // surface. Prime Directive #10 inverted.
            //
            // `services.search` is deliberately NOT collapsed into this. The
            // slot is a distinct question with its own answer: `CoreServiceName`
            // declares it "Search Engine (Elastic/Meili)" and `ISearchService`
            // is an index/query contract, so `services.search` reports WHICH
            // ENGINE occupies the slot while this bit reports WHETHER THE
            // SURFACE IS SERVED (`WellKnownCapabilitiesSchema.search`: "whether
            // the backend supports full-text search"). They may legitimately
            // differ — an empty slot with a served endpoint is today's normal
            // host — and `serviceUnavailableMessage('search')` now says so in
            // the same document, the way `ui` does for the same shape (#4146).
            search: typeof searchAllOnInstance === 'function',
            export: registeredServices.has('automation') || registeredServices.has('queue'),
            // [#5672] Serveability-gated, was presence-only. Two reasons, and
            // the second is the binding one:
            //   1. `declared === enforced` — a self-declared stub storage service
            //      mounts no HTTP surface, so this builder already withholds
            //      `routes.storage` from it; advertising chunked upload anyway
            //      promised an upload endpoint that cannot exist.
            //   2. the runtime dispatcher answers this key `hasFiles`, i.e.
            //      `isServiceServeable(filesSvc)`. Leaving this one on presence
            //      would make the two producers give the SAME host opposite
            //      answers for the SAME key — a new dialect inside the
            //      vocabulary this issue exists to unify.
            chunkedUpload: capabilityServed('storage'),
            // Atomic cross-object batch (#3298 / #1604 / ADR-0034 item 4): the
            // REST /batch endpoint runs its ops inside `engine.transaction()`,
            // which only opens a real (all-or-nothing) transaction when the
            // DEFAULT DRIVER can carry one — otherwise it takes its declared
            // non-transactional path (ADR-0119 D1) and the batch degrades to a
            // non-atomic passthrough. Advertise the capability iff the runtime
            // can actually roll back, so `declared === enforced` (Prime
            // Directive #10). The rest-server producer ANDs this with
            // `api.enableBatch` so a server that doesn't mount the route reports
            // `false` at its layer.
            //
            // [#18997] `engineCanRollBack`, NOT `typeof this.engine?.transaction
            // === 'function'`. The refusal this advertisement exists to help a
            // caller avoid — `runAtomicBatch`'s `501 NOT_IMPLEMENTED`, whose own
            // remedy text says to probe `capabilities.transactionalBatch` on
            // /discovery first — already asks `engineCanRollBack`, which asks the
            // DRIVER as well as the engine. `engine.transaction` is a function on
            // every real engine, so the engine-only probe answered `true` for the
            // two compositions that 501: a default driver with no
            // `beginTransaction` at all, and one that INHERITED it and declared
            // `supports.transactionsUnsupported` (#18063). An advertised
            // capability must answer the same question the refusal path asks,
            // from the same predicate — two derivations of one capability is how
            // these drifted. Narrowing only: this predicate is the engine probe
            // AND a driver clause, so no composition newly advertises `true`
            // (`protocol.discovery-transactional-batch-honesty.test.ts` pins both
            // directions, and the driver clause is skipped where the registry is
            // not inspectable, so a test double keeps its old answer).
            //
            // [#44544] Now `engineCanSaveWhole`, the predicate `batchData` asks:
            // `engineCanRollBack`, or a driver that opens a short transaction for
            // one save. `updateMany` and `deleteMany` still ask the narrower one.
            transactionalBatch: engineCanSaveWhole(host.engine),
            // [#44544] ⛔ Only where the receipt is really written. A client sends
            // the same save again by itself when this is true.
            idempotentBatch: engineStoresSaveOnce(host.engine),

            // ── Joined the vocabulary with ruling A (#5672) ───────────────────
            // These six used to be the runtime dispatcher's half of the split.
            // This builder can answer all of them from the services registry it
            // already reads, so none of them is a "cannot deliver ⇒ false"
            // placeholder — they are measured, per key:

            // [#14646] Derived, not stated. This flag and `services.realtime`
            // answer the same question — "is there a channel to subscribe to?"
            // — so it is the same predicate applied to the same entry
            // (`isSubscribableChannel`), and a host that mounts a transport
            // flips both in one step. It was a literal `false` beside an entry
            // saying `enabled: true`: two constants that happened to be right
            // are not agreement, they are two places to forget. False on every
            // host the open framework ships, because `service-realtime` is an
            // in-process pub/sub bus that names no channel route (ADR-0076 D12,
            // #2462; maintainer ruling A, 2026-09-04).
            websockets: isSubscribableChannel(services['realtime']),
            // Storage: the `storage` slot (#9683), gated on serveability rather
            // than presence — a self-declared stub mounts nothing, and this
            // builder already withholds `routes.storage` from it.
            files: capabilityServed('storage'),
            analytics: capabilityServed('analytics'),
            ai: capabilityServed('ai'),
            // Slot is `notification` (singular, CoreServiceName); the capability
            // and the route key are plural. Same slot, three spellings — the
            // mapping is here so nothing has to guess it.
            notifications: capabilityServed('notification'),
            i18n: capabilityServed('i18n'),
            // [ADR-0057 D1, ADR-0168 R12] Derived from the publish gate's own
            // predicate (`hierarchyResolverMounted`, a service under
            // `hierarchy-scope-resolver`), read on the same registry this
            // builder reads, so discovery and the gate answer one runtime the
            // same way. `undefined` — no registry, or the lookup threw — is a
            // probe that cannot answer, and reads `false`.
            hierarchyScopes: hierarchyResolverMounted.call(host) === true,
        };

        // Convert flat booleans → hierarchical capability objects.
        //
        // [#5672] Keyed by the vocabulary, not by `string`. The old
        // `Record<string, …>` was assignable to the open record
        // `DiscoverySchema.capabilities` used to be; against the closed shape
        // it no longer is, and that is the closure doing its job — the compiler
        // now refuses a producer whose capability map is not the whole
        // vocabulary. Iterating `wellKnown`'s own keys means fullness is
        // carried over from the annotated literal above rather than re-asserted.
        const capabilities = {} as Record<keyof WellKnownCapabilities, CapabilityDescriptor>;
        for (const key of Object.keys(wellKnown) as Array<keyof WellKnownCapabilities>) {
            capabilities[key] = { enabled: wellKnown[key] };
        }

        // [#4828] Locale, derived from the registered i18n service exactly the
        // way the runtime dispatcher's `getDiscoveryInfo()` derives it — same
        // accessors, same fallback. `DiscoverySchema` declares `locale`
        // REQUIRED and this producer never emitted it, so the REST `/discovery`
        // shape could not satisfy the schema at all; deriving it (rather than
        // hardcoding `en`) keeps the answer honest on a stack that actually
        // ships translations.
        const i18nSvc = registeredServices.get('i18n');
        let locale = { default: 'en', supported: ['en'], timezone: 'UTC' };
        if (i18nSvc) {
            const locales: string[] = typeof i18nSvc.getLocales === 'function'
                ? i18nSvc.getLocales() : [];
            // [#47341] The deployment's default: Setup → Company Settings → Language &
            // Region → Default language (or `OS_LOCALIZATION_LOCALE`) when somebody set it, else
            // the app's declared default, through the platform's one reader of
            // that ladder, asked for no organization because discovery is
            // public. Spelled as `supported` spells it. A settings read that
            // fails never costs the discovery answer: the app's default stands.
            let defaultLocale = typeof i18nSvc.getDefaultLocale === 'function'
                ? i18nSvc.getDefaultLocale() : 'en';
            try {
                const chosen = await readOrganizationTextLocale((slot) => registeredServices.get(slot), undefined);
                if (chosen) defaultLocale = resolveOfferedLocale(chosen, locales) ?? chosen;
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                console.warn(`[metadata] The default language setting could not be read (${reason}), so discovery answers the app's declared default.`);
            }
            locale = {
                default: defaultLocale,
                supported: locales.length > 0 ? locales : [defaultLocale],
                timezone: 'UTC',
            };
        }

        // [#4828] `name` is the canonical identity key (`DiscoverySchema`
        // requires it); `apiName` is the deprecated alias, emitted with the
        // IDENTICAL value until its scheduled removal in protocol 18 (schedule
        // in `GetDiscoveryResponseSchema`). Before this, the two discovery
        // producers spelled the same concept differently and disjointly — this
        // one emitted only `apiName`, the dispatcher only `name` — so no
        // consumer had a key that worked against both.
        const name = 'ObjectStack API';

        // [#21046] Which optional `/auth` route families are mounted — the
        // registered auth service's OWN public-config answer, the object
        // `GET /auth/config` serves, through the one reader the runtime
        // dispatcher's `getDiscoveryInfo()` calls too (`readAuthFamilies`,
        // `@objectstack/spec/api`). This builder never re-derives "is the admin
        // plugin on" itself. `undefined` — no `auth` service in this kernel
        // (then no `routes.auth` either), or one that publishes no public
        // config — emits no key; the REST `/discovery` passes the value through.
        const authFamilies = readAuthFamilies(registeredServices.get('auth'));

        return {
            // [commit 376c70f98] The serving system's identity, DERIVED — an injected
            // `OS_RUNTIME_VERSION` stamp, falling back to this package's own
            // resolved version. It was the literal `'1.0'` while the other
            // `DiscoverySchema` producer (`HttpDispatcher.getDiscoveryInfo()`
            // in `@objectstack/runtime`) carried its own literal `'1.0.0'` —
            // two producers of the same field disagreeing with each other,
            // which is what proves neither constant was ever a contract value.
            // #10993 fixed that producer the same way; see
            // {@link resolveDiscoveryVersion} for the derivation, the fallback,
            // and why the resolver is a package-local copy rather than an
            // import.
            version: resolveDiscoveryVersion(),
            name,
            /** @deprecated Use `name`. Removed in protocol 18 (#4828). */
            apiName: name,
            // [#5936] The operator's value, passed as read — no local default.
            // What an ABSENT `NODE_ENV` advertises is decided once, inside
            // `resolveDiscoveryEnvironment` (`production`, per the 2026-08-07
            // ruling, direction 1), so this producer and the runtime dispatcher
            // cannot drift on it. Before that ruling the default lived at the
            // dispatcher's own call site and this producer had no equivalent, so
            // a deployment that forgot the variable was told `development` here
            // and `production` there — the exact drift the shared mapper exists
            // to prevent (#4828). Do not re-introduce a default here.
            environment: resolveDiscoveryEnvironment(
                (globalThis as { process?: { env?: Record<string, string | undefined> } })
                    .process?.env?.NODE_ENV,
            ),
            routes,
            locale,
            services,
            capabilities,
            ...(authFamilies ? { authFamilies } : {}),
        };
    }

    /** The body of `ObjectStackProtocolImplementation#getMetaTypes`; the method's docblock there is its contract. */
    static async getMetaTypes(host: Pick<ProtocolHost, 'engine' | 'envWritableTypes' | 'getServicesRegistry' | 'listLiveMetadataTypes'>): Promise<MetaTypesListing> {
        const allTypes = await host.listLiveMetadataTypes();

        // Phase 3a-1: enrich response with per-type registry metadata so admin
        // UI can render directory pages, filter by domain, decide which types
        // expose write actions, etc. Existing clients keep working — the
        // `types: string[]` field is preserved alongside the new `entries`.
        //
        // Phase 3a-env-writable: `OS_METADATA_WRITABLE` env var (comma
        // separated singular type names) elevates `allowEnvironmentOverlay` on
        // listed types (`overrideSource: 'env'`). The same env var is consulted
        // by `isOverlayAllowed()` at write time — they must stay in sync — and
        // since ADR-0131 D6 it opens only items no managed package ships: a
        // managed item stays sealed whatever the hatch names
        // (`isSealedManagedItem`).
        //
        // ONE wire spelling, on BOTH arms below: the registry arm's `...base`
        // spread already carries `allowEnvironmentOverlay` at the registry
        // value, and the elevated value OVERWRITES that same key — never a
        // second field — so no entry carries `allowEnvironmentOverlay`, the spelling
        // retired in 18 (its tombstone is `MetadataTypeRegistryEntry`'s).
        const writableOverrides = host.envWritableTypes();
        const registryByType = new Map(
            DEFAULT_METADATA_TYPE_REGISTRY.map((e) => [e.type, e] as const)
        );

        // [ADR-0171] Read off the installed runners, not the `OS_DISABLE_AUTHORED_*`
        // switches: a kernel with no AppPlugin runs no such body either.
        const { engine } = host;
        const services = host.getServicesRegistry?.();
        const bodyRunnerOf: Record<string, unknown> = {
            ...(engine.getDefaultBodyRunner ? { hook: engine.getDefaultBodyRunner() ?? null } : {}),
            ...(engine.getDefaultActionRunner ? { action: engine.getDefaultActionRunner() ?? null } : {}),
            ...(services ? { flow: (services.get(FLOW_SCRIPT_RUNNER_SERVICE) as FlowScriptRunner | undefined)?.runsAuthoredScripts || null } : {}),
        };

        const entries = allTypes.map((type) => {
            const singular = pluralToSingular(type) as string;
            // Phase 3a-schema: emit a JSON Schema per type so the generic
            // metadata admin UI can render real forms (no more raw-JSON
            // textareas for new resources). The canonical schema for every
            // built-in (and plugin-registered) metadata type lives in the
            // central `getMetadataTypeSchema()` registry; we delegate so
            // Studio's editor and the runtime overlay validator stay in
            // lock-step (one source of truth).
            const zodSchema = getMetadataTypeSchema(singular);
            // [#17501] `singular` is passed so the degenerate-derivation warning
            // can name the type it could not derive. A type with NO zod schema
            // never reaches the converter at all — absence is not degeneracy.
            const schema = (zodSchema ? toJsonSchemaSafe(zodSchema, singular) : undefined)
                ?? HAND_CRAFTED_SCHEMAS[singular];
            const form = TYPE_TO_FORM[singular];
            // The Studio list layout, beside the form; omitted for a type with none.
            const list = TYPE_TO_LIST[singular];
            // Phase 2: the authoritative minimal create seed (single source of
            // truth in @objectstack/spec). Studio/CLI derive create defaults
            // from this via /meta/types instead of re-inventing them.
            const createSeed = getMetadataCreateSeed(singular);

            // Type-level actions: merge the registry's declarative actions
            // with any plugin-registered overlay (`registerMetadataTypeActions`).
            // This is the single accessor — a host plugin (e.g. the private
            // datasource-admin backend) contributes its `test_connection`
            // button here, co-located with the route handler it calls, so the
            // button only appears when the backend that serves it is installed.
            const typeActions = getMetadataTypeActions(singular);

            const base = registryByType.get(singular as any);
            if (base) {
                const isEnvOverridden = writableOverrides.has(singular);
                return {
                    ...base,
                    type: singular,
                    schemaId: singular, // API client expects schemaId field
                    allowEnvironmentOverlay: base.allowEnvironmentOverlay || isEnvOverridden,
                    overrideSource: isEnvOverridden && !base.allowEnvironmentOverlay
                        ? 'env' as const
                        : 'registry' as const,
                    schema,
                    form,
                    ...(list !== undefined ? { list } : {}),
                    ...(createSeed !== undefined ? { createSeed } : {}),
                    ...(singular in bodyRunnerOf ? { runsAuthoredBodies: bodyRunnerOf[singular] !== null } : {}),
                    // Override the spread `base.actions` with the merged view
                    // (declarative + plugin-registered). Omit when empty to
                    // preserve the prior "no actions key" response shape.
                    ...(typeActions.length ? { actions: typeActions } : {}),
                };
            }
            // Runtime-registered type with no registry entry — synthesise a
            // minimal descriptor so the UI can still surface it.
            //
            // [#8421] `allowRuntimeCreate` is DERIVED FROM THE MINT DOOR'S OWN
            // CONTRACT rather than synthesised as `true`. The two doors are the
            // same sentence read twice — this endpoint says which types a
            // caller may create, `refuseUnmintableMetaType` decides whether the
            // create is honoured — so they consult ONE predicate
            // ({@link unrecognisedMetaTypeRefusal}) instead of two
            // independently-maintained rules that drifted apart.
            //
            // What this keeps, and it is the whole point: the legitimate
            // plugin kinds with no static registry entry — `webhook`,
            // `connector`, `analytics_cube` — are IN the static spelling
            // contract (limb 1 of the URL map), so the predicate accepts them
            // and they stay advertised as creatable. (`theme`, `rag_pipeline`
            // and `sharing_rule` were three more: `theme` left the contract with
            // its carrier, `rag_pipeline` with its retired listing row — no
            // stack could declare it — and ADR-0131 D6 gave `sharing_rule` a
            // code-only registry entry, so it takes the registry arm above.)
            // `PUT /meta/theme/dark` is the operation the plugin path exists to
            // serve and this change must not touch it.
            //
            // What this withdraws: `policy`, `data`, `package`, `kind` — live
            // `SchemaRegistry` keys an ordinary `registerApp` produces, outside
            // that contract. They were advertised `allowRuntimeCreate: true` by
            // the blanket `true` below and nothing ever honoured a create on
            // them; the door has refused them since this card's first cut. The
            // read door now agrees at the honest value instead of promising a
            // write the platform will not perform (the same remedy the
            // 2026-08-07 ruling chose for `api`: withdraw the advertisement
            // rather than converge the read path onto it).
            //
            // ## The premise, and why it is a CURRENT one (maintainer, 2026-08-15)
            //
            // The blanket `true` was not careless: while a plugin could DECLARE
            // a metadata kind, a name with no registry entry might be a real
            // kind this synthesis had not heard of, so "permissive by
            // construction" was the safe reading. That premise is what expired.
            // The ruling, verbatim and untranslated:
            //
            //     暂时不考虑让插件申明新的元数据类型
            //
            // ⚠️ `暂时` is load-bearing and is recorded as such: this is the
            // platform's CURRENT posture, not a permanent architectural
            // closure. Plugin-declared metadata kinds were considered, are
            // understood, and are deferred — not ruled impossible. If they are
            // ever wanted again, this derivation and its twin
            // {@link isRuntimeCreateAllowed} are the two sites that encode the
            // deferral, and `unrecognisedMetaTypeRefusal` in `@objectstack/spec`
            // is the contract they both read; a declared-kind channel would
            // have to feed that predicate before either door could widen. Start
            // here rather than re-deriving the decision from the code's silence.
            const mintableByContract = unrecognisedMetaTypeRefusal(singular) === null;
            return {
                type: singular,
                schemaId: singular, // API client expects schemaId field
                label: singular,
                description: undefined,
                filePatterns: [],
                supportsOverlay: false,
                allowEnvironmentOverlay: writableOverrides.has(singular),
                allowRuntimeCreate: mintableByContract,
                supportsVersioning: false,
                executionPinned: false,
                loadOrder: 1000,
                domain: 'system' as const,
                overrideSource: writableOverrides.has(singular) ? 'env' as const : 'registry' as const,
                schema,
                form,
                ...(list !== undefined ? { list } : {}),
                ...(createSeed !== undefined ? { createSeed } : {}),
                // Plugin-registered actions on a type with no registry entry.
                ...(typeActions.length ? { actions: typeActions } : {}),
            };
        }).sort((a, b) => {
            if (a.domain !== b.domain) return a.domain.localeCompare(b.domain);
            return a.type.localeCompare(b.type);
        });

        const listing = { types: allTypes, entries };
        // [#29510] Compile-time pin: `false` (a type error) the moment the body and the name drift apart.
        const exact: Equal<typeof listing, MetaTypesListing> = true;
        void exact;
        return listing;
    }

    /**
     * [#5532] Decide what a failed READ against `sys_metadata` means, and
     * rethrow unless it is the ONE benign reason.
     *
     * ## The defect
     *
     * Every overlay read in `getMetaItems`/`getMetaItem` used to `catch {}` into
     * its own empty value — `items` left as-is, `item` left `undefined`, the
     * draft lookup falling through to the active read. That made a metadata
     * store the protocol cannot reach **indistinguishable** from an environment
     * where the item was never customised, and the emptiness then travelled
     * the whole read chain unremarked:
     *
     *   - `getMetaItemCached` turned it into `not found` — an outage answered
     *     as "that item does not exist", which is the opposite disposition
     *     (retry the backend vs. create the item / fix the link);
     *   - the `state='draft'` read turned it into `NO_DRAFT` / 404 — an outage
     *     answered as "there is no pending edit", which a publish flow reads as
     *     "nothing to publish";
     *   - `getMetaItems` turned it into `items: []` — an outage answered as
     *     "this environment declares none of these", the exact shape #5108 fixed
     *     one layer down in `DatabaseLoader` and #5089 in `listForIndex`.
     *
     * ADR-0110 D3 is the rule: a miss and an outage are different facts with
     * opposite meanings, and a consumer must never read one as the other.
     *
     * ## The one benign reason
     *
     * `sys_metadata` has not been provisioned yet. There are then genuinely no
     * overlay rows, so falling through to the registry / MetadataService IS the
     * truth, and a first boot must not explode. Classification is by error TYPE
     * through {@link isMissingTableError} — the same predicate `DatabaseLoader`
     * (#5108) and this package's own `SysMetadataRepository` (#4867) ask, so a
     * driver quirk is taught to the platform once. Conservative in the same
     * direction: an unrecognised error is NOT benign, because a false "benign"
     * silently mis-answers "does this exist?" while a false "real" costs one
     * 503 the caller can retry.
     *
     * ## [#12536] Not benign is not the same as "the store is down"
     *
     * A non-benign failure is classified once more before it is wrapped, by
     * {@link metadataReadFailureError}: a metadata app's hook may have REFUSED
     * this read and marked its refusal with `userMessage` (commit 79c46da90), and that is
     * an application refusal, not a dependency outage. Handing it to the 503
     * below destroyed the mark at the producer — the two failures left this
     * guard as the same envelope with the same sentence. The classification
     * splits them; neither category's wording changes.
     *
     * @throws {@link markedApplicationRefusalError} — [#12536] FIRST, when the
     *         failure carried a producer's `userMessage` mark (commit 79c46da90): the
     *         author's text verbatim, in its own refusal category, with the
     *         cause still carried for the operator and nothing else quoted.
     * @throws {@link metadataStoreUnavailableError} — a 503 carrying the driver
     *         error as `cause`, for every UNMARKED non-benign failure. Not the
     *         driver error itself: unwrapped, it has
     *         no status, so the REST boundary would have to guess from the
     *         message text — and `mapDataError` guesses `no such table` into
     *         `404 OBJECT_NOT_FOUND`, i.e. straight back into a miss.
     * @returns normally ONLY for the benign case, licensing the caller to treat
     *          the overlay as absent.
     */
    static rethrowUnlessMetadataStoreUnprovisioned(error: unknown, readObject: string): void {
        // [commit 4cda78c9b] `readObject` is REQUIRED, deliberately. This helper serves
        // callers that read four different tables (`sys_metadata`,
        // `sys_metadata_audit`, `sys_metadata_commit`, `sys_metadata_history`),
        // so a default would silently answer about the wrong one for three of
        // them — measured, not hypothetical: the first draft of this repair
        // hardcoded `sys_metadata` and turned `diffMetaItem`'s genuinely
        // unprovisioned `sys_metadata_history` into a loud failure. A required
        // parameter makes the compiler ask the question at every new call site.
        if (isMissingTableError(error, readObject)) return;
        // [#12536] CLASSIFY, do not assume. A read can fail because the store
        // is unreachable OR because a metadata app's hook refused it in its
        // own words — see {@link metadataReadFailureError}.
        throw metadataReadFailureError(error);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedObjectBase`; the method's docblock there is its contract. */
    static getPackagedObjectBase(host: Pick<ProtocolHost, 'engine'>, name: string): unknown {
        if (typeof name !== 'string' || name === '') return undefined;
        const registry = (host.engine as any)?.registry;
        if (!registry) return undefined;
        try {
            if (typeof registry.getPackagedObjectBase === 'function') return registry.getPackagedObjectBase(name);
            if (typeof registry.getPackagedObjectOwner !== 'function') return undefined;
            return registry.getPackagedObjectOwner(name)?.definition;
        } catch {
            // Same rule as the fold above: a read over in-memory contributors
            // must never turn a served schema into a 5xx.
            return undefined;
        }
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedDashboardBase`; the method's docblock there is its contract. */
    static getPackagedDashboardBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('dashboard', name);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedViewBase`; the method's docblock there is its contract. */
    static getPackagedViewBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('view', name);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedReportBase`; the method's docblock there is its contract. */
    static getPackagedReportBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('report', name);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedPageBase`; the method's docblock there is its contract. */
    static getPackagedPageBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('page', name);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedDatasetBase`; the method's docblock there is its contract. */
    static getPackagedDatasetBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('dataset', name);
    }

    /**
     * The body of `ObjectStackProtocolImplementation#getPackagedAppBase`; the method's docblock there is its contract.
     *
     * [#30504, ADR-0029 D7] The app's packaged declaration WITH the navigation
     * the code layer contributes to it, folded by the registry's one fold
     * (`SchemaRegistry.applyNavContributions`, the fold every served app read
     * applies). A contributed entry is packaged content, so `translateApp`
     * must find it in the base: without it the translator reads the entry's
     * id as one an override authored (ADR-0146 D2), the catalog is skipped,
     * and every contributed entry (the whole Setup sidebar) is served in the
     * source language. A node a `.custom` override authors is in no
     * contribution, so it is still absent from the base and still reads only
     * the pair's translations.
     */
    static getPackagedAppBase(host: Pick<ProtocolHost, 'packagedArtifactBase' | 'engine'>, name: string): unknown {
        const declared = host.packagedArtifactBase('app', name);
        if (declared === undefined || declared === null) return declared;
        const registry = (host.engine as { registry?: { applyNavContributions?: (app: unknown) => unknown } } | undefined)?.registry;
        if (typeof registry?.applyNavContributions !== 'function') return declared;
        try {
            return registry.applyNavContributions(declared);
        } catch {
            // A fold over in-memory contributors; a failure here must never turn
            // a served document into a 5xx. The declaration alone is the base
            // this accessor answered before the fold was applied to it.
            return declared;
        }
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedBookBase`; the method's docblock there is its contract. */
    static getPackagedBookBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('book', name);
    }

    /** The body of `ObjectStackProtocolImplementation#getPackagedMappingBase`; the method's docblock there is its contract. */
    static getPackagedMappingBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('mapping', name);
    }

    /**
     * The body of `ObjectStackProtocolImplementation#getPackagedFormBase`; the
     * method's docblock there is its contract. [ADR-0159 D7, ADR-0029 D9.2a]
     * The base's authored `form` item, the one base a served `form` has since
     * protocol 19: a `view` holds lists only and the projection serves no
     * content, so no packaged `view` is read as a form's base.
     */
    static getPackagedFormBase(host: Pick<ProtocolHost, 'packagedArtifactBase'>, name: string): unknown {
        return host.packagedArtifactBase('form', name);
    }

    /** The body of `ObjectStackProtocolImplementation#servedOverrideBaseOf`; the method's docblock there is its contract. */
    static servedOverrideBaseOf(type: string, document: unknown): string | undefined {
        return servedOverrideBaseOf(type, document);
    }

    /**
     * The body of `ObjectStackProtocolImplementation#getPairTranslationBundle`;
     * the method's docblock there is its contract.
     *
     * The rows are the environment's ({@link ObjectStackProtocolImplementation.findEnvironmentRows},
     * ADR-0131 D6/D7), narrowed to the pair's binding, and each is read into
     * its locale's data by `readAuthoredTranslationLayer` (`@objectstack/core`),
     * the function the i18n service's authored layer is built with: the same
     * conversions, the same locale resolution, the same bookkeeping stripped.
     * So the bundle is exactly the pair's share of the catalog the deployment
     * serves, with its package kept.
     */
    static async getPairTranslationBundle(host: Pick<ProtocolHost, 'engine' | 'findEnvironmentRows'>, basePackageId: string): Promise<TranslationBundle | undefined> {
        if (typeof basePackageId !== 'string' || basePackageId === '') return undefined;
        // [ADR-0146 D3 merge question 12] The App's pair, and a per-package
        // pair an earlier version created while it is installed (`pairsOf`).
        const pairs = pairsOf(basePackageId, installedManifestsOfEngine(host.engine));
        if (pairs.length === 0) return undefined;
        const binding = pairs.length === 1 ? pairs[0] : { $in: pairs };
        const layer = await readAuthoredTranslationLayer({
            find: (table: string, opts: { where?: Record<string, unknown>; [key: string]: unknown } = {}) =>
                host.findEnvironmentRows(table, { ...opts, where: { ...opts.where, package_id: binding } }),
        });
        // `null` is a read that failed: the layer's own rule is "keep what you
        // had", and a translation input has nothing to keep, so the caller
        // gets "no pair translation known" — the answer it reads as before the
        // option existed (the override's own text), never a 5xx on a read of
        // the document itself.
        if (layer === null) return undefined;
        return Object.keys(layer).length > 0 ? (layer as TranslationBundle) : undefined;
    }

    /**
     * The body of `ObjectStackProtocolImplementation#getPackagedFieldPatchBases`.
     *
     * [#33952, ADR-0146 D10] For each CODE package that patches the fields of
     * object `name` (`objectExtensions[].fieldPatches`), the packaged base
     * (`getPackagedObjectBase`) with THAT package's patches applied and
     * no other's, beside its package id; highest precedence first. The
     * registry's `getPackagedFieldPatchBases`, whose docblock carries the
     * rule. The serving layer pairs each entry with
     * {@link getPackageTranslationBundle} for the translators' `patchBundles`
     * (`@objectstack/spec/system`): a slot a code package's patch wrote reads
     * that package's own translations, below the pair's (ruling 6942920667).
     *
     * `[]` — "no patching package known", which the translators read as
     * before the option existed — for an object no code package owns, an
     * unknown name, a registry without the read (a partial double) and a read
     * that throws.
     */
    static getPackagedFieldPatchBases(host: Pick<ProtocolHost, 'engine'>, name: string): Array<{ packageId: string; base: unknown }> {
        if (typeof name !== 'string' || name === '') return [];
        const registry = (host.engine as any)?.registry;
        if (typeof registry?.getPackagedFieldPatchBases !== 'function') return [];
        try {
            const entries: unknown = registry.getPackagedFieldPatchBases(name);
            return Array.isArray(entries) ? entries : [];
        } catch {
            // A read over in-memory contributors; a failure here must never
            // turn a served schema into a 5xx. No entry is "no patching
            // package known": a patched slot keeps its own text, as before.
            return [];
        }
    }

    /**
     * The body of `ObjectStackProtocolImplementation#getPackageTranslationBundle`.
     *
     * [#33952] The translations package `packageId` ships itself,
     * locale-keyed (`{ [locale]: data }`), for the translators' `patchBundles`
     * (`@objectstack/spec/system`), paired with {@link getPackagedFieldPatchBases}.
     *
     * Needed for {@link getPairTranslationBundle}'s reason: the catalog the
     * deployment serves deep-merges every package's translations with the
     * package ids dropped, so a dependent package's translation of its own
     * patch and the owner's translation of the text it replaced are one key,
     * and which one the catalog holds is load order. This reads that one
     * package's share: the `translations` its installed package record
     * carries, then its own active `translation` rows over them.
     *
     * `undefined` when the package carries neither, and for an empty id.
     *
     * Two halves, laid on locale by locale in the order the i18n service lays
     * the deployment catalog (`FileI18nAdapter.getTranslations`: the shipped
     * bundles, then the authored layer over them), so the bundle is that
     * package's share of the catalog with its package kept: the `translations`
     * its installed package record carries (`registry.getPackage(id).manifest`,
     * what `registerApp` installs, the body `AppPlugin.loadTranslations` hands
     * the i18n service), then the environment's active `translation` rows
     * bound to it, read as {@link getPairTranslationBundle} reads the pair's.
     */
    static async getPackageTranslationBundle(host: Pick<ProtocolHost, 'engine' | 'findEnvironmentRows'>, packageId: string): Promise<TranslationBundle | undefined> {
        if (typeof packageId !== 'string' || packageId === '') return undefined;
        let byLocale: Record<string, Record<string, unknown>> = {};
        const lay = (locale: string, data: unknown): void => {
            if (!data || typeof data !== 'object' || Array.isArray(data)) return;
            byLocale = { ...byLocale, [locale]: deepMerge(byLocale[locale] ?? {}, data as Record<string, unknown>) };
        };
        let shipped: unknown;
        try {
            shipped = (host.engine as any)?.registry?.getPackage?.(packageId)?.manifest?.translations;
        } catch {
            // An in-memory read; a failure leaves the shipped half empty.
            shipped = undefined;
        }
        if (Array.isArray(shipped)) {
            for (const bundle of shipped) {
                if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) continue;
                for (const [locale, data] of Object.entries(bundle as Record<string, unknown>)) lay(locale, data);
            }
        }
        let authored: Record<string, Record<string, unknown>> | null = null;
        try {
            authored = await readAuthoredTranslationLayer({
                find: (table: string, opts: { where?: Record<string, unknown>; [key: string]: unknown } = {}) =>
                    host.findEnvironmentRows(table, { ...opts, where: { ...opts.where, package_id: packageId } }),
            });
        } catch {
            // `null` is the layer's own "read failed": the shipped half stands.
            authored = null;
        }
        if (authored !== null) {
            for (const [locale, data] of Object.entries(authored)) lay(locale, data);
        }
        return Object.keys(byLocale).length > 0 ? (byLocale as TranslationBundle) : undefined;
    }

    /**
     * The one body behind {@link getPackagedDashboardBase},
     * {@link getPackagedViewBase}, {@link getPackagedReportBase} and
     * [#30062] {@link getPackagedPageBase}, {@link getPackagedDatasetBase},
     * {@link getPackagedAppBase}, {@link getPackagedBookBase} and
     * {@link getPackagedMappingBase}:
     * {@link lookupArtifactItem}, and nothing wider, so only an item whose
     * `_packageId` marks a genuine code package answers, and an overlay
     * hydrated under the plain registry key never does.
     */
    static packagedArtifactBase(host: Pick<ProtocolHost, 'lookupArtifactItem'>, type: PackagedArtifactBaseType, name: string): unknown {
        if (typeof name !== 'string' || name === '') return undefined;
        try {
            return host.lookupArtifactItem(type, name);
        } catch {
            // A read over the in-memory registry; a failure here must never
            // turn a served document into a 5xx.
            return undefined;
        }
    }

    /**
     * [#29673] The refusal `registerObject` would throw for this object body,
     * registered as the write-through registers it
     * ({@link applyObjectRegistryMutation}: `_provenance: 'org'`, the layer's
     * package and kind) — asked of the registry's own doors
     * (`SchemaRegistry.objectRegistrationRefusal`), so a door that makes the
     * body live refuses it before the row is written instead of meeting the
     * throw after. `null` when the registry would take it, when the layer is a
     * D9.9 `mismatch` (that refusal is the caller's own, asked first), and on
     * a registry that cannot answer the question (a partial double).
     */
    static objectRegistrationRefusal(host: Pick<ProtocolHost, 'engine'>, body: unknown,
            layer: ReturnType<ObjectStackProtocolImplementation['classifyObjectContribution']>,
            /**
             * [ADR-0144 D2 and D6, amended] A single save that makes the body
             * live at once: the registry also asks the doors that read its
             * other objects, once its cold boot has sealed it
             * (`SchemaRegistry.objectRegistrationRefusal`'s `againstRegistry`).
             */
            options: { againstRegistry?: boolean } = {},): Error | null {
        if (layer.kind === 'mismatch') return null;
        const registry = host.engine?.registry as { objectRegistrationRefusal?: (...args: unknown[]) => Error | null } | undefined;
        if (typeof registry?.objectRegistrationRefusal !== 'function') return null;
        if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
        return registry.objectRegistrationRefusal(
            { ...(body as Record<string, unknown>), _provenance: 'org' },
            layer.packageId,
            layer.kind,
            { againstRegistry: options.againstRegistry === true },
        );
    }

    /**
     * [#29673] The write-path inverse of the `/meta` read's translation, for an
     * `object` body: every label the read served translated is put back to its
     * source text before the body is stored ({@link restoreTranslatedEchoes},
     * whose module header is the contract). Its pure half,
     * {@link restoreInjectedColumnEchoes}, already ran before the served-column
     * strip; this half reads the stored row, so it runs after every refusal.
     *
     * The source is the row this save overwrites, read as the credential
     * carry-forward reads it ({@link storedBodyForCarryForward}: the row at the
     * save's own state, else the active row a first draft overlays), and with
     * no stored row the packaged base (`getPackagedObjectBase`) in place of
     * the carry-forward's code-layer read. Every read of the source is
     * translated against that packaged base, as the REST read's is, so a slot
     * the read serves untranslated is no translation's source. The locales are
     * the bundle's and the built-in system-field table's — every locale a read
     * could have answered in. Each restored slot is answered on the save's
     * `advisories` ({@link translatedEchoNotices}).
     *
     * The packaged owner (the registry's `getPackagedObjectOwner`) is handed
     * in beside the base, so what the base carries beyond it (a field a code
     * extender adds, a `relatedLists` entry a code extender's `place`
     * splices in) is the last source for a field or entry the stored row does
     * not declare: the fold serves those over a stored row saved before the
     * extending package was installed, translated against the base, and that
     * row carries nothing to compare them with.
     *
     * Every save is asked, the stored-row migration included
     * (`source: 'migrate-stored'`): it re-saves a row through this door, which
     * is how a row a zh-CN session already stored is repaired. Any other
     * type's body is returned as it came. No `try`/`catch`: a failed stored-row
     * read fails the save rather than storing a body this door could not judge;
     * the packaged base is a registry lookup, so a degraded MetadataService
     * fails nothing here.
     */
    static async restoreTranslatedObjectEchoes(host: Pick<ProtocolHost, 'engine' | 'getPackageTranslationBundle' | 'getPackagedFieldPatchBases' | 'getPackagedObjectBase' | 'getServicesRegistry' | 'registeredTranslationBundle'>, request: SaveMetaItemRequest,
            repo: SysMetadataRepository,
            ref: Parameters<SysMetadataRepository['get']>[0],
            mode: 'draft' | 'publish',): Promise<{ item: SaveMetaItemRequest['item']; restored: RestoredTranslatedSlot[] }> {
        if (canonicalMetaType(request.type) !== 'object') return { item: request.item, restored: [] };
        if (!request.item || typeof request.item !== 'object' || Array.isArray(request.item)) {
            return { item: request.item, restored: [] };
        }
        // The packaged base the read translates against (`getPackagedObjectBase`,
        // what the REST read hands `translateObject` as `packagedBase`), and,
        // with no stored row, the source itself: the body a read of an object
        // with no overlay served. A registry lookup, never a MetadataService
        // read — so a degraded service fails no save here (a brand-new object
        // has no source beyond the platform columns the pure half handled).
        const packagedBase = host.getPackagedObjectBase(request.name);
        const source = await storedBodyForCarryForward.call(
            { readCodeLayerForCarryForward: async () => packagedBase },
            {
                type: 'object',
                repo,
                ref,
                state: mode === 'draft' ? 'draft' : 'active',
                packageId: request.packageId ?? null,
            },
        );
        // [#33952] The read's `patchBundles` too: a slot a code package's
        // `fieldPatches` wrote is served in that package's own translation, so
        // the inverse translates with the same entries, read the way the REST
        // exits read them (`patchTranslationBundlesOf`): one per patching
        // package that carries a translation, highest precedence first.
        const patchBundles: Array<{ patchedBase: unknown; bundle: TranslationBundle }> = [];
        for (const entry of host.getPackagedFieldPatchBases(request.name)) {
            const own = await host.getPackageTranslationBundle(entry.packageId);
            if (own !== undefined) patchBundles.push({ patchedBase: entry.base, bundle: own });
        }
        // The owner alone, so the restore can tell what a code extender
        // brings from what the owner declares (see the docblock): the same
        // registry read `getPackagedObjectBase` falls back to. No `try`, for
        // the reason the stored-row read has none.
        const registry = (host.engine as any)?.registry;
        const packagedOwner: unknown = packagedBase && typeof registry?.getPackagedObjectOwner === 'function'
            ? registry.getPackagedObjectOwner(request.name)?.definition
            : undefined;
        // [#46993] The read's stored translations, by the options the read
        // itself builds, so a label changed and translated is recognised in
        // the languages it is served translated in, and in no other.
        const i18n = host.getServicesRegistry?.().get('i18n') as ItemTranslationI18n | undefined;
        const ownerId = itemOwnerPackageId(packagedBase, source);
        return restoreTranslatedEchoes(request.item, {
            source,
            bundle: host.registeredTranslationBundle(),
            storedBundleFor: (locale) => itemTranslateOptions(i18n, locale, ownerId).storedBundle,
            packagedBase: packagedBase ?? undefined,
            ...(patchBundles.length > 0 ? { patchBundles } : {}),
            ...(packagedOwner !== undefined && packagedOwner !== null ? { packagedOwner } : {}),
        });
    }

    /**
     * [#29673] The pure half of {@link restoreTranslatedObjectEchoes}, run
     * before the served-column strip: each injected column's slots compared
     * with the platform's own definition only (no stored row, so no read).
     * A column that came back translated is the platform's definition again,
     * and the strip removes it.
     */
    static restoreInjectedColumnEchoes(host: Pick<ProtocolHost, 'registeredTranslationBundle'>, request: SaveMetaItemRequest): SaveMetaItemRequest['item'] {
        if (canonicalMetaType(request.type) !== 'object') return request.item;
        if (!request.item || typeof request.item !== 'object' || Array.isArray(request.item)) return request.item;
        return restoreTranslatedEchoes(request.item, { source: undefined, bundle: host.registeredTranslationBundle() }).item;
    }

    /**
     * [#29673] The registered i18n service's catalog as a `TranslationBundle`
     * (`locale -> data`), or `undefined` when no service or no locale is
     * registered — the bundle the `/meta` read exits translate with
     * (`metaTranslationBundlesOf` in `@objectstack/rest`, built the same way).
     *
     * [#47374] It holds the platform languages the project does not declare as
     * well: a read serves the platform's own text in them, and a save does not
     * say which language its body was read in.
     *
     * [#35707] It has two readers, and neither may go on without it: the
     * object SAVE (the echo restore above and
     * {@link restoreInjectedColumnEchoes}) and the stored-row MIGRATION
     * (`migrateStoredMetadata`'s translated-echo notices, read for every
     * stored object row on the preview pass and the apply pass alike). So a
     * service whose `getLocales` or `getTranslations` throws refuses either
     * as a 503 ({@link translationsUnreadableError}) instead of answering
     * `undefined` the way the read doors do: without the bundle neither can
     * tell a label a translated read served back from one the author typed.
     * The save would store the echo as the authored text — the "storing a
     * body this door could not judge" the stored-row read refuses for the
     * same reason — and the migration would count an echoed row `canonical`.
     * The refusal is handed to the caller with a fixed sentence; the
     * service's own error is logged here at `warn`, because the route doors
     * do not log a declared refusal.
     */
    static registeredTranslationBundle(host: Pick<ProtocolHost, 'getServicesRegistry'>): TranslationBundle | undefined {
        const service: any = host.getServicesRegistry?.().get('i18n');
        if (!service || typeof service.getLocales !== 'function' || typeof service.getTranslations !== 'function') {
            return undefined;
        }
        const bundle: Record<string, any> = {};
        try {
            const locales: string[] = service.getLocales();
            for (const locale of locales) {
                const data = service.getTranslations(locale);
                if (data && typeof data === 'object') bundle[locale] = data;
            }
            const declared = new Set(locales.map((locale) => platformLocaleTagOf(locale)));
            for (const tag of locales.length > 0 ? PLATFORM_LOCALE_TAGS : []) {
                if (declared.has(tag)) continue;
                const data = service.getTranslations(tag);
                if (data && typeof data === 'object' && Object.keys(data).length > 0) bundle[tag] = data;
            }
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.warn(`[metadata] The translations could not be read (${reason}), so the object save or migration is refused.`);
            throw translationsUnreadableError(error);
        }
        return Object.keys(bundle).length > 0 ? (bundle as TranslationBundle) : undefined;
    }

    /**
     * [#20552] The body a read served for an item with NO overlay row — the
     * CODE layer, resolved in the order `getMetaItemLayered` resolves its `code`
     * layer: the MetadataService item, else the loaded artifact's item, else the
     * SchemaRegistry item (with the plural/singular retry). The artifact lookup
     * comes before the plain registry key because an overlay hydrated into that
     * key can shadow it (see {@link lookupArtifactItem}); here there is no
     * overlay row, so a hydrated copy would be stale.
     *
     * Type-agnostic, like the carry-forward it feeds: a code-defined datasource
     * gets the same first-save protection as a code-authored flow.
     *
     * ⛔ No `try`/`catch` — the carry-forward's own rule. A MetadataService read
     * that throws fails the save, and one that reports itself degraded with
     * nothing found anywhere fails it as the same 503 the read doors answer:
     * the alternative is persisting a body whose credential this save could not
     * confirm was carried.
     */
    static async readCodeLayerForCarryForward(host: Pick<ProtocolHost, 'engine' | 'lookupArtifactItem' | 'readItemFromMetadataService' | 'throwMetadataServiceUnavailable'>, type: string,
            name: string,
            packageId: string | null,): Promise<unknown> {
        const pkg = packageId ?? undefined;
        // [ADR-0150 D3/D5, red line 2] At a package address, of every type,
        // the code layer is that package's own item, an item bound to no
        // package (the environment's), or none ({@link codeLayerOfAnotherPackage},
        // {@link registryAnswerAtAddress}), so a first save carries only that
        // package's own credential or the environment's. A type addressed by
        // `(package, name)` is no exception: the carry-forward is no read
        // answer, so no exact qualifier judges this read first, and a package
        // may save its own item of a name another package ships.
        const address = { type, name, ...(pkg !== undefined ? { packageId: pkg } : {}) };
        const atAddress = pkg !== undefined;
        const fromService = await host.readItemFromMetadataService(type, name, pkg);
        if (fromService.data !== undefined && fromService.data !== null
            && !(atAddress && codeLayerOfAnotherPackage(host, address, fromService.data))) return fromService.data;
        let item: unknown = host.lookupArtifactItem(type, name, pkg) ?? host.engine.registry.getItem(type, name, pkg);
        if (item === undefined) {
            const alt = otherCollectionSpelling(type);
            if (alt) item = host.engine.registry.getItem(alt, name, pkg);
        }
        if (atAddress) item = registryAnswerAtAddress(host, address, item, undefined, () => true);
        if (atAddress && codeLayerOfAnotherPackage(host, address, item)) item = undefined;
        if (item !== undefined && item !== null) return item;
        if (fromService.degraded) host.throwMetadataServiceUnavailable(fromService.errors);
        return undefined;
    }
}

/**
 * [#35707] The one sentence {@link translationsUnreadableError} says, fixed
 * and worded for both of its doors (the object save and the stored-row
 * migration). The platform's client-facing failure text: the i18n service's
 * own error is never quoted to the caller; it rides as `cause` and is
 * logged where it is caught.
 */
const TRANSLATIONS_UNREADABLE_MESSAGE =
    'The translations could not be read, so a label a translated read served back cannot be told from one '
    + 'written by hand; nothing was saved or migrated. Retry once the translations can be read.';

/**
 * [#35707] The refusal an object save or a stored-row migration answers when
 * the registered i18n service cannot read its translations
 * ({@link ProtocolDiscoveryAndBasesFacet.registeredTranslationBundle}): 503
 * `SERVICE_UNAVAILABLE`, the code the metadata store's own unavailable read
 * answers (`metadataStoreUnavailableError`), with the service's error kept
 * as `cause` alone. Declared a refusal (`refusal: true`), so the route error
 * doors hand the caller {@link TRANSLATIONS_UNREADABLE_MESSAGE} rather than
 * the generic 5xx sentence. Retrying once the translations read again saves
 * the same body.
 */
function translationsUnreadableError(cause: unknown): Error {
    const err = new Error(TRANSLATIONS_UNREADABLE_MESSAGE) as Error & {
        code?: string;
        status?: number;
        refusal?: boolean;
        cause?: unknown;
    };
    err.code = 'SERVICE_UNAVAILABLE';
    err.status = 503;
    err.refusal = true;
    err.cause = cause;
    return err;
}
