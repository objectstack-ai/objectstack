// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * API Protocol Exports
 * 
 * API Contracts & Envelopes
 * - Request/Response schemas
 * - Error handling
 * - OData v4 compatibility
 * - Batch operations
 * - Metadata caching
 * - HttpDispatcher routing
 * - API versioning
 */

export * from './contract.zod';
export * from './endpoint.zod';
// [#5189, #5040 E7b] The per-endpoint publish gates. #5111 kept this module
// package-internal because its only consumer was `ObjectStackDefinitionSchema`,
// one file away. #5189 proved the stack schema is NOT the only door: a
// `MetadataManager.publishPackage` / `metadata.register()` / Studio write mints
// an `api` item without ever parsing a stack, and ADR-0121 D6 (anonymous
// endpoints must carry an armed budget) has no runtime counterpart to catch it.
// The gate therefore becomes public so the metadata layer can reuse the SAME
// criteria at publish and at index-build time — one judge, three doors, rather
// than a second implementation that drifts.
//
// [ADR-0138 D2b] …and the cross-item judge beside them: the anonymous flow
// endpoint × `runAs: 'system'` flow pair. The stack parse holds both items; the
// metadata layer's package publish and the metadata protocol's flow publish each
// hold one and read the other, so all three call this one judge.
export {
    validateApiEndpointDeclarations,
    identityFreeEndpointGateFailure,
    anonymousFlowDoorTarget,
    anonymousElevatedFlowPairs,
    anonymousEndpointElevatedFlowMessage,
    elevatedFlowAnonymousEndpointsMessage,
    validateAnonymousElevatedFlows,
    type EndpointGateIssue,
    type EndpointGateIdentity,
    type AnonymousFlowDoorCandidate,
    type ElevatedFlowCandidate,
    type AnonymousElevatedFlowPair,
} from './endpoint-publish-gate';
export * from './discovery.zod';
export * from './events.zod';
export * from './realtime-shared.zod';
export * from './realtime.zod';
export * from './websocket.zod';
export * from './router.zod';
export * from './odata.zod';
export * from './batch.zod';
export * from './record-page.zod';
// The comment threads read a list page's comment panel asks (`POST /api/v1/comments/threads/query`).
export * from './comment-threads.zod';
export * from './record-lock.zod';
export * from './record-history.zod';
export * from './app-bundle.zod';
export * from './http-cache.zod';
export * from './errors.zod';
// The ADR-0114 D3 boundary mapper — the ONE implementation of Zod issue code →
// `FieldErrorCode` in the repo (#8124); `@objectstack/rest` and
// `@objectstack/types` both consume it.
export { zodIssuesToFields } from './zod-issues-to-fields';
// [#32279] The one reader of a refusal's one-line head (a thrown error's
// `refusalHead`, a zod issue's `params.refusalHead`, or the head registered for
// a retired-key prescription), which the mapper above and `@objectstack/types`'
// thrown-error answer both ask, and the bound every head keeps.
export { refusalHeadOf, REFUSAL_HEAD_MAX } from '../shared/refusal-head';
export * from './error-code-ledger.zod';
export * from './protocol.zod';
export * from './push-delivery.zod';
export * from './push-relay.zod';
// The AI answer follow-up routes cloud's service-ai serves: saved
// questions, an answer turned into an artifact, and an answer's rating.
export * from './ai-answer.zod';
// The run routes of a customer-built agent (ADR-0164 D4, D6): the Studio test
// panel runs an agent on one record and reads its past runs (#40905).
export * from './ai-agent-run.zod';
// The background routes of a customer-built agent (ADR-0165 D3, D4, D6): the
// bound AI service account, the background switch, and why it is not running (#40917).
export * from './ai-agent-background.zod';
// The batch routes of a customer-built agent (#42990): an administrator runs it
// over records that already exist, with a preview, the progress and a stop.
export * from './ai-agent-batch.zod';
// A host's refusal to save or publish a customer-built agent for its plan:
// a named reason the console words in the user's language.
export * from './ai-agent-save-refusal.zod';
// The stop of a chat turn the console's Stop sends (#40047): the server ends
// the turn before its next round instead of running it on.
export * from './ai-turn-stop.zod';
// [#10235] Per-column sortability projection: the serve-time signal the object
// metadata read publishes so grids never re-derive "virtual ⇒ unsortable" from
// field type (2026-08-23 ruling, option A).
export * from './sortability.zod';
export * from './rest-server.zod';
// `./registry.zod` (the `ApiRegistry` / `ApiEndpointRegistration` family) was
// RETIRED in #4939 — ADR-0049 enforce-or-remove. It was assembled only in
// `packages/core/examples/`, never by `packages/runtime`, `packages/cli` or any
// `examples/app-*`, so a real 47-plugin boot carried no `api-registry` service
// and the whole schema family was zero-execution. That included
// `ApiEndpointRegistration.requiredPermissions`, documented in the present
// tense as gateway-enforced while no gateway ever read it — false compliance,
// not debt. It also left the repo with TWO declaration shapes for one concept;
// this retirement converges them on `ApiEndpointSchema` (`./endpoint.zod`),
// whose executor is tracked by #5040. The one survivor,
// `ConflictResolutionStrategy`, moved to `./router.zod` — see the note there.
export * from './documentation.zod';
export * from './analytics.zod';
export * from './versioning.zod';

// Legacy interface export (deprecated)
// export type { IObjectStackProtocol } from './protocol';

export * from './auth.zod';
export * from './auth-endpoints.zod';
export * from './storage.zod';
export * from './metadata.zod';
export * from './dispatcher.zod';
export * from './plugin-rest-api.zod';
export * from './query-adapter.zod';
export * from './export.zod';
export * from './automation-api.zod';
// The packaged-metadata activation switch body, shared by both `_activation`
// doors (actions and security): `{ enabled: boolean }`, closed, `enabled` required.
export * from './activation-api.zod';
export * from './package-api.zod';
// ⛔ `./package-api-assembled.zod` is deliberately NOT re-exported here. Its
// declarations (`AssembledInstalledPackageSchema`,
// `InstalledPackageAtEitherStageSchema`, `ListInstalledPackagesResponseSchema`,
// `GetInstalledPackageResponseSchema`, `PackageApiContracts`) embed the
// assembled package body, which links the whole metadata vocabulary and the
// datasource/driver validators; they are published from
// `@objectstack/spec/api-assembled` so this browser-facing entry does not carry
// that tree (maintainer ruling on #18576, letter B). `./api-entry-graph.pin.test.ts`
// holds the boundary.
// #12038 — the package lifecycle response contracts (ADR-0067 commit
// timeline, draft batch doors, ADR-0070 export/adopt/duplicate), including
// the ruling-5A `/api` re-export of `PackagePublishResultSchema`.
export * from './package-lifecycle.zod';
// #42129 — the slim package list an entry gate reads (`GET /packages/summary`).
export * from './package-summary.zod';
// #42690 — how many items belong to no package (`GET /meta/_loose-counts`), and the reading of one item it counts by.
export * from './loose-item-counts.zod';
// Ruling 5A (#12038): the book-tree response contract is declared beside its
// resolver in `../system/book.zod` — re-exported here (never a second copy)
// so the route-ledger resolver, which searches only the API protocol's two
// entries (`@objectstack/spec/api` and, since #18576, `/api-assembled`), can
// name it.
export { ResolvedEntrySchema, ResolvedGroupSchema, ResolvedBookSchema } from '../system/book.zod';
// …with their existing types (the interfaces `resolveBookTree` is typed by,
// pinned type-identical to the schemas in `system/book.test.ts`) — the same
// single-declaration re-export, so the `/api` page's import line works.
export type { ResolvedEntry, ResolvedGroup, ResolvedBook } from '../system/book.zod';
